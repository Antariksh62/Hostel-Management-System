const mongoose = require("mongoose");

const ExceptionStateSchema = new mongoose.Schema({
    exceptionKey: {
        type: String,
        required: true,
        unique: true,
        index: true
    },
    exceptionType: {
        type: String,
        required: true
    },
    entityType: {
        type: String,
        default: "complaint"
    },
    entityId: {
        type: mongoose.Schema.Types.ObjectId,
        default: null
    },
    status: {
        type: String,
        enum: ["OPEN", "ACKNOWLEDGED", "SNOOZED", "RESOLVED"],
        default: "OPEN",
        index: true
    },
    acknowledgedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    },
    acknowledgedAt: {
        type: Date,
        default: null
    },
    acknowledgeNote: {
        type: String,
        default: ""
    },
    snoozedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    },
    snoozedUntil: {
        type: Date,
        default: null,
        index: true
    },
    snoozeReason: {
        type: String,
        default: ""
    }
}, { timestamps: true });

module.exports = mongoose.model("ExceptionState", ExceptionStateSchema);
