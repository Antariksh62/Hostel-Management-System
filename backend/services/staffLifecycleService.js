const bcrypt = require("bcryptjs");
const { User, Staff, WifiIncharge } = require("../models/User");
const Department = require("../models/Department");
const { DashboardInstance } = require("../models/DashboardInstance");
const Complaint = require("../models/Complaint");
const ComplaintEvent = require("../models/ComplaintEvent");
const AuditLog = require("../models/AuditLog");
const { broadcastNotification, notifyDepartmentStakeholders } = require("./notificationService");
const { getDepartmentFlags } = require("../utils/departmentPolicy");

function statusError(message, statusCode, code) {
    const err = new Error(message);
    err.statusCode = statusCode;
    if (code) err.code = code;
    return err;
}

/** INCHARGE manages operational STAFF accounts only and can never place anyone into a confidential department. */
async function assertInchargeScope(actor, staff, departmentIds = []) {
    if (actor?.role !== "INCHARGE") return;
    if (staff && staff.role !== "STAFF") {
        throw statusError("Hostel In-Charge is only authorized to manage operational staff accounts.", 403, "INCHARGE_SCOPE_RESTRICTED");
    }
    const ids = departmentIds.filter(Boolean);
    if (ids.length && await Department.exists({ _id: { $in: ids }, $or: [{ code: "ANTI_RAGGING" }, { "flags.confidential": true }] })) {
        throw statusError("Hostel In-Charge cannot assign staff to a confidential (Anti-Ragging) department.", 403, "INCHARGE_SCOPE_RESTRICTED");
    }
}

/**
 * Creates a new staff/employee account.
 * MAIN_ADMIN can create any account.
 * INCHARGE can only create operational staff accounts (PLUMBING, ELECTRICAL, WORKSHOP, CLEANING, WIFI).
 */
async function createStaffAccount({
    name,
    email,
    password,
    role = "STAFF",
    staffRole,
    designation,
    employeeId = "",
    phoneNumber = "",
    departmentId,
    authorizedDepartments = [],
    isSupervisor = false,
    isActive = true,
    shift = "GENERAL",
    dashboardPermissions = [],
    actor
}) {
    if (!name || !email || !password) {
        throw new Error("Name, email and password are required.");
    }

    if (password.length < 6) {
        throw new Error("Password must be at least 6 characters long.");
    }

    const cleanEmail = email.trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
        throw new Error("Please provide a valid email address.");
    }

    if (phoneNumber && phoneNumber.trim()) {
        const cleanPhone = phoneNumber.trim().replace(/\D/g, "");
        if (cleanPhone.length < 10 || cleanPhone.length > 15) {
            throw new Error("Phone number must contain between 10 and 15 digits.");
        }
    }

    const validShifts = ["MORNING", "EVENING", "NIGHT", "GENERAL", "ON_CALL"];
    const cleanShift = String(shift || "GENERAL").toUpperCase().trim();
    if (!validShifts.includes(cleanShift)) {
        throw new Error(`Invalid shift '${shift}'. Allowed: ${validShifts.join(", ")}.`);
    }

    if (employeeId && employeeId.trim()) {
        const existingEmp = await User.findOne({ employeeId: employeeId.trim() });
        if (existingEmp) {
            throw new Error(`Staff member with Employee ID '${employeeId.trim()}' already exists.`);
        }
    }

    let deptDoc = null;
    if (departmentId) {
        deptDoc = await Department.findById(departmentId);
        if (!deptDoc) {
            throw new Error("Selected department does not exist.");
        }
    }

    // Role boundaries: INCHARGE can only create operational STAFF
    if (actor.role === "INCHARGE") {
        if (role !== "STAFF") {
            throw new Error("Hostel In-Charge is only authorized to manage operational staff accounts.");
        }
        // Ensure INCHARGE is not assigning MAIN_ADMIN or ANTI_RAGGING permissions
        if (
            dashboardPermissions.includes("MAIN_ADMIN") ||
            dashboardPermissions.includes("ANTI_RAGGING") ||
            (deptDoc && getDepartmentFlags(deptDoc).confidential)
        ) {
            throw new Error("Hostel In-Charge cannot assign administrative or Anti-Ragging privileges.");
        }
    }

    const existing = await User.findOne({ email: cleanEmail });
    if (existing) {
        throw new Error(`An account with email '${cleanEmail}' already exists.`);
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const finalDesignation = designation || staffRole || "Technician";
    const finalAuthDepts = Array.isArray(authorizedDepartments) ? [...authorizedDepartments] : [];
    if (deptDoc && !finalAuthDepts.some(d => String(d) === String(deptDoc._id))) {
        finalAuthDepts.push(deptDoc._id);
    }

    const finalPerms = Array.isArray(dashboardPermissions) ? [...dashboardPermissions] : [];
    if (deptDoc?.code && !finalPerms.includes(deptDoc.code)) {
        finalPerms.push(deptDoc.code);
    }

    const Account = role === "WIFI_INCHARGE" ? WifiIncharge : Staff;
    const newStaff = await Account.create({
        name: name.trim(),
        email: cleanEmail,
        password: hashedPassword,
        staffRole: finalDesignation,
        designation: finalDesignation,
        employeeId: employeeId ? employeeId.trim() : "",
        phoneNumber: phoneNumber ? phoneNumber.trim() : "",
        departmentId: departmentId || null,
        authorizedDepartments: finalAuthDepts,
        isSupervisor: Boolean(isSupervisor),
        dashboardPermissions: finalPerms,
        shift: cleanShift,
        isActive: isActive !== false,
        isAvailable: isActive !== false
    });

    // If marked as supervisor for department, update Department record
    if (isSupervisor && departmentId) {
        await Department.findByIdAndUpdate(departmentId, { supervisor: newStaff._id });
    }

    // Record Audit Log
    await AuditLog.create({
        action: "STAFF_CREATED",
        performedBy: { id: actor.id, name: actor.name, role: actor.role, email: actor.email },
        target: { id: newStaff._id, model: "User", identifier: newStaff.email },
        details: {
            role: newStaff.role,
            staffRole: newStaff.staffRole,
            designation: newStaff.designation,
            employeeId: newStaff.employeeId,
            departmentId: newStaff.departmentId,
            shift: newStaff.shift,
            isActive: newStaff.isActive,
            isSupervisor: newStaff.isSupervisor,
            permissions: finalPerms
        }
    });

    return {
        id: newStaff._id,
        name: newStaff.name,
        email: newStaff.email,
        role: newStaff.role,
        staffRole: newStaff.staffRole,
        designation: newStaff.designation,
        employeeId: newStaff.employeeId,
        phoneNumber: newStaff.phoneNumber,
        departmentId: newStaff.departmentId,
        authorizedDepartments: newStaff.authorizedDepartments,
        isSupervisor: newStaff.isSupervisor,
        shift: newStaff.shift,
        isActive: newStaff.isActive,
        dashboardPermissions: newStaff.dashboardPermissions
    };
}

