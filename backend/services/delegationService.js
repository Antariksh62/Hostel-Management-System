const ActingDelegation = require("../models/ActingDelegation");
const AuditLog = require("../models/AuditLog");
const Department = require("../models/Department");
const { User } = require("../models/User");
const { getEffectivePermissions } = require("./permissionService");
const { disconnectUserSockets } = require("../socket");

/**
 * Marks any ACTIVE delegations whose endsAt <= now as EXPIRED and logs audit entries.
 */
async function expireStaleDelegations() {
    const now = new Date();
    const stale = await ActingDelegation.find({
        status: "ACTIVE",
        endsAt: { $lte: now }
    });

    if (stale.length === 0) return { expiredCount: 0 };

    for (const del of stale) {
        del.status = "EXPIRED";
        del.expiredAt = now;
        await del.save();

        await AuditLog.create({
            action: "ACTING_DELEGATION_EXPIRED",
            performedBy: { id: del.grantedBy, name: "System Scheduler", role: "SYSTEM", email: "" },
            target: { id: del._id, model: "ActingDelegation", identifier: String(del.delegatee) },
            details: {
                responsibility: del.responsibility,
                departmentId: del.departmentId,
                endsAt: del.endsAt
            }
        }).catch(() => {});

        try {
            disconnectUserSockets(String(del.delegatee));
        } catch (_) {}
    }

    return { expiredCount: stale.length };
}

/**
 * Returns currently active delegations for a user (auto-expiring any past endsAt first).
 */
async function getActiveDelegationsForUser(userId) {
    if (!userId) return [];
    const now = new Date();

    // Auto-expire any stale records for this user immediately so expired delegations never grant access
    const expiredForUser = await ActingDelegation.find({
        delegatee: userId,
        status: "ACTIVE",
        endsAt: { $lte: now }
    });
    for (const del of expiredForUser) {
        del.status = "EXPIRED";
        del.expiredAt = now;
        await del.save();
        await AuditLog.create({
            action: "ACTING_DELEGATION_EXPIRED",
            performedBy: { id: del.grantedBy, name: "System", role: "SYSTEM", email: "" },
            target: { id: del._id, model: "ActingDelegation", identifier: String(del.delegatee) },
            details: { responsibility: del.responsibility, departmentId: del.departmentId, endsAt: del.endsAt }
        }).catch(() => {});
    }

    return ActingDelegation.find({
        delegatee: userId,
        status: "ACTIVE",
        startsAt: { $lte: now },
        endsAt: { $gt: now }
    }).populate("departmentId", "name code").lean();
}

/**
 * Creates a temporary acting responsibility delegation with strict authority,
 * overlap, and audit-log enforcement.
 */
