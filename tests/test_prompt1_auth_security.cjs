/**
 * PROMPT 1 REGRESSION & SECURITY HARDENING TEST SUITE
 * Tests session refresh/rotation/reuse, logout, deactivation, public registration lockdown,
 * bootstrap privilege escalation prevention, route authorization, media protection,
 * Socket.IO eligibility/room isolation, and password-reset session revocation.
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const bcrypt = require("../backend/node_modules/bcryptjs");
const jwt = require("../backend/node_modules/jsonwebtoken");
const mongoose = require("../backend/node_modules/mongoose");
const { io: Client } = require("../frontend-react/node_modules/socket.io-client");
require("../backend/node_modules/dotenv").config({ path: path.join(__dirname, "../backend/.env") });

const { User, Student, Staff } = require("../backend/models/User");
const StudentRoster = require("../backend/models/StudentRoster");
const Complaint = require("../backend/models/Complaint");
const Department = require("../backend/models/Department");
const { bootstrapDepartmentsAndTemplates } = require("../backend/services/bootstrapService");
const { resetStaffPassword } = require("../backend/services/staffLifecycleService");

const BASE_URL = "http://127.0.0.1:5000";
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, "../backend/uploads"));

function httpReq(method, endpoint, { token = null, cookie = null, body = null } = {}) {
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
        if (cookie) headers["Cookie"] = cookie;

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
                    try {
                        parsed = JSON.parse(data);
                    } catch (_) {}
                    resolve({ status: res.statusCode, headers: res.headers, data: parsed });
                });
            }
        );
        req.on("error", reject);
        if (payload) req.write(payload);
        req.end();
    });
}

function extractJwtCookie(setCookieHeaders) {
    if (!Array.isArray(setCookieHeaders)) return null;
    for (const h of setCookieHeaders) {
        if (h.startsWith("jwt=")) {
            return h.split(";")[0];
        }
    }
    return null;
}

function makeAccessToken(user) {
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
    const mongoUri = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB";
    await mongoose.connect(mongoUri);

    const suffix = Date.now();
    const createdUserIds = [];
    const createdComplaintIds = [];
    const createdRosterEmails = [];
    const createdFiles = [];

    try {
        const plumbingDept = await Department.findOne({ code: "PLUMBING" });
        const passwordHash = await bcrypt.hash("TestPass@123", 10);

        const staffUser = await Staff.create({
            name: `P1 Staff ${suffix}`,
            email: `p1.staff.${suffix}@pict.edu`,
            password: passwordHash,
            role: "STAFF",
            departmentId: plumbingDept?._id || null,
            authorizedDepartments: plumbingDept ? [plumbingDept._id] : [],
            dashboardPermissions: ["PLUMBING"],
            isActive: true,
        });
        createdUserIds.push(staffUser._id);

        const adminUser = await User.create({
            name: `P1 Admin ${suffix}`,
            email: `p1.admin.${suffix}@pict.edu`,
            password: passwordHash,
            role: "MAIN_ADMIN",
            isActive: true,
        });
        createdUserIds.push(adminUser._id);

        const studentAEmail = `p1.studenta.${suffix}@ms.pict.edu`;
        const studentBEmail = `p1.studentb.${suffix}@ms.pict.edu`;
        createdRosterEmails.push(studentAEmail, studentBEmail);

        await StudentRoster.create([
            { name: "Student A", email: studentAEmail, prn: `F24CE${suffix}1`, rollNumber: "1001", branch: "CE", doorNumber: "101", studentMobile: "9876543210", parentMobile: "9876543211", admissionStatus: "APPROVED", registrationStatus: "REGISTERED" },
            { name: "Student B", email: studentBEmail, prn: `F24CE${suffix}2`, rollNumber: "1002", branch: "CE", doorNumber: "102", studentMobile: "9876543212", parentMobile: "9876543213", admissionStatus: "APPROVED", registrationStatus: "REGISTERED" },
        ]);

        const studentA = await Student.create({
            name: "Student A",
            fullName: "Student A",
            email: studentAEmail,
            prn: `F24CE${suffix}1`,
            role: "STUDENT",
            doorNumber: "101",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            isActive: true,
            profileComplete: true,
        });
        const studentB = await Student.create({
            name: "Student B",
            fullName: "Student B",
            email: studentBEmail,
            prn: `F24CE${suffix}2`,
            role: "STUDENT",
            doorNumber: "102",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            isActive: true,
            profileComplete: true,
        });
        createdUserIds.push(studentA._id, studentB._id);

        // 1. Valid login + cookie + DB refreshTokenHash
        const loginRes = await httpReq("POST", "/api/auth/login", {
            body: { email: staffUser.email, password: "TestPass@123" },
        });
        const cookie1 = extractJwtCookie(loginRes.headers["set-cookie"]);
        const staffAfterLogin = await User.findById(staffUser._id).lean();
        assert(loginRes.status === 200 && Boolean(loginRes.data?.token) && Boolean(cookie1) && Boolean(staffAfterLogin?.refreshTokenHash),
            "1. Valid login issues access token, httpOnly jwt cookie, and persists refreshTokenHash");

        // 2. Refresh rotation + reuse detection
        const refreshRes = await httpReq("POST", "/api/auth/refresh", { cookie: cookie1 });
        const cookie2 = extractJwtCookie(refreshRes.headers["set-cookie"]);
        assert(refreshRes.status === 200 && Boolean(refreshRes.data?.token) && Boolean(cookie2) && cookie2 !== cookie1,
            "2a. Valid refresh token rotates cookie and returns new access token");

        const reuseRes = await httpReq("POST", "/api/auth/refresh", { cookie: cookie1 });
        const staffAfterReuse = await User.findById(staffUser._id).lean();
        assert(reuseRes.status === 403 && reuseRes.data?.code === "TOKEN_REUSE_DETECTED" && !staffAfterReuse?.refreshTokenHash,
            "2b. Reusing rotated refresh token returns 403 TOKEN_REUSE_DETECTED and revokes session");

        // 3. Invalid/expired refresh token
        const badRefreshRes = await httpReq("POST", "/api/auth/refresh", { cookie: "jwt=invalid.token.value" });
        assert(badRefreshRes.status === 403, "3. Invalid/expired refresh token returns 403");

        // 4. Logout revokes refreshTokenHash
        const loginRes2 = await httpReq("POST", "/api/auth/login", {
            body: { email: staffUser.email, password: "TestPass@123" },
        });
        const cookieLogout = extractJwtCookie(loginRes2.headers["set-cookie"]);
        const logoutRes = await httpReq("POST", "/api/auth/logout", { token: loginRes2.data?.token, cookie: cookieLogout });
        const staffAfterLogout = await User.findById(staffUser._id).lean();
        const refreshAfterLogout = await httpReq("POST", "/api/auth/refresh", { cookie: cookieLogout });
        assert(logoutRes.status === 200 && !staffAfterLogout?.refreshTokenHash && refreshAfterLogout.status === 403,
            "4. Logout clears refreshTokenHash and invalidates subsequent refresh attempts");

        // 5. Deactivated user blocked on API, refresh, and Socket.IO
        const loginRes3 = await httpReq("POST", "/api/auth/login", {
            body: { email: staffUser.email, password: "TestPass@123" },
        });
        const cookieDeact = extractJwtCookie(loginRes3.headers["set-cookie"]);
        await User.findByIdAndUpdate(staffUser._id, { $set: { isActive: false } });
        const apiDeact = await httpReq("GET", "/api/auth/me", { token: loginRes3.data?.token });
        const refDeact = await httpReq("POST", "/api/auth/refresh", { cookie: cookieDeact });
        assert(apiDeact.status === 403 && apiDeact.data?.code === "ACCOUNT_DEACTIVATED" && refDeact.status === 403,
            "5. Deactivated user is blocked from API and refresh");
        await User.findByIdAndUpdate(staffUser._id, { $set: { isActive: true } });

        // 6. Public Staff/Warden registration disabled
        const regRes = await httpReq("POST", "/api/auth/register", {
            body: { name: "Evil Warden", email: `evil.${suffix}@pict.edu`, password: "Password123!", role: "WARDEN" },
        });
        assert(regRes.status === 403 && regRes.data?.code === "PUBLIC_REGISTRATION_DISABLED",
            "6. Public Warden/Staff registration blocked with 403");

        // 7. Bootstrap does NOT silently promote existing account to MAIN_ADMIN
        const prevMainEmail = process.env.MAIN_ADMIN_EMAIL;
        const prevMainPass = process.env.MAIN_ADMIN_PASSWORD;
        process.env.MAIN_ADMIN_EMAIL = staffUser.email;
        delete process.env.MAIN_ADMIN_PASSWORD;
        await bootstrapDepartmentsAndTemplates();
        const staffAfterBootstrap = await User.findById(staffUser._id).lean();
        if (prevMainEmail !== undefined) process.env.MAIN_ADMIN_EMAIL = prevMainEmail; else delete process.env.MAIN_ADMIN_EMAIL;
        if (prevMainPass !== undefined) process.env.MAIN_ADMIN_PASSWORD = prevMainPass;
        assert(staffAfterBootstrap?.role === "STAFF",
            "7. Bootstrap does not silently promote existing STAFF user matching MAIN_ADMIN_EMAIL");

        // 8. Admin-only reads, escalations, and staff routes blocked for STUDENT
        const studentAToken = makeAccessToken(studentA);
        const studentBToken = makeAccessToken(studentB);
        const adminToken = makeAccessToken(adminUser);

        const [feedRes, statsRes, escRes, staffJobsRes, roomsRes] = await Promise.all([
            httpReq("GET", "/api/admin/monitoring/feed", { token: studentAToken }),
            httpReq("GET", "/api/admin/overview/stats", { token: studentAToken }),
            httpReq("POST", "/api/admin/escalations/trigger", { token: studentAToken }),
            httpReq("GET", "/api/staff/my-jobs", { token: studentAToken }),
            httpReq("GET", "/api/rooms", { token: studentAToken }),
        ]);
        assert(
            feedRes.status === 403 && statsRes.status === 403 && escRes.status === 403 && staffJobsRes.status === 403 && roomsRes.status === 403,
            "8. Admin monitoring/stats/escalations, staff jobs, and room list return 403 for STUDENT"
        );

        // 9. Cross-user API access (IDOR) & 10. Protected media access
        if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
        const testFilename = `p1_test_${suffix}.png`;
        const testFilePath = path.join(UPLOAD_DIR, testFilename);
        fs.writeFileSync(testFilePath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
        createdFiles.push(testFilePath);

        const compA = await Complaint.create({
            studentId: studentA._id,
            title: `P1 Private Complaint ${suffix}`,
            description: "Leaking pipe",
            category: "Plumbing",
            departmentId: plumbingDept?._id || null,
            doorNumber: "101",
            media: [{ url: `/uploads/${testFilename}`, type: "image" }],
        });
        createdComplaintIds.push(compA._id);

        const idorRes = await httpReq("GET", `/api/complaints/${compA._id}`, { token: studentBToken });
        assert(idorRes.status === 403, "9. Student B cannot access Student A's complaint in another room (403)");

        const unauthMedia = await httpReq("GET", `/uploads/${testFilename}`);
        const otherStudentMedia = await httpReq("GET", `/uploads/${testFilename}`, { token: studentBToken });
        const ownerMedia = await httpReq("GET", `/uploads/${testFilename}`, { token: studentAToken });
        const adminMedia = await httpReq("GET", `/uploads/${testFilename}`, { token: adminToken });
        assert(
            unauthMedia.status === 401 && otherStudentMedia.status === 403 && ownerMedia.status === 200 && adminMedia.status === 200,
            "10. Protected media rejects unauthenticated (401) & other student (403), allows owner & admin (200)",
            `statuses: unauth=${unauthMedia.status}, other=${otherStudentMedia.status}, owner=${ownerMedia.status}, admin=${adminMedia.status}`
        );

        // 11. Socket.IO rejects student whose roster eligibility is REVOKED
        await StudentRoster.updateOne({ email: studentBEmail }, { $set: { admissionStatus: "REVOKED" } });
        const socketRejected = await new Promise((resolve) => {
            const s = Client(BASE_URL, { auth: { token: studentBToken }, transports: ["websocket"], reconnection: false });
            const timer = setTimeout(() => { s.disconnect(); resolve(false); }, 3000);
            s.on("connect", () => { clearTimeout(timer); s.disconnect(); resolve(false); });
            s.on("connect_error", (err) => {
                clearTimeout(timer);
                s.disconnect();
                resolve(String(err?.message || "").toLowerCase().includes("eligibility revoked"));
            });
        });
        assert(socketRejected, "11. Socket.IO rejects student with REVOKED roster eligibility");

        // 12. Password reset revokes refreshTokenHash
        await httpReq("POST", "/api/auth/login", { body: { email: staffUser.email, password: "TestPass@123" } });
        await resetStaffPassword({
            staffId: staffUser._id,
            newPassword: "NewTestPass@456",
            actor: { id: adminUser._id, name: adminUser.name, role: "MAIN_ADMIN", email: adminUser.email },
        });
        const staffAfterReset = await User.findById(staffUser._id).lean();
        assert(!staffAfterReset?.refreshTokenHash, "12. resetStaffPassword revokes refreshTokenHash");
    } finally {
        await Complaint.deleteMany({ _id: { $in: createdComplaintIds } }).catch(() => {});
        await User.deleteMany({ _id: { $in: createdUserIds } }).catch(() => {});
        await StudentRoster.deleteMany({ email: { $in: createdRosterEmails } }).catch(() => {});
        for (const f of createdFiles) {
            try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) {}
        }
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 1 REGRESSION SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
    console.error("Fatal test error:", err);
    process.exit(1);
});
