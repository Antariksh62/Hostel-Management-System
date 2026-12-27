/**
 * Escapes RegExp metacharacters so user-supplied search strings cannot trigger
 * ReDoS or unintended regular-expression pattern matching in MongoDB $regex queries.
 */
function escapeRegex(value) {
    if (value === null || value === undefined) return "";
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const PROTOTYPE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Checks whether an input payload contains MongoDB operator keys ($-prefixed)
 * or prototype-pollution keys anywhere in nested objects/arrays.
 *
 * Note: Object.keys() does not return "__proto__" in V8 for parsed JSON objects
 * unless Object.prototype properties are checked with Object.prototype.hasOwnProperty,
 * so we iterate Object.getOwnPropertyNames(obj) when inspecting plain objects.
 */
function hasDangerousMongoKeys(value, depth = 0) {
    if (!value || typeof value !== "object" || depth > 12) return false;
    if (Array.isArray(value)) {
        return value.some((item) => hasDangerousMongoKeys(item, depth + 1));
    }
    const keys = Object.getOwnPropertyNames(value);
    for (const key of keys) {
        if (key.startsWith("$") || /\[\$/.test(key) || PROTOTYPE_KEYS.has(key)) {
            return true;
        }
        if (hasDangerousMongoKeys(value[key], depth + 1)) {
            return true;
        }
    }
    return false;
}

/**
 * Express middleware that rejects MongoDB $-operator injection and prototype
 * pollution keys in req.body, req.query, and req.params.
 */
function nosqlSanitizerMiddleware(req, res, next) {
    if (
        hasDangerousMongoKeys(req.body) ||
        hasDangerousMongoKeys(req.query) ||
        hasDangerousMongoKeys(req.params)
    ) {
        return res.status(400).json({
            message: "Invalid request payload: prohibited query or operator key detected.",
            code: "INVALID_INPUT_OPERATOR"
        });
    }
    next();
}

module.exports = {
    escapeRegex,
    hasDangerousMongoKeys,
    nosqlSanitizerMiddleware
};
