/**
 * Complaint Lifecycle & Concurrency Service
 *
 * Implements strict state machine validation, role-based transition authorization,
 * optimistic concurrency checks, and conflict detection for Hostel Hub complaints.
 */

const PERMITTED_STATUS_TRANSITIONS = {
    "Pending": ["In Progress", "Assigned"],
    "Assigned": ["In Progress", "Resolved", "Reassigned"],
    "In Progress": ["Resolved", "Reassigned", "Escalated"],
    "Resolved": ["Reopened"],
    "Reopened": ["In Progress", "Assigned", "Reassigned", "Escalated"]
};

const MANAGEMENT_ROLES = ["WARDEN", "HEADWARDEN", "INCHARGE", "MAIN_ADMIN"];

/**
 * Validates whether a status transition is permitted by the state machine.
 */
function validateTransition(currentStatus, targetStatus) {
    const from = currentStatus || "Pending";
    const to = targetStatus;

    if (from === to) {
        return {
            valid: true,
            isDuplicate: true,
            message: `Complaint is already in "${from}" status.`
        };
    }

    const allowedNext = PERMITTED_STATUS_TRANSITIONS[from] || [];
    if (!allowedNext.includes(to)) {
        return {
            valid: false,
            isDuplicate: false,
            message: `Invalid status transition from "${from}" to "${to}". Permitted transitions: ${allowedNext.length > 0 ? allowedNext.join(", ") : "none"}`
        };
    }

    return { valid: true, isDuplicate: false };
}

/**
 * Enforces role-based permissions and ownership for status changes.
 */
function validateStatusPermission(user, complaint, targetStatus) {
    if (!user) {
        return {
            allowed: false,
            status: 401,
            code: "UNAUTHENTICATED",
            message: "Authentication required."
        };
    }

    const role = user.role;
    const userId = String(user.id || user._id);
    const isManagement = MANAGEMENT_ROLES.includes(role);
    const isSupervisor = Boolean(user.isSupervisor);

    // 1. RESOLVING A COMPLAINT
    if (targetStatus === "Resolved") {
        if (role === "STUDENT") {
            return {
                allowed: false,
                status: 403,
                code: "STUDENT_RESOLVE_FORBIDDEN",
                message: "Access denied: Students cannot mark complaints as resolved."
            };
        }

        if (role === "STAFF") {
            // Staff must be assigned to this specific complaint
            if (!complaint.assignedTo) {
                return {
                    allowed: false,
                    status: 403,
                    code: "NOT_ASSIGNED",
                    message: "Access denied: You must be assigned to this complaint before resolving it."
                };
            }
            if (String(complaint.assignedTo) !== userId && !isSupervisor) {
                return {
                    allowed: false,
                    status: 409,
                    code: "COMPLAINT_REASSIGNED_CONFLICT",
                    message: "Conflict: This complaint was assigned or reassigned to another staff member and can no longer be resolved by you."
                };
            }
        }
    }

    // 2. REOPENING A COMPLAINT
    if (targetStatus === "Reopened") {
        if (role === "STAFF") {
            return {
                allowed: false,
                status: 403,
                code: "STAFF_REOPEN_FORBIDDEN",
                message: "Access denied: Staff members cannot reopen complaints."
            };
        }

        if (role === "STUDENT") {
            const studentOwnerId = String(complaint.studentId?._id || complaint.studentId);
            const isOwner = studentOwnerId === userId;

            if (!isOwner) {
                return {
                    allowed: false,
                    status: 403,
                    code: "ORIGINAL_COMPLAINANT_REQUIRED",
                    message: "Access denied: Complaint confirmation and reopening belongs strictly to the original complainant."
                };
            }
        }
    }

    // 3. MOVING TO IN PROGRESS / COMMENCING WORK
    if (targetStatus === "In Progress") {
        if (role === "STUDENT") {
            return {
                allowed: false,
                status: 403,
                code: "STUDENT_IN_PROGRESS_FORBIDDEN",
                message: "Access denied: Students cannot modify work progress status."
            };
        }

        if (role === "STAFF") {
            if (complaint.assignedTo && String(complaint.assignedTo) !== userId && !isSupervisor) {
                return {
                    allowed: false,
                    status: 409,
                    code: "COMPLAINT_REASSIGNED_CONFLICT",
                    message: "Conflict: This complaint is assigned to another staff member and cannot be modified by you."
                };
            }
        }
    }

    // 4. ASSIGNING / REASSIGNING
    if (targetStatus === "Assigned" || targetStatus === "Reassigned") {
        if (!isManagement && !isSupervisor) {
            return {
                allowed: false,
                status: 403,
                code: "ASSIGNMENT_PRIVILEGE_REQUIRED",
                message: "Access denied: Supervisor or management privileges required to assign complaints."
            };
        }
    }

    return { allowed: true };
}

/**
 * Checks for optimistic concurrency conflicts using document version (__v).
 */
function checkVersionConflict(complaint, expectedVersion) {
    if (expectedVersion !== undefined && expectedVersion !== null) {
        const exp = Number(expectedVersion);
        if (!Number.isNaN(exp) && complaint.__v !== exp) {
            return {
                hasConflict: true,
                currentVersion: complaint.__v,
                expectedVersion: exp,
                message: "Conflict: This complaint has been updated by another user or session. Please refresh to view the latest status.",
                code: "STALE_UPDATE_CONFLICT"
            };
        }
    }
    return { hasConflict: false };
}

module.exports = {
    PERMITTED_STATUS_TRANSITIONS,
    MANAGEMENT_ROLES,
    validateTransition,
    validateStatusPermission,
    checkVersionConflict
};
