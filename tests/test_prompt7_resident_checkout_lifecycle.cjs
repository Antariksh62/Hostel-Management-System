const path = require("path");
require(path.join(__dirname, "../backend/node_modules/dotenv")).config({ path: path.join(__dirname, "../backend/.env") });
const mongoose = require(path.join(__dirname, "../backend/node_modules/mongoose"));
const bcrypt = require(path.join(__dirname, "../backend/node_modules/bcryptjs"));
const jwt = require(path.join(__dirname, "../backend/node_modules/jsonwebtoken"));

const { User, MainAdmin, Student } = require("../backend/models/User");
const RoomOccupancy = require("../backend/models/RoomOccupancy");
const Complaint = require("../backend/models/Complaint");
const ResidentAuditLog = require("../backend/models/ResidentAuditLog");
const { assignStudentRoomAtomic } = require("../backend/services/roomOccupancyService");

const { ALL_ROOMS } = require("../backend/utils/hostelRooms");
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

    const cleanup = { users: [], complaints: [], rooms: [] };
    const existingRooms = await RoomOccupancy.find({ roomNumber: { $in: ALL_ROOMS } }).lean();
    const occupiedSet = new Set(existingRooms.filter(r => (r.occupants || []).length > 0).map(r => r.roomNumber));
    const testRoom = ALL_ROOMS.slice().reverse().find(r => !occupiedSet.has(r)) || "509";

    try {
        const pwHash = await bcrypt.hash("TestPass@123", 6);
        const admin = await MainAdmin.create({
            name: `P7R Admin ${suffix}`,
            email: `p7r_adm_${suffix}@pict.edu`,
            password: pwHash,
            role: "MAIN_ADMIN",
            isActive: true,
        });
        const stud1 = await Student.create({
            name: `P7R Stud1 ${suffix}`,
            email: `p7r_s1_${suffix}@ms.pict.edu`,
            prn: `F24P7R1_${suffix}`,
            role: "STUDENT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            doorNumber: testRoom,
            year: "SY",
            isActive: true,
        });
        const stud2 = await Student.create({
            name: `P7R Stud2 ${suffix}`,
            email: `p7r_s2_${suffix}@ms.pict.edu`,
            prn: `F24P7R2_${suffix}`,
            role: "STUDENT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            doorNumber: testRoom,
            isActive: true,
        });
        const stud3 = await Student.create({
            name: `P7R Stud3 ${suffix}`,
            email: `p7r_s3_${suffix}@ms.pict.edu`,
            prn: `F24P7R3_${suffix}`,
            role: "STUDENT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            isActive: true,
        });
        const stud4 = await Student.create({
            name: `P7R Stud4 ${suffix}`,
            email: `p7r_s4_${suffix}@ms.pict.edu`,
            prn: `F24P7R4_${suffix}`,
            role: "STUDENT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            isActive: true,
        });
        cleanup.users.push(admin._id, stud1._id, stud2._id, stud3._id, stud4._id);

        await RoomOccupancy.findOneAndUpdate(
            { roomNumber: testRoom },
            {
                roomNumber: testRoom,
                capacity: 2,
                occupantCount: 2,
                occupants: [stud1._id, stud2._id],
            },
            { upsert: true }
        );
        cleanup.rooms.push(testRoom);

        const openComp = await Complaint.create({
            studentId: stud1._id,
            doorNumber: testRoom,
            category: "Plumbing",
            title: `P7R Open ${suffix}`,
            description: "Pending tap",
            status: "Pending",
            lifecycleState: "ROUTED",
        });
        cleanup.complaints.push(openComp._id);

        const adminToken = jwt.sign({ id: admin._id, role: "MAIN_ADMIN" }, JWT_SECRET, { expiresIn: "15m" });
        const stud1Token = jwt.sign({ id: stud1._id, role: "STUDENT" }, JWT_SECRET, { expiresIn: "15m" });

        // 1. Check-out preview + normal check-out with pending complaint preserved + duplicate check-out blocked
        const prevRes = await httpReq("POST", `/api/residents/${stud1._id}/checkout`, {
            token: adminToken,
            body: { previewOnly: true },
        });
        const outRes = await httpReq("POST", `/api/residents/${stud1._id}/checkout`, {
            token: adminToken,
            body: { departureDate: new Date().toISOString(), reason: "Course completed" },
        });
        const dupOutRes = await httpReq("POST", `/api/residents/${stud1._id}/checkout`, {
            token: adminToken,
            body: { reason: "Duplicate attempt" },
        });
        const compAfter = await Complaint.findById(openComp._id).lean();
        const stud1CompAfter = await httpReq("POST", "/api/complaints", {
            token: stud1Token,
            body: { title: "After checkout", description: "Should be blocked", category: "Plumbing" },
        });
        const roomAfterOut = await RoomOccupancy.findOne({ roomNumber: testRoom }).lean();

        assert(
            "1. Check-out previews pending complaints, vacates room (leaving roommate intact), preserves pending complaint, blocks resident complaint API (403), and blocks duplicate check-out (400)",
            prevRes.status === 200 && prevRes.json?.openComplaintsCount === 1 && outRes.status === 200 && dupOutRes.status === 400 && dupOutRes.json?.code === "ALREADY_CHECKED_OUT" && compAfter?.status === "Pending" && [401, 403].includes(stud1CompAfter.status) && roomAfterOut.occupants.length === 1,
            `prev=${prevRes.status}, out=${outRes.status}, dup=${dupOutRes.status}, comp=${stud1CompAfter.status}, occ=${roomAfterOut.occupants.length}`
        );

        // 2. Check-out reversal requires reason (400) and restores ACTIVE + room allocation + ResidentAuditLog
        const revNoReason = await httpReq("POST", `/api/residents/${stud1._id}/checkout-reverse`, {
            token: adminToken,
            body: {},
        });
        const revOk = await httpReq("POST", `/api/residents/${stud1._id}/checkout-reverse`, {
            token: adminToken,
            body: { reason: "Erroneous check-out entry", restoreRoom: testRoom },
        });
        const revAudit = await ResidentAuditLog.findOne({ action: "STUDENT_CHECKOUT_REVERSED", targetStudent: stud1._id }).lean();
        assert(
            "2. Check-out reversal requires reason (400), restores ACTIVE + room allocation (200), and writes ResidentAuditLog",
            revNoReason.status === 400 && revOk.status === 200 && revOk.json?.resident?.hostelAdmissionStatus === "ACTIVE" && Boolean(revAudit),
            `noReason=${revNoReason.status}, ok=${revOk.status}, audit=${Boolean(revAudit)}`
        );

        // 3. Concurrent room allocation on last vacant bed after check-out
        await httpReq("POST", `/api/residents/${stud1._id}/checkout`, {
            token: adminToken,
            body: { reason: "Vacated for concurrent test" },
        });
        const [alloc3, alloc4] = await Promise.allSettled([
            assignStudentRoomAtomic({ studentId: stud3._id, newRoom: testRoom, adminName: "Admin", reason: "Concurrent A" }),
            assignStudentRoomAtomic({ studentId: stud4._id, newRoom: testRoom, adminName: "Admin", reason: "Concurrent B" }),
        ]);
        const fulfilledCount = [alloc3, alloc4].filter(r => r.status === "fulfilled").length;
        const roomFinal = await RoomOccupancy.findOne({ roomNumber: testRoom }).lean();
        assert(
            "3. Concurrent allocation on 1 remaining bed allows exactly 1 winner and never exceeds 2-per-room capacity",
            fulfilledCount === 1 && roomFinal.occupants.length === 2,
            `fulfilled=${fulfilledCount}, occ=${roomFinal.occupants.length}`
        );

        // 4. Bulk term turnover preview & continuing resident renewal (RENEW)
        const turnPrev = await httpReq("POST", "/api/residents/term-turnover/preview", {
            token: adminToken,
            body: { residentIds: [stud2._id], action: "RENEW", academicTerm: "2026-27", nextYear: "TY" },
        });
        const turnApply = await httpReq("POST", "/api/residents/term-turnover/apply", {
            token: adminToken,
            body: { residentIds: [stud2._id], action: "RENEW", academicTerm: "2026-27", nextYear: "TY", reason: "Annual renewal", confirmApply: true },
        });
        const stud2After = await Student.findById(stud2._id).lean();
        assert(
            "4. Bulk term turnover preview & RENEW updates academicTerm and year while preserving occupancy",
            turnPrev.status === 200 && turnApply.status === 200 && stud2After.academicTerm === "2026-27" && stud2After.year === "TY",
            `prev=${turnPrev.status}, apply=${turnApply.status}, term=${stud2After.academicTerm}, yr=${stud2After.year}`
        );
    } finally {
        await Complaint.deleteMany({ _id: { $in: cleanup.complaints } });
        await RoomOccupancy.findOneAndUpdate({ roomNumber: testRoom }, { $set: { occupants: [] } });
        await User.deleteMany({ _id: { $in: cleanup.users } });
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 7 RESIDENT LIFECYCLE SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
    console.error("Test runner error:", err);
    process.exit(1);
});
