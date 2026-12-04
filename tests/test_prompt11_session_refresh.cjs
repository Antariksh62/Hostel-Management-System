const path = require("path");
require(path.join(__dirname, "../backend/node_modules/dotenv")).config({ path: path.join(__dirname, "../backend/.env") });
const mongoose = require(path.join(__dirname, "../backend/node_modules/mongoose"));
const bcrypt = require(path.join(__dirname, "../backend/node_modules/bcryptjs"));
const jwt = require(path.join(__dirname, "../backend/node_modules/jsonwebtoken"));

const { User, Staff, Student } = require("../backend/models/User");
const StudentRoster = require("../backend/models/StudentRoster");

const BASE_URL = "http://localhost:5000";
const JWT_SECRET = process.env.JWT_SECRET || "hostel_dev_secret_key_2026_pict";
const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB";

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

    const cleanupUsers = [];
    const cleanupEmails = [];

    try {
        const pwHash = await bcrypt.hash("TestPass@123", 6);
        const staff = await Staff.create({
            name: `P11 Staff ${suffix}`,
            email: `p11_staff_${suffix}@pict.edu`,
            password: pwHash,
            role: "STAFF",
            isActive: true,
        });
        const stud = await Student.create({
            name: `P11 Stud ${suffix}`,
            email: `p11_stud_${suffix}@ms.pict.edu`,
            prn: `F24P11_${suffix}`,
            role: "STUDENT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            doorNumber: "101",
            isActive: true,
        });
        await StudentRoster.create({
            email: stud.email,
            prn: stud.prn,
            name: stud.name,
            rollNumber: "10101",
            branch: "CE",
            studentMobile: "9876543210",
            parentMobile: "9876543211",
            doorNumber: "101",
            admissionStatus: "APPROVED",
            registrationStatus: "REGISTERED",
            institution: "PICT",
        });
        cleanupUsers.push(staff._id, stud._id);
        cleanupEmails.push(stud.email);

        // 1. Login issues 15m access token & httpOnly SameSite=Strict jwt cookie
        const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: staff.email, password: "TestPass@123" }),
        });
        const setCookie = loginRes.headers.get("set-cookie") || "";
        const cookieMatch = setCookie.match(/jwt=([^;]+)/);
        const refreshCookie = cookieMatch ? cookieMatch[1] : null;
        const loginJson = await loginRes.json();
        const decodedAccess = jwt.decode(loginJson.token);
        const ttlSecs = decodedAccess.exp - decodedAccess.iat;
        assert(
            "1. Login issues ~15m access token and HttpOnly SameSite=Strict refresh cookie",
            loginRes.status === 200 && ttlSecs === 900 && Boolean(refreshCookie) && /HttpOnly/i.test(setCookie) && /SameSite=Strict/i.test(setCookie),
            `status=${loginRes.status}, ttl=${ttlSecs}, cookie=${Boolean(refreshCookie)}`
        );

        // 2. Refresh rotates token & replay of rotated cookie triggers 403 TOKEN_REUSE_DETECTED
        const refRes = await fetch(`${BASE_URL}/api/auth/refresh`, {
            method: "POST",
            headers: { Cookie: `jwt=${refreshCookie}` },
        });
        const refJson = await refRes.json();
        const newCookieMatch = (refRes.headers.get("set-cookie") || "").match(/jwt=([^;]+)/);
        const newRefreshCookie = newCookieMatch ? newCookieMatch[1] : null;
        const replayRes = await fetch(`${BASE_URL}/api/auth/refresh`, {
            method: "POST",
            headers: { Cookie: `jwt=${refreshCookie}` },
        });
        const replayJson = await replayRes.json();
        assert(
            "2. Refresh rotates cookie + access token (200) and detects rotated token replay (403 TOKEN_REUSE_DETECTED)",
            refRes.status === 200 && Boolean(refJson.token) && Boolean(newRefreshCookie) && newRefreshCookie !== refreshCookie && replayRes.status === 403 && replayJson.code === "TOKEN_REUSE_DETECTED",
            `ref=${refRes.status}, replay=${replayRes.status}/${replayJson.code}`
        );

        // 3. Roster-revoked student cannot refresh (403 ELIGIBILITY_REVOKED)
        const studRefreshToken = jwt.sign({ id: stud._id, token_type: "refresh", jti: "jti1" }, process.env.JWT_REFRESH_SECRET || (JWT_SECRET + "_refresh_secret_key"), { expiresIn: "7d" });
        const crypto = require("crypto");
        await User.findByIdAndUpdate(stud._id, { $set: { refreshTokenHash: crypto.createHash("sha256").update(studRefreshToken).digest("hex") } });
        await StudentRoster.updateOne({ email: stud.email }, { $set: { admissionStatus: "REVOKED" } });
        const revStudRef = await fetch(`${BASE_URL}/api/auth/refresh`, {
            method: "POST",
            headers: { Cookie: `jwt=${studRefreshToken}` },
        });
        const revStudJson = await revStudRef.json();
        assert(
            "3. Roster-revoked student is blocked from refreshing (403 ELIGIBILITY_REVOKED)",
            revStudRef.status === 403 && revStudJson.code === "ELIGIBILITY_REVOKED",
            `status=${revStudRef.status}, code=${revStudJson.code}`
        );

        // 4. Revoked permission is reflected immediately on refreshed session
        await User.findByIdAndUpdate(staff._id, { $set: { revokedPermissions: ["COMPLAINTS:VIEW"] } });
        const freshStaffTok = jwt.sign({ id: staff._id, role: "STAFF" }, JWT_SECRET, { expiresIn: "15m" });
        const meRes = await fetch(`${BASE_URL}/api/auth/me`, { headers: { Authorization: `Bearer ${freshStaffTok}` } });
        const meJson = await meRes.json();
        assert(
            "4. Refreshed/active session reflects live revokedPermissions immediately",
            meRes.status === 200 && !(meJson.user?.permissions || []).includes("COMPLAINTS:VIEW"),
            `me=${meRes.status}`
        );
    } finally {
        await StudentRoster.deleteMany({ email: { $in: cleanupEmails } });
        await User.deleteMany({ _id: { $in: cleanupUsers } });
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 11 SESSION REFRESH SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
    console.error("Test runner error:", err);
    process.exit(1);
});
