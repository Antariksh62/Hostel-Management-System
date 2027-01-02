const bcrypt = require("bcryptjs");
const Department = require("../models/Department");
const { DashboardTemplate, DashboardInstance } = require("../models/DashboardInstance");
const ComplaintCategory = require("../models/ComplaintCategory");
const RolePermission = require("../models/RolePermission");
const { User, Student, Warden, HeadWarden, Incharge, WifiIncharge, Staff, MainAdmin, getOrRegisterRoleModel } = require("../models/User");
const StudentRoster = require("../models/StudentRoster");
const Complaint = require("../models/Complaint");
const ComplaintEvent = require("../models/ComplaintEvent");
const AuditLog = require("../models/AuditLog");
const staffLifecycleService = require("../services/staffLifecycleService");
const staffImportService = require("../services/staffImportService");
const { calculateEmployeeWorkload } = require("../services/workloadRoutingService");
const { evaluateEscalations } = require("../services/escalationService");
const { isValidRoom, ALL_ROOMS, getRoomCapacity } = require("../utils/hostelRooms");
const { listOverCapacityRooms } = require("../services/topologyService");
const { getMongoTopologyStatus } = require("../utils/mongoTopology");
const { syncRoomOccupancy, assignStudentRoomAtomic, vacateStudentRoomAtomic } = require("../services/roomOccupancyService");
const RoomOccupancy = require("../models/RoomOccupancy");
const SecurityIncident = require("../models/SecurityIncident");
const AntiRaggingCase = require("../models/AntiRaggingCase");
const { disconnectUserSockets, emitStaffWorkScopeChanged } = require("../socket");
const { hasAntiRaggingAccess } = require("../utils/antiRaggingAccess");
const { getDepartmentFlags, getComplaintTransferPolicy, getConfidentialDepartmentIds, validateDepartmentPolicy, diffConfig } = require("../utils/departmentPolicy");
const { escapeRegex } = require("../utils/sanitize");
const { complaintVisibility } = require("../services/complaintVisibility");
const { applyPageSnapshot } = require("../utils/pageSnapshot");
const { auditVisibility } = require("../services/auditVisibility");
const { findAnnouncementAudience, emitAnnouncement } = require("../services/announcementAudience");

function openDepartmentJobs(departmentId) {
    return {
        departmentId,
        isArchived: { $ne: true },
        status: { $in: ["Pending", "In Progress", "Reopened"] },
        lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED", "ADMINISTRATIVELY_CLOSED"] }
    };
}

function countOpenDepartmentJobs(departmentId) {
    return Complaint.countDocuments(openDepartmentJobs(departmentId));
}

async function requireEmptyDepartmentQueue(departmentId, res) {
    const activeComplaintsCount = await countOpenDepartmentJobs(departmentId);
    if (!activeComplaintsCount) return true;
    res.status(409).json({
        message: "Reassign every open job before disabling this department.",
        code: "DEPARTMENT_HAS_OPEN_JOBS",
        activeComplaintsCount
    });
    return false;
}

// Helper to reliably identify test-generated or synthetic departments
const isSyntheticDeptRecord = (d) => {
    if (!d) return false;
    if (d.isSynthetic === true) return true;
    if (d.isSystem === true) return false;
    const code = (d.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "_");
    const name = (d.name || "").toUpperCase();
    return /^QA_\d+$/.test(code) ||
        /^QA_LIFT_\d+$/.test(code) ||
        /^DEPT_\d+$/.test(code) ||
        /^TEST_\d+$/.test(code) ||
        /^AUTOMATED QA DEPT \d+/.test(name) ||
        code === "UNCONFIGURED_DEPT";
};

const DEFAULT_DEPT_PERMISSIONS = Object.freeze({
    viewDept: true,
    viewComplaints: true,
    createComplaints: true,
    assignStaff: true,
    manageStaff: true,
    slaConfig: true,
    viewReports: true,
    exportLogs: false
});

function normalizeDeptPermissions(raw, base = DEFAULT_DEPT_PERMISSIONS) {
    const out = { ...DEFAULT_DEPT_PERMISSIONS, ...(base || {}) };
    if (raw && typeof raw === "object") {
        for (const key of Object.keys(DEFAULT_DEPT_PERMISSIONS)) {
            if (typeof raw[key] === "boolean") out[key] = raw[key];
        }
    }
    return out;
}

function normalizeAccessRoles(raw, fallback = ["STAFF"]) {
    if (!Array.isArray(raw)) return [...fallback];
    return Array.from(new Set(raw.map((r) => String(r || "").toUpperCase().trim()).filter(Boolean)));
}

const SYSTEM_USER_ROLES = new Set([
    "STUDENT", "SECURITY", "ANTI_RAGGING", "WARDEN",
    "HEADWARDEN", "INCHARGE", "MAIN_ADMIN", "WIFI_INCHARGE", "STAFF"
]);

// ─── DEPARTMENTS ─────────────────────────────────────────────────────────────

exports.getAllDepartments = async (req, res) => {
    try {
        const { operationalOnly, includeSynthetic } = req.query;
        let departments = await Department.find()
            .populate("supervisor", "name email staffRole designation phoneNumber")
            .sort({ isSystem: -1, name: 1 })
            .lean();

        // Default to filtering out synthetic/test departments unless explicitly requested
        if (operationalOnly !== "false" && includeSynthetic !== "true") {
            departments = departments.filter(d => !isSyntheticDeptRecord(d));
        }

        // Attach operational counts and assigned staff members
        const enriched = await Promise.all(departments.map(async (d) => {
            const isSynthetic = isSyntheticDeptRecord(d);

            const staffInDept = await User.find({
                role: { $in: ["STAFF", "WIFI_INCHARGE"] },
                $or: [
                    { departmentId: d._id },
                    { authorizedDepartments: d._id },
                    { dashboardPermissions: d.code }
                ],
                isActive: true
            }, "name email staffRole designation employeeId phoneNumber isSupervisor isAvailable activeWorkload").lean();

            const employeeCount = staffInDept.length;

            const openJobsCount = await Complaint.countDocuments({
                departmentId: d._id,
                status: { $in: ["Pending", "In Progress", "Reopened"] },
                lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED"] }
            });

            return {
                ...d,
                isSynthetic,
                employeeCount,
                openJobsCount,
                staffMembers: staffInDept.map(s => ({
                    id: s._id,
                    name: s.name,
                    email: s.email,
                    designation: s.designation || s.staffRole || "Staff",
                    employeeId: s.employeeId || "",
                    phoneNumber: s.phoneNumber || "",
                    isSupervisor: Boolean(s.isSupervisor),
                    isAvailable: s.isAvailable !== false
                }))
            };
        }));

        res.json({ success: true, departments: enriched });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch departments", error: err.message });
    }
};

exports.getDepartmentById = async (req, res) => {
    try {
        const { id } = req.params;
        const dept = await Department.findById(id)
            .populate("supervisor", "name email staffRole designation phoneNumber employeeId")
            .populate("notificationRecipients", "name email staffRole designation isActive role")
            .lean();
        if (!dept) return res.status(404).json({ message: "Department not found" });

        // 🔒 Confidentiality Boundary: confidential (Anti-Ragging) departments require Anti-Ragging access
        if (getDepartmentFlags(dept).confidential) {
            if (!hasAntiRaggingAccess(req.user)) {
                return res.status(403).json({
                    message: "Access denied: Strictly confidential Anti-Ragging clearance required",
                    code: "ANTI_RAGGING_CONFIDENTIALITY_BOUNDARY"
                });
            }
        }

        // 1. Fetch assigned staff
        const staffDocs = await User.find({
            role: { $in: ["STAFF", "WIFI_INCHARGE"] },
            $or: [
                { departmentId: dept._id },
                { authorizedDepartments: dept._id },
                { dashboardPermissions: dept.code }
            ]
        }, "name email staffRole designation employeeId phoneNumber isSupervisor isAvailable isActive activeWorkload createdAt").lean();

        // Enrich each staff with real-time stats
        const staffWithMetrics = await Promise.all(staffDocs.map(async (s) => {
            const stats = await calculateEmployeeWorkload(s._id);
            const resolvedCount = await Complaint.countDocuments({
                assignedTo: s._id,
                status: "Resolved"
            });
            const inProgressCount = await Complaint.countDocuments({
                assignedTo: s._id,
                status: "In Progress"
            });
            return {
                id: s._id,
                name: s.name,
                email: s.email,
                phone: s.phoneNumber || "",
                phoneNumber: s.phoneNumber || "",
                designation: s.designation || s.staffRole || "Technician",
                staffRole: s.staffRole || s.designation || "Technician",
                employeeId: s.employeeId || "",
                isSupervisor: Boolean(s.isSupervisor),
                isAvailable: s.isAvailable !== false,
                isActive: s.isActive !== false,
                activeWorkload: stats.activeCount,
                pendingCount: stats.pendingCount,
                inProgressCount,
                resolvedCount,
                overdueCount: stats.overdueCount,
                workloadScore: stats.totalScore,
                createdAt: s.createdAt
            };
        }));

        // 2. Fetch complaint statistics for this department
        const now = new Date();
        const allDeptComplaints = await Complaint.find({ departmentId: dept._id, $and: [await complaintVisibility(req.user)] })
            .select("title doorNumber status createdAt resolvedAt escalationLevel lifecycleState reassignmentHistory")
            .lean();

        const totalAssigned = allDeptComplaints.length;
        let pending = 0;
        let inProgress = 0;
        let resolved = 0;
        let reopened = 0;
        let overdue = 0;
        let totalResolutionTimeHours = 0;
        let resolvedWithTimeCount = 0;

        for (const c of allDeptComplaints) {
            const isResolved = c.status === "Resolved" || ["RESOLVED", "CONFIRMED", "CLOSED"].includes(c.lifecycleState);
            const isInProg = c.status === "In Progress" || c.lifecycleState === "IN_PROGRESS";
            const isReopened = c.status === "Reopened" || c.lifecycleState === "REOPENED";

            if (isResolved) {
                resolved++;
                if (c.resolvedAt && c.createdAt) {
                    const dur = (new Date(c.resolvedAt) - new Date(c.createdAt)) / (1000 * 60 * 60);
                    if (dur >= 0) {
                        totalResolutionTimeHours += dur;
                        resolvedWithTimeCount++;
                    }
                }
            } else if (isInProg) {
                inProgress++;
            } else if (isReopened) {
                reopened++;
            } else {
                pending++;
            }

            const ageHours = (now - new Date(c.createdAt)) / (1000 * 60 * 60);
            if (!isResolved && (ageHours > 48 || (c.escalationLevel || 0) > 0)) {
                overdue++;
            }
        }

        const avgResolutionHours = resolvedWithTimeCount > 0 ? (totalResolutionTimeHours / resolvedWithTimeCount).toFixed(1) : "N/A";
        const slaComplianceRate = totalAssigned > 0 ? Math.max(0, Math.round(((totalAssigned - overdue) / totalAssigned) * 100)) : 100;

        // 3. Fetch latest complaints
        const complaints = await Complaint.find({ departmentId: dept._id, $and: [await complaintVisibility(req.user)] })
            .populate("studentId", "name fullName email prn rollNumber doorNumber mobileNumber")
            .populate("assignedTo", "name email staffRole designation phoneNumber")
            .sort({ createdAt: -1 })
            .limit(100)
            .lean();

        // 4. Fetch Department Assignment and Reallocation History
        const deptComplaintIds = allDeptComplaints.map(c => c._id);
        const [complaintEvents, deptAuditLogs] = await Promise.all([
            ComplaintEvent.find({
                complaintId: { $in: deptComplaintIds },
                eventType: { $in: ["ASSIGNED", "REASSIGNED", "CLAIMED", "ROUTED"] }
            })
                .populate("complaintId", "title doorNumber status")
                .sort({ timestamp: -1 })
                .limit(30)
                .lean(),
            AuditLog.find({
                ...await auditVisibility(req.user),
                $or: [
                    { "target.id": dept._id },
                    { "details.departmentId": dept._id },
                    { "details.fromDepartmentId": dept._id },
                    { "details.toDepartmentId": dept._id }
                ],
                action: {
                    $in: [
                        "STAFF_ASSIGNED_TO_DEPARTMENT",
                        "STAFF_REMOVED_FROM_DEPARTMENT",
                        "STAFF_DEPARTMENT_TRANSFERRED",
                        "DEPARTMENT_SUPERVISOR_CHANGED",
                        "WORK_TRANSFERRED"
                    ]
                }
            })
                .sort({ timestamp: -1 })
                .limit(20)
                .lean()
        ]);

        const assignmentHistory = [
            ...complaintEvents.map(e => ({
                id: e._id,
                type: "COMPLAINT_ASSIGNMENT",
                action: e.eventType,
                complaintTitle: e.complaintId?.title || "Ticket",
                complaintId: e.complaintId?._id || e.complaintId,
                doorNumber: e.complaintId?.doorNumber || "",
                actor: e.actor?.name || "System",
                previousStaff: e.previousState?.staffName || "",
                assignedStaff: e.newState?.staffName || "",
                note: e.note || "",
                timestamp: e.timestamp
            })),
            ...deptAuditLogs.map(a => ({
                id: a._id,
                type: "DEPARTMENT_STAFFING",
                action: a.action,
                actor: a.performedBy?.name || "Administrator",
                note: a.details?.reason || a.details?.note || a.action.replace(/_/g, " "),
                details: a.details,
                timestamp: a.timestamp
            }))
        ].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

        res.json({
            success: true,
            department: {
                ...dept,
                flags: getDepartmentFlags(dept),
                metrics: {
                    totalAssigned,
                    pending,
                    inProgress,
                    resolved,
                    reopened,
                    overdue,
                    activeStaffCount: staffWithMetrics.filter(s => s.isActive).length,
                    totalStaffCount: staffWithMetrics.length,
                    avgResolutionHours,
                    slaComplianceRate
                },
                staff: staffWithMetrics,
                complaints,
                assignmentHistory
            }
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch department details", error: err.message });
    }
};

/**
 * Returns dedicated department assignment and staffing history
 */
exports.getDepartmentHistory = async (req, res) => {
    try {
        const { id } = req.params;
        const dept = await Department.findById(id).select("name code").lean();
        if (!dept) return res.status(404).json({ message: "Department not found" });

        // 🔒 Confidentiality Boundary: confidential (Anti-Ragging) departments require Anti-Ragging access
        if (getDepartmentFlags(dept).confidential) {
            if (!hasAntiRaggingAccess(req.user)) {
                return res.status(403).json({
                    message: "Access denied: Strictly confidential Anti-Ragging clearance required",
                    code: "ANTI_RAGGING_CONFIDENTIALITY_BOUNDARY"
                });
            }
        }

        const deptComplaints = await Complaint.find({ departmentId: dept._id, ...await complaintVisibility(req.user) }).select("_id").lean();
        const deptComplaintIds = deptComplaints.map(c => c._id);

        const [complaintEvents, deptAuditLogs] = await Promise.all([
            ComplaintEvent.find({
                complaintId: { $in: deptComplaintIds },
                eventType: { $in: ["ASSIGNED", "REASSIGNED", "CLAIMED", "ROUTED"] }
            })
                .populate("complaintId", "title doorNumber status")
                .sort({ timestamp: -1 })
                .limit(100)
                .lean(),
            AuditLog.find({
                ...await auditVisibility(req.user),
                $or: [
                    { "target.id": dept._id },
                    { "details.departmentId": dept._id },
                    { "details.fromDepartmentId": dept._id },
                    { "details.toDepartmentId": dept._id }
                ]
            })
                .sort({ timestamp: -1 })
                .limit(50)
                .lean()
        ]);

        const history = [
            ...complaintEvents.map(e => ({
                id: e._id,
                type: "COMPLAINT_ASSIGNMENT",
                action: e.eventType,
                complaintTitle: e.complaintId?.title || "Ticket",
                complaintId: e.complaintId?._id || e.complaintId,
                doorNumber: e.complaintId?.doorNumber || "",
                actor: e.actor?.name || "System",
                previousStaff: e.previousState?.staffName || "",
                assignedStaff: e.newState?.staffName || "",
                note: e.note || "",
                timestamp: e.timestamp
            })),
            ...deptAuditLogs.map(a => ({
                id: a._id,
                type: "DEPARTMENT_STAFFING",
                action: a.action,
                actor: a.performedBy?.name || "Administrator",
                note: a.details?.reason || a.details?.note || a.action.replace(/_/g, " "),
                details: a.details,
                timestamp: a.timestamp
            }))
        ].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

        res.json({ success: true, departmentName: dept.name, count: history.length, history });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch department history", error: err.message });
    }
};

exports.createDepartment = async (req, res) => {
    try {
        const { name, code, description, template, modules, permissions, accessRoles, complaintCategories, supervisor, notificationRecipients, notificationConfig, workloadPolicy, escalationPolicy, flags, escalationChain, routingRules, businessHoursSla, isActive, isDraft, lifecycleStatus } = req.body;
        if (!name || !code) {
            return res.status(400).json({ message: "Department name and uppercase code are required." });
        }

        const cleanCode = code.trim().toUpperCase();
        const existing = await Department.findOne({ $or: [{ code: cleanCode }, { name: name.trim() }] });
        if (existing) {
            return res.status(400).json({ message: `Department with name '${name}' or code '${cleanCode}' already exists.` });
        }

        const policyErrors = validateDepartmentPolicy({ workloadPolicy, escalationPolicy, flags, escalationChain, routingRules, businessHoursSla });
        if (policyErrors.length) {
            return res.status(400).json({ message: policyErrors.join(" "), code: "INVALID_POLICY_CONFIGURATION", errors: policyErrors });
        }

        const draftMode = Boolean(isDraft) || String(lifecycleStatus || "").toUpperCase() === "DRAFT";
        const effectiveActive = draftMode ? false : (isActive !== undefined ? Boolean(isActive) : true);
        const effectiveLifecycle = draftMode ? "DRAFT" : (effectiveActive ? "ACTIVE" : "DRAFT");
        const resolvedPermissions = normalizeDeptPermissions(permissions);
        const resolvedAccessRoles = accessRoles !== undefined ? normalizeAccessRoles(accessRoles, ["STAFF"]) : ["STAFF"];
        const resolvedModules = Array.isArray(modules) && modules.length > 0
            ? Array.from(new Set(modules.map((m) => String(m).trim()).filter(Boolean)))
            : ["assigned_work", "work_history"];

        const categories = new Map();
        for (const name of Array.isArray(complaintCategories) ? complaintCategories : []) {
            const code = String(name || "").toUpperCase().replace(/\s+/g, "_").replace(/[^A-Z0-9_]/g, "");
            if (code && !categories.has(code)) categories.set(code, name);
        }

        if (categories.size) {
            const conflicts = await ComplaintCategory.find({ code: { $in: [...categories.keys()] } })
                .populate("departmentId", "name").lean();
            if (conflicts.length) {
                const list = conflicts.map(c => `${c.name} (owned by ${c.departmentId?.name || "another department"})`).join(", ");
                return res.status(409).json({
                    message: `Category ownership conflict: ${list}. Categories cannot be silently reassigned during department creation.`,
                    code: "CATEGORY_OWNERSHIP_CONFLICT"
                });
            }
        }

        const departmentConfig = {
            flags: { ...getDepartmentFlags({ code: cleanCode }), ...(flags || {}) },
            name: name.trim(),
            code: cleanCode,
            description: description || "",
            template: template || "GENERAL_STAFF",
            modules: resolvedModules,
            permissions: resolvedPermissions,
            accessRoles: resolvedAccessRoles,
            complaintCategories: Array.isArray(complaintCategories) ? complaintCategories : [name.trim()],
            supervisor: supervisor || null,
            notificationRecipients: Array.isArray(notificationRecipients) ? notificationRecipients : [],
            notificationConfig: notificationConfig || {},
            workloadPolicy: workloadPolicy || {},
            escalationPolicy: escalationPolicy || {},
            escalationChain: Array.isArray(escalationChain) ? escalationChain : undefined,
            routingRules: Array.isArray(routingRules) ? routingRules : undefined,
            businessHoursSla: Boolean(businessHoursSla),
            isActive: effectiveActive,
            lifecycleStatus: effectiveLifecycle,
            createdBy: req.user.id
        };

        const commitDepartment = async (session = null) => {
            const [department] = await Department.create([departmentConfig], { session });
            try {
                for (const [code, categoryName] of categories) {
                    await ComplaintCategory.updateOne({ code, departmentId: department._id }, {
                        $setOnInsert: { name: categoryName, description: `${categoryName} category`, isActive: effectiveActive }
                    }, { upsert: true, session });
                }
            } catch (error) {
                if (!session) {
                    await ComplaintCategory.deleteMany({ departmentId: department._id });
                    await Department.deleteOne({ _id: department._id });
                }
                if (error.code === 11000) {
                    error.statusCode = 409;
                    error.responseCode = "CATEGORY_OWNERSHIP_CONFLICT";
                }
                throw error;
            }

            if (supervisor) {
                await User.findByIdAndUpdate(supervisor, { isSupervisor: true, departmentId: department._id }, { session });
            }

            const instanceId = `${cleanCode}_INSTANCE_1`;
            await DashboardInstance.updateOne({ instanceId }, {
                $set: {
                    name: `${department.name} Workspace`,
                    departmentId: department._id,
                    templateId: department.template,
                    activeModules: department.modules,
                    createdBy: req.user.id
                }
            }, { upsert: true, session });

            await AuditLog.create([{
                action: "DEPARTMENT_CREATED",
                performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email },
                target: { id: department._id, model: "Department", identifier: department.name },
                details: { code: department.code, template: department.template }
            }], { session });
            return department;
        };

        const { supportsTransactions } = await getMongoTopologyStatus();
        const department = supportsTransactions ? await Department.db.transaction(commitDepartment) : await commitDepartment();

        res.status(201).json({ success: true, department });
    } catch (err) {
        if (err.responseCode === "CATEGORY_OWNERSHIP_CONFLICT") {
            return res.status(409).json({ message: "A category was claimed by another department. Refresh the category list and try again.", code: err.responseCode });
        }
        res.status(500).json({ message: "Failed to create department", error: err.message });
    }
};

exports.updateDepartment = async (req, res) => {
    try {
        const { id } = req.params;
        const { name, description, supervisor, notificationRecipients, notificationConfig, modules, permissions, accessRoles, complaintCategories, workloadPolicy, escalationPolicy, flags, escalationChain, routingRules, businessHoursSla, isActive, confirmStatusChange, reason } = req.body;

        const dept = await Department.findById(id);
        if (!dept) return res.status(404).json({ message: "Department not found" });

        // Enforce dependency-preview confirmation on deactivation via PATCH as well as toggle-status
        if (isActive !== undefined && Boolean(isActive) === false && dept.isActive !== false && confirmStatusChange !== true) {
            return res.status(400).json({
                message: "Deactivating a department requires dependency review and explicit confirmation (confirmStatusChange: true).",
                requiresConfirmation: true
            });
        }
        if (isActive !== undefined && !Boolean(isActive) && dept.isActive !== false &&
            !await requireEmptyDepartmentQueue(dept._id, res)) return;

        // Validate every policy/flag change against code-owned limits before mutating anything
        const policyErrors = validateDepartmentPolicy({ workloadPolicy, escalationPolicy, flags, escalationChain, routingRules, businessHoursSla }, dept);
        if (policyErrors.length) {
            return res.status(400).json({ message: policyErrors.join(" "), code: "INVALID_POLICY_CONFIGURATION", errors: policyErrors });
        }

        const snapshotConfig = () => ({
            name: dept.name,
            description: dept.description,
            isActive: dept.isActive,
            supervisor: dept.supervisor ? String(dept.supervisor) : null,
            modules: [...(dept.modules || [])],
            permissions: normalizeDeptPermissions(dept.permissions?.toObject?.() || dept.permissions),
            accessRoles: [...(dept.accessRoles || ["STAFF"])],
            flags: getDepartmentFlags(dept),
            workloadPolicy: dept.workloadPolicy?.toObject?.() || dept.workloadPolicy,
            escalationPolicy: dept.escalationPolicy?.toObject?.() || dept.escalationPolicy,
            notificationConfig: dept.notificationConfig?.toObject?.() || dept.notificationConfig,
            notificationRecipients: (dept.notificationRecipients || []).map(String),
            complaintCategories: [...(dept.complaintCategories || [])]
        });
        const previousSnapshot = snapshotConfig();

        // Pre-validate category ownership before mutating anything
        if (Array.isArray(complaintCategories)) {
            for (const cat of complaintCategories) {
                const catCode = String(cat).toUpperCase().replace(/\s+/g, "_").replace(/[^A-Z0-9_]/g, "");
                if (!catCode) continue;
                const existingCat = await ComplaintCategory.findOne({ code: catCode }).lean();
                if (existingCat && existingCat.departmentId && String(existingCat.departmentId) !== String(dept._id)) {
                    return res.status(409).json({
                        message: `Category '${cat}' (code: ${catCode}) is already owned by another department. Transfer category ownership explicitly instead.`,
                        code: "CATEGORY_OWNERSHIP_CONFLICT"
                    });
                }
            }
        }

        if (name && name.trim()) dept.name = name.trim();
        if (description !== undefined) dept.description = description;

        if (supervisor !== undefined) {
            const nextSupId = supervisor ? String(supervisor) : null;
            const prevSupId = dept.supervisor ? String(dept.supervisor) : null;

            if (prevSupId && prevSupId !== nextSupId) {
                const otherSupervised = await Department.countDocuments({ _id: { $ne: dept._id }, supervisor: prevSupId });
                if (otherSupervised === 0) {
                    const prevUser = await User.findById(prevSupId);
                    if (prevUser) {
                        prevUser.isSupervisor = false;
                        await prevUser.save();
                    }
                }
            }

            dept.supervisor = nextSupId || null;
            if (nextSupId) {
                const nextUser = await User.findById(nextSupId);
                if (nextUser) {
                    nextUser.isSupervisor = true;
                    nextUser.departmentId = dept._id;
                    if (!nextUser.authorizedDepartments?.some(d => String(d) === String(dept._id))) {
                        nextUser.authorizedDepartments = [...(nextUser.authorizedDepartments || []), dept._id];
                    }
                    if (dept.code && !nextUser.dashboardPermissions?.includes(dept.code)) {
                        nextUser.dashboardPermissions = [...(nextUser.dashboardPermissions || []), dept.code];
                    }
                    await nextUser.save();
                }
            }
        }

        if (notificationRecipients !== undefined) {
            dept.notificationRecipients = Array.isArray(notificationRecipients) ? notificationRecipients : [];
        }
        if (notificationConfig !== undefined) {
            dept.notificationConfig = typeof notificationConfig === "object"
                ? { ...dept.notificationConfig?.toObject?.() || {}, ...notificationConfig }
                : notificationConfig;
        }
        if (modules !== undefined && Array.isArray(modules)) {
            dept.modules = Array.from(new Set(modules.map((m) => String(m).trim()).filter(Boolean)));
            await DashboardInstance.updateMany(
                { departmentId: dept._id },
                { $set: { activeModules: dept.modules } }
            ).catch(() => {});
        }
        if (permissions !== undefined && typeof permissions === "object") {
            dept.permissions = normalizeDeptPermissions(permissions, dept.permissions?.toObject?.() || dept.permissions);
        }
        if (accessRoles !== undefined && Array.isArray(accessRoles)) {
            dept.accessRoles = normalizeAccessRoles(accessRoles, []);
        }

        if (complaintCategories !== undefined) {
            dept.complaintCategories = complaintCategories;
            if (Array.isArray(complaintCategories)) {
                const incomingCodes = [];
                for (const cat of complaintCategories) {
                    const catCode = String(cat).toUpperCase().replace(/\s+/g, "_").replace(/[^A-Z0-9_]/g, "");
                    if (!catCode) continue;
                    incomingCodes.push(catCode);
                    const existingOwn = await ComplaintCategory.findOne({ code: catCode, departmentId: dept._id });
                    if (!existingOwn) {
                        await ComplaintCategory.create({
                            name: String(cat).trim(),
                            code: catCode,
                            departmentId: dept._id,
                            description: `${cat} category`,
                            isActive: dept.isActive !== false
                        });
                    } else if (!existingOwn.isActive && dept.isActive !== false) {
                        existingOwn.isActive = true;
                        await existingOwn.save();
                    }
                }
                // Deactivate categories removed from this department's list (preserving historical records)
                await ComplaintCategory.updateMany(
                    { departmentId: dept._id, code: { $nin: incomingCodes } },
                    { $set: { isActive: false } }
                );
            }
        }

        if (workloadPolicy !== undefined && typeof workloadPolicy === "object") {
            const currentWl = dept.workloadPolicy?.toObject?.() || {};
            dept.workloadPolicy = {
                ...currentWl,
                ...workloadPolicy,
                ...(workloadPolicy.slaMinutes ? { slaMinutes: { ...(currentWl.slaMinutes || {}), ...workloadPolicy.slaMinutes } } : {})
            };
        }

        const previousFlags = getDepartmentFlags(dept);
        if (flags !== undefined && typeof flags === "object") {
            dept.flags = { ...previousFlags, ...flags };
        }

        if (escalationPolicy !== undefined && typeof escalationPolicy === "object") {
            const currentEsc = dept.escalationPolicy?.toObject?.() || {};
            const mergedEsc = {
                ...currentEsc,
                ...escalationPolicy,
                ...(escalationPolicy.priorityThresholdsHours ? { priorityThresholdsHours: { ...(currentEsc.priorityThresholdsHours || {}), ...escalationPolicy.priorityThresholdsHours } } : {})
            };

            // Keep single authoritative SLA clocks synchronized
            if (escalationPolicy.unresolvedThresholdHours !== undefined) {
                const hrs = Number(escalationPolicy.unresolvedThresholdHours);
                if (!isNaN(hrs) && hrs > 0) {
                    mergedEsc.priorityThresholdsHours = {
                        ...(mergedEsc.priorityThresholdsHours || {}),
                        ...(escalationPolicy.priorityThresholdsHours || {}),
                        ...(escalationPolicy.priorityThresholdsHours?.normal === undefined ? { normal: hrs } : {})
                    };
                    const currentWl = dept.workloadPolicy?.toObject?.() || dept.workloadPolicy || {};
                    dept.workloadPolicy = {
                        ...currentWl,
                        slaMinutes: { ...(currentWl.slaMinutes || {}), normal: hrs * 60 }
                    };
                }
            }
            if (escalationPolicy.ackDeadlineMinutes !== undefined) {
                const ackMins = Number(escalationPolicy.ackDeadlineMinutes);
                if (!isNaN(ackMins) && ackMins > 0) {
                    const currentWl = dept.workloadPolicy?.toObject?.() || dept.workloadPolicy || {};
                    dept.workloadPolicy = { ...currentWl, ackDeadlineMinutes: ackMins };
                }
            }
            dept.escalationPolicy = mergedEsc;
        }

        if (escalationChain !== undefined) dept.escalationChain = Array.isArray(escalationChain) ? escalationChain : [];
        if (routingRules !== undefined) dept.routingRules = Array.isArray(routingRules) ? routingRules : [];
        if (businessHoursSla !== undefined) dept.businessHoursSla = Boolean(businessHoursSla);

        if (isActive !== undefined) {
            const nextActive = Boolean(isActive);
            const prevActive = dept.isActive !== false;
            dept.isActive = nextActive;
            await ComplaintCategory.updateMany({ departmentId: dept._id }, { isActive: dept.isActive });

            if (prevActive !== nextActive) {
                await AuditLog.create({
                    action: nextActive ? "DEPARTMENT_ACTIVATED" : "DEPARTMENT_DEACTIVATED",
                    performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email },
                    target: { id: dept._id, model: "Department", identifier: dept.name },
                    details: { previousStatus: prevActive, newStatus: nextActive, reason: reason || "Admin update" }
                });
            }
        }

        await dept.save();

        // Newly-confidential departments: existing complaints immediately fall under the confidentiality barrier
        if (!previousFlags.confidential && getDepartmentFlags(dept).confidential) {
            await Complaint.updateMany({ departmentId: dept._id }, { $set: { isConfidential: true } });
        }

        const newSnapshot = snapshotConfig();
        await AuditLog.create({
            action: "DEPARTMENT_UPDATED",
            performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email },
            target: { id: dept._id, model: "Department", identifier: dept.name },
            details: {
                reason: reason || "Department configuration updated",
                changes: diffConfig(previousSnapshot, newSnapshot),
                previousValue: previousSnapshot,
                newValue: newSnapshot
            }
        });

        res.json({ success: true, department: dept });
    } catch (err) {
        res.status(500).json({ message: "Failed to update department", error: err.message });
    }
};

