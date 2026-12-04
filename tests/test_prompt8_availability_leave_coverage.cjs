const path = require("path");
require(path.join(__dirname, "../backend/node_modules/dotenv")).config({ path: path.join(__dirname, "../backend/.env") });
const mongoose = require(path.join(__dirname, "../backend/node_modules/mongoose"));
const bcrypt = require(path.join(__dirname, "../backend/node_modules/bcryptjs"));
const jwt = require(path.join(__dirname, "../backend/node_modules/jsonwebtoken"));

const { User, MainAdmin, Staff, Student } = require("../backend/models/User");
const Department = require("../backend/models/Department");
const Complaint = require("../backend/models/Complaint");
const AuditLog = require("../backend/models/AuditLog");
const { routeAndAssignComplaint } = require("../backend/services/workloadRoutingService");
const { processScheduledLeaves } = require("../backend/services/staffLifecycleService");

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

    const cleanup = { users: [], depts: [], complaints: [] };

    try {
        const pwHash = await bcrypt.hash("TestPass@123", 6);
        const admin = await MainAdmin.create({
            name: `P8A Admin ${suffix}`,
            email: `p8a_adm_${suffix}@pict.edu`,
            password: pwHash,
            role: "MAIN_ADMIN",
            isActive: true,
        });
        const dept = await Department.create({
            name: `P8A Dept ${suffix}`,
            code: `P8A_${suffix}`,
            isActive: true,
            workloadPolicy: { autoAssignIndividual: true, balancingStrategy: "LOWEST_WORKLOAD", maxActiveJobsPerEmployee: 3 },
        });
        const staffOnDuty = await Staff.create({
            name: `P8A OnDuty ${suffix}`,
            email: `p8a_on_${suffix}@pict.edu`,
            password: pwHash,
            role: "STAFF",
            departmentId: dept._id,
            availabilityStatus: "AVAILABLE",
            isAvailable: true,
            isActive: true,
        });
        const staffOffDuty = await Staff.create({
            name: `P8A OffDuty ${suffix}`,
            email: `p8a_off_${suffix}@pict.edu`,
            password: pwHash,
            role: "STAFF",
            departmentId: dept._id,
            availabilityStatus: "OFF_DUTY",
            isAvailable: false,
            isActive: true,
        });
        const stud = await Student.create({
            name: `P8A Stud ${suffix}`,
            email: `p8a_stud_${suffix}@ms.pict.edu`,
            prn: `F24P8A_${suffix}`,
            role: "STUDENT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            doorNumber: "205",
            isActive: true,
        });
        cleanup.users.push(admin._id, staffOnDuty._id, staffOffDuty._id, stud._id);
        cleanup.depts.push(dept._id);

        const adminToken = jwt.sign({ id: admin._id, role: "MAIN_ADMIN" }, JWT_SECRET, { expiresIn: "15m" });
        const offToken = jwt.sign({ id: staffOffDuty._id, role: "STAFF" }, JWT_SECRET, { expiresIn: "15m" });

        // 1. Available employee receives auto-assignment; off-duty employee does NOT
        const comp1 = await Complaint.create({
            studentId: stud._id,
            doorNumber: "205",
            category: dept.name,
            departmentId: dept._id,
            title: `P8A Auto ${suffix}`,
            description: "Test",
            status: "Pending",
            lifecycleState: "SUBMITTED",
        });
        cleanup.complaints.push(comp1._id);
        await routeAndAssignComplaint({ complaintId: comp1._id, departmentId: dept._id });
        const comp1After = await Complaint.findById(comp1._id).lean();
        assert(
            "1. Auto-assignment selects available employee and skips off-duty employee",
            String(comp1After.assignedTo) === String(staffOnDuty._id),
            `assignedTo=${comp1After.assignedTo}`
        );

        // 2. Manual claim by unavailable employee blocked (403 EMPLOYEE_UNAVAILABLE) for normal priority; allowed for Emergency override
        const unavailComp = await Complaint.create({
            studentId: stud._id,
            doorNumber: "205",
            category: dept.name,
            departmentId: dept._id,
            title: `P8A ClaimNormal ${suffix}`,
            description: "Normal claim test",
            priority: "Normal",
            status: "Pending",
            lifecycleState: "ROUTED",
        });
        const emergComp = await Complaint.create({
            studentId: stud._id,
            doorNumber: "205",
            category: dept.name,
            departmentId: dept._id,
            title: `P8A ClaimEmerg ${suffix}`,
            description: "Emergency claim test",
            priority: "Emergency",
            status: "Pending",
            lifecycleState: "ROUTED",
        });
        cleanup.complaints.push(unavailComp._id, emergComp._id);

        const blockedClaim = await httpReq("POST", `/api/staff/complaint/${unavailComp._id}/claim`, { token: offToken, body: {} });
        const emergClaim = await httpReq("POST", `/api/staff/complaint/${emergComp._id}/claim`, {
            token: offToken,
            body: { emergencyOverride: true, overrideReason: "On-site emergency response" },
        });
        const overrideAudit = await AuditLog.findOne({ action: "UNAVAILABLE_CLAIM_OVERRIDE", "target.id": emergComp._id }).lean();
        assert(
            "2. Manual claim blocked for unavailable employee (403 EMPLOYEE_UNAVAILABLE) unless Emergency/override (200 + AuditLog)",
            blockedClaim.status === 403 && blockedClaim.json?.code === "EMPLOYEE_UNAVAILABLE" && emergClaim.status === 200 && Boolean(overrideAudit),
            `blocked=${blockedClaim.status}, emerg=${emergClaim.status}, audit=${Boolean(overrideAudit)}`
        );

        // 3. Scheduled leave marks employee ON_LEAVE, surfaces openAssignmentsCount, preserves existing work, and restores AVAILABLE after end date
        const leaveRes = await httpReq("PATCH", `/api/admin/staff/${staffOnDuty._id}/availability`, {
            token: adminToken,
            body: {
                scheduledLeave: {
                    startsAt: new Date(Date.now() - 60000).toISOString(),
                    endsAt: new Date(Date.now() + 3600000).toISOString(),
                    reason: "Annual leave",
                },
            },
        });
        const onLeaveUser = await User.findById(staffOnDuty._id).lean();
        const existingWorkPreserved = await Complaint.findById(comp1._id).lean();

        // Now department has NO eligible on-duty staff -> new complaint goes to QUEUED_UNASSIGNED
        const compQueued = await Complaint.create({
            studentId: stud._id,
            doorNumber: "205",
            category: dept.name,
            departmentId: dept._id,
            title: `P8A NoEligible ${suffix}`,
            description: "Should queue",
            status: "Pending",
            lifecycleState: "SUBMITTED",
        });
        cleanup.complaints.push(compQueued._id);
        const routeQueueRes = await routeAndAssignComplaint({ complaintId: compQueued._id, departmentId: dept._id });

        // Fast-forward leave end -> processScheduledLeaves restores AVAILABLE
        await User.findByIdAndUpdate(staffOnDuty._id, { $set: { "scheduledLeave.endsAt": new Date(Date.now() - 1000) } });
        await processScheduledLeaves();
        const returnedUser = await User.findById(staffOnDuty._id).lean();

        assert(
            "3. Scheduled leave marks ON_LEAVE, surfaces openAssignmentsCount, preserves existing work, queues new work (NO_AVAILABLE_STAFF), and restores AVAILABLE after end date",
            leaveRes.status === 200 && leaveRes.json?.openAssignmentsCount >= 1 && onLeaveUser.availabilityStatus === "ON_LEAVE" && String(existingWorkPreserved.assignedTo) === String(staffOnDuty._id) && routeQueueRes.status === "QUEUED_UNASSIGNED" && returnedUser.availabilityStatus === "AVAILABLE",
            `leave=${leaveRes.status}, open=${leaveRes.json?.openAssignmentsCount}, onLeave=${onLeaveUser.availabilityStatus}, q=${routeQueueRes.status}, ret=${returnedUser.availabilityStatus}`
        );
    } finally {
        await Complaint.deleteMany({ _id: { $in: cleanup.complaints } });
        await Department.deleteMany({ _id: { $in: cleanup.depts } });
        await User.deleteMany({ _id: { $in: cleanup.users } });
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 8 AVAILABILITY & LEAVE SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
    console.error("Test runner error:", err);
    process.exit(1);
});