/**
 * Updates staff account profile and operational assignment details.
 */
async function updateStaffAccount({
    staffId,
    name,
    email,
    employeeId,
    phoneNumber,
    designation,
    staffRole,
    departmentId,
    authorizedDepartments,
    isSupervisor,
    actor
}) {
    const staff = await User.findById(staffId);
    if (!staff) throw new Error("Staff member not found");

    if (actor.role === "INCHARGE" && (staff.role === "HEADWARDEN" || staff.role === "MAIN_ADMIN")) {
        throw statusError("Unauthorized to modify elevated administrative accounts.", 403, "INCHARGE_SCOPE_RESTRICTED");
    }
    await assertInchargeScope(actor, staff, [
        ...(departmentId ? [departmentId] : []),
        ...(Array.isArray(authorizedDepartments) ? authorizedDepartments : [])
    ]);

    if (name) staff.name = name.trim();
    if (email) {
        const cleanEmail = email.trim().toLowerCase();
        if (cleanEmail !== staff.email) {
            const exists = await User.findOne({ email: cleanEmail, _id: { $ne: staff._id } });
            if (exists) throw new Error(`An account with email '${cleanEmail}' already exists.`);
            staff.email = cleanEmail;
        }
    }

    if (employeeId !== undefined) staff.employeeId = employeeId.trim();
    if (phoneNumber !== undefined) staff.phoneNumber = phoneNumber.trim();

    const newDesignation = designation || staffRole;
    if (newDesignation) {
        staff.designation = newDesignation.trim();
        staff.staffRole = newDesignation.trim();
    }

    if (departmentId !== undefined) staff.departmentId = departmentId || null;
    if (authorizedDepartments !== undefined) {
        staff.authorizedDepartments = Array.isArray(authorizedDepartments) ? authorizedDepartments : [];
    }

    if (isSupervisor !== undefined) {
        staff.isSupervisor = Boolean(isSupervisor);
        if (staff.isSupervisor && staff.departmentId) {
            await Department.findByIdAndUpdate(staff.departmentId, { supervisor: staff._id });
        }
    }

    await staff.save();

    await AuditLog.create({
        action: "STAFF_UPDATED",
        performedBy: { id: actor.id, name: actor.name, role: actor.role, email: actor.email },
        target: { id: staff._id, model: "User", identifier: staff.email },
        details: {
            name: staff.name,
            designation: staff.designation,
            departmentId: staff.departmentId,
            isSupervisor: staff.isSupervisor
        }
    });

    return {
        id: staff._id,
        name: staff.name,
        email: staff.email,
        role: staff.role,
        designation: staff.designation,
        employeeId: staff.employeeId,
        phoneNumber: staff.phoneNumber,
        departmentId: staff.departmentId,
        authorizedDepartments: staff.authorizedDepartments,
        isSupervisor: staff.isSupervisor,
        dashboardPermissions: staff.dashboardPermissions,
        isActive: staff.isActive
    };
}

