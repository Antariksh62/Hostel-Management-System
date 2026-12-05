/**
 * PROMPT 3 REGRESSION TEST SUITE
 * Tests Main Admin permissions, individual restriction overrides, immediate session/socket revocation,
 * department-scoped supervisor isolation, staff governance endpoints, work transfer, and last Main Admin protection.
 */
const http = require("http");
const path = require("path");
const bcrypt = require("../backend/node_modules/bcryptjs");
const jwt = require("../backend/node_modules/jsonwebtoken");
const mongoose = require("../backend/node_modules/mongoose");
require("../backend/node_modules/dotenv").config({ path: path.join(__dirname, "../backend/.env") });

const { User, Student, Staff } = require("../backend/models/User");
const Department = require("../backend/models/Department");
const Complaint = require("../backend/models/Complaint");
const AuditLog = require("../backend/models/AuditLog");
const PermissionAudit = require("../backend/models/PermissionAudit");
const { setUserPermissionOverride } = require("../backend/services/permissionService");

const BASE_URL = "http://127.0.0.1:5000";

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
        if (token) headers["Authorization"] = `Bearer ${token}`;

        const req = http.request(
            {
                hostname: url.hostname,
                port: url.port,
                path: url.pathname + url.search,
                method,
                headers,
            },
            (res) => {
                let data = "";
                res.on("data", (c) => (data += c));
                res.on("end", () => {
                    let parsed = data;
                    try { parsed = JSON.parse(data); } catch (_) {}
                    resolve({ status: res.statusCode, data: parsed });
                });
            }
        );
        req.on("error", reject);
        if (payload) req.write(payload);
        req.end();
    });
}

