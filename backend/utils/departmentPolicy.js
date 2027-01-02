/**
 * Department behaviour flags, policy validation (code-owned limits) and config diffs.
 * Main Admin composes department behaviour from these flags instead of hardcoded department codes.
 */
const BALANCING_STRATEGIES = ["LEAST_ACTIVE_LOAD", "LOWEST_WORKLOAD", "ROUND_ROBIN", "PRIORITY_AWARE", "MANUAL_FALLBACK", "MANUAL_TRIAGE", "SHIFT_AWARE", "SKILL_WEIGHTED"];

const DEFAULT_FLAGS = Object.freeze({
    confidential: false,       // Anti-Ragging style isolation: only cleared users see complaints
    securityDesk: false,       // Routed to SECURITY-cleared staff, treated as safety-sensitive
    networkService: false,     // Wi-Fi style queue handled by WIFI_INCHARGE
    requiresRoom: true,        // Student must have a registered room to file
    allowsNonResidents: false, // Non-resident institutional students may file
    anonymousAllowed: false    // Reporter identity may be withheld
});
const FLAG_KEYS = Object.keys(DEFAULT_FLAGS);

/** Initial flags for the seeded system departments (applied once by the bootstrap migration). */
const SYSTEM_DEPARTMENT_FLAGS = {
    ANTI_RAGGING: { confidential: true, requiresRoom: false, allowsNonResidents: true, anonymousAllowed: true },
    SECURITY: { securityDesk: true, requiresRoom: false, allowsNonResidents: true },
    WIFI: { networkService: true }
};

const toPlain = (v) => (v && typeof v.toObject === "function" ? v.toObject() : v);

/** Effective flags for a department. Anti-Ragging confidentiality is a code-level invariant and can never be off. */
function getDepartmentFlags(dept) {
    if (!dept) return { ...DEFAULT_FLAGS };
    const stored = toPlain(dept.flags) || SYSTEM_DEPARTMENT_FLAGS[dept.code] || {};
    const flags = { ...DEFAULT_FLAGS };
    for (const k of FLAG_KEYS) if (typeof stored[k] === "boolean") flags[k] = stored[k];
    if (dept.code === "ANTI_RAGGING") flags.confidential = true;
    return flags;
}

function getComplaintTransferPolicy(complaint, targetFlags) {
    const confidential = Boolean(complaint.isConfidential || complaint.isAntiRagging);
    if (targetFlags.confidential !== confidential) {
        return {
            error: {
                message: confidential
                    ? "Confidential Anti-Ragging reports cannot be transferred to a regular department."
                    : "Confidential departments require confidential intake and cannot receive ordinary complaints.",
                code: "CONFIDENTIAL_TRANSFER_BLOCKED"
            }
        };
    }
    return { isSecurity: confidential ? undefined : Boolean(targetFlags.securityDesk) };
}

/** IDs of every department whose complaints fall under the confidentiality barrier. */
async function getConfidentialDepartmentIds() {
    const Department = require("../models/Department");
    const depts = await Department.find({ $or: [{ code: "ANTI_RAGGING" }, { "flags.confidential": true }] }, "_id").lean();
    return depts.map((d) => d._id);
}

const isNum = (v) => v !== null && v !== "" && Number.isFinite(Number(v));

function checkRange(errors, label, value, min, max) {
    if (value === undefined) return;
    if (!isNum(value) || Number(value) < min || Number(value) > max) {
        errors.push(`${label} must be a number between ${min} and ${max}.`);
    }
}

/**
 * Validates incoming (partial) policy updates against code-owned safety limits.
 * `current` is the department's existing config so cross-field rules use the merged result.
 */
const CHAIN_CONDITIONS = ["UNACKNOWLEDGED", "UNSTARTED", "UNRESOLVED", "REOPENED"];
const CHAIN_ACTIONS = ["NOTIFY", "REASSIGN", "RAISE_PRIORITY"];

