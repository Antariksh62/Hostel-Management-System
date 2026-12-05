/**
 * PHASE 2.3 — Escalation chains, hostel calendar, and shift-aware routing.
 * Requires the backend on :5000. Calendar changes are restored. Escalation runs
 * are scoped to the complaints this file creates.
 */
const assert = require("assert");
const http = require("http");
const path = require("path");
require("../backend/node_modules/dotenv").config({ path: path.resolve(__dirname, "../backend/.env"), quiet: true });
const mongoose = require("../backend/node_modules/mongoose");
const jwt = require("../backend/node_modules/jsonwebtoken");

const { User, Student, Staff } = require("../backend/models/User");
const Department = require("../backend/models/Department");
const Complaint = require("../backend/models/Complaint");
const ComplaintEvent = require("../backend/models/ComplaintEvent");
const EscalationEvent = require("../backend/models/EscalationEvent");
const InstitutionalSettings = require("../backend/models/InstitutionalSettings");
const { evaluateEscalations } = require("../backend/services/escalationService");
const { routeAndAssignComplaint, calculateDeadlines } = require("../backend/services/workloadRoutingService");
const { addBusinessMinutes, shiftCovers } = require("../backend/utils/operationalCalendar");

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

function httpReq(method, endpoint, { token = null, body = null } = {}) {
    return new Promise((resolve, reject) => {
        const url = new URL(BASE_URL + endpoint);
        const headers = {};
        let payload = null;
        if (body !== null) {
            payload = JSON.stringify(body);
            headers["Content-Type"] = "application/json";
            headers["Content-Length"] = Buffer.byteLength(payload);
        }
        if (token) headers.Authorization = `Bearer ${token}`;
        const req = http.request({ hostname: url.hostname, port: url.port, path: url.pathname + url.search, method, headers }, (res) => {
            let data = "";
            res.on("data", (c) => (data += c));
            res.on("end", () => {
                let parsed = data;
                try { parsed = JSON.parse(data); } catch (_) {}
                resolve({ status: res.statusCode, data: parsed });
            });
        });
        req.on("error", reject);
        if (payload) req.write(payload);
        req.end();
    });
}

const tokenFor = (u) => jwt.sign({ id: u._id, role: u.role, email: u.email, token_type: "access" }, process.env.JWT_SECRET, { expiresIn: "15m" });
const ist = (y, m, d, h, min) => new Date(Date.UTC(y, m - 1, d, h, min) - (5.5 * 60 * 60 * 1000));

