/**
 * PROMPT 6 REGRESSION TEST SUITE
 * Tests Anti-Ragging confidentiality across Main Admin, Incharge, Warden, Staff,
 * Committee member, and Student owner; Incharge monitoring isolation; confidential
 * attachment access; notification category & DISPATCHED_SOCKET semantics;
 * notification retry auditing; and targeted announcements + emergency broadcasts.
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const bcrypt = require("../backend/node_modules/bcryptjs");
const jwt = require("../backend/node_modules/jsonwebtoken");
const mongoose = require("../backend/node_modules/mongoose");
require("../backend/node_modules/dotenv").config({ path: path.join(__dirname, "../backend/.env") });

const { User, Student, Staff } = require("../backend/models/User");
const Department = require("../backend/models/Department");
const Complaint = require("../backend/models/Complaint");
const AntiRaggingCase = require("../backend/models/AntiRaggingCase");
const Notification = require("../backend/models/Notification");
const Announcement = require("../backend/models/Announcement");
const AuditLog = require("../backend/models/AuditLog");

const BASE_URL = "http://127.0.0.1:5000";
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, "../backend/uploads"));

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
            { hostname: url.hostname, port: url.port, path: url.pathname + url.search, method, headers },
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
    const createdCases = [];
    const createdAnnouncements = [];
    const createdFiles = [];

    try {
        const passHash = await bcrypt.hash("TestPass@123", 10);
        const arDept = await Department.findOne({ code: "ANTI_RAGGING" });

        // Main Admins have automatic Anti-Ragging access unless ANTIRAGGING:VIEW is explicitly revoked
        const mainAdmin = await User.create({
            name: `P6 Admin ${suffix}`,
            email: `p6.admin.${suffix}@pict.edu`,
            password: passHash,
            role: "MAIN_ADMIN",
            revokedPermissions: ["ANTIRAGGING:VIEW"],
            isActive: true,
        });
        const incharge = await User.create({
            name: `P6 Incharge ${suffix}`,
            email: `p6.incharge.${suffix}@pict.edu`,
            password: passHash,
            role: "INCHARGE",
            isActive: true,
        });
        const warden = await User.create({
            name: `P6 Warden ${suffix}`,
            email: `p6.warden.${suffix}@pict.edu`,
            password: passHash,
            role: "WARDEN",
            isActive: true,
        });
        const committee = await Staff.create({
            name: `P6 AR Committee ${suffix}`,
            email: `p6.committee.${suffix}@pict.edu`,
            password: passHash,
            role: "STAFF",
            departmentId: arDept?._id || null,
            dashboardPermissions: ["ANTI_RAGGING"],
            isActive: true,
        });
        const student = await Student.create({
            name: `P6 Student ${suffix}`,
            fullName: `P6 Student ${suffix}`,
            email: `p6.student.${suffix}@ms.pict.edu`,
            prn: `F24CE${suffix}`,
            role: "STUDENT",
            doorNumber: "101",
            isHostelResident: false,
            hostelAdmissionStatus: "NOT_ADMITTED",
            isActive: true,
        });
        createdUsers.push(mainAdmin._id, incharge._id, warden._id, committee._id, student._id);

        const adminToken = makeToken(mainAdmin);
        const inchargeToken = makeToken(incharge);
        const wardenToken = makeToken(warden);
        const committeeToken = makeToken(committee);
        const studentToken = makeToken(student);

        // Create confidential Anti-Ragging complaint with media
        if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
        const arFile = `p6_ar_${suffix}.png`;
        const arFilePath = path.join(UPLOAD_DIR, arFile);
        fs.writeFileSync(arFilePath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
        createdFiles.push(arFilePath);

        const arCompRes = await httpReq("POST", "/api/complaints", {
            token: studentToken,
            body: {
                title: `P6 Secret Ragging Title ${suffix}`,
                description: "Confidential incident details",
                departmentId: String(arDept._id),
                category: "Anti-Ragging",
            },
        });
        const arCompId = arCompRes.data?.complaint?._id;
        createdComplaints.push(arCompId);
        await Complaint.findByIdAndUpdate(arCompId, {
            $set: { media: [{ url: `/uploads/${arFile}`, type: "image" }], createdAt: new Date(Date.now() - 72 * 60 * 60 * 1000) },
        });

        const arCase = await AntiRaggingCase.create({
            caseNumber: `ARC-P6-${suffix}`,
            referenceId: `AR-2026-P6-${suffix}`,
            title: `P6 Case Dossier ${suffix}`,
            description: "Sensitive dossier",
            severity: "SERIOUS",
            status: "CONFIDENTIAL_REPORTED",
        });
        createdCases.push(arCase._id);

        // 1. Anti-Ragging API & Case Isolation: MAIN_ADMIN (without clearance), INCHARGE, WARDEN -> 403; Committee -> 200
        const [adminCaseRes, incCaseRes, wardCaseRes, commCaseRes] = await Promise.all([
            httpReq("GET", `/api/anti-ragging/cases/${arCase._id}`, { token: adminToken }),
            httpReq("GET", `/api/anti-ragging/cases/${arCase._id}`, { token: inchargeToken }),
            httpReq("GET", `/api/anti-ragging/cases/${arCase._id}`, { token: wardenToken }),
            httpReq("GET", `/api/anti-ragging/cases/${arCase._id}`, { token: committeeToken }),
        ]);
        assert(
            adminCaseRes.status === 403 && incCaseRes.status === 403 && wardCaseRes.status === 403 && commCaseRes.status === 200,
            "1. AntiRaggingCase dossier blocked (403) for Main Admin (without clearance), Incharge, Warden; allowed (200) for Committee",
            `statuses: admin=${adminCaseRes.status}, inc=${incCaseRes.status}, ward=${wardCaseRes.status}, comm=${commCaseRes.status}`
        );

        // 2. Confidential complaint detail & media blocked for Main Admin & Incharge, allowed for Committee & Owner
        const [adminCompRes, incCompRes, commCompRes, ownerCompRes, adminMediaRes, commMediaRes, ownerMediaRes] = await Promise.all([
            httpReq("GET", `/api/complaints/${arCompId}`, { token: adminToken }),
            httpReq("GET", `/api/complaints/${arCompId}`, { token: inchargeToken }),
            httpReq("GET", `/api/complaints/${arCompId}`, { token: committeeToken }),
            httpReq("GET", `/api/complaints/${arCompId}`, { token: studentToken }),
            httpReq("GET", `/uploads/${arFile}`, { token: adminToken }),
            httpReq("GET", `/uploads/${arFile}`, { token: committeeToken }),
            httpReq("GET", `/uploads/${arFile}`, { token: studentToken }),
        ]);
        assert(
            adminCompRes.status === 403 &&
            incCompRes.status === 403 &&
            commCompRes.status === 200 &&
            ownerCompRes.status === 200 &&
            adminMediaRes.status === 403 &&
            commMediaRes.status === 200 &&
            ownerMediaRes.status === 200,
            "2. Confidential complaint & attachment blocked for un-cleared Main Admin/Incharge (403), allowed for Committee & Owner (200)"
        );

        // 3. Incharge SLA breaches, drill-down, kanban, operational dashboard exclude confidential complaint
        const [slaRes, drillRes, kanbanRes, opRes] = await Promise.all([
            httpReq("GET", "/api/incharge/sla-breaches", { token: inchargeToken }),
            httpReq("GET", "/api/incharge/drill-down", { token: inchargeToken }),
            httpReq("GET", "/api/incharge/kanban", { token: inchargeToken }),
            httpReq("GET", "/api/incharge/operational-dashboard", { token: inchargeToken }),
        ]);
        const leakedInIncharge =
            JSON.stringify(slaRes.data).includes(String(arCompId)) ||
            JSON.stringify(drillRes.data).includes(String(arCompId)) ||
            JSON.stringify(kanbanRes.data).includes(String(arCompId)) ||
            JSON.stringify(opRes.data).includes(String(arCompId));
        assert(!leakedInIncharge, "3. Incharge monitoring endpoints (SLA, drill-down, kanban, operational-dashboard) do not leak Anti-Ragging records");

        // 4. Anti-Ragging notification uses valid category ANTI_RAGGING, does not leak title, and uses DISPATCHED_SOCKET
        const arNotifs = await Notification.find({ entityId: String(arCompId) }).lean();
        const arNotif = arNotifs.find(n => n.category === "ANTI_RAGGING") || arNotifs[0];
        const leakedTitle = arNotifs.some(n => (n.message || "").includes(String(suffix)) || (n.title || "").includes(String(suffix)));
        const studentRetryRes = arNotif ? await httpReq("POST", `/api/notifications/${arNotif._id}/retry`, { token: studentToken }) : { status: 0 };
        const adminRetryRes = arNotif ? await httpReq("POST", `/api/notifications/${arNotif._id}/retry`, { token: adminToken }) : { status: 0 };
        assert(
            Boolean(arNotif) &&
            arNotif.category === "ANTI_RAGGING" &&
            !leakedTitle &&
            arNotif.metadata?.deliveryStatus === "DISPATCHED_SOCKET" &&
            studentRetryRes.status === 403 &&
            adminRetryRes.status === 200,
            "4. Anti-Ragging notification uses ANTI_RAGGING category, hides sensitive title, marks DISPATCHED_SOCKET, and protects retry endpoint",
            `count=${arNotifs.length}, cats=${JSON.stringify(arNotifs.map(n=>n.category))}, leakedTitle=${leakedTitle}, status=${arNotif?.metadata?.deliveryStatus}, retry=${studentRetryRes.status}/${adminRetryRes.status}`
        );

        // 5. Announcements & Emergency Broadcasts: targeting, acknowledgement, and AuditLog
        const annRes = await httpReq("POST", "/api/admin/announcements", {
            token: adminToken,
            body: {
                title: `P6 Emergency Drill ${suffix}`,
                body: "Assemble in courtyard",
                targetRole: "STUDENT",
                isEmergency: true,
            },
        });
        const annId = annRes.data?.announcement?._id;
        createdAnnouncements.push(annId);

        const [studAnnRes, wardAnnRes, ackRes, broadcastAudit] = await Promise.all([
            httpReq("GET", "/api/notifications/announcements", { token: studentToken }),
            httpReq("GET", "/api/notifications/announcements", { token: wardenToken }),
            httpReq("POST", `/api/notifications/announcements/${annId}/acknowledge`, { token: studentToken }),
            AuditLog.findOne({ action: "EMERGENCY_BROADCAST_SENT", "target.id": annId }).lean(),
        ]);
        const studSees = (studAnnRes.data?.announcements || []).some(a => String(a._id) === String(annId));
        const wardSees = (wardAnnRes.data?.announcements || []).some(a => String(a._id) === String(annId));
        assert(
            annRes.status === 201 && studSees && !wardSees && ackRes.status === 200 && Boolean(broadcastAudit),
            "5. Targeted emergency announcement reaches STUDENT, hides from WARDEN, records acknowledgement and AuditLog",
            `annRes=${annRes.status}, studSees=${studSees}, wardSees=${wardSees}, ackRes=${ackRes.status}, audit=${Boolean(broadcastAudit)}`
        );
    } finally {
        await Complaint.deleteMany({ _id: { $in: createdComplaints } }).catch(() => {});
        await AntiRaggingCase.deleteMany({ _id: { $in: createdCases } }).catch(() => {});
        await Announcement.deleteMany({ _id: { $in: createdAnnouncements } }).catch(() => {});
        await Notification.deleteMany({ entityId: { $in: createdComplaints.map(String) } }).catch(() => {});
        await User.deleteMany({ _id: { $in: createdUsers } }).catch(() => {});
        for (const f of createdFiles) {
            try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (_) {}
        }
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 6 REGRESSION SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
    console.error("Fatal test error:", err);
    process.exit(1);
});