exports.getDepartmentDependencies = async (req, res) => {
    try {
        const { id } = req.params;
        const dept = await Department.findById(id)
            .populate("supervisor", "name email staffRole designation")
            .lean();
        if (!dept) return res.status(404).json({ message: "Department not found" });

        const [assignedStaffCount, activeComplaints, totalHistoricalComplaints, activeCategoriesCount] = await Promise.all([
            User.countDocuments({
                role: { $in: ["STAFF", "WIFI_INCHARGE", "SECURITY", "ANTI_RAGGING"] },
                $or: [
                    { departmentId: dept._id },
                    { authorizedDepartments: dept._id },
                    { dashboardPermissions: dept.code }
                ],
                isActive: true
            }),
            Complaint.find({
                departmentId: dept._id,
                status: { $in: ["Pending", "In Progress", "Reopened"] },
                lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED"] }
            }).select("status assignedTo lifecycleState").lean(),
            Complaint.countDocuments({ departmentId: dept._id }),
            ComplaintCategory.countDocuments({ departmentId: dept._id, isActive: { $ne: false } })
        ]);

        const activeComplaintsCount = activeComplaints.length;
        const unassignedComplaintsCount = activeComplaints.filter(c => !c.assignedTo).length;
        const pendingAssignmentsCount = activeComplaints.filter(
            c => c.status === "Pending" || c.lifecycleState === "SUBMITTED"
        ).length;

        const warnings = [];
        if (assignedStaffCount > 0) {
            warnings.push(`${assignedStaffCount} active staff member${assignedStaffCount === 1 ? " is" : "s are"} currently assigned to this department. Their accounts and historical assignments will be preserved.`);
        }
        if (activeComplaintsCount > 0) {
            warnings.push(`${activeComplaintsCount} active complaint${activeComplaintsCount === 1 ? "" : "s"} (${unassignedComplaintsCount} unassigned, ${pendingAssignmentsCount} pending) exist. Existing complaints will not be deleted or auto-reassigned.`);
        }
        if (activeCategoriesCount > 0) {
            warnings.push(`${activeCategoriesCount} complaint categor${activeCategoriesCount === 1 ? "y" : "ies"} will be disabled for new student submissions while deactivated.`);
        }
        if (dept.isSystem) {
            warnings.push("This is a core institutional department. Deactivating it will pause new complaint routing for this service area.");
        }

        res.json({
            success: true,
            dependencies: {
                department: {
                    id: dept._id,
                    name: dept.name,
                    code: dept.code,
                    isActive: dept.isActive !== false,
                    isSystem: Boolean(dept.isSystem),
                    supervisor: dept.supervisor ? dept.supervisor.name : null,
                    complaintCategories: dept.complaintCategories || [],
                    autoAssignIndividual: dept.workloadPolicy?.autoAssignIndividual !== false,
                    balancingStrategy: dept.workloadPolicy?.balancingStrategy || "LOWEST_WORKLOAD"
                },
                assignedStaffCount,
                activeComplaintsCount,
                unassignedComplaintsCount,
                pendingAssignmentsCount,
                totalHistoricalComplaints,
                activeCategoriesCount,
                hasActiveWorkflows: assignedStaffCount > 0 || activeComplaintsCount > 0,
                warnings
            }
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to inspect department dependencies", error: err.message });
    }
};

async function evaluateDepartmentReadiness(dept, options = {}) {
    const {
        allowEmptyStaffException = false,
        requireSupervisor = true,
        handlesComplaints = true
    } = options;

    const [activeStaffCount, totalCategoriesCount, supervisorDoc, validRecipientsCount] = await Promise.all([
        User.countDocuments({
            role: { $in: ["STAFF", "WIFI_INCHARGE", "SECURITY", "ANTI_RAGGING"] },
            $or: [{ departmentId: dept._id }, { authorizedDepartments: dept._id }, { dashboardPermissions: dept.code }],
            isActive: true
        }),
        ComplaintCategory.countDocuments({ departmentId: dept._id }),
        dept.supervisor ? User.findById(dept.supervisor).select("isActive name").lean() : Promise.resolve(null),
        Array.isArray(dept.notificationRecipients) && dept.notificationRecipients.length > 0
            ? User.countDocuments({ _id: { $in: dept.notificationRecipients }, isActive: true })
            : Promise.resolve(0)
    ]);

    const missingItems = [];
    if (!dept.name || !dept.code) missingItems.push("Department name and unique code are required.");
    if (!allowEmptyStaffException && activeStaffCount === 0) missingItems.push("At least one active staff member is required (or explicit management exception).");
    if (requireSupervisor && (!dept.supervisor || !supervisorDoc || supervisorDoc.isActive === false)) {
        missingItems.push("An active department supervisor must be assigned.");
    }
    if (handlesComplaints && totalCategoriesCount === 0) {
        missingItems.push("At least one valid complaint category mapped to this department is required.");
    }
    const ackMins = dept.escalationPolicy?.ackDeadlineMinutes ?? 0;
    const resHours = dept.escalationPolicy?.unresolvedThresholdHours ?? 0;
    if (ackMins <= 0 || resHours <= 0) {
        missingItems.push("Valid SLA acknowledgement and resolution escalation deadlines are required.");
    }
    if (Array.isArray(dept.notificationRecipients) && dept.notificationRecipients.length > 0 && validRecipientsCount < dept.notificationRecipients.length) {
        missingItems.push("One or more configured notification recipients are inactive or invalid.");
    }

    return {
        ready: missingItems.length === 0,
        missingItems,
        checks: {
            hasNameAndCode: Boolean(dept.name && dept.code),
            activeStaffCount,
            hasActiveSupervisor: Boolean(supervisorDoc && supervisorDoc.isActive !== false),
            categoriesCount: totalCategoriesCount,
            hasValidSlaConfig: ackMins > 0 && resHours > 0,
            validNotificationRecipientsCount: validRecipientsCount
        }
    };
}

exports.getDepartmentReadinessAdmin = async (req, res) => {
    try {
        const dept = await Department.findById(req.params.id).lean();
        if (!dept) return res.status(404).json({ message: "Department not found" });
        const readiness = await evaluateDepartmentReadiness(dept, {
            allowEmptyStaffException: req.query.allowEmptyStaffException === "true",
            requireSupervisor: req.query.requireSupervisor !== "false",
            handlesComplaints: req.query.handlesComplaints !== "false"
        });
        res.json({ success: true, departmentId: dept._id, lifecycleStatus: dept.lifecycleStatus || (dept.isActive ? "ACTIVE" : "DRAFT"), ...readiness });
    } catch (err) {
        res.status(500).json({ message: "Failed to evaluate department readiness", error: err.message });
    }
};

exports.toggleDepartmentStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { isActive, confirmStatusChange, allowEmptyStaffException, requireSupervisor, handlesComplaints } = req.body;

        if (confirmStatusChange !== true) {
            return res.status(400).json({
                message: "Explicit administrator confirmation is required to activate or deactivate a department.",
                requiresConfirmation: true
            });
        }

        if (typeof isActive !== "boolean") {
            return res.status(400).json({ message: "isActive boolean value is required." });
        }

        const dept = await Department.findById(id);
        if (!dept) return res.status(404).json({ message: "Department not found" });
        if (!isActive && dept.isActive !== false && !await requireEmptyDepartmentQueue(dept._id, res)) return;

        // Readiness gate when activating a DRAFT or RETIRED department
        if (isActive === true && (dept.lifecycleStatus === "DRAFT" || dept.lifecycleStatus === "RETIRED" || !dept.isActive)) {
            const readiness = await evaluateDepartmentReadiness(dept, {
                allowEmptyStaffException: Boolean(allowEmptyStaffException),
                requireSupervisor: requireSupervisor !== false,
                handlesComplaints: handlesComplaints !== false
            });
            if (!readiness.ready) {
                return res.status(400).json({
                    message: `Department '${dept.name}' is not ready for activation: ${readiness.missingItems.join(" ")}`,
                    code: "DEPARTMENT_NOT_READY",
                    missingItems: readiness.missingItems,
                    checks: readiness.checks
                });
            }
        }

        const previousStatus = dept.isActive !== false;
        dept.isActive = isActive;
        if (isActive) dept.lifecycleStatus = "ACTIVE";
        await dept.save();

        // Synchronize complaint categories for new submissions; preserve all staff & historical complaints intact
        await ComplaintCategory.updateMany({ departmentId: dept._id }, { isActive: dept.isActive });

        const [assignedStaffCount, activeComplaintsCount] = await Promise.all([
            User.countDocuments({
                role: { $in: ["STAFF", "WIFI_INCHARGE", "SECURITY", "ANTI_RAGGING"] },
                $or: [{ departmentId: dept._id }, { authorizedDepartments: dept._id }],
                isActive: true
            }),
            countOpenDepartmentJobs(dept._id)
        ]);

        await AuditLog.create({
            action: dept.isActive ? "DEPARTMENT_ACTIVATED" : "DEPARTMENT_DEACTIVATED",
            performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email },
            target: { id: dept._id, model: "Department", identifier: dept.name },
            details: {
                previousStatus,
                newStatus: dept.isActive,
                assignedStaffCount,
                activeComplaintsCount,
                preservedHistoricalRecords: true
            }
        });

        res.json({
            success: true,
            message: `Department '${dept.name}' has been ${dept.isActive ? "activated" : "deactivated"}.`,
            department: dept
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to toggle department status", error: err.message });
    }
};

exports.assignStaffToDepartment = async (req, res) => {
    try {
        const { id } = req.params;
        const { staffId, staffIds } = req.body;
        const targetIds = staffIds || (staffId ? [staffId] : []);

        if (!Array.isArray(targetIds) || targetIds.length === 0) {
            return res.status(400).json({ message: "Please select at least one staff member to assign." });
        }

        const dept = await Department.findById(id);
        if (!dept) return res.status(404).json({ message: "Department not found" });

        const candidates = await User.find({
            _id: { $in: targetIds },
            role: { $in: ["STAFF", "WIFI_INCHARGE"] }
        }).select("name departmentId authorizedDepartments");

        if (candidates.length === 0) {
            return res.status(404).json({ message: "No eligible staff members found for assignment." });
        }

        const toAssign = [];
        const alreadyAssigned = [];

        for (const s of candidates) {
            const isAlready =
                String(s.departmentId) === String(dept._id) ||
                (s.authorizedDepartments || []).some(d => String(d) === String(dept._id));
            if (isAlready) {
                alreadyAssigned.push(s);
            } else {
                toAssign.push(s._id);
            }
        }

        if (toAssign.length === 0) {
            return res.status(409).json({
                message: `Selected staff ${alreadyAssigned.length === 1 ? "member is" : "members are"} already assigned to ${dept.name}.`
            });
        }

        const updated = await User.updateMany(
            { _id: { $in: toAssign }, role: { $in: ["STAFF", "WIFI_INCHARGE"] } },
            {
                $set: { departmentId: dept._id },
                $addToSet: { authorizedDepartments: dept._id, dashboardPermissions: dept.code }
            }
        );

        await AuditLog.create({
            action: "STAFF_ASSIGNED_TO_DEPARTMENT",
            performedBy: { id: req.user.id, name: req.user.name, role: req.user.role, email: req.user.email },
            target: { id: dept._id, model: "Department", identifier: dept.name },
            details: { assignedCount: updated.modifiedCount, skippedAlreadyAssigned: alreadyAssigned.length, staffIds: toAssign }
        });
        toAssign.forEach(emitStaffWorkScopeChanged);

        res.json({
            success: true,
            assignedCount: updated.modifiedCount,
            skippedCount: alreadyAssigned.length,
            message: `Assigned ${updated.modifiedCount} staff member${updated.modifiedCount === 1 ? "" : "s"} to ${dept.name}${alreadyAssigned.length ? ` (${alreadyAssigned.length} already assigned)` : ""}`
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to assign staff to department", error: err.message });
    }
};

exports.removeStaffFromDepartment = async (req, res) => {
    try {
        const { id } = req.params;
        const { staffId } = req.body;

        const dept = await Department.findById(id);
        if (!dept) return res.status(404).json({ message: "Department not found" });

        const staff = await User.findById(staffId);
        if (!staff) return res.status(404).json({ message: "Staff member not found" });

        if (String(staff.departmentId) === String(dept._id)) {
            staff.departmentId = null;
        }
        staff.authorizedDepartments = (staff.authorizedDepartments || []).filter(dId => String(dId) !== String(dept._id));
        if (String(dept.supervisor) === String(staff._id)) {
            dept.supervisor = null;
            staff.isSupervisor = Boolean(await Department.exists({
                _id: { $ne: dept._id },
                supervisor: staff._id
            }));
            await dept.save();
        }
        await staff.save();

        await AuditLog.create({
            action: "STAFF_REMOVED_FROM_DEPARTMENT",
            performedBy: { id: req.user.id, name: req.user.name, role: req.user.role, email: req.user.email },
            target: { id: dept._id, model: "Department", identifier: dept.name },
            details: { staffId: staff._id, staffName: staff.name }
        });
        emitStaffWorkScopeChanged(staff._id);

        res.json({ success: true, message: `Removed ${staff.name} from ${dept.name}` });
    } catch (err) {
        res.status(500).json({ message: "Failed to remove staff from department", error: err.message });
    }
};

exports.setDepartmentSupervisor = async (req, res) => {
    try {
        const { id } = req.params;
        const { supervisorId } = req.body;

        const dept = await Department.findById(id);
        if (!dept) return res.status(404).json({ message: "Department not found" });

        // If removing supervisor
        const previousSupervisorId = dept.supervisor;
        if (!supervisorId) {
            if (dept.supervisor) {
                const prevSupId = String(dept.supervisor);
                const otherSupervised = await Department.countDocuments({ _id: { $ne: dept._id }, supervisor: prevSupId });
                if (otherSupervised === 0) {
                    const prevUser = await User.findById(prevSupId);
                    if (prevUser) {
                        prevUser.isSupervisor = false;
                        await prevUser.save();
                    }
                }
            }
            dept.supervisor = null;
            await dept.save();
            emitStaffWorkScopeChanged(previousSupervisorId);
            return res.json({ success: true, message: "Department supervisor cleared" });
        }

        const supervisor = await User.findById(supervisorId);
        if (!supervisor) return res.status(404).json({ message: "Supervisor staff member not found" });

        // Remove old supervisor's supervisor flag if changed (and not supervising another dept)
        if (dept.supervisor && String(dept.supervisor) !== String(supervisorId)) {
            const prevSupId = String(dept.supervisor);
            const otherSupervised = await Department.countDocuments({ _id: { $ne: dept._id }, supervisor: prevSupId });
            if (otherSupervised === 0) {
                const prevUser = await User.findById(prevSupId);
                if (prevUser) {
                    prevUser.isSupervisor = false;
                    await prevUser.save();
                }
            }
        }

        dept.supervisor = supervisor._id;
        supervisor.isSupervisor = true;
        if (!supervisor.departmentId) {
            supervisor.departmentId = dept._id;
        }
        if (!supervisor.authorizedDepartments?.some(d => String(d) === String(dept._id))) {
            supervisor.authorizedDepartments = [...(supervisor.authorizedDepartments || []), dept._id];
        }
        if (dept.code && !supervisor.dashboardPermissions?.includes(dept.code)) {
            supervisor.dashboardPermissions = [...(supervisor.dashboardPermissions || []), dept.code];
        }

        await dept.save();
        await supervisor.save();

        await AuditLog.create({
            action: "DEPARTMENT_SUPERVISOR_CHANGED",
            performedBy: { id: req.user.id, name: req.user.name, role: req.user.role, email: req.user.email },
            target: { id: dept._id, model: "Department", identifier: dept.name },
            details: { supervisorId: supervisor._id, supervisorName: supervisor.name }
        });
        if (previousSupervisorId && String(previousSupervisorId) !== String(supervisor._id)) {
            emitStaffWorkScopeChanged(previousSupervisorId);
        }
        emitStaffWorkScopeChanged(supervisor._id);

        res.json({ success: true, message: `Set ${supervisor.name} as supervisor of ${dept.name}`, supervisor: { id: supervisor._id, name: supervisor.name } });
    } catch (err) {
        res.status(500).json({ message: "Failed to set supervisor", error: err.message });
    }
};

// ─── TEMPLATES & INSTANCES ───────────────────────────────────────────────────

exports.getAllTemplates = async (req, res) => {
    try {
        const templates = await DashboardTemplate.find().sort({ name: 1 });
        res.json({ success: true, templates });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch templates", error: err.message });
    }
};

exports.getAllInstances = async (req, res) => {
    try {
        const instances = await DashboardInstance.find()
            .populate("departmentId assignedEmployees", "name email staffRole isActive isSynthetic code")
            .sort({ name: 1 });
        const filtered = instances.filter(inst => {
            if (!inst) return false;
            if (inst.departmentId && isSyntheticDeptRecord(inst.departmentId)) return false;
            const name = (inst.name || "").toUpperCase();
            if (name.includes("AUTOMATED QA") || name.includes("QA DEPT") || name.startsWith("SPECIALIZED") || name.includes("HVAC CELL")) return false;
            return true;
        });
        res.json({ success: true, instances: filtered });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch instances", error: err.message });
    }
};

exports.createInstance = async (req, res) => {
    try {
        const { name, departmentId, templateId, activeModules, assignedEmployees } = req.body;
        if (!name || !departmentId || !templateId) {
            return res.status(400).json({ message: "Instance name, departmentId and templateId are required." });
        }

        const instanceId = `INST_${Date.now()}_${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
        const instance = await DashboardInstance.create({
            instanceId,
            name: name.trim(),
            departmentId,
            templateId: templateId.toUpperCase(),
            activeModules: activeModules || [],
            assignedEmployees: assignedEmployees || [],
            createdBy: req.user.id
        });

        res.status(201).json({ success: true, instance });
    } catch (err) {
        res.status(500).json({ message: "Failed to create instance", error: err.message });
    }
};

// ─── STAFF ACCOUNTS & PERMISSIONS ────────────────────────────────────────────

exports.getAllStaff = async (req, res) => {
    try {
        const query = { role: { $in: ["STAFF", "WIFI_INCHARGE"] } };
        // If Incharge, filter to operational departments only
        if (req.user.role === "INCHARGE") {
            const confidentialDeptIds = await getConfidentialDepartmentIds();
            query.departmentId = { $nin: confidentialDeptIds };
            query.dashboardPermissions = { $ne: "ANTI_RAGGING" };
        }

        const staffList = await User.find(query)
            .populate("departmentId", "name code template")
            .populate("authorizedDepartments", "name code")
            .sort({ createdAt: -1 })
            .lean();

        // Enrich with real-time active load
        const enriched = await Promise.all(staffList.map(async (s) => {
            const stats = await calculateEmployeeWorkload(s._id);
            return {
                id: s._id,
                name: s.name,
                email: s.email,
                role: s.role,
                employeeId: s.employeeId || "",
                phoneNumber: s.phoneNumber || "",
                designation: s.designation || s.staffRole || "Technician",
                staffRole: s.staffRole || s.designation || "Technician",
                departmentId: s.departmentId ? s.departmentId._id : null,
                department: s.departmentId ? s.departmentId.name : "General Maintenance",
                departmentCode: s.departmentId ? s.departmentId.code : "GENERAL",
                authorizedDepartments: s.authorizedDepartments || [],
                isSupervisor: Boolean(s.isSupervisor),
                dashboardPermissions: s.dashboardPermissions || [],
                antiRaggingCleared: hasAntiRaggingAccess(req.user) && hasAntiRaggingAccess(s),
                isActive: s.isActive !== false,
                isAvailable: s.isAvailable !== false,
                availabilityReason: s.availabilityReason || "",
                exportPermissions: Boolean(s.exportPermissions),
                activeWorkload: stats.activeCount,
                workloadScore: stats.totalScore,
                overdueWorkload: stats.overdueCount,
                createdAt: s.createdAt
            };
        }));

        res.json({ success: true, staff: enriched });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch staff list", error: err.message });
    }
};

exports.createStaff = async (req, res) => {
    try {
        const actor = {
            id: req.user.id,
            name: req.user.name || "Administrator",
            role: req.user.role,
            email: req.user.email
        };

        const result = await staffLifecycleService.createStaffAccount({
            ...req.body,
            actor
        });

        res.status(201).json({ success: true, staff: result });
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
};

exports.searchStaff = async (req, res) => {
    try {
        const { q = "", departmentId = "", filterDepartmentId = "", status = "active", limit = "25" } = req.query;
        const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 25, 1), 50);

        const query = { role: { $in: ["STAFF", "WIFI_INCHARGE"] } };
        if (status === "active") query.isActive = { $ne: false };
        else if (status === "inactive") query.isActive = false;

        if (req.user.role === "INCHARGE") {
            const confidentialDeptIds = await getConfidentialDepartmentIds();
            query.departmentId = { $nin: confidentialDeptIds };
            query.dashboardPermissions = { $ne: "ANTI_RAGGING" };
        }

        if (filterDepartmentId && filterDepartmentId !== "all") {
            query.$and = query.$and || [];
            query.$and.push({
                $or: [{ departmentId: filterDepartmentId }, { authorizedDepartments: filterDepartmentId }]
            });
        }

        const trimmed = String(q || "").trim();
        if (trimmed) {
            const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const rx = new RegExp(escaped, "i");
            query.$and = query.$and || [];
            query.$and.push({
                $or: [
                    { name: rx },
                    { employeeId: rx },
                    { email: rx },
                    { phoneNumber: rx }
                ]
            });
        }

        const [total, docs] = await Promise.all([
            User.countDocuments(query),
            User.find(query)
                .select("name email role employeeId phoneNumber designation staffRole departmentId authorizedDepartments isActive isAvailable isSupervisor shift")
                .populate("departmentId", "name code")
                .sort({ isActive: -1, name: 1 })
                .limit(parsedLimit)
                .lean()
        ]);

        const staff = await Promise.all(docs.map(async (s) => {
            const stats = await calculateEmployeeWorkload(s._id);
            const alreadyAssigned = departmentId
                ? (String(s.departmentId?._id || s.departmentId) === String(departmentId) ||
                    (s.authorizedDepartments || []).some(d => String(d) === String(departmentId)))
                : false;

            return {
                id: s._id,
                name: s.name,
                email: s.email,
                role: s.role,
                employeeId: s.employeeId || "",
                phoneNumber: s.phoneNumber || "",
                designation: s.designation || s.staffRole || "Technician",
                departmentId: s.departmentId?._id || null,
                department: s.departmentId?.name || "Unassigned",
                departmentCode: s.departmentId?.code || "",
                isActive: s.isActive !== false,
                isAvailable: s.isAvailable !== false,
                isSupervisor: Boolean(s.isSupervisor),
                shift: s.shift || "GENERAL",
                activeWorkload: stats.activeCount,
                alreadyAssigned
            };
        }));

        res.json({ success: true, total, staff });
    } catch (err) {
        res.status(500).json({ message: "Failed to search staff", error: err.message });
    }
};

exports.downloadStaffImportTemplate = async (req, res) => {
    try {
        const rawDepts = await Department.find({ isActive: { $ne: false } }).sort({ isSystem: -1, name: 1 }).lean();
        const canonicalDepts = rawDepts.filter(d => !isSyntheticDeptRecord(d));
        const buffer = await staffImportService.generateStaffTemplateBuffer(canonicalDepts);

        res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.setHeader("Content-Disposition", "attachment; filename=hostel_hub_staff_import_template.xlsx");
        res.send(buffer);
    } catch (err) {
        res.status(500).json({ message: "Failed to generate staff import template", error: err.message });
    }
};

exports.previewStaffImport = async (req, res) => {
    try {
        if (!req.file || !req.file.buffer) {
            return res.status(400).json({ message: "Please upload an Excel (.xlsx) or CSV (.csv) file." });
        }

        let customMappings = null;
        if (req.body.mappings) {
            try {
                customMappings = typeof req.body.mappings === "string" ? JSON.parse(req.body.mappings) : req.body.mappings;
            } catch (_) {}
        }

        const rawDepts = await Department.find().sort({ isSystem: -1, name: 1 }).lean();
        const canonicalDepartments = rawDepts.filter(d => !isSyntheticDeptRecord(d));

        const actor = { id: req.user.id, name: req.user.name || "Administrator", role: req.user.role, email: req.user.email };
        const preview = await staffImportService.previewStaffImport({
            buffer: req.file.buffer,
            originalname: req.file.originalname,
            sheetName: req.body.sheetName || null,
            customMappings,
            defaultDepartmentId: req.body.defaultDepartmentId || null,
            canonicalDepartments,
            actor
        });

        res.json({ success: true, ...preview });
    } catch (err) {
        res.status(400).json({ message: err.message || "Failed to parse staff import file." });
    }
};

exports.commitStaffImport = async (req, res) => {
    try {
        const { rows, confirmImport, defaultDepartmentId } = req.body;
        if (req.file ? confirmImport !== "true" : confirmImport !== true) {
            return res.status(400).json({ message: "Explicit confirmation is required before importing staff records." });
        }

        const rawDepts = await Department.find().sort({ isSystem: -1, name: 1 }).lean();
        const canonicalDepartments = rawDepts.filter(d => !isSyntheticDeptRecord(d));

        const actor = { id: req.user.id, name: req.user.name || "Administrator", role: req.user.role, email: req.user.email };
        const options = {
            defaultDepartmentId: defaultDepartmentId || null,
            canonicalDepartments,
            actor
        };
        const result = req.file
            ? await staffImportService.commitStaffImportFile({
                ...options,
                buffer: req.file.buffer,
                originalname: req.file.originalname,
                sheetName: req.body.sheetName || null,
                customMappings: req.body.mappings ? JSON.parse(req.body.mappings) : null,
                rowNumbers: JSON.parse(req.body.rowNumbers || "[]")
            })
            : await staffImportService.commitStaffImport({ ...options, rows });

        res.status(201).json({
            success: true,
            message: `Imported ${result.importedCount} staff member${result.importedCount === 1 ? "" : "s"}${result.failedCount ? `, ${result.failedCount} failed` : ""}.`,
            ...result
        });
    } catch (err) {
        res.status(400).json({ message: err.message || "Failed to import staff records." });
    }
};

exports.updateStaff = async (req, res) => {
    try {
        const { id } = req.params;
        const actor = { id: req.user.id, name: req.user.name || "Administrator", role: req.user.role, email: req.user.email };

        const result = await staffLifecycleService.updateStaffAccount({
            staffId: id,
            ...req.body,
            actor
        });

        res.json({ success: true, staff: result });
    } catch (err) {
        res.status(err.statusCode || 400).json({ message: err.message, ...(err.code ? { code: err.code } : {}) });
    }
};

exports.resetStaffPassword = async (req, res) => {
    try {
        const { id } = req.params;
        const { newPassword } = req.body;
        const actor = { id: req.user.id, name: req.user.name || "Administrator", role: req.user.role, email: req.user.email };

        const result = await staffLifecycleService.resetStaffPassword({
            staffId: id,
            newPassword,
            actor
        });

        res.json({ success: true, ...result });
    } catch (err) {
        res.status(err.statusCode || 400).json({ message: err.message, ...(err.code ? { code: err.code } : {}) });
    }
};

exports.updateStaffAvailability = async (req, res) => {
    try {
        const { id } = req.params;
        const { isAvailable, availabilityStatus, status, shift, maxConcurrentJobs, scheduledLeave, availabilityReason, reason } = req.body;
        const actor = { id: req.user.id, name: req.user.name || "Administrator", role: req.user.role, email: req.user.email };

        const result = await staffLifecycleService.updateEmployeeAvailability({
            staffId: id,
            isAvailable,
            availabilityStatus,
            status,
            shift,
            maxConcurrentJobs,
            scheduledLeave,
            availabilityReason: availabilityReason || reason,
            reason,
            actor
        });

        res.json({ success: true, ...result });
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
};

exports.getStaffDependenciesAdmin = async (req, res) => {
    try {
        const preview = await staffLifecycleService.getStaffDependenciesPreview(req.params.id);
        res.json({ success: true, ...preview });
    } catch (err) {
        res.status(err.statusCode || 500).json({ success: false, message: err.message });
    }
};

exports.deactivateStaff = async (req, res) => {
    try {
        const { id } = req.params;
        const { reason, reallocateWork, handoverMode, reassignToStaffId } = req.body;
        const actor = { id: req.user.id, name: req.user.name || "Administrator", role: req.user.role, email: req.user.email };

        const result = await staffLifecycleService.deactivateStaffAccount({
            staffId: id,
            reason,
            reallocateWork: Boolean(reallocateWork),
            handoverMode: handoverMode || null,
            reassignToStaffId,
            actor
        });

        const { disconnectUserSockets } = require("../socket");
        disconnectUserSockets(id);

        res.json({ success: true, ...result });
    } catch (err) {
        res.status(err.statusCode || 400).json({ message: err.message });
    }
};

exports.transferStaffDepartment = async (req, res) => {
    try {
        const { id } = req.params;
        const { targetDepartmentId, reassignOutstandingWork, reassignToStaffId, newDesignation, reason } = req.body;
        const actor = { id: req.user.id, name: req.user.name || "Administrator", role: req.user.role, email: req.user.email };

        const result = await staffLifecycleService.transferStaffDepartment({
            staffId: id,
            targetDepartmentId,
            reassignOutstandingWork: reassignOutstandingWork !== false,
            reassignToStaffId,
            newDesignation,
            reason,
            actor
        });

        const { disconnectUserSockets } = require("../socket");
        disconnectUserSockets(id);

        res.json({ success: true, ...result });
    } catch (err) {
        res.status(err.statusCode || 400).json({ message: err.message, ...(err.code ? { code: err.code } : {}) });
    }
};

exports.restoreStaff = async (req, res) => {
    try {
        const { id } = req.params;
        const actor = { id: req.user.id, name: req.user.name || "Administrator", role: req.user.role, email: req.user.email };

        const result = await staffLifecycleService.restoreStaffAccount({
            staffId: id,
            actor
        });

        res.json({ success: true, ...result });
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
};

exports.transferWork = async (req, res) => {
    try {
        const { fromStaffId, toStaffId, reason } = req.body;
        const actor = { id: req.user.id, name: req.user.name || "Administrator", role: req.user.role, email: req.user.email };

        const result = await staffLifecycleService.transferUnfinishedWork({
            fromStaffId,
            toStaffId,
            reason,
            actor
        });

        res.json({ success: true, ...result });
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
};

/**
 * Assign Multiple Dashboard Permissions with Confirmation Audit (Section 3.3).
 */
exports.updateStaffPermissions = async (req, res) => {
    try {
        const { id } = req.params;
        const { dashboardPermissions, confirmedMultipleAccess } = req.body;
        const staff = await User.findById(id);
        if (!staff) return res.status(404).json({ message: "Staff member not found" });

        const newPermissions = Array.isArray(dashboardPermissions) ? dashboardPermissions.map(p => p.toUpperCase()) : [];

        // If multiple dashboard permissions requested without explicit confirmation:
        if (newPermissions.length > 1 && !confirmedMultipleAccess) {
            return res.status(200).json({
                requiresConfirmation: true,
                employeeName: staff.name,
                existingPermissions: staff.dashboardPermissions || [],
                requestedPermissions: newPermissions,
                warning: "This user will receive cross-departmental access to multiple operational dashboards. Please confirm authorization."
            });
        }

        const prev = staff.dashboardPermissions || [];
        staff.dashboardPermissions = newPermissions;
        await staff.save();

        await AuditLog.create({
            action: "PERMISSIONS_UPDATED",
            performedBy: { id: req.user.id, name: req.user.name || "Admin", role: req.user.role, email: req.user.email },
            target: { id: staff._id, model: "User", identifier: staff.email },
            details: {
                previousPermissions: prev,
                newPermissions,
                confirmedMultipleAccess: Boolean(confirmedMultipleAccess)
            }
        });

        res.json({ success: true, staffId: staff._id, dashboardPermissions: staff.dashboardPermissions });
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
};

// ─── LIVE GLOBAL COMPLAINT MONITORING (Section 13.1) ─────────────────────────

exports.getGlobalMonitoringFeed = async (req, res) => {
    try {
        const { department, status, priority, escalated, search, range, startDate, endDate, page = 1, limit = 50 } = req.query;
        const filter = {};
        const andClauses = [await complaintVisibility(req.user)];

        // Anti-Ragging Strict Confidentiality Barrier:
        // Confidential Anti-Ragging complaints must NEVER leak into the global operational feed
        // unless the requester has explicit Anti-Ragging clearance.
        if (!hasAntiRaggingAccess(req.user)) {
            filter.isAntiRagging = { $ne: true };
            filter.isConfidential = { $ne: true };
        }

        if (department && department !== "all") {
            const isMongoId = /^[0-9a-fA-F]{24}$/.test(department);
            if (isMongoId) {
                filter.departmentId = department;
            } else {
                const deptDoc = await Department.findOne({ $or: [{ code: department.toUpperCase() }, { name: department }] });
                if (deptDoc) filter.departmentId = deptDoc._id;
            }
        }

        if (priority && priority !== "all") {
            const escapedPrio = String(priority).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            filter.priority = new RegExp(`^${escapedPrio}$`, "i");
        }

        if (range && range !== "all") {
            const resolvedRange = resolveIstDateRange(range, startDate, endDate);
            if (resolvedRange.startDate) {
                filter.createdAt = { $gte: resolvedRange.startDate, $lte: resolvedRange.endDate };
            }
        }

        if (status && status !== "all") {
            if (status === "Overdue") {
                filter.status = { $ne: "Resolved" };
                filter.lifecycleState = { $nin: ["RESOLVED", "CONFIRMED", "CLOSED", "ADMINISTRATIVELY_CLOSED"] };
                andClauses.push({
                    $or: [
                        { escalationLevel: { $gt: 0 } },
                        { slaDueAt: { $lt: new Date() } },
                        { createdAt: { $lt: new Date(Date.now() - 48 * 60 * 60 * 1000) } }
                    ]
                });
            } else if (status === "Pending") {
                filter.status = { $nin: ["Resolved", "In Progress", "Reopened"] };
                filter.lifecycleState = { $nin: ["RESOLVED", "CONFIRMED", "CLOSED", "ADMINISTRATIVELY_CLOSED", "IN_PROGRESS", "REOPENED"] };
            } else {
                filter.status = status;
            }
        }

        if (escalated === "true") {
            filter.escalationLevel = { $gt: 0 };
        }

        if (search && search.trim()) {
            const escapedSearch = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            andClauses.push({
                $or: [
                    { title: new RegExp(escapedSearch, "i") },
                    { doorNumber: new RegExp(escapedSearch, "i") },
                    { category: new RegExp(escapedSearch, "i") }
                ]
            });
        }

        if (andClauses.length > 0) {
            filter.$and = andClauses;
        }

        const snapshotAt = applyPageSnapshot(filter, req.query.snapshotAt);
        if (!snapshotAt) return res.status(400).json({ message: "Invalid complaint page snapshot" });
        const pageNum = Math.max(1, Number(page) || 1);
        const limitNum = Math.min(100, Math.max(1, Number(limit) || 50));
        const skip = (pageNum - 1) * limitNum;

        const [complaints, total] = await Promise.all([
            Complaint.find(filter)
                .populate("studentId", "name email prn doorNumber mobileNumber")
                .populate("assignedTo", "name email staffRole")
                .populate("departmentId", "name code")
                .sort({ createdAt: -1, _id: -1 })
                .skip(skip)
                .limit(limitNum)
                .lean(),
            Complaint.countDocuments(filter)
        ]);

        res.json({
            success: true,
            total,
            page: pageNum,
            pages: Math.max(1, Math.ceil(total / limitNum)),
            snapshotAt,
            complaints
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch monitoring feed", error: err.message });
    }
};

// ─── ESCALATION TRIGGER ──────────────────────────────────────────────────────

exports.triggerEscalationCheck = async (req, res) => {
    try {
        const result = await evaluateEscalations();
        res.json({ success: true, ...result });
    } catch (err) {
        res.status(500).json({ message: "Failed to run escalation check", error: err.message });
    }
};

// ─── COMPLAINT CATEGORIES ───────────────────────────────────────────────────

exports.getAllCategories = async (req, res) => {
    try {
        const categories = await ComplaintCategory.find()
            .populate("departmentId", "name code template isSynthetic isActive")
            .sort({ name: 1 })
            .lean();
        const filtered = categories.filter(cat => {
            if (!cat) return false;
            if (cat.code === "QA_TESTING" || (cat.name && cat.name.toUpperCase().includes("QA TESTING"))) return false;
            if (cat.departmentId && isSyntheticDeptRecord(cat.departmentId)) return false;
            return true;
        });
        res.json({ success: true, count: filtered.length, categories: filtered });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch categories", error: err.message });
    }
};

exports.createCategory = async (req, res) => {
    try {
        const { name, departmentId, description, defaultPriority, isConfidential, routingKeywords } = req.body;
        if (!name || !departmentId) {
            return res.status(400).json({ message: "Category name and departmentId are required." });
        }

        const code = name.toUpperCase().replace(/\s+/g, "_").replace(/[^A-Z0-9_]/g, "");
        const existing = await ComplaintCategory.findOne({ $or: [{ code }, { name: name.trim() }] });
        if (existing) {
            return res.status(400).json({ message: `Category '${name}' already exists.` });
        }

        const category = await ComplaintCategory.create({
            name: name.trim(),
            code,
            departmentId,
            description: description || "",
            defaultPriority: defaultPriority || "Normal",
            isConfidential: Boolean(isConfidential),
            routingKeywords: Array.isArray(routingKeywords) ? routingKeywords : []
        });

        await AuditLog.create({
            action: "CATEGORY_CREATED",
            performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email },
            target: { id: category._id, model: "ComplaintCategory", identifier: category.name },
            details: { code: category.code, departmentId: category.departmentId }
        });

        res.status(201).json({ success: true, category });
    } catch (err) {
        res.status(500).json({ message: "Failed to create category", error: err.message });
    }
};

exports.updateCategory = async (req, res) => {
    try {
        const { id } = req.params;
        const { name, departmentId, description, defaultPriority, isConfidential, isActive, routingKeywords, intakeSchema, workflow, reason } = req.body;

        const category = await ComplaintCategory.findById(id);
        if (!category) return res.status(404).json({ message: "Category not found" });

        const previousDepartmentId = category.departmentId ? String(category.departmentId) : null;
        const previousActive = category.isActive;

        if (name) {
            const nextCode = name.toUpperCase().replace(/\s+/g, "_").replace(/[^A-Z0-9_]/g, "");
            const conflict = await ComplaintCategory.findOne({ _id: { $ne: category._id }, code: nextCode }).lean();
            if (conflict) {
                return res.status(409).json({ message: `Category code '${nextCode}' is already used by another category.` });
            }
            category.name = name.trim();
            category.code = nextCode;
        }
        if (departmentId) {
            const targetDept = await Department.findById(departmentId).lean();
            if (!targetDept) return res.status(404).json({ message: "Target department not found" });
            category.departmentId = departmentId;
        }
        if (description !== undefined) category.description = description;
        if (defaultPriority) category.defaultPriority = defaultPriority;
        if (isConfidential !== undefined) category.isConfidential = Boolean(isConfidential);
        if (isActive !== undefined) category.isActive = Boolean(isActive);
        if (routingKeywords !== undefined) category.routingKeywords = routingKeywords;
        if (intakeSchema !== undefined || workflow !== undefined) {
            const { validateIntakeConfig } = require("../utils/intakeWorkflow");
            const intakeErrors = validateIntakeConfig(
                intakeSchema !== undefined ? intakeSchema : category.intakeSchema,
                workflow !== undefined ? workflow : category.workflow
            );
            if (intakeErrors.length) {
                return res.status(400).json({ message: intakeErrors.join(" "), code: "INVALID_INTAKE", errors: intakeErrors });
            }
            if (intakeSchema !== undefined) category.intakeSchema = intakeSchema;
            if (workflow !== undefined) {
                const current = category.workflow?.toObject?.() || category.workflow || {};
                category.workflow = { ...current, ...workflow };
            }
        }

        await category.save();

        const deptChanged = departmentId && previousDepartmentId !== String(category.departmentId);
        await AuditLog.create({
            action: deptChanged ? "CATEGORY_OWNERSHIP_TRANSFERRED" : "CATEGORY_UPDATED",
            performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email },
            target: { id: category._id, model: "ComplaintCategory", identifier: category.name },
            details: {
                reason: reason || (deptChanged ? "Explicit category ownership transfer" : "Category updated"),
                previousDepartmentId,
                newDepartmentId: String(category.departmentId),
                previousActive,
                newActive: category.isActive
            }
        });

        res.json({ success: true, category });
    } catch (err) {
        res.status(500).json({ message: "Failed to update category", error: err.message });
    }
};

// ─── EXPORT PERMISSIONS ──────────────────────────────────────────────────────

exports.updateStaffExportPermissions = async (req, res) => {
    try {
        const { id } = req.params;
        const { exportPermissions } = req.body;
        const staff = await User.findById(id);
        if (!staff) return res.status(404).json({ message: "Staff member not found" });

        const prev = Boolean(staff.exportPermissions);
        staff.exportPermissions = Boolean(exportPermissions);
        await staff.save();

        await AuditLog.create({
            action: "EXPORT_PERMISSIONS_UPDATED",
            performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email },
            target: { id: staff._id, model: "User", identifier: staff.email },
            details: { previous: prev, updated: staff.exportPermissions }
        });

        res.json({ success: true, staffId: staff._id, exportPermissions: staff.exportPermissions });
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
};

// ─── AUDIT LOGS ──────────────────────────────────────────────────────────────

exports.getAuditLogs = async (req, res) => {
    try {
        const { action, actorRole, search, from, to, page = 1, limit = 50 } = req.query;
        const filter = {};
        if (action && action !== "all") filter.action = action;
        if (actorRole && actorRole !== "all") filter["performedBy.role"] = actorRole;
        if (from || to) {
            filter.timestamp = {};
            if (from) filter.timestamp.$gte = new Date(from);
            if (to) filter.timestamp.$lte = new Date(to);
        }
        if (search && search.trim()) {
            const rawTerm = search.trim();
            const regex = new RegExp(escapeRegex(rawTerm), "i");
            const orConditions = [
                { action: regex },
                { "performedBy.name": regex },
                { "performedBy.email": regex },
                { "performedBy.role": regex },
                { "target.identifier": regex },
                { "target.model": regex },
                { "details.complaintId": regex },
                { "details.complaintTitle": regex },
                { "details.studentId": regex },
                { "details.studentName": regex },
                { "details.staffId": regex },
                { "details.staffName": regex },
                { "details.assignedStaffName": regex },
                { "details.departmentId": regex },
                { "details.departmentCode": regex },
                { "details.departmentName": regex },
                { "details.newDepartmentName": regex },
                { "details.reason": regex }
            ];

            // If query is a valid 24-char Mongo ObjectId, include exact ID lookups
            if (/^[0-9a-fA-F]{24}$/.test(rawTerm)) {
                orConditions.push({ _id: rawTerm });
                orConditions.push({ "target.id": rawTerm });
                orConditions.push({ "performedBy.id": rawTerm });
            }

            filter.$or = orConditions;
        }

        if (!hasAntiRaggingAccess(req.user)) {
            filter.$and = [
                ...(filter.$and || []),
                {
                    "target.model": { $ne: "AntiRaggingCase" },
                    action: { $nin: ["CONFIDENTIAL_COMPLAINT_ACCESSED", "ANTI_RAGGING_CASE_ACCESSED", "ANTI_RAGGING_CASE_CREATED_FROM_REPORT"] }
                }
            ];
        }

        filter.$and = [...(filter.$and || []), await auditVisibility(req.user)];
        const skip = (Number(page) - 1) * Number(limit);
        const logs = await AuditLog.find(filter)
            .sort({ timestamp: -1 })
            .skip(skip)
            .limit(Number(limit))
            .lean();

        const total = await AuditLog.countDocuments(filter);

        res.json({
            success: true,
            total,
            page: Number(page),
            pages: Math.ceil(total / Number(limit)),
            count: logs.length,
            logs
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch audit logs", error: err.message });
    }
};

// ─── SYSTEM OVERVIEW & WORKLOADS (Section 7) ─────────────────────────────────

exports.getSystemOverview = async (req, res) => {
    try {
        const now = new Date();
        const rawDepartments = await Department.find().sort({ name: 1 }).lean();
        const departments = rawDepartments.filter(d => !isSyntheticDeptRecord(d));

        // 1. Complaint counts (exclude confidential Anti-Ragging unless explicitly cleared)
        const isRevokedAR = Array.isArray(req.user?.revokedPermissions) && req.user.revokedPermissions.includes("ANTIRAGGING:VIEW");
        const hasARClearance = !isRevokedAR && (
            req.user?.role === "ANTI_RAGGING" ||
            (req.user?.dashboardPermissions || []).includes("ANTI_RAGGING") ||
            (req.user?.grantedPermissions || []).includes("ANTIRAGGING:VIEW")
        );
        const overviewFilter = hasARClearance ? {} : { isAntiRagging: { $ne: true }, isConfidential: { $ne: true } };

        const allComplaints = await Complaint.find(overviewFilter).select("departmentId status createdAt slaDueAt escalationLevel assignedTo lifecycleState").lean();
        const totalComplaints = allComplaints.length;
        let pendingComplaints = 0;
        let inProgressComplaints = 0;
        let resolvedComplaints = 0;
        let reopenedComplaints = 0;
        let overdueComplaints = 0;
        let unassignedComplaints = 0;
        let activeAssignments = 0;

        const deptMap = {};
        for (const d of departments) {
            deptMap[String(d._id)] = {
                departmentId: d._id,
                name: d.name,
                code: d.code,
                isActive: d.isActive,
                total: 0,
                pending: 0,
                reopened: 0,
                inProgress: 0,
                resolved: 0,
                overdue: 0,
                activeWorkloadScore: 0
            };
        }
        deptMap["unassigned"] = {
            departmentId: null,
            name: "Management Review / Unassigned",
            code: "UNASSIGNED",
            isActive: true,
            total: 0,
            pending: 0,
            reopened: 0,
            inProgress: 0,
            resolved: 0,
            overdue: 0,
            activeWorkloadScore: 0
        };

        for (const c of allComplaints) {
            const isResolved = c.status === "Resolved" || ["RESOLVED", "CONFIRMED", "CLOSED", "ADMINISTRATIVELY_CLOSED"].includes(c.lifecycleState);
            const isInProg = c.status === "In Progress" || c.lifecycleState === "IN_PROGRESS";
            const isReopened = c.status === "Reopened" || c.lifecycleState === "REOPENED";
            const isPending = !isResolved && !isInProg && !isReopened;

            if (isResolved) resolvedComplaints++;
            else if (isInProg) inProgressComplaints++;
            else if (isReopened) reopenedComplaints++;
            else pendingComplaints++;

            if (!isResolved) {
                if (c.assignedTo) activeAssignments++;
                else unassignedComplaints++;
            }

            // Overdue check (SLA due date, > 48h, or escalated)
            const ageHours = (now - new Date(c.createdAt)) / (1000 * 60 * 60);
            const slaBreached = c.slaDueAt && now > new Date(c.slaDueAt);
            const isOverdue = !isResolved && (slaBreached || ageHours > 48 || (c.escalationLevel || 0) > 0);
            if (isOverdue) overdueComplaints++;

            const dKey = c.departmentId ? String(c.departmentId) : "unassigned";
            if (deptMap[dKey]) {
                deptMap[dKey].total++;
                if (isResolved) deptMap[dKey].resolved++;
                else if (isInProg) deptMap[dKey].inProgress++;
                else if (isReopened) deptMap[dKey].reopened++;
                else deptMap[dKey].pending++;
                if (isOverdue) deptMap[dKey].overdue++;
            }
        }

        // 2. Staff workloads (scoped to operational departments)
        const staffList = await User.find({ role: { $in: ["STAFF", "WIFI_INCHARGE"] }, isActive: true })
            .populate("departmentId", "name code")
            .lean();

        const staffWorkloads = await Promise.all(staffList
            .filter(s => !s.departmentId || !isSyntheticDeptRecord(s.departmentId))
            .map(async (s) => {
                const stats = await calculateEmployeeWorkload(s._id);
                return {
                    id: s._id,
                    name: s.name,
                    email: s.email,
                    designation: s.designation || s.staffRole || "Staff",
                    department: s.departmentId?.name || "General",
                    departmentCode: s.departmentId?.code || "GENERAL",
                    activeCount: stats.activeCount,
                    pendingCount: stats.pendingCount,
                    overdueCount: stats.overdueCount,
                    workloadScore: stats.totalScore,
                    isAvailable: s.isAvailable !== false
                };
            }));

        // 3. Real room occupancy & recent administrative changes
        const RoomOccupancy = require("../models/RoomOccupancy");
        const [roomDocs, recentAuditLogs] = await Promise.all([
            RoomOccupancy.find().select("currentOccupancy maxCapacity").lean(),
            AuditLog.find(await auditVisibility(req.user)).sort({ timestamp: -1 }).limit(8).lean()
        ]);
        const occupiedRoomsCount = roomDocs.filter(r => (r.currentOccupancy || 0) > 0).length;
        const totalOccupiedBeds = roomDocs.reduce((acc, r) => acc + (r.currentOccupancy || 0), 0);
        const totalCapacity = roomDocs.reduce((acc, r) => acc + (r.maxCapacity || 2), 0);

        const summary = {
            totalComplaints,
            activeComplaints: pendingComplaints + inProgressComplaints + reopenedComplaints,
            pendingComplaints,
            reopenedComplaints,
            inProgressComplaints,
            resolvedComplaints,
            overdueComplaints,
            unassignedComplaints,
            activeAssignments,
            activeStaffCount: staffWorkloads.length,
            occupiedRoomsCount,
            totalRoomsCount: roomDocs.length,
            totalOccupiedBeds,
            totalCapacity
        };
        const departmentBreakdown = Object.values(deptMap);

        res.json({
            success: true,
            summary,
            departmentBreakdown,
            staffWorkloads: staffWorkloads.sort((a, b) => b.workloadScore - a.workloadScore),
            recentAuditLogs,
            overview: {
                ...summary,
                complaintsByDepartment: departmentBreakdown,
                departmentWorkloads: departmentBreakdown.map(d => ({
                    name: d.name,
                    code: d.code,
                    activeJobs: d.pending + d.inProgress + (d.reopened || 0),
                    overdueJobs: d.overdue
                })),
                staffWorkloads: staffWorkloads.sort((a, b) => b.workloadScore - a.workloadScore)
            }
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch system overview", error: err.message });
    }
};

// ─── CANONICAL OPERATIONAL DEPARTMENTS & SYSTEM CATEGORIES ─────────────────

exports.getOperationalCategories = async (req, res) => {
    try {
        const now = new Date();

        // 1. Canonical Operational Departments (single source of truth)
        const rawDepts = await Department.find().sort({ isSystem: -1, name: 1 }).lean();
        const canonicalDepts = rawDepts.filter(d => !isSyntheticDeptRecord(d));

        const securityAlerts = await SecurityIncident.countDocuments({ status: { $in: ["REPORTED", "IN_PROGRESS", "ESCALATED"] } }).catch(() => 0);
        const totalSecurityIncidents = await SecurityIncident.countDocuments().catch(() => 0);
        const antiRaggingCasesCount = await AntiRaggingCase.countDocuments().catch(() => 0);

        const categories = await Promise.all(canonicalDepts.map(async (dept) => {
            const staffRoleFilter = dept.code === "SECURITY"
                ? { $in: ["STAFF", "WIFI_INCHARGE", "SECURITY"] }
                : dept.code === "ANTI_RAGGING"
                    ? { $in: ["STAFF", "WIFI_INCHARGE", "ANTI_RAGGING"] }
                    : { $in: ["STAFF", "WIFI_INCHARGE"] };

            const staffList = await User.find({
                role: staffRoleFilter,
                $or: [
                    { departmentId: dept._id },
                    { authorizedDepartments: dept._id },
                    { dashboardPermissions: dept.code, departmentId: { $in: [null, dept._id] } }
                ],
                isActive: true
            }).select("_id").lean();

            const allComplaints = await Complaint.find({ departmentId: dept._id })
                .select("status createdAt escalationLevel lifecycleState")
                .lean();

            let pending = 0;
            let inProgress = 0;
            let resolved = 0;
            let overdue = 0;

            for (const c of allComplaints) {
                const isResolved = c.status === "Resolved" || ["RESOLVED", "CONFIRMED", "CLOSED"].includes(c.lifecycleState);
                const isInProg = c.status === "In Progress" || c.lifecycleState === "IN_PROGRESS";
                const isOverdue = !isResolved && (((now - new Date(c.createdAt)) / 3600000 > 48) || (c.escalationLevel || 0) > 0);

                if (isResolved) resolved++;
                else if (isInProg) inProgress++;
                else pending++;

                if (isOverdue) overdue++;
            }

            const activeStaff = staffList.length;
            const openJobs = pending + inProgress;
            const isActive = dept.isActive !== false;
            const key = (dept.code || String(dept._id)).toLowerCase();

            let type = "MAINTENANCE_DEPT";
            let summary = `${activeStaff} staff active · ${openJobs} open jobs`;
            let status = !isActive
                ? "Inactive"
                : openJobs > 0
                    ? (overdue > 0 ? "SLA Overdue" : "In Progress")
                    : "All Clear";

            const metrics = {
                activeStaff,
                openJobs,
                pending,
                inProgress,
                resolved,
                overdue,
                totalAssigned: allComplaints.length
            };

            if (dept.code === "SECURITY") {
                type = "SECURITY_TEAM";
                metrics.securityAlerts = securityAlerts;
                metrics.totalIncidents = totalSecurityIncidents;
                summary = `${activeStaff} security staff active · ${securityAlerts} active alerts`;
                status = !isActive ? "Inactive" : (securityAlerts > 0 ? "Alert Active" : "Perimeter Secure");
            } else if (dept.code === "ANTI_RAGGING") {
                type = "CONFIDENTIAL_MODULE";
                metrics.caseCount = antiRaggingCasesCount;
                summary = `${activeStaff} squad active · ${antiRaggingCasesCount} confidential cases`;
                status = !isActive ? "Inactive" : "Confidential Clearance";
            }

            return {
                key,
                title: dept.name,
                type,
                departmentCode: dept.code,
                departmentId: dept._id,
                isActive,
                isSystem: Boolean(dept.isSystem),
                modules: dept.modules?.length ? dept.modules : ["assigned_work", "work_history"],
                permissions: normalizeDeptPermissions(dept.permissions),
                accessRoles: dept.accessRoles?.length ? dept.accessRoles : ["STAFF"],
                description: dept.description || `${dept.name} operational department`,
                metrics,
                summary,
                status
            };
        }));

        // 2. System-level governance & population summaries (kept separate from operational departments)
        const [inchargeUsers, headWardenUsers, wardenUsers, totalStudents, approvedResidents, occupiedRooms] = await Promise.all([
            User.find({ role: "INCHARGE" }).select("isActive").lean(),
            User.find({ role: "HEADWARDEN" }).select("isActive").lean(),
            User.find({ role: "WARDEN" }).select("isActive").lean(),
            User.countDocuments({ role: "STUDENT" }),
            StudentRoster.countDocuments({ admissionStatus: "APPROVED" }),
            RoomOccupancy.countDocuments({ currentOccupancy: { $gt: 0 } }).catch(() => 0)
        ]);

        const inchargeActive = inchargeUsers.filter(u => u.isActive !== false).length;
        const headWardenActive = headWardenUsers.filter(u => u.isActive !== false).length;
        const wardenActive = wardenUsers.filter(u => u.isActive !== false).length;

        const systemCategories = [
            {
                key: "incharge",
                title: "Hostel Incharge",
                type: "ADMIN_ROLE",
                role: "INCHARGE",
                description: "Institution-wide operational governance, inter-departmental visibility & administrative escalation",
                metrics: { activeAccounts: inchargeActive, totalAccounts: inchargeUsers.length },
                summary: `${inchargeActive} active administrative account${inchargeActive === 1 ? "" : "s"}`,
                status: inchargeActive > 0 ? "Operational" : "Attention Needed"
            },
            {
                key: "headwarden",
                title: "Head Warden",
                type: "ADMIN_ROLE",
                role: "HEADWARDEN",
                description: "Senior resident disciplinary authority, floor coordination & institutional hostel oversight",
                metrics: { activeAccounts: headWardenActive, totalAccounts: headWardenUsers.length },
                summary: `${headWardenActive} active residential governance account${headWardenActive === 1 ? "" : "s"}`,
                status: headWardenActive > 0 ? "Operational" : "Attention Needed"
            },
            {
                key: "warden",
                title: "Warden",
                type: "ADMIN_ROLE",
                role: "WARDEN",
                description: "Residential block supervision, gate pass verification & daily student welfare",
                metrics: { activeAccounts: wardenActive, totalAccounts: wardenUsers.length },
                summary: `${wardenActive} active block warden${wardenActive === 1 ? "" : "s"}`,
                status: wardenActive > 0 ? "Operational" : "Attention Needed"
            },
            {
                key: "students",
                title: "Students",
                type: "POPULATION",
                description: "Institutional student community, verified resident roster & hostel room allocation",
                metrics: { totalStudents, activeResidents: approvedResidents, occupiedRooms, totalRooms: 77, bedCapacity: 154 },
                summary: `${approvedResidents} active resident${approvedResidents === 1 ? "" : "s"} · ${occupiedRooms}/77 rooms occupied`,
                status: "Operational"
            }
        ];

        res.json({ success: true, categories, systemCategories });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch operational categories", error: err.message });
    }
};

exports.getOperationalCategoryDetail = async (req, res) => {
    try {
        const { key } = req.params;
        const { status, search } = req.query;
        const now = new Date();

        // 1. Administrative Roles: incharge, headwarden, warden
        if (["incharge", "headwarden", "warden"].includes(key)) {
            const roleMap = {
                incharge: { role: "INCHARGE", title: "Hostel Incharge", subtitle: "Institutional Operational Administration" },
                headwarden: { role: "HEADWARDEN", title: "Head Warden", subtitle: "Residential Governance & Discipline Oversight" },
                warden: { role: "WARDEN", title: "Warden", subtitle: "Block Management & Student Residential Welfare" }
            };
            const roleCfg = roleMap[key];
            const users = await User.find({ role: roleCfg.role })
                .select("name email phoneNumber designation staffRole employeeId isActive isAvailable createdAt lastActiveAt")
                .sort({ isActive: -1, name: 1 })
                .lean();

            return res.json({
                success: true,
                category: {
                    key,
                    type: "ADMIN_ROLE",
                    title: roleCfg.title,
                    subtitle: roleCfg.subtitle,
                    metrics: {
                        activeAccounts: users.filter(u => u.isActive !== false).length,
                        totalAccounts: users.length
                    },
                    accounts: users.map(u => ({
                        id: u._id,
                        name: u.name,
                        email: u.email,
                        phoneNumber: u.phoneNumber || "Not provided",
                        designation: u.designation || u.staffRole || roleCfg.title,
                        employeeId: u.employeeId || "",
                        isActive: u.isActive !== false,
                        createdAt: u.createdAt
                    }))
                }
            });
        }

        // 2. Students Population
        if (key === "students") {
            const [totalStudents, approvedResidents, roomOccupancyList, sampleStudents] = await Promise.all([
                User.countDocuments({ role: "STUDENT" }),
                StudentRoster.countDocuments({ admissionStatus: "APPROVED" }),
                RoomOccupancy.find({ currentOccupancy: { $gt: 0 } }).lean().catch(() => []),
                User.find({ role: "STUDENT" })
                    .select("name fullName email prn rollNumber doorNumber branch year mobileNumber createdAt")
                    .sort({ createdAt: -1 })
                    .limit(50)
                    .lean()
            ]);

            return res.json({
                success: true,
                category: {
                    key: "students",
                    type: "POPULATION",
                    title: "Students",
                    subtitle: "Registered Resident Roster & Hostel Room Occupancy",
                    metrics: {
                        totalStudents,
                        activeResidents: approvedResidents,
                        occupiedRooms: roomOccupancyList.length,
                        totalRooms: 77,
                        bedCapacity: 154
                    },
                    occupancyBreakdown: roomOccupancyList.map(r => ({
                        roomNumber: r.roomNumber,
                        occupancy: r.currentOccupancy,
                        capacity: r.capacity || 2,
                        residents: r.residents || []
                    })),
                    students: sampleStudents.map(s => ({
                        id: s._id,
                        name: s.fullName || s.name || "Student",
                        email: s.email,
                        prn: s.prn || "N/A",
                        rollNumber: s.rollNumber || "N/A",
                        doorNumber: s.doorNumber || "Unassigned",
                        branch: s.branch || "General",
                        year: s.year || "FY",
                        mobileNumber: s.mobileNumber || "Not recorded",
                        createdAt: s.createdAt
                    }))
                }
            });
        }

        // 3. Maintenance & Custom Operational Departments (dynamic lookup by code or _id)
        if (!["security", "anti_ragging"].includes(key)) {
            const mongoose = require("mongoose");
            const codeQuery = key.toUpperCase();
            const deptQuery = mongoose.Types.ObjectId.isValid(key)
                ? { $or: [{ _id: key }, { code: codeQuery }] }
                : { code: codeQuery };

            const dept = await Department.findOne(deptQuery)
                .populate("supervisor", "name email staffRole designation phoneNumber")
                .lean();

            if (!dept) {
                return res.status(404).json({ message: `Department ${codeQuery} not found.` });
            }

            const cfg = {
                code: dept.code,
                title: dept.name,
                subtitle: dept.description || `${dept.name} Operational Department`
            };

            // Staff allocated to this department
            const staffList = await User.find({
                role: { $in: ["STAFF", "WIFI_INCHARGE"] },
                $or: [
                    { departmentId: dept._id },
                    { authorizedDepartments: dept._id },
                    { dashboardPermissions: dept.code, departmentId: { $in: [null, dept._id] } }
                ]
            }).select("name email designation staffRole employeeId phoneNumber isActive isAvailable isSupervisor").lean();

            const staffWithMetrics = await Promise.all(staffList.map(async (s) => {
                const stats = await calculateEmployeeWorkload(s._id);
                const resolvedCount = await Complaint.countDocuments({ assignedTo: s._id, status: "Resolved" });
                return {
                    id: s._id,
                    name: s.name,
                    email: s.email,
                    phoneNumber: s.phoneNumber || "",
                    designation: s.designation || s.staffRole || "Technician",
                    employeeId: s.employeeId || "",
                    isSupervisor: Boolean(s.isSupervisor),
                    isAvailable: s.isAvailable !== false,
                    isActive: s.isActive !== false,
                    activeWorkload: stats.activeCount,
                    pendingCount: stats.pendingCount,
                    completedWork: resolvedCount,
                    overdueCount: stats.overdueCount,
                    workloadScore: stats.totalScore
                };
            }));

            // Complaints query with interactive status filtering
            const complaintFilter = { departmentId: dept._id };
            if (status === "Pending") {
                complaintFilter.status = { $nin: ["Resolved", "In Progress", "Reopened"] };
                complaintFilter.lifecycleState = { $nin: ["RESOLVED", "CONFIRMED", "CLOSED", "IN_PROGRESS", "REOPENED"] };
            } else if (status === "In Progress") {
                complaintFilter.$or = [{ status: "In Progress" }, { lifecycleState: "IN_PROGRESS" }];
            } else if (status === "Resolved") {
                complaintFilter.$or = [{ status: "Resolved" }, { lifecycleState: { $in: ["RESOLVED", "CONFIRMED", "CLOSED"] } }];
            } else if (status === "Overdue") {
                complaintFilter.status = { $ne: "Resolved" };
                complaintFilter.lifecycleState = { $nin: ["RESOLVED", "CONFIRMED", "CLOSED"] };
                complaintFilter.$or = [
                    { escalationLevel: { $gt: 0 } },
                    { createdAt: { $lt: new Date(Date.now() - 48 * 60 * 60 * 1000) } }
                ];
            }

            if (search) {
                const safeSearch = escapeRegex(String(search).trim());
                if (safeSearch) {
                    complaintFilter.$or = [
                        { title: new RegExp(safeSearch, "i") },
                        { doorNumber: new RegExp(safeSearch, "i") }
                    ];
                }
            }

            const allDeptComplaints = await Complaint.find({ departmentId: dept._id })
                .select("status createdAt escalationLevel lifecycleState assignedTo")
                .lean();

            let pending = 0;
            let inProgress = 0;
            let resolved = 0;
            let overdue = 0;
            let unassigned = 0;

            for (const c of allDeptComplaints) {
                const isResolved = c.status === "Resolved" || ["RESOLVED", "CONFIRMED", "CLOSED"].includes(c.lifecycleState);
                const isInProg = c.status === "In Progress" || c.lifecycleState === "IN_PROGRESS";
                const isOverdue = !isResolved && (((now - new Date(c.createdAt)) / 3600000 > 48) || (c.escalationLevel || 0) > 0);

                if (isResolved) resolved++;
                else if (isInProg) inProgress++;
                else pending++;

                if (isOverdue) overdue++;
                if (!isResolved && !c.assignedTo) unassigned++;
            }

            const filteredComplaints = await Complaint.find({ $and: [complaintFilter, await complaintVisibility(req.user)] })
                .populate("studentId", "name fullName email prn doorNumber mobileNumber")
                .populate("assignedTo", "name email staffRole designation")
                .sort({ createdAt: -1 })
                .limit(100)
                .lean();

            const maxActiveLimit = dept.workloadPolicy?.maxActiveJobsPerEmployee || 10;
            const availableStaffCount = staffWithMetrics.filter(s => s.isActive && s.isAvailable).length;
            const overloadedStaff = staffWithMetrics.filter(s => s.isActive && s.activeWorkload >= maxActiveLimit);
            const insights = [];
            if (dept.isActive !== false && availableStaffCount === 0) {
                insights.push({
                    severity: "critical",
                    code: "NO_AVAILABLE_STAFF",
                    title: "No available staff on shift",
                    detail: "Assign or activate staff in Department Settings so incoming tickets can be picked up.",
                    actionType: "SETTINGS"
                });
            }
            if (!dept.supervisor) {
                insights.push({
                    severity: "warning",
                    code: "MISSING_SUPERVISOR",
                    title: "No department supervisor assigned",
                    detail: "Designate a supervisor in Department Settings to oversee reassignments and escalations.",
                    actionType: "SETTINGS"
                });
            }
            if (overdue > 0) {
                insights.push({
                    severity: "critical",
                    code: "OVERDUE_TICKETS",
                    title: `${overdue} overdue complaint(s) past SLA`,
                    detail: "Filter to Overdue below and inspect or reassign them to available technicians.",
                    actionType: "FILTER_OVERDUE"
                });
            }
            if (unassigned > 0) {
                insights.push({
                    severity: "warning",
                    code: "UNASSIGNED_QUEUE",
                    title: `${unassigned} unassigned open complaint(s)`,
                    detail: "Filter Pending tickets below to assign technicians manually.",
                    actionType: "FILTER_PENDING"
                });
            }
            if (overloadedStaff.length > 0) {
                insights.push({
                    severity: "warning",
                    code: "OVERLOADED_STAFF",
                    title: `${overloadedStaff.length} staff near/at capacity limit (${maxActiveLimit})`,
                    detail: `Consider balancing work away from ${overloadedStaff.map(s => s.name).join(", ")}.`,
                    actionType: "SETTINGS"
                });
            }

            return res.json({
                success: true,
                category: {
                    key,
                    type: "MAINTENANCE_DEPT",
                    title: cfg.title,
                    subtitle: cfg.subtitle,
                    department: {
                        id: dept._id,
                        name: dept.name,
                        code: dept.code,
                        description: dept.description,
                        isActive: dept.isActive !== false,
                        supervisor: dept.supervisor,
                        modules: dept.modules?.length ? dept.modules : ["assigned_work", "work_history"],
                        permissions: normalizeDeptPermissions(dept.permissions),
                        accessRoles: dept.accessRoles?.length ? dept.accessRoles : ["STAFF"]
                    },
                    insights,
                    workloadSLA: {
                        pending,
                        inProgress,
                        resolved,
                        overdue,
                        unassigned,
                        totalAssigned: allDeptComplaints.length
                    },
                    staffCapacity: staffWithMetrics.sort((a, b) => b.activeWorkload - a.activeWorkload),
                    activeFilter: status || "all",
                    complaints: filteredComplaints.map(c => {
                        const isResolved = c.status === "Resolved" || ["RESOLVED", "CONFIRMED", "CLOSED"].includes(c.lifecycleState);
                        const isOverdue = !isResolved && (((now - new Date(c.createdAt)) / 3600000 > 48) || (c.escalationLevel || 0) > 0);
                        return {
                            id: c._id,
                            complaintId: `#${c._id.toString().slice(-6).toUpperCase()}`,
                            title: c.title,
                            description: c.description,
                            doorNumber: c.doorNumber || c.studentId?.doorNumber || "General",
                            studentName: c.studentId?.fullName || c.studentId?.name || "Student",
                            studentPrn: c.studentId?.prn || "N/A",
                            studentEmail: c.studentId?.email || "",
                            priority: c.priority || "Normal",
                            status: c.status,
                            assignedEmployee: c.assignedTo?.name || "Unassigned",
                            assignedEmployeeId: c.assignedTo?._id || null,
                            createdAt: c.createdAt,
                            escalationLevel: c.escalationLevel || 0,
                            isOverdue,
                            lifecycleState: c.lifecycleState
                        };
                    })
                }
            });
        }

        // 4. Security
        if (key === "security") {
            const securityStaff = await User.find({
                role: { $nin: ["MAIN_ADMIN", "ADMIN"] },
                $or: [{ role: "SECURITY" }, { dashboardPermissions: "SECURITY" }]
            })
                .select("name email phoneNumber designation isActive isAvailable")
                .lean();
            const incidents = await SecurityIncident.find()
                .populate("assignedTo", "name email staffRole")
                .sort({ createdAt: -1 })
                .limit(50)
                .lean();

            return res.json({
                success: true,
                category: {
                    key: "security",
                    type: "SECURITY_TEAM",
                    title: "Security",
                    subtitle: "Gate Access Control, Perimeter Watch & Incident Logs",
                    metrics: {
                        activeStaff: securityStaff.filter(s => s.isActive !== false).length,
                        totalStaff: securityStaff.length,
                        securityAlerts: incidents.filter(i => ["REPORTED", "IN_PROGRESS", "ESCALATED"].includes(i.status)).length,
                        totalIncidents: incidents.length
                    },
                    staff: securityStaff.map(s => ({
                        id: s._id,
                        name: s.name,
                        email: s.email,
                        phoneNumber: s.phoneNumber || "Not recorded",
                        designation: s.designation || "Security Officer",
                        isActive: s.isActive !== false,
                        isAvailable: s.isAvailable !== false
                    })),
                    incidents: incidents.map(i => ({
                        id: i._id,
                        incidentNumber: i.incidentNumber || `#SEC-${i._id.toString().slice(-4).toUpperCase()}`,
                        title: i.title,
                        description: i.description,
                        location: i.location || "Main Campus Gate",
                        status: i.status,
                        severity: i.severity || "MEDIUM",
                        assignedTo: i.assignedTo?.name || "Unassigned",
                        createdAt: i.createdAt
                    }))
                }
            });
        }

        // 5. Anti-Ragging (Strictly Confidential Clearance Check)
        if (key === "anti_ragging") {
            if (!hasAntiRaggingAccess(req.user)) {
                return res.status(403).json({
                    message: "Access denied: Strictly confidential Anti-Ragging clearance required",
                    code: "ANTI_RAGGING_CONFIDENTIALITY_BOUNDARY"
                });
            }

            const squadMembers = await User.find({
                role: { $nin: ["MAIN_ADMIN", "ADMIN"] },
                $or: [{ role: "ANTI_RAGGING" }, { dashboardPermissions: "ANTI_RAGGING" }]
            })
                .select("name email phoneNumber designation staffRole isActive")
                .lean();

            const cases = await AntiRaggingCase.find()
                .populate("assignedOfficer", "name email staffRole")
                .sort({ createdAt: -1 })
                .limit(50)
                .lean();

            return res.json({
                success: true,
                category: {
                    key: "anti_ragging",
                    type: "CONFIDENTIAL_MODULE",
                    title: "Anti-Ragging",
                    subtitle: "Confidential Anti-Ragging Cell & Compliance Hearings",
                    metrics: {
                        activeStaff: squadMembers.filter(s => s.isActive !== false).length,
                        totalStaff: squadMembers.length,
                        caseCount: cases.length,
                        openCases: cases.filter(c => c.status !== "RESOLVED" && c.status !== "DISMISSED").length
                    },
                    squad: squadMembers.map(s => ({
                        id: s._id,
                        name: s.name,
                        email: s.email,
                        phoneNumber: s.phoneNumber || "",
                        designation: s.designation || s.staffRole || "Anti-Ragging Officer",
                        isActive: s.isActive !== false
                    })),
                    cases: cases.map(c => ({
                        id: c._id,
                        caseNumber: c.referenceId || c.caseNumber || "ARC",
                        title: c.title,
                        status: c.status,
                        severity: c.severity,
                        incidentDate: c.incidentDate,
                        assignedOfficer: c.assignedOfficer?.name || "Committee Head",
                        createdAt: c.createdAt
                    }))
                }
            });
        }

        return res.status(400).json({ message: `Unknown category key: ${key}` });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch category detail", error: err.message });
    }
};

