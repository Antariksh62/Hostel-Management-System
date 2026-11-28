const mongoose = require("mongoose");

const PermissionAuditSchema = new mongoose.Schema({
    adminId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    adminName: {
        type: String,
        required: true
    },
    adminEmail: {
        type: String,
        required: true
    },
    targetType: {
        type: String,
        enum: ["ROLE", "USER"],
        required: true
    },
    targetRole: {
        type: String,
        default: null
    },
    targetUserId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    },
    targetUserName: {
        type: String,
        default: null
    },
    targetUserEmail: {
        type: String,
        default: null
    },
    permission: {
        type: String,
        required: true,
        uppercase: true,
        trim: true
    },
    previousValue: {
        type: mongoose.Schema.Types.Mixed,
        required: true
    },
    newValue: {
        type: mongoose.Schema.Types.Mixed,
        required: true
    },
    reason: {
        type: String,
        default: "Administrative permission change"
    },
    isHighPrivilege: {
        type: Boolean,
        default: false
    },
    ipAddress: {
        type: String,
        default: ""
    },
    timestamp: {
        type: Date,
        default: Date.now,
        immutable: true
    }
}, { timestamps: false });

// Strict immutability guarantee: reject any in-place updates or deletions
PermissionAuditSchema.pre("save", function (next) {
    if (!this.isNew) {
        const err = new Error("PermissionAudit records are strictly immutable and cannot be updated.");
        if (typeof next === "function") return next(err);
        throw err;
    }
    if (typeof next === "function") {
        return next();
    }
});

PermissionAuditSchema.pre(["updateOne", "updateMany", "findOneAndUpdate", "findByIdAndUpdate"], function () {
    throw new Error("PermissionAudit records are strictly immutable and cannot be modified.");
});

PermissionAuditSchema.pre(["deleteOne", "deleteMany", "findOneAndDelete", "findByIdAndDelete"], function () {
    throw new Error("PermissionAudit records are strictly immutable and cannot be deleted.");
});

PermissionAuditSchema.index({ timestamp: -1 });
PermissionAuditSchema.index({ targetType: 1, targetRole: 1, timestamp: -1 });
PermissionAuditSchema.index({ targetType: 1, targetUserId: 1, timestamp: -1 });

module.exports = mongoose.model("PermissionAudit", PermissionAuditSchema);
