/**
 * Capability & scope authorization engine.
 *
 * Code owns the vocabulary (gates, capabilities, scope dimensions); Main Admin owns the composition
 * (role matrix, individual grants/revokes, delegations, clearances). Every route-group middleware and
 * the "Explain Access" diagnostic evaluate the same gates, so what the UI explains is what the API enforces.
 */
const { hasAntiRaggingAccess } = require("../utils/antiRaggingAccess");

const SYSTEM_ROLES = ["MAIN_ADMIN", "INCHARGE", "HEADWARDEN", "WARDEN", "STAFF", "STUDENT", "SECURITY", "ANTI_RAGGING", "WIFI_INCHARGE"];
const ELEVATED = ["MAIN_ADMIN", "WARDEN", "HEADWARDEN", "INCHARGE"];

/** Each system role's portal capability. Individually revoking it suspends that user's role baseline. */
const ROLE_PORTAL_CAPABILITY = {
    INCHARGE: "DASHBOARD:INCHARGE",
    HEADWARDEN: "DASHBOARD:HEAD_WARDEN",
    WARDEN: "DASHBOARD:WARDEN",
    STAFF: "DASHBOARD:STAFF",
    WIFI_INCHARGE: "DASHBOARD:WIFI"
};

/** Students only ever hold these capabilities (no role matrix toggle or grant can widen a student). */
const STUDENT_ALLOWED_CAPABILITIES = ["DASHBOARD:STUDENT", "COMPLAINTS:VIEW", "COMPLAINTS:CREATE"];

/**
 * Route-group gates. `roles` is the system-role baseline; `capabilities` (any-of) lets Main Admin compose
 * access for custom roles, grants and delegations. Gates with no capabilities are non-delegable by design.
 */
