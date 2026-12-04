const mongoose = require("mongoose");

const ApprovalRequestSchema = new mongoose.Schema({
    actionType: {
        type: String,
        enum: [
            "CREATE_MAIN_ADMIN",
            "GRANT_ANTIRAGGING_ACCESS",
            "RESTORE_SENSITIVE_PERMISSION",
            "DEACTIVATE_DEPT_WITH_DEPENDENCIES"
        ],
        required: true,
        index: true
    },
    requestedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
        index: true
    },
    targetModel: {
        type: String,
        required: true
    },
    targetId: {
        type: mongoose.Schema.Types.ObjectId,
        default: null
    },
    targetIdentifier: {
        type: String,
        default: ""
    },
    payload: {
        type: mongoose.Schema.Types.Mixed,
        default: {}
    },
    reason: {
        type: String,
        required: true,
        trim: true,
        maxlength: 500
    },
    status: {
        type: String,
        enum: ["PENDING", "APPROVED", "REJECTED"],
        default: "PENDING",
        index: true
    },
    approver: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    },
    decisionReason: {
        type: String,
        default: ""
    },
    decidedAt: {
        type: Date,
        default: null
    },
    beforeState: {
        type: mongoose.Schema.Types.Mixed,
        default: null
    },
    afterState: {
        type: mongoose.Schema.Types.Mixed,
        default: null
    }
}, { timestamps: true });

module.exports = mongoose.model("ApprovalRequest", ApprovalRequestSchema);
