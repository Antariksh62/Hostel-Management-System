const path = require("path");
const fs = require("fs");
require(path.join(__dirname, "../backend/node_modules/dotenv")).config({ path: path.join(__dirname, "../backend/.env") });
const mongoose = require(path.join(__dirname, "../backend/node_modules/mongoose"));
const bcrypt = require(path.join(__dirname, "../backend/node_modules/bcryptjs"));
const jwt = require(path.join(__dirname, "../backend/node_modules/jsonwebtoken"));

const { User, MainAdmin, Staff, Student } = require("../backend/models/User");
const Complaint = require("../backend/models/Complaint");
const AntiRaggingCase = require("../backend/models/AntiRaggingCase");
const AuditLog = require("../backend/models/AuditLog");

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

    const cleanup = { users: [], complaints: [], cases: [], files: [] };

    try {
        const pwHash = await bcrypt.hash("TestPass@123", 6);
        const adminClearedLess = await MainAdmin.create({
            name: `P9 Admin ${suffix}`,
            email: `p9_adm_${suffix}@pict.edu`,
            password: pwHash,
            role: "MAIN_ADMIN",
            isActive: true,
        });
        const adminNoExport = await MainAdmin.create({
            name: `P9 AdminNoExp ${suffix}`,
            email: `p9_adm_noexp_${suffix}@pict.edu`,
            password: pwHash,
            role: "MAIN_ADMIN",
            revokedPermissions: ["STUDENTS:EXPORT"],
            isActive: true,
        });
        const warden = await User.create({
            name: `P9 Warden ${suffix}`,
            email: `p9_ward_${suffix}@pict.edu`,
            password: pwHash,
            role: "WARDEN",
            isActive: true,
        });
        const stud = await Student.create({
            name: `P9 Stud ${suffix}`,
            email: `p9_stud_${suffix}@ms.pict.edu`,
            prn: `F24P9_${suffix}`,
            role: "STUDENT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            doorNumber: "101",
            mobileNumber: "9876543210",
            guardianPhone: "9876500000",
            isActive: true,
        });
        cleanup.users.push(adminClearedLess._id, adminNoExport._id, warden._id, stud._id);

        const adminToken = jwt.sign({ id: adminClearedLess._id, role: "MAIN_ADMIN" }, JWT_SECRET, { expiresIn: "15m" });
        const noExportToken = jwt.sign({ id: adminNoExport._id, role: "MAIN_ADMIN" }, JWT_SECRET, { expiresIn: "15m" });
        const wardenToken = jwt.sign({ id: warden._id, role: "WARDEN" }, JWT_SECRET, { expiresIn: "15m" });
        const studToken = jwt.sign({ id: stud._id, role: "STUDENT" }, JWT_SECRET, { expiresIn: "15m" });

        // 1. Export permission enforcement & no secrets in CSV export
        const exportDeniedStud = await httpReq("GET", "/api/residents/export", { token: studToken });
        const exportDeniedRevoked = await httpReq("GET", "/api/residents/export", { token: noExportToken });
        const exportAllowed = await httpReq("GET", "/api/residents/export", { token: adminToken });
        const csvNoSecrets = exportAllowed.status === 200 && !exportAllowed.text.includes("refreshTokenHash") && !exportAllowed.text.includes("$2b$");
        assert(
            "1. Resident CSV export blocks unauthorized/revoked callers (403) and exposes no password hashes or tokens",
            exportDeniedStud.status === 403 && exportDeniedRevoked.status === 403 && csvNoSecrets,
            `stud=${exportDeniedStud.status}, revoked=${exportDeniedRevoked.status}, ok=${exportAllowed.status}`
        );

        // 2. Confidential Anti-Ragging records never leak in audit log search, monitoring feed, or overview stats
        const secretMarker = `P9_SECRET_AR_${suffix}`;
        const arCase = await AntiRaggingCase.create({
            caseNumber: `AR-P9-${suffix}`,
            referenceId: `AR-P9-${suffix}`,
            title: secretMarker,
            description: "Confidential details",
            status: "CONFIDENTIAL_REPORTED",
        });
        cleanup.cases.push(arCase._id);
        await AuditLog.create({
            action: "ANTI_RAGGING_CASE_ACCESSED",
            performedBy: { id: adminClearedLess._id, name: "Officer", role: "STAFF" },
            target: { id: arCase._id, model: "AntiRaggingCase", identifier: secretMarker },
        });
        const auditSearch = await httpReq("GET", `/api/admin/audit-logs?search=${secretMarker}`, { token: adminToken });
        const feedSearch = await httpReq("GET", `/api/admin/monitoring/feed?search=${secretMarker}`, { token: adminToken });
        assert(
            "2. Un-cleared Main Admin cannot see confidential Anti-Ragging details via audit log search or monitoring feed",
            auditSearch.status === 200 && (auditSearch.json?.logs || []).length === 0 && feedSearch.status === 200 && !feedSearch.text.includes(secretMarker),
            `auditCount=${(auditSearch.json?.logs || []).length}, feedLeak=${feedSearch.text.includes(secretMarker)}`
        );

        // 3. Protected media rejects revoked access JWT (401 SESSION_REVOKED)
        const uploadsDir = path.resolve(__dirname, "../backend/uploads");
        if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
        const fname = `p9_media_${suffix}.png`;
        fs.writeFileSync(path.join(uploadsDir, fname), "fake-png");
        cleanup.files.push(path.join(uploadsDir, fname));
        await Complaint.create({
            studentId: stud._id,
            doorNumber: "101",
            category: "Plumbing",
            title: `P9 Media ${suffix}`,
            description: "Media test",
            media: [{ url: `/uploads/${fname}`, type: "image" }],
        }).then(c => cleanup.complaints.push(c._id));

        const beforeMedia = await httpReq("GET", `/uploads/${fname}`, { token: studToken });
        await User.findByIdAndUpdate(stud._id, { $set: { tokenInvalidBefore: new Date(Date.now() + 1000) } });
        const afterMedia = await httpReq("GET", `/uploads/${fname}`, { token: studToken });
        assert(
            "3. Protected media rejects revoked session access JWT immediately (401 SESSION_REVOKED)",
            beforeMedia.status === 200 && afterMedia.status === 401 && afterMedia.json?.code === "SESSION_REVOKED",
            `before=${beforeMedia.status}, after=${afterMedia.status}, code=${afterMedia.json?.code}`
        );

        // 4. Unauthorized access to resident profiles & guardian contacts (masked by default for Warden until revealed & audited)
        await User.findByIdAndUpdate(stud._id, { $set: { tokenInvalidBefore: null } });
        const freshStudToken = jwt.sign({ id: stud._id, role: "STUDENT" }, JWT_SECRET, { expiresIn: "15m" });
        const resListWarden = await httpReq("GET", `/api/residents?q=${stud.prn}`, { token: wardenToken });
        const rows = resListWarden.json?.residents || resListWarden.json?.students || resListWarden.json?.data || [];
        const studRow = rows.find(s => String(s.id || s._id) === String(stud._id));
        const resListStud = await httpReq("GET", "/api/residents", { token: freshStudToken });
        assert(
            "4. Resident list blocks students (403) and masks mobile numbers by default for Wardens",
            resListStud.status === 403 && resListWarden.status === 200 && studRow && !String(studRow.mobileNumber || "").includes("9876543210"),
            `studList=${resListStud.status}, wardenList=${resListWarden.status}, mob=${studRow?.mobileNumber}`
        );
    } finally {
        for (const f of cleanup.files) {
            try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) {}
        }
        await AuditLog.deleteMany({ "target.identifier": `P9_SECRET_AR_${suffix}` });
        await AntiRaggingCase.deleteMany({ _id: { $in: cleanup.cases } });
        await Complaint.deleteMany({ _id: { $in: cleanup.complaints } });
        await User.deleteMany({ _id: { $in: cleanup.users } });
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 9 DATA PROTECTION SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
    console.error("Test runner error:", err);
    process.exit(1);
});
