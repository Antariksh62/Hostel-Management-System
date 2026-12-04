const Complaint = require("../models/Complaint");
const ComplaintEvent = require("../models/ComplaintEvent");
const AuditLog = require("../models/AuditLog");
const Department = require("../models/Department");
const { User } = require("../models/User");
const { broadcastNotification } = require("../services/notificationService");
const { emitComplaintAssigned, emitComplaintStatusUpdated } = require("../socket");

/**
 * Returns department info, supervisor status, and team summary for authenticated staff.
 */
exports.getMyDepartmentInfo = async (req, res) => {
    try {
        const staff = await User.findById(req.user.id).populate("departmentId", "name code description template complaintCategories supervisor").lean();
        if (!staff) return res.status(404).json({ message: "Staff user not found" });

        let department = staff.departmentId;

        // Fallback: match by staffRole or permissions if not directly assigned
        if (!department) {
            const roleMatch = staff.staffRole || "";
            if (roleMatch.match(/plumb/i)) department = await Department.findOne({ code: "PLUMBING" }).lean();
            else if (roleMatch.match(/elect/i)) department = await Department.findOne({ code: "ELECTRICAL" }).lean();
            else if (roleMatch.match(/carpent|furn|work/i)) department = await Department.findOne({ code: "WORKSHOP" }).lean();
            else if (roleMatch.match(/clean|house/i)) department = await Department.findOne({ code: "CLEANING" }).lean();
            else if (roleMatch.match(/secur/i)) department = await Department.findOne({ code: "SECURITY" }).lean();
            else if (roleMatch.match(/ragging/i)) department = await Department.findOne({ code: "ANTI_RAGGING" }).lean();
            else if (staff.role === "WIFI_INCHARGE") department = await Department.findOne({ code: "WIFI" }).lean();
        }

        if (!department) {
            return res.json({
                success: true,
                department: {
                    name: "General Maintenance",
                    code: "GENERAL",
                    description: "General hostel facility support",
                    complaintCategories: ["General", "Other"]
                },
                isSupervisor: Boolean(staff.isSupervisor),
                supervisor: null,
                colleaguesCount: 0
            });
        }

        const supervisorUser = department.supervisor ? await User.findById(department.supervisor, "name email staffRole designation phoneNumber").lean() : null;
        const colleaguesCount = await User.countDocuments({
            role: { $in: ["STAFF", "WIFI_INCHARGE"] },
            $or: [{ departmentId: department._id }, { authorizedDepartments: department._id }],
            isActive: true
        });

        res.json({
            success: true,
            department: {
                id: department._id,
                name: department.name,
                code: department.code,
                description: department.description,
                template: department.template,
                complaintCategories: department.complaintCategories || []
            },
            isSupervisor: Boolean(staff.isSupervisor) || (supervisorUser && String(supervisorUser._id) === String(staff._id)),
            supervisor: supervisorUser ? {
                id: supervisorUser._id,
                name: supervisorUser.name,
                email: supervisorUser.email,
                designation: supervisorUser.designation || supervisorUser.staffRole,
                phoneNumber: supervisorUser.phoneNumber
            } : null,
            colleaguesCount
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch department info", error: err.message });
    }
};

/**
 * Returns complaints for the authenticated staff member's department.
 * Supports filters: status (all, Pending, In Progress, Resolved), scope (all, my_jobs, unassigned).
 */
exports.getDepartmentComplaints = async (req, res) => {
    try {
        const staff = await User.findById(req.user.id).lean();
        if (!staff) return res.status(404).json({ message: "Staff user not found" });

        const { status, scope, search } = req.query;

        let deptId = staff.departmentId;
        if (!deptId) {
            const roleMatch = staff.staffRole || "";
            let deptDoc = null;
            if (roleMatch.match(/plumb/i)) deptDoc = await Department.findOne({ code: "PLUMBING" });
            else if (roleMatch.match(/elect/i)) deptDoc = await Department.findOne({ code: "ELECTRICAL" });
            else if (roleMatch.match(/carpent|furn|work/i)) deptDoc = await Department.findOne({ code: "WORKSHOP" });
            else if (roleMatch.match(/clean|house/i)) deptDoc = await Department.findOne({ code: "CLEANING" });
            else if (roleMatch.match(/secur/i)) deptDoc = await Department.findOne({ code: "SECURITY" });
            else if (roleMatch.match(/ragging/i)) deptDoc = await Department.findOne({ code: "ANTI_RAGGING" });
            else if (staff.role === "WIFI_INCHARGE") deptDoc = await Department.findOne({ code: "WIFI" });
            if (deptDoc) deptId = deptDoc._id;
        }

        const filter = {};

        // Department isolation: Only complaints belonging to this staff's department(s)
        if (deptId) {
            const authorizedIds = [deptId, ...(staff.authorizedDepartments || [])];
            filter.departmentId = { $in: authorizedIds };
        } else {
            filter.assignedTo = staff._id;
        }

        // Anti-Ragging isolation barrier
        const antiRaggingDept = await Department.findOne({ code: "ANTI_RAGGING" });
        const isAntiRaggingAuthorized = ["MAIN_ADMIN", "INCHARGE"].includes(req.user.role) ||
            (staff.dashboardPermissions || []).includes("ANTI_RAGGING") ||
            (deptId && antiRaggingDept && String(deptId) === String(antiRaggingDept._id));

        if (!isAntiRaggingAuthorized) {
            filter.isAntiRagging = { $ne: true };
            filter.isConfidential = { $ne: true };
            if (antiRaggingDept) {
                if (filter.departmentId && typeof filter.departmentId === "object" && filter.departmentId.$in) {
                    filter.departmentId.$in = filter.departmentId.$in.filter(d => String(d) !== String(antiRaggingDept._id));
                } else {
                    filter.departmentId = { $ne: antiRaggingDept._id };
                }
            }
        }

        // Scope filter
        if (scope === "my_jobs") {
            filter.assignedTo = staff._id;
        } else if (scope === "unassigned") {
            filter.assignedTo = null;
            filter.status = { $in: ["Pending", "In Progress"] };
        }

        // Status filter
        if (status && status !== "all") {
            filter.status = status;
        }

        if (search) {
            filter.$or = [
                { title: { $regex: String(search), $options: "i" } },
                { description: { $regex: String(search), $options: "i" } },
                { doorNumber: { $regex: String(search), $options: "i" } }
            ];
        }

        const complaints = await Complaint.find(filter)
            .populate("studentId", "name email doorNumber mobileNumber")
            .populate("assignedTo", "name email staffRole designation")
            .populate("departmentId", "name code")
            .sort({ priority: -1, createdAt: -1 })
            .lean();

        const sanitized = complaints.map(c => ({
            id: c._id,
            _id: c._id,
            title: c.title,
            description: c.description,
            category: c.category,
            department: c.departmentId ? c.departmentId.name : "Maintenance",
            departmentCode: c.departmentId ? c.departmentId.code : "GENERAL",
            status: c.status,
            lifecycleState: c.lifecycleState || "ROUTED",
            doorNumber: c.doorNumber || (c.studentId ? c.studentId.doorNumber : "General"),
            studentName: c.studentId ? c.studentId.name : "Resident",
            studentPhone: c.studentId ? c.studentId.mobileNumber : "",
            assignedTo: c.assignedTo ? {
                id: c.assignedTo._id,
                _id: c.assignedTo._id,
                name: c.assignedTo.name,
                email: c.assignedTo.email,
                designation: c.assignedTo.designation || c.assignedTo.staffRole
            } : null,
            assignedAt: c.assignedAt,
            acceptedAt: c.acceptedAt,
            workStartedAt: c.workStartedAt,
            resolvedAt: c.resolvedAt,
            resolutionNote: c.resolutionNote,
            escalationLevel: c.escalationLevel || 0,
            media: c.media || [],
            workNotes: c.workNotes || [],
            feedback: c.feedback || null,
            createdAt: c.createdAt
        }));

        res.json({ success: true, count: sanitized.length, complaints: sanitized });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch department complaints", error: err.message });
    }
};

/**
 * Lists colleagues in the same department (for assignment by supervisor).
 */
exports.getDepartmentColleagues = async (req, res) => {
    try {
        const staff = await User.findById(req.user.id).lean();
        if (!staff) return res.status(404).json({ message: "Staff user not found" });

        const deptId = staff.departmentId;
        if (!deptId) return res.json({ success: true, colleagues: [] });

        const colleagues = await User.find({
            role: { $in: ["STAFF", "WIFI_INCHARGE"] },
            $or: [{ departmentId: deptId }, { authorizedDepartments: deptId }],
            isActive: true
        }, "name email staffRole designation employeeId phoneNumber isAvailable isSupervisor").lean();

        res.json({
            success: true,
            colleagues: colleagues.map(c => ({
                id: c._id,
                _id: c._id,
                name: c.name,
                email: c.email,
                designation: c.designation || c.staffRole || "Staff",
                employeeId: c.employeeId || "",
                phoneNumber: c.phoneNumber || "",
                isAvailable: c.isAvailable !== false,
                isSupervisor: Boolean(c.isSupervisor)
            }))
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch colleagues", error: err.message });
    }
};

/**
 * Claim an unassigned complaint in the staff member's department.
 */
const claimInFlightCounts = new Map();

exports.claimComplaint = async (req, res) => {
    try {
        const { id } = req.params;
        const staff = await User.findById(req.user.id);
        if (!staff) return res.status(404).json({ message: "Staff user not found" });
        if (staff.isActive === false) return res.status(403).json({ message: "Your account is deactivated." });

        const complaint = await Complaint.findById(id);
        if (!complaint) return res.status(404).json({ message: "Complaint not found" });

        // Prevent manual claims by unavailable employees unless emergency or explicit override reason
        const isUnavailable = staff.isAvailable === false || ["OFF_DUTY", "ON_LEAVE", "TEMPORARILY_UNAVAILABLE", "INACTIVE"].includes(staff.availabilityStatus);
        if (isUnavailable) {
            const isEmergency = complaint.priority === "Emergency" || Boolean(req.body?.emergencyOverride && String(req.body?.overrideReason || "").trim());
            if (!isEmergency) {
                return res.status(403).json({
                    message: `Claim blocked: Your availability status is '${staff.availabilityStatus || "OFF_DUTY"}'. Update availability or provide an authorized emergency override reason.`,
                    code: "EMPLOYEE_UNAVAILABLE"
                });
            }
            const AuditLog = require("../models/AuditLog");
            await AuditLog.create({
                action: "UNAVAILABLE_CLAIM_OVERRIDE",
                performedBy: { id: staff._id, name: staff.name, role: staff.role, email: staff.email || "" },
                target: { id: complaint._id, model: "Complaint", identifier: complaint.title },
                details: {
                    availabilityStatus: staff.availabilityStatus,
                    priority: complaint.priority,
                    overrideReason: String(req.body?.overrideReason || "Emergency priority response").trim()
                }
            }).catch(() => {});
        }

        // Ensure complaint belongs to staff member's department
        const authorizedDeptIds = [String(staff.departmentId), ...(staff.authorizedDepartments || []).map(String)];
        if (complaint.departmentId && !authorizedDeptIds.includes(String(complaint.departmentId))) {
            return res.status(403).json({ message: "Access denied: This complaint does not belong to your department." });
        }

        const expectedVersion = req.body?.expectedVersion !== undefined ? req.body.expectedVersion : req.body?.version;
        if (expectedVersion !== undefined && complaint.__v !== Number(expectedVersion)) {
            return res.status(409).json({
                message: "Conflict: This complaint was modified simultaneously by another session. Please refresh.",
                code: "STALE_UPDATE_CONFLICT",
                currentVersion: complaint.__v
            });
        }

        if (complaint.assignedTo && String(complaint.assignedTo) === String(staff._id)) {
            return res.status(200).json({
                success: true,
                message: "Job is already claimed by you.",
                isDuplicate: true,
                complaint
            });
        }

        if (complaint.assignedTo && String(complaint.assignedTo) !== String(staff._id) && !staff.isSupervisor) {
            return res.status(409).json({
                message: "Conflict: This complaint has already been claimed by or assigned to another staff member.",
                code: "CONCURRENT_ASSIGNMENT_CONFLICT"
            });
        }

        // Enforce employee active job capacity limit
        let maxLimit = staff.maxConcurrentJobs || 10;
        if (complaint.departmentId) {
            const dept = await Department.findById(complaint.departmentId, "workloadPolicy.maxActiveJobsPerEmployee").lean();
            if (dept?.workloadPolicy?.maxActiveJobsPerEmployee && !staff.maxConcurrentJobs) {
                maxLimit = dept.workloadPolicy.maxActiveJobsPerEmployee;
            }
        }
        const staffKey = String(staff._id);
        const priorInFlight = claimInFlightCounts.get(staffKey) || 0;
        claimInFlightCounts.set(staffKey, priorInFlight + 1);
        let updatedComplaint = null;
        const now = new Date();
        try {
            const activeJobsCount = await Complaint.countDocuments({
                assignedTo: staff._id,
                status: { $in: ["Pending", "In Progress", "Reopened"] },
                lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED"] }
            });
            if (activeJobsCount + priorInFlight >= maxLimit) {
                return res.status(409).json({
                    message: `Capacity limit reached: You already have ${activeJobsCount} active jobs (max: ${maxLimit}).`,
                    code: "CAPACITY_LIMIT_REACHED"
                });
            }

            const atomicFilter = {
                _id: complaint._id,
                ...(staff.isSupervisor ? {} : { assignedTo: null }),
                ...(expectedVersion !== undefined ? { __v: Number(expectedVersion) } : {})
            };
            updatedComplaint = await Complaint.findOneAndUpdate(
                atomicFilter,
                {
                    $set: {
                        assignedTo: staff._id,
                        assignedAt: now,
                        lifecycleState: "ASSIGNED",
                        status: "In Progress"
                    },
                    $push: {
                        statusHistory: {
                            status: "In Progress",
                            note: `Claimed and assigned to ${staff.name}`,
                            timestamp: now,
                            actor: staff.name,
                            actorId: staff._id,
                            staffId: staff._id
                        }
                    },
                    $inc: { __v: 1 }
                },
                { returnDocument: "after" }
            );
        } finally {
            const cur = claimInFlightCounts.get(staffKey) || 1;
            if (cur <= 1) claimInFlightCounts.delete(staffKey);
            else claimInFlightCounts.set(staffKey, cur - 1);
        }

        if (!updatedComplaint) {
            return res.status(409).json({
                message: "Conflict: This complaint was claimed simultaneously by another staff member.",
                code: "CONCURRENT_ASSIGNMENT_CONFLICT"
            });
        }

        await ComplaintEvent.create({
            complaintId: updatedComplaint._id,
            eventType: "ASSIGNED",
            actor: { id: staff._id, name: staff.name, role: staff.role },
            newState: { assignedTo: staff._id, staffName: staff.name, status: "In Progress" },
            note: `Staff member ${staff.name} claimed complaint for resolution`
        });

        const populatedComplaint = await Complaint.findById(updatedComplaint._id)
            .populate("studentId", "name fullName email doorNumber mobileNumber")
            .populate("assignedTo", "name email staffRole designation")
            .populate("departmentId", "name code");

        emitComplaintAssigned(populatedComplaint || updatedComplaint);
        emitComplaintStatusUpdated(populatedComplaint || updatedComplaint);

        res.json({ success: true, message: "Job claimed successfully", complaint: populatedComplaint || updatedComplaint });
    } catch (err) {
        res.status(500).json({ message: "Failed to claim job", error: err.message });
    }
};

/**
 * Assign a department complaint to a colleague (Supervisor or Management action).
 */
exports.assignDepartmentComplaint = async (req, res) => {
    try {
        const { id } = req.params;
        const { staffId, reason } = req.body;

        if (!staffId) return res.status(400).json({ message: "Target staffId is required." });

        const caller = await User.findById(req.user.id);
        const targetStaff = await User.findById(staffId);
        if (!targetStaff || !["STAFF", "WIFI_INCHARGE"].includes(targetStaff.role)) {
            return res.status(404).json({ message: "Target staff member not found." });
        }

        const isManagement = ["MAIN_ADMIN", "INCHARGE", "WARDEN", "HEADWARDEN"].includes(caller.role);
        const isSupervisor = Boolean(caller.isSupervisor);

        if (!isManagement && !isSupervisor) {
            return res.status(403).json({ message: "Access denied: Department supervisor or management privileges required to assign jobs." });
        }

        const complaint = await Complaint.findById(id);
        if (!complaint) return res.status(404).json({ message: "Complaint not found" });

        // Prevent manual claims by unavailable employees unless emergency or explicit override reason
        const isUnavailable = staff.isAvailable === false || ["OFF_DUTY", "ON_LEAVE", "TEMPORARILY_UNAVAILABLE", "INACTIVE"].includes(staff.availabilityStatus);
        if (isUnavailable) {
            const isEmergency = complaint.priority === "Emergency" || Boolean(req.body?.emergencyOverride && String(req.body?.overrideReason || "").trim());
            if (!isEmergency) {
                return res.status(403).json({
                    message: `Claim blocked: Your availability status is '${staff.availabilityStatus || "OFF_DUTY"}'. Update availability or provide an authorized emergency override reason.`,
                    code: "EMPLOYEE_UNAVAILABLE"
                });
            }
            const AuditLog = require("../models/AuditLog");
            await AuditLog.create({
                action: "UNAVAILABLE_CLAIM_OVERRIDE",
                performedBy: { id: staff._id, name: staff.name, role: staff.role, email: staff.email || "" },
                target: { id: complaint._id, model: "Complaint", identifier: complaint.title },
                details: {
                    availabilityStatus: staff.availabilityStatus,
                    priority: complaint.priority,
                    overrideReason: String(req.body?.overrideReason || "Emergency priority response").trim()
                }
            }).catch(() => {});
        }

        const now = new Date();
        const prevStaffId = complaint.assignedTo;
        complaint.assignedTo = targetStaff._id;
        complaint.assignedAt = now;
        complaint.lifecycleState = "ASSIGNED";
        complaint.status = "In Progress";

        const noteText = prevStaffId
            ? `Reassigned by supervisor ${caller.name} to ${targetStaff.name}. Reason: ${reason || 'Operational assignment'}`
            : `Assigned by supervisor ${caller.name} to ${targetStaff.name}`;

        complaint.statusHistory.push({
            status: "In Progress",
            note: noteText,
            timestamp: now,
            actor: caller.name,
            actorId: caller._id,
            staffId: targetStaff._id
        });
        await complaint.save();

        await ComplaintEvent.create({
            complaintId: complaint._id,
            eventType: prevStaffId ? "REASSIGNED" : "ASSIGNED",
            actor: { id: caller._id, name: caller.name, role: caller.role },
            newState: { assignedTo: targetStaff._id, staffName: targetStaff.name },
            note: noteText
        });

        const populatedComplaint = await Complaint.findById(complaint._id)
            .populate("studentId", "name fullName email doorNumber mobileNumber")
            .populate("assignedTo", "name email staffRole designation")
            .populate("departmentId", "name code");

        emitComplaintAssigned(populatedComplaint || complaint);
        emitComplaintStatusUpdated(populatedComplaint || complaint);

        // Notify assigned staff
        broadcastNotification({
            userIds: [targetStaff._id],
            type: "NEW_ASSIGNMENT",
            title: "New Job Assigned by Supervisor",
            message: `Supervisor ${caller.name} assigned you to: ${complaint.title}`,
            link: "/staff-dashboard"
        }).catch(() => { });

        res.json({ success: true, message: `Assigned to ${targetStaff.name}`, complaint: populatedComplaint || complaint });
    } catch (err) {
        res.status(500).json({ message: "Failed to assign complaint", error: err.message });
    }
};

/**
 * Lists active assigned jobs for the authenticated department staff member.
 * Strictly enforces Section 5.2 isolation!
 */
exports.getMyAssignedJobs = async (req, res) => {
    try {
        const staffId = req.user.id;
        const complaints = await Complaint.find({
            assignedTo: staffId,
            status: { $in: ["Pending", "In Progress", "Reopened"] },
            lifecycleState: { $nin: ["CONFIRMED", "CLOSED"] }
        })
            .populate("studentId", "name email doorNumber mobileNumber")
            .populate("departmentId", "name code")
            .sort({ priority: -1, createdAt: -1 })
            .lean();

        // Map strictly to permitted fields for employee visibility
        const sanitized = complaints.map(c => ({
            id: c._id,
            title: c.title,
            description: c.description,
            category: c.category,
            department: c.departmentId ? c.departmentId.name : "Maintenance",
            status: c.status,
            lifecycleState: c.lifecycleState || "ASSIGNED",
            doorNumber: c.doorNumber || (c.studentId ? c.studentId.doorNumber : "General"),
            studentName: c.studentId ? c.studentId.name : "Resident",
            studentPhone: c.studentId ? c.studentId.mobileNumber : "",
            assignedAt: c.assignedAt,
            acceptedAt: c.acceptedAt,
            workStartedAt: c.workStartedAt,
            escalationLevel: c.escalationLevel || 0,
            media: c.media || [],
            workNotes: c.workNotes || [],
            createdAt: c.createdAt
        }));

        res.json({ success: true, count: sanitized.length, jobs: sanitized });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch assigned jobs", error: err.message });
    }
};

/**
 * Lists historical completed jobs for this staff member.
 */
exports.getMyWorkHistory = async (req, res) => {
    try {
        const staffId = req.user.id;
        const history = await Complaint.find({
            assignedTo: staffId,
            status: "Resolved"
        })
            .populate("studentId", "name doorNumber mobileNumber")
            .sort({ resolvedAt: -1, createdAt: -1 })
            .limit(100)
            .lean();

        const sanitized = history.map(c => ({
            id: c._id,
            title: c.title,
            description: c.description,
            category: c.category,
            doorNumber: c.doorNumber || (c.studentId ? c.studentId.doorNumber : "General"),
            studentName: c.studentId ? c.studentId.name : "Resident",
            resolvedAt: c.resolvedAt,
            resolutionNote: c.resolutionNote,
            feedback: c.feedback || null,
            createdAt: c.createdAt
        }));

        res.json({ success: true, count: sanitized.length, history: sanitized });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch work history", error: err.message });
    }
};

/**
 * Acknowledge / Accept assignment
 */
exports.acceptJob = async (req, res) => {
    try {
        const { id } = req.params;
        const complaint = await Complaint.findOne({ _id: id, assignedTo: req.user.id });
        if (!complaint) return res.status(404).json({ message: "Complaint not found or not assigned to you." });

        if (complaint.acceptedAt || complaint.lifecycleState === "ACCEPTED") {
            return res.status(200).json({
                success: true,
                message: "Job already accepted.",
                isDuplicate: true,
                acceptedAt: complaint.acceptedAt,
                complaint
            });
        }

        const now = new Date();
        complaint.acceptedAt = now;
        complaint.lifecycleState = "ACCEPTED";
        complaint.statusHistory.push({
            status: complaint.status || "Pending",
            note: `Assignment accepted by ${req.user.name || 'Staff'}`,
            timestamp: now,
            actor: req.user.name || "Staff",
            actorId: req.user.id,
            staffId: req.user.id
        });
        await complaint.save();

        await ComplaintEvent.create({
            complaintId: complaint._id,
            eventType: "ACKNOWLEDGED",
            actor: { id: req.user.id, name: req.user.name || "Staff", role: req.user.role },
            newState: { lifecycleState: "ACCEPTED", acceptedAt: now },
            note: "Staff member acknowledged and accepted job responsibility"
        });

        const popComplaint = await Complaint.findById(complaint._id)
            .populate("studentId", "name fullName email doorNumber mobileNumber")
            .populate("assignedTo", "name email staffRole designation")
            .populate("departmentId", "name code");
        emitComplaintStatusUpdated(popComplaint || complaint);

        res.json({ success: true, message: "Job accepted successfully", acceptedAt: now });
    } catch (err) {
        res.status(500).json({ message: "Failed to accept job", error: err.message });
    }
};

/**
 * Start Work on assigned complaint
 */
exports.startWork = async (req, res) => {
    try {
        const { id } = req.params;
        const expectedVersion = req.body?.expectedVersion !== undefined ? req.body.expectedVersion : req.body?.version;

        const complaint = await Complaint.findById(id);
        if (!complaint) return res.status(404).json({ message: "Complaint not found." });

        if (complaint.assignedTo && String(complaint.assignedTo) !== String(req.user.id)) {
            return res.status(409).json({
                message: "Conflict: This complaint is assigned to another staff member and cannot be started by you.",
                code: "COMPLAINT_REASSIGNED_CONFLICT"
            });
        }
        if (!complaint.assignedTo) {
            return res.status(403).json({
                message: "Access denied: You must claim or be assigned to this complaint before starting work.",
                code: "NOT_ASSIGNED"
            });
        }

        if (expectedVersion !== undefined && complaint.__v !== Number(expectedVersion)) {
            return res.status(409).json({
                message: "Conflict: This complaint was modified by another session. Please refresh.",
                code: "STALE_UPDATE_CONFLICT",
                currentVersion: complaint.__v
            });
        }

        if (complaint.status === "In Progress") {
            return res.status(200).json({
                success: true,
                message: "Work is already in progress.",
                isDuplicate: true,
                workStartedAt: complaint.workStartedAt || complaint.updatedAt,
                complaint
            });
        }
        if (complaint.status === "Resolved") {
            return res.status(400).json({
                message: "Invalid transition: Cannot start work on a resolved complaint. The complaint must be reopened first."
            });
        }

        const now = new Date();
        const previousState = {
            status: complaint.status,
            lifecycleState: complaint.lifecycleState,
            workStartedAt: complaint.workStartedAt
        };

        complaint.workStartedAt = now;
        complaint.lifecycleState = "IN_PROGRESS";
        complaint.status = "In Progress";
        complaint.statusHistory.push({
            status: "In Progress",
            note: `Work commenced by ${req.user.name || 'Staff'}`,
            timestamp: now,
            actor: req.user.name || "Staff",
            actorId: req.user.id,
            staffId: req.user.id
        });
        await complaint.save();

        await ComplaintEvent.create({
            complaintId: complaint._id,
            eventType: "WORK_STARTED",
            actor: { id: req.user.id, name: req.user.name || "Staff", role: req.user.role },
            previousState,
            newState: { status: "In Progress", lifecycleState: "IN_PROGRESS", workStartedAt: now },
            note: "Staff began physical or technical work on the complaint"
        });

        const popComplaint = await Complaint.findById(complaint._id)
            .populate("studentId", "name fullName email doorNumber mobileNumber")
            .populate("assignedTo", "name email staffRole designation")
            .populate("departmentId", "name code");
        emitComplaintStatusUpdated(popComplaint || complaint);

        res.json({ success: true, message: "Work started", workStartedAt: now });
    } catch (err) {
        if (err.name === "VersionError") {
            return res.status(409).json({
                message: "Conflict: This complaint was modified simultaneously by another session. Please refresh.",
                code: "STALE_UPDATE_CONFLICT"
            });
        }
        res.status(500).json({ message: "Failed to start work", error: err.message });
    }
};

/**
 * Add work notes and photo evidence
 */
exports.addWorkNote = async (req, res) => {
    try {
        const { id } = req.params;
        const { note, attachments } = req.body;
        if (!note || !note.trim()) return res.status(400).json({ message: "Note text is required." });

        const complaint = await Complaint.findOne({ _id: id, assignedTo: req.user.id });
        if (!complaint) return res.status(404).json({ message: "Complaint not found or not assigned to you." });

        const now = new Date();
        complaint.workNotes.push({
            note: note.trim(),
            addedBy: req.user.id,
            addedByName: req.user.name || "Staff",
            addedAt: now,
            attachments: attachments || []
        });
        await complaint.save();

        await ComplaintEvent.create({
            complaintId: complaint._id,
            eventType: "NOTE_ADDED",
            actor: { id: req.user.id, name: req.user.name || "Staff", role: req.user.role },
            note: note.trim(),
            metadata: { attachmentsCount: (attachments || []).length }
        });

        res.json({ success: true, workNotes: complaint.workNotes });
    } catch (err) {
        res.status(500).json({ message: "Failed to add work note", error: err.message });
    }
};

/**
 * Mark Work Completed
 */
exports.completeWork = async (req, res) => {
    try {
        const { id } = req.params;
        const resolutionNote = (req.body.resolutionNote || req.body.resolutionNotes || "").trim();
        const afterPhotos = req.body.afterPhotos;
        const expectedVersion = req.body?.expectedVersion !== undefined ? req.body.expectedVersion : req.body?.version;

        if (!resolutionNote) {
            return res.status(400).json({ message: "A resolution note describing the completed work is required." });
        }

        const complaint = await Complaint.findById(id);
        if (!complaint) return res.status(404).json({ message: "Complaint not found." });

        // Conflict check: Reassigned to another staff member
        if (complaint.assignedTo && String(complaint.assignedTo) !== String(req.user.id)) {
            return res.status(409).json({
                message: "Conflict: This complaint was reassigned to another staff member and can no longer be resolved by you.",
                code: "COMPLAINT_REASSIGNED_CONFLICT"
            });
        }
        if (!complaint.assignedTo) {
            return res.status(403).json({
                message: "Access denied: You must be assigned to this complaint before resolving it.",
                code: "NOT_ASSIGNED"
            });
        }

        // Stale update check
        if (expectedVersion !== undefined && complaint.__v !== Number(expectedVersion)) {
            return res.status(409).json({
                message: "Conflict: This complaint was updated by another session. Please refresh.",
                code: "STALE_UPDATE_CONFLICT",
                currentVersion: complaint.__v
            });
        }

        // Idempotent duplicate check
        if (complaint.status === "Resolved") {
            return res.status(200).json({
                success: true,
                message: "Complaint is already marked as resolved.",
                isDuplicate: true,
                complaint
            });
        }

        // Invalid transition check: cannot resolve un-started complaint
        if (complaint.status === "Pending") {
            return res.status(400).json({
                message: "Invalid transition: Cannot mark work completed before starting work."
            });
        }

        const now = new Date();
        const previousState = {
            status: complaint.status,
            lifecycleState: complaint.lifecycleState,
            resolvedAt: complaint.resolvedAt
        };

        complaint.status = "Resolved";
        complaint.lifecycleState = "AWAITING_STUDENT_CONFIRMATION";
        complaint.resolvedAt = now;
        complaint.resolutionNote = resolutionNote.trim();

        if (Array.isArray(afterPhotos) && afterPhotos.length > 0) {
            complaint.afterPhotos = afterPhotos;
        }

        complaint.statusHistory.push({
            status: "Resolved",
            note: `Work completed by ${req.user.name || 'Staff'}. Note: ${resolutionNote}`,
            timestamp: now,
            actor: req.user.name || "Staff",
            actorId: req.user.id,
            staffId: req.user.id
        });
        await complaint.save();

        await ComplaintEvent.create({
            complaintId: complaint._id,
            eventType: "WORK_COMPLETED",
            actor: { id: req.user.id, name: req.user.name || "Staff", role: req.user.role },
            previousState,
            newState: { status: "Resolved", lifecycleState: "AWAITING_STUDENT_CONFIRMATION", resolvedAt: now },
            note: resolutionNote.trim()
        });

        await AuditLog.create({
            action: "COMPLAINT_RESOLVED",
            performedBy: { id: req.user.id, name: req.user.name || "Staff", role: req.user.role, email: req.user.email || "" },
            target: { id: complaint._id, model: "Complaint", identifier: complaint.title },
            details: { resolutionNote: resolutionNote.trim(), outcome: "SUCCESS" }
        }).catch(e => console.error("AuditLog error:", e.message));

        // Notify student that work is done & pending confirmation
        broadcastNotification({
            userIds: [complaint.studentId],
            type: "COMPLAINT_RESOLVED_PENDING_CONFIRMATION",
            title: "Maintenance Work Completed",
            message: `Technician completed work on "${complaint.title}". Please verify and confirm resolution.`,
            link: "/student-dashboard/complaints"
        }).catch(() => { });

        const popComplaint = await Complaint.findById(complaint._id)
            .populate("studentId", "name fullName email doorNumber mobileNumber")
            .populate("assignedTo", "name email staffRole designation")
            .populate("departmentId", "name code");
        emitComplaintStatusUpdated(popComplaint || complaint);

        res.json({ success: true, message: "Work marked completed. Awaiting student verification.", resolvedAt: now });
    } catch (err) {
        if (err.name === "VersionError") {
            return res.status(409).json({
                message: "Conflict: This complaint was modified simultaneously by another session. Please refresh.",
                code: "STALE_UPDATE_CONFLICT"
            });
        }
        res.status(500).json({ message: "Failed to mark work completed", error: err.message });
    }
};

/**
 * Record a delay or blocked progress on a complaint
 */
exports.recordDelay = async (req, res) => {
    try {
        const { id } = req.params;
        const { reason, delayReason } = req.body;
        const delayNote = (reason || delayReason || "").trim();
        if (!delayNote) return res.status(400).json({ message: "A reason for work delay/blockage is required." });

        const complaint = await Complaint.findById(id);
        if (!complaint) return res.status(404).json({ message: "Complaint not found." });

        if (complaint.assignedTo && String(complaint.assignedTo) !== String(req.user.id)) {
            return res.status(403).json({ message: "Access denied: Complaint is not assigned to you." });
        }

        const now = new Date();
        complaint.lifecycleState = "DELAYED";
        complaint.workNotes.push({
            note: `[WORK DELAYED / BLOCKED]: ${delayNote}`,
            addedBy: req.user.id,
            addedByName: req.user.name || "Staff",
            addedAt: now,
            isDelay: true
        });
        complaint.statusHistory.push({
            status: complaint.status,
            note: `Work progress delayed: ${delayNote}`,
            timestamp: now,
            actor: req.user.name || "Staff",
            actorId: req.user.id
        });
        await complaint.save();

        await ComplaintEvent.create({
            complaintId: complaint._id,
            eventType: "WORK_DELAYED",
            actor: { id: req.user.id, name: req.user.name || "Staff", role: req.user.role },
            newState: { lifecycleState: "DELAYED", delayReason: delayNote },
            note: delayNote
        });

        const popComplaint = await Complaint.findById(complaint._id)
            .populate("studentId", "name fullName email doorNumber mobileNumber")
            .populate("assignedTo", "name email staffRole designation")
            .populate("departmentId", "name code");
        emitComplaintStatusUpdated(popComplaint || complaint);

        res.json({ success: true, message: "Delay reported successfully", complaint: popComplaint || complaint });
    } catch (err) {
        res.status(500).json({ message: "Failed to record delay", error: err.message });
    }
};

/**
 * Append-only Event History for an assigned complaint
 */
exports.getComplaintTimeline = async (req, res) => {
    try {
        const { id } = req.params;
        const complaint = await Complaint.findById(id);
        if (!complaint) return res.status(404).json({ message: "Complaint not found" });

        // Prevent manual claims by unavailable employees unless emergency or explicit override reason
        const isUnavailable = staff.isAvailable === false || ["OFF_DUTY", "ON_LEAVE", "TEMPORARILY_UNAVAILABLE", "INACTIVE"].includes(staff.availabilityStatus);
        if (isUnavailable) {
            const isEmergency = complaint.priority === "Emergency" || Boolean(req.body?.emergencyOverride && String(req.body?.overrideReason || "").trim());
            if (!isEmergency) {
                return res.status(403).json({
                    message: `Claim blocked: Your availability status is '${staff.availabilityStatus || "OFF_DUTY"}'. Update availability or provide an authorized emergency override reason.`,
                    code: "EMPLOYEE_UNAVAILABLE"
                });
            }
            const AuditLog = require("../models/AuditLog");
            await AuditLog.create({
                action: "UNAVAILABLE_CLAIM_OVERRIDE",
                performedBy: { id: staff._id, name: staff.name, role: staff.role, email: staff.email || "" },
                target: { id: complaint._id, model: "Complaint", identifier: complaint.title },
                details: {
                    availabilityStatus: staff.availabilityStatus,
                    priority: complaint.priority,
                    overrideReason: String(req.body?.overrideReason || "Emergency priority response").trim()
                }
            }).catch(() => {});
        }

        // Anti-ragging isolation
        if (complaint.isAntiRagging || complaint.isConfidential || (complaint.category && complaint.category.match(/ragging/i))) {
            const isAuthorizedAdmin = ["MAIN_ADMIN", "INCHARGE"].includes(req.user?.role);
            const isAntiRaggingSpecialist = (req.user?.dashboardPermissions || []).includes("ANTI_RAGGING");
            const isStudentOwner = String(complaint.studentId) === String(req.user.id);
            if (!isAuthorizedAdmin && !isAntiRaggingSpecialist && !isStudentOwner) {
                return res.status(403).json({
                    message: "Access denied: Strictly confidential Anti-Ragging clearance required",
                    code: "ANTI_RAGGING_CONFIDENTIALITY_BOUNDARY"
                });
            }
        }

        // Student isolation: must be owner or roommate
        if (req.user.role === "STUDENT" && String(complaint.studentId) !== String(req.user.id)) {
            const isRoommate = Boolean(req.user.doorNumber && complaint.doorNumber && req.user.doorNumber === complaint.doorNumber);
            if (!isRoommate) {
                return res.status(403).json({ message: "Access denied: You can only view timeline for your own complaints." });
            }
        }

        // Staff isolation: If staff, must be assigned to them or supervisor
        if (req.user.role === "STAFF" && String(complaint.assignedTo) !== String(req.user.id) && !req.user.isSupervisor) {
            return res.status(403).json({ message: "Access denied: You can only view timeline for complaints assigned to you." });
        }

        let events = await ComplaintEvent.find({ complaintId: complaint._id }).sort({ timestamp: 1 }).lean();
        if (req.user.role === "STUDENT") {
            events = events.filter(e => !["ESCALATED", "MANAGEMENT_ACKNOWLEDGED", "NOTIFICATION_SENT"].includes(e.eventType));
        }
        res.json({ success: true, count: events.length, events });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch complaint timeline", error: err.message });
    }
};

/**
 * Self-service availability status update for the authenticated employee/staff.
 */
exports.updateMyAvailability = async (req, res) => {
    try {
        const { availabilityStatus, status, shift, isAvailable, reason } = req.body;
        const { updateEmployeeAvailability } = require("../services/staffLifecycleService");

        const result = await updateEmployeeAvailability({
            staffId: req.user.id,
            availabilityStatus,
            status,
            shift,
            isAvailable,
            reason,
            actor: {
                id: req.user.id,
                name: req.user.name,
                role: req.user.role,
                email: req.user.email
            }
        });

        res.json({
            success: true,
            message: "Availability status updated successfully",
            ...result
        });
    } catch (err) {
        res.status(400).json({ message: err.message || "Failed to update availability" });
    }
};


