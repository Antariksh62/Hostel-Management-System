/**
 * First-class SECURITY / ANTI_RAGGING clearances: audited grants with reason, optional expiry and
 * periodic recertification. `dashboardPermissions` stays the live flag every access check reads.
 */
const { User } = require("../models/User");
const AuditLog = require("../models/AuditLog");
const PermissionAudit = require("../models/PermissionAudit");

const CLEARANCE_TYPES = ["SECURITY", "ANTI_RAGGING"];
const RECERT_INTERVAL_DAYS = 90;
const EXPIRING_SOON_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

function statusError(message, statusCode = 400, code) {
    const err = new Error(message);
    err.statusCode = statusCode;
    if (code) err.code = code;
    return err;
}

const activeGrant = (user, clearance) =>
    (user.clearanceGrants || []).filter((g) => g.clearance === clearance && !g.revokedAt).sort((a, b) => b.grantedAt - a.grantedAt)[0] || null;

function evictSessions(userId) {
    try {
        require("../socket").disconnectUserSockets(String(userId));
    } catch (_) {}
}

async function audit(actor, action, target, details) {
    await AuditLog.create({
        action,
        performedBy: { id: actor.id || actor._id, name: actor.name || "Main Admin", role: actor.role, email: actor.email || "" },
        target: { id: target._id, model: "User", identifier: target.email },
        details
    });
    await PermissionAudit.create({
        adminId: actor.id || actor._id,
        adminName: actor.name || "Main Admin",
        adminEmail: actor.email || "system",
        targetType: "USER",
        targetUserId: target._id,
        targetUserName: target.name || target.email,
        targetUserEmail: target.email,
        permission: `CLEARANCE:${details.clearance}`,
        previousValue: details.previous ?? "NONE",
        newValue: details.next ?? action,
        reason: details.reason || action,
        isHighPrivilege: true
    }).catch(() => {});
}

async function grantClearance({ actor, userId, clearance, reason, expiresAt = null }) {
    const type = String(clearance || "").toUpperCase();
    if (!CLEARANCE_TYPES.includes(type)) throw statusError(`Unknown clearance '${clearance}'.`);
    if (!reason || !String(reason).trim()) throw statusError("A reason is required to grant a clearance.");
    const expiry = expiresAt ? new Date(expiresAt) : null;
    if (expiry && (Number.isNaN(expiry.getTime()) || expiry <= new Date())) throw statusError("expiresAt must be a future date.");

    const user = await User.findById(userId);
    if (!user) throw statusError("User not found.", 404);
    if (user.isActive === false) throw statusError("Cannot grant a clearance to a deactivated account.");
    if (user.role === "STUDENT") throw statusError("Students can never hold Security or Anti-Ragging clearances.", 403, "CLEARANCE_GUARDRAIL");
    if (activeGrant(user, type)) throw statusError(`User already holds an active ${type} clearance.`, 409, "CLEARANCE_EXISTS");

    const now = new Date();
    user.clearanceGrants.push({ clearance: type, reason: String(reason).trim(), grantedBy: actor.id || actor._id, grantedAt: now, expiresAt: expiry, lastCertifiedAt: now, certifiedBy: actor.id || actor._id });
    if (!(user.dashboardPermissions || []).includes(type)) user.dashboardPermissions = [...(user.dashboardPermissions || []), type];
    // An explicit Anti-Ragging grant lifts a prior explicit restriction (the grant is the newer decision)
    if (type === "ANTI_RAGGING") user.revokedPermissions = (user.revokedPermissions || []).filter((p) => p !== "ANTIRAGGING:VIEW");
    await user.save();
    evictSessions(user._id);

    await audit(actor, "CLEARANCE_GRANTED", user, { clearance: type, reason: String(reason).trim(), expiresAt: expiry, next: "GRANTED" });
    return user;
}

async function revokeClearance({ actor, userId, clearance, reason, automatic = false }) {
    const type = String(clearance || "").toUpperCase();
    if (!CLEARANCE_TYPES.includes(type)) throw statusError(`Unknown clearance '${clearance}'.`);
    if (!reason || !String(reason).trim()) throw statusError("A reason is required to revoke a clearance.");

    const user = await User.findById(userId);
    if (!user) throw statusError("User not found.", 404);
    const hadFlag = (user.dashboardPermissions || []).includes(type);
    const grant = activeGrant(user, type);
    if (!hadFlag && !grant) throw statusError(`User does not hold a ${type} clearance.`, 404, "CLEARANCE_NOT_FOUND");

    const now = new Date();
    if (grant) {
        grant.revokedAt = now;
        grant.revokedBy = actor?.id || actor?._id || null;
        grant.revokeReason = String(reason).trim();
    }
    user.dashboardPermissions = (user.dashboardPermissions || []).filter((p) => p !== type);
    await user.save();
    evictSessions(user._id);

    // Automatic expiry is attributed to the scheduler, linked to the original grantor
    const effectiveActor = actor || { id: grant?.grantedBy || user._id, name: "System Scheduler", role: "SYSTEM" };
    await audit(effectiveActor, automatic ? "CLEARANCE_EXPIRED" : "CLEARANCE_REVOKED", user, {
        clearance: type, reason: String(reason).trim(), previous: "GRANTED", next: automatic ? "EXPIRED" : "REVOKED"
    });
    return user;
}

