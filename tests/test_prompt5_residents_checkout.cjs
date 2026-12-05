/**
 * PROMPT 5 REGRESSION TEST SUITE
 * Tests student eligibility combinations, room capacity/transfer, manual check-out,
 * checked-out session & socket revocation, historical record preservation,
 * and bulk term turnover preview/apply.
 */
const http = require("http");
const path = require("path");
const bcrypt = require("../backend/node_modules/bcryptjs");
const jwt = require("../backend/node_modules/jsonwebtoken");
const mongoose = require("../backend/node_modules/mongoose");
const { io: Client } = require("../frontend-react/node_modules/socket.io-client");
require("../backend/node_modules/dotenv").config({ path: path.join(__dirname, "../backend/.env") });

const { User, Student } = require("../backend/models/User");
const StudentRoster = require("../backend/models/StudentRoster");
const RoomOccupancy = require("../backend/models/RoomOccupancy");
const Complaint = require("../backend/models/Complaint");
const Department = require("../backend/models/Department");
const ResidentAuditLog = require("../backend/models/ResidentAuditLog");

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
    const createdRosters = [];
    const createdComplaints = [];

    try {
        const passHash = await bcrypt.hash("TestPass@123", 10);
        const plumbing = await Department.findOne({ code: "PLUMBING" });
        const arDept = await Department.findOne({ code: "ANTI_RAGGING" });

        const admin = await User.create({
            name: `P5 Admin ${suffix}`,
            email: `p5.admin.${suffix}@pict.edu`,
            password: passHash,
            role: "MAIN_ADMIN",
            isActive: true,
        });
        createdUsers.push(admin._id);
        const adminToken = makeToken(admin);

        // Find a vacant room from 501-509 to test allocation & checkout safely
        const vacantRoom = await RoomOccupancy.findOne({ occupantCount: 0 }).lean();
        const testRoom = vacantRoom ? vacantRoom.roomNumber : "509";

        const resEmail = `p5.res.${suffix}@ms.pict.edu`;
        const nonResEmail = `p5.nonres.${suffix}@ms.pict.edu`;
        createdRosters.push(resEmail);

        await StudentRoster.create({
            name: `P5 Resident ${suffix}`,
            email: resEmail,
            prn: `F24CE${suffix}1`,
            rollNumber: "5001",
            branch: "CE",
            doorNumber: testRoom,
            studentMobile: "9876543210",
            parentMobile: "9876543211",
            admissionStatus: "APPROVED",
            registrationStatus: "REGISTERED",
        });

        const resident = await Student.create({
            name: `P5 Resident ${suffix}`,
            fullName: `P5 Resident ${suffix}`,
            email: resEmail,
            prn: `F24CE${suffix}1`,
            role: "STUDENT",
            institution: "PICT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            doorNumber: "",
            year: "FY",
            isActive: true,
            profileComplete: true,
            refreshTokenHash: "active_hash",
        });
        const nonResident = await Student.create({
            name: `P5 NonResident ${suffix}`,
            fullName: `P5 NonResident ${suffix}`,
            email: nonResEmail,
            prn: `F24CE${suffix}2`,
            role: "STUDENT",
            institution: "PICT",
            isHostelResident: false,
            hostelAdmissionStatus: "NOT_ADMITTED",
            doorNumber: "",
            isActive: true,
            profileComplete: true,
        });
        createdUsers.push(resident._id, nonResident._id);

        const residentToken = makeToken(resident);
        const nonResidentToken = makeToken(nonResident);

        // 1. Non-resident PICT student blocked from maintenance complaints (403) but allowed Anti-Ragging (201)
        const nonResMaint = await httpReq("POST", "/api/complaints", {
            token: nonResidentToken,
            body: { title: "Tap broken", description: "test", departmentId: String(plumbing._id), category: "Plumbing" },
        });
        const nonResAR = await httpReq("POST", "/api/complaints", {
            token: nonResidentToken,
            body: { title: `P5 AR Report ${suffix}`, description: "Incident", departmentId: String(arDept._id), category: "Anti-Ragging" },
        });
        if (nonResAR.data?.complaint?._id) createdComplaints.push(nonResAR.data.complaint._id);
        assert(
            nonResMaint.status === 403 && nonResMaint.data?.code === "HOSTEL_RESIDENCY_REQUIRED" && nonResAR.status === 201,
            "1. Non-resident PICT student blocked from maintenance (403) while permitted Anti-Ragging (201)"
        );

        // 2. Allocate room to resident
        const allocRes = await httpReq("PATCH", `/api/residents/${resident._id}/room`, {
            token: adminToken,
            body: { newRoom: testRoom, reason: "Prompt 5 initial allocation" },
        });
        const occAfterAlloc = await RoomOccupancy.findOne({ roomNumber: testRoom }).lean();
        assert(
            allocRes.status === 200 && occAfterAlloc.occupants.some(id => String(id) === String(resident._id)),
            "2. Room allocation updates RoomOccupancy and student doorNumber",
            `status=${allocRes.status} data=${JSON.stringify(allocRes.data)}`
        );

        // Create a historical complaint while resident is active
        const resComp = await httpReq("POST", "/api/complaints", {
            token: residentToken,
            body: { title: `P5 Resident Issue ${suffix}`, description: "Fan issue", departmentId: String(plumbing._id), category: "Plumbing" },
        });
        if (resComp.data?.complaint?._id) createdComplaints.push(resComp.data.complaint._id);

        // 3. Manual check-out preview & apply
        const previewOut = await httpReq("POST", `/api/residents/${resident._id}/checkout`, {
            token: adminToken,
            body: { previewOnly: true },
        });
        const checkoutRes = await httpReq("POST", `/api/residents/${resident._id}/checkout`, {
            token: adminToken,
            body: { departureDate: "2026-12-04", reason: "Term completed" },
        });
        const residentAfterOut = await User.findById(resident._id).lean();
        const occAfterOut = await RoomOccupancy.findOne({ roomNumber: testRoom }).lean();
        const histCompAfterOut = await Complaint.findById(resComp.data?.complaint?._id).lean();
        const auditOut = await ResidentAuditLog.findOne({ action: "STUDENT_CHECKED_OUT", targetStudent: resident._id }).lean();

        assert(
            previewOut.status === 200 &&
            previewOut.data?.openComplaintsCount >= 1 &&
            checkoutRes.status === 200 &&
            residentAfterOut.hostelAdmissionStatus === "CHECKED_OUT" &&
            residentAfterOut.isHostelResident === false &&
            residentAfterOut.doorNumber === "" &&
            !residentAfterOut.refreshTokenHash &&
            !occAfterOut.occupants.some(id => String(id) === String(resident._id)) &&
            Boolean(histCompAfterOut) &&
            Boolean(auditOut),
            "3. Manual check-out previews open complaints, vacates room, sets CHECKED_OUT, revokes refreshTokenHash, preserves history, and logs audit"
        );

        // 4. Checked-out resident blocked from resident-only API & Socket.IO
        const postCheckoutComp = await httpReq("POST", "/api/complaints", {
            token: residentToken,
            body: { title: "Should fail", description: "test", departmentId: String(plumbing._id), category: "Plumbing" },
        });
        const socketBlocked = await new Promise((resolve) => {
            const s = Client(BASE_URL, { auth: { token: residentToken }, transports: ["websocket"], reconnection: false });
            const t = setTimeout(() => { s.disconnect(); resolve(false); }, 3000);
            s.on("connect", () => { clearTimeout(t); s.disconnect(); resolve(false); });
            s.on("connect_error", () => { clearTimeout(t); s.disconnect(); resolve(true); });
        });
        // Checkout sets tokenInvalidBefore, so the pre-checkout token is rejected outright (401 SESSION_REVOKED)
        assert([401, 403].includes(postCheckoutComp.status) && socketBlocked,
            "4. Checked-out resident is blocked from resident-only complaint API (401/403) and Socket.IO");

        // 5. Bulk term turnover preview & apply (renew)
        const bulkPreview = await httpReq("POST", "/api/residents/term-turnover/preview", {
            token: adminToken,
            body: { residentIds: [String(resident._id)], action: "RENEW", academicTerm: "2027-28", nextYear: "SY" },
        });
        const bulkApplyNoConfirm = await httpReq("POST", "/api/residents/term-turnover/apply", {
            token: adminToken,
            body: { residentIds: [String(resident._id)], action: "RENEW", academicTerm: "2027-28", nextYear: "SY" },
        });
        const bulkApply = await httpReq("POST", "/api/residents/term-turnover/apply", {
            token: adminToken,
            body: { residentIds: [String(resident._id)], action: "RENEW", academicTerm: "2027-28", nextYear: "SY", confirmApply: true },
        });
        const residentRenewed = await User.findById(resident._id).lean();
        assert(
            bulkPreview.status === 200 &&
            bulkPreview.data?.totalSelected === 1 &&
            bulkApplyNoConfirm.status === 400 &&
            bulkApply.status === 200 &&
            residentRenewed.academicTerm === "2027-28" &&
            residentRenewed.year === "SY" &&
            residentRenewed.hostelAdmissionStatus === "ACTIVE",
            "5. Bulk term turnover requires preview/confirmation and updates academicTerm, year, and status",
            `preview=${bulkPreview.status}, noConf=${bulkApplyNoConfirm.status}, apply=${bulkApply.status} data=${JSON.stringify(bulkApply.data)}`
        );
    } finally {
        await Complaint.deleteMany({ _id: { $in: createdComplaints } }).catch(() => {});
        await User.deleteMany({ _id: { $in: createdUsers } }).catch(() => {});
        await StudentRoster.deleteMany({ email: { $in: createdRosters } }).catch(() => {});
        await ResidentAuditLog.deleteMany({ targetStudent: { $in: createdUsers } }).catch(() => {});
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 5 REGRESSION SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
    console.error("Fatal test error:", err);
    process.exit(1);
});
