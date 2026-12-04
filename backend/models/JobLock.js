const mongoose = require("mongoose");

const JobLockSchema = new mongoose.Schema({
    jobName: { type: String, required: true, unique: true, index: true },
    lockedBy: { type: String, default: null },
    lockedUntil: { type: Date, default: null },
    lastRunAt: { type: Date, default: null },
    lastStatus: { type: String, enum: ["RUNNING", "SUCCESS", "FAILED", "SKIPPED"], default: null },
    lastDurationMs: { type: Number, default: 0 },
    lastResult: { type: mongoose.Schema.Types.Mixed, default: {} },
    lastError: { type: String, default: null },
    lastReportedDateKey: { type: String, default: null }
}, { timestamps: true });

module.exports = mongoose.model("JobLock", JobLockSchema);
