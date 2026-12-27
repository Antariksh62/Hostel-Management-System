const Joi = require("joi");
const fs = require("fs");
const mongoose = require("mongoose");
const { hasDangerousMongoKeys } = require("../utils/sanitize");

// ─── Middleware factory ────────────────────────────────────────────────────────
// Validates req.body against the given Joi schema.
// abortEarly: false → returns ALL validation errors at once.
// stripUnknown: true → silently removes unexpected fields.
const validate = (schema) => (req, res, next) => {
    if (hasDangerousMongoKeys(req.body)) {
        return res.status(400).json({
            message: "Invalid request payload: prohibited query or operator key detected.",
            code: "INVALID_INPUT_OPERATOR"
        });
    }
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

const validateObjectId = (...paramNames) => (req, res, next) => {
    const names = paramNames.length > 0 ? paramNames : ["id"];
    for (const name of names) {
        const val = req.params?.[name];
        if (val !== undefined && !mongoose.Types.ObjectId.isValid(val)) {
            return res.status(400).json({
                message: `Invalid ${name} identifier format`,
                code: "INVALID_OBJECT_ID"
            });
        }
    }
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
        description: Joi.string().trim().max(4000).allow("", null).default(""),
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

    updateStudentInfo: Joi.object({
        rollNumber: Joi.string().trim().min(1).max(30).allow("", null).optional(),
        classDiv: Joi.string().trim().max(30).allow("", null).optional(),
        year: Joi.string().valid("FY", "SY", "TY", "OTHER").allow("", null).optional(),
        branch: Joi.string().trim().max(30).allow("", null).optional(),
        doorNumber: Joi.string().trim().max(20).allow("", null).optional(),
        mobileNumber: Joi.string().trim().pattern(/^[6-9]\d{9}$/).optional()
            .messages({ "string.pattern.base": "Please provide a valid 10-digit mobile number" })
    }),

    updateComplaintStatus: Joi.object({
        status: Joi.string().valid("Pending", "In Progress", "Resolved", "Reopened").required(),
        resolutionNote: Joi.string().trim().max(1000).allow("", null).optional(),
        expectedVersion: Joi.number().integer().min(0).optional(),
        version: Joi.number().integer().min(0).optional(),
        completionPhoto: Joi.string().trim().max(500).allow("", null).optional(),
        subStatus: Joi.string().trim().max(120).allow("", null).optional()
    }),

    assignComplaint: Joi.object({
        staffId: Joi.string().trim().required(),
        reason: Joi.string().trim().max(500).allow("", null).optional(),
        allowReassign: Joi.boolean().optional(),
        expectedVersion: Joi.number().integer().min(0).optional(),
        version: Joi.number().integer().min(0).optional()
    }),

    reassignComplaint: Joi.object({
        newStaffId: Joi.string().trim().allow(null, "").optional(),
        reason: Joi.string().trim().min(1).max(500).required(),
        expectedVersion: Joi.number().integer().min(0).optional(),
        version: Joi.number().integer().min(0).optional()
    }),

    reopenComplaint: Joi.object({
        reason: Joi.string().trim().max(1000).allow("", null).optional(),
        expectedVersion: Joi.number().integer().min(0).optional(),
        version: Joi.number().integer().min(0).optional()
    }),

    updateComplaintPriority: Joi.object({
        priority: Joi.string().trim().max(40).required(),
        reason: Joi.string().trim().max(500).allow("", null).optional()
    }),

    reportSecurityIncident: Joi.object({
        title: Joi.string().trim().min(2).max(200).required(),
        description: Joi.string().trim().max(4000).allow("", null).optional(),
        location: Joi.string().trim().min(1).max(200).required(),
        severity: Joi.string().valid("LOW", "MEDIUM", "HIGH", "CRITICAL").default("MEDIUM"),
        assignedTo: Joi.string().trim().allow(null, "").optional()
    }),

    updateSecurityIncidentStatus: Joi.object({
        status: Joi.string().trim().min(2).max(60).required(),
        note: Joi.string().trim().max(1000).allow("", null).optional(),
        resolutionSummary: Joi.string().trim().max(2000).allow("", null).optional()
    }),

    addNote: Joi.object({
        note: Joi.string().trim().min(1).max(2000).required(),
        attachments: Joi.array().items(Joi.string().trim().max(500)).max(10).optional()
    }),

    createRoom: Joi.object({
        roomNumber: Joi.string().trim().min(1).max(20).required(),
        capacity: Joi.number().integer().min(1).max(10).optional()
    }),

    allocateRoom: Joi.object({
        name: Joi.string().trim().min(1).max(120).required(),
        room: Joi.string().trim().min(1).max(20).required()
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

module.exports = { validate, validateObjectId, schemas };