function validateDepartmentPolicy({ workloadPolicy, escalationPolicy, flags, escalationChain, routingRules, businessHoursSla } = {}, current = {}) {
    const errors = [];

    if (workloadPolicy !== undefined) {
        if (typeof workloadPolicy !== "object" || workloadPolicy === null) errors.push("workloadPolicy must be an object.");
        else {
            const wp = workloadPolicy;
            checkRange(errors, "maxActiveJobsPerEmployee", wp.maxActiveJobsPerEmployee, 1, 100);
            checkRange(errors, "weightPending", wp.weightPending, 0, 10);
            checkRange(errors, "weightOverdue", wp.weightOverdue, 0, 10);
            checkRange(errors, "workloadPolicy.ackDeadlineMinutes", wp.ackDeadlineMinutes, 5, 1440);
            if (wp.balancingStrategy !== undefined && !BALANCING_STRATEGIES.includes(wp.balancingStrategy)) {
                errors.push(`balancingStrategy must be one of: ${BALANCING_STRATEGIES.join(", ")}.`);
            }
            for (const key of ["autoAssignIndividual", "autoReassignOnAckTimeout"]) {
                if (wp[key] !== undefined && typeof wp[key] !== "boolean") errors.push(`${key} must be true or false.`);
            }
            if (wp.slaMinutes !== undefined) {
                for (const tier of ["emergency", "high", "normal", "low"]) {
                    checkRange(errors, `slaMinutes.${tier}`, wp.slaMinutes?.[tier], 15, 43200);
                }
            }
        }
    }

    if (escalationPolicy !== undefined) {
        if (typeof escalationPolicy !== "object" || escalationPolicy === null) errors.push("escalationPolicy must be an object.");
        else {
            const ep = escalationPolicy;
            checkRange(errors, "unresolvedThresholdHours", ep.unresolvedThresholdHours, 1, 720);
            checkRange(errors, "ackDeadlineMinutes", ep.ackDeadlineMinutes, 5, 1440);
            checkRange(errors, "startDeadlineMinutes", ep.startDeadlineMinutes, 5, 2880);
            checkRange(errors, "resolveDeadlineMinutes", ep.resolveDeadlineMinutes, 15, 43200);
            checkRange(errors, "reEscalationIntervalMinutes", ep.reEscalationIntervalMinutes, 15, 2880);
            if (ep.priorityThresholdsHours !== undefined) {
                const merged = { ...(toPlain(current.escalationPolicy)?.priorityThresholdsHours || {}), ...ep.priorityThresholdsHours };
                for (const tier of ["emergency", "high", "normal", "low"]) {
                    checkRange(errors, `priorityThresholdsHours.${tier}`, ep.priorityThresholdsHours?.[tier], 0.5, 720);
                }
                const order = ["emergency", "high", "normal", "low"].map((t) => merged[t]).filter(isNum).map(Number);
                if (order.some((v, i) => i > 0 && v < order[i - 1])) {
                    errors.push("priorityThresholdsHours must satisfy emergency ≤ high ≤ normal ≤ low.");
                }
            }
        }
    }

    if (businessHoursSla !== undefined && typeof businessHoursSla !== "boolean") {
        errors.push("businessHoursSla must be true or false.");
    }

    if (escalationChain !== undefined) {
        if (!Array.isArray(escalationChain)) errors.push("escalationChain must be an array.");
        else if (escalationChain.length > 8) errors.push("escalationChain is limited to 8 levels.");
        else escalationChain.forEach((level, i) => {
            if (!level || typeof level !== "object") { errors.push(`escalationChain[${i}] must be an object.`); return; }
            if (level.afterMinutes === undefined) errors.push(`escalationChain[${i}].afterMinutes is required.`);
            checkRange(errors, `escalationChain[${i}].afterMinutes`, level.afterMinutes, 5, 10080);
            if (!CHAIN_CONDITIONS.includes(level.condition)) errors.push(`escalationChain[${i}].condition must be one of: ${CHAIN_CONDITIONS.join(", ")}.`);
            const actions = Array.isArray(level.actions) ? level.actions : [];
            if (!actions.length || actions.some((a) => !CHAIN_ACTIONS.includes(a))) {
                errors.push(`escalationChain[${i}].actions must be a non-empty subset of: ${CHAIN_ACTIONS.join(", ")}.`);
            }
        });
    }

    if (routingRules !== undefined) {
        if (!Array.isArray(routingRules)) errors.push("routingRules must be an array.");
        else if (routingRules.length > 30) errors.push("routingRules is limited to 30 rules.");
        else routingRules.forEach((rule, i) => {
            if (!rule || typeof rule !== "object") errors.push(`routingRules[${i}] must be an object.`);
            else if (!rule.assignTo) errors.push(`routingRules[${i}].assignTo is required.`);
        });
    }

    if (flags !== undefined) {
        if (typeof flags !== "object" || flags === null) errors.push("flags must be an object.");
        else {
            for (const [k, v] of Object.entries(flags)) {
                if (!FLAG_KEYS.includes(k)) errors.push(`Unknown department flag '${k}'.`);
                else if (typeof v !== "boolean") errors.push(`flags.${k} must be true or false.`);
            }
            if (getDepartmentFlags(current).confidential && flags.confidential === false) {
                errors.push("Confidentiality cannot be turned off for a confidential department (Anti-Ragging protection is irreversible).");
            }
        }
    }

    return errors;
}

/** Flattens two config snapshots and returns [{ path, before, after }] for every changed leaf. */
function diffConfig(before = {}, after = {}) {
    const flat = (obj, prefix = "", out = {}) => {
        const plain = toPlain(obj);
        if (plain && typeof plain === "object" && !Array.isArray(plain) && !(plain instanceof Date)) {
            for (const [k, v] of Object.entries(plain)) flat(v, prefix ? `${prefix}.${k}` : k, out);
        } else {
            out[prefix] = plain === undefined ? null : JSON.parse(JSON.stringify(plain ?? null));
        }
        return out;
    };
    const a = flat(before);
    const b = flat(after);
    const changes = [];
    for (const path of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (JSON.stringify(a[path] ?? null) !== JSON.stringify(b[path] ?? null)) {
            changes.push({ path, before: a[path] ?? null, after: b[path] ?? null });
        }
    }
    return changes;
}

module.exports = {
    BALANCING_STRATEGIES,
    DEFAULT_FLAGS,
    FLAG_KEYS,
    SYSTEM_DEPARTMENT_FLAGS,
    getDepartmentFlags,
    getComplaintTransferPolicy,
    getConfidentialDepartmentIds,
    validateDepartmentPolicy,
    diffConfig
};