(async () => {
    await mongoose.connect(process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB");
    const suffix = `${Date.now().toString().slice(-6)}${Math.floor(Math.random() * 90 + 10)}`;
    const created = { users: [], complaints: [], departments: [] };
    const priorCalendar = (await InstitutionalSettings.findOne({ key: "DEFAULT" }).lean())?.operationalCalendar || null;

    try {
        const admin = await User.create({ name: `P23 Admin ${suffix}`, email: `p23.admin.${suffix}@pict.edu`, password: "x", role: "MAIN_ADMIN", isActive: true, stepUpVerifiedAt: new Date() });
        const student = await Student.create({ name: `P23 Stu ${suffix}`, fullName: `P23 Stu ${suffix}`, email: `p23s${suffix}@ms.pict.edu`, prn: `P23S${suffix}`, role: "STUDENT", isActive: true, isHostelResident: true, hostelAdmissionStatus: "ACTIVE" });
        created.users.push(admin._id, student._id);
        const adminToken = tokenFor(admin);

        await runTest("1. Business-hours math skips nights, Sundays, and holidays; shifts follow IST windows", async () => {
            const calendar = { workingDays: [1, 2, 3, 4, 5, 6], startMinutes: 9 * 60, endMinutes: 18 * 60, holidays: [] };
            const mondayOpen = ist(2026, 1, 5, 9, 0);
            assert.strictEqual(addBusinessMinutes(mondayOpen, 60, calendar).getTime(), ist(2026, 1, 5, 10, 0).getTime());
            const sunday = ist(2026, 1, 4, 10, 0);
            assert.strictEqual(addBusinessMinutes(sunday, 60, calendar).getTime(), ist(2026, 1, 5, 10, 0).getTime());
            const holidayCal = { ...calendar, holidays: ["2026-01-05"] };
            assert.strictEqual(addBusinessMinutes(mondayOpen, 60, holidayCal).getTime(), ist(2026, 1, 6, 10, 0).getTime());
            const late = ist(2026, 1, 5, 23, 30);
            assert.strictEqual(shiftCovers("NIGHT", late), true);
            assert.strictEqual(shiftCovers("MORNING", late), false);
            assert.strictEqual(shiftCovers("GENERAL", late), true);
        });

        await runTest("2. A department SLA stretches across a holiday when business-hours mode is on", async () => {
            const holidayCal = { workingDays: [1, 2, 3, 4, 5, 6], startMinutes: 9 * 60, endMinutes: 18 * 60, holidays: ["2026-01-05"] };
            const due = calculateDeadlines({ businessHoursSla: true, escalationPolicy: { priorityThresholdsHours: { normal: 1 } } }, "Normal", ist(2026, 1, 5, 9, 0), holidayCal);
            assert.ok(due.slaDueAt.getTime() > ist(2026, 1, 5, 10, 0).getTime(), "holiday must push the due time past the same-day wall clock");
        });

        let deptId = null;
        let onShiftId = null;
        let offShiftId = null;

        await runTest("3. Main Admin can save a holiday and a chain; an invalid chain is rejected", async () => {
            const createdDept = await httpReq("POST", "/api/admin/departments", {
                token: adminToken,
                body: { name: `P23 Ops ${suffix}`, code: `P23${suffix}`, complaintCategories: [`P23 Cat ${suffix}`] }
            });
            assert.strictEqual(createdDept.status, 201, createdDept.data?.message || createdDept.status);
            deptId = createdDept.data.department._id;
            created.departments.push(deptId);

            const bad = await httpReq("PATCH", `/api/admin/departments/${deptId}`, {
                token: adminToken,
                body: { escalationChain: [{ afterMinutes: 1, condition: "UNACKNOWLEDGED", actions: ["NOTIFY"] }] }
            });
            assert.strictEqual(bad.status, 400);
            assert.strictEqual(bad.data?.code, "INVALID_POLICY_CONFIGURATION");

            const now = new Date();
            const shifts = ["MORNING", "EVENING", "NIGHT"];
            const onName = shifts.find((s) => shiftCovers(s, now));
            const offName = shifts.find((s) => !shiftCovers(s, now));
            const onShift = await Staff.create({ name: `P23 On ${suffix}`, email: `p23.on.${suffix}@pict.edu`, password: "x", role: "STAFF", departmentId: deptId, authorizedDepartments: [deptId], shift: onName, isActive: true, availabilityStatus: "AVAILABLE" });
            const offShift = await Staff.create({ name: `P23 Off ${suffix}`, email: `p23.off.${suffix}@pict.edu`, password: "x", role: "STAFF", departmentId: deptId, authorizedDepartments: [deptId], shift: offName, isActive: true, availabilityStatus: "AVAILABLE" });
            created.users.push(onShift._id, offShift._id);
            onShiftId = onShift._id;
            offShiftId = offShift._id;

            const ok = await httpReq("PATCH", `/api/admin/departments/${deptId}`, {
                token: adminToken,
                body: {
                    businessHoursSla: true,
                    workloadPolicy: { balancingStrategy: "LOWEST_WORKLOAD", autoAssignIndividual: true },
                    routingRules: [{ floors: ["204"], category: "", assignTo: String(onShiftId) }],
                    escalationChain: [{ order: 1, afterMinutes: 30, condition: "UNACKNOWLEDGED", actions: ["NOTIFY", "RAISE_PRIORITY"], notifyRoles: ["WARDEN"] }]
                }
            });
            assert.strictEqual(ok.status, 200, ok.data?.message || ok.status);
            const saved = await Department.findById(deptId).lean();
            assert.strictEqual(saved.businessHoursSla, true);
            assert.strictEqual(saved.escalationChain.length, 1);
            assert.strictEqual(String(saved.routingRules[0].assignTo), String(onShiftId));

            const holiday = "2099-12-31";
            const cal = await httpReq("PATCH", "/api/admin/settings", {
                token: adminToken,
                body: { operationalCalendar: { holidays: [holiday] }, reason: "P23 calendar test" }
            });
            assert.strictEqual(cal.status, 200, cal.data?.message || cal.status);
            assert.ok((cal.data.settings.operationalCalendar.holidays || []).includes(holiday));
        });

        await runTest("4. A routing rule assigns the named staff ahead of the balancing strategy", async () => {
            // The named staff already holds open work, so lowest-workload would pick the other person.
            await Complaint.create({ title: `P23 load ${suffix}`, category: "Other", description: "load", studentId: student._id, departmentId: deptId, assignedTo: onShiftId, assignedAt: new Date(), status: "Pending", lifecycleState: "ASSIGNED", priority: "Normal", slaDueAt: new Date(Date.now() + 86400000), ackDeadline: new Date(Date.now() + 86400000) }).then((c) => created.complaints.push(c._id));
            const complaint = await Complaint.create({ title: `P23 rule ${suffix}`, category: "Other", description: "rule", studentId: student._id, doorNumber: "204", status: "Pending", priority: "Normal" });
            created.complaints.push(complaint._id);
            const result = await routeAndAssignComplaint({ complaintId: complaint._id, departmentId: deptId, actor: { name: "P23", role: "SYSTEM" } });
            assert.strictEqual(result.status === "CAPACITY_REACHED_QUEUED" ? result.status : "assigned", "assigned", result.message);
            const fresh = await Complaint.findById(complaint._id).lean();
            assert.strictEqual(String(fresh.assignedTo), String(onShiftId));
        });

        await runTest("5. SHIFT_AWARE prefers the staff member whose shift covers now", async () => {
            await httpReq("PATCH", `/api/admin/departments/${deptId}`, {
                token: adminToken,
                body: { routingRules: [], workloadPolicy: { balancingStrategy: "SHIFT_AWARE", autoAssignIndividual: true } }
            });
            const complaint = await Complaint.create({ title: `P23 shift ${suffix}`, category: "Other", description: "shift", studentId: student._id, doorNumber: "310", status: "Pending", priority: "Normal" });
            created.complaints.push(complaint._id);
            await routeAndAssignComplaint({ complaintId: complaint._id, departmentId: deptId, actor: { name: "P23", role: "SYSTEM" } });
            const fresh = await Complaint.findById(complaint._id).lean();
            assert.strictEqual(String(fresh.assignedTo), String(onShiftId));
            assert.notStrictEqual(String(fresh.assignedTo), String(offShiftId));
        });

        await runTest("6. MANUAL_TRIAGE leaves the complaint in the department queue", async () => {
            await httpReq("PATCH", `/api/admin/departments/${deptId}`, {
                token: adminToken,
                body: { workloadPolicy: { balancingStrategy: "MANUAL_TRIAGE", autoAssignIndividual: true } }
            });
            const complaint = await Complaint.create({ title: `P23 triage ${suffix}`, category: "Other", description: "triage", studentId: student._id, status: "Pending", priority: "Normal" });
            created.complaints.push(complaint._id);
            const result = await routeAndAssignComplaint({ complaintId: complaint._id, departmentId: deptId, actor: { name: "P23", role: "SYSTEM" } });
            assert.strictEqual(result.unassignedReason, "AUTO_ASSIGN_DISABLED");
            const fresh = await Complaint.findById(complaint._id).lean();
            assert.strictEqual(fresh.assignedTo, null);
        });

        await runTest("7. A configured chain fires once, raises priority, and does not double-fire inside the interval", async () => {
            await httpReq("PATCH", `/api/admin/departments/${deptId}`, {
                token: adminToken,
                body: {
                    businessHoursSla: false,
                    workloadPolicy: { balancingStrategy: "MANUAL_TRIAGE" },
                    escalationPolicy: { reEscalationIntervalMinutes: 360 },
                    escalationChain: [{ order: 1, afterMinutes: 30, condition: "UNACKNOWLEDGED", actions: ["NOTIFY", "RAISE_PRIORITY"], notifyRoles: ["WARDEN"] }]
                }
            });
            const ago = new Date(Date.now() - 2 * 60 * 60 * 1000);
            const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
            const complaint = await Complaint.create({
                title: `P23 chain ${suffix}`, category: "Other", description: "chain", studentId: student._id,
                departmentId: deptId, assignedTo: onShiftId, assignedAt: ago, status: "Pending", lifecycleState: "ASSIGNED",
                priority: "Normal", slaDueAt: future, ackDeadline: future
            });
            created.complaints.push(complaint._id);
            await evaluateEscalations({ complaintId: complaint._id });
            const once = await Complaint.findById(complaint._id).lean();
            assert.ok(once.escalationLevel >= 1, "chain did not escalate");
            assert.strictEqual(once.priority, "High");
            assert.ok((once.escalationHistory || []).some((h) => String(h.reason || "").includes("Escalation chain")));
            const level = once.escalationLevel;
            await evaluateEscalations({ complaintId: complaint._id });
            const twice = await Complaint.findById(complaint._id).lean();
            assert.strictEqual(twice.escalationLevel, level);
        });

        await runTest("8. A department with no chain still uses the default SLA escalation", async () => {
            const plain = await Department.create({ name: `P23 Plain ${suffix}`, code: `P23P${suffix}`, isActive: true, escalationChain: [], complaintCategories: ["Other"] });
            created.departments.push(plain._id);
            const complaint = await Complaint.create({
                title: `P23 plain ${suffix}`, category: "Other", description: "plain", studentId: student._id,
                departmentId: plain._id, status: "Pending", lifecycleState: "ROUTED", priority: "Normal",
                slaDueAt: new Date(Date.now() - 60 * 1000)
            });
            created.complaints.push(complaint._id);
            await evaluateEscalations({ complaintId: complaint._id });
            const fresh = await Complaint.findById(complaint._id).lean();
            assert.strictEqual(fresh.escalationLevel, 1);
            assert.ok(!(fresh.escalationHistory || []).some((h) => String(h.reason || "").includes("Escalation chain")));
            assert.strictEqual(fresh.escalationHistory[0].triggerType, "UNRESOLVED_THRESHOLD");
        });
    } finally {
        if (priorCalendar) {
            await InstitutionalSettings.updateOne({ key: "DEFAULT" }, { $set: { operationalCalendar: priorCalendar } });
        } else {
            await InstitutionalSettings.updateOne({ key: "DEFAULT" }, { $unset: { operationalCalendar: "" } });
        }
        if (created.complaints.length) {
            await ComplaintEvent.deleteMany({ complaintId: { $in: created.complaints } });
            await EscalationEvent.deleteMany({ complaintId: { $in: created.complaints } });
            await Complaint.deleteMany({ _id: { $in: created.complaints } });
        }
        if (created.departments.length) await Department.deleteMany({ _id: { $in: created.departments } });
        if (created.users.length) await User.deleteMany({ _id: { $in: created.users } });
        await mongoose.disconnect();
    }

    console.log(`\nPhase 2.3 escalation chain: ${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