async function createDelegation({
    grantorUser,
    delegateeId,
    responsibility,
    departmentId = null,
    floorScope = [],
    blockScope = [],
    delegatedPermissions = [],
    startsAt,
    endsAt,
    reason
}) {
    if (!reason || !String(reason).trim()) {
        const err = new Error("A reason is required for temporary acting delegation.");
        err.statusCode = 400;
        throw err;
    }

    const start = startsAt ? new Date(startsAt) : new Date();
    const end = new Date(endsAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
        const err = new Error("Valid startsAt and endsAt (endsAt > startsAt) are required.");
        err.statusCode = 400;
        throw err;
    }

    const delegatee = await User.findById(delegateeId);
    if (!delegatee || !delegatee.isActive) {
        const err = new Error("Delegatee user not found or inactive.");
        err.statusCode = 404;
        throw err;
    }
    if (delegatee.role === "STUDENT") {
        const err = new Error("Students cannot be appointed to acting administrative or supervisory responsibilities.");
        err.statusCode = 400;
        throw err;
    }
    if (String(delegatee._id) === String(grantorUser.id || grantorUser._id)) {
        const err = new Error("Cannot delegate acting responsibility to yourself.");
        err.statusCode = 400;
        throw err;
    }

    if (responsibility === "ACTING_SUPERVISOR" && !departmentId) {
        const err = new Error("departmentId is required for ACTING_SUPERVISOR delegation.");
        err.statusCode = 400;
        throw err;
    }

    if (departmentId) {
        const dept = await Department.findById(departmentId).lean();
        if (!dept) {
            const err = new Error("Target department not found.");
            err.statusCode = 404;
            throw err;
        }
    }

    // Authority ceiling: delegated permissions cannot exceed grantor's effective permissions
    const grantorDoc = await User.findById(grantorUser.id || grantorUser._id);
    const grantorPerms = await getEffectivePermissions(grantorDoc || grantorUser);
    const requestedPerms = Array.isArray(delegatedPermissions) ? delegatedPermissions.filter(Boolean) : [];
    const exceeding = requestedPerms.filter((p) => !grantorPerms.includes(p));
    if (exceeding.length > 0) {
        const err = new Error(`Delegated permissions exceed grantor's authority: ${exceeding.join(", ")}`);
        err.statusCode = 403;
        throw err;
    }

    // Prevent overlapping/contradictory active delegations for same responsibility+department or same delegatee
    const overlapConditions = [
        {
            delegatee: delegatee._id,
            responsibility,
            ...(departmentId ? { departmentId } : {})
        }
    ];
    if (responsibility === "ACTING_SUPERVISOR" && departmentId) {
        overlapConditions.push({
            responsibility: "ACTING_SUPERVISOR",
            departmentId
        });
    }

    const existingOverlap = await ActingDelegation.findOne({
        status: "ACTIVE",
        startsAt: { $lt: end },
        endsAt: { $gt: start },
        $or: overlapConditions
    });
    if (existingOverlap) {
        const err = new Error("An overlapping active delegation already exists for this responsibility/scope or delegatee.");
        err.statusCode = 409;
        err.code = "DELEGATION_CONFLICT";
        throw err;
    }

    const delegation = await ActingDelegation.create({
        grantedBy: grantorUser.id || grantorUser._id,
        delegatee: delegatee._id,
        responsibility,
        departmentId: departmentId || null,
        floorScope: Array.isArray(floorScope) ? floorScope : [],
        blockScope: Array.isArray(blockScope) ? blockScope : [],
        delegatedPermissions: requestedPerms,
        startsAt: start,
        endsAt: end,
        reason: String(reason).trim(),
        status: "ACTIVE"
    });

    await AuditLog.create({
        action: "ACTING_DELEGATION_CREATED",
        performedBy: {
            id: grantorUser.id || grantorUser._id,
            name: grantorUser.name || "Main Admin",
            role: grantorUser.role,
            email: grantorUser.email || ""
        },
        target: {
            id: delegation._id,
            model: "ActingDelegation",
            identifier: `${delegatee.name} (${responsibility})`
        },
        details: {
            delegateeId: delegatee._id,
            delegateeName: delegatee.name,
            responsibility,
            departmentId: departmentId || null,
            floorScope,
            blockScope,
            delegatedPermissions: requestedPerms,
            startsAt: start,
            endsAt: end,
            reason: String(reason).trim()
        }
    });

    return delegation;
}

/**
 * Revokes an active delegation immediately and evicts delegatee sockets.
 */
async function revokeDelegation({ delegationId, actorUser, reason }) {
    if (!reason || !String(reason).trim()) {
        const err = new Error("A revocation reason is required.");
        err.statusCode = 400;
        throw err;
    }

    const delegation = await ActingDelegation.findById(delegationId);
    if (!delegation) {
        const err = new Error("Delegation not found.");
        err.statusCode = 404;
        throw err;
    }
    if (delegation.status !== "ACTIVE") {
        const err = new Error(`Delegation is already ${delegation.status}.`);
        err.statusCode = 400;
        throw err;
    }

    delegation.status = "REVOKED";
    delegation.revokedBy = actorUser.id || actorUser._id;
    delegation.revokedAt = new Date();
    delegation.revokeReason = String(reason).trim();
    await delegation.save();

    await AuditLog.create({
        action: "ACTING_DELEGATION_REVOKED",
        performedBy: {
            id: actorUser.id || actorUser._id,
            name: actorUser.name || "Main Admin",
            role: actorUser.role,
            email: actorUser.email || ""
        },
        target: {
            id: delegation._id,
            model: "ActingDelegation",
            identifier: String(delegation.delegatee)
        },
        details: {
            responsibility: delegation.responsibility,
            departmentId: delegation.departmentId,
            revokeReason: delegation.revokeReason
        }
    });

    try {
        disconnectUserSockets(String(delegation.delegatee));
    } catch (_) {}

    return delegation;
}

module.exports = {
    expireStaleDelegations,
    getActiveDelegationsForUser,
    createDelegation,
    revokeDelegation
};
