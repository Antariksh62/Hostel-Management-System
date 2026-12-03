const bcrypt = require("bcryptjs");
const { User, Staff } = require("../models/User");
const Department = require("../models/Department");
const { DashboardInstance } = require("../models/DashboardInstance");
const Complaint = require("../models/Complaint");
const ComplaintEvent = require("../models/ComplaintEvent");
const AuditLog = require("../models/AuditLog");
const { broadcastNotification, notifyDepartmentStakeholders } = require("./notificationService");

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
            deptDoc?.code === "ANTI_RAGGING"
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

    const newStaff = await Staff.create({
        name: name.trim(),
        email: cleanEmail,
        password: hashedPassword,
        role: role === "WIFI_INCHARGE" ? "WIFI_INCHARGE" : "STAFF",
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
        throw new Error("Unauthorized to modify elevated administrative accounts.");
    }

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

    if (actor.role === "INCHARGE" && (staff.role === "HEADWARDEN" || staff.role === "MAIN_ADMIN")) {
        throw new Error("Unauthorized to reset elevated administrator passwords.");
    }

    const salt = await bcrypt.genSalt(10);
    staff.password = await bcrypt.hash(newPassword, salt);
    await staff.save();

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
async function deactivateStaffAccount({ staffId, reason = "Departing / Inactive", reallocateWork = false, reassignToStaffId = null, actor }) {
    const staff = await User.findById(staffId);
    if (!staff) throw new Error("Staff member not found");

    if (staff.role === "MAIN_ADMIN") {
        throw new Error("Main System Administrator account cannot be deactivated.");
    }

    if (actor.role === "INCHARGE" && (staff.role === "HEADWARDEN" || staff.role === "WARDEN" || staff.role === "MAIN_ADMIN")) {
        throw new Error("Hostel In-Charge can only manage operational staff.");
    }

    staff.isActive = false;
    staff.isAvailable = false;
    staff.availabilityReason = `Deactivated: ${reason}`;
    await staff.save();

    // Query open unfinished assignments
    const openComplaints = await Complaint.find({
        assignedTo: staff._id,
        status: { $in: ["Pending", "In Progress", "Reopened"] },
        lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED"] }
    });

    let reallocatedCount = 0;
    if (reallocateWork && openComplaints.length > 0) {
        let replacement = null;
        if (reassignToStaffId) {
            replacement = await User.findOne({ _id: reassignToStaffId, isActive: true });
        }
        if (!replacement && staff.departmentId) {
            replacement = await User.findOne({
                _id: { $ne: staff._id },
                role: staff.role,
                departmentId: staff.departmentId,
                isActive: true,
                isAvailable: true
            });
        }

        if (replacement) {
            const transferRes = await transferUnfinishedWork({
                fromStaffId: staff._id,
                toStaffId: replacement._id,
                reason: `Automatic reallocation due to staff deactivation: ${reason}`,
                actor
            });
            reallocatedCount = transferRes.transferredCount || 0;
        } else {
            // No active colleague found: unassign safely to department queue
            const now = new Date();
            for (const comp of openComplaints) {
                comp.assignedTo = null;
                comp.lifecycleState = "SUBMITTED";
                if (!Array.isArray(comp.statusHistory)) comp.statusHistory = [];
                comp.statusHistory.push({
                    status: comp.status,
                    note: `Assigned employee ${staff.name} was deactivated (${reason}). Returned to department queue.`,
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
                    note: `Reallocated to department queue due to employee deactivation: ${reason}`
                });

                notifyDepartmentStakeholders({
                    departmentId: comp.departmentId,
                    eventType: "onReassignment",
                    complaint: comp,
                    title: "Complaint Reallocated to Queue",
                    message: `Complaint "${comp.title}" returned to queue: assigned employee ${staff.name} was deactivated (${reason}).`,
                    priority: "MEDIUM"
                }).catch(() => {});

                reallocatedCount++;
            }
        }
    }

    await AuditLog.create({
        action: "STAFF_DEACTIVATED",
        performedBy: { id: actor.id, name: actor.name, role: actor.role, email: actor.email },
        target: { id: staff._id, model: "User", identifier: staff.email },
        details: { reason, openJobsCount: openComplaints.length, reallocatedCount }
    });

    return {
        success: true,
        staffId: staff._id,
        name: staff.name,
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
        throw new Error("Unauthorized to modify elevated administrative accounts.");
    }

    const targetDept = await Department.findById(targetDepartmentId);
    if (!targetDept) throw new Error("Target department not found.");
    if (!targetDept.isActive) throw new Error(`Target department '${targetDept.name}' is inactive.`);

    const previousDeptId = staff.departmentId;
    let previousDeptName = "Unassigned";
    if (previousDeptId) {
        const prevDoc = await Department.findById(previousDeptId);
        if (prevDoc) previousDeptName = prevDoc.name;
    }

    if (previousDeptId && String(previousDeptId) === String(targetDept._id)) {
        throw new Error(`Staff member is already assigned to '${targetDept.name}'.`);
    }

    // 1. Safe complaint reassignment for outstanding complaints in old department
    const openComplaints = await Complaint.find({
        assignedTo: staff._id,
        status: { $in: ["Pending", "In Progress", "Reopened"] },
        lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED"] }
    });

    let reassignedCount = 0;
    if (reassignOutstandingWork && openComplaints.length > 0) {
        let colleague = null;
        if (reassignToStaffId) {
            colleague = await User.findOne({ _id: reassignToStaffId, isActive: true });
        }
        if (!colleague && previousDeptId) {
            // Find active colleague in previous department with lowest workload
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
                // No active colleague found: unassign safely back to previous department queue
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

    // 2. If staff was supervisor of previous department, clear supervisor pointer
    if (previousDeptId) {
        await Department.updateOne(
            { _id: previousDeptId, supervisor: staff._id },
            { $set: { supervisor: null } }
        );
    }

    // 3. Update staff department and authorization
    staff.departmentId = targetDept._id;
    if (previousDeptId) {
        staff.authorizedDepartments = (staff.authorizedDepartments || []).filter(
            dId => String(dId) !== String(previousDeptId)
        );
    }
    if (!staff.authorizedDepartments?.includes(targetDept._id)) {
        staff.authorizedDepartments = [...(staff.authorizedDepartments || []), targetDept._id];
    }
    if (prevDoc && prevDoc.code && Array.isArray(staff.dashboardPermissions)) {
        staff.dashboardPermissions = staff.dashboardPermissions.filter(c => c !== prevDoc.code);
        if (!staff.dashboardPermissions.includes(targetDept.code)) {
            staff.dashboardPermissions.push(targetDept.code);
        }
    }
    if (newDesignation && newDesignation.trim()) {
        staff.designation = newDesignation.trim();
        staff.staffRole = newDesignation.trim();
    }
    await staff.save();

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
        availabilityReason: staff.availabilityReason
    };
}

module.exports = {
    createStaffAccount,
    updateStaffAccount,
    resetStaffPassword,
    deactivateStaffAccount,
    restoreStaffAccount,
    transferUnfinishedWork,
    transferStaffDepartment,
    updateEmployeeAvailability
};
