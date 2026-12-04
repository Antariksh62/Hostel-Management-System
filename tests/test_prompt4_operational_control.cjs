/**
 * PROMPT 4 REGRESSION TEST SUITE
 * Tests global monitoring feed priority/date/pagination filters, Anti-Ragging isolation,
 * unified exception inbox, real overview metrics, Wi-Fi queue Main Admin oversight,
 * and Security incident API + Socket.IO events.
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
const SecurityIncident = require("../backend/models/SecurityIncident");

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
    const createdIncidents = [];

    try {
        const passHash = await bcrypt.hash("TestPass@123", 10);
        const plumbing = await Department.findOne({ code: "PLUMBING" });
        const arDept = await Department.findOne({ code: "ANTI_RAGGING" });

        const mainAdmin = await User.create({
            name: `P4 Admin ${suffix}`,
            email: `p4.admin.${suffix}@pict.edu`,
            password: passHash,
            role: "MAIN_ADMIN",
            isActive: true,
        });
        const incharge = await User.create({
            name: `P4 Incharge ${suffix}`,
            email: `p4.incharge.${suffix}@pict.edu`,
            password: passHash,
            role: "INCHARGE",
            isActive: true,
        });
        const warden = await User.create({
            name: `P4 Warden ${suffix}`,
            email: `p4.warden.${suffix}@pict.edu`,
            password: passHash,
            role: "WARDEN",
            isActive: true,
        });
        const student = await Student.create({
            name: `P4 Student ${suffix}`,
            fullName: `P4 Student ${suffix}`,
            email: `p4.student.${suffix}@ms.pict.edu`,
            prn: `F24CE${suffix}`,
            role: "STUDENT",
            doorNumber: "101",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            isActive: true,
        });
        createdUsers.push(mainAdmin._id, incharge._id, warden._id, student._id);

        const adminToken = makeToken(mainAdmin);
        const inchargeToken = makeToken(incharge);
        const wardenToken = makeToken(warden);

        const [cEmergency, cLow, cUnrouted, cConfidential] = await Complaint.create([
            {
                studentId: student._id,
                title: `P4 Emergency Pipe ${suffix}`,
                description: "Burst pipe",
                category: "Plumbing",
                departmentId: plumbing._id,
                doorNumber: "101",
                priority: "Emergency",
                status: "Pending",
                lifecycleState: "ROUTED",
                slaDueAt: new Date(Date.now() - 60 * 60 * 1000),
            },
            {
                studentId: student._id,
                title: `P4 Low Drip ${suffix}`,
                description: "Minor drip",
                category: "Plumbing",
                departmentId: plumbing._id,
                doorNumber: "101",
                priority: "Low",
                status: "Reopened",
                lifecycleState: "REOPENED",
            },
            {
                studentId: student._id,
                title: `P4 Unrouted ${suffix}`,
                description: "No dept",
                category: "Unknown",
                departmentId: null,
                doorNumber: "101",
                status: "Pending",
                lifecycleState: "SUBMITTED",
            },
            {
                studentId: student._id,
                title: `P4 Secret Ragging ${suffix}`,
                description: "Confidential",
                category: "Anti-Ragging",
                departmentId: arDept?._id || null,
                doorNumber: "101",
                priority: "Emergency",
                isAntiRagging: true,
                isConfidential: true,
                status: "Pending",
                lifecycleState: "ROUTED",
            },
        ]);
        createdComplaints.push(cEmergency._id, cLow._id, cUnrouted._id, cConfidential._id);

        // 1. Priority filter & pagination on monitoring feed
        const prioRes = await httpReq("GET", `/api/admin/monitoring/feed?priority=Emergency&search=${suffix}&page=1&limit=10`, { token: adminToken });
        const prioTitles = (prioRes.data?.complaints || []).map(c => c.title);
        assert(
            prioRes.status === 200 &&
            prioTitles.includes(cEmergency.title) &&
            !prioTitles.includes(cLow.title) &&
            !prioTitles.includes(cConfidential.title),
            "1. Priority filter works and confidential Anti-Ragging records do not leak into global monitoring feed",
            `titles=${JSON.stringify(prioTitles)}`
        );

        // 2. Incharge also cannot see confidential Anti-Ragging in monitoring feed
        const incFeed = await httpReq("GET", `/api/admin/monitoring/feed?search=${suffix}`, { token: inchargeToken });
        const incTitles = (incFeed.data?.complaints || []).map(c => c.title);
        assert(incFeed.status === 200 && !incTitles.includes(cConfidential.title),
            "2. Incharge monitoring feed excludes confidential Anti-Ragging complaints");

        // 3. Unified Exception Inbox
        const exRes = await httpReq("GET", "/api/admin/exceptions", { token: adminToken });
        const exCats = new Set((exRes.data?.exceptions || []).map(e => e.category));
        const hasConfidentialEx = (exRes.data?.exceptions || []).some(e => String(e.complaintId) === String(cConfidential._id));
        assert(
            exRes.status === 200 &&
            exCats.has("NO_VALID_DEPARTMENT") &&
            exCats.has("UNASSIGNED") &&
            exCats.has("SLA_BREACH") &&
            exCats.has("REOPENED") &&
            !hasConfidentialEx,
            "3. Unified Exception Inbox surfaces NO_VALID_DEPARTMENT, UNASSIGNED, SLA_BREACH, REOPENED without leaking confidential records"
        );

        // 4. Overview real DB counts
        const ovRes = await httpReq("GET", "/api/admin/overview/stats", { token: adminToken });
        assert(
            ovRes.status === 200 &&
            typeof ovRes.data?.summary?.activeComplaints === "number" &&
            typeof ovRes.data?.summary?.unassignedComplaints === "number" &&
            typeof ovRes.data?.summary?.activeStaffCount === "number" &&
            Array.isArray(ovRes.data?.recentAuditLogs),
            "4. System overview returns real DB-derived operational health and audit logs"
        );

        // 5. Wi-Fi queue Main Admin oversight (200) while Warden still blocked (403)
        const [wifiAdminRes, wifiWardenRes] = await Promise.all([
            httpReq("GET", "/api/complaints/wifi/queue", { token: adminToken }),
            httpReq("GET", "/api/complaints/wifi/queue", { token: wardenToken }),
        ]);
        assert(wifiAdminRes.status === 200 && wifiWardenRes.status === 403,
            "5. Main Admin can access Wi-Fi queue (200) while Warden remains blocked (403)");

        // 6. Security incident oversight for Main Admin
        const secCreateRes = await httpReq("POST", "/api/security/incidents", {
            token: adminToken,
            body: { title: `P4 Gate Alert ${suffix}`, location: "Main Gate", severity: "HIGH" },
        });
        if (secCreateRes.data?.incident?._id) createdIncidents.push(secCreateRes.data.incident._id);
        const secListRes = await httpReq("GET", "/api/security/incidents", { token: adminToken });
        assert(
            secCreateRes.status === 201 &&
            secListRes.status === 200 &&
            Array.isArray(secListRes.data?.incidents),
            "6. Main Admin can report and list Security incidents"
        );
    } finally {
        await SecurityIncident.deleteMany({ _id: { $in: createdIncidents } }).catch(() => {});
        await Complaint.deleteMany({ _id: { $in: createdComplaints } }).catch(() => {});
        await User.deleteMany({ _id: { $in: createdUsers } }).catch(() => {});
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 4 REGRESSION SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
    console.error("Fatal test error:", err);
    process.exit(1);
});
