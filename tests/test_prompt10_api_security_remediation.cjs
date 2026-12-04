const path = require("path");
const fs = require("fs");
require(path.join(__dirname, "../backend/node_modules/dotenv")).config({ path: path.join(__dirname, "../backend/.env") });
const mongoose = require(path.join(__dirname, "../backend/node_modules/mongoose"));
const bcrypt = require(path.join(__dirname, "../backend/node_modules/bcryptjs"));
const jwt = require(path.join(__dirname, "../backend/node_modules/jsonwebtoken"));
const { io } = require(path.join(__dirname, "../frontend-react/node_modules/socket.io-client"));

const { User, MainAdmin, Staff, Student } = require("../backend/models/User");
const Department = require("../backend/models/Department");
const Complaint = require("../backend/models/Complaint");
const { validateEnvironment } = require("../backend/config/envValidator");

const BASE_URL = "http://localhost:5000";
const JWT_SECRET = process.env.JWT_SECRET || "hostel_dev_secret_key_2026_pict";
const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB";

async function httpReq(method, reqPath, { token, body } = {}) {
    const res = await fetch(`${BASE_URL}${reqPath}`, {
        method,
        headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) {}
    return { status: res.status, json, text };
}

async function run() {
    await mongoose.connect(MONGO_URI);
    const suffix = Date.now();
    let passed = 0;
    let failed = 0;
    const assert = (name, cond, detail = "") => {
        if (cond) {
            console.log(`✅ [PASS] ${name}`);
            passed++;
        } else {
            console.error(`❌ [FAIL] ${name}${detail ? ` — ${detail}` : ""}`);
            failed++;
        }
    };

    const cleanup = { users: [], complaints: [], files: [] };

    try {
        const pwHash = await bcrypt.hash("TestPass@123", 6);
        const plumbingDept = await Department.findOne({ code: "PLUMBING" });
        const electricalDept = await Department.findOne({ code: "ELECTRICAL" });

        const adminRevoked = await MainAdmin.create({
            name: `P10 AdmRev ${suffix}`,
            email: `p10_admrev_${suffix}@pict.edu`,
            password: pwHash,
            role: "MAIN_ADMIN",
            revokedPermissions: ["ESCALATIONS:TRIGGER", "REPORTS:VIEW", "STUDENTS:VIEW"],
            isActive: true,
        });
        const plumbStaff = await Staff.create({
            name: `P10 Plumb ${suffix}`,
            email: `p10_plumb_${suffix}@pict.edu`,
            password: pwHash,
            role: "STAFF",
            departmentId: plumbingDept._id,
            isActive: true,
        });
        const studA = await Student.create({
            name: `P10 StudA ${suffix}`,
            email: `p10_sa_${suffix}@ms.pict.edu`,
            prn: `F24P10A_${suffix}`,
            role: "STUDENT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            doorNumber: "101",
            isActive: true,
        });
        const studB = await Student.create({
            name: `P10 StudB ${suffix}`,
            email: `p10_sb_${suffix}@ms.pict.edu`,
            prn: `F24P10B_${suffix}`,
            role: "STUDENT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            doorNumber: "202",
            isActive: true,
        });
        cleanup.users.push(adminRevoked._id, plumbStaff._id, studA._id, studB._id);

        const revToken = jwt.sign({ id: adminRevoked._id, role: "MAIN_ADMIN" }, JWT_SECRET, { expiresIn: "15m" });
        const plumbToken = jwt.sign({ id: plumbStaff._id, role: "STAFF" }, JWT_SECRET, { expiresIn: "15m" });
        const studAToken = jwt.sign({ id: studA._id, role: "STUDENT" }, JWT_SECRET, { expiresIn: "15m" });
        const studBToken = jwt.sign({ id: studB._id, role: "STUDENT" }, JWT_SECRET, { expiresIn: "15m" });

        // 1. Unauthenticated requests rejected (401)
        const unauthAdmin = await httpReq("GET", "/api/admin/overview/stats");
        const unauthIncharge = await httpReq("GET", "/api/incharge/overview");
        assert(
            "1. Unauthenticated requests to administrative & incharge endpoints return 401",
            unauthAdmin.status === 401 && unauthIncharge.status === 401,
            `admin=${unauthAdmin.status}, incharge=${unauthIncharge.status}`
        );

        // 2. Student access to administrative endpoints rejected (403)
        const studAdmin = await httpReq("GET", "/api/admin/overview/stats", { token: studAToken });
        const studIncharge = await httpReq("GET", "/api/incharge/overview", { token: studAToken });
        const studUsers = await httpReq("GET", "/api/users/students", { token: studAToken });
        const studEsc = await httpReq("POST", "/api/complaints/trigger-escalations", { token: studAToken });
        assert(
            "2. Student access to admin, incharge, user-list, and escalation endpoints returns 403",
            studAdmin.status === 403 && studIncharge.status === 403 && studUsers.status === 403 && studEsc.status === 403,
            `adm=${studAdmin.status}, inc=${studIncharge.status}, usr=${studUsers.status}, esc=${studEsc.status}`
        );

        // 3. Revoked permissions enforced on newly hardened routes (403 PERMISSION_DENIED)
        const revEsc = await httpReq("POST", "/api/complaints/trigger-escalations", { token: revToken });
        const revUsers = await httpReq("GET", "/api/users/students", { token: revToken });
        const revStats = await httpReq("GET", "/api/admin/overview/stats", { token: revToken });
        assert(
            "3. Revoked permissions rejected (403 PERMISSION_DENIED) on trigger-escalations, /users/students, and /admin/overview/stats",
            revEsc.status === 403 && revUsers.status === 403 && revStats.status === 403,
            `esc=${revEsc.status}, usr=${revUsers.status}, stats=${revStats.status}`
        );

        // 4. Cross-department access denied (403)
        const elecComp = await Complaint.create({
            studentId: studA._id,
            doorNumber: "101",
            category: "Electrical",
            departmentId: electricalDept._id,
            title: `P10 Elec ${suffix}`,
            description: "Cross-dept check",
        });
        cleanup.complaints.push(elecComp._id);
        const crossDept = await httpReq("GET", `/api/complaints/${elecComp._id}`, { token: plumbToken });
        assert("4. Cross-department complaint access denied (403)", crossDept.status === 403, `status=${crossDept.status}`);

        // 5. Direct private-file access authorization & path traversal prevention
        const uploadsDir = path.resolve(__dirname, "../backend/uploads");
        if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
        const fname = `p10_priv_${suffix}.png`;
        fs.writeFileSync(path.join(uploadsDir, fname), "png-bytes");
        cleanup.files.push(path.join(uploadsDir, fname));
        const privComp = await Complaint.create({
            studentId: studA._id,
            doorNumber: "101",
            category: "Plumbing",
            departmentId: plumbingDept._id,
            title: `P10 PrivMedia ${suffix}`,
            description: "Private evidence",
            media: [{ url: `/uploads/${fname}`, type: "image" }],
        });
        cleanup.complaints.push(privComp._id);

        const mediaUnauth = await httpReq("GET", `/uploads/${fname}`);
        const mediaOtherStud = await httpReq("GET", `/uploads/${fname}`, { token: studBToken });
        const mediaOwner = await httpReq("GET", `/uploads/${fname}`, { token: studAToken });
        const mediaTrav = await httpReq("GET", "/uploads/..%2f..%2fpackage.json", { token: studAToken });
        assert(
            "5. Private uploads block unauthenticated (401), other student (403), and path traversal (404), while allowing owner (200)",
            mediaUnauth.status === 401 && mediaOtherStud.status === 403 && mediaOwner.status === 200 && mediaTrav.status === 404,
            `unauth=${mediaUnauth.status}, other=${mediaOtherStud.status}, owner=${mediaOwner.status}, trav=${mediaTrav.status}`
        );

        // 6. Socket connection rejected after deactivation & session revocation
        await User.findByIdAndUpdate(plumbStaff._id, { $set: { isActive: false, tokenInvalidBefore: new Date(Date.now() + 1000) } });
        const sockBlocked = await new Promise((resolve) => {
            const s = io(BASE_URL, { auth: { token: plumbToken }, transports: ["websocket"], reconnection: false });
            s.on("connect", () => { s.disconnect(); resolve(false); });
            s.on("connect_error", () => { s.disconnect(); resolve(true); });
            setTimeout(() => { s.disconnect(); resolve(false); }, 3000);
        });
        assert("6. Socket.IO rejects deactivated / session-revoked user", sockBlocked);

        // 7. Public privileged-role registration blocked (400/403)
        const pubRegAdmin = await httpReq("POST", "/api/auth/register", {
            body: { name: "Attacker", email: `atk_${suffix}@pict.edu`, password: "Password@123", role: "MAIN_ADMIN" },
        });
        const pubRegWarden = await httpReq("POST", "/api/auth/register", {
            body: { name: "Attacker", email: `atk2_${suffix}@pict.edu`, password: "Password@123", role: "WARDEN" },
        });
        assert(
            "7. Public registration of privileged roles blocked (400/403)",
            [400, 403].includes(pubRegAdmin.status) && pubRegWarden.status === 403,
            `admin=${pubRegAdmin.status}, warden=${pubRegWarden.status}`
        );

        // 8. Production configuration rejects missing/insecure security variables
        let prodMissingThrew = false;
        try {
            validateEnvironment({ NODE_ENV: "production", PORT: "5000", MONGO_URI: "mongodb://127.0.0.1:27017/hostelDB" });
        } catch (_) {
            prodMissingThrew = true;
        }
        let prodWeakThrew = false;
        try {
            validateEnvironment({
                NODE_ENV: "production",
                PORT: "5000",
                MONGO_URI: "mongodb://127.0.0.1:27017/hostelDB",
                JWT_SECRET: "hostel_pict_jwt_super_secret_2024",
                JWT_REFRESH_SECRET: "short",
            });
        } catch (_) {
            prodWeakThrew = true;
        }
        assert(
            "8. Production environment validation throws on missing or insecure JWT secrets",
            prodMissingThrew && prodWeakThrew,
            `missing=${prodMissingThrew}, weak=${prodWeakThrew}`
        );
    } finally {
        for (const f of cleanup.files) {
            try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) {}
        }
        await Complaint.deleteMany({ _id: { $in: cleanup.complaints } });
        await User.deleteMany({ _id: { $in: cleanup.users } });
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 10 API SECURITY SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
    console.error("Test runner error:", err);
    process.exit(1);
});
