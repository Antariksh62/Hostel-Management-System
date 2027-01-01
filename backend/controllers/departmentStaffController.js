const Complaint = require("../models/Complaint");
const { unlink } = require("node:fs/promises");
const ComplaintEvent = require("../models/ComplaintEvent");
const AuditLog = require("../models/AuditLog");
const Department = require("../models/Department");
const { User } = require("../models/User");
const { broadcastNotification } = require("../services/notificationService");
const { emitComplaintAssigned, emitComplaintStatusUpdated } = require("../socket");
const { hasAntiRaggingAccess, canAccessComplaint, AR_DENIED_RESPONSE } = require("../utils/antiRaggingAccess");
const { canViewComplaint, complaintVisibility, actingSupervisorDepartments } = require("../services/complaintVisibility");
const { getConfidentialDepartmentIds } = require("../utils/departmentPolicy");
const { escapeRegex } = require("../utils/sanitize");

const UNAVAILABLE_STATUSES = ["OFF_DUTY", "ON_LEAVE", "TEMPORARILY_UNAVAILABLE", "INACTIVE"];
const OPEN_WORK_STATUSES = ["Pending", "In Progress", "Reopened"];
const NON_CLAIMABLE_STATES = ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED", "ADMINISTRATIVELY_CLOSED"];

/**
 * Unavailable employees only take new work for Emergency complaints or with an explicit override reason (audited).
 * Returns an error payload when blocked, otherwise null.
 */
async function checkAvailabilityOverride(employee, complaint, body = {}) {
    const isUnavailable = employee.isAvailable === false || UNAVAILABLE_STATUSES.includes(employee.availabilityStatus);
    if (!isUnavailable) return null;
    const overrideReason = String(body?.overrideReason || "").trim();
    const isEmergency = complaint.priority === "Emergency" || Boolean(body?.emergencyOverride && overrideReason);
    if (!isEmergency) {
        return {
            message: `Claim blocked: The employee's availability status is '${employee.availabilityStatus || "OFF_DUTY"}'. Update availability or provide an authorized emergency override reason.`,
            code: "EMPLOYEE_UNAVAILABLE"
        };
    }
    await AuditLog.create({
        action: "UNAVAILABLE_CLAIM_OVERRIDE",
        performedBy: { id: employee._id, name: employee.name, role: employee.role, email: employee.email || "" },
        target: { id: complaint._id, model: "Complaint", identifier: complaint.title },
        details: {
            availabilityStatus: employee.availabilityStatus,
            priority: complaint.priority,
            overrideReason: overrideReason || "Emergency priority response"
        }
    }).catch(() => {});
    return null;
}

/**
 * Returns department info, supervisor status, and team summary for authenticated staff.
 */