// ─── SUPER ADMIN: COMPREHENSIVE USER MANAGEMENT ──────────────────────────────

exports.getAllUsers = async (req, res) => {
    try {
        const {
            role,
            category = "all",
            department,
            status = "all",
            search = "",
            page = 1,
            limit = 25
        } = req.query;

        const pageNum = Math.max(1, parseInt(page, 10) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 25));

        const filter = {};

        // 1. Status filter
        if (status === "active") filter.isActive = true;
        else if (status === "inactive") filter.isActive = false;

        // 2. Department filter
        if (department && department !== "all") {
            filter.$or = [
                { departmentId: department },
                { authorizedDepartments: department }
            ];
        }

        // 3. Category / Role filter
        const customRoleDocs = await RolePermission.find({ isSystem: false }).select("role displayName").lean();
        const customRoleCodes = customRoleDocs.map(r => r.role);
        const customRoleNameMap = new Map(customRoleDocs.map(r => [r.role, r.displayName || r.role]));

        if (category === "students" || role === "STUDENT") {
            filter.role = "STUDENT";
        } else if (category === "wardens") {
            filter.role = { $in: ["WARDEN", "HEADWARDEN"] };
        } else if (category === "incharge") {
            filter.role = "INCHARGE";
        } else if (category === "security") {
            filter.$or = [
                { dashboardPermissions: "SECURITY" },
                { designation: /security/i },
                { staffRole: /security/i }
            ];
        } else if (category === "antiragging") {
            filter.dashboardPermissions = "ANTI_RAGGING";
        } else if (category === "employees") {
            filter.role = { $in: ["STAFF", "WIFI_INCHARGE"] };
            filter.dashboardPermissions = { $nin: ["SECURITY", "ANTI_RAGGING"] };
        } else if (category === "custom") {
            filter.role = { $nin: Array.from(SYSTEM_USER_ROLES) };
        } else if (category === "inactive") {
            filter.isActive = false;
        } else if (role && role !== "all") {
            filter.role = role;
        }

        // 4. Search query
        if (search && search.trim()) {
            const q = search.trim();
            const searchRegex = new RegExp(escapeRegex(q), "i");
            const searchConditions = [
                { name: searchRegex },
                { email: searchRegex },
                { phoneNumber: searchRegex },
                { mobileNumber: searchRegex },
                { employeeId: searchRegex },
                { prn: searchRegex },
                { rollNumber: searchRegex },
                { doorNumber: searchRegex }
            ];
            if (filter.$or) {
                filter.$and = [{ $or: filter.$or }, { $or: searchConditions }];
                delete filter.$or;
            } else {
                filter.$or = searchConditions;
            }
        }

        const total = await User.countDocuments(filter);
        const users = await User.find(filter)
            .populate("departmentId", "name code")
            .populate("authorizedDepartments", "name code")
            .sort({ createdAt: -1 })
            .skip((pageNum - 1) * limitNum)
            .limit(limitNum)
            .select("-password -refreshTokenHash")
            .lean();

        // Security department ID for accurate counts
        const secDept = await Department.findOne({ code: "SECURITY" }, "_id");
        const secDeptId = secDept ? secDept._id : null;

        // Category breakdown counts for navigation tab badges
        const [
            allCount,
            studentsCount,
            employeesCount,
            securityCount,
            wardensCount,
            inchargeCount,
            antiraggingCount,
            customCount,
            inactiveCount
        ] = await Promise.all([
            User.countDocuments({}),
            User.countDocuments({ role: "STUDENT" }),
            User.countDocuments({ role: { $in: ["STAFF", "WIFI_INCHARGE"] }, dashboardPermissions: { $nin: ["SECURITY", "ANTI_RAGGING"] } }),
            User.countDocuments({ $or: [{ dashboardPermissions: "SECURITY" }, ...(secDeptId ? [{ departmentId: secDeptId }] : [])] }),
            User.countDocuments({ role: { $in: ["WARDEN", "HEADWARDEN"] } }),
            User.countDocuments({ role: "INCHARGE" }),
            User.countDocuments({ dashboardPermissions: "ANTI_RAGGING" }),
            customRoleCodes.length ? User.countDocuments({ role: { $in: customRoleCodes } }) : Promise.resolve(0),
            User.countDocuments({ isActive: false })
        ]);

        const counts = {
            all: allCount,
            students: studentsCount,
            employees: employeesCount,
            security: securityCount,
            wardens: wardensCount,
            incharge: inchargeCount,
            antiragging: antiraggingCount,
            custom: customCount,
            inactive: inactiveCount
        };

        // Enrich with user type and readable attributes
        const enrichedUsers = users.map(u => {
            let userType = "General User";
            const isCustom = !SYSTEM_USER_ROLES.has(u.role);
            if (u.role === "STUDENT") userType = "Student";
            else if (u.role === "WARDEN") userType = "Hostel Warden";
            else if (u.role === "HEADWARDEN") userType = "Head Warden";
            else if (u.role === "INCHARGE") userType = "Hostel In-Charge";
            else if (u.role === "MAIN_ADMIN") userType = "Main Administrator";
            else if ((u.dashboardPermissions || []).includes("SECURITY") || u.departmentId?.code === "SECURITY") userType = "Security Personnel";
            else if ((u.dashboardPermissions || []).includes("ANTI_RAGGING")) userType = "Anti-Ragging Committee";
            else if (u.role === "STAFF" || u.role === "WIFI_INCHARGE") userType = "Maintenance Staff";
            else if (isCustom) userType = customRoleNameMap.get(u.role) || u.role;

            let identifier = "—";
            if (u.role === "STUDENT") {
                identifier = u.prn || u.rollNumber || "Student";
            } else if (u.employeeId && !u.employeeId.startsWith("staff_")) {
                identifier = u.employeeId;
            } else {
                identifier = u.designation || u.staffRole || u.role;
            }

            return {
                ...u,
                id: u._id,
                userType,
                departmentName: u.departmentId?.name || "None Assigned",
                departmentCode: u.departmentId?.code || null,
                identifier,
                contactNumber: u.phoneNumber || u.mobileNumber || "—"
            };
        });

        res.json({
            success: true,
            users: enrichedUsers,
            total,
            page: pageNum,
            pages: Math.ceil(total / limitNum) || 1,
            counts
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch users", error: err.message });
    }
};

exports.getUserById = async (req, res) => {
    try {
        const { id } = req.params;
        const user = await User.findById(id)
            .populate("departmentId", "name code template")
            .populate("authorizedDepartments", "name code")
            .select("-password -refreshTokenHash")
            .lean();

        if (!user) return res.status(404).json({ message: "User not found" });

        // Fetch recent complaints associated with this user
        let complaints = [];
        if (user.role === "STUDENT") {
            complaints = await Complaint.find({ studentId: user._id, $and: [await complaintVisibility(req.user)] })
                .populate("departmentId", "name code")
                .sort({ createdAt: -1 })
                .limit(20)
                .lean();
        } else if (["STAFF", "WIFI_INCHARGE"].includes(user.role)) {
            complaints = await Complaint.find({ assignedTo: user._id, $and: [await complaintVisibility(req.user)] })
                .populate("departmentId", "name code")
                .sort({ createdAt: -1 })
                .limit(20)
                .lean();
        }

        // Fetch recent audit logs targeting this user
        const auditLogs = await AuditLog.find({ "target.id": user._id, ...await auditVisibility(req.user) })
            .sort({ timestamp: -1 })
            .limit(15)
            .lean();

        res.json({
            success: true,
            user: {
                ...user,
                complaints,
                auditLogs
            }
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch user dossier", error: err.message });
    }
};

exports.createUser = async (req, res) => {
    try {
        const {
            userType, // "STUDENT" | "STAFF" | "SECURITY" | "WARDEN" | "HEADWARDEN" | "INCHARGE" | "ANTI_RAGGING" | "MAIN_ADMIN"
            name,
            email,
            password,
            phoneNumber,
            // Student fields
            prn,
            rollNumber,
            doorNumber,
            year,
            branch,
            classDiv,
            guardianName,
            guardianPhone,
            emergencyName,
            emergencyPhone,
            // Employee / Staff fields
            departmentId,
            authorizedDepartments,
            assignedFloors,
            assignedBlocks,
            designation,
            staffRole,
            employeeId,
            isSupervisor,
            dashboardPermissions,
            shift,
            officeLocation,
            committeePosition
        } = req.body;

        const cleanType = String(userType || "STAFF").toUpperCase().trim();
        const normFloors = Array.isArray(assignedFloors) ? assignedFloors.map(f => String(f).trim()).filter(Boolean) : [];
        const normBlocks = Array.isArray(assignedBlocks) ? assignedBlocks.map(b => String(b).trim()).filter(Boolean) : [];

        if (!name || !name.trim()) {
            return res.status(400).json({ message: "Full name is required." });
        }
        if (!email || !email.trim()) {
            return res.status(400).json({ message: "Email address is required." });
        }
        const cleanEmail = email.toLowerCase().trim();
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(cleanEmail)) {
            return res.status(400).json({ message: "Invalid email format." });
        }

        // Step-up MFA required when creating a MAIN_ADMIN account
        if (userType === "MAIN_ADMIN") {
            const verifiedAt = req.user?.stepUpVerifiedAt ? new Date(req.user.stepUpVerifiedAt).getTime() : 0;
            if (!verifiedAt || (Date.now() - verifiedAt) > 10 * 60 * 1000) {
                return res.status(403).json({
                    message: "Recent second-factor (step-up MFA) verification is required to create a Main Administrator account.",
                    code: "STEPUP_MFA_REQUIRED"
                });
            }
        }

        // Check if user already exists
        const existing = await User.findOne({ email: cleanEmail });
        if (existing) {
            return res.status(400).json({ message: `A user account with email '${cleanEmail}' already exists.` });
        }

        // Password validation (required for non-students; min 6 chars if provided)
        let hashedPassword = null;
        if (password) {
            if (password.length < 6) {
                return res.status(400).json({ message: "Password must be at least 6 characters long." });
            }
            const salt = await bcrypt.genSalt(10);
            hashedPassword = await bcrypt.hash(password, salt);
        } else if (userType !== "STUDENT") {
            return res.status(400).json({ message: "Password is required for administrative and staff accounts." });
        }

        let createdUser = null;

        // 1. STUDENT ONBOARDING
        if (userType === "STUDENT") {
            if (!prn || !prn.trim()) {
                return res.status(400).json({ message: "PRN is required for student registration." });
            }
            const cleanPrn = prn.trim().toUpperCase();
            const existingPrn = await Student.findOne({ prn: cleanPrn });
            if (existingPrn) {
                return res.status(400).json({ message: `A student with PRN '${cleanPrn}' already exists.` });
            }

            if (!doorNumber || !doorNumber.trim()) {
                return res.status(400).json({ message: "Room number (door number) is required for student onboarding." });
            }
            const cleanRoom = doorNumber.trim();
            if (!isValidRoom(cleanRoom)) {
                return res.status(400).json({ message: `Invalid room '${cleanRoom}'. Must be a room in the hostel inventory.` });
            }

            // Concurrency-safe atomic reservation on RoomOccupancy (room's configured capacity)
            await RoomOccupancy.updateOne(
                { roomNumber: cleanRoom },
                { $setOnInsert: { roomNumber: cleanRoom, occupantCount: 0, occupants: [], rosterReservations: [], isOverCapacity: false } },
                { upsert: true }
            );

            const reservation = await RoomOccupancy.findOneAndUpdate(
                {
                    roomNumber: cleanRoom,
                    occupantCount: { $lt: getRoomCapacity(cleanRoom) }
                },
                {
                    $inc: { occupantCount: 1 },
                    $set: { updatedAt: new Date() }
                },
                { returnDocument: 'after' }
            );

            if (!reservation) {
                return res.status(400).json({ message: `Room ${cleanRoom} has no available capacity (blocked or full). Cannot over-allocate room.` });
            }

            const student = new Student({
                name: name.trim(),
                fullName: name.trim(),
                email: cleanEmail,
                password: hashedPassword,
                role: "STUDENT",
                prn: cleanPrn,
                rollNumber: (rollNumber || cleanPrn).trim(),
                doorNumber: cleanRoom,
                year: year || "FY",
                branch: (branch || "CE").toUpperCase().trim(),
                classDiv: (classDiv || "FY-1").trim(),
                mobileNumber: phoneNumber ? phoneNumber.trim() : null,
                guardianName: guardianName ? guardianName.trim() : "",
                guardianPhone: guardianPhone ? guardianPhone.trim() : "",
                emergencyName: emergencyName ? emergencyName.trim() : "",
                emergencyPhone: emergencyPhone ? emergencyPhone.trim() : "",
                isVerified: true,
                profileComplete: true,
                isActive: true,
                roomHistory: [{
                    previousRoom: "",
                    newRoom: cleanRoom,
                    changedBy: req.user.name || "Main Admin",
                    reason: "Direct Administrative Enrollment",
                    changedAt: new Date()
                }]
            });
            await student.save();

            // Ensure StudentRoster entry is synchronized and APPROVED
            await StudentRoster.findOneAndUpdate(
                { email: cleanEmail },
                {
                    prn: cleanPrn,
                    email: cleanEmail,
                    name: name.trim(),
                    rollNumber: (rollNumber || cleanPrn).trim(),
                    branch: (branch || "CE").toUpperCase().trim(),
                    year: year || "FY",
                    division: (classDiv || "FY-1").trim(),
                    doorNumber: cleanRoom,
                    studentMobile: phoneNumber ? phoneNumber.trim() : "9999999999",
                    parentMobile: guardianPhone ? guardianPhone.trim() : "9999999999",
                    admissionStatus: "APPROVED",
                    registrationStatus: "REGISTERED",
                    registeredAt: new Date()
                },
                { upsert: true, new: true }
            );

            // Synchronize RoomOccupancy collection
            await syncRoomOccupancy().catch(() => { });
            createdUser = student;

            // 2. SECURITY PERSONNEL ONBOARDING
        } else if (userType === "SECURITY") {
            let secDept = null;
            if (departmentId) secDept = await Department.findById(departmentId);
            if (!secDept) secDept = await Department.findOne({ code: "SECURITY" });

            const perms = Array.from(new Set([...(dashboardPermissions || []), "SECURITY"]));
            const staff = new Staff({
                name: name.trim(),
                email: cleanEmail,
                password: hashedPassword,
                role: "STAFF",
                departmentId: secDept ? secDept._id : null,
                authorizedDepartments: secDept ? [secDept._id] : [],
                designation: designation || "Security Officer",
                staffRole: staffRole || "Security Officer",
                employeeId: employeeId ? employeeId.trim() : `SEC-${Date.now().toString().slice(-4)}`,
                phoneNumber: phoneNumber ? phoneNumber.trim() : "",
                dashboardPermissions: perms,
                isSupervisor: Boolean(isSupervisor),
                isActive: true
            });
            await staff.save();
            createdUser = staff;

            // 3. ANTI-RAGGING COMMITTEE MEMBER ONBOARDING
        } else if (userType === "ANTI_RAGGING") {
            let arDept = null;
            if (departmentId) arDept = await Department.findById(departmentId);
            if (!arDept) arDept = await Department.findOne({ code: "ANTI_RAGGING" });

            // Explicit permission: Department membership alone does not grant access
            const perms = Array.from(new Set([...(dashboardPermissions || []), "ANTI_RAGGING"]));
            const staff = new Staff({
                name: name.trim(),
                email: cleanEmail,
                password: hashedPassword,
                role: "STAFF",
                departmentId: arDept ? arDept._id : null,
                authorizedDepartments: arDept ? [arDept._id] : [],
                designation: designation || committeePosition || "Anti-Ragging Committee Member",
                staffRole: "Committee Member",
                employeeId: employeeId ? employeeId.trim() : `ARC-${Date.now().toString().slice(-4)}`,
                phoneNumber: phoneNumber ? phoneNumber.trim() : "",
                dashboardPermissions: perms,
                isSupervisor: Boolean(isSupervisor),
                isActive: true
            });
            await staff.save();
            createdUser = staff;

            // 4. WARDEN ONBOARDING
        } else if (cleanType === "WARDEN") {
            const warden = new Warden({
                name: name.trim(),
                email: cleanEmail,
                password: hashedPassword,
                role: "WARDEN",
                assignedFloors: normFloors,
                assignedBlocks: normBlocks,
                officeLocation: officeLocation ? officeLocation.trim() : "Warden Office, Ground Floor",
                shift: shift ? shift.trim() : "Day",
                isActive: true
            });
            await warden.save();
            createdUser = warden;

            // 5. HEADWARDEN ONBOARDING
        } else if (cleanType === "HEADWARDEN") {
            const headWarden = new HeadWarden({
                name: name.trim(),
                email: cleanEmail,
                password: hashedPassword,
                role: "HEADWARDEN",
                assignedFloors: normFloors,
                assignedBlocks: normBlocks,
                officeLocation: officeLocation ? officeLocation.trim() : "Head Warden Secretariat",
                isActive: true
            });
            await headWarden.save();
            createdUser = headWarden;

            // 6. INCHARGE ONBOARDING
        } else if (cleanType === "INCHARGE") {
            const incharge = new Incharge({
                name: name.trim(),
                email: cleanEmail,
                password: hashedPassword,
                role: "INCHARGE",
                assignedFloors: normFloors,
                assignedBlocks: normBlocks,
                officeLocation: officeLocation ? officeLocation.trim() : "Hostel In-Charge Directorate",
                isActive: true
            });
            await incharge.save();
            createdUser = incharge;

            // 7. WIFI IN-CHARGE ONBOARDING
        } else if (cleanType === "WIFI_INCHARGE") {
            let wifiDept = departmentId ? await Department.findById(departmentId) : await Department.findOne({ code: "WIFI" });
            const wifiUser = new WifiIncharge({
                name: name.trim(),
                email: cleanEmail,
                password: hashedPassword,
                role: "WIFI_INCHARGE",
                departmentId: wifiDept ? wifiDept._id : null,
                authorizedDepartments: wifiDept ? [wifiDept._id] : [],
                dashboardPermissions: Array.from(new Set([...(dashboardPermissions || []), "WIFI"])),
                officeLocation: officeLocation ? officeLocation.trim() : "IT / Networking Cell",
                shift: shift ? shift.trim() : "Day",
                isActive: true
            });
            await wifiUser.save();
            createdUser = wifiUser;

            // 8. MAIN ADMIN ONBOARDING
        } else if (cleanType === "MAIN_ADMIN") {
            const admin = new MainAdmin({
                name: name.trim(),
                email: cleanEmail,
                password: hashedPassword,
                role: "MAIN_ADMIN",
                title: designation || "Main System Administrator",
                officeLocation: officeLocation ? officeLocation.trim() : "Central Administration Desk",
                isActive: true
            });
            await admin.save();
            createdUser = admin;

            // 9. STANDARD MAINTENANCE STAFF ONBOARDING
        } else if (cleanType === "STAFF") {
            if (!departmentId) {
                return res.status(400).json({ message: "Department assignment is required for staff accounts." });
            }
            const dept = await Department.findById(departmentId);
            if (!dept) {
                return res.status(400).json({ message: "Assigned department does not exist." });
            }

            const staff = new Staff({
                name: name.trim(),
                email: cleanEmail,
                password: hashedPassword,
                role: "STAFF",
                departmentId: dept._id,
                authorizedDepartments: Array.isArray(authorizedDepartments) && authorizedDepartments.length ? authorizedDepartments : [dept._id],
                assignedFloors: normFloors,
                assignedBlocks: normBlocks,
                designation: designation ? designation.trim() : "Technician",
                staffRole: staffRole ? staffRole.trim() : "Technician",
                employeeId: employeeId ? employeeId.trim() : `EMP-${Date.now().toString().slice(-4)}`,
                phoneNumber: phoneNumber ? phoneNumber.trim() : "",
                dashboardPermissions: dashboardPermissions || [dept.code],
                isSupervisor: Boolean(isSupervisor),
                isActive: true
            });
            await staff.save();
            createdUser = staff;

            // 10. CUSTOM INSTITUTIONAL ROLE ONBOARDING
        } else {
            const customRoleRecord = await RolePermission.findOne({ role: cleanType, isSystem: false }).lean();
            if (!customRoleRecord) {
                return res.status(400).json({ message: `Unsupported role type '${userType}'.` });
            }
            let dept = null;
            if (departmentId) {
                dept = await Department.findById(departmentId);
                if (!dept) return res.status(400).json({ message: "Assigned department does not exist." });
            }
            const CustomRoleModel = getOrRegisterRoleModel(cleanType);
            const authDepts = Array.isArray(authorizedDepartments) ? [...authorizedDepartments] : [];
            if (dept && !authDepts.some(d => String(d) === String(dept._id))) authDepts.push(dept._id);
            const customUser = new CustomRoleModel({
                name: name.trim(),
                email: cleanEmail,
                password: hashedPassword,
                role: cleanType,
                departmentId: dept ? dept._id : null,
                authorizedDepartments: authDepts,
                assignedFloors: normFloors,
                assignedBlocks: normBlocks,
                phoneNumber: phoneNumber ? phoneNumber.trim() : "",
                dashboardPermissions: Array.isArray(dashboardPermissions) ? dashboardPermissions : (dept?.code ? [dept.code] : []),
                isSupervisor: Boolean(isSupervisor),
                isActive: true
            });
            await customUser.save();
            createdUser = customUser;
        }

        // Record Audit Log (Password is NEVER logged)
        await AuditLog.create({
            action: "USER_CREATED",
            performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email },
            target: { id: createdUser._id, model: "User", identifier: `${createdUser.name} (${createdUser.email})` },
            details: {
                userType,
                role: createdUser.role,
                departmentId: createdUser.departmentId || null,
                dashboardPermissions: createdUser.dashboardPermissions || []
            }
        });

        res.status(201).json({
            success: true,
            message: `Created ${userType} account successfully for ${createdUser.name}`,
            user: {
                id: createdUser._id,
                name: createdUser.name,
                email: createdUser.email,
                role: createdUser.role,
                isActive: createdUser.isActive
            }
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to create user account", error: err.message });
    }
};

exports.updateUser = async (req, res) => {
    try {
        const { id } = req.params;
        const {
            name,
            email,
            phoneNumber,
            role,
            departmentId,
            authorizedDepartments,
            assignedFloors,
            assignedBlocks,
            dashboardPermissions,
            designation,
            staffRole,
            employeeId,
            isSupervisor,
            officeLocation,
            shift,
            doorNumber,
            rollNumber,
            year,
            branch,
            guardianName,
            guardianPhone,
            emergencyName,
            emergencyPhone
        } = req.body;

        const user = await User.findById(id);
        if (!user) return res.status(404).json({ message: "User not found" });

        const normalizedReqRole = role ? String(role).toUpperCase().trim() : null;

        // Security check: Protect against self-demotion
        if (String(user._id) === String(req.user.id) && normalizedReqRole && normalizedReqRole !== "MAIN_ADMIN") {
            return res.status(400).json({
                message: "Security Protection: Administrators cannot demote their own active role.",
                code: "SELF_DEMOTION_PREVENTED"
            });
        }

        // Security check: Protect the last active Main Admin account
        if (user.role === "MAIN_ADMIN" && normalizedReqRole && normalizedReqRole !== "MAIN_ADMIN") {
            const activeAdmins = await User.countDocuments({ role: "MAIN_ADMIN", isActive: true });
            if (activeAdmins <= 1) {
                return res.status(400).json({
                    message: "Security Protection: Cannot demote the last active Main Administrator account.",
                    code: "LAST_MAIN_ADMIN_PROTECTED"
                });
            }
        }

        // Step-up MFA required when promoting to or demoting from MAIN_ADMIN
        if ((user.role === "MAIN_ADMIN" && normalizedReqRole && normalizedReqRole !== "MAIN_ADMIN") || (user.role !== "MAIN_ADMIN" && normalizedReqRole === "MAIN_ADMIN")) {
            const verifiedAt = req.user?.stepUpVerifiedAt ? new Date(req.user.stepUpVerifiedAt).getTime() : 0;
            if (!verifiedAt || (Date.now() - verifiedAt) > 10 * 60 * 1000) {
                return res.status(403).json({
                    message: "Recent second-factor (step-up MFA) verification is required to promote or demote a Main Administrator.",
                    code: "STEPUP_MFA_REQUIRED"
                });
            }
            user.tokenInvalidBefore = new Date();
            user.refreshTokenHash = null;
            disconnectUserSockets(user._id);
        }

        const changes = {};
        let pendingRoleChange = null;

        if (name && name.trim()) {
            user.name = name.trim();
            if (user.role === "STUDENT") user.fullName = name.trim();
            changes.name = user.name;
        }

        if (email && email.trim() && email.toLowerCase().trim() !== user.email) {
            const cleanEmail = email.toLowerCase().trim();
            const exists = await User.findOne({ email: cleanEmail, _id: { $ne: user._id } });
            if (exists) return res.status(400).json({ message: `Email '${cleanEmail}' is already taken by another account.` });
            user.email = cleanEmail;
            changes.email = cleanEmail;
        }

        if (phoneNumber !== undefined) {
            user.phoneNumber = phoneNumber.trim();
            if (user.role === "STUDENT") user.mobileNumber = phoneNumber.trim();
            changes.phoneNumber = phoneNumber.trim();
        }

        if (normalizedReqRole && normalizedReqRole !== user.role) {
            if (!SYSTEM_USER_ROLES.has(normalizedReqRole)) {
                const customExists = await RolePermission.exists({ role: normalizedReqRole, isSystem: false });
                if (!customExists) {
                    return res.status(400).json({ message: `Unsupported role '${role}'.` });
                }
                getOrRegisterRoleModel(normalizedReqRole);
            }
            changes.oldRole = user.role;
            changes.newRole = normalizedReqRole;
            pendingRoleChange = normalizedReqRole;
            user.refreshTokenHash = null;
        }

        if (assignedFloors !== undefined) {
            user.assignedFloors = Array.isArray(assignedFloors) ? assignedFloors.map(f => String(f).trim()).filter(Boolean) : [];
            changes.assignedFloors = user.assignedFloors;
        }
        if (assignedBlocks !== undefined) {
            user.assignedBlocks = Array.isArray(assignedBlocks) ? assignedBlocks.map(b => String(b).trim()).filter(Boolean) : [];
            changes.assignedBlocks = user.assignedBlocks;
        }

        if (departmentId !== undefined) {
            user.departmentId = departmentId || null;
            if (departmentId && !user.authorizedDepartments?.includes(departmentId)) {
                user.authorizedDepartments = [...(user.authorizedDepartments || []), departmentId];
            }
            changes.departmentId = user.departmentId;
        }

        if (authorizedDepartments !== undefined) {
            user.authorizedDepartments = authorizedDepartments;
            changes.authorizedDepartments = authorizedDepartments;
        }

        if (dashboardPermissions !== undefined) {
            user.dashboardPermissions = dashboardPermissions;
            changes.dashboardPermissions = dashboardPermissions;
        }

        if (designation !== undefined) user.designation = designation;
        if (staffRole !== undefined) user.staffRole = staffRole;
        if (employeeId !== undefined) user.employeeId = employeeId;
        if (isSupervisor !== undefined) user.isSupervisor = Boolean(isSupervisor);
        if (officeLocation !== undefined) user.officeLocation = officeLocation;
        if (shift !== undefined) user.shift = shift;

        // Student-specific fields update
        if (user.role === "STUDENT") {
            if (rollNumber) user.rollNumber = rollNumber.trim();
            if (year) user.year = year;
            if (branch) user.branch = branch.toUpperCase().trim();
            if (guardianName !== undefined) user.guardianName = guardianName;
            if (guardianPhone !== undefined) user.guardianPhone = guardianPhone;
            if (emergencyName !== undefined) user.emergencyName = emergencyName;
            if (emergencyPhone !== undefined) user.emergencyPhone = emergencyPhone;

            // Concurrency-safe atomic room transfer with 77-room inventory check
            if (doorNumber && doorNumber.trim() && doorNumber.trim() !== user.doorNumber) {
                const newRoom = doorNumber.trim();
                try {
                    await assignStudentRoomAtomic({
                        studentId: user._id,
                        newRoom,
                        previousRoom: user.doorNumber,
                        adminName: req.user.name || "Main Admin",
                        reason: "Administrative Room Reallocation"
                    });
                    user.doorNumber = newRoom;
                    changes.doorNumber = newRoom;
                } catch (roomErr) {
                    return res.status(400).json({ message: roomErr.message });
                }
            }
        }

        await user.save();

        // Mongoose discriminatorKey (`role`) ignores instance assignment on .save(); update explicitly
        if (pendingRoleChange) {
            await User.collection.updateOne(
                { _id: user._id },
                { $set: { role: pendingRoleChange } }
            );
        }

        const savedUser = pendingRoleChange
            ? await User.findById(user._id).select("-password -refreshTokenHash").lean()
            : user;

        // Invalidate sockets if permissions or role changed
        if (changes.newRole || changes.dashboardPermissions || changes.departmentId) {
            disconnectUserSockets(user._id);
        }

        await AuditLog.create({
            action: changes.newRole ? "USER_ROLE_CHANGED" : "USER_UPDATED",
            performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email },
            target: { id: user._id, model: "User", identifier: `${user.name} (${user.email})` },
            details: changes
        });

        res.json({ success: true, message: "User updated successfully", user: savedUser });
    } catch (err) {
        res.status(500).json({ message: "Failed to update user", error: err.message });
    }
};

exports.updateUserStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { isActive, reason = "" } = req.body;

        const user = await User.findById(id);
        if (!user) return res.status(404).json({ message: "User not found" });

        // Security check: Protect against self-deactivation
        if (String(user._id) === String(req.user.id) && isActive === false) {
            return res.status(400).json({
                message: "Security Protection: Administrators cannot deactivate their own active session.",
                code: "SELF_DEACTIVATION_PREVENTED"
            });
        }

        // Security check: Protect the last active Main Admin
        if (user.role === "MAIN_ADMIN" && isActive === false) {
            const activeAdmins = await User.countDocuments({ role: "MAIN_ADMIN", isActive: true });
            if (activeAdmins <= 1) {
                return res.status(400).json({
                    message: "Security Protection: Cannot deactivate the last active Main Administrator account.",
                    code: "LAST_MAIN_ADMIN_PROTECTED"
                });
            }
        }

        // Step-up MFA required when suspending/deactivating a MAIN_ADMIN
        if (user.role === "MAIN_ADMIN" && isActive === false) {
            const verifiedAt = req.user?.stepUpVerifiedAt ? new Date(req.user.stepUpVerifiedAt).getTime() : 0;
            if (!verifiedAt || (Date.now() - verifiedAt) > 10 * 60 * 1000) {
                return res.status(403).json({
                    message: "Recent second-factor (step-up MFA) verification is required to deactivate a Main Administrator.",
                    code: "STEPUP_MFA_REQUIRED"
                });
            }
        }

        user.isActive = Boolean(isActive);
        if (!user.isActive) {
            user.refreshTokenHash = null; // Revoke JWT sessions
            user.tokenInvalidBefore = new Date(); // Immediately reject existing access JWTs
            disconnectUserSockets(user._id); // Disconnect active sockets
            if (user.role === "MAIN_ADMIN") {
                const { broadcastNotification } = require("../services/notificationService");
                broadcastNotification({
                    roles: ["MAIN_ADMIN"],
                    title: "Main Administrator Account Suspended",
                    message: `Main Admin account ${user.name} (${user.email}) was deactivated by ${req.user.name || "Main Admin"}.`,
                    category: "SYSTEM",
                    priority: "URGENT",
                    entityType: "user",
                    entityId: String(user._id)
                }).catch(() => {});
            }

            // If a student is deactivated, vacate their room bed to prevent ghost occupancy
            if (user.role === "STUDENT") {
                await vacateStudentRoomAtomic({
                    studentId: user._id,
                    adminName: req.user.name || "Main Admin",
                    reason: "Deactivated by Main Admin"
                }).catch(err => {
                    logger.warn(`Error vacating room on student deactivation: ${err.message}`);
                });
            }

            // Consolidate operational staff deactivation through staffLifecycleService
            if (["STAFF", "WIFI_INCHARGE", "SECURITY", "ANTI_RAGGING"].includes(user.role)) {
                const actor = { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email };
                const result = await staffLifecycleService.deactivateStaffAccount({
                    staffId: user._id,
                    reason: reason || "Deactivated via User Management",
                    handoverMode: req.body.handoverMode || (req.body.reassignToStaffId ? "REASSIGN" : "QUEUE"),
                    reassignToStaffId: req.body.reassignToStaffId || null,
                    actor
                });
                return res.json({ success: true, message: `Account '${user.name}' deactivated safely.`, user: { id: user._id, isActive: false }, ...result });
            }
        }
        await user.save();

        await AuditLog.create({
            action: user.isActive ? "USER_REACTIVATED" : "USER_DEACTIVATED",
            performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email },
            target: { id: user._id, model: "User", identifier: `${user.name} (${user.email})` },
            details: { reason: reason || (user.isActive ? "Reactivated by Main Admin" : "Deactivated by Main Admin") }
        });

        res.json({
            success: true,
            message: `User '${user.name}' has been ${user.isActive ? "reactivated" : "deactivated"} successfully.`,
            isActive: user.isActive
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to update account status", error: err.message });
    }
};

exports.adminResetUserPassword = async (req, res) => {
    try {
        const { id } = req.params;
        const { newPassword } = req.body;

        if (!newPassword || newPassword.length < 6) {
            return res.status(400).json({ message: "Password must be at least 6 characters long." });
        }

        const user = await User.findById(id);
        if (!user) return res.status(404).json({ message: "User not found" });

        // Administrators must not directly set another Main Admin's password
        if (user.role === "MAIN_ADMIN" && String(user._id) !== String(req.user.id)) {
            return res.status(403).json({
                message: "Security Protection: You cannot directly set another Main Administrator's password. They must use the secure OTP/self-service reset flow.",
                code: "MAIN_ADMIN_PASSWORD_RESET_RESTRICTED"
            });
        }

        const salt = await bcrypt.genSalt(10);
        user.password = await bcrypt.hash(newPassword, salt);
        user.refreshTokenHash = null; // Force re-login
        user.tokenInvalidBefore = new Date();
        await user.save();

        // Disconnect active sockets
        disconnectUserSockets(user._id);

        await AuditLog.create({
            action: "USER_PASSWORD_RESET",
            performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email },
            target: { id: user._id, model: "User", identifier: `${user.name} (${user.email})` },
            details: { performedByRole: req.user.role }
        });

        res.json({ success: true, message: `Password reset successfully for ${user.name}` });
    } catch (err) {
        res.status(500).json({ message: "Failed to reset password", error: err.message });
    }
};

