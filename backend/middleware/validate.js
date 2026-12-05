const Joi = require("joi");
const fs = require("fs");

// ─── Middleware factory ────────────────────────────────────────────────────────
// Validates req.body against the given Joi schema.
// abortEarly: false → returns ALL validation errors at once.
// stripUnknown: true → silently removes unexpected fields.
const validate = (schema) => (req, res, next) => {
    const { error, value } = schema.validate(req.body, {
        abortEarly: false,
        stripUnknown: true
    });
    if (error) {
        // Automatically cleanup any temporary files uploaded via Multer before validation failed
        if (req.files) {
            const files = [
                ...(req.files.images || []),
                ...(req.files.video || []),
                req.file
            ].filter(Boolean);
            for (const f of files) {
                try {
                    if (f.path && fs.existsSync(f.path)) fs.unlinkSync(f.path);
                } catch (_) { }
            }
        }
        const message = error.details.map((d) => d.message).join("; ");
        return res.status(400).json({ message });
    }
    req.body = value; // use the cleaned/coerced value
    next();
};

// ─── Schemas ──────────────────────────────────────────────────────────────────

const schemas = {
    sendOTP: Joi.object({
        email: Joi.string().email({ tlds: { allow: false } }).lowercase().trim().required()
    }),

    verifyOTP: Joi.object({
        email: Joi.string().email({ tlds: { allow: false } }).lowercase().trim().required(),
        otp: Joi.string().length(6).pattern(/^\d+$/).required()
            .messages({ "string.pattern.base": "OTP must be a 6-digit number" })
    }),

    login: Joi.object({
        email: Joi.string().email({ tlds: { allow: false } }).required(),
        password: Joi.string().min(6).required()
    }),

    register: Joi.object({
        name: Joi.string().trim().min(2).max(50).required(),
        email: Joi.string().email({ tlds: { allow: false } }).required(),
        password: Joi.string().min(6).required(),
        role: Joi.string().valid("WARDEN", "STAFF").required()
            .messages({ "any.only": "Role must be WARDEN or STAFF. Students register via OTP." })
    }),

    createComplaint: Joi.object({
        title: Joi.string().trim().min(3).max(100).required(),
        description: Joi.string().trim().allow("", null).default(""),
        category: Joi.string().trim().max(100).default("Other"),
        departmentId: Joi.string().trim().allow(null, "").optional(),
        department: Joi.string().trim().allow(null, "").optional(),
        departmentCode: Joi.string().trim().allow(null, "").optional(),
        departmentName: Joi.string().trim().allow(null, "").optional(),
        quickCategory: Joi.string().valid("NO_WATER_SUPPLY", "NO_ELECTRICITY", "WIFI_NOT_WORKING").allow(null).optional(),
        doorNumber: Joi.string().trim().allow("", null).optional(),
        parentComplaintId: Joi.string().trim().allow(null, "").optional(),
        idempotencyKey: Joi.string().trim().max(128).allow(null, "").optional(),
        customFields: Joi.alternatives().try(Joi.object().unknown(true), Joi.string().max(4000)).optional()
    }),

    completeProfile: Joi.object({
        fullName: Joi.string().trim().min(2).max(80).required(),
        rollNumber: Joi.string().trim().min(1).max(30).allow("", null).optional(),
        classDiv: Joi.string().trim().allow("", null).optional(),
        year: Joi.string().valid("FY", "SY", "TY", "OTHER").allow("", null).optional(),
        branch: Joi.string().trim().allow("", null).optional(),
        doorNumber: Joi.string().trim().allow("", null).optional(),
        mobileNumber: Joi.string().trim().pattern(/^[6-9]\d{9}$/).required()
            .messages({
                "any.required": "Valid 10-digit mobile number is required",
                "string.empty": "Valid 10-digit mobile number is required",
                "string.pattern.base": "Please provide a valid 10-digit mobile number"
            })
    })
};

module.exports = { validate, schemas };