/**
 * Resets a staff member's password securely with bcrypt.
 */
async function resetStaffPassword({ staffId, newPassword, actor }) {
    if (!newPassword || newPassword.length < 6) {
        throw new Error("New password must be at least 6 characters long.");
    }

    const staff = await User.findById(staffId);
    if (!staff) throw new Error("Staff member not found");

    // Administrators must not directly set another Main Admin's password on any route
    if (staff.role === "MAIN_ADMIN" && String(staff._id) !== String(actor.id || actor._id)) {
        throw statusError(
            "Security Protection: You cannot directly set another Main Administrator's password. They must use the secure OTP/self-service reset flow.",
            403,
            "MAIN_ADMIN_PASSWORD_RESET_RESTRICTED"
        );
    }
    if (actor.role === "INCHARGE" && (staff.role === "HEADWARDEN" || staff.role === "MAIN_ADMIN")) {
        throw statusError("Unauthorized to reset elevated administrator passwords.", 403, "INCHARGE_SCOPE_RESTRICTED");
    }
    await assertInchargeScope(actor, staff);

    const salt = await bcrypt.genSalt(10);
    staff.password = await bcrypt.hash(newPassword, salt);
    staff.refreshTokenHash = null; // Revoke active refresh sessions on password reset
    staff.tokenInvalidBefore = new Date(); // Revoke already-issued access JWTs immediately
    await staff.save();

    try {
        const { disconnectUserSockets } = require("../socket");
        disconnectUserSockets(staff._id);
    } catch (_) {}

    await AuditLog.create({
        action: "STAFF_PASSWORD_RESET",
        performedBy: { id: actor.id, name: actor.name, role: actor.role, email: actor.email },
        target: { id: staff._id, model: "User", identifier: staff.email },
        details: { note: "Password reset by administrator" }
    });

    return { success: true, message: `Password reset successfully for ${staff.name}` };
}

/**
 * Deactivates a staff account, invalidating future logins and tracking open jobs.
 * Safe complaint reallocation ensures open jobs are never stranded.
 */
async function getStaffDependenciesPreview(staffId) {
    const staff = await User.findById(staffId).populate("departmentId", "name code").lean();
    if (!staff) {
        const err = new Error("Staff member not found");
        err.statusCode = 404;
        throw err;
    }

    const openComplaints = await Complaint.find({
        assignedTo: staff._id,
        status: { $in: ["Pending", "In Progress", "Reopened"] },
        lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED", "ADMINISTRATIVELY_CLOSED"] }
    }).select("_id title status lifecycleState acceptedAt departmentId doorNumber").lean();

    const awaitingAckCount = openComplaints.filter(c => !c.acceptedAt).length;
    const inProgressCount = openComplaints.filter(c => c.status === "In Progress" || c.lifecycleState === "IN_PROGRESS").length;

    const supervisedDepartments = await Department.find({ supervisor: staff._id }).select("_id name code").lean();
    const notificationDepartments = await Department.find({ notificationRecipients: staff._id }).select("_id name code").lean();

    let activeDelegationsCount = 0;
    try {
        const ActingDelegation = require("../models/ActingDelegation");
        activeDelegationsCount = await ActingDelegation.countDocuments({
            delegatee: staff._id,
            status: "ACTIVE",
            endsAt: { $gt: new Date() }
        });
    } catch (_) {}

    const eligibleReplacements = staff.departmentId ? await User.find({
        _id: { $ne: staff._id },
        isActive: true,
        isAvailable: { $ne: false },
        role: { $in: ["STAFF", "WIFI_INCHARGE"] },
        $or: [
            { departmentId: staff.departmentId._id || staff.departmentId },
            { authorizedDepartments: staff.departmentId._id || staff.departmentId }
        ]
    }).select("_id name email designation availabilityStatus maxConcurrentJobs").lean() : [];

    return {
        staff: {
            id: staff._id,
            name: staff.name,
            email: staff.email,
            role: staff.role,
            department: staff.departmentId || null,
            isSupervisor: Boolean(staff.isSupervisor),
            hasActiveRefreshSession: Boolean(staff.refreshTokenHash)
        },
        openComplaintsCount: openComplaints.length,
        awaitingAckCount,
        inProgressCount,
        openComplaints: openComplaints.slice(0, 25),
        supervisedDepartments,
        notificationDepartments,
        activeDelegationsCount,
        eligibleReplacements
    };
}