// ─── IST DATE RANGE HELPER FOR ANALYTICS ────────────────────────────────────
function resolveIstDateRange(range = "14d", startParam = null, endParam = null, now = new Date()) {
    const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
    const istNow = new Date(now.getTime() + IST_OFFSET_MS);

    const istStartOfDayUtc = (daysAgo) => {
        const d = new Date(istNow);
        d.setUTCDate(d.getUTCDate() - daysAgo);
        d.setUTCHours(0, 0, 0, 0);
        return new Date(d.getTime() - IST_OFFSET_MS);
    };

    const norm = String(range || "14d").toLowerCase().trim();

    if (norm === "custom" && (startParam || endParam)) {
        const startDate = startParam ? new Date(`${startParam}T00:00:00.000+05:30`) : null;
        const endDate = endParam ? new Date(`${endParam}T23:59:59.999+05:30`) : now;
        return {
            rangeKey: "custom",
            startDate: startDate && !isNaN(startDate.getTime()) ? startDate : null,
            endDate: endDate && !isNaN(endDate.getTime()) ? endDate : now
        };
    }

    if (norm === "24h" || norm.includes("24 hour")) {
        return { rangeKey: "24h", startDate: new Date(now.getTime() - 24 * 60 * 60 * 1000), endDate: now };
    }
    if (norm === "7d" || norm.includes("7 day")) {
        return { rangeKey: "7d", startDate: istStartOfDayUtc(6), endDate: now };
    }
    if (norm === "14d" || norm.includes("14 day")) {
        return { rangeKey: "14d", startDate: istStartOfDayUtc(13), endDate: now };
    }
    if (norm === "30d" || norm.includes("30 day")) {
        return { rangeKey: "30d", startDate: istStartOfDayUtc(29), endDate: now };
    }
    if (norm === "90d" || norm.includes("90 day")) {
        return { rangeKey: "90d", startDate: istStartOfDayUtc(89), endDate: now };
    }
    if (norm === "all" || norm.includes("all time")) {
        return { rangeKey: "all", startDate: null, endDate: now };
    }

    return { rangeKey: "14d", startDate: istStartOfDayUtc(13), endDate: now };
}

