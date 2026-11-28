const mongoose = require("mongoose");

const AuditLogSchema = new mongoose.Schema({
    action: {
        type: String,
        required: true
    },
    performedBy: {
        id: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        name: { type: String, required: true },
        role: { type: String, required: true },
        email: { type: String }
    },
    target: {
        id: { type: mongoose.Schema.Types.ObjectId, default: null },
        model: { type: String, default: "" },
        identifier: { type: String, default: "" }
    },
    details: {
        type: mongoose.Schema.Types.Mixed,
        default: {}
    },
    ipAddress: {
        type: String,
        default: ""
    },
    timestamp: {
        type: Date,
        default: Date.now
    }
}, { timestamps: false });

const SENSITIVE_KEYS = ["password", "otp", "token", "jwt", "secret", "hash", "accesstoken", "refreshtoken"];

function scrubSecrets(obj) {
    if (!obj || typeof obj !== "object") return;
    for (const key of Object.keys(obj)) {
        if (SENSITIVE_KEYS.some(s => key.toLowerCase().includes(s))) {
            delete obj[key];
        } else if (typeof obj[key] === "object" && obj[key] !== null) {
            scrubSecrets(obj[key]);
        }
    }
}

// Automatic credential stripping before persistence (defense-in-depth)
AuditLogSchema.pre("save", function (next) {
    if (this.details && typeof this.details === "object") {
        try {
            const copy = JSON.parse(JSON.stringify(this.details));
            scrubSecrets(copy);
            this.details = copy;
        } catch (_) {}
    }
    if (typeof next === "function") {
        return next();
    }
});

AuditLogSchema.index({ action: 1, timestamp: -1 });
AuditLogSchema.index({ "performedBy.id": 1, timestamp: -1 });
AuditLogSchema.index({ "target.id": 1, timestamp: -1 });

module.exports = mongoose.model("AuditLog", AuditLogSchema);

