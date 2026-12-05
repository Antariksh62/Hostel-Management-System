const mongoose = require("mongoose");

const InstitutionalSettingsSchema = new mongoose.Schema({
    key: {
        type: String,
        default: "DEFAULT",
        unique: true,
        immutable: true
    },
    // Student eligibility & OTP authentication rules
    allowedStudentDomains: {
        type: [String],
        default: ["ms.pict.edu"]
    },
    otpExpiryMinutes: {
        type: Number,
        default: 10,
        min: 1,
        max: 60
    },
    otpMaxAttempts: {
        type: Number,
        default: 5,
        min: 1,
        max: 20
    },
    otpResendCooldownSeconds: {
        type: Number,
        default: process.env.NODE_ENV === "production" ? 60 : 2,
        min: 1,
        max: 300
    },

    // Complaint lifecycle, SLA & overdue defaults
    complaintArchiveAgeDays: {
        type: Number,
        default: 365,
        min: 30,
        max: 3650
    },
    overdueAckMinutes: {
        type: Number,
        default: 120,
        min: 15,
        max: 1440
    },
    overdueResolutionHours: {
        type: Number,
        default: 48,
        min: 1,
        max: 720
    },
    escalationReIntervalMinutes: {
        type: Number,
        default: 360,
        min: 15,
        max: 2880
    },

    // Outage / shared incident detection thresholds
    outageWindowMinutes: {
        type: Number,
        default: 10,
        min: 1,
        max: 120
    },
    outageDistinctRoomsThreshold: {
        type: Number,
        default: 5,
        min: 2,
        max: 50
    },
    outageAutoMergeUnlinked: {
        type: Boolean,
        default: false
    },

    // Approved notification & emergency escalation recipients (no secrets!)
    approvedNotificationRecipients: {
        escalationRoles: {
            type: [String],
            default: ["MAIN_ADMIN", "INCHARGE", "HEADWARDEN", "WARDEN"]
        },
        outageRoles: {
            type: [String],
            default: ["MAIN_ADMIN", "INCHARGE", "HEADWARDEN", "WARDEN"]
        },
        emergencyRoles: {
            type: [String],
            default: ["MAIN_ADMIN", "INCHARGE", "HEADWARDEN", "SECURITY"]
        },
        criticalExternalEmailEnabled: {
            type: Boolean,
            default: false
        },
        criticalExternalSmsEnabled: {
            type: Boolean,
            default: false
        },
        criticalExternalProvider: {
            type: String,
            default: "NONE"
        }
    },

    // Data protection & retention (controlled archival only — never auto-delete)
    dataRetentionPolicy: {
        residentArchiveHoldDays: {
            type: Number,
            default: 1095,
            min: 90,
            max: 3650
        },
        complaintRetentionDays: {
            type: Number,
            default: 1095,
            min: 90,
            max: 3650
        },
        auditRetentionDays: {
            type: Number,
            default: 1825,
            min: 365,
            max: 3650
        },
        autoDeleteEnabled: {
            type: Boolean,
            default: false
        }
    },

    operationalCalendar: {
        workingDays: { type: [Number], default: [1, 2, 3, 4, 5, 6] },
        startMinutes: { type: Number, default: 540 },
        endMinutes: { type: Number, default: 1080 },
        holidays: { type: [String], default: [] }
    },

    updatedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    },
    lastChangeReason: {
        type: String,
        default: ""
    }
}, { timestamps: true });

module.exports = mongoose.model("InstitutionalSettings", InstitutionalSettingsSchema);