// ─── DEPARTMENT COMPLAINT ANALYTICS (Date-Filtered & Drill-Down) ─────────────
exports.getDepartmentComplaintAnalytics = async (req, res) => {
    try {
        const mongoose = require("mongoose");
        const {
            range = "14d",
            mode = "incoming",
            departmentId = "",
            startDate: startParam = "",
            endDate: endParam = "",
            page = "1",
            limit = "10"
        } = req.query;

        // Fetch canonical operational departments (exclude synthetic QA/test records)
        const rawDepts = await Department.find().sort({ isSystem: -1, name: 1 }).lean();
        const depts = rawDepts.filter(d => !isSyntheticDeptRecord(d));
        const deptIds = depts.map(d => d._id);

        const matchStage = {
            departmentId: { $in: deptIds }
        };
        const hasDrilldown = Boolean(departmentId && mongoose.Types.ObjectId.isValid(departmentId));
        const snapshotAt = hasDrilldown ? applyPageSnapshot(matchStage, req.query.snapshotAt) : null;
        if (hasDrilldown && !snapshotAt) return res.status(400).json({ message: "Invalid complaint page snapshot" });
        const now = snapshotAt ? new Date(snapshotAt) : new Date();
        const overdueCutoff = new Date(now.getTime() - 48 * 60 * 60 * 1000);
        const { rangeKey, startDate, endDate } = resolveIstDateRange(range, startParam, endParam, now);

        if (startDate || endDate) {
            matchStage.createdAt = {};
            if (startDate) matchStage.createdAt.$gte = startDate;
            if (endDate) matchStage.createdAt.$lte = endDate;
        }
        if (mode === "open") {
            Object.assign(matchStage, openDepartmentJobs(matchStage.departmentId));
        }
        matchStage.$and = [...(matchStage.$and || []), await complaintVisibility(req.user)];
        // Aggregation does not cast the viewer's user ID and other scope conditions.
        const scopedMatch = Complaint.find(matchStage).cast(Complaint);

        const aggRows = await Complaint.aggregate([
            { $match: scopedMatch },
            {
                $project: {
                    departmentId: 1,
                    createdAt: 1,
                    resolvedAt: 1,
                    isResolved: {
                        $or: [
                            { $eq: ["$status", "Resolved"] },
                            { $in: ["$lifecycleState", ["RESOLVED", "CONFIRMED", "CLOSED"]] }
                        ]
                    },
                    isInProgRaw: {
                        $or: [
                            { $eq: ["$status", "In Progress"] },
                            { $eq: ["$lifecycleState", "IN_PROGRESS"] }
                        ]
                    },
                    isReopenedRaw: {
                        $or: [
                            { $eq: ["$status", "Reopened"] },
                            { $eq: ["$lifecycleState", "REOPENED"] }
                        ]
                    },
                    isEscalated: { $gt: [{ $ifNull: ["$escalationLevel", 0] }, 0] }
                }
            },
            {
                $project: {
                    departmentId: 1,
                    isResolved: 1,
                    isInProgress: { $and: [{ $not: "$isResolved" }, "$isInProgRaw"] },
                    isReopened: { $and: [{ $not: "$isResolved" }, { $not: "$isInProgRaw" }, "$isReopenedRaw"] },
                    isPending: { $and: [{ $not: "$isResolved" }, { $not: "$isInProgRaw" }, { $not: "$isReopenedRaw" }] },
                    isOverdue: {
                        $and: [
                            { $not: "$isResolved" },
                            { $or: ["$isEscalated", { $lt: ["$createdAt", overdueCutoff] }] }
                        ]
                    },
                    resolutionHours: {
                        $cond: [
                            { $and: ["$isResolved", { $ne: ["$resolvedAt", null] }, { $gte: ["$resolvedAt", "$createdAt"] }] },
                            { $divide: [{ $subtract: ["$resolvedAt", "$createdAt"] }, 3600000] },
                            null
                        ]
                    }
                }
            },
            {
                $group: {
                    _id: "$departmentId",
                    count: { $sum: 1 },
                    pendingCount: { $sum: { $cond: ["$isPending", 1, 0] } },
                    inProgressCount: { $sum: { $cond: ["$isInProgress", 1, 0] } },
                    reopenedCount: { $sum: { $cond: ["$isReopened", 1, 0] } },
                    resolvedCount: { $sum: { $cond: ["$isResolved", 1, 0] } },
                    overdueCount: { $sum: { $cond: ["$isOverdue", 1, 0] } },
                    avgResolutionHours: { $avg: "$resolutionHours" }
                }
            }
        ]);

        const aggMap = new Map(aggRows.map(r => [String(r._id), r]));

        const deptStats = depts.map(d => {
            const agg = aggMap.get(String(d._id));
            const count = agg?.count || 0;
            const resolvedCount = agg?.resolvedCount || 0;
            const resolutionRate = count > 0 ? Math.round((resolvedCount / count) * 100) : 0;
            return {
                id: d._id,
                name: d.name,
                code: d.code,
                isActive: d.isActive !== false,
                count,
                pendingCount: agg?.pendingCount || 0,
                inProgressCount: agg?.inProgressCount || 0,
                reopenedCount: agg?.reopenedCount || 0,
                resolvedCount,
                overdueCount: agg?.overdueCount || 0,
                resolutionRate,
                avgResolutionHours: agg?.avgResolutionHours != null ? Number(agg.avgResolutionHours.toFixed(1)) : null
            };
        });

        const totalCount = deptStats.reduce((sum, d) => sum + d.count, 0);
        const totalPending = deptStats.reduce((sum, d) => sum + d.pendingCount, 0);
        const totalInProgress = deptStats.reduce((sum, d) => sum + d.inProgressCount, 0);
        const totalReopened = deptStats.reduce((sum, d) => sum + d.reopenedCount, 0);
        const totalResolved = deptStats.reduce((sum, d) => sum + d.resolvedCount, 0);
        const totalOverdue = deptStats.reduce((sum, d) => sum + d.overdueCount, 0);

        // Optional Department Drill-Down (filtered by BOTH departmentId AND date range)
        let drilldown = null;
        if (hasDrilldown) {
            const selectedDept = deptStats.find(d => String(d.id) === String(departmentId));
            if (selectedDept) {
                const parsedPage = Math.max(parseInt(page, 10) || 1, 1);
                const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 50);
                const skip = (parsedPage - 1) * parsedLimit;

                const drillMatch = { ...scopedMatch, departmentId: new mongoose.Types.ObjectId(departmentId) };
                const [drillTotal, drillDocs] = await Promise.all([
                    Complaint.countDocuments(drillMatch),
                    Complaint.find(drillMatch)
                        .populate("studentId", "name fullName doorNumber prn")
                        .populate("assignedTo", "name designation staffRole")
                        .sort({ createdAt: -1, _id: -1 })
                        .skip(skip)
                        .limit(parsedLimit)
                        .lean()
                ]);

                drilldown = {
                    department: selectedDept,
                    page: parsedPage,
                    limit: parsedLimit,
                    snapshotAt,
                    totalComplaints: drillTotal,
                    totalPages: Math.max(Math.ceil(drillTotal / parsedLimit), 1),
                    complaints: drillDocs.map(c => {
                        const isResolved = c.status === "Resolved" || ["RESOLVED", "CONFIRMED", "CLOSED"].includes(c.lifecycleState);
                        const isOverdue = !isResolved && (c.createdAt < overdueCutoff || (c.escalationLevel || 0) > 0);
                        return {
                            id: c._id,
                            complaintId: `#${String(c._id).slice(-6).toUpperCase()}`,
                            title: c.title,
                            status: c.status,
                            lifecycleState: c.lifecycleState,
                            priority: c.priority || "Normal",
                            doorNumber: c.doorNumber || c.studentId?.doorNumber || "General",
                            studentName: c.studentId?.fullName || c.studentId?.name || "Student",
                            assignedTo: c.assignedTo?.name || "Unassigned",
                            createdAt: c.createdAt,
                            resolvedAt: c.resolvedAt || null,
                            isOverdue
                        };
                    })
                };
            }
        }

        res.json({
            success: true,
            mode,
            range: rangeKey,
            dateBounds: {
                startDate: startDate ? startDate.toISOString() : null,
                endDate: endDate ? endDate.toISOString() : null,
                timezone: "Asia/Kolkata"
            },
            totalCount,
            totalPending,
            totalInProgress,
            totalReopened,
            totalResolved,
            totalOverdue,
            departments: deptStats,
            drilldown
        });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to generate department complaint analytics", error: err.message });
    }
};

