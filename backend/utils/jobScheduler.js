const os = require("os");
const JobLock = require("../models/JobLock");
const JobExecutionLog = require("../models/JobExecutionLog");
const { getISTDateKey } = require("./istTime");
const logger = require("./logger");

const DEFAULT_INSTANCE_ID = `${os.hostname()}-${process.pid}`;

/**
 * Acquires a distributed MongoDB lease for jobName so multiple application instances
 * cannot execute the same scheduled job concurrently.
 */
async function acquireJobLock(jobName, { leaseMs = 4 * 60 * 1000, instanceId = DEFAULT_INSTANCE_ID, onlyOncePerISTDay = false } = {}) {
    const now = new Date();
    const lockedUntil = new Date(now.getTime() + leaseMs);
    const todayIstKey = getISTDateKey(now);

    const filter = {
        jobName,
        $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }]
    };
    if (onlyOncePerISTDay) {
        filter.lastReportedDateKey = { $ne: todayIstKey };
    }

    try {
        const lockDoc = await JobLock.findOneAndUpdate(
            filter,
            {
                $set: {
                    lockedBy: instanceId,
                    lockedUntil,
                    lastRunAt: now,
                    lastStatus: "RUNNING"
                }
            },
            { returnDocument: "after", upsert: true }
        );
        return { acquired: Boolean(lockDoc), lockDoc, todayIstKey };
    } catch (err) {
        // E11000 duplicate key means another instance already owns the lock or already ran today
        if (err.code === 11000) {
            return { acquired: false, reason: onlyOncePerISTDay ? "LOCKED_OR_ALREADY_RAN_TODAY" : "LOCKED_BY_OTHER_INSTANCE", todayIstKey };
        }
        throw err;
    }
}

/**
 * Releases a distributed job lease and records execution outcome.
 */
async function releaseJobLock(jobName, instanceId, { status, summary = {}, errorMessage = null, durationMs = 0, lastReportedDateKey = null } = {}) {
    const update = {
        $set: {
            lockedBy: null,
            lockedUntil: null,
            lastStatus: status,
            lastDurationMs: durationMs,
            lastResult: summary,
            lastError: errorMessage
        }
    };
    if (lastReportedDateKey) {
        update.$set.lastReportedDateKey = lastReportedDateKey;
    }
    await JobLock.updateOne({ jobName, lockedBy: instanceId }, update).catch(() => {});
}

/**
 * Executes a scheduled job with distributed MongoDB locking and JobExecutionLog persistence.
 */
async function runScheduledJob(jobName, fn, options = {}) {
    const instanceId = options.instanceId || DEFAULT_INSTANCE_ID;
    const leaseMs = options.leaseMs || 4 * 60 * 1000;
    const onlyOncePerISTDay = Boolean(options.onlyOncePerISTDay);

    const lock = await acquireJobLock(jobName, { leaseMs, instanceId, onlyOncePerISTDay });
    if (!lock.acquired) {
        return { skipped: true, reason: lock.reason || "LOCKED" };
    }

    const startedAt = new Date();
    try {
        const summary = await fn();
        const finishedAt = new Date();
        const durationMs = finishedAt - startedAt;

        await releaseJobLock(jobName, instanceId, {
            status: "SUCCESS",
            summary: summary || {},
            durationMs,
            ...(onlyOncePerISTDay ? { lastReportedDateKey: lock.todayIstKey } : {})
        });

        await JobExecutionLog.create({
            jobName,
            status: "SUCCESS",
            startedAt,
            finishedAt,
            durationMs,
            summary: summary || {}
        }).catch(() => {});

        return { skipped: false, status: "SUCCESS", summary };
    } catch (err) {
        const finishedAt = new Date();
        const durationMs = finishedAt - startedAt;
        logger.error(`[JobScheduler] Job ${jobName} failed: ${err.message}`);

        await releaseJobLock(jobName, instanceId, {
            status: "FAILED",
            errorMessage: err.message,
            durationMs
        });

        await JobExecutionLog.create({
            jobName,
            status: "FAILED",
            startedAt,
            finishedAt,
            durationMs,
            errorMessage: err.message
        }).catch(() => {});

        return { skipped: false, status: "FAILED", error: err.message };
    }
}

module.exports = {
    acquireJobLock,
    releaseJobLock,
    runScheduledJob
};
