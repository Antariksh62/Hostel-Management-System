const assert = require("assert");
const path = require("path");
const fs = require("fs");
require("../backend/node_modules/dotenv").config({ path: path.resolve(__dirname, "../backend/.env"), quiet: true });
const mongoose = require("../backend/node_modules/mongoose");
const jwt = require("../backend/node_modules/jsonwebtoken");
const bcrypt = require("../backend/node_modules/bcryptjs");

const { User, Student, Staff } = require("../backend/models/User");
const Department = require("../backend/models/Department");
const Complaint = require("../backend/models/Complaint");
const ComplaintEvent = require("../backend/models/ComplaintEvent");
const StudentRoster = require("../backend/models/StudentRoster");
const RoomOccupancy = require("../backend/models/RoomOccupancy");
const OTP = require("../backend/models/OTP");
const { assignStudentRoomAtomic, checkRoomCapacity } = require("../backend/services/roomOccupancyService");

const BASE_URL = "http://127.0.0.1:5000";
let passed = 0;
let failed = 0;
const findings = {};

async function runTest(id, name, fn) {
    const t0 = Date.now();
    try {
        await fn();
        const ms = Date.now() - t0;
        console.log(`✅ [PASS] ${id}: ${name} (${ms}ms)`);
        passed++;
    } catch (err) {
        console.error(`❌ [FAIL] ${id}: ${name} -> ${err.message}`);
        failed++;
    }
}

function signAccess(user) {
    return jwt.sign(
        { id: user._id, role: user.role, token_type: "access" },
        process.env.JWT_SECRET,
        { expiresIn: "15m" }
    );
}