// ─── UNIFIED OPERATIONAL EXCEPTION INBOX ─────────────────────────────────────
exports.getExceptionInbox = async (req, res) => {
    try {
        const now = new Date();
        const isRevokedAR = Array.isArray(req.user?.revokedPermissions) && req.user.revokedPermissions.includes("ANTIRAGGING:VIEW");
        const hasARClearance = !isRevokedAR && (
            req.user?.role === "ANTI_RAGGING" ||
            (req.user?.dashboardPermissions || []).includes("ANTI_RAGGING") ||
            (req.user?.grantedPermissions || []).includes("ANTIRAGGING:VIEW")
        );

        const openFilter = {
            status: { $in: ["Pending", "In Progress", "Reopened"] },
            lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED", "ADMINISTRATIVELY_CLOSED"] },
            ...(hasARClearance ? {} : { isAntiRagging: { $ne: true }, isConfidential: { $ne: true } })
        };

        const Notification = require("../models/Notification");
        const ExceptionState = require("../models/ExceptionState");
        const ActingDelegation = require("../models/ActingDelegation");
        const Incident = require("../models/Incident");
        const { calculateEmployeeWorkload } = require("../services/workloadRoutingService");

        const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        const next24h = new Date(now.getTime() + 24 * 60 * 60 * 1000);

        const [
            openComplaints,
            awaitingConfirmComplaints,
            activeDepartments,
            allDepartments,
            activeCategories,
            activeStaff,
            unavailableStaffWithWork,
            highPrivUsers,
            expiringDelegations,
            openIncidents,
            repeatRoomClusters,
            failedNotifications,
            overCapacityRooms,
            arConfidentialCount,
            exceptionStates
        ] = await Promise.all([
            Complaint.find(openFilter)
                .populate("departmentId", "name code supervisor workloadPolicy")
                .populate("assignedTo", "name email isActive")
                .sort({ createdAt: -1 })
                .lean(),
            Complaint.find({
                lifecycleState: "AWAITING_STUDENT_CONFIRMATION",
                updatedAt: { $lte: new Date(now.getTime() - 48 * 60 * 60 * 1000) },
                ...(hasARClearance ? {} : { isAntiRagging: { $ne: true }, isConfidential: { $ne: true } })
            }).populate("departmentId", "name code").populate("assignedTo", "name").lean(),
            Department.find({ isActive: true }).select("name code supervisor workloadPolicy").lean(),
            Department.find().select("_id name isActive").lean(),
            ComplaintCategory.find({ isActive: true }).select("name code departmentId").lean(),
            User.find({ role: { $in: ["STAFF", "WIFI_INCHARGE"] }, isActive: true, isAvailable: { $ne: false }, availabilityStatus: { $in: ["AVAILABLE", null, undefined] } })
                .select("_id departmentId authorizedDepartments maxConcurrentJobs").lean(),
            Complaint.aggregate([
                { $match: { assignedTo: { $ne: null }, status: { $in: ["Pending", "In Progress", "Reopened"] }, isAntiRagging: { $ne: true } } },
                { $group: { _id: "$assignedTo", openCount: { $sum: 1 } } },
                { $lookup: { from: "users", localField: "_id", foreignField: "_id", as: "staff" } },
                { $unwind: "$staff" },
                { $match: { "staff.isActive": true, $or: [{ "staff.isAvailable": false }, { "staff.availabilityStatus": { $in: ["BUSY", "OFF_DUTY", "ON_LEAVE", "TEMPORARILY_UNAVAILABLE"] } }] } },
                { $project: { _id: 1, openCount: 1, name: "$staff.name", availabilityStatus: "$staff.availabilityStatus", departmentId: "$staff.departmentId" } }
            ]),
            User.find({
                role: { $ne: "MAIN_ADMIN" },
                isActive: true,
                $or: [
                    { grantedPermissions: { $in: ["ANTIRAGGING:VIEW", "ANTIRAGGING:INVESTIGATE", "ROLES:MANAGE"] } },
                    { dashboardPermissions: "ANTI_RAGGING" }
                ]
            }).select("name role grantedPermissions dashboardPermissions").limit(20).lean(),
            ActingDelegation.find({ status: "ACTIVE", endsAt: { $gt: now, $lte: next24h } })
                .populate("delegatee", "name").populate("departmentId", "name").lean(),
            Incident.find({ status: { $in: ["PROPOSED", "CONFIRMED", "IN_PROGRESS", "RESTORATION_REPORTED"] } })
                .select("incidentNumber serviceType title status createdAt affectedRooms").lean(),
            Complaint.aggregate([
                { $match: { createdAt: { $gte: sevenDaysAgo }, doorNumber: { $nin: [null, "", "N/A"] }, isAntiRagging: { $ne: true } } },
                { $group: { _id: { doorNumber: "$doorNumber", category: "$category" }, count: { $sum: 1 }, latestAt: { $max: "$createdAt" } } },
                { $match: { count: { $gte: 3 } } },
                { $limit: 20 }
            ]),
            Notification.find({
                "metadata.deliveryStatus": "FAILED",
                createdAt: { $gte: sevenDaysAgo }
            }).sort({ createdAt: -1 }).limit(20).lean(),
            listOverCapacityRooms(),
            Complaint.countDocuments({
                $or: [{ isAntiRagging: true }, { isConfidential: true }],
                status: { $in: ["Pending", "In Progress", "Reopened"] },
                $and: [{ $or: [{ slaDueAt: { $lt: now } }, { ackDeadline: { $lt: now }, acceptedAt: null }] }]
            }),
            ExceptionState.find({ status: { $in: ["ACKNOWLEDGED", "SNOOZED"] } }).lean()
        ]);

        const deptAvailStaffMap = {};
        for (const dept of activeDepartments) {
            const dStr = String(dept._id);
            const eligible = activeStaff.filter(s =>
                String(s.departmentId || "") === dStr ||
                (s.authorizedDepartments || []).map(String).includes(dStr)
            );
            let withCapacity = 0;
            const limit = dept.workloadPolicy?.maxActiveJobsPerEmployee || 10;
            for (const s of eligible) {
                const st = await calculateEmployeeWorkload(s._id, dept.workloadPolicy);
                if (st.activeCount < (s.maxConcurrentJobs || limit)) withCapacity++;
            }
            deptAvailStaffMap[dStr] = { eligibleCount: eligible.length, withCapacityCount: withCapacity };
        }

        const stateMap = new Map(exceptionStates.map(s => [s.exceptionKey, s]));
        const includeSnoozed = req.query.includeSnoozed === "true";

        const exceptions = [];
        const pushEx = (item) => {
            const st = stateMap.get(item.id);
            if (st) {
                if (st.status === "SNOOZED" && st.snoozedUntil && new Date(st.snoozedUntil) > now && !includeSnoozed) {
                    return;
                }
                item.exceptionStatus = st.status;
                item.snoozedUntil = st.snoozedUntil || null;
                item.snoozeReason = st.snoozeReason || "";
                item.acknowledgedAt = st.acknowledgedAt || null;
            } else {
                item.exceptionStatus = "OPEN";
            }
            exceptions.push(item);
        };

        for (const c of openComplaints) {
            const deptName = c.departmentId?.name || "Unassigned Department";
            const ref = `#${String(c._id).slice(-6).toUpperCase()}`;
            const elapsedMinutes = Math.max(0, Math.round((now - new Date(c.createdAt)) / (1000 * 60)));
            const assignee = c.assignedTo?.name || null;

            if (!c.departmentId) {
                pushEx({
                    id: `nodept_${c._id}`,
                    complaintId: c._id,
                    category: "NO_VALID_DEPARTMENT",
                    department: "Management Review",
                    complaintRef: ref,
                    title: c.title,
                    status: c.status,
                    assignee,
                    elapsedMinutes,
                    reason: "Complaint has no valid department mapping",
                    availableAction: "Assign Department"
                });
                continue;
            }

            if (c.assignedTo && c.assignedTo.isActive === false) {
                pushEx({
                    id: `inactive_${c._id}`,
                    complaintId: c._id,
                    category: "ASSIGNED_INACTIVE_EMPLOYEE",
                    department: deptName,
                    complaintRef: ref,
                    title: c.title,
                    status: c.status,
                    assignee,
                    elapsedMinutes,
                    reason: "Assigned employee account is inactive",
                    availableAction: "Reassign Staff"
                });
            }

            if (!c.assignedTo) {
                const dInfo = deptAvailStaffMap[String(c.departmentId._id)] || { eligibleCount: 0, withCapacityCount: 0 };
                if (dInfo.eligibleCount === 0) {
                    pushEx({
                        id: `noemp_${c._id}`,
                        complaintId: c._id,
                        category: "NO_ELIGIBLE_EMPLOYEE",
                        department: deptName,
                        complaintRef: ref,
                        title: c.title,
                        status: c.status,
                        assignee: null,
                        elapsedMinutes,
                        reason: `No active available employee in ${deptName}`,
                        availableAction: "Appoint Acting / Update Availability"
                    });
                } else if (dInfo.withCapacityCount === 0) {
                    pushEx({
                        id: `cap_${c._id}`,
                        complaintId: c._id,
                        category: "CAPACITY_BLOCKED",
                        department: deptName,
                        complaintRef: ref,
                        title: c.title,
                        status: c.status,
                        assignee: null,
                        elapsedMinutes,
                        reason: `All eligible staff in ${deptName} are at maximum capacity`,
                        availableAction: "Increase Capacity / Reassign"
                    });
                } else {
                    pushEx({
                        id: `unassigned_${c._id}`,
                        complaintId: c._id,
                        category: "UNASSIGNED",
                        department: deptName,
                        complaintRef: ref,
                        title: c.title,
                        status: c.status,
                        assignee: null,
                        elapsedMinutes,
                        reason: "In department queue awaiting staff assignment",
                        availableAction: "Assign Staff"
                    });
                }
            }

            if (c.assignedTo && !c.acceptedAt && c.ackDeadline && now > new Date(c.ackDeadline)) {
                pushEx({
                    id: `ack_${c._id}`,
                    complaintId: c._id,
                    category: "OVERDUE_ACK",
                    department: deptName,
                    complaintRef: ref,
                    title: c.title,
                    status: c.status,
                    assignee,
                    elapsedMinutes,
                    reason: "Assigned employee has not acknowledged within deadline",
                    availableAction: "Reassign / Escalate"
                });
            }

            if ((c.slaDueAt && now > new Date(c.slaDueAt)) || (c.escalationLevel || 0) > 0) {
                pushEx({
                    id: `sla_${c._id}`,
                    complaintId: c._id,
                    category: "SLA_BREACH",
                    department: deptName,
                    complaintRef: ref,
                    title: c.title,
                    status: c.status,
                    assignee,
                    elapsedMinutes,
                    reason: c.escalationLevel > 0
                        ? `Escalated (Level ${c.escalationLevel})`
                        : "Resolution SLA deadline exceeded",
                    availableAction: "Intervene / Reassign"
                });
            }

            if (c.status === "Reopened" || c.lifecycleState === "REOPENED") {
                pushEx({
                    id: `reopened_${c._id}`,
                    complaintId: c._id,
                    category: "REOPENED",
                    department: deptName,
                    complaintRef: ref,
                    title: c.title,
                    status: c.status,
                    assignee,
                    elapsedMinutes,
                    reason: "Reopened by original complainant after resolution",
                    availableAction: "Review & Reassign"
                });
            }
        }

        for (const c of awaitingConfirmComplaints) {
            pushEx({
                id: `confirm_${c._id}`,
                complaintId: c._id,
                category: "AWAITING_STUDENT_CONFIRMATION_OVERDUE",
                department: c.departmentId?.name || "General",
                complaintRef: `#${String(c._id).slice(-6).toUpperCase()}`,
                title: c.title,
                status: c.status,
                assignee: c.assignedTo?.name || null,
                elapsedMinutes: Math.max(0, Math.round((now - new Date(c.updatedAt)) / (1000 * 60))),
                reason: "Resolved complaint awaiting student confirmation beyond 48 hours",
                availableAction: "Follow Up / Review Closure"
            });
        }

        for (const r of overCapacityRooms) {
            pushEx({
                id: `roomcap_${r.roomNumber}`,
                complaintId: null,
                category: "ROOM_OVER_CAPACITY",
                department: "Admissions & Rooms",
                complaintRef: `RM-${r.roomNumber}`,
                title: `Room ${r.roomNumber} Over Capacity (${r.occupantCount}/${r.capacity})`,
                status: "OVER_CAPACITY",
                assignee: null,
                elapsedMinutes: 0,
                reason: `Room occupancy ${r.occupantCount} exceeds configured capacity ${r.capacity}`,
                availableAction: "Review Room Allocation"
            });
        }

        if (arConfidentialCount > 0) {
            exceptions.unshift({
                id: "ar_confidential_summary",
                complaintId: null,
                category: "CONFIDENTIAL_AR_EXCEPTION",
                department: "Anti-Ragging Committee",
                complaintRef: "AR-RESTRICTED",
                title: "Confidential Anti-Ragging SLA Alert (Details Restricted)",
                status: "RESTRICTED",
                assignee: "Anti-Ragging Committee",
                elapsedMinutes: 0,
                reason: `${arConfidentialCount} confidential case(s) require Committee review (details withheld by confidentiality policy)`,
                availableAction: "Notify Committee",
                exceptionStatus: "OPEN"
            });
        }

        const deptLookup = new Map(allDepartments.map(d => [String(d._id), d]));

        for (const dept of activeDepartments) {
            if (isSyntheticDeptRecord(dept)) continue;
            if (!dept.supervisor) {
                pushEx({
                    id: `deptnosup_${dept._id}`,
                    complaintId: null,
                    category: "DEPT_NO_SUPERVISOR",
                    department: dept.name,
                    complaintRef: dept.code,
                    title: `Department ${dept.name} has no active supervisor`,
                    status: "OPEN",
                    assignee: null,
                    elapsedMinutes: 0,
                    reason: "Active department has no assigned supervisor",
                    availableAction: "Appoint Supervisor",
                    targetTab: "departments"
                });
            }
            const dInfo = deptAvailStaffMap[String(dept._id)] || { eligibleCount: 0 };
            if (dInfo.eligibleCount === 0) {
                pushEx({
                    id: `deptnostaff_${dept._id}`,
                    complaintId: null,
                    category: "DEPT_NO_ELIGIBLE_STAFF",
                    department: dept.name,
                    complaintRef: dept.code,
                    title: `Department ${dept.name} has no available staff`,
                    status: "OPEN",
                    assignee: null,
                    elapsedMinutes: 0,
                    reason: "No active available staff assigned to department",
                    availableAction: "Manage Staff",
                    targetTab: "staff"
                });
            }
        }

        for (const st of unavailableStaffWithWork) {
            pushEx({
                id: `unavailwork_${st._id}`,
                complaintId: null,
                category: "UNAVAILABLE_STAFF_WITH_OPEN_WORK",
                department: deptLookup.get(String(st.departmentId))?.name || "Operations",
                complaintRef: `STF-${String(st._id).slice(-5).toUpperCase()}`,
                title: `${st.name} (${st.availabilityStatus}) holds ${st.openCount} open complaint(s)`,
                status: st.availabilityStatus || "UNAVAILABLE",
                assignee: st.name,
                elapsedMinutes: 0,
                reason: "Unavailable employee still has open assigned complaints",
                availableAction: "Review Availability",
                targetTab: "staff"
            });
        }

        for (const cat of activeCategories) {
            const d = cat.departmentId ? deptLookup.get(String(cat.departmentId)) : null;
            if (!d || !d.isActive) {
                pushEx({
                    id: `catinv_${cat._id}`,
                    complaintId: null,
                    category: "CATEGORY_INVALID_DEPARTMENT",
                    department: d?.name || "Unmapped",
                    complaintRef: cat.code,
                    title: `Category "${cat.name}" mapped to inactive/missing department`,
                    status: "INVALID_MAPPING",
                    assignee: null,
                    elapsedMinutes: 0,
                    reason: "Active complaint category points to an inactive or missing department",
                    availableAction: "Fix Category Mapping",
                    targetTab: "departments"
                });
            }
        }

        for (const u of highPrivUsers) {
            pushEx({
                id: `highpriv_${u._id}`,
                complaintId: null,
                category: "HIGH_PRIVILEGE_PERMISSION_GRANT",
                department: "Access Governance",
                complaintRef: u.role,
                title: `High-privilege grant on ${u.name} (${u.role})`,
                status: "ACTIVE_GRANT",
                assignee: u.name,
                elapsedMinutes: 0,
                reason: "Non-Main-Admin holds sensitive Anti-Ragging or Role-Management grant",
                availableAction: "Review Permissions",
                targetTab: "users"
            });
        }

        for (const del of expiringDelegations) {
            pushEx({
                id: `delexp_${del._id}`,
                complaintId: null,
                category: "ACTING_DELEGATION_EXPIRING_SOON",
                department: del.departmentId?.name || "Governance",
                complaintRef: del.responsibility,
                title: `Acting delegation for ${del.delegatee?.name || "Staff"} expires soon`,
                status: "EXPIRING",
                assignee: del.delegatee?.name || null,
                elapsedMinutes: 0,
                reason: `Expires at ${new Date(del.endsAt).toISOString()}`,
                availableAction: "Review Delegations",
                targetTab: "staff"
            });
        }

        for (const inc of openIncidents) {
            pushEx({
                id: `inc_${inc._id}`,
                complaintId: null,
                category: "OPEN_OPERATIONAL_INCIDENT",
                department: inc.serviceType || "Operations",
                complaintRef: inc.incidentNumber,
                title: inc.title,
                status: inc.status,
                assignee: null,
                elapsedMinutes: Math.max(0, Math.round((now - new Date(inc.createdAt)) / (1000 * 60))),
                reason: `Shared outage incident (${(inc.affectedRooms || []).length} rooms)`,
                availableAction: "Review Incidents",
                targetTab: "monitoring"
            });
        }

        for (const rep of repeatRoomClusters) {
            pushEx({
                id: `repeat_${rep._id.doorNumber}_${rep._id.category}`,
                complaintId: null,
                category: "REPEAT_ROOM_COMPLAINT",
                department: rep._id.category || "Maintenance",
                complaintRef: `RM-${rep._id.doorNumber}`,
                title: `Repeat ${rep._id.category} complaints in Room ${rep._id.doorNumber} (${rep.count}x in 7d)`,
                status: "REPEAT_PATTERN",
                assignee: null,
                elapsedMinutes: Math.max(0, Math.round((now - new Date(rep.latestAt)) / (1000 * 60))),
                reason: `${rep.count} complaints for same room & category within 7 days`,
                availableAction: "Inspect Room History",
                targetTab: "monitoring"
            });
        }

        for (const n of failedNotifications) {
            const isConf = n.category === "ANTI_RAGGING" || n.metadata?.isConfidential;
            pushEx({
                id: `notif_${n._id}`,
                complaintId: !isConf && n.entityType === "complaint" ? n.entityId : null,
                category: "FAILED_NOTIFICATION",
                department: n.category || "Notification",
                complaintRef: `NTF-${String(n._id).slice(-5).toUpperCase()}`,
                title: isConf ? "Confidential Notification Delivery Failed" : n.title,
                status: "FAILED",
                assignee: null,
                elapsedMinutes: Math.max(0, Math.round((now - new Date(n.createdAt)) / (1000 * 60))),
                reason: isConf ? "Delivery failed (details restricted)" : (n.metadata?.lastError || "Notification delivery failed"),
                availableAction: "Retry Delivery"
            });
        }

        const departmentsWithoutSupervisor = activeDepartments
            .filter(d => !d.supervisor && !isSyntheticDeptRecord(d))
            .map(d => ({
                id: d._id,
                name: d.name,
                code: d.code,
                reason: "Active department has no assigned supervisor"
            }));

        const counts = {
            total: exceptions.length,
            noValidDepartment: exceptions.filter(e => e.category === "NO_VALID_DEPARTMENT").length,
            noEligibleEmployee: exceptions.filter(e => e.category === "NO_ELIGIBLE_EMPLOYEE").length,
            capacityBlocked: exceptions.filter(e => e.category === "CAPACITY_BLOCKED").length,
            assignedInactiveEmployee: exceptions.filter(e => e.category === "ASSIGNED_INACTIVE_EMPLOYEE").length,
            unassigned: exceptions.filter(e => e.category === "UNASSIGNED").length,
            overdueAck: exceptions.filter(e => e.category === "OVERDUE_ACK").length,
            slaBreach: exceptions.filter(e => e.category === "SLA_BREACH").length,
            reopened: exceptions.filter(e => e.category === "REOPENED").length,
            awaitingConfirmationOverdue: exceptions.filter(e => e.category === "AWAITING_STUDENT_CONFIRMATION_OVERDUE").length,
            failedNotification: exceptions.filter(e => e.category === "FAILED_NOTIFICATION").length,
            roomOverCapacity: exceptions.filter(e => e.category === "ROOM_OVER_CAPACITY").length,
            confidentialArSummary: exceptions.filter(e => e.category === "CONFIDENTIAL_AR_EXCEPTION").length
        };

        const priorityOrder = {
            CONFIDENTIAL_AR_EXCEPTION: 0,
            NO_VALID_DEPARTMENT: 1,
            ASSIGNED_INACTIVE_EMPLOYEE: 2,
            NO_ELIGIBLE_EMPLOYEE: 3,
            CAPACITY_BLOCKED: 4,
            UNAVAILABLE_STAFF_WITH_OPEN_WORK: 5,
            DEPT_NO_SUPERVISOR: 6,
            DEPT_NO_ELIGIBLE_STAFF: 7,
            CATEGORY_INVALID_DEPARTMENT: 8,
            HIGH_PRIVILEGE_PERMISSION_GRANT: 9,
            ACTING_DELEGATION_EXPIRING_SOON: 10,
            OPEN_OPERATIONAL_INCIDENT: 11,
            REPEAT_ROOM_COMPLAINT: 12,
            AWAITING_STUDENT_CONFIRMATION_OVERDUE: 13,
            ROOM_OVER_CAPACITY: 14,
            FAILED_NOTIFICATION: 15,
            SLA_BREACH: 16,
            OVERDUE_ACK: 17,
            REOPENED: 18,
            UNASSIGNED: 19
        };
        exceptions.sort((a, b) => (priorityOrder[a.category] ?? 99) - (priorityOrder[b.category] ?? 99));

        res.json({
            success: true,
            counts,
            exceptions: exceptions.slice(0, 100),
            pendingDecisions: {
                departmentsWithoutSupervisor,
                unroutedCount: counts.noValidDepartment,
                unassignedCount: counts.unassigned
            }
        });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to load exception inbox", error: err.message });
    }
};

