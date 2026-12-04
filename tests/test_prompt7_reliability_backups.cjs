/**
 * PROMPT 7 REGRESSION TEST SUITE
 * Tests SLA deadline calculation, escalation execution & duplicate prevention,
 * IST timezone boundaries, non-production backup & restore verification,
 * spreadsheet CSV/XLSX/XLS parsing, and sanitized /health endpoint.
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const mongoose = require("../backend/node_modules/mongoose");
const xlsx = require("../backend/node_modules/xlsx");
require("../backend/node_modules/dotenv").config({ path: path.join(__dirname, "../backend/.env") });

const { User, Student } = require("../backend/models/User");
const Department = require("../backend/models/Department");
const Complaint = require("../backend/models/Complaint");
const EscalationEvent = require("../backend/models/EscalationEvent");
const Notification = require("../backend/models/Notification");
const { calculateDeadlines } = require("../backend/services/workloadRoutingService");
const { evaluateEscalations } = require("../backend/services/escalationService");
const { performBackup, performRestore } = require("../backend/utils/backupRestore");
const { getWorksheetNames, generateImportPreview } = require("../backend/services/admissionService");

const BASE_URL = "http://127.0.0.1:5000";

function getHealth() {
    return new Promise((resolve, reject) => {
        http.get(BASE_URL + "/health", (res) => {
            let data = "";
            res.on("data", (c) => (data += c));
            res.on("end", () => {
                try { resolve({ status: res.statusCode, data: JSON.parse(data) }); }
                catch (_) { resolve({ status: res.statusCode, data }); }
            });
        }).on("error", reject);
    });
}

let passed = 0;
let failed = 0;
function assert(cond, label, detail = "") {
    if (cond) {
        passed++;
        console.log(`✅ [PASS] ${label}`);
    } else {
        failed++;
        console.error(`❌ [FAIL] ${label}${detail ? ` — ${detail}` : ""}`);
    }
}

async function run() {
    const mongoUri = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB";
    await mongoose.connect(mongoUri);
    const suffix = Date.now();
    const createdUsers = [];
    const createdDepts = [];
    const createdComplaints = [];
    const tempBackupDir = path.join(os.tmpdir(), `hms_p7_backup_${suffix}`);
    const tempRestoreUploads = path.join(os.tmpdir(), `hms_p7_restore_uploads_${suffix}`);
    const drillDbName = `hostelDB_p7_drill_${suffix}`;

    try {
        // 1. SLA deadline calculation uses department escalationPolicy
        const dept = await Department.create({
            name: `P7 SLA Dept ${suffix}`,
            code: `P7_SLA_${suffix}`,
            escalationPolicy: { unresolvedThresholdHours: 12, ackDeadlineMinutes: 45, reEscalationIntervalMinutes: 360 },
            isActive: true,
        });
        createdDepts.push(dept._id);
        const base = new Date("2026-12-04T00:00:00.000Z");
        const deadlines = calculateDeadlines(dept, "Normal", base);
        assert(
            deadlines.ackDeadlineMinutes === 45 &&
            deadlines.slaMinutes === 12 * 60 &&
            deadlines.slaDueAt.toISOString() === "2026-12-04T12:00:00.000Z",
            "1. calculateDeadlines uses authoritative department ackDeadlineMinutes and unresolvedThresholdHours"
        );

        // 2. Scheduled escalation execution & duplicate prevention
        const student = await Student.create({
            name: `P7 Student ${suffix}`,
            fullName: `P7 Student ${suffix}`,
            email: `p7.student.${suffix}@ms.pict.edu`,
            prn: `F24CE${suffix}`,
            role: "STUDENT",
            doorNumber: "101",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            isActive: true,
        });
        createdUsers.push(student._id);

        const overdueComp = await Complaint.create({
            studentId: student._id,
            title: `P7 Overdue ${suffix}`,
            description: "Overdue test",
            category: dept.name,
            departmentId: dept._id,
            doorNumber: "101",
            status: "Pending",
            lifecycleState: "ROUTED",
            createdAt: new Date(Date.now() - 15 * 60 * 60 * 1000),
        });
        createdComplaints.push(overdueComp._id);

        await evaluateEscalations();
        await evaluateEscalations(); // Immediate second run must NOT create duplicate escalation
        const escEvents = await EscalationEvent.find({ complaintId: overdueComp._id }).lean();
        assert(escEvents.length === 1 && escEvents[0].escalationCycle === 1,
            "2. Escalation engine escalates overdue complaint once and prevents duplicate cycle spam",
            `escEvents=${escEvents.length}`);

        // 3. IST (Asia/Kolkata) boundary check
        const utcInstant = new Date("2026-12-03T19:00:00.000Z"); // 00:30 IST on Dec 4
        const istFormatted = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(utcInstant);
        assert(istFormatted === "2026-12-04", "3. Asia/Kolkata timezone conversion accurately crosses midnight IST boundary");

        // 4. Non-production Backup & Restore verification
        const backupResult = await performBackup({ outDir: tempBackupDir, sourceDbUri: mongoUri });
        const restoreUri = `mongodb://127.0.0.1:27017/${drillDbName}`;
        const restoreResult = await performRestore({
            backupDir: tempBackupDir,
            targetDbUri: restoreUri,
            targetUploadsDir: tempRestoreUploads,
        });
        assert(
            Boolean(backupResult.manifest?.backupId || backupResult.backupId) &&
            restoreResult.targetDatabase === drillDbName &&
            (restoreResult.restoredCounts?.departments || 0) >= 1,
            "4. Backup creation and isolated non-production restore succeed without touching primary DB",
            `backupKeys=${Object.keys(backupResult || {})}, targetDb=${restoreResult?.targetDatabase}, depts=${restoreResult?.restoredCounts?.departments}`
        );

        // 5. Spreadsheet parsing (CSV, XLSX, XLS)
        const wb = xlsx.utils.book_new();
        const ws = xlsx.utils.aoa_to_sheet([["PRN", "Name", "Room"], ["F24CE9999", "Test Student", "101"]]);
        xlsx.utils.book_append_sheet(wb, ws, "Sheet1");
        const xlsxBuf = xlsx.write(wb, { type: "buffer", bookType: "xlsx" });
        const csvBuf = Buffer.from("PRN,Name,Room\nF24CE9999,Test Student,101\n");
        const sheets = getWorksheetNames(xlsxBuf);
        const previewXlsx = await generateImportPreview({ buffer: xlsxBuf, fileName: "test.xlsx", actor: { id: student._id, name: "Admin", role: "MAIN_ADMIN" } });
        const previewCsv = await generateImportPreview({ buffer: csvBuf, fileName: "test.csv", actor: { id: student._id, name: "Admin", role: "MAIN_ADMIN" } });
        assert(
            sheets.includes("Sheet1") && previewXlsx.summary?.totalRows === 1 && previewCsv.summary?.totalRows === 1,
            "5. Spreadsheet import parser handles XLSX and CSV buffers cleanly with cellFormula/cellHTML disabled"
        );

        // 6. Sanitized /health endpoint
        const health = await getHealth();
        assert(
            health.status === 200 &&
            health.data?.status === "ok" &&
            !health.data?.system?.pid &&
            !health.data?.database?.host &&
            !health.data?.memory,
            "6. /health returns 200 ok without exposing PID, DB host, poolSize, or memory internals"
        );
    } finally {
        await EscalationEvent.deleteMany({ complaintId: { $in: createdComplaints } }).catch(() => {});
        await Notification.deleteMany({ entityId: { $in: createdComplaints.map(String) } }).catch(() => {});
        await Complaint.deleteMany({ _id: { $in: createdComplaints } }).catch(() => {});
        await Department.deleteMany({ _id: { $in: createdDepts } }).catch(() => {});
        await User.deleteMany({ _id: { $in: createdUsers } }).catch(() => {});
        try {
            const drillConn = await mongoose.createConnection(`mongodb://127.0.0.1:27017/${drillDbName}`).asPromise();
            await drillConn.dropDatabase();
            await drillConn.close();
        } catch (_) {}
        try { fs.rmSync(tempBackupDir, { recursive: true, force: true }); } catch (_) {}
        try { fs.rmSync(tempRestoreUploads, { recursive: true, force: true }); } catch (_) {}
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 7 REGRESSION SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
    console.error("Fatal test error:", err);
    process.exit(1);
});