const ACCESS_GATES = {
    WARDEN_OPS: {
        label: "Warden operations (incidents, analytics, room registry)",
        roles: ELEVATED,
        capabilities: ["DASHBOARD:WARDEN"],
        deniedMessage: "Access denied: Wardens only"
    },
    WARDEN_OR_STAFF: {
        label: "Complaint queue (management or maintenance staff)",
        roles: [...ELEVATED, "STAFF"],
        capabilities: ["DASHBOARD:WARDEN", "DASHBOARD:STAFF"],
        deniedMessage: "Access denied: Elevated rights required"
    },
    WARDEN_OR_SUPERVISOR: {
        label: "Complaint assignment & administrative actions",
        roles: ELEVATED,
        supervisorAllowed: true,
        capabilities: ["DASHBOARD:WARDEN"],
        deniedMessage: "Access denied: Management or Supervisor rights required"
    },
    SERVICE_MONITOR: {
        label: "Service heat map & department workspace",
        roles: [...ELEVATED, "WIFI_INCHARGE", "STAFF"],
        capabilities: ["DASHBOARD:WARDEN", "DASHBOARD:STAFF", "DASHBOARD:WIFI"],
        deniedMessage: "Access denied: Wi-Fi In-Charge or Warden rights required"
    },
    WIFI_QUEUE: {
        label: "Wi-Fi complaint queue",
        roles: ["WIFI_INCHARGE", "MAIN_ADMIN"],
        capabilities: ["DASHBOARD:WIFI"],
        deniedMessage: "Access denied: Authorized Wi-Fi In-Charge or Main Admin only"
    },
    RESIDENT_ADMIN: {
        label: "Resident directory & room management",
        roles: ["MAIN_ADMIN", "HEADWARDEN", "WARDEN", "INCHARGE"],
        capabilities: ["STUDENTS:VIEW"],
        deniedMessage: "Access denied: Authorized Head Warden, Warden, or In-Charge only"
    },
    RESIDENT_CSV: {
        label: "Resident CSV import/export & term turnover",
        roles: ["HEADWARDEN", "INCHARGE", "MAIN_ADMIN"],
        capabilities: ["STUDENTS:EXPORT"],
        deniedMessage: "Access denied: Authorized Head Warden, Hostel In-Charge, or Main Admin permission required for CSV operations"
    },
    ADMISSIONS: {
        label: "Student admissions & eligibility roster",
        roles: ["HEADWARDEN", "INCHARGE", "MAIN_ADMIN"],
        capabilities: ["STUDENTS:ADMISSION_MANAGE"],
        deniedMessage: "Access denied: Authorized Head Warden or Hostel In-Charge permissions required for Student Admission administration"
    },
    SENIOR_ANALYTICS: {
        label: "Senior analytics, Kanban & announcements",
        roles: ["INCHARGE", "HEADWARDEN", "MAIN_ADMIN"],
        capabilities: ["DASHBOARD:INCHARGE", "DASHBOARD:HEAD_WARDEN"],
        deniedMessage: "Access denied: Senior management only"
    },
    INCHARGE_PORTAL: {
        label: "Hostel In-Charge portal",
        roles: ["INCHARGE", "MAIN_ADMIN"],
        capabilities: ["DASHBOARD:INCHARGE"],
        deniedMessage: "Access denied: Authorized Hostel In-Charge access only"
    },
    // ── Non-delegable gates: system roles / clearances only ──────────────────
    MANAGEMENT: {
        label: "Management console (settings, exceptions, system maintenance)",
        roles: ["MAIN_ADMIN", "INCHARGE", "HEADWARDEN"],
        capabilities: [],
        deniedMessage: "Access denied: Authorized management privileges required"
    },
    STAFF_MANAGEMENT: {
        label: "Staff account lifecycle",
        roles: ["MAIN_ADMIN", "INCHARGE"],
        capabilities: [],
        deniedMessage: "Access denied: Main Administrator or Hostel In-Charge required to manage staff accounts"
    },
    MAIN_ADMIN_GOVERNANCE: {
        label: "Main Admin governance (users, RBAC, departments, settings)",
        roles: ["MAIN_ADMIN"],
        capabilities: [],
        deniedMessage: "Access denied: Supreme Main Administrator privileges required"
    },
    SECURITY_DESK: {
        label: "Security desk (campus incidents)",
        clearance: "SECURITY",
        deniedMessage: "Access denied: Authorized Security clearance required"
    },
    ANTI_RAGGING_VAULT: {
        label: "Anti-Ragging vault (confidential cases & evidence)",
        clearance: "ANTI_RAGGING",
        deniedMessage: "Access denied: Strictly confidential Anti-Ragging clearance required. General operational visibility does not grant access."
    }
};

const upper = (list) => (Array.isArray(list) ? list.map((p) => String(p).toUpperCase().trim()) : []);
const isSystemRole = (role) => SYSTEM_ROLES.includes(String(role || "").toUpperCase());

/** Resolves where a held capability comes from (for explanations). */
function capabilitySource(user, cap, ctx = {}) {
    if (upper(user.grantedPermissions).includes(cap)) return "individual grant";
    if ((ctx.delegatedPermissions || []).includes(cap)) return "active acting delegation";
    if ((ctx.rolePermissions || []).includes(cap)) return `role '${user.role}' permission matrix`;
    return "clearance";
}

/**
 * Evaluates one gate for a user. `user.permissions` must be the effective capability list
 * (authMiddleware attaches it; explainAccess computes it). Returns { allowed, via, reason }.
 */
