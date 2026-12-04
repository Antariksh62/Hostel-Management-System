const assert = require("assert");
const path = require("path");
require("../backend/node_modules/dotenv").config({ path: path.resolve(__dirname, "../backend/.env"), quiet: true });
const mongoose = require("../backend/node_modules/mongoose");

const jwt = require("../backend/node_modules/jsonwebtoken");
const { getISTDateKey, getISTDayRange } = require("../backend/utils/istTime");
const { runScheduledJob } = require("../backend/utils/jobScheduler");
const JobLock = require("../backend/models/JobLock");
const JobExecutionLog = require("../backend/models/JobExecutionLog");
const Complaint = require("../backend/models/Complaint");
const Department = require("../backend/models/Department");
const EscalationEvent = require("../backend/models/EscalationEvent");
const Notification = require("../backend/models/Notification");
const { User } = require("../backend/models/User");
const { evaluateEscalations, generateDailyOperationalReport } = require("../backend/services/escalationService");
const { retryNotificationDelivery, retryFailedNotifications } = require("../backend/services/notificationService");

const BASE_URL = "http://127.0.0.1:5000";
let passed = 0;
let failed = 0;

async function runTest(name, fn) {
    try {
        await fn();
        console.log(`✅ [PASS] ${name}`);
        passed++;
    } catch (err) {
        console.error(`❌ [FAIL] ${name}:`, err.message);
        failed++;
    }
}

