/**
 * PHASE 2.1 — Capability & scope authorization engine, Explain Access, first-class clearances.
 * Requires the backend running on :5000 against the MONGO_URI in backend/.env.
 * Creates uniquely-suffixed records and removes only those records afterwards.
 */
const assert = require("assert");
const http = require("http");
const path = require("path");
require("../backend/node_modules/dotenv").config({ path: path.resolve(__dirname, "../backend/.env"), quiet: true });
const mongoose = require("../backend/node_modules/mongoose");
const jwt = require("../backend/node_modules/jsonwebtoken");

const { User, getOrRegisterRoleModel } = require("../backend/models/User");
const RolePermission = require("../backend/models/RolePermission");
const Complaint = require("../backend/models/Complaint");
const Department = require("../backend/models/Department");
const ActingDelegation = require("../backend/models/ActingDelegation");
const AuditLog = require("../backend/models/AuditLog");
const { setUserPermissionOverride } = require("../backend/services/permissionService");
const { getUserScope } = require("../backend/services/accessPolicy");
const { expireClearances, listClearances } = require("../backend/services/clearanceService");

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
    const created = { users: [], roles: [], complaints: [], delegations: [] };

    try {
        const plumbing = await Department.findOne({ code: "PLUMBING" });
        const electrical = await Department.findOne({ code: "ELECTRICAL" });
        assert.ok(plumbing && electrical, "System departments must exist");

        const mkRole = async (code, permissions, scope = "INSTITUTION") => {
            const r = await RolePermission.create({ role: code, displayName: code, isSystem: false, scope, permissions });
            created.roles.push(r._id);
            return r;
        };
        const mk = async (data) => {
            const u = await getOrRegisterRoleModel(data.role).create({ isActive: true, password: "x", ...data });
            created.users.push(u._id);
            return u;
        };

        const opsRole = `P2OPS${suffix}`;
        const deptRole = `P2DEPT${suffix}`;
        const bareRole = `P2BARE${suffix}`;
        await mkRole(opsRole, ["DASHBOARD:WARDEN", "COMPLAINTS:VIEW", "DASHBOARD:HEAD_WARDEN", "STAFF:CREATE"]);
        await mkRole(deptRole, ["DASHBOARD:WARDEN", "COMPLAINTS:VIEW"], "DEPARTMENT");
        await mkRole(bareRole, ["COMPLAINTS:VIEW"]);

        const admin = await mk({ name: `P2 Admin ${suffix}`, email: `p2.admin.${suffix}@pict.edu`, role: "MAIN_ADMIN" });
        const opsUser = await mk({ name: `P2 Ops ${suffix}`, email: `p2.ops.${suffix}@pict.edu`, role: opsRole });
        const deptUser = await mk({ name: `P2 Dept ${suffix}`, email: `p2.dept.${suffix}@pict.edu`, role: deptRole, departmentId: plumbing._id });
        const bareUser = await mk({ name: `P2 Bare ${suffix}`, email: `p2.bare.${suffix}@pict.edu`, role: bareRole });
        const warden = await mk({ name: `P2 Warden ${suffix}`, email: `p2.warden.${suffix}@pict.edu`, role: "WARDEN" });
        const suspendedWarden = await mk({ name: `P2 SuspWarden ${suffix}`, email: `p2.susp.${suffix}@pict.edu`, role: "WARDEN", revokedPermissions: ["DASHBOARD:WARDEN"] });
        const delegatedWarden = await mk({ name: `P2 DelWarden ${suffix}`, email: `p2.delw.${suffix}@pict.edu`, role: "WARDEN" });
        const student = await mk({ name: `P2 Student ${suffix}`, email: `p2.stu.${suffix}@ms.pict.edu`, prn: `P2STU${suffix}`, role: "STUDENT", grantedPermissions: ["DASHBOARD:WARDEN"] });

        const T = {
            admin: tokenFor(admin), ops: tokenFor(opsUser), dept: tokenFor(deptUser), bare: tokenFor(bareUser),
            warden: tokenFor(warden), suspended: tokenFor(suspendedWarden), delegated: tokenFor(delegatedWarden), student: tokenFor(student)
        };

        const mkComplaint = async (title, dept, door) => {
            const c = await Complaint.create({ title, description: "x", category: dept.name, departmentId: dept._id, studentId: student._id, doorNumber: door, status: "Pending" });
            created.complaints.push(c._id);
            return c;
        };
        const plumbComplaint = await mkComplaint(`P2 Plumb ${suffix}`, plumbing, "301");
        const elecComplaint = await mkComplaint(`P2 Elec ${suffix}`, electrical, "101");

        await runTest("1. Custom role composed with DASHBOARD:WARDEN passes the warden gate; a role without it is denied", async () => {
            const [ok, denied] = await Promise.all([
                httpReq("GET", "/api/incidents", { token: T.ops }),
                httpReq("GET", "/api/incidents", { token: T.bare })
            ]);
            assert.strictEqual(ok.status, 200, `ops got ${ok.status}`);
            assert.strictEqual(denied.status, 403);
            assert.strictEqual(denied.data?.code, "ACCESS_GATE_DENIED");
        });

        await runTest("2. Non-delegable gates (management console, staff lifecycle) stay closed to custom roles even with STAFF:CREATE", async () => {
            const [settings, staffCreate] = await Promise.all([
                httpReq("GET", "/api/admin/settings", { token: T.ops }),
                httpReq("POST", "/api/admin/staff", { token: T.ops, body: { name: "x", email: `p2.x.${suffix}@pict.edu`, password: "Passw0rd!" } })
            ]);
            assert.strictEqual(settings.status, 403);
            assert.strictEqual(staffCreate.status, 403);
        });

        await runTest("3. Individually revoking a warden's DASHBOARD:WARDEN suspends their role baseline", async () => {
            const [active, suspended] = await Promise.all([
                httpReq("GET", "/api/incidents", { token: T.warden }),
                httpReq("GET", "/api/incidents", { token: T.suspended })
            ]);
            assert.deepStrictEqual([active.status, suspended.status], [200, 403]);
        });

        await runTest("4. Students never gain staff capabilities (stored grant ignored; new grant rejected)", async () => {
            const res = await httpReq("GET", "/api/incidents", { token: T.student });
            assert.strictEqual(res.status, 403);
            await assert.rejects(
                () => setUserPermissionOverride(admin, student._id, "complaints:assign", "grant", "test"),
                /students can never be granted/i
            );
        });

        async function assertHandlingRequired(viewer, token) {
            const queue = () => httpReq("GET", `/api/complaints/all?search=${suffix}`, { token });
            const detail = id => httpReq("GET", `/api/complaints/${id}`, { token });
            const titles = res => {
                assert.strictEqual(res.status, 200);
                return (Array.isArray(res.data) ? res.data : res.data.complaints).map(complaint => complaint.title);
            };

            // Workflow audit §25: scope alone does not make the viewer a handler.
            assert.deepStrictEqual(titles(await queue()), []);
            assert.strictEqual((await detail(plumbComplaint._id)).status, 403);

            await Complaint.updateOne({ _id: plumbComplaint._id }, { $set: { assignedTo: viewer._id } });
            try {
                assert.deepStrictEqual(titles(await queue()), [plumbComplaint.title]);
                assert.strictEqual((await detail(plumbComplaint._id)).status, 200);
                assert.strictEqual((await detail(elecComplaint._id)).status, 403);
            } finally {
                await Complaint.updateOne({ _id: plumbComplaint._id }, { $unset: { assignedTo: 1 } });
            }
        }

        await runTest("5. Department scope requires a complaint handling relationship", async () => {
            await assertHandlingRequired(deptUser, T.dept);
        });

        await runTest("6. Acting Warden floor scope preserves the complaint handling requirement", async () => {
            const d = await ActingDelegation.create({
                grantedBy: admin._id, delegatee: delegatedWarden._id, responsibility: "ACTING_WARDEN", floorScope: ["3"],
                startsAt: new Date(Date.now() - 60000), endsAt: new Date(Date.now() + 3600000), reason: "P2 test", status: "ACTIVE"
            });
            created.delegations.push(d._id);
            const scope = await getUserScope(delegatedWarden);
            assert.deepStrictEqual(scope.floors, ["3"]);
            await assertHandlingRequired(delegatedWarden, T.delegated);
        });

        await runTest("7. Explain Access reports gate decisions with sources and a capability trail", async () => {
            const res = await httpReq("GET", `/api/admin/access/explain?userId=${opsUser._id}&capability=dashboard:warden`, { token: T.admin });
            assert.strictEqual(res.status, 200, `explain returned ${res.status}`);
            const gate = (k) => res.data.gates.find((g) => g.key === k);
            assert.strictEqual(gate("WARDEN_OPS").allowed, true);
            assert.strictEqual(gate("WARDEN_OPS").via, "CAPABILITY");
            assert.match(gate("WARDEN_OPS").reason, /permission matrix/);
            assert.strictEqual(gate("MANAGEMENT").allowed, false);
            assert.match(gate("MANAGEMENT").reason, /non-delegable/);
            assert.strictEqual(gate("ANTI_RAGGING_VAULT").allowed, false);
            assert.strictEqual(res.data.capabilityCheck.allowed, true);
            assert.ok(res.data.user.isSystemRole === false);
        });

        await runTest("8. Clearance grant requires step-up, is guarded for students, opens the Security desk, and revoke closes it", async () => {
            const noStep = await httpReq("POST", "/api/admin/clearances", { token: T.admin, body: { userId: String(warden._id), clearance: "SECURITY", reason: "P2 test" } });
            assert.strictEqual(noStep.data?.code, "STEPUP_MFA_REQUIRED");
            await User.updateOne({ _id: admin._id }, { $set: { stepUpVerifiedAt: new Date() } });
            const toStudent = await httpReq("POST", "/api/admin/clearances", { token: T.admin, body: { userId: String(student._id), clearance: "SECURITY", reason: "P2 test" } });
            assert.strictEqual(toStudent.status, 403);
            const grant = await httpReq("POST", "/api/admin/clearances", { token: T.admin, body: { userId: String(warden._id), clearance: "SECURITY", reason: "Night patrol coverage" } });
            assert.strictEqual(grant.status, 201, `grant returned ${grant.status}: ${grant.data?.message}`);
            const desk = await httpReq("GET", "/api/security/incidents", { token: tokenFor(warden) });
            assert.strictEqual(desk.status, 200);
            const register = await httpReq("GET", "/api/admin/clearances", { token: T.admin });
            const row = register.data.rows.find((r) => String(r.userId) === String(warden._id) && r.clearance === "SECURITY");
            assert.ok(row && row.status === "ACTIVE" && row.reason === "Night patrol coverage", `row: ${JSON.stringify(row)}`);
            const revoke = await httpReq("POST", `/api/admin/clearances/${warden._id}/SECURITY/revoke`, { token: T.admin, body: { reason: "Patrol rotation ended" } });
            assert.strictEqual(revoke.status, 200);
            const after = await httpReq("GET", "/api/security/incidents", { token: tokenFor(warden) });
            assert.strictEqual(after.status, 403);
        });

        await runTest("9. Expired clearances are revoked by the scheduler job with an audit entry", async () => {
            await User.updateOne({ _id: delegatedWarden._id }, {
                $push: { clearanceGrants: { clearance: "SECURITY", reason: "temp", grantedBy: admin._id, grantedAt: new Date(Date.now() - 86400000), expiresAt: new Date(Date.now() - 1000), lastCertifiedAt: new Date() } },
                $addToSet: { dashboardPermissions: "SECURITY" }
            });
            const result = await expireClearances();
            assert.ok(result.expired >= 1);
            const after = await User.findById(delegatedWarden._id).lean();
            assert.ok(!(after.dashboardPermissions || []).includes("SECURITY"), "SECURITY flag must be removed");
            assert.ok(await AuditLog.exists({ action: "CLEARANCE_EXPIRED", "target.id": delegatedWarden._id }));
        });

        await runTest("10. Recertification status: stale grants are RECERT_DUE and legacy flags are UNTRACKED", async () => {
            await User.updateOne({ _id: opsUser._id }, {
                $push: { clearanceGrants: { clearance: "SECURITY", reason: "old", grantedBy: admin._id, grantedAt: new Date(Date.now() - 200 * 86400000), lastCertifiedAt: new Date(Date.now() - 100 * 86400000) } },
                $addToSet: { dashboardPermissions: { $each: ["SECURITY", "ANTI_RAGGING"] } }
            });
            const { rows } = await listClearances();
            const mine = rows.filter((r) => String(r.userId) === String(opsUser._id));
            assert.strictEqual(mine.find((r) => r.clearance === "SECURITY")?.status, "RECERT_DUE");
            assert.strictEqual(mine.find((r) => r.clearance === "ANTI_RAGGING")?.status, "UNTRACKED");
            const recert = await httpReq("POST", `/api/admin/clearances/${opsUser._id}/ANTI_RAGGING/recertify`, { token: T.admin, body: { reason: "Committee roster confirmed" } });
            assert.strictEqual(recert.status, 200);
            const { rows: after } = await listClearances();
            assert.strictEqual(after.find((r) => String(r.userId) === String(opsUser._id) && r.clearance === "ANTI_RAGGING")?.status, "ACTIVE");
        });

        await runTest("11. /api/auth/me exposes effective permissions for capability-based navigation", async () => {
            const res = await httpReq("GET", "/api/auth/me", { token: T.ops });
            assert.strictEqual(res.status, 200);
            assert.ok(res.data.user.permissions.includes("DASHBOARD:WARDEN"));
        });
    } catch (err) {
        console.error("Fatal setup error:", err);
        failed++;
    } finally {
        await ActingDelegation.deleteMany({ _id: { $in: created.delegations } });
        await Complaint.deleteMany({ _id: { $in: created.complaints } });
        await RolePermission.deleteMany({ _id: { $in: created.roles } });
        // PermissionAudit records are immutable by design and are intentionally left in place
        await AuditLog.deleteMany({ "target.id": { $in: created.users } });
        await User.deleteMany({ _id: { $in: created.users } });
        await mongoose.disconnect();
        console.log(`\nPHASE 2.1 ACCESS ENGINE SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
        process.exit(failed > 0 ? 1 : 0);
    }
})();