function evaluateGate(user, gateKey, ctx = {}) {
    const gate = ACCESS_GATES[gateKey];
    if (!gate) return { allowed: false, via: null, reason: `Unknown gate '${gateKey}'` };
    if (!user) return { allowed: false, via: null, reason: "Not authenticated" };
    if (user.isActive === false) return { allowed: false, via: null, reason: "Account is deactivated" };

    if (gate.clearance === "ANTI_RAGGING") {
        const allowed = hasAntiRaggingAccess(user);
        if (allowed) return { allowed, via: "CLEARANCE", reason: user.role === "MAIN_ADMIN" ? "Main Admin has automatic Anti-Ragging access" : "Holds Anti-Ragging clearance" };
        return { allowed, via: null, reason: upper(user.revokedPermissions).includes("ANTIRAGGING:VIEW") ? "ANTIRAGGING:VIEW is explicitly revoked" : "No Anti-Ragging clearance (role and department never grant it)" };
    }
    if (gate.clearance === "SECURITY") {
        if (["MAIN_ADMIN", "INCHARGE", "HEADWARDEN"].includes(user.role)) return { allowed: true, via: "ROLE", reason: `Role '${user.role}' has automatic Security desk access` };
        if (user.role === "SECURITY" || upper(user.dashboardPermissions).includes("SECURITY")) return { allowed: true, via: "CLEARANCE", reason: "Holds Security clearance" };
        return { allowed: false, via: null, reason: "No Security clearance" };
    }

    if (user.role === "STUDENT") return { allowed: false, via: null, reason: "Students never receive staff or management access" };

    if ((gate.roles || []).includes(user.role)) {
        const portalCap = ROLE_PORTAL_CAPABILITY[user.role];
        if (portalCap && upper(user.revokedPermissions).includes(portalCap)) {
            return { allowed: false, via: null, reason: `Role baseline suspended: '${portalCap}' is individually revoked for this user` };
        }
        return { allowed: true, via: "ROLE", reason: `Role '${user.role}' has baseline access` };
    }
    if (gate.supervisorAllowed && user.isSupervisor) {
        return { allowed: true, via: "SUPERVISOR", reason: "Department supervisor" };
    }

    const effective = upper(user.permissions);
    const held = (gate.capabilities || []).find((c) => effective.includes(c));
    if (held) {
        return { allowed: true, via: "CAPABILITY", reason: `Holds '${held}' via ${capabilitySource(user, held, ctx)}` };
    }

    const needs = (gate.capabilities || []).length
        ? `role ${gate.roles.join("/")} or capability ${gate.capabilities.join(" / ")}`
        : `role ${gate.roles.join("/")} (non-delegable)`;
    return { allowed: false, via: null, reason: `Requires ${needs}` };
}

/** Express middleware factory for a gate (403 with the gate's established message). */
function requireGate(gateKey) {
    return (req, res, next) => {
        const result = evaluateGate(req.user, gateKey);
        if (result.allowed) return next();
        return res.status(req.user ? 403 : 401).json({ message: ACCESS_GATES[gateKey].deniedMessage, code: "ACCESS_GATE_DENIED", gate: gateKey });
    };
}

/**
 * Unified data scope: departments (assignment, authorized departments, acting-supervisor delegations),
 * floors/blocks (warden assignment + delegation scope), and the custom-role scope level.
 * `unrestricted` means no floor/block restriction applies.
 */
async function getUserScope(user) {
    const uid = user?._id || user?.id;
    const departments = new Set();
    const floors = new Set((user?.assignedFloors || []).map(String));
    const blocks = new Set((user?.assignedBlocks || []).map(String));
    if (user?.departmentId) departments.add(String(user.departmentId._id || user.departmentId));
    for (const d of user?.authorizedDepartments || []) departments.add(String(d._id || d));

    const delegations = [];
    if (uid) {
        // Also expires (and audits) any delegation past its end time, so stale scope never applies
        const { getActiveDelegationsForUser } = require("./delegationService");
        const active = await getActiveDelegationsForUser(uid);
        for (const d of active) {
            delegations.push(d);
            if (d.departmentId) departments.add(String(d.departmentId._id || d.departmentId));
            (d.floorScope || []).forEach((f) => floors.add(String(f)));
            (d.blockScope || []).forEach((b) => blocks.add(String(b)));
        }
    }

    let level = "INSTITUTION";
    if (user?.role && !isSystemRole(user.role)) {
        const RolePermission = require("../models/RolePermission");
        const record = await RolePermission.findOne({ role: String(user.role).toUpperCase() }, "scope").lean();
        level = record?.scope || "INSTITUTION";
    }

    return {
        level,
        departments: [...departments],
        floors: [...floors],
        blocks: [...blocks],
        unrestricted: floors.size === 0 && blocks.size === 0,
        delegations
    };
}

