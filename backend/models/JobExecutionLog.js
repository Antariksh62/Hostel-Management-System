const mongoose = require("mongoose");

const JobExecutionLogSchema = new mongoose.Schema({
    jobName: {
        type: String,
        required: true,
        enum: [
            "SLA_ESCALATION_SCAN",
            "DELEGATION_EXPIRY_SCAN",
            "OVERDUE_ACK_SCAN",
            "SLA_BREACH_SCAN",
            "NOTIFICATION_RETRY_SCAN",
            "DAILY_OPERATIONAL_REPORT",
            "STAFF_LEAVE_SCAN",
            "OUTBOX_RECOVERY",
            "MEDIA_CLEANUP",
            "COMPLAINT_RETENTION_CLEANUP"
        ],
        index: true
    },
    status: {
        type: String,
        enum: ["RUNNING", "SUCCESS", "FAILED"],
        required: true
    },
    startedAt: {
        type: Date,
        required: true,
        default: Date.now
    },
    finishedAt: {
        type: Date,
        default: null
    },
    durationMs: {
        type: Number,
        default: 0
    },
    summary: {
        type: mongoose.Schema.Types.Mixed,
        default: {}
    },
    errorMessage: {
        type: String,
        default: null
    }
}, { timestamps: false });

JobExecutionLogSchema.index({ jobName: 1, startedAt: -1 });

module.exports = mongoose.model("JobExecutionLog", JobExecutionLogSchema);