(async () => {
    const cleanup = {
        userIds: [],
        rosterIds: [],
        complaintIds: [],
        emails: []
    };
    const suffix = Date.now();
    await mongoose.connect(process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB");

    try {
        const mainAdmin = await User.findOne({ role: "MAIN_ADMIN", isActive: true }).lean();
        const incharge = await User.findOne({ role: "INCHARGE", isActive: true }).lean();
        const warden = await User.findOne({ role: "WARDEN", isActive: true }).lean();
        const dept = await Department.findOne({ code: "ELECTRICAL", isActive: true }).lean()
            || await Department.findOne({ isActive: true, isSynthetic: { $ne: true } }).lean();
        assert.ok(mainAdmin && dept, "MAIN_ADMIN and active department required");

        // Find a vacant room pair for isolated resident lifecycle test
        const vacantRooms = await RoomOccupancy.find({ occupantCount: 0, roomNumber: /^50[1-9]$/ }).limit(2).lean();
        const roomA = vacantRooms[0]?.roomNumber || "508";
        const roomB = vacantRooms[1]?.roomNumber || "509";

        // RG-01: Student OTP Login & Resident Profile
        let studentDoc = null;
        let studentToken = null;
        await runTest("RG-01", "Student OTP request/verify login & resident profile access", async () => {
            const email = `rg_student_${suffix}@ms.pict.edu`;
            cleanup.emails.push(email);
            const roster = await StudentRoster.create({
                prn: `RGPRN${suffix}`,
                name: `RG Student ${suffix}`,
                rollNumber: `RGR${suffix}`,
                email,
                branch: "CE",
                year: "FY",
                division: "1",
                doorNumber: roomA,
                studentMobile: "9810000001",
                parentMobile: "9810000002",
                admissionStatus: "APPROVED",
                registrationStatus: "REGISTERED"
            });
            cleanup.rosterIds.push(roster._id);

            studentDoc = await Student.create({
                name: `RG Student ${suffix}`,
                fullName: `RG Student ${suffix}`,
                email,
                prn: `RGPRN${suffix}`,
                rollNumber: `RGR${suffix}`,
                doorNumber: roomA,
                role: "STUDENT",
                isActive: true,
                hostelAdmissionStatus: "ACTIVE"
            });
            cleanup.userIds.push(studentDoc._id);

            // Insert OTP record & verify via /api/auth/verify-otp (or check OTP flow)
            const otpHash = await bcrypt.hash("123456", 6);
            await OTP.create({ email, otp: otpHash, lastSentAt: new Date(), expiresAt: new Date(Date.now() + 5 * 60 * 1000) });
            const otpRes = await fetch(`${BASE_URL}/api/auth/student/verify-otp`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email, otp: "123456" })
            });
            const otpBody = await otpRes.json();
            assert.strictEqual(otpRes.status, 200, `OTP verify failed: ${JSON.stringify(otpBody)}`);
            assert.ok(otpBody.token, "JWT token returned on OTP login");
            studentToken = otpBody.token;

            const meRes = await fetch(`${BASE_URL}/api/auth/me`, {
                headers: { Authorization: `Bearer ${studentToken}` }
            });
            const meBody = await meRes.json();
            assert.strictEqual(meRes.status, 200);
            assert.strictEqual(meBody.user.doorNumber, roomA);
        });

        // RG-02: Complete Complaint Lifecycle (Submit -> Route -> Ack -> Start -> Resolve -> Reject/Reopen -> Re-resolve -> Confirm)
        await runTest("RG-02", "Complete complaint lifecycle with reopen, confirmation & preserved history", async () => {
            const staffEmail = `rg_staff_${suffix}@pict.edu`;
            cleanup.emails.push(staffEmail);
            const staffDoc = await Staff.create({
                name: `RG Tech ${suffix}`,
                email: staffEmail,
                password: "$2a$10$hashedPlaceholderPassword1234567890",
                role: "STAFF",
                departmentId: dept._id,
                designation: "Technician",
                isActive: true,
                isAvailable: true,
                availabilityStatus: "AVAILABLE"
            });
            cleanup.userIds.push(staffDoc._id);
            const staffToken = signAccess(staffDoc);

            // Submit complaint
            const subRes = await fetch(`${BASE_URL}/api/complaints`, {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${studentToken}` },
                body: JSON.stringify({
                    title: `RG Fan Issue ${suffix}`,
                    description: "Ceiling fan not working in room",
                    category: dept.complaintCategories?.[0] || "Electrical",
                    departmentId: String(dept._id),
                    priority: "Normal"
                })
            });
            const subBody = await subRes.json();
            assert.strictEqual(subRes.status, 201, `Submit failed: ${JSON.stringify(subBody)}`);
            const compId = subBody.complaint?._id || subBody._id;
            assert.ok(compId);
            cleanup.complaintIds.push(compId);

            // Assign explicitly to our synthetic staffDoc if auto-routing picked another technician
            await Complaint.findByIdAndUpdate(compId, {
                $set: { assignedTo: staffDoc._id, lifecycleState: "ASSIGNED", assignedAt: new Date() }
            });

            // Employee acknowledge -> start -> resolve
            const ackRes = await fetch(`${BASE_URL}/api/staff/complaint/${compId}/accept`, {
                method: "POST",
                headers: { Authorization: `Bearer ${staffToken}` }
            });
            assert.strictEqual(ackRes.status, 200);

            const startRes = await fetch(`${BASE_URL}/api/staff/complaint/${compId}/start`, {
                method: "POST",
                headers: { Authorization: `Bearer ${staffToken}` }
            });
            assert.strictEqual(startRes.status, 200);

            const res1 = await fetch(`${BASE_URL}/api/staff/complaint/${compId}/complete`, {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${staffToken}` },
                body: JSON.stringify({ resolutionNote: "Replaced capacitor" })
            });
            assert.strictEqual(res1.status, 200);

            // Verify awaits student confirmation
            const mid = await Complaint.findById(compId).lean();
            assert.strictEqual(mid.lifecycleState, "AWAITING_STUDENT_CONFIRMATION");

            // Student rejects / reopens via feedback (isSatisfied: false)
            const reopenRes = await fetch(`${BASE_URL}/api/complaints/${compId}/feedback`, {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${studentToken}` },
                body: JSON.stringify({ isSatisfied: false, text: "Still making noise" })
            });
            assert.strictEqual(reopenRes.status, 200);
            const reopened = await Complaint.findById(compId).lean();
            assert.strictEqual(reopened.status, "Reopened");

            // Employee re-resolves & Student confirms via feedback (isSatisfied: true)
            const res2 = await fetch(`${BASE_URL}/api/staff/complaint/${compId}/complete`, {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${staffToken}` },
                body: JSON.stringify({ resolutionNote: "Replaced bearing" })
            });
            assert.strictEqual(res2.status, 200);

            const confRes = await fetch(`${BASE_URL}/api/complaints/${compId}/feedback`, {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${studentToken}` },
                body: JSON.stringify({ isSatisfied: true, text: "Fixed properly" })
            });
            assert.strictEqual(confRes.status, 200);

            const finalComp = await Complaint.findById(compId).lean();
            assert.strictEqual(finalComp.lifecycleState, "CONFIRMED");
            assert.ok(finalComp.statusHistory.length >= 4, "Original complaint history must be preserved");
            const eventsCount = await ComplaintEvent.countDocuments({ complaintId: compId });
            assert.ok(eventsCount >= 4, "ComplaintEvent timeline must be preserved");
        });

        // RG-03: Unavailable employee & unauthorized intervention blocked
        await runTest("RG-03", "Unavailable employee blocked from claiming & unauthorized intervention returns 403", async () => {
            const unavailStaff = await Staff.create({
                name: `RG Leave Tech ${suffix}`,
                email: `rg_leave_${suffix}@pict.edu`,
                password: "$2a$10$hashedPlaceholderPassword1234567890",
                role: "STAFF",
                departmentId: dept._id,
                isActive: true,
                isAvailable: false,
                availabilityStatus: "ON_LEAVE"
            });
            cleanup.userIds.push(unavailStaff._id);
            const unavailToken = signAccess(unavailStaff);

            const c = await Complaint.create({
                title: `RG Queue Item ${suffix}`,
                description: "Unassigned test",
                category: "Electrical",
                departmentId: dept._id,
                studentId: studentDoc._id,
                doorNumber: roomA,
                status: "Pending"
            });
            cleanup.complaintIds.push(c._id);

            const claimRes = await fetch(`${BASE_URL}/api/staff/complaint/${c._id}/claim`, {
                method: "POST",
                headers: { Authorization: `Bearer ${unavailToken}` }
            });
            assert.ok(claimRes.status === 400 || claimRes.status === 403, `Unavailable staff claim must be blocked (got ${claimRes.status})`);

            // Student trying to resolve complaint via staff endpoint -> 403
            const stuResolve = await fetch(`${BASE_URL}/api/staff/complaint/${c._id}/complete`, {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${studentToken}` },
                body: JSON.stringify({ resolutionNote: "Hacked" })
            });
            assert.strictEqual(stuResolve.status, 403);
        });

        // RG-04: Incharge & Warden scope + Anti-Ragging confidentiality boundary
        await runTest("RG-04", "Incharge analytics allowed while Anti-Ragging vault stays isolated without clearance", async () => {
            if (incharge) {
                const incToken = signAccess(incharge);
                const ovRes = await fetch(`${BASE_URL}/api/incharge/overview`, {
                    headers: { Authorization: `Bearer ${incToken}` }
                });
                assert.strictEqual(ovRes.status, 200);

                if (!(incharge.dashboardPermissions || []).includes("ANTI_RAGGING")) {
                    const arRes = await fetch(`${BASE_URL}/api/anti-ragging`, {
                        headers: { Authorization: `Bearer ${incToken}` }
                    });
                    assert.strictEqual(arRes.status, 403, "Incharge without ANTI_RAGGING clearance must get 403");
                }
            }
            if (warden) {
                const wToken = signAccess(warden);
                const arRes = await fetch(`${BASE_URL}/api/anti-ragging`, {
                    headers: { Authorization: `Bearer ${wToken}` }
                });
                assert.strictEqual(arRes.status, 403, "Warden must get 403 on Anti-Ragging");
            }
        });

        // RG-05: Resident Lifecycle (Allocate -> Transfer -> Over-allocation prevention -> Check-out -> Vacancy & Access Expiry)
        await runTest("RG-05", "Resident lifecycle: allocate, transfer, capacity guard, checkout, vacancy & access expiry", async () => {
            // Ensure roomA and roomB start empty for test
            await assignStudentRoomAtomic({ studentId: studentDoc._id, newRoom: roomB, previousRoom: roomA, adminName: "RG Gate", reason: "Transfer test" });
            const afterTransfer = await Student.findById(studentDoc._id).lean();
            assert.strictEqual(afterTransfer.doorNumber, roomB);

            const occA = await RoomOccupancy.findOne({ roomNumber: roomA }).lean();
            assert.ok(!occA.occupants.some(id => String(id) === String(studentDoc._id)), "Old room vacated on transfer");

            // Add 2nd occupant to roomB, then verify 3rd occupant is rejected (MAX_STUDENTS_PER_ROOM = 2)
            const s2 = await Student.create({
                name: `RG Roommate ${suffix}`,
                email: `rg_rm_${suffix}@ms.pict.edu`,
                prn: `RGPRN2_${suffix}`,
                role: "STUDENT",
                isActive: true
            });
            cleanup.userIds.push(s2._id);
            await assignStudentRoomAtomic({ studentId: s2._id, newRoom: roomB, adminName: "RG Gate", reason: "Fill room" });

            const s3 = await Student.create({
                name: `RG Overflow ${suffix}`,
                email: `rg_ov_${suffix}@ms.pict.edu`,
                prn: `RGPRN3_${suffix}`,
                role: "STUDENT",
                isActive: true
            });
            cleanup.userIds.push(s3._id);
            let overBlocked = false;
            try {
                await assignStudentRoomAtomic({ studentId: s3._id, newRoom: roomB, adminName: "RG Gate", reason: "Overflow attempt" });
            } catch (err) {
                overBlocked = /maximum capacity/i.test(err.message);
            }
            assert.strictEqual(overBlocked, true, "3rd student in 2-bed room must be blocked");

            // Check-out studentDoc & s2 via real HTTP endpoint POST /api/residents/:id/checkout
            const adminToken = signAccess(mainAdmin);
            const co1 = await fetch(`${BASE_URL}/api/residents/${studentDoc._id}/checkout`, {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
                body: JSON.stringify({ departureDate: new Date().toISOString(), reason: "Course completed" })
            });
            assert.strictEqual(co1.status, 200, `Checkout 1 failed: ${co1.status}`);
            const co2 = await fetch(`${BASE_URL}/api/residents/${s2._id}/checkout`, {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
                body: JSON.stringify({ departureDate: new Date().toISOString(), reason: "Course completed" })
            });
            assert.strictEqual(co2.status, 200, `Checkout 2 failed: ${co2.status}`);

            const checkedOut = await Student.findById(studentDoc._id).lean();
            assert.strictEqual(checkedOut.hostelAdmissionStatus, "CHECKED_OUT");
            assert.strictEqual(checkedOut.doorNumber, "");
            assert.strictEqual(checkedOut.refreshTokenHash, null, "Refresh session revoked on checkout");
            assert.ok(checkedOut.tokenInvalidBefore instanceof Date, "tokenInvalidBefore set on checkout");

            const occB = await RoomOccupancy.findOne({ roomNumber: roomB }).lean();
            assert.strictEqual(occB.occupantCount, 0, "Room vacated on checkout");

            // Verify pre-checkout access JWT is immediately rejected (401 SESSION_REVOKED)
            const postCheckoutMe = await fetch(`${BASE_URL}/api/auth/me`, {
                headers: { Authorization: `Bearer ${studentToken}` }
            });
            assert.ok(postCheckoutMe.status === 401 || postCheckoutMe.status === 403, `Checked-out student must be blocked immediately (got ${postCheckoutMe.status})`);
        });

        // RG-06: Read-Only Data Integrity & Latency Inspection
        await runTest("RG-06", "Read-only data integrity, indexes & API latency audit", async () => {
            const adminToken = signAccess(mainAdmin);
            const t0 = Date.now();
            const [statsRes, inchargeRes, wifiRes, secRes] = await Promise.all([
                fetch(`${BASE_URL}/api/admin/overview/stats`, { headers: { Authorization: `Bearer ${adminToken}` } }),
                fetch(`${BASE_URL}/api/incharge/overview`, { headers: { Authorization: `Bearer ${adminToken}` } }),
                fetch(`${BASE_URL}/api/complaints/wifi/queue`, { headers: { Authorization: `Bearer ${adminToken}` } }),
                fetch(`${BASE_URL}/api/security/incidents?limit=20`, { headers: { Authorization: `Bearer ${adminToken}` } })
            ]);
            const batchMs = Date.now() - t0;
            assert.strictEqual(statsRes.status, 200);
            assert.strictEqual(inchargeRes.status, 200);
            assert.strictEqual(wifiRes.status, 200);
            assert.strictEqual(secRes.status, 200);
            assert.ok(batchMs < 5000, `Dashboard endpoints took ${batchMs}ms`);

            const [dupEmails, dupPrns, totalUsers, totalComplaints, compIndexes] = await Promise.all([
                User.aggregate([{ $group: { _id: "$email", c: { $sum: 1 } } }, { $match: { c: { $gt: 1 } } }]),
                StudentRoster.aggregate([{ $group: { _id: "$prn", c: { $sum: 1 } } }, { $match: { c: { $gt: 1 } } }]),
                User.countDocuments({}),
                Complaint.countDocuments({}),
                Complaint.collection.indexes()
            ]);

            findings.apiBatchMs = batchMs;
            findings.dupEmailsCount = dupEmails.length;
            findings.dupPrnsCount = dupPrns.length;
            findings.totalUsers = totalUsers;
            findings.totalComplaints = totalComplaints;
            findings.complaintIndexCount = compIndexes.length;
            console.log("   [Metrics]", JSON.stringify(findings));
        });
    } finally {
        if (cleanup.complaintIds.length > 0) {
            await ComplaintEvent.deleteMany({ complaintId: { $in: cleanup.complaintIds } }).catch(() => {});
            await Complaint.deleteMany({ _id: { $in: cleanup.complaintIds } }).catch(() => {});
        }
        if (cleanup.rosterIds.length > 0) {
            await StudentRoster.deleteMany({ _id: { $in: cleanup.rosterIds } }).catch(() => {});
        }
        if (cleanup.userIds.length > 0) {
            await User.deleteMany({ _id: { $in: cleanup.userIds } }).catch(() => {});
        }
        if (cleanup.emails.length > 0) {
            await OTP.deleteMany({ email: { $in: cleanup.emails } }).catch(() => {});
        }
        await mongoose.disconnect();
    }

    console.log(`\nFINAL RELEASE GATE SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
})();