exports.getMyDepartmentInfo = async (req, res) => {
    try {
        const staff = await User.findById(req.user.id).populate("departmentId", "name code description template complaintCategories supervisor modules permissions accessRoles").lean();
        if (!staff) return res.status(404).json({ message: "Staff user not found" });

        let department = staff.departmentId;

        // Department comes only from explicit assignment (never inferred from free-text designations)
        if (!department && staff.role === "WIFI_INCHARGE") {
            department = await Department.findOne({ code: "WIFI" }).lean();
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
                modules: Array.isArray(department.modules) && department.modules.length ? department.modules : ["assigned_work", "work_history"],
                permissions: department.permissions || {},
                accessRoles: department.accessRoles || ["STAFF"],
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

        // Department comes only from explicit assignment (never inferred from free-text designations)
        let deptId = staff.departmentId;
        if (!deptId && staff.role === "WIFI_INCHARGE") {
            const deptDoc = await Department.findOne({ code: "WIFI" });
            if (deptDoc) deptId = deptDoc._id;
        }

        const filter = { securityDeskIntake: { $ne: true } };

        // Department isolation: Only complaints belonging to this staff's department(s)
        const actingDepartments = await actingSupervisorDepartments(staff._id);
        const authorizedIds = [deptId, ...(staff.authorizedDepartments || []), ...actingDepartments].filter(Boolean);
        if (authorizedIds.length) {
            filter.departmentId = { $in: authorizedIds };
        } else {
            filter.assignedTo = staff._id;
        }

        // Anti-Ragging isolation barrier (department membership never grants access)
        if (!hasAntiRaggingAccess(staff)) {
            filter.isAntiRagging = { $ne: true };
            filter.isConfidential = { $ne: true };
            const confidentialIds = (await getConfidentialDepartmentIds()).map(String);
            if (filter.departmentId?.$in) {
                filter.departmentId.$in = filter.departmentId.$in.filter(d => !confidentialIds.includes(String(d)));
            } else if (confidentialIds.length) {
                filter.departmentId = { $nin: confidentialIds };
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
            const safeSearch = escapeRegex(String(search).trim());
            if (safeSearch) {
                filter.$or = [
                    { title: { $regex: safeSearch, $options: "i" } },
                    { description: { $regex: safeSearch, $options: "i" } },
                    { doorNumber: { $regex: safeSearch, $options: "i" } }
                ];
            }
        }

        filter.$and = [...(filter.$and || []), await complaintVisibility(staff)];
        const total = await Complaint.countDocuments(filter);
        res.set("X-Total-Count", String(total));

        let query = Complaint.find(filter)
            .populate("studentId", "name email prn doorNumber mobileNumber")
            .populate("assignedTo", "name email staffRole designation")
            .populate("departmentId", "name code")
            .sort({ priority: -1, createdAt: -1 });

        let pagination = null;
        if (req.query.page) {
            const pageNum = Math.max(parseInt(req.query.page, 10) || 1, 1);
            const limitNum = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
            const skip = (pageNum - 1) * limitNum;
            const totalPages = Math.max(1, Math.ceil(total / limitNum));
            query = query.skip(skip).limit(limitNum);
            pagination = { total, page: pageNum, limit: limitNum, totalPages, hasMore: pageNum < totalPages };
        } else {
            const safeLimit = req.query.limit ? Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 500) : 500;
            query = query.limit(safeLimit);
        }

        const complaints = await query.lean();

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
            studentPrn: c.studentId?.prn || "",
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
            requireAfterPhoto: Boolean(c.requireAfterPhoto),
            escalationLevel: c.escalationLevel || 0,
            media: c.media || [],
            workNotes: c.workNotes || [],
            feedback: c.feedback || null,
            createdAt: c.createdAt
        }));

        res.json({
            success: true,
            count: sanitized.length,
            total,
            ...(pagination ? { pagination } : {}),
            complaints: sanitized
        });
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

        const complaint = await Complaint.findOne({ _id: id, securityDeskIntake: { $ne: true } });
        if (!complaint) return res.status(404).json({ message: "Complaint not found" });
        if (!canAccessComplaint(staff, complaint)) return res.status(403).json(AR_DENIED_RESPONSE);

        // Ensure complaint belongs to staff member's department (unrouted complaints are management-only)
        const authorizedDeptIds = [String(staff.departmentId), ...(staff.authorizedDepartments || []).map(String)];
        if (!complaint.departmentId || !authorizedDeptIds.includes(String(complaint.departmentId))) {
            return res.status(403).json({ message: "Access denied: This complaint does not belong to your department." });
        }

        if (complaint.isArchived || !OPEN_WORK_STATUSES.includes(complaint.status) || NON_CLAIMABLE_STATES.includes(complaint.lifecycleState)) {
            return res.status(409).json({ message: "Only open complaints can be claimed.", code: "COMPLAINT_NOT_OPEN" });
        }

        // Prevent manual claims by unavailable employees unless emergency or explicit override reason
        const availabilityBlock = await checkAvailabilityOverride(staff, complaint, req.body);
        if (availabilityBlock) return res.status(403).json(availabilityBlock);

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
                status: { $in: OPEN_WORK_STATUSES },
                lifecycleState: { $nin: NON_CLAIMABLE_STATES }
            });
            if (activeJobsCount + priorInFlight >= maxLimit) {
                return res.status(409).json({
                    message: `Capacity limit reached: You already have ${activeJobsCount} active jobs (max: ${maxLimit}).`,
                    code: "CAPACITY_LIMIT_REACHED"
                });
            }

            const atomicFilter = {
                _id: complaint._id,
                departmentId: complaint.departmentId,
                isArchived: { $ne: true },
                status: { $in: OPEN_WORK_STATUSES },
                lifecycleState: { $nin: NON_CLAIMABLE_STATES },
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
                message: "Conflict: This complaint changed before it could be claimed. Please refresh.",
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
        if (!caller) return res.status(404).json({ message: "User not found" });
        const targetStaff = await User.findById(staffId);
        if (!targetStaff || !["STAFF", "WIFI_INCHARGE"].includes(targetStaff.role) || targetStaff.isActive === false) {
            return res.status(404).json({ message: "Target staff member not found." });
        }

        const isManagement = ["MAIN_ADMIN", "INCHARGE", "WARDEN", "HEADWARDEN"].includes(caller.role);
        const isSupervisor = Boolean(caller.isSupervisor);

        if (!isManagement && !isSupervisor) {
            return res.status(403).json({ message: "Access denied: Department supervisor or management privileges required to assign jobs." });
        }

        const complaint = await Complaint.findOne({ _id: id, securityDeskIntake: { $ne: true } });
        if (!complaint) return res.status(404).json({ message: "Complaint not found" });
        if (caller.role === "WARDEN" && complaint.isSecurity && !await canViewComplaint(caller, complaint)) return res.status(403).json({ message: "Complaint is outside your scope." });
        if (!canAccessComplaint(caller, complaint)) return res.status(403).json(AR_DENIED_RESPONSE);
        if (!canAccessComplaint(targetStaff, complaint)) {
            return res.status(400).json({
                message: "Cannot assign a confidential Anti-Ragging complaint to a staff member without Anti-Ragging clearance.",
                code: "ANTI_RAGGING_CLEARANCE_REQUIRED"
            });
        }

        // Department scope: target must belong to the complaint's department; supervisors only within their own
        const complaintDept = String(complaint.departmentId || "");
        const inDept = (u) => [String(u.departmentId || ""), ...(u.authorizedDepartments || []).map(String)].includes(complaintDept);
        if (!complaintDept || !inDept(targetStaff)) {
            return res.status(400).json({ message: "Target staff member does not belong to this complaint's department." });
        }
        if (!isManagement && !inDept(caller)) {
            return res.status(403).json({
                message: "Access denied: Department supervisors can only assign complaints within their own department.",
                code: "UNAUTHORIZED_DEPARTMENT_ACCESS"
            });
        }

        // Unavailable target staff only receive work for emergencies or with an explicit override reason
        const availabilityBlock = await checkAvailabilityOverride(targetStaff, complaint, req.body);
        if (availabilityBlock) return res.status(403).json(availabilityBlock);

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
            entityId: complaint.id,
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
        const complaint = await Complaint.findOne({ _id: id, securityDeskIntake: { $ne: true }, assignedTo: req.user.id });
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

        const complaint = await Complaint.findOne({ _id: id, securityDeskIntake: { $ne: true } });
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

        if (complaint.lifecycleState === "IN_PROGRESS" && complaint.workStartedAt) {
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

        const complaint = await Complaint.findOne({ _id: id, securityDeskIntake: { $ne: true }, assignedTo: req.user.id });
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
    const photos = req.files?.images || [];
    let keepPhotos = false;
    try {
        const { id } = req.params;
        const resolutionNote = (req.body.resolutionNote || req.body.resolutionNotes || "").trim();
        const afterPhotos = req.body.afterPhotos;
        const expectedVersion = req.body?.expectedVersion !== undefined ? req.body.expectedVersion : req.body?.version;

        if (!resolutionNote) {
            return res.status(400).json({ message: "A resolution note describing the completed work is required." });
        }

        const complaint = await Complaint.findOne({ _id: id, securityDeskIntake: { $ne: true } });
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
        if (complaint.requireAfterPhoto && photos.length === 0) {
            return res.status(400).json({ message: "Attach an after photo before resolving this complaint." });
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

        if (photos.length > 0) {
            complaint.afterPhotos = photos.map(photo => `/uploads/${photo.filename}`);
        } else if (Array.isArray(afterPhotos) && afterPhotos.length > 0) {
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
        keepPhotos = true;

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
            entityId: complaint.id,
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
    } finally {
        if (!keepPhotos) await Promise.all(photos.map(photo => unlink(photo.path).catch(() => {})));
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

        const complaint = await Complaint.findOne({ _id: id, securityDeskIntake: { $ne: true } });
        if (!complaint) return res.status(404).json({ message: "Complaint not found." });

        if (String(complaint.assignedTo || "") !== String(req.user.id)) {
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
        const complaint = await Complaint.findOne({ _id: id, securityDeskIntake: { $ne: true } });
        if (!complaint) return res.status(404).json({ message: "Complaint not found" });

        if (!canAccessComplaint(req.user, complaint)) return res.status(403).json(AR_DENIED_RESPONSE);
        if (!await canViewComplaint(req.user, complaint)) {
            return res.status(403).json({ message: "Complaint timeline access requires an assigned handler or reporter." });
        }

        // Student isolation: must be owner or roommate
        if (req.user.role === "STUDENT" && String(complaint.studentId) !== String(req.user.id)) {
            const isRoommate = Boolean(req.user.doorNumber && complaint.doorNumber && req.user.doorNumber === complaint.doorNumber);
            if (!isRoommate) {
                return res.status(403).json({ message: "Access denied: You can only view timeline for your own complaints." });
            }
        }

        // Staff isolation: assigned staff, or a supervisor of the complaint's department
        if (req.user.role === "STAFF" && String(complaint.assignedTo) !== String(req.user.id)) {
            const deptIds = [String(req.user.departmentId || ""), ...(req.user.authorizedDepartments || []).map(String)];
            if (!req.user.isSupervisor || !complaint.departmentId || !deptIds.includes(String(complaint.departmentId))) {
                return res.status(403).json({ message: "Access denied: You can only view timeline for complaints assigned to you." });
            }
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