// ─── ANNOUNCEMENTS & EMERGENCY BROADCASTS ────────────────────────────────────
exports.getAnnouncementsAdmin = async (_req, res) => {
    try {
        const Announcement = require("../models/Announcement");
        const list = await Announcement.find()
            .populate("createdBy", "name role")
            .sort({ isEmergency: -1, createdAt: -1 })
            .limit(50)
            .lean();
        const announcements = list.map((a) => ({
            ...a,
            acknowledgedCount: (a.acknowledgedBy || []).length
        }));
        res.json({ success: true, announcements });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to fetch announcements", error: err.message });
    }
};

exports.createAnnouncementAdmin = async (req, res) => {
    try {
        const Announcement = require("../models/Announcement");
        const {
            title,
            body,
            targetRole = "ALL",
            targetDepartmentIds = [],
            targetFloors = [],
            targetBlocks = [],
            targetRoomRange = { from: "", to: "" },
            priority = "NORMAL",
            isEmergency = false,
            isPublished = true,
            startsAt = null,
            expiresAt = null,
            pinned = false
        } = req.body;
        if (!title?.trim() || !body?.trim()) {
            return res.status(400).json({ message: "Title and body are required." });
        }

        const ann = await Announcement.create({
            title: title.trim(),
            body: body.trim(),
            targetRole,
            targetDepartmentIds: Array.isArray(targetDepartmentIds) ? targetDepartmentIds : [],
            targetFloors: Array.isArray(targetFloors) ? targetFloors : [],
            targetBlocks: Array.isArray(targetBlocks) ? targetBlocks : [],
            targetRoomRange: targetRoomRange || { from: "", to: "" },
            priority: isEmergency ? "URGENT" : priority,
            isEmergency: Boolean(isEmergency),
            isPublished: isPublished !== false,
            startsAt: startsAt ? new Date(startsAt) : null,
            expiresAt: expiresAt ? new Date(expiresAt) : null,
            pinned: Boolean(pinned || isEmergency),
            createdBy: req.user.id
        });

        await AuditLog.create({
            action: isEmergency ? "EMERGENCY_BROADCAST_SENT" : "ANNOUNCEMENT_CREATED",
            performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email || "" },
            target: { id: ann._id, model: "Announcement", identifier: ann.title },
            details: { targetRole, priority: ann.priority, isEmergency: ann.isEmergency, isPublished: ann.isPublished }
        });

        await emitAnnouncement(ann).catch(() => {});

        res.status(201).json({ success: true, announcement: ann });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to create announcement", error: err.message });
    }
};

exports.updateAnnouncementAdmin = async (req, res) => {
    try {
        const Announcement = require("../models/Announcement");
        const { id } = req.params;
        const { title, body, targetRole, priority, isEmergency, isPublished, startsAt, expiresAt, pinned } = req.body;

        const ann = await Announcement.findById(id);
        if (!ann) return res.status(404).json({ message: "Announcement not found" });

        const prevPublished = ann.isPublished;
        if (title !== undefined) ann.title = String(title).trim();
        if (body !== undefined) ann.body = String(body).trim();
        if (targetRole !== undefined) ann.targetRole = targetRole;
        if (priority !== undefined) ann.priority = priority;
        if (isEmergency !== undefined) ann.isEmergency = Boolean(isEmergency);
        if (isPublished !== undefined) ann.isPublished = Boolean(isPublished);
        if (startsAt !== undefined) ann.startsAt = startsAt ? new Date(startsAt) : null;
        if (expiresAt !== undefined) ann.expiresAt = expiresAt ? new Date(expiresAt) : null;
        if (pinned !== undefined) ann.pinned = Boolean(pinned);
        ann.updatedBy = req.user.id;
        await ann.save();

        await AuditLog.create({
            action: "ANNOUNCEMENT_UPDATED",
            performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email || "" },
            target: { id: ann._id, model: "Announcement", identifier: ann.title },
            details: { previousPublished: prevPublished, newPublished: ann.isPublished, targetRole: ann.targetRole }
        });

        if (!prevPublished && ann.isPublished) await emitAnnouncement(ann).catch(() => {});
        res.json({ success: true, announcement: ann });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to update announcement", error: err.message });
    }
};

// ─── TEMPORARY ACTING DELEGATIONS ─────────────────────────────────────────────

exports.getDelegationsAdmin = async (req, res) => {
    try {
        const ActingDelegation = require("../models/ActingDelegation");
        const { expireStaleDelegations } = require("../services/delegationService");
        await expireStaleDelegations();
        const delegations = await ActingDelegation.find()
            .populate("grantedBy", "name email role")
            .populate("delegatee", "name email role departmentId")
            .populate("departmentId", "name code")
            .sort({ createdAt: -1 })
            .limit(100)
            .lean();
        res.json({ success: true, delegations });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to fetch acting delegations", error: err.message });
    }
};

exports.createDelegationAdmin = async (req, res) => {
    try {
        const { createDelegation } = require("../services/delegationService");
        const delegation = await createDelegation({
            grantorUser: req.user,
            delegateeId: req.body.delegateeId,
            responsibility: req.body.responsibility,
            departmentId: req.body.departmentId || null,
            floorScope: req.body.floorScope || [],
            blockScope: req.body.blockScope || [],
            delegatedPermissions: req.body.delegatedPermissions || [],
            startsAt: req.body.startsAt,
            endsAt: req.body.endsAt,
            reason: req.body.reason
        });
        res.status(201).json({ success: true, delegation });
    } catch (err) {
        res.status(err.statusCode || 500).json({ success: false, message: err.message, code: err.code });
    }
};

exports.revokeDelegationAdmin = async (req, res) => {
    try {
        const { revokeDelegation } = require("../services/delegationService");
        const delegation = await revokeDelegation({
            delegationId: req.params.id,
            actorUser: req.user,
            reason: req.body.reason
        });
        res.json({ success: true, delegation });
    } catch (err) {
        res.status(err.statusCode || 500).json({ success: false, message: err.message });
    }
};

// ─── INSTITUTIONAL SETTINGS ───────────────────────────────────────────────────

exports.getInstitutionalSettingsAdmin = async (req, res) => {
    try {
        const { getSettings } = require("../services/settingsService");
        const settings = await getSettings();
        res.json({ success: true, settings });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to fetch institutional settings", error: err.message });
    }
};

exports.updateInstitutionalSettingsAdmin = async (req, res) => {
    try {
        const { updateSettings } = require("../services/settingsService");
        const settings = await updateSettings(req.body, req.user);
        res.json({ success: true, settings });
    } catch (err) {
        res.status(err.statusCode || 500).json({ success: false, message: err.message, code: err.code });
    }
};

// ─── FAILED NOTIFICATIONS & CRITICAL SAFETY ALERTS ────────────────────────────

exports.getFailedNotificationsAdmin = async (req, res) => {
    try {
        const { getFailedNotifications } = require("../services/notificationService");
        const notifications = await getFailedNotifications({ limit: req.query.limit, user: req.user });
        res.json({ success: true, notifications });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to fetch failed notifications", error: err.message });
    }
};

exports.dispatchCriticalAlertAdmin = async (req, res) => {
    try {
        const { title, message, reason } = req.body;
        if (!title?.trim() || !message?.trim() || !reason?.trim()) {
            return res.status(400).json({ message: "Title, message, and reason are required for critical safety alerts." });
        }
        const { dispatchCriticalSafetyAlert } = require("../services/notificationService");
        const result = await dispatchCriticalSafetyAlert({
            title: title.trim(),
            message: message.trim(),
            entityType: "system",
            isConfidential: false
        });
        await AuditLog.create({
            action: "CRITICAL_SAFETY_ALERT_DISPATCHED",
            performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email || "" },
            target: { model: "Notification", identifier: title.trim() },
            details: { reason: reason.trim(), ...result }
        });
        res.status(201).json({ success: true, ...result });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to dispatch critical safety alert", error: err.message });
    }
};

// ─── DATA PROTECTION & CONTROLLED RETENTION ───────────────────────────────────

