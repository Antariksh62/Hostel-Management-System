/**
 * PHASE 2.4 — Category intake fields, after-photo, confirmation, reopen limit, and retention.
 * Requires the backend on :5000.
 */
const assert = require("assert");
const http = require("http");
const path = require("path");
require("../backend/node_modules/dotenv").config({ path: path.resolve(__dirname, "../backend/.env"), quiet: true });
const mongoose = require("../backend/node_modules/mongoose");
const jwt = require("../backend/node_modules/jsonwebtoken");

const { User, Student, Warden } = require("../backend/models/User");
const StudentRoster = require("../backend/models/StudentRoster");
const Department = require("../backend/models/Department");
const ComplaintCategory = require("../backend/models/ComplaintCategory");
const Complaint = require("../backend/models/Complaint");
const ComplaintEvent = require("../backend/models/ComplaintEvent");
const { cleanupOldComplaints } = require("../backend/controllers/complaintController");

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

(async () => {
    await mongoose.connect(process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB");
    const suffix = `${Date.now().toString().slice(-6)}${Math.floor(Math.random() * 90 + 10)}`;
    const created = { users: [], complaints: [], departments: [] };
    const catName = `P24 Leak ${suffix}`;

    try {
        const admin = await User.create({ name: `P24 Admin ${suffix}`, email: `p24.admin.${suffix}@pict.edu`, password: "x", role: "MAIN_ADMIN", isActive: true, stepUpVerifiedAt: new Date() });
        const warden = await Warden.create({ name: `P24 Warden ${suffix}`, email: `p24.warden.${suffix}@pict.edu`, password: "x", role: "WARDEN", isActive: true });
        const student = await Student.create({ name: `P24 Stu ${suffix}`, fullName: `P24 Stu ${suffix}`, email: `p24s${suffix}@ms.pict.edu`, prn: `P24S${suffix}`, role: "STUDENT", isActive: true, isHostelResident: true, hostelAdmissionStatus: "ACTIVE", doorNumber: "101" });
        created.users.push(admin._id, warden._id, student._id);
        const roster = await StudentRoster.create({
            email: student.email, prn: student.prn, name: student.name, doorNumber: "101", rollNumber: `P24${suffix}`,
            branch: "CE", studentMobile: "9876543210", parentMobile: "9876543211", admissionStatus: "APPROVED",
            registrationStatus: "REGISTERED", institution: "PICT"
        });
        created.roster = roster._id;
        const adminToken = tokenFor(admin);
        const wardenToken = tokenFor(warden);
        const studentToken = tokenFor(student);

        const deptRes = await httpReq("POST", "/api/admin/departments", {
            token: adminToken,
            body: { name: `P24 Dept ${suffix}`, code: `P24${suffix}` }
        });
        assert.strictEqual(deptRes.status, 201, deptRes.data?.message || String(deptRes.status));
        const deptId = deptRes.data.department._id;
        created.departments.push(deptId);
        const named = await httpReq("PATCH", `/api/admin/departments/${deptId}`, {
            token: adminToken,
            body: { complaintCategories: [catName] }
        });
        assert.strictEqual(named.status, 200, named.data?.message || String(named.status));
        const category = await ComplaintCategory.findOne({ name: catName });
        assert.ok(category, "category was not created");

        await runTest("1. An invalid intake schema is rejected", async () => {
            const bad = await httpReq("PATCH", `/api/admin/categories/${category._id}`, {
                token: adminToken,
                body: { intakeSchema: [{ key: "1bad", label: "Nope", type: "text" }] }
            });
            assert.strictEqual(bad.status, 400);
            assert.strictEqual(bad.data?.code, "INVALID_INTAKE");
        });

        await runTest("2. A required intake answer is enforced and stored", async () => {
            const saved = await httpReq("PATCH", `/api/admin/categories/${category._id}`, {
                token: adminToken,
                body: {
                    intakeSchema: [{ key: "location", label: "Leak location", type: "select", required: true, options: ["Bathroom", "Corridor"] }],
                    workflow: { requireAfterPhoto: true, requireStudentConfirmation: true, autoCloseDays: 7, reopenLimit: 1, subStatuses: ["Waiting on part"] }
                }
            });
            assert.strictEqual(saved.status, 200, saved.data?.message || String(saved.status));
            const missing = await httpReq("POST", "/api/complaints", {
                token: studentToken,
                body: { title: `P24 missing ${suffix}`, description: "leak", category: catName, departmentId: deptId, idempotencyKey: `p24-missing-${suffix}` }
            });
            assert.strictEqual(missing.status, 400);
            assert.strictEqual(missing.data?.code, "INTAKE_INVALID");
            const ok = await httpReq("POST", "/api/complaints", {
                token: studentToken,
                body: { title: `P24 filed ${suffix}`, description: "leak", category: catName, departmentId: deptId, customFields: { location: "Bathroom" }, idempotencyKey: `p24-filed-${suffix}` }
            });
            assert.strictEqual(ok.status, 201, ok.data?.message || JSON.stringify(ok.data));
            created.complaints.push(ok.data.complaint._id);
            const stored = await Complaint.findById(ok.data.complaint._id).lean();
            const fields = stored.customFields instanceof Map ? Object.fromEntries(stored.customFields) : stored.customFields;
            assert.strictEqual(fields.location, "Bathroom");
            assert.strictEqual(stored.requireAfterPhoto, true);
            assert.strictEqual(stored.reopenLimit, 1);
        });

        await runTest("3. Resolve requires the after photo, then waits for the student", async () => {
            const complaintId = created.complaints[0];
            const started = await httpReq("PATCH", `/api/complaints/${complaintId}/status`, { token: wardenToken, body: { status: "In Progress" } });
            assert.strictEqual(started.status, 200, started.data?.message || JSON.stringify(started.data));
            const blocked = await httpReq("PATCH", `/api/complaints/${complaintId}/status`, {
                token: wardenToken,
                body: { status: "Resolved", resolutionNote: "Fixed the leak" }
            });
            assert.strictEqual(blocked.data?.code, "AFTER_PHOTO_REQUIRED");
            const badLabel = await httpReq("PATCH", `/api/complaints/${complaintId}/status`, {
                token: wardenToken,
                body: { status: "Resolved", resolutionNote: "Fixed the leak", completionPhoto: "/uploads/p24-after.jpg", subStatus: "Not a real label" }
            });
            assert.strictEqual(badLabel.data?.code, "INVALID_SUBSTATUS");
            const resolved = await httpReq("PATCH", `/api/complaints/${complaintId}/status`, {
                token: wardenToken,
                body: { status: "Resolved", resolutionNote: "Fixed the leak", completionPhoto: "/uploads/p24-after.jpg", subStatus: "Waiting on part" }
            });
            assert.strictEqual(resolved.status, 200, resolved.data?.message || JSON.stringify(resolved.data));
            const stored = await Complaint.findById(complaintId).lean();
            assert.strictEqual(stored.lifecycleState, "AWAITING_STUDENT_CONFIRMATION");
            assert.strictEqual(stored.subStatus, "Waiting on part");
        });

        await runTest("4. The reopen limit blocks a second reopen", async () => {
            const complaintId = created.complaints[0];
            const first = await httpReq("POST", `/api/complaints/${complaintId}/reopen`, {
                token: studentToken,
                body: { reason: "Still leaking" }
            });
            assert.strictEqual(first.status, 200, first.data?.message || JSON.stringify(first.data));
            await httpReq("PATCH", `/api/complaints/${complaintId}/status`, { token: wardenToken, body: { status: "In Progress" } });
            await httpReq("PATCH", `/api/complaints/${complaintId}/status`, {
                token: wardenToken,
                body: { status: "Resolved", resolutionNote: "Fixed again", completionPhoto: "/uploads/p24-after-2.jpg" }
            });
            const second = await httpReq("POST", `/api/complaints/${complaintId}/reopen`, {
                token: studentToken,
                body: { reason: "Leaking once more" }
            });
            assert.strictEqual(second.status, 400);
            assert.strictEqual(second.data?.code, "REOPEN_LIMIT_REACHED");
        });

        await runTest("5. Turning off student confirmation closes the complaint on resolve", async () => {
            await httpReq("PATCH", `/api/admin/categories/${category._id}`, {
                token: adminToken,
                body: { workflow: { requireStudentConfirmation: false, requireAfterPhoto: false, reopenLimit: null } }
            });
            const filed = await httpReq("POST", "/api/complaints", {
                token: studentToken,
                body: { title: `P24 direct ${suffix}`, description: "drip", category: catName, departmentId: deptId, customFields: { location: "Corridor" }, idempotencyKey: `p24-direct-${suffix}` }
            });
            assert.strictEqual(filed.status, 201, filed.data?.message || JSON.stringify(filed.data));
            created.complaints.push(filed.data.complaint._id);
            await httpReq("PATCH", `/api/complaints/${filed.data.complaint._id}/status`, { token: wardenToken, body: { status: "In Progress" } });
            const resolved = await httpReq("PATCH", `/api/complaints/${filed.data.complaint._id}/status`, {
                token: wardenToken,
                body: { status: "Resolved", resolutionNote: "Done" }
            });
            assert.strictEqual(resolved.status, 200, resolved.data?.message || JSON.stringify(resolved.data));
            const stored = await Complaint.findById(filed.data.complaint._id).lean();
            assert.strictEqual(stored.lifecycleState, "CONFIRMED");
        });

        await runTest("6. Older repairs remain visible and awaiting a student response", async () => {
            const oldDate = new Date(Date.now() - 181 * 24 * 60 * 60 * 1000);
            const stale = await Complaint.create({
                title: `P24 stale ${suffix}`, category: catName, description: "old", studentId: student._id, doorNumber: "101",
                departmentId: deptId, status: "Resolved", lifecycleState: "AWAITING_STUDENT_CONFIRMATION",
                autoCloseDays: 7, createdAt: oldDate, resolvedAt: oldDate
            });
            created.complaints.push(stale._id);
            await cleanupOldComplaints({ complaintId: stale._id });
            const stored = await Complaint.findById(stale._id).lean();
            assert.strictEqual(stored.lifecycleState, "AWAITING_STUDENT_CONFIRMATION");
            assert.strictEqual(stored.isArchived, false);
        });
    } finally {
        if (created.complaints.length) {
            await ComplaintEvent.deleteMany({ complaintId: { $in: created.complaints } });
            await Complaint.deleteMany({ _id: { $in: created.complaints } });
        }
        await ComplaintCategory.deleteMany({ name: catName });
        if (created.departments.length) await Department.deleteMany({ _id: { $in: created.departments } });
        if (created.roster) await StudentRoster.deleteOne({ _id: created.roster });
        if (created.users.length) await User.deleteMany({ _id: { $in: created.users } });
        await mongoose.disconnect();
    }

    console.log(`\nPhase 2.4 intake workflow: ${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
})().catch((err) => {
    console.error(err);
    process.exit(1);
});
