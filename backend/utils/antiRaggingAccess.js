/**
 * Single source of truth for Anti-Ragging confidentiality (see .cursor/rules/role-clearance-matrix.mdc).
 * Access: MAIN_ADMIN, INCHARGE, dashboardPermissions ANTI_RAGGING, or granted ANTIRAGGING:VIEW.
 * A revoked ANTIRAGGING:VIEW always wins. Department membership and role-matrix toggles never grant access.
 */
const AR_CATEGORIES = ["Anti-Ragging", "Anti Ragging", "Ragging", "Ragging incident"];
const AR_PERMISSION = "ANTIRAGGING:VIEW";
const AR_CATEGORY_PATTERN = /ragging/i;

const upper = (list) => (Array.isArray(list) ? list.map((p) => String(p).toUpperCase().trim()) : []);

function hasAntiRaggingAccess(user) {
    if (!user) return false;
    if (upper(user.revokedPermissions).includes(AR_PERMISSION)) return false;
    return (
        user.role === "MAIN_ADMIN" ||
        user.role === "INCHARGE" ||
        upper(user.dashboardPermissions).includes("ANTI_RAGGING") ||
        upper(user.grantedPermissions).includes(AR_PERMISSION)
    );
}

function isConfidentialComplaint(complaint) {
    if (!complaint) return false;
    return Boolean(
        complaint.isAntiRagging ||
        complaint.isConfidential ||
        complaint.quickCategory === "ANTI_RAGGING" ||
        (complaint.category && AR_CATEGORY_PATTERN.test(complaint.category))
    );
}

/** Mongo conditions that exclude every confidential complaint. Combine via $and so caller filters are never overwritten. */
const NON_CONFIDENTIAL_CONDITIONS = [
    { isAntiRagging: { $ne: true } },
    { isConfidential: { $ne: true } },
    { quickCategory: { $ne: "ANTI_RAGGING" } },
    { category: { $not: AR_CATEGORY_PATTERN } }
];

/** Returns filter with confidential complaints excluded (always). */
function excludeConfidential(filter = {}) {
    return { ...filter, $and: [...(filter.$and || []), ...NON_CONFIDENTIAL_CONDITIONS] };
}

/** Returns filter scoped to what `user` may see: unchanged for cleared users, confidential excluded otherwise. */
function scopeConfidential(filter = {}, user) {
    return hasAntiRaggingAccess(user) ? filter : excludeConfidential(filter);
}

/**
 * Read-only view of the Complaint model for operational analytics/monitoring modules:
 * every query transparently excludes confidential complaints (they live in the Anti-Ragging vault).
 */
function withConfidentialExcluded(Model) {
    const guard = { $and: NON_CONFIDENTIAL_CONDITIONS };
    const scoped = (filter = {}) => ({ $and: [filter, guard] });
    return {
        find: (filter, ...rest) => Model.find(scoped(filter), ...rest),
        findOne: (filter, ...rest) => Model.findOne(scoped(filter), ...rest),
        findById: (id, ...rest) => Model.findOne(scoped({ _id: id }), ...rest),
        countDocuments: (filter) => Model.countDocuments(scoped(filter)),
        distinct: (field, filter) => Model.distinct(field, scoped(filter)),
        aggregate: (pipeline = []) => Model.aggregate([{ $match: guard }, ...pipeline])
    };
}

const AR_DENIED_RESPONSE = {
    message: "Access denied: Strictly confidential Anti-Ragging clearance required. General operational visibility does not grant access.",
    code: "ANTI_RAGGING_CONFIDENTIALITY_BOUNDARY"
};

/** For complaint-level actions: true if the user may act on/see this complaint (cleared users, or the reporting student). */
function canAccessComplaint(user, complaint) {
    if (!isConfidentialComplaint(complaint)) return true;
    if (hasAntiRaggingAccess(user)) return true;
    const ownerId = String(complaint.studentId?._id || complaint.studentId || "");
    return Boolean(user && ownerId && ownerId === String(user.id || user._id));
}

module.exports = {
    AR_CATEGORIES,
    hasAntiRaggingAccess,
    isConfidentialComplaint,
    excludeConfidential,
    scopeConfidential,
    canAccessComplaint,
    withConfidentialExcluded,
    AR_DENIED_RESPONSE
};