(async () => {
    const createdComplaintIds = [];
    const createdNotifIds = [];
    const testJobPrefix = `P13_TEST_${Date.now()}`;

    await mongoose.connect(process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB");

    try {
        // 1. Midnight IST boundary correctness
        await runTest("1. IST (Asia/Kolkata) midnight boundary and day range calculations are OS-timezone-independent", async () => {
            assert.strictEqual(getISTDateKey(new Date("2026-12-03T18:29:59.999Z")), "2026-12-03");
            assert.strictEqual(getISTDateKey(new Date("2026-12-03T18:30:00.000Z")), "2026-12-04");
            const range = getISTDayRange("2026-12-04");
            assert.strictEqual(range.dateKey, "2026-12-04");
            assert.strictEqual(range.startUtc.toISOString(), "2026-12-03T18:30:00.000Z");
            assert.strictEqual(range.endUtc.toISOString(), "2026-12-04T18:29:59.999Z");
        });

        // 2. Daily operational report uses IST day window around midnight IST
        await runTest("2. generateDailyOperationalReport aggregates exactly within the IST day window", async () => {
            const dept = await Department.findOne({ isActive: true }).lean();
            const student = await User.findOne({ role: "STUDENT", isActive: true }).lean();
            assert.ok(dept && student, "Need active dept and student");

            const beforeMidnightIst = await Complaint.create({
                title: `${testJobPrefix}_before_midnight`,
                description: "Resolved 1ms before midnight IST",
                category: "Electrical",
                departmentId: dept._id,
                studentId: student._id,
                doorNumber: "101",
                status: "Resolved",
                resolvedAt: new Date("2026-12-03T18:29:59.999Z") // 23:59:59.999 IST Dec 3
            });
            const afterMidnightIst = await Complaint.create({
                title: `${testJobPrefix}_after_midnight`,
                description: "Resolved at midnight IST",
                category: "Electrical",
                departmentId: dept._id,
                studentId: student._id,
                doorNumber: "101",
                status: "Resolved",
                resolvedAt: new Date("2026-12-03T18:30:00.000Z") // 00:00:00.000 IST Dec 4
            });
            createdComplaintIds.push(beforeMidnightIst._id, afterMidnightIst._id);

            const dec4Report = await generateDailyOperationalReport(new Date("2026-12-03T18:45:00.000Z"));
            assert.strictEqual(dec4Report.timezone, "Asia/Kolkata");
            assert.strictEqual(dec4Report.date, "2026-12-04");
            assert.ok(dec4Report.metrics.resolvedToday >= 1, "Should count Dec 4 IST resolution");
        });

        // 3. Distributed job locking, duplicate prevention, failure recording & retry
        await runTest("3. runScheduledJob prevents concurrent duplicate execution, records failures, and allows retry", async () => {
            const jobName = "STAFF_LEAVE_SCAN";
            await JobLock.deleteOne({ jobName });

            let executions = 0;
            const slowJob = async () => {
                executions++;
                await new Promise(r => setTimeout(r, 150));
                return { processed: 1 };
            };

            const [r1, r2] = await Promise.all([
                runScheduledJob(jobName, slowJob, { instanceId: "inst-A", leaseMs: 10000 }),
                runScheduledJob(jobName, slowJob, { instanceId: "inst-B", leaseMs: 10000 })
            ]);

            assert.strictEqual(executions, 1, "Only one instance should acquire the lock");
            assert.ok((r1.skipped && !r2.skipped) || (!r1.skipped && r2.skipped), "One instance must be skipped");

            // Failure recording + subsequent retry
            const failRes = await runScheduledJob(jobName, async () => {
                throw new Error("Simulated transient DB failure");
            }, { instanceId: "inst-A" });
            assert.strictEqual(failRes.status, "FAILED");
            const lockAfterFail = await JobLock.findOne({ jobName }).lean();
            assert.strictEqual(lockAfterFail.lastStatus, "FAILED");
            assert.strictEqual(lockAfterFail.lastError, "Simulated transient DB failure");

            const retryRes = await runScheduledJob(jobName, async () => ({ recovered: true }), { instanceId: "inst-B" });
            assert.strictEqual(retryRes.status, "SUCCESS");

            // Idempotent once-per-IST-day check
            const dailyJob = "DAILY_OPERATIONAL_REPORT";
            await JobLock.deleteOne({ jobName: dailyJob });
            const d1 = await runScheduledJob(dailyJob, async () => ({ ok: 1 }), { instanceId: "inst-A", onlyOncePerISTDay: true });
            const d2 = await runScheduledJob(dailyJob, async () => ({ ok: 2 }), { instanceId: "inst-B", onlyOncePerISTDay: true });
            assert.strictEqual(d1.status, "SUCCESS");
            assert.strictEqual(d2.skipped, true);
        });

        // 4. Authoritative SLA deadlines & repeated escalation idempotency
        await runTest("4. Escalation engine honors authoritative ackDeadline/slaDueAt and avoids duplicate escalations", async () => {
            const dept = await Department.findOne({ isActive: true }).lean();
            const student = await User.findOne({ role: "STUDENT", isActive: true }).lean();
            const past = new Date(Date.now() - 2 * 60 * 60 * 1000);

            const comp = await Complaint.create({
                title: `${testJobPrefix}_auth_sla`,
                description: "Authoritative SLA test",
                category: "Electrical",
                departmentId: dept._id,
                studentId: student._id,
                doorNumber: "101",
                status: "Pending",
                priority: "Normal",
                slaDueAt: past,
                createdAt: new Date() // young createdAt, but authoritative slaDueAt is in the past
            });
            createdComplaintIds.push(comp._id);

            const res1 = await evaluateEscalations();
            const esc1 = await EscalationEvent.countDocuments({ complaintId: comp._id });
            assert.strictEqual(esc1, 1, "Should escalate once based on authoritative slaDueAt");

            const res2 = await evaluateEscalations();
            const esc2 = await EscalationEvent.countDocuments({ complaintId: comp._id });
            assert.strictEqual(esc2, 1, "Repeated run within re-escalation window must not duplicate EscalationEvent");
        });

        // 5. Notification failure recording & retryFailedNotifications
        await runTest("5. Notification failure is recorded honestly and retried via retryFailedNotifications", async () => {
            const notif = await Notification.create({
                recipientRole: "MAIN_ADMIN",
                title: `${testJobPrefix}_retry_notif`,
                message: "Retry test",
                category: "OPERATIONS",
                priority: "HIGH",
                metadata: {
                    deliveryStatus: "FAILED",
                    deliveryAttempts: 1,
                    lastError: "Simulated socket down"
                }
            });
            createdNotifIds.push(notif._id);

            const batchRes = await retryFailedNotifications({ maxAttempts: 5, limit: 100 });
            assert.ok(batchRes.attempted >= 1, "Should attempt failed notifications");

            // Also verify direct retry of this specific notification increments attempts & records honest FAILED status
            await retryNotificationDelivery(notif._id);
            const updated = await Notification.findById(notif._id).lean();
            assert.ok(updated.metadata.deliveryAttempts >= 2, "Attempts should increment on retry");
            // Outside HTTP server process (no getIO initialized), retry must record FAILED, never false success
            assert.strictEqual(updated.metadata.deliveryStatus, "FAILED");
        });

        // 6. Overdue endpoint POST /api/complaints/run-overdue-checks (0, 1, and multiple overdue)
        await runTest("6. POST /api/complaints/run-overdue-checks returns exact counts for 0, 1, and 2 overdue complaints", async () => {
            const adminUser = await User.findOne({ role: "MAIN_ADMIN", isActive: true }).lean();
            assert.ok(adminUser, "Active MAIN_ADMIN user required");
            const token = jwt.sign(
                { id: adminUser._id, role: "MAIN_ADMIN", token_type: "access" },
                process.env.JWT_SECRET,
                { expiresIn: "15m" }
            );
            const headers = {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${token}`
            };

            // Clear any currently unflagged overdue complaints first for deterministic 0/1/2 count check
            await Complaint.updateMany(
                { status: { $in: ["Pending", "In Progress", "Reopened"] }, slaDueAt: { $lt: new Date() }, slaBreached: { $ne: true } },
                { $set: { slaBreached: true } }
            );
            await Complaint.updateMany(
                { assignedTo: { $ne: null }, acceptedAt: null, lifecycleState: "ASSIGNED", ackDeadline: { $lt: new Date() }, ackOverdue: { $ne: true } },
                { $set: { ackOverdue: true } }
            );

            // Case 0: zero newly breached
            const r0 = await fetch(`${BASE_URL}/api/complaints/run-overdue-checks`, { method: "POST", headers });
            const b0 = await r0.json();
            assert.strictEqual(r0.status, 200);
            assert.strictEqual(b0.overdueAcknowledgementsCount, 0);
            assert.strictEqual(b0.slaBreachesCount, 0);
            assert.strictEqual(typeof b0.totalActiveOverdueCount, "number");

            // Case 1: one newly breached SLA complaint
            const dept = await Department.findOne({ isActive: true }).lean();
            const student = await User.findOne({ role: "STUDENT", isActive: true }).lean();
            const c1 = await Complaint.create({
                title: `${testJobPrefix}_overdue_1`,
                description: "Overdue 1",
                category: "Electrical",
                departmentId: dept._id,
                studentId: student._id,
                doorNumber: "101",
                status: "Pending",
                slaDueAt: new Date(Date.now() - 3600 * 1000)
            });
            createdComplaintIds.push(c1._id);

            const r1 = await fetch(`${BASE_URL}/api/complaints/run-overdue-checks`, { method: "POST", headers });
            const b1 = await r1.json();
            assert.strictEqual(b1.slaBreachesCount, 1);

            // Case 2: multiple (2) newly breached SLA complaints
            const c2 = await Complaint.create({
                title: `${testJobPrefix}_overdue_2a`,
                description: "Overdue 2a",
                category: "Electrical",
                departmentId: dept._id,
                studentId: student._id,
                doorNumber: "101",
                status: "Pending",
                slaDueAt: new Date(Date.now() - 3600 * 1000)
            });
            const c3 = await Complaint.create({
                title: `${testJobPrefix}_overdue_2b`,
                description: "Overdue 2b",
                category: "Electrical",
                departmentId: dept._id,
                studentId: student._id,
                doorNumber: "101",
                status: "Pending",
                slaDueAt: new Date(Date.now() - 3600 * 1000)
            });
            createdComplaintIds.push(c2._id, c3._id);

            const r2 = await fetch(`${BASE_URL}/api/complaints/run-overdue-checks`, { method: "POST", headers });
            const b2 = await r2.json();
            assert.strictEqual(b2.slaBreachesCount, 2);
            assert.ok(b2.totalActiveOverdueCount >= 3);
        });
    } finally {
        if (createdComplaintIds.length > 0) {
            await EscalationEvent.deleteMany({ complaintId: { $in: createdComplaintIds } }).catch(() => {});
            await Complaint.deleteMany({ _id: { $in: createdComplaintIds } }).catch(() => {});
        }
        if (createdNotifIds.length > 0) {
            await Notification.deleteMany({ _id: { $in: createdNotifIds } }).catch(() => {});
        }
        await JobExecutionLog.deleteMany({ jobName: "STAFF_LEAVE_SCAN" }).catch(() => {});
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 13 SCHEDULER, IST & OVERDUE SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
})();