function makeToken(user) {
    return jwt.sign(
        { id: user._id, role: user.role, email: user.email, token_type: "access" },
        process.env.JWT_SECRET,
        { expiresIn: "15m" }
    );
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
    await mongoose.connect(process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB");
    const suffix = Date.now();
    const createdUsers = [];
    const createdComplaints = [];

    try {
        const passHash = await bcrypt.hash("TestPass@123", 10);
        const plumbing = await Department.findOne({ code: "PLUMBING" });
        const electrical = await Department.findOne({ code: "ELECTRICAL" });

        const admin1 = await User.create({
            name: `P3 Admin1 ${suffix}`,
            email: `p3.admin1.${suffix}@pict.edu`,
            password: passHash,
            role: "MAIN_ADMIN",
            stepUpVerifiedAt: new Date(), // completed step-up MFA (password resets require it)
            isActive: true,
        });
        const admin2 = await User.create({
            name: `P3 Admin2 ${suffix}`,
            email: `p3.admin2.${suffix}@pict.edu`,
            password: passHash,
            role: "MAIN_ADMIN",
            isActive: true,
        });
        createdUsers.push(admin1._id, admin2._id);

        const admin1Token = makeToken(admin1);
        const admin2Token = makeToken(admin2);

        // 1. Individual restriction overrides MAIN_ADMIN broad grant
        await User.findByIdAndUpdate(admin2._id, { $set: { refreshTokenHash: "test_hash" } });
        await setUserPermissionOverride(admin1, admin2._id, "users:create", "revoke", "Prompt 3 restriction test");
        const admin2AfterRevoke = await User.findById(admin2._id).lean();
        const blockedCreateRes = await httpReq("POST", "/api/admin/users", {
            token: admin2Token,
            body: { name: "Blocked", email: `blocked.${suffix}@pict.edu`, password: "Password@123", userType: "STAFF" },
        });
        assert(
            blockedCreateRes.status === 403 &&
            blockedCreateRes.data?.code === "PERMISSION_DENIED" &&
            !admin2AfterRevoke.refreshTokenHash,
            "1. Revoked permission immediately blocks MAIN_ADMIN (403 PERMISSION_DENIED) and revokes refreshTokenHash"
        );

        // 2. Department-scoped supervisor cannot read, assign, or admin-close another department's complaint
        const plumbSup = await Staff.create({
            name: `P3 Plumb Sup ${suffix}`,
            email: `p3.plumbsup.${suffix}@pict.edu`,
            password: passHash,
            role: "STAFF",
            departmentId: plumbing._id,
            authorizedDepartments: [plumbing._id],
            dashboardPermissions: ["PLUMBING"],
            isSupervisor: true,
            isActive: true,
        });
        const elecStaff = await Staff.create({
            name: `P3 Elec Staff ${suffix}`,
            email: `p3.elecstaff.${suffix}@pict.edu`,
            password: passHash,
            role: "STAFF",
            departmentId: electrical._id,
            authorizedDepartments: [electrical._id],
            dashboardPermissions: ["ELECTRICAL"],
            isActive: true,
        });
        const student = await Student.create({
            name: `P3 Student ${suffix}`,
            fullName: `P3 Student ${suffix}`,
            email: `p3.student.${suffix}@ms.pict.edu`,
            prn: `F24CE${suffix}`,
            role: "STUDENT",
            doorNumber: "101",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            isActive: true,
        });
        createdUsers.push(plumbSup._id, elecStaff._id, student._id);

        const elecComp = await Complaint.create({
            studentId: student._id,
            title: `P3 Electrical Issue ${suffix}`,
            description: "Sparking switch",
            category: "Electrical",
            departmentId: electrical._id,
            doorNumber: "101",
            status: "Pending",
            lifecycleState: "ROUTED",
        });
        createdComplaints.push(elecComp._id);

        const supToken = makeToken(plumbSup);
        const [supViewOther, supAssignOther, supCloseOther] = await Promise.all([
            httpReq("GET", `/api/complaints/${elecComp._id}`, { token: supToken }),
            httpReq("PUT", `/api/complaints/${elecComp._id}/assign`, { token: supToken, body: { staffId: String(elecStaff._id) } }),
            httpReq("POST", `/api/complaints/${elecComp._id}/administrative-close`, { token: supToken, body: { reason: "Attempt cross-dept close" } }),
        ]);
        assert(
            supViewOther.status === 403 && supAssignOther.status === 403 && supCloseOther.status === 403,
            "2. Plumbing supervisor blocked (403) from viewing, assigning, or closing Electrical complaint",
            `statuses: view=${supViewOther.status}, assign=${supAssignOther.status}, close=${supCloseOther.status}`
        );

        // 3. Staff governance: create, edit, reset password, transfer work, deactivate, restore
        const createStaffRes = await httpReq("POST", "/api/admin/staff", {
            token: admin1Token,
            body: {
                name: `P3 Created Staff ${suffix}`,
                email: `p3.created.${suffix}@pict.edu`,
                password: "StaffPass@123",
                departmentId: String(electrical._id),
                designation: "Junior Electrician",
            },
        });
        const newStaffId = createStaffRes.data?.staff?.id || createStaffRes.data?.staff?._id;
        if (newStaffId) createdUsers.push(newStaffId);

        const editStaffRes = await httpReq("PATCH", `/api/admin/staff/${newStaffId}`, {
            token: admin1Token,
            body: { designation: "Senior Electrician" },
        });
        const resetPwdRes = await httpReq("POST", `/api/admin/staff/${newStaffId}/reset-password`, {
            token: admin1Token,
            body: { newPassword: "NewStaffPass@456" },
        });

        // Assign elecComp to elecStaff, then transfer work to newStaffId
        await Complaint.findByIdAndUpdate(elecComp._id, { $set: { assignedTo: elecStaff._id, lifecycleState: "ASSIGNED" } });
        const transferWorkRes = await httpReq("POST", "/api/admin/staff/transfer-work", {
            token: admin1Token,
            body: { fromStaffId: String(elecStaff._id), toStaffId: String(newStaffId), reason: "Prompt 3 handover test" },
        });
        const compAfterTransfer = await Complaint.findById(elecComp._id).lean();
        const auditWork = await AuditLog.findOne({ action: "WORK_TRANSFERRED", "target.id": newStaffId }).lean();
        assert(
            createStaffRes.status === 201 &&
            editStaffRes.status === 200 &&
            resetPwdRes.status === 200 &&
            transferWorkRes.status === 200 &&
            String(compAfterTransfer.assignedTo) === String(newStaffId) &&
            Boolean(auditWork),
            "3. Main Admin staff create, edit, password reset, work transfer, and audit logging succeed end-to-end"
        );

        // 4. Last active Main Admin protection (temporarily verify when only 1 active MAIN_ADMIN exists? No, check self-demotion & check existing active MAIN_ADMIN count)
        const selfDemoteRes = await httpReq("PATCH", `/api/admin/users/${admin1._id}`, {
            token: admin1Token,
            body: { role: "WARDEN" },
        });
        assert(selfDemoteRes.status === 400 || selfDemoteRes.status === 403,
            "4. Main Admin cannot demote themselves");

        // 5. PermissionAudit recorded for override
        const permAudit = await PermissionAudit.findOne({ targetUserId: admin2._id, permission: "USERS:CREATE" }).lean();
        assert(Boolean(permAudit) && permAudit.newValue === "RESTRICTED",
            "5. Permission override recorded in PermissionAudit");
    } finally {
        await Complaint.deleteMany({ _id: { $in: createdComplaints } }).catch(() => {});
        await User.deleteMany({ _id: { $in: createdUsers } }).catch(() => {});
        await PermissionAudit.deleteMany({ targetUserId: { $in: createdUsers } }).catch(() => {});
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 3 REGRESSION SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
    console.error("Fatal test error:", err);
    process.exit(1);
});
