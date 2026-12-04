const path = require("path");
require(path.join(__dirname, "../backend/node_modules/dotenv")).config({ path: path.join(__dirname, "../backend/.env") });
const mongoose = require(path.join(__dirname, "../backend/node_modules/mongoose"));
const bcrypt = require(path.join(__dirname, "../backend/node_modules/bcryptjs"));
const jwt = require(path.join(__dirname, "../backend/node_modules/jsonwebtoken"));

const { User, MainAdmin, Staff, Student } = require("../backend/models/User");
const Department = require("../backend/models/Department");
const ComplaintCategory = require("../backend/models/ComplaintCategory");
const Complaint = require("../backend/models/Complaint");
const { routeAndAssignComplaint } = require("../backend/services/workloadRoutingService");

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

    const cleanup = { users: [], depts: [], cats: [], complaints: [] };

    try {
        const pwHash = await bcrypt.hash("TestPass@123", 6);
        const admin = await MainAdmin.create({
            name: `P6C Admin ${suffix}`,
            email: `p6c_adm_${suffix}@pict.edu`,
            password: pwHash,
            role: "MAIN_ADMIN",
            isActive: true,
        });
        const dept = await Department.create({
            name: `P6C Dept ${suffix}`,
            code: `P6C_${suffix}`,
            isActive: true,
            complaintCategories: [`P6CatA_${suffix}`, `P6CatB_${suffix}`],
            workloadPolicy: { autoAssignIndividual: true, balancingStrategy: "LOWEST_WORKLOAD", maxActiveJobsPerEmployee: 1 },
            escalationPolicy: { unresolvedThresholdHours: 48, ackDeadlineMinutes: 120 },
        });
        const catA = await ComplaintCategory.create({ name: `P6CatA_${suffix}`, code: `P6CATA_${suffix}`, departmentId: dept._id, isActive: true });
        const catB = await ComplaintCategory.create({ name: `P6CatB_${suffix}`, code: `P6CATB_${suffix}`, departmentId: dept._id, isActive: true });
        const staff1 = await Staff.create({
            name: `P6C Staff ${suffix}`,
            email: `p6c_staff_${suffix}@pict.edu`,
            password: pwHash,
            role: "STAFF",
            departmentId: dept._id,
            maxConcurrentJobs: 1,
            isActive: true,
            isAvailable: true,
        });
        const stud = await Student.create({
            name: `P6C Stud ${suffix}`,
            email: `p6c_stud_${suffix}@ms.pict.edu`,
            prn: `F24P6C_${suffix}`,
            role: "STUDENT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            doorNumber: "105",
            isActive: true,
        });
        cleanup.users.push(admin._id, staff1._id, stud._id);
        cleanup.depts.push(dept._id);
        cleanup.cats.push(catA._id, catB._id);

        const adminToken = jwt.sign({ id: admin._id, role: "MAIN_ADMIN" }, JWT_SECRET, { expiresIn: "15m" });
        const staffToken = jwt.sign({ id: staff1._id, role: "STAFF" }, JWT_SECRET, { expiresIn: "15m" });

        // 1. Policy range validation rejects invalid SLA/capacity
        const badCap = await httpReq("PATCH", `/api/admin/departments/${dept._id}`, {
            token: adminToken,
            body: { workloadPolicy: { maxActiveJobsPerEmployee: 0 } },
        });
        const badAck = await httpReq("PATCH", `/api/admin/departments/${dept._id}`, {
            token: adminToken,
            body: { escalationPolicy: { ackDeadlineMinutes: 2 } },
        });
        assert(
            "1. Department policy update rejects invalid capacity (0) and ackDeadline (<5m) with 400 INVALID_POLICY_CONFIGURATION",
            badCap.status === 400 && badCap.json?.code === "INVALID_POLICY_CONFIGURATION" && badAck.status === 400 && badAck.json?.code === "INVALID_POLICY_CONFIGURATION",
            `badCap=${badCap.status}, badAck=${badAck.status}`
        );

        // 2. Existing complaint deadline preserved when SLA updated; new complaint uses updated SLA
        const existingComp = await Complaint.create({
            studentId: stud._id,
            doorNumber: "105",
            category: `P6CatA_${suffix}`,
            departmentId: dept._id,
            title: `P6C Existing ${suffix}`,
            description: "Old SLA",
            status: "Pending",
            lifecycleState: "SUBMITTED",
        });
        cleanup.complaints.push(existingComp._id);
        await routeAndAssignComplaint({ complaintId: existingComp._id, departmentId: dept._id });
        const existingAfterRoute = await Complaint.findById(existingComp._id).lean();
        const origSlaMs = new Date(existingAfterRoute.slaDueAt).getTime();

        await httpReq("PATCH", `/api/admin/departments/${dept._id}`, {
            token: adminToken,
            body: { escalationPolicy: { unresolvedThresholdHours: 12, ackDeadlineMinutes: 30 } },
        });
        const existingAfterPolicyChange = await Complaint.findById(existingComp._id).lean();

        const newComp = await Complaint.create({
            studentId: stud._id,
            doorNumber: "105",
            category: `P6CatA_${suffix}`,
            departmentId: dept._id,
            title: `P6C NewSLA ${suffix}`,
            description: "New SLA",
            status: "Pending",
            lifecycleState: "SUBMITTED",
        });
        cleanup.complaints.push(newComp._id);
        await routeAndAssignComplaint({ complaintId: newComp._id, departmentId: dept._id });
        const newAfterRoute = await Complaint.findById(newComp._id).lean();
        const newSlaHours = Math.round((new Date(newAfterRoute.slaDueAt) - new Date(newAfterRoute.createdAt)) / 3600000);
        const newAckMins = Math.round((new Date(newAfterRoute.ackDeadline) - new Date(newAfterRoute.createdAt)) / 60000);

        assert(
            "2. SLA policy change applies to new complaints (12h SLA, 30m ack) while preserving existing complaint deadlines",
            new Date(existingAfterPolicyChange.slaDueAt).getTime() === origSlaMs && newSlaHours === 12 && newAckMins === 30,
            `preserved=${new Date(existingAfterPolicyChange.slaDueAt).getTime() === origSlaMs}, newSlaHours=${newSlaHours}, newAckMins=${newAckMins}`
        );

        // 3. Two concurrent claims by same employee on last available slot (maxConcurrentJobs=1)
        await Complaint.updateMany({ _id: { $in: [existingComp._id, newComp._id] } }, { $set: { assignedTo: null, status: "Pending", lifecycleState: "ROUTED" } });
        const [claim1, claim2] = await Promise.all([
            httpReq("POST", `/api/staff/complaint/${existingComp._id}/claim`, { token: staffToken }),
            httpReq("POST", `/api/staff/complaint/${newComp._id}/claim`, { token: staffToken }),
        ]);
        const statuses = [claim1.status, claim2.status].sort((a, b) => a - b);
        assert(
            "3. Two concurrent claims on last slot allow exactly 1 winner (200) and reject 1 with CAPACITY_LIMIT_REACHED (409)",
            statuses[0] === 200 && statuses[1] === 409,
            `statuses=${statuses.join(",")}`
        );

        // 4. Removing a category via PATCH deactivates it while preserving historical complaints
        const removeCatRes = await httpReq("PATCH", `/api/admin/departments/${dept._id}`, {
            token: adminToken,
            body: { complaintCategories: [`P6CatA_${suffix}`] },
        });
        const catBAfter = await ComplaintCategory.findById(catB._id).lean();
        assert(
            "4. Removing a category in PATCH /departments/:id deactivates the ComplaintCategory (isActive=false)",
            removeCatRes.status === 200 && catBAfter.isActive === false,
            `patch=${removeCatRes.status}, catBActive=${catBAfter.isActive}`
        );
    } finally {
        await Complaint.deleteMany({ _id: { $in: cleanup.complaints } });
        await ComplaintCategory.deleteMany({ _id: { $in: cleanup.cats } });
        await Department.deleteMany({ _id: { $in: cleanup.depts } });
        await User.deleteMany({ _id: { $in: cleanup.users } });
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 6 DEPT CONFIG SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
    console.error("Test runner error:", err);
    process.exit(1);
});
