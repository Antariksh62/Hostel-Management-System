const mongoose = require("mongoose");

const ActingDelegationSchema = new mongoose.Schema({
    grantedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
        index: true
    },
    delegatee: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
        index: true
    },
    responsibility: {
        type: String,
        enum: ["ACTING_SUPERVISOR", "ACTING_WARDEN", "OPERATIONAL_COVERAGE"],
        required: true
    },
    departmentId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Department",
        default: null
    },
    floorScope: [{
        type: String,
        trim: true
    }],
    blockScope: [{
        type: String,
        trim: true
    }],
    delegatedPermissions: [{
        type: String,
        trim: true
    }],
    startsAt: {
        type: Date,
        required: true
    },
    endsAt: {
        type: Date,
        required: true
    },
    reason: {
        type: String,
        required: true,
        trim: true,
        maxlength: 500
    },
    status: {
        type: String,
        enum: ["ACTIVE", "EXPIRED", "REVOKED"],
        default: "ACTIVE",
        index: true
    },
    revokedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    },
    revokedAt: {
        type: Date,
        default: null
    },
    revokeReason: {
        type: String,
        default: null,
        trim: true
    },
    expiredAt: {
        type: Date,
        default: null
    }
}, { timestamps: true });

ActingDelegationSchema.index({ status: 1, endsAt: 1 });
ActingDelegationSchema.index({ delegatee: 1, status: 1, startsAt: 1, endsAt: 1 });
ActingDelegationSchema.index({ departmentId: 1, responsibility: 1, status: 1 });

module.exports = mongoose.model("ActingDelegation", ActingDelegationSchema);