async function deactivateStaffAccount({
    staffId,
    reason = "",
    reallocateWork = false,
    handoverMode = null,
    reassignToStaffId = null,
    actor
}) {
    if (!reason || !String(reason).trim()) {
        const err = new Error("A deactivation reason is required.");
        err.statusCode = 400;
        throw err;
    }
    const cleanReason = String(reason).trim();

    const staff = await User.findById(staffId);
    if (!staff) throw new Error("Staff member not found");

    if (staff.role === "MAIN_ADMIN") {
        throw new Error("Main System Administrator account cannot be deactivated.");
    }

    if (actor.role === "INCHARGE" && (staff.role === "HEADWARDEN" || staff.role === "WARDEN" || staff.role === "MAIN_ADMIN")) {
        throw new Error("Hostel In-Charge can only manage operational staff.");
    }

    const openComplaints = await Complaint.find({
        assignedTo: staff._id,
        status: { $in: ["Pending", "In Progress", "Reopened"] },
        lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED", "ADMINISTRATIVELY_CLOSED"] }
    });

    const effectiveMode = handoverMode || (reassignToStaffId ? "REASSIGN" : (reallocateWork ? "QUEUE" : (openComplaints.length > 0 ? "QUEUE" : "NONE")));

    let replacement = null;
    if (openComplaints.length > 0 && effectiveMode === "REASSIGN") {
        if (!reassignToStaffId) {
            throw new Error("Replacement employee ID is required for REASSIGN handover mode.");
        }
        replacement = await User.findOne({ _id: reassignToStaffId, isActive: true });
        if (!replacement || String(replacement._id) === String(staff._id)) {
            throw new Error("Selected replacement employee is not active or eligible.");
        }
        if (staff.departmentId) {
            const deptStr = String(staff.departmentId);
            const repDeptStr = String(replacement.departmentId || "");
            const repAuthDepts = (replacement.authorizedDepartments || []).map(String);
            if (repDeptStr !== deptStr && !repAuthDepts.includes(deptStr)) {
                throw new Error("Replacement employee does not belong to the departing staff member's department.");
            }
        }
        const deptDoc = staff.departmentId ? await Department.findById(staff.departmentId).lean() : null;
        const limit = replacement.maxConcurrentJobs || deptDoc?.workloadPolicy?.maxActiveJobsPerEmployee || 10;
        const repOpenCount = await Complaint.countDocuments({
            assignedTo: replacement._id,
            status: { $in: ["Pending", "In Progress", "Reopened"] },
            lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED", "ADMINISTRATIVELY_CLOSED"] }
        });
        if (repOpenCount + openComplaints.length > limit) {
            throw new Error(`Replacement employee ${replacement.name} would exceed capacity limit (${repOpenCount} + ${openComplaints.length} > ${limit}).`);
        }
    }

    let reallocatedCount = 0;
    if (openComplaints.length > 0) {
        if (effectiveMode === "REASSIGN" && replacement) {
            const transferRes = await transferUnfinishedWork({
                fromStaffId: staff._id,
                toStaffId: replacement._id,
                reason: `Handover on deactivation: ${cleanReason}`,
                actor
            });
            reallocatedCount = transferRes.transferredCount || 0;
        } else if (effectiveMode === "QUEUE") {
            const now = new Date();
            for (const comp of openComplaints) {
                comp.assignedTo = null;
                comp.lifecycleState = "ROUTED";
                comp.status = "Pending";
                if (!Array.isArray(comp.statusHistory)) comp.statusHistory = [];
                comp.statusHistory.push({
                    status: "Pending",
                    note: `Assigned employee ${staff.name} was deactivated (${cleanReason}). Returned to department queue.`,
                    timestamp: now,
                    actor: actor.name
                });
                await comp.save();

                await ComplaintEvent.create({
                    complaintId: comp._id,
                    eventType: "REASSIGNED",
                    actor: { id: actor.id, name: actor.name, role: actor.role },
                    previousState: { assignedTo: staff._id, staffName: staff.name },
                    newState: { assignedTo: null, staffName: "Unassigned Queue" },
                    note: `Reallocated to department queue due to employee deactivation: ${cleanReason}`
                });

                notifyDepartmentStakeholders({
                    departmentId: comp.departmentId,
                    eventType: "onReassignment",
                    complaint: comp,
                    title: "Complaint Reallocated to Queue",
                    message: `Complaint "${comp.title}" returned to queue: assigned employee ${staff.name} was deactivated (${cleanReason}).`,
                    priority: "MEDIUM"
                }).catch(() => {});

                reallocatedCount++;
            }
        } else if (effectiveMode === "HOLD_SUPERVISOR") {
            const now = new Date();
            for (const comp of openComplaints) {
                if (!Array.isArray(comp.statusHistory)) comp.statusHistory = [];
                comp.statusHistory.push({
                    status: comp.status,
                    note: `Employee ${staff.name} deactivated (${cleanReason}); held for department supervisor review.`,
                    timestamp: now,
                    actor: actor.name
                });
                await comp.save();
            }
        }
    }

    await Department.updateMany({ supervisor: staff._id }, { $set: { supervisor: null } });
    await Department.updateMany({}, { $pull: { notificationRecipients: staff._id } });

    staff.isActive = false;
    staff.isAvailable = false;
    staff.availabilityStatus = "INACTIVE";
    staff.isSupervisor = false;
    staff.availabilityReason = `Deactivated: ${cleanReason}`;
    staff.refreshTokenHash = null;
    staff.tokenInvalidBefore = new Date();
    await staff.save();

    try {
        const { disconnectUserSockets } = require("../socket");
        disconnectUserSockets(staff._id);
    } catch (_) {}

    await AuditLog.create({
        action: "STAFF_DEACTIVATED",
        performedBy: { id: actor.id, name: actor.name, role: actor.role, email: actor.email },
        target: { id: staff._id, model: "User", identifier: staff.email },
        details: {
            reason: cleanReason,
            handoverMode: effectiveMode,
            replacementStaffId: replacement?._id || null,
            openJobsCount: openComplaints.length,
            reallocatedCount
        }
    });

    return {
        success: true,
        staffId: staff._id,
        name: staff.name,
        handoverMode: effectiveMode,
        openJobsCount: openComplaints.length,
        reallocatedCount,
        openComplaints
    };
}

