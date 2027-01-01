/**
 * Category intake and workflow checks. Empty config keeps today's complaint behaviour.
 */
const FIELD_TYPES = ["text", "number", "select"];

function validateIntakeConfig(intakeSchema, workflow) {
    const errors = [];
    if (intakeSchema !== undefined) {
        if (!Array.isArray(intakeSchema)) errors.push("intakeSchema must be an array.");
        else if (intakeSchema.length > 12) errors.push("intakeSchema is limited to 12 fields.");
        else {
            const keys = new Set();
            intakeSchema.forEach((field, i) => {
                const key = String(field?.key || "").trim();
                if (!/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/.test(key)) errors.push(`intakeSchema[${i}].key must be a short identifier.`);
                else if (keys.has(key)) errors.push(`intakeSchema key '${key}' is duplicated.`);
                else keys.add(key);
                if (!FIELD_TYPES.includes(field?.type)) errors.push(`intakeSchema[${i}].type must be one of: ${FIELD_TYPES.join(", ")}.`);
                if (field?.type === "select" && (!Array.isArray(field.options) || !field.options.length)) {
                    errors.push(`intakeSchema[${i}].options are required for a select field.`);
                }
            });
        }
    }
    if (workflow !== undefined) {
        if (!workflow || typeof workflow !== "object") errors.push("workflow must be an object.");
        else {
            for (const flag of ["requireAfterPhoto", "requireStudentConfirmation"]) {
                if (workflow[flag] !== undefined && typeof workflow[flag] !== "boolean") errors.push(`workflow.${flag} must be true or false.`);
            }
            if (workflow.autoCloseDays !== undefined && workflow.autoCloseDays !== null) {
                const days = Number(workflow.autoCloseDays);
                if (!Number.isInteger(days) || days < 1 || days > 90) errors.push("workflow.autoCloseDays must be a whole number from 1 to 90.");
            }
            if (workflow.reopenLimit !== undefined && workflow.reopenLimit !== null) {
                const limit = Number(workflow.reopenLimit);
                if (!Number.isInteger(limit) || limit < 0 || limit > 10) errors.push("workflow.reopenLimit must be a whole number from 0 to 10.");
            }
            if (workflow.subStatuses !== undefined) {
                if (!Array.isArray(workflow.subStatuses) || workflow.subStatuses.length > 8) errors.push("workflow.subStatuses is limited to 8 labels.");
            }
        }
    }
    return errors;
}

function parseCustomFields(raw) {
    if (raw === undefined || raw === null || raw === "") return {};
    if (typeof raw === "string") {
        try { return JSON.parse(raw); } catch (_) { return null; }
    }
    return typeof raw === "object" ? raw : null;
}

/** Returns cleaned string values, or { error, code }. */
function validateSubmission({ intakeSchema, customFields }) {
    const fields = Array.isArray(intakeSchema) ? intakeSchema : [];
    if (customFields === null) return { error: "customFields must be a JSON object.", code: "INTAKE_INVALID" };
    const source = customFields || {};
    const cleaned = {};
    for (const field of fields) {
        const raw = source[field.key];
        const value = raw === undefined || raw === null ? "" : String(raw).trim();
        if (field.required && !value) return { error: `${field.label || field.key} is required.`, code: "INTAKE_INVALID" };
        if (!value) continue;
        if (field.type === "number" && !Number.isFinite(Number(value))) {
            return { error: `${field.label || field.key} must be a number.`, code: "INTAKE_INVALID" };
        }
        if (field.type === "select" && !(field.options || []).map(String).includes(value)) {
            return { error: `${field.label || field.key} must be one of the listed options.`, code: "INTAKE_INVALID" };
        }
        if (value.length > 500) return { error: `${field.label || field.key} is too long.`, code: "INTAKE_INVALID" };
        cleaned[field.key] = value;
    }
    return { cleaned };
}

function snapshotFromCategory(category) {
    const workflow = category?.workflow || {};
    return {
        requireAfterPhoto: Boolean(workflow.requireAfterPhoto),
        requiresStudentConfirmation: workflow.requireStudentConfirmation !== false,
        reopenLimit: workflow.reopenLimit === 0 || workflow.reopenLimit ? Number(workflow.reopenLimit) : null,
        subStatuses: Array.isArray(workflow.subStatuses) ? workflow.subStatuses.map((s) => String(s).trim()).filter(Boolean) : []
    };
}

module.exports = {
    FIELD_TYPES,
    validateIntakeConfig,
    parseCustomFields,
    validateSubmission,
    snapshotFromCategory
};