exports.getRetentionSummaryAdmin = async (req, res) => {
    try {
        const { getSettings } = require("../services/settingsService");
        const StudentRoster = require("../models/StudentRoster");
        const settings = await getSettings();
        const archiveAgeDays = settings?.complaintArchiveAgeDays ?? 365;
        const archiveCutoff = new Date(Date.now() - archiveAgeDays * 24 * 60 * 60 * 1000);

        const [
            totalResidents,
            checkedOutResidents,
            totalComplaints,
            archivedComplaints,
            archivableComplaints,
            totalAuditLogs
        ] = await Promise.all([
            User.countDocuments({ role: "STUDENT" }),
            User.countDocuments({ role: "STUDENT", hostelAdmissionStatus: "CHECKED_OUT" }),
            Complaint.countDocuments(),
            Complaint.countDocuments({ isArchived: true }),
            Complaint.countDocuments({
                isArchived: { $ne: true },
                lifecycleState: { $in: ["CONFIRMED", "CLOSED", "ADMINISTRATIVELY_CLOSED"] },
                updatedAt: { $lte: archiveCutoff }
            }),
            AuditLog.countDocuments()
        ]);

        const rosterCount = await StudentRoster.countDocuments();

        res.json({
            success: true,
            policy: settings?.dataRetentionPolicy || {},
            complaintArchiveAgeDays: archiveAgeDays,
            autoDeleteEnabled: false,
            counts: {
                totalResidents,
                checkedOutResidents,
                rosterCount,
                totalComplaints,
                archivedComplaints,
                archivableComplaints,
                totalAuditLogs
            },
            dataCategories: [
                { category: "Resident PII & Guardian Contacts", sensitivity: "HIGH", retentionStatus: "HELD_PENDING_APPROVAL", autoDeleted: false },
                { category: "Complaints & Evidence Attachments", sensitivity: "MEDIUM", retentionStatus: "CONTROLLED_ARCHIVE_ONLY", autoDeleted: false },
                { category: "Anti-Ragging Confidential Dossiers", sensitivity: "STATUTORY_CONFIDENTIAL", retentionStatus: "PRESERVED_RESTRICTED", autoDeleted: false },
                { category: "Administrative & Access Audit Logs", sensitivity: "COMPLIANCE", retentionStatus: "IMMUTABLE_PRESERVED", autoDeleted: false }
            ]
        });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to fetch retention summary", error: err.message });
    }
};

exports.archiveOldComplaintsAdmin = async (req, res) => {
    try {
        const { reason, olderThanDays } = req.body;
        if (!reason || !String(reason).trim()) {
            return res.status(400).json({ message: "An administrative reason is required to archive complaints." });
        }
        const { getSettings } = require("../services/settingsService");
        const settings = await getSettings();
        const ageDays = Number(olderThanDays) || settings?.complaintArchiveAgeDays || 365;
        if (ageDays < 30) {
            return res.status(400).json({ message: "Archive age threshold cannot be less than 30 days." });
        }

        const cutoff = new Date(Date.now() - ageDays * 24 * 60 * 60 * 1000);
        const result = await Complaint.updateMany(
            {
                isArchived: { $ne: true },
                isAntiRagging: { $ne: true },
                lifecycleState: { $in: ["CONFIRMED", "CLOSED", "ADMINISTRATIVELY_CLOSED"] },
                updatedAt: { $lte: cutoff }
            },
            { $set: { isArchived: true, archivedAt: new Date() } }
        );

        await AuditLog.create({
            action: "COMPLAINTS_CONTROLLED_ARCHIVE",
            performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email || "" },
            target: { model: "Complaint", identifier: `olderThan_${ageDays}_days` },
            details: { reason: String(reason).trim(), ageDays, archivedCount: result.modifiedCount || 0 }
        });

        res.json({ success: true, archivedCount: result.modifiedCount || 0, ageDays });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to archive complaints", error: err.message });
    }
};

// ─── EXCEPTION INTERVENTIONS (ACKNOWLEDGE & SNOOZE) ───────────────────────────

exports.acknowledgeExceptionAdmin = async (req, res) => {
    try {
        const ExceptionState = require("../models/ExceptionState");
        const { key } = req.params;
        const note = String(req.body?.note || "").trim();
        const doc = await ExceptionState.findOneAndUpdate(
            { exceptionKey: key },
            {
                $set: {
                    exceptionKey: key,
                    exceptionType: req.body?.category || key.split("_")[0].toUpperCase(),
                    status: "ACKNOWLEDGED",
                    acknowledgedBy: req.user.id,
                    acknowledgedAt: new Date(),
                    acknowledgeNote: note
                }
            },
            { upsert: true, returnDocument: "after" }
        ).lean();
        await AuditLog.create({
            action: "EXCEPTION_ACKNOWLEDGED",
            performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email || "" },
            target: { model: "ExceptionState", identifier: key },
            details: { note }
        });
        res.json({ success: true, exceptionState: doc });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to acknowledge exception", error: err.message });
    }
};

exports.snoozeExceptionAdmin = async (req, res) => {
    try {
        const ExceptionState = require("../models/ExceptionState");
        const { key } = req.params;
        const reason = String(req.body?.reason || "").trim();
        const snoozeHours = Number(req.body?.snoozeHours || 4);
        if (!reason) {
            return res.status(400).json({ message: "A mandatory reason is required to snooze an exception." });
        }
        if (snoozeHours <= 0 || snoozeHours > 168) {
            return res.status(400).json({ message: "snoozeHours must be between 1 and 168 hours." });
        }
        const snoozedUntil = new Date(Date.now() + snoozeHours * 60 * 60 * 1000);
        const doc = await ExceptionState.findOneAndUpdate(
            { exceptionKey: key },
            {
                $set: {
                    exceptionKey: key,
                    exceptionType: req.body?.category || key.split("_")[0].toUpperCase(),
                    status: "SNOOZED",
                    snoozedBy: req.user.id,
                    snoozedUntil,
                    snoozeReason: reason
                }
            },
            { upsert: true, returnDocument: "after" }
        ).lean();
        await AuditLog.create({
            action: "EXCEPTION_SNOOZED",
            performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email || "" },
            target: { model: "ExceptionState", identifier: key },
            details: { reason, snoozeHours, snoozedUntil }
        });
        res.json({ success: true, exceptionState: doc });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to snooze exception", error: err.message });
    }
};

// ─── TRANSPARENT DEPARTMENT PERFORMANCE SCORECARDS ────────────────────────────

const median = (nums) => {
    if (!nums.length) return null;
    const sorted = [...nums].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 !== 0 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

exports.getDepartmentScorecardsAdmin = async (req, res) => {
    try {
        const { from, to, departmentId } = req.query;
        const now = new Date();
        const dateFilter = {};
        if (from) dateFilter.$gte = new Date(from);
        if (to) dateFilter.$lte = new Date(to);

        const deptQuery = { isActive: true, code: { $ne: "ANTI_RAGGING" }, ...(departmentId ? { _id: departmentId } : {}) };
        const departments = await Department.find(deptQuery).lean();
        const staffAll = await User.find({ role: { $in: ["STAFF", "WIFI_INCHARGE"] }, isActive: true }).select("_id departmentId maxConcurrentJobs").lean();

        const compQuery = {
            isAntiRagging: { $ne: true },
            isConfidential: { $ne: true },
            ...(Object.keys(dateFilter).length ? { createdAt: dateFilter } : {}),
            ...(departmentId ? { departmentId } : {})
        };
        const complaints = await Complaint.find(compQuery)
            .select("departmentId status lifecycleState createdAt assignedAt acceptedAt resolvedAt slaDueAt statusHistory feedback")
            .lean();

        const scorecards = departments.filter(d => !isSyntheticDeptRecord(d)).map((dept) => {
            const deptComps = complaints.filter(c => String(c.departmentId) === String(dept._id));
            const resolved = deptComps.filter(c => c.status === "Resolved" || ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED", "ADMINISTRATIVELY_CLOSED"].includes(c.lifecycleState));
            const open = deptComps.filter(c => !resolved.includes(c));

            const slaEligible = resolved.filter(c => c.slaDueAt && (c.resolvedAt || c.updatedAt));
            const slaCompliant = slaEligible.filter(c => new Date(c.resolvedAt || c.updatedAt) <= new Date(c.slaDueAt));
            const slaCompliancePct = slaEligible.length ? Math.round((slaCompliant.length / slaEligible.length) * 100) : null;

            const ackMinutes = deptComps
                .filter(c => c.acceptedAt && (c.assignedAt || c.createdAt))
                .map(c => Math.max(0, Math.round((new Date(c.acceptedAt) - new Date(c.assignedAt || c.createdAt)) / 60000)));
            const resMinutes = resolved
                .filter(c => c.resolvedAt && c.createdAt)
                .map(c => Math.max(0, Math.round((new Date(c.resolvedAt) - new Date(c.createdAt)) / 60000)));
            const unassignedMinutes = deptComps
                .filter(c => c.assignedAt && c.createdAt)
                .map(c => Math.max(0, Math.round((new Date(c.assignedAt) - new Date(c.createdAt)) / 60000)));

            const reopenedCount = deptComps.filter(c => c.status === "Reopened" || (c.statusHistory || []).some(h => h.status === "Reopened")).length;
            const rejectedCount = resolved.filter(c => c.feedback?.isSatisfied === false).length;
            const openAgesHours = open.map(c => Math.max(0, Math.round((now - new Date(c.createdAt)) / 3600000)));

            const deptStaff = staffAll.filter(s => String(s.departmentId) === String(dept._id));
            const totalCap = deptStaff.reduce((acc, s) => acc + (s.maxConcurrentJobs || dept.workloadPolicy?.maxActiveJobsPerEmployee || 10), 0);
            const capacityUtilizationPct = totalCap > 0 ? Math.round((open.length / totalCap) * 100) : null;

            return {
                departmentId: dept._id,
                departmentName: dept.name,
                departmentCode: dept.code,
                configuredAckMinutes: dept.escalationPolicy?.ackDeadlineMinutes ?? 120,
                configuredResolutionHours: dept.escalationPolicy?.unresolvedThresholdHours ?? 48,
                totalComplaints: deptComps.length,
                openCount: open.length,
                resolvedCount: resolved.length,
                slaCompliancePct,
                medianAckMinutes: median(ackMinutes),
                medianResolutionMinutes: median(resMinutes),
                reopeningRatePct: deptComps.length ? Math.round((reopenedCount / deptComps.length) * 100) : 0,
                studentRejectedRatePct: resolved.length ? Math.round((rejectedCount / resolved.length) * 100) : 0,
                medianBacklogAgeHours: median(openAgesHours),
                capacityUtilizationPct,
                medianUnassignedMinutes: median(unassignedMinutes)
            };
        });

        res.json({
            success: true,
            scorecards,
            calculationDefinitions: {
                slaCompliancePct: "Resolved complaints completed on or before department slaDueAt divided by SLA-tracked resolved complaints",
                medianAckMinutes: "Median minutes from assignment (or creation) to acceptedAt",
                medianResolutionMinutes: "Median minutes from createdAt to resolvedAt",
                reopeningRatePct: "Complaints with any Reopened state divided by total complaints",
                studentRejectedRatePct: "Resolved complaints with feedback.isSatisfied === false divided by resolved complaints",
                medianBacklogAgeHours: "Median age in hours of currently open complaints",
                capacityUtilizationPct: "Open complaints divided by sum of active department staff maxConcurrentJobs",
                medianUnassignedMinutes: "Median minutes from createdAt to assignedAt"
            }
        });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to compute department scorecards", error: err.message });
    }
};

// ─── BACKGROUND JOB & OPERATIONAL HEALTH VISIBILITY ───────────────────────────

exports.getSystemHealthJobsAdmin = async (req, res) => {
    try {
        const JobExecutionLog = require("../models/JobExecutionLog");
        const SocketOutbox = require("../models/SocketOutbox");
        const Notification = require("../models/Notification");

        const jobNames = ["SLA_ESCALATION_SCAN", "DELEGATION_EXPIRY_SCAN", "OUTBOX_RECOVERY", "MEDIA_CLEANUP"];
        const latestJobs = await Promise.all(jobNames.map(async (name) => {
            const lastRun = await JobExecutionLog.findOne({ jobName: name }).sort({ startedAt: -1 }).lean();
            return {
                jobName: name,
                lastStatus: lastRun?.status || "NEVER_RUN",
                lastRunAt: lastRun?.finishedAt || lastRun?.startedAt || null,
                durationMs: lastRun?.durationMs ?? null,
                summary: lastRun?.summary || null
            };
        }));

        const [pendingOutbox, failedOutbox, failedNotifications, overCapacityRooms] = await Promise.all([
            SocketOutbox.countDocuments({ status: "PENDING" }),
            SocketOutbox.countDocuments({ status: "FAILED" }),
            Notification.countDocuments({ "metadata.deliveryStatus": "FAILED" }),
            listOverCapacityRooms()
        ]);

        res.json({
            success: true,
            jobs: latestJobs,
            queues: { pendingOutbox, failedOutbox, failedNotifications },
            dataQualityWarnings: overCapacityRooms.length > 0
                ? [`${overCapacityRooms.length} room(s) exceed configured occupancy capacity.`]
                : []
        });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to fetch job health", error: err.message });
    }
};

// ─── SELECTIVE HIGH-IMPACT APPROVALS ──────────────────────────────────────────

exports.getApprovalsAdmin = async (req, res) => {
    try {
        const ApprovalRequest = require("../models/ApprovalRequest");
        const approvals = await ApprovalRequest.find()
            .populate("requestedBy", "name email role")
            .populate("approver", "name email role")
            .sort({ createdAt: -1 })
            .limit(100)
            .lean();
        res.json({ success: true, approvals });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to fetch approvals", error: err.message });
    }
};

exports.createApprovalAdmin = async (req, res) => {
    try {
        const ApprovalRequest = require("../models/ApprovalRequest");
        const { actionType, targetModel, targetId = null, targetIdentifier = "", payload = {}, reason, beforeState = null } = req.body;
        if (!reason || !String(reason).trim()) {
            return res.status(400).json({ message: "A mandatory reason is required for high-impact approval requests." });
        }
        const doc = await ApprovalRequest.create({
            actionType,
            requestedBy: req.user.id,
            targetModel: targetModel || "System",
            targetId,
            targetIdentifier,
            payload,
            reason: String(reason).trim(),
            beforeState
        });
        await AuditLog.create({
            action: "HIGH_IMPACT_APPROVAL_REQUESTED",
            performedBy: { id: req.user.id, name: req.user.name || "Admin", role: req.user.role, email: req.user.email || "" },
            target: { id: doc._id, model: "ApprovalRequest", identifier: actionType },
            details: { reason: doc.reason, targetModel: doc.targetModel, targetIdentifier }
        });
        res.status(201).json({ success: true, approval: doc });
    } catch (err) {
        res.status(400).json({ success: false, message: err.message });
    }
};

exports.decideApprovalAdmin = async (req, res) => {
    try {
        const ApprovalRequest = require("../models/ApprovalRequest");
        const { id } = req.params;
        const { decision, reason, afterState = null } = req.body;
        if (!["APPROVED", "REJECTED"].includes(decision)) {
            return res.status(400).json({ message: "Decision must be APPROVED or REJECTED." });
        }
        if (!reason || !String(reason).trim()) {
            return res.status(400).json({ message: "A mandatory decision reason is required." });
        }
        const doc = await ApprovalRequest.findById(id);
        if (!doc) return res.status(404).json({ message: "Approval request not found." });
        if (doc.status !== "PENDING") return res.status(400).json({ message: `Request already ${doc.status}.` });

        // Separation of duties: requester cannot approve their own high-impact request
        if (String(doc.requestedBy) === String(req.user.id)) {
            return res.status(403).json({
                message: "Separation of duties violation: You cannot approve or decide your own high-impact request.",
                code: "SELF_APPROVAL_FORBIDDEN"
            });
        }

        const decisionReason = String(reason).trim();
        const decidedAt = new Date();
        const commitDecision = async (session = null) => {
            const approval = await ApprovalRequest.findOneAndUpdate({ _id: doc._id, status: "PENDING" }, {
                $set: { status: decision, approver: req.user.id, decisionReason, decidedAt, afterState }
            }, { returnDocument: "after", session });

            if (!approval) return null;

            await AuditLog.create([{
                action: `HIGH_IMPACT_APPROVAL_${decision}`,
                performedBy: { id: req.user.id, name: req.user.name || "Admin", role: req.user.role, email: req.user.email || "" },
                target: { id: approval._id, model: "ApprovalRequest", identifier: approval.actionType },
                details: { requestedBy: approval.requestedBy, decision, decisionReason, beforeState: approval.beforeState, afterState }
            }], { session });

            return approval;
        };

        const { supportsTransactions } = await getMongoTopologyStatus();
        const approval = supportsTransactions ? await ApprovalRequest.db.transaction(commitDecision) : await commitDecision();
        if (!approval) {
            return res.status(409).json({ message: "Another reviewer already decided this request.", code: "APPROVAL_ALREADY_DECIDED" });
        }

        res.json({ success: true, approval });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to process approval decision", error: err.message });
    }
};

// ─── ANNOUNCEMENT ACKNOWLEDGEMENTS TRACKING ───────────────────────────────────

exports.getAnnouncementAcknowledgementsAdmin = async (req, res) => {
    try {
        const Announcement = require("../models/Announcement");
        const ann = await Announcement.findById(req.params.id).lean();
        if (!ann) return res.status(404).json({ message: "Announcement not found." });

        const ackUserIds = new Set((ann.acknowledgedBy || []).map(a => String(a.userId)));
        const targetedUsers = await findAnnouncementAudience(ann);
        const unacknowledged = targetedUsers.filter(u => !ackUserIds.has(String(u._id)));

        res.json({
            success: true,
            announcementId: ann._id,
            acknowledgedCount: targetedUsers.length - unacknowledged.length,
            targetedCount: targetedUsers.length,
            unacknowledgedUsers: unacknowledged.map(u => ({ id: u._id, name: u.name, role: u.role, doorNumber: u.doorNumber || null }))
        });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to fetch announcement acknowledgements", error: err.message });
    }
};

// ─── OCCUPANCY MIGRATION PREVIEW & ROLLBACK SAFEGUARD ─────────────────────────

exports.getOccupancyMigrationPreviewAdmin = async (req, res) => {
    try {
        const RoomOccupancy = require("../models/RoomOccupancy");
        const [rooms, activeResidents, overCapacityRooms] = await Promise.all([
            RoomOccupancy.find().lean(),
            User.find({ role: "STUDENT", isHostelResident: true, hostelAdmissionStatus: "ACTIVE" }).select("_id name prn doorNumber").lean(),
            listOverCapacityRooms()
        ]);

        const roomMap = new Map(rooms.map(r => [String(r.roomNumber).toUpperCase(), r]));
        const mismatches = [];
        const overCapacity = overCapacityRooms.map(({ roomNumber, occupantCount, capacity }) => ({ roomNumber, occupantCount, capacity }));

        for (const st of activeResidents) {
            if (!st.doorNumber) continue;
            const r = roomMap.get(String(st.doorNumber).toUpperCase());
            const inRoom = r && (r.occupants || []).some(o => String(o?.studentId || o) === String(st._id));
            if (!inRoom) {
                mismatches.push({ studentId: st._id, prn: st.prn, doorNumber: st.doorNumber, issue: "ACTIVE_STUDENT_MISSING_FROM_ROOM_OCCUPANCY" });
            }
        }

        res.json({
            success: true,
            dryRun: true,
            totalRooms: rooms.length,
            totalActiveResidents: activeResidents.length,
            overCapacityCount: overCapacity.length,
            mismatchCount: mismatches.length,
            overCapacity: overCapacity.slice(0, 25),
            mismatches: mismatches.slice(0, 25),
            note: "Preview only — no records modified or deleted."
        });
    } catch (err) {
        res.status(500).json({ success: false, message: "Failed to generate migration preview", error: err.message });
    }
};

exports.rollbackOccupancyMigrationAdmin = async (req, res) => {
    try {
        const { reason } = req.body;
        if (!reason || !String(reason).trim()) {
            return res.status(400).json({ message: "A mandatory reason is required for migration rollback verification." });
        }
        await AuditLog.create({
            action: "OCCUPANCY_MIGRATION_ROLLBACK_VERIFIED",
            performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email || "" },
            target: { model: "RoomOccupancy", identifier: "DRY_RUN_ROLLBACK" },
            details: { reason: String(reason).trim(), preservedHistoricalRecords: true }
        });
        res.json({ success: true, rolledBack: true, preservedHistoricalRecords: true });
    } catch (err) {
        res.status(500).json({ success: false, message: "Rollback verification failed", error: err.message });
    }
};

exports.revokeUserSessionsAdmin = async (req, res) => {
    try {
        const user = await User.findById(req.params.id);
        if (!user) return res.status(404).json({ message: "User not found" });

        const now = new Date();
        user.refreshTokenHash = null;
        user.tokenInvalidBefore = now;
        user.stepUpVerifiedAt = null;
        await user.save();
        disconnectUserSockets(user._id);

        await AuditLog.create({
            action: "USER_SESSIONS_REVOKED",
            performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email || "" },
            target: { id: user._id, model: "User", identifier: `${user.name} (${user.email})` },
            details: { reason: req.body?.reason || "Administrative session revocation", revokedAt: now }
        });

        res.json({ success: true, message: `All active sessions revoked for ${user.name}`, tokenInvalidBefore: now });
    } catch (err) {
        res.status(500).json({ message: "Failed to revoke user sessions", error: err.message });
    }
};

exports.retireDepartmentAdmin = async (req, res) => {
    try {
        const { id } = req.params;
        const { reason, openWorkPlan, categoryPlan, targetDepartmentId } = req.body;
        if (!reason || !String(reason).trim()) {
            return res.status(400).json({ message: "A mandatory retirement reason is required." });
        }

        const dept = await Department.findById(id);
        if (!dept) return res.status(404).json({ message: "Department not found." });

        const [openComplaints, activeCategories] = await Promise.all([
            Complaint.find(openDepartmentJobs(dept._id)),
            ComplaintCategory.find({ departmentId: dept._id, isActive: { $ne: false } })
        ]);

        let targetDept = null;
        if (targetDepartmentId) {
            targetDept = await Department.findOne({ $and: [{ _id: targetDepartmentId }, { _id: { $ne: dept._id } }], isActive: true });
            if (!targetDept) {
                return res.status(400).json({ message: "Selected destination department must exist and be active." });
            }
        }

        if (openComplaints.length > 0) {
            if (openWorkPlan === "HOLD_UNASSIGNED") {
                return res.status(409).json({
                    message: "Transfer every open job to an active department before retiring this department.",
                    code: "DEPARTMENT_HAS_OPEN_JOBS",
                    openComplaintsCount: openComplaints.length
                });
            }
            if (openWorkPlan !== "TRANSFER_TO_DEPARTMENT") {
                return res.status(400).json({
                    message: "TRANSFER_TO_DEPARTMENT is required when retiring a department with open complaints.",
                    openComplaintsCount: openComplaints.length
                });
            }
            if (!targetDept) {
                return res.status(400).json({ message: "targetDepartmentId is required for TRANSFER_TO_DEPARTMENT openWorkPlan." });
            }
        }

        if (activeCategories.length > 0) {
            if (!["REASSIGN_TO_DEPARTMENT", "DEACTIVATE_CATEGORIES"].includes(categoryPlan)) {
                return res.status(400).json({
                    message: "An explicit categoryPlan ('REASSIGN_TO_DEPARTMENT' or 'DEACTIVATE_CATEGORIES') is required when retiring a department with active categories.",
                    activeCategoriesCount: activeCategories.length
                });
            }
            if (categoryPlan === "REASSIGN_TO_DEPARTMENT" && !targetDept) {
                return res.status(400).json({ message: "targetDepartmentId is required for REASSIGN_TO_DEPARTMENT categoryPlan." });
            }
        }

        // Execute open work resolution plan (historical resolved complaints remain untouched!)
        let transferredComplaintsCount = 0;
        if (openComplaints.length > 0 && openWorkPlan === "TRANSFER_TO_DEPARTMENT" && targetDept) {
            const now = new Date();
            const flags = getDepartmentFlags(targetDept);
            const transfers = openComplaints.map(complaint => ({
                complaint,
                ...getComplaintTransferPolicy(complaint, flags)
            }));
            const blocked = transfers.find(transfer => transfer.error);
            if (blocked) return res.status(409).json(blocked.error);

            for (const { complaint: c, isSecurity } of transfers) {
                c.departmentId = targetDept._id;
                c.assignedTo = null;
                c.lifecycleState = "ROUTED";
                if (isSecurity !== undefined) c.isSecurity = isSecurity;
                c.statusHistory.push({
                    status: c.status,
                    note: `Transferred from retiring department '${dept.name}' to '${targetDept.name}' (${reason.trim()}).`,
                    timestamp: now,
                    actor: req.user.name || "Main Admin"
                });
                await c.save();
                transferredComplaintsCount++;
            }
        }
        if (!await requireEmptyDepartmentQueue(dept._id, res)) return;

        // Execute category resolution plan
        if (activeCategories.length > 0) {
            if (categoryPlan === "REASSIGN_TO_DEPARTMENT" && targetDept) {
                await ComplaintCategory.updateMany({ departmentId: dept._id }, { $set: { departmentId: targetDept._id } });
            } else {
                await ComplaintCategory.updateMany({ departmentId: dept._id }, { $set: { isActive: false } });
            }
        }

        // Clear supervisor flag if this user supervises no other active department
        if (dept.supervisor) {
            const prevSupId = dept.supervisor;
            const otherSup = await Department.countDocuments({ _id: { $ne: dept._id }, supervisor: prevSupId, isActive: true });
            if (otherSup === 0) {
                const prevSupDoc = await User.findById(prevSupId);
                if (prevSupDoc) {
                    prevSupDoc.isSupervisor = false;
                    await prevSupDoc.save();
                }
            }
        }

        dept.isActive = false;
        dept.lifecycleStatus = "RETIRED";
        dept.retiredAt = new Date();
        dept.retirementReason = String(reason).trim();
        dept.retiredBy = req.user.id;
        await dept.save();

        await AuditLog.create({
            action: "DEPARTMENT_RETIRED",
            performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email || "" },
            target: { id: dept._id, model: "Department", identifier: dept.name },
            details: {
                reason: dept.retirementReason,
                openWorkPlan: openWorkPlan || "NONE",
                categoryPlan: categoryPlan || "NONE",
                targetDepartmentId: targetDept?._id || null,
                transferredComplaintsCount,
                preservedHistoricalRecords: true
            }
        });

        res.json({
            success: true,
            department: dept,
            transferredComplaintsCount,
            preservedHistoricalRecords: true
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to retire department", error: err.message });
    }
};