/**
 * Transfers an employee between departments with safe complaint reassignment.
 */
async function transferStaffDepartment({
    staffId,
    targetDepartmentId,
    reassignOutstandingWork = true,
    reassignToStaffId = null,
    newDesignation = null,
    reason = "Departmental Reorganization",
    actor
}) {
    if (!targetDepartmentId) {
        throw new Error("Target department ID is required.");
    }

    const staff = await User.findById(staffId);
    if (!staff) throw new Error("Staff member not found.");

    if (actor.role === "INCHARGE" && (staff.role === "HEADWARDEN" || staff.role === "MAIN_ADMIN")) {
        throw statusError("Unauthorized to modify elevated administrative accounts.", 403, "INCHARGE_SCOPE_RESTRICTED");
    }
    await assertInchargeScope(actor, staff, [targetDepartmentId]);

    const targetDept = await Department.findById(targetDepartmentId);
    if (!targetDept) throw new Error("Target department not found.");
    if (!targetDept.isActive) throw new Error(`Target department '${targetDept.name}' is inactive.`);

    const previousDeptId = staff.departmentId;
    let prevDoc = null;
    let previousDeptName = "Unassigned";
    if (previousDeptId) {
        prevDoc = await Department.findById(previousDeptId);
        if (prevDoc) previousDeptName = prevDoc.name;
    }

    if (previousDeptId && String(previousDeptId) === String(targetDept._id)) {
        throw new Error(`Staff member is already assigned to '${targetDept.name}'.`);
    }

    // 1. Update staff department membership & clear old supervisor pointer BEFORE touching complaints
    //    so a failure never leaves complaints reassigned while staff stays in the old department.
    const prevStaffSnapshot = {
        departmentId: staff.departmentId,
        authorizedDepartments: [...(staff.authorizedDepartments || [])],
        dashboardPermissions: [...(staff.dashboardPermissions || [])],
        designation: staff.designation,
        staffRole: staff.staffRole,
        isSupervisor: staff.isSupervisor
    };
    const wasOldSupervisor = Boolean(prevDoc && prevDoc.supervisor && String(prevDoc.supervisor) === String(staff._id));

    if (previousDeptId) {
        await Department.updateOne(
            { _id: previousDeptId, supervisor: staff._id },
            { $set: { supervisor: null } }
        );
    }

    staff.departmentId = targetDept._id;
    if (wasOldSupervisor) {
        const otherSup = await Department.countDocuments({ _id: { $ne: previousDeptId }, supervisor: staff._id });
        if (otherSup === 0) staff.isSupervisor = false;
    }
    if (previousDeptId) {
        staff.authorizedDepartments = (staff.authorizedDepartments || []).filter(
            dId => String(dId) !== String(previousDeptId)
        );
    }
    if (!staff.authorizedDepartments?.some(dId => String(dId) === String(targetDept._id))) {
        staff.authorizedDepartments = [...(staff.authorizedDepartments || []), targetDept._id];
    }
    if (prevDoc && prevDoc.code && Array.isArray(staff.dashboardPermissions)) {
        staff.dashboardPermissions = staff.dashboardPermissions.filter(c => c !== prevDoc.code);
    }
    if (!Array.isArray(staff.dashboardPermissions)) {
        staff.dashboardPermissions = [];
    }
    if (targetDept.code && !staff.dashboardPermissions.includes(targetDept.code)) {
        staff.dashboardPermissions.push(targetDept.code);
    }
    if (newDesignation && newDesignation.trim()) {
        staff.designation = newDesignation.trim();
        staff.staffRole = newDesignation.trim();
    }
    staff.refreshTokenHash = null; // Force clean re-auth so stale dept rooms/permissions are cleared
    await staff.save();

    try {
        const { disconnectUserSockets } = require("../socket");
        disconnectUserSockets(staff._id);
    } catch (_) {}

    // 2. Safe complaint reassignment for outstanding complaints in old department
    const openComplaints = await Complaint.find({
        assignedTo: staff._id,
        status: { $in: ["Pending", "In Progress", "Reopened"] },
        lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED"] }
    });

    let reassignedCount = 0;
    try {
        if (reassignOutstandingWork && openComplaints.length > 0) {
            let colleague = null;
            if (reassignToStaffId) {
                colleague = await User.findOne({ _id: reassignToStaffId, isActive: true });
            }
            if (!colleague && previousDeptId) {
                const potentialColleagues = await User.find({
                    _id: { $ne: staff._id },
                    departmentId: previousDeptId,
                    role: staff.role,
                    isActive: true,
                    isAvailable: true
                });
                if (potentialColleagues.length > 0) {
                    colleague = potentialColleagues[0];
                }
            }

            const now = new Date();
            for (const comp of openComplaints) {
                const oldStaffId = staff._id;
                const oldStaffName = staff.name;

                if (colleague) {
                    comp.assignedTo = colleague._id;
                    comp.assignedAt = now;
                    comp.reassignmentHistory.push({
                        previousStaff: oldStaffId,
                        newStaff: colleague._id,
                        reason: `Transferred due to employee department change (${staff.name} -> ${targetDept.name}): ${reason}`,
                        reassignedBy: actor.id,
                        reassignedByRole: actor.role,
                        timestamp: now
                    });
                    comp.statusHistory.push({
                        status: comp.status,
                        note: `Reassigned from ${oldStaffName} to ${colleague.name} due to department transfer to ${targetDept.name}.`,
                        timestamp: now,
                        actor: actor.name
                    });
                    await comp.save();

                    await ComplaintEvent.create({
                        complaintId: comp._id,
                        eventType: "REASSIGNED",
                        actor: { id: actor.id, name: actor.name, role: actor.role },
                        previousState: { assignedTo: oldStaffId, staffName: oldStaffName },
                        newState: { assignedTo: colleague._id, staffName: colleague.name },
                        note: `Department transfer reassignment: ${reason}`
                    });

                    notifyDepartmentStakeholders({
                        departmentId: comp.departmentId,
                        eventType: "onReassignment",
                        complaint: comp,
                        title: "Complaint Reassigned (Employee Transfer)",
                        message: `Complaint "${comp.title}" reassigned to ${colleague.name} due to ${oldStaffName} transferring to ${targetDept.name}.`,
                        priority: "MEDIUM",
                        extraUserIds: [colleague._id]
                    }).catch(() => {});
                } else {
                    comp.assignedTo = null;
                    comp.lifecycleState = "SUBMITTED";
                    comp.statusHistory.push({
                        status: comp.status,
                        note: `Assigned employee ${oldStaffName} transferred to ${targetDept.name}. Job returned to ${previousDeptName} queue.`,
                        timestamp: now,
                        actor: actor.name
                    });
                    await comp.save();

                    await ComplaintEvent.create({
                        complaintId: comp._id,
                        eventType: "REASSIGNED",
                        actor: { id: actor.id, name: actor.name, role: actor.role },
                        previousState: { assignedTo: oldStaffId, staffName: oldStaffName },
                        newState: { assignedTo: null, staffName: `${previousDeptName} Queue` },
                        note: `Returned to ${previousDeptName} queue due to employee transfer: ${reason}`
                    });
                }
                reassignedCount++;
            }
        }
    } catch (reassignmentErr) {
        // Compensating rollback if complaint reassignment fails
        try {
            if (wasOldSupervisor && previousDeptId) {
                await Department.updateOne({ _id: previousDeptId }, { $set: { supervisor: staff._id } });
            }
            await User.updateOne({ _id: staff._id }, { $set: prevStaffSnapshot });
        } catch (_) {}
        throw reassignmentErr;
    }

    // 4. Log Audit Trail
    await AuditLog.create({
        action: "STAFF_DEPARTMENT_TRANSFERRED",
        performedBy: { id: actor.id, name: actor.name, role: actor.role, email: actor.email },
        target: { id: staff._id, model: "User", identifier: staff.email },
        details: {
            fromDepartment: previousDeptName,
            fromDepartmentId: previousDeptId,
            toDepartment: targetDept.name,
            toDepartmentId: targetDept._id,
            reassignedJobsCount: reassignedCount,
            reason
        }
    });

    return {
        success: true,
        message: `Successfully transferred ${staff.name} from ${previousDeptName} to ${targetDept.name}`,
        staffId: staff._id,
        staffName: staff.name,
        fromDepartment: previousDeptName,
        toDepartment: targetDept.name,
        reassignedJobsCount: reassignedCount
    };
}

