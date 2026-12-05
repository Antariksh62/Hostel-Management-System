/**
 * PHASE 1 — Security remediation & Tier 1 foundations regression suite.
 * Requires the backend running on :5000 against the MONGO_URI in backend/.env.
 * Creates uniquely-suffixed records and removes only those records afterwards.
 */
const assert = require("assert");
const http = require("http");
const path = require("path");
require("../backend/node_modules/dotenv").config({ path: path.resolve(__dirname, "../backend/.env"), quiet: true });
const mongoose = require("../backend/node_modules/mongoose");
const jwt = require("../backend/node_modules/jsonwebtoken");
const bcrypt = require("../backend/node_modules/bcryptjs");

const { User, Student, Staff } = require("../backend/models/User");
const StudentRoster = require("../backend/models/StudentRoster");
const Complaint = require("../backend/models/Complaint");
const ComplaintCategory = require("../backend/models/ComplaintCategory");
const Department = require("../backend/models/Department");
const AuditLog = require("../backend/models/AuditLog");
const OTP = require("../backend/models/OTP");
const { checkSLABreaches } = require("../backend/services/workloadRoutingService");
const { hasAntiRaggingAccess } = require("../backend/utils/antiRaggingAccess");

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
    const suffix = `${Date.now().toString().slice(-7)}${Math.floor(Math.random() * 90 + 10)}`;
    const created = { users: [], rosters: [], complaints: [], depts: [], categories: [], otps: [] };
    const track = (key, doc) => { created[key].push(doc._id || doc); return doc; };

    try {
        const pw = await bcrypt.hash("TestPass@123", 6);
        const plumbing = await Department.findOne({ code: "PLUMBING" });
        const electrical = await Department.findOne({ code: "ELECTRICAL" });
        const arDept = await Department.findOne({ code: "ANTI_RAGGING" });
        assert.ok(plumbing && electrical && arDept, "System departments must exist");

        const mk = (data) => User.create({ password: pw, isActive: true, ...data }).then((u) => track("users", u));
        const admin = await mk({ name: `P1 Admin ${suffix}`, email: `p1.admin.${suffix}@pict.edu`, role: "MAIN_ADMIN" });
        const admin2 = await mk({ name: `P1 Admin2 ${suffix}`, email: `p1.admin2.${suffix}@pict.edu`, role: "MAIN_ADMIN" });
        const revokedAdmin = await mk({ name: `P1 RevAdmin ${suffix}`, email: `p1.revadmin.${suffix}@pict.edu`, role: "MAIN_ADMIN", revokedPermissions: ["ANTIRAGGING:VIEW"] });
        // Explicit USERS:EDIT grant so the Incharge reaches the service-level scope guard
        const incharge = await mk({ name: `P1 Incharge ${suffix}`, email: `p1.incharge.${suffix}@pict.edu`, role: "INCHARGE", grantedPermissions: ["USERS:EDIT"] });
        const headwarden = await mk({ name: `P1 HW ${suffix}`, email: `p1.hw.${suffix}@pict.edu`, role: "HEADWARDEN" });
        const warden = await mk({ name: `P1 Warden ${suffix}`, email: `p1.warden.${suffix}@pict.edu`, role: "WARDEN" });
        const securityWarden = await mk({ name: `P1 SecWarden ${suffix}`, email: `p1.secwarden.${suffix}@pict.edu`, role: "WARDEN", dashboardPermissions: ["SECURITY"] });
        const plumber = await Staff.create({ name: `P1 Plumber ${suffix}`, email: `p1.plumber.${suffix}@pict.edu`, password: pw, role: "STAFF", departmentId: plumbing._id, authorizedDepartments: [plumbing._id], isActive: true }).then((u) => track("users", u));
        const plumber2 = await Staff.create({ name: `P1 Plumber2 ${suffix}`, email: `p1.plumber2.${suffix}@pict.edu`, password: pw, role: "STAFF", departmentId: plumbing._id, authorizedDepartments: [plumbing._id], isActive: true }).then((u) => track("users", u));
        const supervisor = await Staff.create({ name: `P1 Supervisor ${suffix}`, email: `p1.sup.${suffix}@pict.edu`, password: pw, role: "STAFF", departmentId: plumbing._id, authorizedDepartments: [plumbing._id], isSupervisor: true, isActive: true }).then((u) => track("users", u));
        const onLeave = await Staff.create({ name: `P1 OnLeave ${suffix}`, email: `p1.leave.${suffix}@pict.edu`, password: pw, role: "STAFF", departmentId: plumbing._id, authorizedDepartments: [plumbing._id], availabilityStatus: "ON_LEAVE", isAvailable: false, isActive: true }).then((u) => track("users", u));

        const room = "117";
        const mkStudent = (tag, data = {}) => Student.create({
            name: `P1 ${tag} ${suffix}`, fullName: `P1 ${tag} ${suffix}`, email: `p1${tag.toLowerCase()}${suffix}@ms.pict.edu`, prn: `P1${tag}${suffix}`.toUpperCase(),
            role: "STUDENT", isActive: true, isHostelResident: true, hostelAdmissionStatus: "ACTIVE", doorNumber: room, profileComplete: true, ...data
        }).then((u) => track("users", u));
        let rollSeq = 0;
        const mkRoster = (s, data = {}) => StudentRoster.create({
            email: s.email, prn: s.prn, name: s.name, doorNumber: s.doorNumber || room, rollNumber: `${suffix}${rollSeq++}`,
            branch: "CE", studentMobile: "9876543210", parentMobile: "9876543211", admissionStatus: "APPROVED",
            registrationStatus: "REGISTERED", institution: s.email.endsWith("@ms.pict.edu") ? "PICT" : "External", ...data
        }).then((r) => track("rosters", r));
        const resident = await mkStudent("Res");
        const otherStudent = await mkStudent("Other", { doorNumber: "416" });
        const arReporter = await mkStudent("ArRep", { doorNumber: "415" });
        const externalResident = await mkStudent("Ext", { email: `p1ext${suffix}@gmail.com` });
        for (const s of [resident, otherStudent, arReporter, externalResident]) await mkRoster(s);

        const T = {
            admin: tokenFor(admin), revokedAdmin: tokenFor(revokedAdmin), incharge: tokenFor(incharge), headwarden: tokenFor(headwarden),
            warden: tokenFor(warden), securityWarden: tokenFor(securityWarden), plumber: tokenFor(plumber), supervisor: tokenFor(supervisor),
            onLeave: tokenFor(onLeave), resident: tokenFor(resident), other: tokenFor(otherStudent), ext: tokenFor(externalResident)
        };

        const secretTitle = `P1_SECRET_AR_${suffix}`;
        const arComplaint = track("complaints", await Complaint.create({
            title: secretTitle, description: "Confidential", category: "Anti-Ragging", isAntiRagging: true, isConfidential: true,
            departmentId: arDept._id, studentId: arReporter._id, doorNumber: arReporter.doorNumber, status: "Pending"
        }));

        // ── 1A.1 OTP eligibility ────────────────────────────────────────────────
        await runTest("1. OTP re-login never reactivates a CHECKED_OUT student from an APPROVED roster", async () => {
            const checkedOut = await mkStudent("Out", { hostelAdmissionStatus: "CHECKED_OUT", isHostelResident: false, doorNumber: "" });
            await mkRoster(checkedOut);
            await OTP.create({ email: checkedOut.email, otp: await bcrypt.hash("123456", 4), expiresAt: new Date(Date.now() + 600000), lastSentAt: new Date() });
            created.otps.push(checkedOut.email);
            const res = await httpReq("POST", "/api/auth/student/verify-otp", { body: { email: checkedOut.email, otp: "123456" } });
            const after = await Student.findById(checkedOut._id).lean();
            assert.strictEqual(res.status, 200, `PICT student may still log in as non-resident (got ${res.status})`);
            assert.strictEqual(after.hostelAdmissionStatus, "CHECKED_OUT");
            assert.strictEqual(after.isHostelResident, false);
            assert.ok(!after.doorNumber, "Room must not be restored");
        });

        await runTest("2. External (non-PICT) checked-out student is denied login (RESIDENCY_ENDED)", async () => {
            const extOut = await mkStudent("ExtOut", { email: `p1extout${suffix}@gmail.com`, hostelAdmissionStatus: "CHECKED_OUT", isHostelResident: false, doorNumber: "" });
            await mkRoster(extOut);
            await OTP.create({ email: extOut.email, otp: await bcrypt.hash("654321", 4), expiresAt: new Date(Date.now() + 600000), lastSentAt: new Date() });
            created.otps.push(extOut.email);
            const res = await httpReq("POST", "/api/auth/student/verify-otp", { body: { email: extOut.email, otp: "654321" } });
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.data?.code, "RESIDENCY_ENDED");
        });

        await runTest("3. Non-PICT roster resident cannot file an Anti-Ragging report (INSTITUTIONAL_EMAIL_REQUIRED)", async () => {
            const res = await httpReq("POST", "/api/complaints", { token: T.ext, body: { title: "Ragging report test", description: "x", category: "Anti-Ragging", departmentId: String(arDept._id) } });
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.data?.code, "INSTITUTIONAL_EMAIL_REQUIRED");
        });

        // ── 1A.2 Anti-Ragging isolation ─────────────────────────────────────────
        await runTest("4. Anti-Ragging vault: Main Admin automatic (200), revoked Admin & Incharge blocked (403)", async () => {
            const [a, r, i] = await Promise.all([
                httpReq("GET", "/api/anti-ragging/cases", { token: T.admin }),
                httpReq("GET", "/api/anti-ragging/cases", { token: T.revokedAdmin }),
                httpReq("GET", "/api/anti-ragging/cases", { token: T.incharge })
            ]);
            assert.deepStrictEqual([a.status, r.status, i.status], [200, 403, 403]);
            assert.strictEqual(hasAntiRaggingAccess({ role: "MAIN_ADMIN", revokedPermissions: ["antiragging:view"] }), false);
        });

        await runTest("5. Confidential complaints never leak via top-complainers, room complaints, resident complaints or staff timeline", async () => {
            const [top, roomRes, resRes, timeline] = await Promise.all([
                httpReq("GET", "/api/incharge/top-complainers", { token: T.incharge }),
                httpReq("GET", `/api/services/room/${arReporter.doorNumber}/complaints`, { token: T.warden }),
                httpReq("GET", `/api/residents/${arReporter._id}/complaints`, { token: T.warden }),
                httpReq("GET", `/api/staff-analytics/complaint/${arComplaint._id}/timeline`, { token: T.warden })
            ]);
            assert.strictEqual(top.status, 200);
            assert.ok(!JSON.stringify(top.data).includes(String(arReporter._id)), "AR reporter must not appear in top complainers");
            assert.ok(!JSON.stringify(roomRes.data).includes(secretTitle), "Room complaints leaked confidential title");
            assert.ok(!JSON.stringify(resRes.data).includes(secretTitle), "Resident complaints leaked confidential title");
            assert.notStrictEqual(timeline.status, 200, "Staff analytics timeline must not return a confidential complaint");
        });

        await runTest("6. Complaint mutations on a confidential complaint are blocked for un-cleared management (403)", async () => {
            const [prio, note, assign] = await Promise.all([
                httpReq("PATCH", `/api/complaints/${arComplaint._id}/priority`, { token: T.warden, body: { priority: "High", reason: "test" } }),
                httpReq("POST", `/api/complaints/${arComplaint._id}/admin-note`, { token: T.incharge, body: { note: "peek" } }),
                httpReq("PATCH", `/api/complaints/${arComplaint._id}/assign`, { token: T.warden, body: { staffId: String(plumber._id) } })
            ]);
            for (const r of [prio, note, assign]) {
                assert.strictEqual(r.status, 403);
                assert.strictEqual(r.data?.code, "ANTI_RAGGING_CONFIDENTIALITY_BOUNDARY");
                assert.ok(!JSON.stringify(r.data).includes(secretTitle));
            }
        });

        await runTest("7. Reopen never echoes another student's complaint before the permission check", async () => {
            const reopened = track("complaints", await Complaint.create({
                title: `P1 Reopened ${suffix}`, description: "x", category: "Plumbing", departmentId: plumbing._id,
                studentId: resident._id, doorNumber: room, status: "Reopened"
            }));
            const res = await httpReq("POST", `/api/complaints/${reopened._id}/reopen`, { token: T.other, body: { reason: "not mine" } });
            assert.strictEqual(res.status, 403);
            assert.ok(!res.data?.complaint, "Response must not contain the complaint");
        });

        await runTest("8. SLA breach alerts for confidential complaints only go to Anti-Ragging-cleared roles", async () => {
            const Notification = require("../backend/models/Notification");
            const breached = track("complaints", await Complaint.create({
                title: `P1_SLA_SECRET_${suffix}`, description: "x", category: "Anti-Ragging", isAntiRagging: true, isConfidential: true,
                departmentId: arDept._id, studentId: arReporter._id, doorNumber: arReporter.doorNumber, status: "Pending",
                slaDueAt: new Date(Date.now() - 60000), escalationLevel: 0
            }));
            await checkSLABreaches();
            const notes = await Notification.find({ entityId: String(breached._id) }).lean();
            assert.ok(notes.length > 0, "Expected a confidential SLA notification");
            assert.ok(notes.every((n) => ["ANTI_RAGGING", "MAIN_ADMIN"].includes(n.recipientRole)), `Unexpected recipients: ${notes.map((n) => n.recipientRole)}`);
            assert.ok(notes.every((n) => !String(n.title + n.message).includes(`P1_SLA_SECRET_${suffix}`)), "Title leaked in notification");
            await Notification.deleteMany({ entityId: String(breached._id) });
        });

        // ── 1A.3 password reset & Incharge scope ───────────────────────────────
        await runTest("9. Staff password-reset route: step-up required, never another MAIN_ADMIN, sets tokenInvalidBefore", async () => {
            const noStepUp = await httpReq("POST", `/api/admin/staff/${plumber2._id}/reset-password`, { token: T.admin, body: { newPassword: "NewPass@456" } });
            assert.strictEqual(noStepUp.data?.code, "STEPUP_MFA_REQUIRED");
            await User.updateOne({ _id: admin._id }, { $set: { stepUpVerifiedAt: new Date() } });
            const otherAdmin = await httpReq("POST", `/api/admin/staff/${admin2._id}/reset-password`, { token: T.admin, body: { newPassword: "NewPass@456" } });
            assert.strictEqual(otherAdmin.status, 403);
            assert.strictEqual(otherAdmin.data?.code, "MAIN_ADMIN_PASSWORD_RESET_RESTRICTED");
            const ok = await httpReq("POST", `/api/admin/staff/${plumber2._id}/reset-password`, { token: T.admin, body: { newPassword: "NewPass@456" } });
            assert.strictEqual(ok.status, 200);
            const after = await User.findById(plumber2._id).lean();
            assert.ok(after.tokenInvalidBefore, "tokenInvalidBefore must be set");
        });

        await runTest("10. Incharge cannot edit a Warden or move staff into a confidential department", async () => {
            const editWarden = await httpReq("PATCH", `/api/admin/staff/${warden._id}`, { token: T.incharge, body: { designation: "x" } });
            const toAR = await httpReq("POST", `/api/admin/staff/${plumber2._id}/transfer-department`, { token: T.incharge, body: { targetDepartmentId: String(arDept._id), reason: "test" } });
            assert.strictEqual(editWarden.status, 403);
            assert.strictEqual(editWarden.data?.code, "INCHARGE_SCOPE_RESTRICTED");
            assert.strictEqual(toAR.status, 403);
            assert.strictEqual(toAR.data?.code, "INCHARGE_SCOPE_RESTRICTED");
        });

        // ── 1A.4 Staff department scoping & crash fixes ────────────────────────
        await runTest("11. Staff cannot claim other departments' complaints and unavailable staff cannot claim new work", async () => {
            const elec = track("complaints", await Complaint.create({ title: `P1 Elec ${suffix}`, description: "x", category: "Electrical", departmentId: electrical._id, studentId: resident._id, doorNumber: room, status: "Pending" }));
            const plum = track("complaints", await Complaint.create({ title: `P1 Plum ${suffix}`, description: "x", category: "Plumbing", departmentId: plumbing._id, studentId: resident._id, doorNumber: room, status: "Pending", priority: "Normal" }));
            const cross = await httpReq("PATCH", `/api/complaints/${elec._id}/status`, { token: T.plumber, body: { status: "In Progress" } });
            const leave = await httpReq("PATCH", `/api/complaints/${plum._id}/status`, { token: T.onLeave, body: { status: "In Progress" } });
            assert.strictEqual(cross.status, 403);
            assert.strictEqual(cross.data?.code, "UNAUTHORIZED_DEPARTMENT_ACCESS");
            assert.strictEqual(leave.status, 403);
            assert.strictEqual(leave.data?.code, "EMPLOYEE_UNAVAILABLE");
        });

        await runTest("12. Supervisor assign & complaint timeline endpoints work (no undefined-variable crash) and stay department-scoped", async () => {
            const plum = track("complaints", await Complaint.create({ title: `P1 Assign ${suffix}`, description: "x", category: "Plumbing", departmentId: plumbing._id, studentId: resident._id, doorNumber: room, status: "Pending" }));
            const elec = track("complaints", await Complaint.create({ title: `P1 ElecAssign ${suffix}`, description: "x", category: "Electrical", departmentId: electrical._id, studentId: resident._id, doorNumber: room, status: "Pending" }));
            const ok = await httpReq("POST", `/api/staff/complaint/${plum._id}/assign`, { token: T.supervisor, body: { staffId: String(plumber._id) } });
            assert.strictEqual(ok.status, 200, `assign returned ${ok.status}: ${ok.data?.message || ok.data?.error}`);
            const timeline = await httpReq("GET", `/api/staff/complaint/${plum._id}/events`, { token: T.plumber });
            assert.strictEqual(timeline.status, 200, `timeline returned ${timeline.status}`);
            const crossDept = await httpReq("POST", `/api/staff/complaint/${elec._id}/assign`, { token: T.supervisor, body: { staffId: String(plumber._id) } });
            assert.ok([400, 403].includes(crossDept.status), `cross-department assign returned ${crossDept.status}`);
        });

        // ── 1A.5 Security clearance (backend mirror of the route guard) ─────────
        await runTest("13. Security desk: SECURITY-cleared Warden allowed (200), plain Warden blocked (403)", async () => {
            const [cleared, plain] = await Promise.all([
                httpReq("GET", "/api/security/incidents", { token: T.securityWarden }),
                httpReq("GET", "/api/security/incidents", { token: T.warden })
            ]);
            assert.deepStrictEqual([cleared.status, plain.status], [200, 403]);
        });

        // ── 1A.6 Bulk checkout revocation & step-up on RBAC ─────────────────────
        await runTest("14. Bulk term checkout revokes issued access tokens (tokenInvalidBefore) and blocks the old token", async () => {
            const leaver = await mkStudent("Leaver", { doorNumber: "" });
            const leaverToken = tokenFor(leaver);
            await new Promise((r) => setTimeout(r, 1100));
            const res = await httpReq("POST", "/api/residents/term-turnover/apply", { token: T.headwarden, body: { residentIds: [String(leaver._id)], action: "CHECK_OUT", reason: "Term end", confirmApply: true } });
            assert.strictEqual(res.status, 200, `apply returned ${res.status}`);
            const after = await User.findById(leaver._id).lean();
            assert.ok(after.tokenInvalidBefore, "tokenInvalidBefore must be set");
            const me = await httpReq("GET", "/api/auth/me", { token: leaverToken });
            assert.strictEqual(me.status, 401);
        });

        await runTest("15. RBAC role toggle requires recent step-up MFA (STEPUP_MFA_REQUIRED)", async () => {
            const res = await httpReq("POST", "/api/admin/permissions/role/toggle", { token: tokenFor(admin2), body: { role: "WARDEN", permission: "reports:view", enabled: false, reason: "test" } });
            assert.strictEqual(res.status, 403);
            assert.strictEqual(res.data?.code, "STEPUP_MFA_REQUIRED");
        });

        // ── 1B.8 / 1B.9 Routing, escalation, priority ──────────────────────────
        await runTest("16. lastAssignedAt is a declared User field (round-robin can read it)", async () => {
            assert.ok(User.schema.path("lastAssignedAt"), "lastAssignedAt must be declared on UserSchema");
            const when = new Date("2026-01-01T00:00:00Z");
            await User.collection.updateOne({ _id: plumber._id }, { $set: { lastAssignedAt: when } });
            const reread = await User.findById(plumber._id);
            assert.strictEqual(reread.lastAssignedAt?.toISOString(), when.toISOString());
        });

        await runTest("17. SLA breach scan flags once and never raises the escalation level (no double escalation)", async () => {
            const c = track("complaints", await Complaint.create({ title: `P1 SLA ${suffix}`, description: "x", category: "Plumbing", departmentId: plumbing._id, studentId: resident._id, doorNumber: room, status: "Pending", slaDueAt: new Date(Date.now() - 60000), escalationLevel: 0 }));
            await checkSLABreaches();
            const second = await checkSLABreaches();
            const after = await Complaint.findById(c._id).lean();
            assert.strictEqual(after.slaBreached, true);
            assert.strictEqual(after.escalationLevel, 0, "checkSLABreaches must not change escalationLevel");
            assert.ok(!(await Complaint.exists({ _id: c._id, slaBreached: { $ne: true } })));
            assert.ok(typeof second === "number");
        });

        await runTest("18. 'Medium' category priority normalizes to 'Normal' and category defaultPriority applies to new complaints", async () => {
            const cat = await ComplaintCategory.create({ name: `P1 Cat ${suffix}`, code: `P1CAT${suffix}`, departmentId: plumbing._id, defaultPriority: "Medium" });
            track("categories", cat);
            assert.strictEqual(cat.defaultPriority, "Normal");
            const highCat = await ComplaintCategory.create({ name: `P1 HighCat ${suffix}`, code: `P1HIGH${suffix}`, departmentId: plumbing._id, defaultPriority: "High" });
            track("categories", highCat);
            const res = await httpReq("POST", "/api/complaints", { token: T.resident, body: { title: `P1 Priority ${suffix}`, description: "leak", category: highCat.name, departmentId: String(plumbing._id), idempotencyKey: `p1prio${suffix}` } });
            assert.strictEqual(res.status, 201, `create returned ${res.status}: ${res.data?.message}`);
            const id = res.data?.complaint?._id;
            if (id) created.complaints.push(id);
            const stored = await Complaint.findById(id).lean();
            assert.strictEqual(stored.priority, "High");
        });

        // ── 1B.10 Department policy, flags & audit diffs ───────────────────────
        await runTest("19. Department policy validation, flag guardrail and before/after AuditLog diff", async () => {
            const dept = track("depts", await Department.create({ name: `P1 Dept ${suffix}`, code: `P1D${suffix}`, flags: { confidential: false } }));
            const bad = await httpReq("PATCH", `/api/admin/departments/${dept._id}`, { token: T.admin, body: { escalationPolicy: { priorityThresholdsHours: { emergency: 10, high: 2 } } } });
            assert.strictEqual(bad.status, 400);
            assert.strictEqual(bad.data?.code, "INVALID_POLICY_CONFIGURATION");
            const arOff = await httpReq("PATCH", `/api/admin/departments/${arDept._id}`, { token: T.admin, body: { flags: { confidential: false } } });
            assert.strictEqual(arOff.status, 400, "Anti-Ragging confidentiality must be irreversible");
            const good = await httpReq("PATCH", `/api/admin/departments/${dept._id}`, { token: T.admin, body: { workloadPolicy: { autoReassignOnAckTimeout: true, weightOverdue: 3 }, escalationPolicy: { startDeadlineMinutes: 90 }, flags: { allowsNonResidents: true }, reason: "P1 test" } });
            assert.strictEqual(good.status, 200, `valid update returned ${good.status}: ${good.data?.message}`);
            const saved = await Department.findById(dept._id).lean();
            assert.strictEqual(saved.workloadPolicy.autoReassignOnAckTimeout, true);
            assert.strictEqual(saved.escalationPolicy.startDeadlineMinutes, 90);
            assert.strictEqual(saved.flags.allowsNonResidents, true);
            const audit = await AuditLog.findOne({ action: "DEPARTMENT_UPDATED", "target.id": dept._id }).sort({ _id: -1 }).lean();
            const paths = (audit?.details?.changes || []).map((c) => c.path);
            assert.ok(paths.includes("workloadPolicy.autoReassignOnAckTimeout") && paths.includes("flags.allowsNonResidents"), `diff paths: ${paths}`);
            await AuditLog.deleteMany({ "target.id": dept._id });
        });

        await runTest("20. System departments carry migrated behaviour flags", async () => {
            const [ar, sec, wifi] = await Promise.all(["ANTI_RAGGING", "SECURITY", "WIFI"].map((code) => Department.findOne({ code }).lean()));
            assert.strictEqual(ar.flags?.confidential, true);
            assert.strictEqual(sec.flags?.securityDesk, true);
            assert.strictEqual(wifi.flags?.networkService, true);
        });

        // ── 1B.11 Room inventory ───────────────────────────────────────────────
        await runTest("21. Room inventory API serves the authoritative inventory to staff roles and blocks students", async () => {
            const [w, s] = await Promise.all([
                httpReq("GET", "/api/rooms/inventory", { token: T.warden }),
                httpReq("GET", "/api/rooms/inventory", { token: T.resident })
            ]);
            assert.strictEqual(w.status, 200);
            assert.strictEqual(w.data.totalRooms, 77);
            assert.strictEqual(w.data.floors.length, 5);
            assert.strictEqual(w.data.floors[4].last, "509");
            assert.strictEqual(s.status, 403);
        });
    } catch (err) {
        console.error("Fatal setup error:", err);
        failed++;
    } finally {
        await Complaint.deleteMany({ _id: { $in: created.complaints } });
        await ComplaintCategory.deleteMany({ _id: { $in: created.categories } });
        await Department.deleteMany({ _id: { $in: created.depts } });
        await StudentRoster.deleteMany({ _id: { $in: created.rosters } });
        await OTP.deleteMany({ email: { $in: created.otps } });
        await User.deleteMany({ _id: { $in: created.users } });
        await mongoose.disconnect();
        console.log(`\nPHASE 1 SECURITY FOUNDATIONS SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
        process.exit(failed > 0 ? 1 : 0);
    }
})();