async function recertifyClearance({ actor, userId, clearance, reason }) {
    const type = String(clearance || "").toUpperCase();
    if (!reason || !String(reason).trim()) throw statusError("A reason is required to recertify a clearance.");
    const user = await User.findById(userId);
    if (!user) throw statusError("User not found.", 404);
    let grant = activeGrant(user, type);
    if (!grant) {
        // Legacy clearance flag without a grant record: recertification brings it under audit
        if (!(user.dashboardPermissions || []).includes(type)) throw statusError(`User does not hold a ${type} clearance.`, 404, "CLEARANCE_NOT_FOUND");
        user.clearanceGrants.push({ clearance: type, reason: `Recorded during recertification: ${String(reason).trim()}`, grantedBy: actor.id || actor._id, grantedAt: new Date() });
        grant = user.clearanceGrants[user.clearanceGrants.length - 1];
    }
    grant.lastCertifiedAt = new Date();
    grant.certifiedBy = actor.id || actor._id;
    await user.save();
    await audit(actor, "CLEARANCE_RECERTIFIED", user, { clearance: type, reason: String(reason).trim(), next: "RECERTIFIED" });
    return user;
}

function describeStatus(grant, now = new Date()) {
    if (!grant) return "UNTRACKED";
    if (grant.expiresAt && grant.expiresAt - now <= EXPIRING_SOON_DAYS * DAY_MS) return "EXPIRING_SOON";
    const certifiedAt = grant.lastCertifiedAt || grant.grantedAt;
    if (now - certifiedAt >= RECERT_INTERVAL_DAYS * DAY_MS) return "RECERT_DUE";
    return "ACTIVE";
}

/** Clearance register: every live clearance holder with status (ACTIVE / EXPIRING_SOON / RECERT_DUE / UNTRACKED). */
async function listClearances() {
    const users = await User.find({
        $or: [{ dashboardPermissions: { $in: CLEARANCE_TYPES } }, { "clearanceGrants.0": { $exists: true } }]
    }).select("name email role isActive dashboardPermissions clearanceGrants").populate("clearanceGrants.grantedBy clearanceGrants.certifiedBy", "name").lean();

    const now = new Date();
    const rows = [];
    for (const u of users) {
        for (const type of CLEARANCE_TYPES) {
            if (!(u.dashboardPermissions || []).includes(type)) continue;
            const grant = (u.clearanceGrants || []).filter((g) => g.clearance === type && !g.revokedAt).sort((a, b) => new Date(b.grantedAt) - new Date(a.grantedAt))[0] || null;
            rows.push({
                userId: u._id,
                name: u.name,
                email: u.email,
                role: u.role,
                isActive: u.isActive !== false,
                clearance: type,
                status: describeStatus(grant ? { ...grant, grantedAt: new Date(grant.grantedAt), lastCertifiedAt: grant.lastCertifiedAt ? new Date(grant.lastCertifiedAt) : null, expiresAt: grant.expiresAt ? new Date(grant.expiresAt) : null } : null, now),
                reason: grant?.reason || null,
                grantedBy: grant?.grantedBy?.name || null,
                grantedAt: grant?.grantedAt || null,
                expiresAt: grant?.expiresAt || null,
                lastCertifiedAt: grant?.lastCertifiedAt || null,
                certifiedBy: grant?.certifiedBy?.name || null,
                recertDueAt: grant ? new Date(new Date(grant.lastCertifiedAt || grant.grantedAt).getTime() + RECERT_INTERVAL_DAYS * DAY_MS) : null
            });
        }
    }
    return { recertIntervalDays: RECERT_INTERVAL_DAYS, rows };
}

/** Scheduled job: revokes expired clearances and raises (deduplicated) recertification alerts. */
async function expireClearances(now = new Date()) {
    const users = await User.find({ clearanceGrants: { $elemMatch: { revokedAt: null, expiresAt: { $ne: null, $lte: now } } } }).select("_id clearanceGrants");
    let expired = 0;
    for (const u of users) {
        for (const g of u.clearanceGrants.filter((x) => !x.revokedAt && x.expiresAt && x.expiresAt <= now)) {
            await revokeClearance({ actor: null, userId: u._id, clearance: g.clearance, reason: "Clearance expiry date reached", automatic: true });
            expired++;
        }
    }

    const { rows } = await listClearances();
    const due = rows.filter((r) => r.status === "RECERT_DUE" || r.status === "UNTRACKED");
    if (due.length) {
        const { createNotification } = require("./notificationService");
        const { getISTDateKey } = require("../utils/istTime");
        await createNotification({
            recipientRole: "MAIN_ADMIN",
            title: "Clearance recertification due",
            message: `${due.length} Security/Anti-Ragging clearance(s) need recertification or are untracked. Review the Clearance Register.`,
            category: "SECURITY",
            priority: "MEDIUM",
            entityType: "user",
            dedupKey: `clearance_recert_${getISTDateKey(now)}`
        }).catch(() => {});
    }
    return { expired, recertDue: due.length };
}

module.exports = {
    CLEARANCE_TYPES,
    RECERT_INTERVAL_DAYS,
    grantClearance,
    revokeClearance,
    recertifyClearance,
    listClearances,
    expireClearances
};