/**
 * Restores a deactivated staff account.
 */
async function restoreStaffAccount({ staffId, actor }) {
    const staff = await User.findById(staffId);
    if (!staff) throw new Error("Staff member not found");

    staff.isActive = true;
    staff.isAvailable = true;
    staff.availabilityReason = "";
    await staff.save();

    await AuditLog.create({
        action: "STAFF_RESTORED",
        performedBy: { id: actor.id, name: actor.name, role: actor.role, email: actor.email },
        target: { id: staff._id, model: "User", identifier: staff.email }
    });

    return {
        success: true,
        staffId: staff._id,
        name: staff.name,
        email: staff.email,
        isActive: true
    };
}

/**
 * Transfers all open work from one employee to another employee.
 */
async function transferUnfinishedWork({ fromStaffId, toStaffId, reason, actor }) {
    if (!reason || !reason.trim()) {
        throw new Error("A transfer reason must be provided.");
    }

    const fromStaff = await User.findById(fromStaffId);
    const toStaff = await User.findById(toStaffId);

    if (!fromStaff || !toStaff) {
        throw new Error("Source or destination staff member not found.");
    }

    if (!toStaff.isActive) {
        throw new Error("Target staff member is deactivated.");
    }

    const openComplaints = await Complaint.find({
        assignedTo: fromStaff._id,
        status: { $in: ["Pending", "In Progress", "Reopened"] },
        lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED"] }
    });

    const now = new Date();
    const transferred = [];

    for (const comp of openComplaints) {
        comp.assignedTo = toStaff._id;
        comp.assignedAt = now;
        comp.reassignmentHistory.push({
            previousStaff: fromStaff._id,
            newStaff: toStaff._id,
            reason: `Batch transfer from ${fromStaff.name} to ${toStaff.name}: ${reason}`,
            reassignedBy: actor.id,
            reassignedByRole: actor.role,
            timestamp: now
        });
        comp.statusHistory.push({
            status: comp.status,
            note: `Work transferred from ${fromStaff.name} to ${toStaff.name}. Reason: ${reason}`,
            timestamp: now,
            actor: actor.name,
            actorId: actor.id,
            staffId: toStaff._id
        });
        await comp.save();

        await ComplaintEvent.create({
            complaintId: comp._id,
            eventType: "REASSIGNED",
            actor: { id: actor.id, name: actor.name, role: actor.role },
            previousState: { assignedTo: fromStaff._id, staffName: fromStaff.name },
            newState: { assignedTo: toStaff._id, staffName: toStaff.name },
            note: `Batch transfer: ${reason}`
        });

        // Notify department stakeholders and new assignee
        notifyDepartmentStakeholders({
            departmentId: comp.departmentId,
            eventType: "onReassignment",
            complaint: comp,
            title: "Work Reassigned to You",
            message: `Complaint "${comp.title}" in Room ${comp.doorNumber || "General"} reassigned to ${toStaff.name} from ${fromStaff.name} (${reason}).`,
            priority: "MEDIUM",
            extraUserIds: [toStaff._id]
        }).catch(() => { });

        transferred.push(comp._id);
    }

    await AuditLog.create({
        action: "WORK_TRANSFERRED",
        performedBy: { id: actor.id, name: actor.name, role: actor.role, email: actor.email },
        target: { id: toStaff._id, model: "User", identifier: toStaff.email },
        details: {
            fromStaff: fromStaff.name,
            toStaff: toStaff.name,
            count: transferred.length,
            reason
        }
    });

    return {
        success: true,
        transferredCount: transferred.length,
        fromStaff: fromStaff.name,
        toStaff: toStaff.name
    };
}