/** True if a room number falls inside the floor/block scope (unrestricted scopes match everything). */
function roomInScope(scope, doorNumber) {
    if (!scope || scope.unrestricted) return true;
    const door = String(doorNumber || "").trim().toUpperCase();
    return [...scope.floors, ...scope.blocks].some((p) => door.startsWith(String(p).trim().toUpperCase()));
}

/** Full access explanation for Main Admin's "Explain Access" diagnostic. */
async function explainAccess(userId, capability = null) {
    const { User } = require("../models/User");
    const RolePermission = require("../models/RolePermission");
    const { getEffectivePermissions, DEFAULT_ROLE_PERMISSIONS } = require("./permissionService");

    const user = await User.findById(userId).select("-password -refreshTokenHash").lean();
    if (!user) return null;

    const roleRecord = await RolePermission.findOne({ role: String(user.role).toUpperCase() }).lean();
    const rolePermissions = upper(roleRecord?.permissions || DEFAULT_ROLE_PERMISSIONS[user.role] || []);
    const effective = await getEffectivePermissions(user);
    const scope = await getUserScope(user);
    const delegatedPermissions = upper(scope.delegations.flatMap((d) => d.delegatedPermissions || []));
    const subject = { ...user, permissions: effective };
    const ctx = { rolePermissions, delegatedPermissions };

    const gates = Object.entries(ACCESS_GATES).map(([key, gate]) => ({
        key,
        label: gate.label,
        delegable: Boolean(gate.capabilities?.length),
        ...evaluateGate(subject, key, ctx)
    }));

    let capabilityCheck = null;
    if (capability) {
        const cap = String(capability).toUpperCase().trim();
        const trail = [];
        trail.push(rolePermissions.includes(cap) ? `Role '${user.role}' matrix includes ${cap}` : `Role '${user.role}' matrix does not include ${cap}`);
        if (upper(user.grantedPermissions).includes(cap)) trail.push(`Individually granted ${cap}`);
        if (delegatedPermissions.includes(cap)) trail.push(`Active delegation grants ${cap}`);
        if (upper(user.revokedPermissions).includes(cap)) trail.push(`Individually revoked ${cap} (revocations always win)`);
        if (user.role === "STUDENT" && !STUDENT_ALLOWED_CAPABILITIES.includes(cap)) trail.push("Students can never hold staff capabilities");
        const allowed = user.role === "MAIN_ADMIN" ? !upper(user.revokedPermissions).includes(cap) : effective.includes(cap);
        if (user.role === "MAIN_ADMIN") trail.push("Main Admin holds every capability unless individually revoked");
        capabilityCheck = { capability: cap, allowed, trail };
    }

    return {
        user: {
            id: user._id,
            name: user.name || user.fullName,
            email: user.email,
            role: user.role,
            isSystemRole: isSystemRole(user.role),
            isActive: user.isActive !== false,
            isSupervisor: Boolean(user.isSupervisor)
        },
        permissions: {
            roleSource: roleRecord ? "CONFIGURED" : "DEFAULT",
            rolePermissions,
            clearances: upper(user.dashboardPermissions).filter((p) => ["SECURITY", "ANTI_RAGGING", "WIFI_INCHARGE"].includes(p)),
            granted: upper(user.grantedPermissions),
            revoked: upper(user.revokedPermissions),
            delegations: scope.delegations.map((d) => ({
                id: d._id,
                responsibility: d.responsibility,
                endsAt: d.endsAt,
                delegatedPermissions: d.delegatedPermissions || [],
                floorScope: d.floorScope || [],
                blockScope: d.blockScope || []
            })),
            effective
        },
        scope: { level: scope.level, departments: scope.departments, floors: scope.floors, blocks: scope.blocks, unrestricted: scope.unrestricted },
        gates,
        capabilityCheck
    };
}

module.exports = {
    SYSTEM_ROLES,
    ELEVATED,
    ROLE_PORTAL_CAPABILITY,
    STUDENT_ALLOWED_CAPABILITIES,
    ACCESS_GATES,
    isSystemRole,
    evaluateGate,
    requireGate,
    getUserScope,
    roomInScope,
    explainAccess
};
