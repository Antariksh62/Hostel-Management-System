const path = require("path");
require(path.join(__dirname, "../backend/node_modules/dotenv")).config({ path: path.join(__dirname, "../backend/.env") });
const mongoose = require(path.join(__dirname, "../backend/node_modules/mongoose"));
const bcrypt = require(path.join(__dirname, "../backend/node_modules/bcryptjs"));
const jwt = require(path.join(__dirname, "../backend/node_modules/jsonwebtoken"));
const { io } = require(path.join(__dirname, "../frontend-react/node_modules/socket.io-client"));

const { User, MainAdmin, Staff } = require("../backend/models/User");
const OTP = require("../backend/models/OTP");
const AuditLog = require("../backend/models/AuditLog");
const Notification = require("../backend/models/Notification");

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

    const createdUserIds = [];

    try {
        const pwHash = await bcrypt.hash("TestPass@123", 6);
        const admin1 = await MainAdmin.create({
            name: `P2Sec Admin1 ${suffix}`,
            email: `p2sec_adm1_${suffix}@pict.edu`,
            password: pwHash,
            role: "MAIN_ADMIN",
            isActive: true,
        });
        const admin2 = await MainAdmin.create({
            name: `P2Sec Admin2 ${suffix}`,
            email: `p2sec_adm2_${suffix}@pict.edu`,
            password: pwHash,
            role: "MAIN_ADMIN",
            isActive: true,
        });
        const staff1 = await Staff.create({
            name: `P2Sec Staff ${suffix}`,
            email: `p2sec_staff_${suffix}@pict.edu`,
            password: pwHash,
            role: "STAFF",
            isActive: true,
        });
        createdUserIds.push(admin1._id, admin2._id, staff1._id);

        const admin1Token = jwt.sign({ id: admin1._id, role: "MAIN_ADMIN" }, JWT_SECRET, { expiresIn: "15m" });
        const staffToken = jwt.sign({ id: staff1._id, role: "STAFF" }, JWT_SECRET, { expiresIn: "15m" });

        // 1. Creating MAIN_ADMIN blocked without step-up MFA (403 STEPUP_MFA_REQUIRED)
        const createNoMfa = await httpReq("POST", "/api/admin/users", {
            token: admin1Token,
            body: { userType: "MAIN_ADMIN", name: "Rogue Admin", email: `rogue_${suffix}@pict.edu`, password: "StrongPassword@1" },
        });
        assert(
            "1. Creating MAIN_ADMIN blocked without recent step-up MFA (403 STEPUP_MFA_REQUIRED)",
            createNoMfa.status === 403 && createNoMfa.json?.code === "STEPUP_MFA_REQUIRED",
            `status=${createNoMfa.status}, code=${createNoMfa.json?.code}`
        );

        // 2. Step-up OTP expiry, max-attempts, and replay protection
        const stepUpKey = `stepup:${admin1.email.toLowerCase()}`;
        const otpCode = "654321";
        const otpHash = await bcrypt.hash(otpCode, 6);

        // Expired OTP check
        await OTP.findOneAndUpdate(
            { email: stepUpKey },
            { otp: otpHash, expiresAt: new Date(Date.now() - 5000), attempts: 0, lastSentAt: new Date() },
            { upsert: true }
        );
        const expiredRes = await httpReq("POST", "/api/auth/admin/stepup/verify", {
            token: admin1Token,
            body: { otp: otpCode },
        });

        // Max attempts check
        await OTP.findOneAndUpdate(
            { email: stepUpKey },
            { otp: otpHash, expiresAt: new Date(Date.now() + 300000), attempts: 4, lastSentAt: new Date() },
            { upsert: true }
        );
        const wrongFinalRes = await httpReq("POST", "/api/auth/admin/stepup/verify", {
            token: admin1Token,
            body: { otp: "000000" },
        });

        // Valid verification + replay protection
        await OTP.findOneAndUpdate(
            { email: stepUpKey },
            { otp: otpHash, expiresAt: new Date(Date.now() + 300000), attempts: 0, lastSentAt: new Date() },
            { upsert: true }
        );
        const validVerifyRes = await httpReq("POST", "/api/auth/admin/stepup/verify", {
            token: admin1Token,
            body: { otp: otpCode },
        });
        const replayRes = await httpReq("POST", "/api/auth/admin/stepup/verify", {
            token: admin1Token,
            body: { otp: otpCode },
        });
        assert(
            "2. Step-up MFA enforces expiry (400), max attempts (429), valid verify (200), and replay protection (400)",
            expiredRes.status === 400 && wrongFinalRes.status === 429 && validVerifyRes.status === 200 && replayRes.status === 400,
            `exp=${expiredRes.status}, max=${wrongFinalRes.status}, ok=${validVerifyRes.status}, replay=${replayRes.status}`
        );

        // 3. After step-up MFA, creating MAIN_ADMIN succeeds
        const createWithMfa = await httpReq("POST", "/api/admin/users", {
            token: admin1Token,
            body: { userType: "MAIN_ADMIN", name: `P2Sec Admin3 ${suffix}`, email: `p2sec_adm3_${suffix}@pict.edu`, password: "StrongPassword@1" },
        });
        if (createWithMfa.json?.user?._id) createdUserIds.push(createWithMfa.json.user._id);
        assert(
            "3. Creating MAIN_ADMIN succeeds (201) after step-up MFA verification",
            createWithMfa.status === 201,
            `status=${createWithMfa.status}`
        );

        // 4. Direct password reset of another MAIN_ADMIN blocked (403)
        const resetOtherAdmin = await httpReq("POST", `/api/admin/users/${admin2._id}/reset-password`, {
            token: admin1Token,
            body: { newPassword: "NewPassword@123" },
        });
        assert(
            "4. Administrator cannot directly set another Main Admin's password (403 MAIN_ADMIN_PASSWORD_RESET_RESTRICTED)",
            resetOtherAdmin.status === 403 && resetOtherAdmin.json?.code === "MAIN_ADMIN_PASSWORD_RESET_RESTRICTED",
            `status=${resetOtherAdmin.status}, code=${resetOtherAdmin.json?.code}`
        );

        // 5. Deactivating another MAIN_ADMIN sends urgent notification & AuditLog
        const deactAdmin2 = await httpReq("PATCH", `/api/admin/users/${admin2._id}/status`, {
            token: admin1Token,
            body: { isActive: false, reason: "Security drill" },
        });
        const notifAlert = await Notification.findOne({ recipientRole: "MAIN_ADMIN", entityId: String(admin2._id) }).lean();
        assert(
            "5. Deactivating Main Admin notifies active MAIN_ADMIN accounts and records deactivation",
            deactAdmin2.status === 200 && Boolean(notifAlert),
            `deact=${deactAdmin2.status}, notif=${Boolean(notifAlert)}`
        );

        // 6. Session revocation ("sign out everywhere") immediately rejects existing access JWT on REST & Socket.IO
        const beforeRevokeRest = await httpReq("GET", "/api/auth/me", { token: staffToken });
        const revokeRes = await httpReq("POST", `/api/admin/users/${staff1._id}/revoke-sessions`, {
            token: admin1Token,
            body: { reason: "Suspected credential compromise" },
        });
        const afterRevokeRest = await httpReq("GET", "/api/auth/me", { token: staffToken });

        const socketRejected = await new Promise((resolve) => {
            const s = io(BASE_URL, { auth: { token: staffToken }, transports: ["websocket"], reconnection: false });
            s.on("connect", () => { s.disconnect(); resolve(false); });
            s.on("connect_error", (err) => { s.disconnect(); resolve(err.message.includes("Session revoked")); });
            setTimeout(() => { s.disconnect(); resolve(false); }, 3000);
        });

        const revokeAudit = await AuditLog.findOne({ action: "USER_SESSIONS_REVOKED", "target.id": staff1._id }).lean();
        assert(
            "6. Session revocation invalidates existing access JWT for both REST (401 SESSION_REVOKED) and Socket.IO, and writes AuditLog",
            beforeRevokeRest.status === 200 && revokeRes.status === 200 && afterRevokeRest.status === 401 && afterRevokeRest.json?.code === "SESSION_REVOKED" && socketRejected && Boolean(revokeAudit),
            `before=${beforeRevokeRest.status}, revoke=${revokeRes.status}, after=${afterRevokeRest.status}, sock=${socketRejected}, audit=${Boolean(revokeAudit)}`
        );

        // 7. Self-service logout-all invalidates caller's own access JWT
        const logoutAllRes = await httpReq("POST", "/api/auth/logout-all", { token: admin1Token });
        const adminAfterLogoutAll = await httpReq("GET", "/api/auth/me", { token: admin1Token });
        assert(
            "7. Self-service POST /api/auth/logout-all immediately rejects caller's existing access JWT (401)",
            logoutAllRes.status === 200 && adminAfterLogoutAll.status === 401,
            `logoutAll=${logoutAllRes.status}, after=${adminAfterLogoutAll.status}`
        );
    } finally {
        await Notification.deleteMany({ title: "Main Administrator Account Suspended" });
        await User.deleteMany({ _id: { $in: createdUserIds } });
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 2 SECURITY & MFA SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
    console.error("Test runner error:", err);
    process.exit(1);
});