/**
 * Updates an employee's availability and operational capacity.
 * Management-controlled only!
 */
async function updateEmployeeAvailability({
    staffId,
    isAvailable,
    availabilityStatus,
    status,
    shift,
    maxConcurrentJobs,
    scheduledLeave,
    availabilityReason = "",
    reason,
    actor
}) {
    const staff = await User.findById(staffId);
    if (!staff) throw new Error("Staff member not found");

    const targetStatus = String(availabilityStatus || status || "").toUpperCase().trim();
    const validStatuses = ["AVAILABLE", "BUSY", "OFF_DUTY", "ON_LEAVE", "TEMPORARILY_UNAVAILABLE", "INACTIVE"];

    if (targetStatus) {
        if (!validStatuses.includes(targetStatus)) {
            throw new Error(`Invalid availability status. Must be one of: ${validStatuses.join(", ")}`);
        }
        staff.availabilityStatus = targetStatus;
        staff.isAvailable = targetStatus === "AVAILABLE";
    } else if (isAvailable !== undefined) {
        staff.isAvailable = Boolean(isAvailable);
        staff.availabilityStatus = staff.isAvailable ? "AVAILABLE" : "OFF_DUTY";
    }

    if (shift) {
        const validShifts = ["MORNING", "EVENING", "NIGHT", "GENERAL", "ON_CALL"];
        const cleanShift = String(shift).toUpperCase().trim();
        if (validShifts.includes(cleanShift)) {
            staff.shift = cleanShift;
        }
    }

    if (maxConcurrentJobs !== undefined) {
        staff.maxConcurrentJobs = maxConcurrentJobs ? Math.max(1, Number(maxConcurrentJobs)) : null;
    }

    if (scheduledLeave !== undefined) {
        if (scheduledLeave === null) {
            staff.scheduledLeave = { startsAt: null, endsAt: null, reason: "", applied: false };
        } else {
            const ls = new Date(scheduledLeave.startsAt);
            const le = new Date(scheduledLeave.endsAt);
            if (isNaN(ls.getTime()) || isNaN(le.getTime()) || le <= ls) {
                throw new Error("Scheduled leave requires valid startsAt and endsAt (endsAt > startsAt).");
            }
            const now = new Date();
            const isActiveNow = ls <= now && le > now;
            staff.scheduledLeave = {
                startsAt: ls,
                endsAt: le,
                reason: String(scheduledLeave.reason || reason || "Scheduled leave").trim(),
                applied: isActiveNow
            };
            if (isActiveNow) {
                staff.availabilityStatus = "ON_LEAVE";
                staff.isAvailable = false;
            }
        }
    }

    const openAssignmentsCount = await Complaint.countDocuments({
        assignedTo: staff._id,
        status: { $in: ["Pending", "In Progress", "Reopened"] },
        lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED", "ADMINISTRATIVELY_CLOSED"] }
    });

    staff.availabilityReason = (availabilityReason || reason || "").trim();
    staff.availabilityUpdatedAt = new Date();
    staff.availabilityUpdatedBy = actor?.id || null;
    await staff.save();

    await AuditLog.create({
        action: "AVAILABILITY_CHANGED",
        performedBy: { id: actor?.id, name: actor?.name || "System", role: actor?.role || "SYSTEM", email: actor?.email || "" },
        target: { id: staff._id, model: "User", identifier: staff.email },
        details: {
            isAvailable: staff.isAvailable,
            availabilityStatus: staff.availabilityStatus,
            shift: staff.shift,
            maxConcurrentJobs: staff.maxConcurrentJobs,
            reason: staff.availabilityReason
        }
    });

    return {
        success: true,
        staffId: staff._id,
        isAvailable: staff.isAvailable,
        availabilityStatus: staff.availabilityStatus,
        shift: staff.shift,
        maxConcurrentJobs: staff.maxConcurrentJobs,
        scheduledLeave: staff.scheduledLeave || null,
        openAssignmentsCount,
        availabilityReason: staff.availabilityReason
    };
}

