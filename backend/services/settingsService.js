const Joi = require("joi");
const InstitutionalSettings = require("../models/InstitutionalSettings");
const AuditLog = require("../models/AuditLog");

const ALLOWED_RECIPIENT_ROLES = [
    "MAIN_ADMIN", "HEADWARDEN", "WARDEN", "INCHARGE", "WIFI_INCHARGE", "SECURITY", "ANTI_RAGGING"
];

const settingsUpdateSchema = Joi.object({
    allowedStudentDomains: Joi.array().items(
        Joi.string().trim().lowercase().pattern(/^[a-z0-9.-]+\.[a-z]{2,}$/)
    ).min(1),
    otpExpiryMinutes: Joi.number().integer().min(1).max(60),
    otpMaxAttempts: Joi.number().integer().min(1).max(20),
    otpResendCooldownSeconds: Joi.number().integer().min(1).max(300),
    complaintArchiveAgeDays: Joi.number().integer().min(30).max(3650),
    overdueAckMinutes: Joi.number().integer().min(15).max(1440),
    overdueResolutionHours: Joi.number().integer().min(1).max(720),
    escalationReIntervalMinutes: Joi.number().integer().min(15).max(2880),
    outageWindowMinutes: Joi.number().integer().min(1).max(120),
    outageDistinctRoomsThreshold: Joi.number().integer().min(2).max(50),
    outageAutoMergeUnlinked: Joi.boolean(),
    approvedNotificationRecipients: Joi.object({
        escalationRoles: Joi.array().items(Joi.string().valid(...ALLOWED_RECIPIENT_ROLES)).min(1),
        outageRoles: Joi.array().items(Joi.string().valid(...ALLOWED_RECIPIENT_ROLES)).min(1),
        emergencyRoles: Joi.array().items(Joi.string().valid(...ALLOWED_RECIPIENT_ROLES)).min(1),
        criticalExternalEmailEnabled: Joi.boolean(),
        criticalExternalSmsEnabled: Joi.boolean(),
        criticalExternalProvider: Joi.string().trim().max(64).allow("")
    }),
    dataRetentionPolicy: Joi.object({
        residentArchiveHoldDays: Joi.number().integer().min(90).max(3650),
        complaintRetentionDays: Joi.number().integer().min(90).max(3650),
        auditRetentionDays: Joi.number().integer().min(365).max(3650),
        autoDeleteEnabled: Joi.boolean().valid(false) // Safety guard: automatic deletion requires explicit institutional approval and is disabled
    }),
    operationalCalendar: Joi.object({
        workingDays: Joi.array().items(Joi.number().integer().min(0).max(6)).min(1),
        startMinutes: Joi.number().integer().min(0).max(1439),
        endMinutes: Joi.number().integer().min(1).max(1440),
        holidays: Joi.array().items(Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/)).max(366)
    }),
    reason: Joi.string().trim().min(3).max(500).required()
}).unknown(false);

/**
 * Ensures the singleton InstitutionalSettings document exists without overwriting admin values.
 */
async function getSettings() {
    let doc = await InstitutionalSettings.findOne({ key: "DEFAULT" }).lean();
    if (!doc) {
        await InstitutionalSettings.updateOne(
            { key: "DEFAULT" },
            { $setOnInsert: { key: "DEFAULT" } },
            { upsert: true }
        );
        doc = await InstitutionalSettings.findOne({ key: "DEFAULT" }).lean();
    }
    return doc;
}

/**
 * Validates and persists updates to InstitutionalSettings with mandatory change reason and AuditLog.
 */
async function updateSettings(rawBody, actorUser) {
    // Reject any attempt to pass secret keys through settings API
    const forbiddenKeys = ["jwtSecret", "JWT_SECRET", "JWT_REFRESH_SECRET", "EMAIL_PASS", "MONGO_URI", "apiKey", "secret"];
    for (const k of forbiddenKeys) {
        if (k in (rawBody || {})) {
            const err = new Error(`Security secrets cannot be configured via settings interface: ${k}`);
            err.statusCode = 400;
            throw err;
        }
    }

    const { error, value } = settingsUpdateSchema.validate(rawBody, { abortEarly: false });
    if (error) {
        const err = new Error(error.details.map(d => d.message).join("; "));
        err.statusCode = 400;
        err.code = "INVALID_INSTITUTIONAL_SETTINGS";
        throw err;
    }

    const { reason, ...updates } = value;

    // Lockout safeguard: MAIN_ADMIN must always remain in escalation/emergency recipients
    if (updates.approvedNotificationRecipients?.escalationRoles && !updates.approvedNotificationRecipients.escalationRoles.includes("MAIN_ADMIN")) {
        const err = new Error("MAIN_ADMIN cannot be removed from escalation notification recipients.");
        err.statusCode = 400;
        throw err;
    }
    if (updates.approvedNotificationRecipients?.emergencyRoles && !updates.approvedNotificationRecipients.emergencyRoles.includes("MAIN_ADMIN")) {
        const err = new Error("MAIN_ADMIN cannot be removed from emergency notification recipients.");
        err.statusCode = 400;
        throw err;
    }

    const current = await getSettings();
    const setPayload = {
        updatedBy: actorUser.id || actorUser._id,
        lastChangeReason: reason
    };

    for (const [k, v] of Object.entries(updates)) {
        if (k === "approvedNotificationRecipients" || k === "dataRetentionPolicy" || k === "operationalCalendar") {
            setPayload[k] = { ...(current[k] || {}), ...v };
        } else {
            setPayload[k] = v;
        }
    }

    const updated = await InstitutionalSettings.findOneAndUpdate(
        { key: "DEFAULT" },
        { $set: setPayload },
        { returnDocument: "after", upsert: true }
    ).lean();

    await AuditLog.create({
        action: "INSTITUTIONAL_SETTINGS_UPDATED",
        performedBy: {
            id: actorUser.id || actorUser._id,
            name: actorUser.name || "Main Admin",
            role: actorUser.role,
            email: actorUser.email || ""
        },
        target: {
            id: updated._id,
            model: "InstitutionalSettings",
            identifier: "DEFAULT"
        },
        details: {
            reason,
            changedFields: Object.keys(updates)
        }
    });

    return updated;
}

module.exports = {
    getSettings,
    updateSettings
};