async function processScheduledLeaves() {
    const now = new Date();
    const toStart = await User.find({
        isActive: true,
        availabilityStatus: { $ne: "INACTIVE" },
        "scheduledLeave.startsAt": { $lte: now },
        "scheduledLeave.endsAt": { $gt: now },
        "scheduledLeave.applied": { $ne: true }
    });
    for (const u of toStart) {
        u.availabilityStatus = "ON_LEAVE";
        u.isAvailable = false;
        u.availabilityReason = u.scheduledLeave?.reason || "Scheduled leave";
        u.scheduledLeave.applied = true;
        await u.save();
    }

    const toEnd = await User.find({
        isActive: true,
        availabilityStatus: { $ne: "INACTIVE" },
        "scheduledLeave.endsAt": { $lte: now },
        "scheduledLeave.applied": true
    });
    for (const u of toEnd) {
        u.availabilityStatus = "AVAILABLE";
        u.isAvailable = true;
        u.availabilityReason = "";
        u.scheduledLeave = { startsAt: null, endsAt: null, reason: "", applied: false };
        await u.save();
    }
    return { started: toStart.length, ended: toEnd.length };
}

module.exports = {
    createStaffAccount,
    updateStaffAccount,
    resetStaffPassword,
    getStaffDependenciesPreview,
    deactivateStaffAccount,
    restoreStaffAccount,
    transferUnfinishedWork,
    transferStaffDepartment,
    updateEmployeeAvailability,
    processScheduledLeaves
};
