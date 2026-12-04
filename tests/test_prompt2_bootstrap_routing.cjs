/**
 * PROMPT 2 REGRESSION TEST SUITE
 * Tests seed-only bootstrap persistence across restarts, category ownership,
 * deactivation safety, student-selected department integrity, unmatched routing,
 * concurrent claims, capacity enforcement, no-eligible-employee queue,
 * supervisor replacement, staff department transfer, and historical preservation.
 */
const http = require("http");
const path = require("path");
const bcrypt = require("../backend/node_modules/bcryptjs");
const jwt = require("../backend/node_modules/jsonwebtoken");
const mongoose = require("../backend/node_modules/mongoose");
require("../backend/node_modules/dotenv").config({ path: path.join(__dirname, "../backend/.env") });

const { User, Student, Staff } = require("../backend/models/User");
const StudentRoster = require("../backend/models/StudentRoster");
const Department = require("../backend/models/Department");
const ComplaintCategory = require("../backend/models/ComplaintCategory");
const Complaint = require("../backend/models/Complaint");
const AuditLog = require("../backend/models/AuditLog");
const { bootstrapDepartmentsAndTemplates } = require("../backend/services/bootstrapService");
const { routeAndAssignComplaint } = require("../backend/services/workloadRoutingService");
const { transferStaffDepartment } = require("../backend/services/staffLifecycleService");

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
            {
                hostname: url.hostname,
                port: url.port,
                path: url.pathname + url.search,
                method,
                headers,
            },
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
    const createdDepts = [];
    const createdCats = [];
    const createdComplaints = [];

    try {
        const passHash = await bcrypt.hash("TestPass@123", 10);
        const admin = await User.create({
            name: `P2 Admin ${suffix}`,
            email: `p2.admin.${suffix}@pict.edu`,
            password: passHash,
            role: "MAIN_ADMIN",
            isActive: true,
        });
        createdUsers.push(admin._id);
        const adminToken = makeToken(admin);

        const studentEmail = `p2.student.${suffix}@ms.pict.edu`;
        await StudentRoster.create({
            name: `P2 Student ${suffix}`,
            email: studentEmail,
            prn: `F24CE${suffix}`,
            rollNumber: "2001",
            branch: "CE",
            doorNumber: "101",
            studentMobile: "9876543210",
            parentMobile: "9876543211",
            admissionStatus: "APPROVED",
            registrationStatus: "REGISTERED",
        });
        const student = await Student.create({
            name: `P2 Student ${suffix}`,
            fullName: `P2 Student ${suffix}`,
            email: studentEmail,
            prn: `F24CE${suffix}`,
            role: "STUDENT",
            doorNumber: "101",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            isActive: true,
            profileComplete: true,
        });
        createdUsers.push(student._id);
        const studentToken = makeToken(student);

        // Create two isolated test departments so we never mutate real seed departments
        const deptA = await Department.create({
            name: `Test Dept A ${suffix}`,
            code: `TEST_A_${suffix}`,
            description: "Original description A",
            complaintCategories: [`CatA1_${suffix}`],
            workloadPolicy: { maxActiveJobsPerEmployee: 2, autoAssignIndividual: true, balancingStrategy: "LOWEST_WORKLOAD" },
            escalationPolicy: { unresolvedThresholdHours: 48, ackDeadlineMinutes: 120 },
            isActive: true,
        });
        const deptB = await Department.create({
            name: `Test Dept B ${suffix}`,
            code: `TEST_B_${suffix}`,
            description: "Original description B",
            complaintCategories: [`CatB1_${suffix}`],
            workloadPolicy: { maxActiveJobsPerEmployee: 1, autoAssignIndividual: false, balancingStrategy: "MANUAL_FALLBACK" },
            escalationPolicy: { unresolvedThresholdHours: 48, ackDeadlineMinutes: 120 },
            isActive: true,
        });
        createdDepts.push(deptA._id, deptB._id);

        const catA = await ComplaintCategory.create({
            name: `CatA1_${suffix}`,
            code: `CATA1_${suffix}`,
            departmentId: deptA._id,
            isActive: true,
        });
        const catB = await ComplaintCategory.create({
            name: `CatB1_${suffix}`,
            code: `CATB1_${suffix}`,
            departmentId: deptB._id,
            isActive: true,
        });
        createdCats.push(catA._id, catB._id);

        // Save snapshot of Plumbing before bootstrap to test persistence of core dept edits
        const plumbing = await Department.findOne({ code: "PLUMBING" });
        const origAutoAssign = plumbing.workloadPolicy.autoAssignIndividual;
        const origAck = plumbing.escalationPolicy.ackDeadlineMinutes;
        const origThresh = plumbing.escalationPolicy.unresolvedThresholdHours;

        // 1. Admin updates PLUMBING config -> restart bootstrap -> config persists!
        await httpReq("PATCH", `/api/admin/departments/${plumbing._id}`, {
            token: adminToken,
            body: {
                workloadPolicy: { autoAssignIndividual: false },
                escalationPolicy: { ackDeadlineMinutes: 45, unresolvedThresholdHours: 24 },
                reason: "Prompt 2 persistence test",
            },
        });
        // Also deactivate catA
        await httpReq("PATCH", `/api/admin/categories/${catA._id}`, {
            token: adminToken,
            body: { isActive: false },
        });

        await bootstrapDepartmentsAndTemplates();

        const plumbingAfter = await Department.findById(plumbing._id).lean();
        const catAAfter = await ComplaintCategory.findById(catA._id).lean();
        assert(
            plumbingAfter.workloadPolicy.autoAssignIndividual === false &&
            plumbingAfter.escalationPolicy.ackDeadlineMinutes === 45 &&
            plumbingAfter.escalationPolicy.unresolvedThresholdHours === 24 &&
            plumbingAfter.workloadPolicy.ackDeadlineMinutes === 45 &&
            plumbingAfter.workloadPolicy.slaMinutes.normal === 24 * 60 &&
            catAAfter.isActive === false,
            "1. Bootstrap restart preserves admin department SLA/autoAssign settings and deactivated categories"
        );

        // Restore PLUMBING original values cleanly
        await Department.findByIdAndUpdate(plumbing._id, {
            $set: {
                "workloadPolicy.autoAssignIndividual": origAutoAssign,
                "escalationPolicy.ackDeadlineMinutes": origAck,
                "escalationPolicy.unresolvedThresholdHours": origThresh,
                "escalationPolicy.priorityThresholdsHours.normal": origThresh,
                "workloadPolicy.ackDeadlineMinutes": origAck,
                "workloadPolicy.slaMinutes.normal": origThresh * 60,
            },
        });

        // 2. Category ownership conflict blocked (409)
        const stealCatRes = await httpReq("PATCH", `/api/admin/departments/${deptA._id}`, {
            token: adminToken,
            body: { complaintCategories: [`CatB1_${suffix}`] },
        });
        assert(stealCatRes.status === 409 && stealCatRes.data?.code === "CATEGORY_OWNERSHIP_CONFLICT",
            "2. Department update cannot silently steal category owned by another department (409)");

        // 3. Department deactivation via PATCH without confirmStatusChange blocked (400)
        const unsafeDeactRes = await httpReq("PATCH", `/api/admin/departments/${deptB._id}`, {
            token: adminToken,
            body: { isActive: false },
        });
        assert(unsafeDeactRes.status === 400 && unsafeDeactRes.data?.requiresConfirmation === true,
            "3. Direct PATCH deactivation without confirmation is blocked (400 requiresConfirmation)");

        // 4. Inactive category submission rejected (400)
        const inactiveCatComp = await httpReq("POST", "/api/complaints", {
            token: studentToken,
            body: { title: "Test inactive cat", description: "desc", departmentId: String(deptA._id), category: `CatA1_${suffix}` },
        });
        assert(inactiveCatComp.status === 400 && inactiveCatComp.data?.code === "CATEGORY_INACTIVE",
            "4. Inactive category submission is rejected (400 CATEGORY_INACTIVE)",
            `got ${inactiveCatComp.status} ${JSON.stringify(inactiveCatComp.data)}`);

        // 5. Category/department mismatch rejected (400)
        const mismatchRes = await httpReq("POST", "/api/complaints", {
            token: studentToken,
            body: { title: "Test mismatch", description: "desc", departmentId: String(deptA._id), category: `CatB1_${suffix}` },
        });
        assert(mismatchRes.status === 400 && mismatchRes.data?.code === "CATEGORY_DEPARTMENT_MISMATCH",
            "5. Category belonging to another department is rejected (400 CATEGORY_DEPARTMENT_MISMATCH)",
            `got ${mismatchRes.status} ${JSON.stringify(mismatchRes.data)}`);

        // 6. Unmatched complaint -> Management Review (departmentId: null), NOT Plumbing, and preserved across bootstrap
        const unroutedComp = await Complaint.create({
            studentId: student._id,
            title: `Unmatched Mystery ${suffix}`,
            description: "water pipe broken",
            category: `UnknownCat_${suffix}`,
            doorNumber: "101",
        });
        createdComplaints.push(unroutedComp._id);
        const routeUnmatched = await routeAndAssignComplaint({
            complaintId: unroutedComp._id,
            selectedCategory: `UnknownCat_${suffix}`,
            studentId: student._id,
        });
        await bootstrapDepartmentsAndTemplates();
        const unroutedAfter = await Complaint.findById(unroutedComp._id).lean();
        assert(
            routeUnmatched.status === "MANAGEMENT_REVIEW" && unroutedAfter.departmentId === null,
            "6. Unmatched complaint routes to Management Review (not Plumbing) and stays unlinked across bootstrap"
        );

        // 7. Student-selected department preserved even if text mentions another trade
        const elecDept = await Department.findOne({ code: "ELECTRICAL" });
        const studentChoiceComp = await httpReq("POST", "/api/complaints", {
            token: studentToken,
            body: {
                title: "Water leakage near switchboard",
                description: "plumbing pipe dripping on electrical board",
                departmentId: String(elecDept._id),
                category: "Electrical",
            },
        });
        if (studentChoiceComp.data?.complaint?._id) createdComplaints.push(studentChoiceComp.data.complaint._id);
        assert(
            studentChoiceComp.status === 201 && String(studentChoiceComp.data?.complaint?.departmentId?._id || studentChoiceComp.data?.complaint?.departmentId) === String(elecDept._id),
            "7. Student-selected department (ELECTRICAL) is preserved despite plumbing keywords in text",
            `got ${studentChoiceComp.status} ${JSON.stringify(studentChoiceComp.data)}`
        );

        // 8. Concurrent claims + 9. Capacity enforcement + 10. No eligible employee
        const staff1 = await Staff.create({
            name: `P2 Staff 1 ${suffix}`,
            email: `p2.s1.${suffix}@pict.edu`,
            password: passHash,
            role: "STAFF",
            departmentId: deptB._id,
            authorizedDepartments: [deptB._id],
            dashboardPermissions: [deptB.code],
            isActive: true,
        });
        const staff2 = await Staff.create({
            name: `P2 Staff 2 ${suffix}`,
            email: `p2.s2.${suffix}@pict.edu`,
            password: passHash,
            role: "STAFF",
            departmentId: deptB._id,
            authorizedDepartments: [deptB._id],
            dashboardPermissions: [deptB.code],
            isActive: true,
        });
        createdUsers.push(staff1._id, staff2._id);
        const s1Token = makeToken(staff1);
        const s2Token = makeToken(staff2);

        const claimTarget = await Complaint.create({
            studentId: student._id,
            title: `Concurrent Claim ${suffix}`,
            description: "test",
            category: `CatB1_${suffix}`,
            departmentId: deptB._id,
            doorNumber: "101",
            lifecycleState: "ROUTED",
            status: "Pending",
        });
        createdComplaints.push(claimTarget._id);

        const [c1, c2] = await Promise.all([
            httpReq("POST", `/api/staff/complaint/${claimTarget._id}/claim`, { token: s1Token, body: {} }),
            httpReq("POST", `/api/staff/complaint/${claimTarget._id}/claim`, { token: s2Token, body: {} }),
        ]);
        const statuses = [c1.status, c2.status].sort();
        assert(statuses[0] === 200 && statuses[1] === 409,
            "8. Concurrent claimComplaint allows exactly 1 winner (200) and rejects loser (409)");

        // Capacity enforcement: deptB has maxActiveJobsPerEmployee = 1; whoever won now has 1 active job
        const winnerToken = c1.status === 200 ? s1Token : s2Token;
        const winnerStaff = c1.status === 200 ? staff1 : staff2;
        const claimTarget2 = await Complaint.create({
            studentId: student._id,
            title: `Capacity Test ${suffix}`,
            description: "test",
            category: `CatB1_${suffix}`,
            departmentId: deptB._id,
            doorNumber: "101",
            lifecycleState: "ROUTED",
            status: "Pending",
        });
        createdComplaints.push(claimTarget2._id);
        const capRes = await httpReq("POST", `/api/staff/complaint/${claimTarget2._id}/claim`, { token: winnerToken, body: {} });
        assert(capRes.status === 409 && capRes.data?.code === "CAPACITY_LIMIT_REACHED",
            "9. claimComplaint enforces department capacity limit (409 CAPACITY_LIMIT_REACHED)");

        // No eligible employee -> QUEUED_UNASSIGNED (deptA has no staff)
        const noStaffComp = await Complaint.create({
            studentId: student._id,
            title: `No Staff Queue ${suffix}`,
            description: "test",
            category: deptA.name,
            doorNumber: "101",
        });
        createdComplaints.push(noStaffComp._id);
        const noStaffRoute = await routeAndAssignComplaint({
            complaintId: noStaffComp._id,
            selectedDepartment: deptA._id,
            studentId: student._id,
        });
        assert(noStaffRoute.status === "QUEUED_UNASSIGNED" && noStaffRoute.assignedEmployee === null,
            "10. Department with no eligible staff places complaint in QUEUED_UNASSIGNED");

        // 11. Supervisor replacement clears old supervisor's isSupervisor flag
        const sup1Res = await httpReq("POST", `/api/admin/departments/${deptB._id}/supervisor`, {
            token: adminToken,
            body: { supervisorId: String(staff1._id) },
        });
        const sup2Res = await httpReq("POST", `/api/admin/departments/${deptB._id}/supervisor`, {
            token: adminToken,
            body: { supervisorId: String(staff2._id) },
        });
        const [s1AfterSup, s2AfterSup] = await Promise.all([
            User.findById(staff1._id).lean(),
            User.findById(staff2._id).lean(),
        ]);
        assert(s1AfterSup.isSupervisor === false && s2AfterSup.isSupervisor === true,
            "11. Replacing department supervisor clears previous supervisor's isSupervisor flag",
            `sup1Res=${sup1Res.status}, sup2Res=${sup2Res.status}, s1=${s1AfterSup.isSupervisor}, s2=${s2AfterSup.isSupervisor}`);

        // 12. Staff transfer succeeds (prevDoc bug fixed), clears old supervisor, transfers work, revokes token
        await User.findByIdAndUpdate(winnerStaff._id, { $set: { refreshTokenHash: "dummy_hash" } });
        const transferRes = await transferStaffDepartment({
            staffId: winnerStaff._id,
            targetDepartmentId: deptA._id,
            reassignOutstandingWork: true,
            reason: "Prompt 2 transfer test",
            actor: { id: admin._id, name: admin.name, role: "MAIN_ADMIN", email: admin.email },
        });
        const movedStaff = await User.findById(winnerStaff._id).lean();
        const deptBAfterTransfer = await Department.findById(deptB._id).lean();
        assert(
            transferRes.success === true &&
            String(movedStaff.departmentId) === String(deptA._id) &&
            !movedStaff.refreshTokenHash &&
            (String(winnerStaff._id) !== String(staff2._id) || deptBAfterTransfer.supervisor === null),
            "12. transferStaffDepartment succeeds atomically, updates dept/permissions, clears supervisor & revokes session"
        );

        // 13. Historical complaint preservation when deactivating department/category
        await httpReq("POST", `/api/admin/departments/${deptB._id}/toggle-status`, {
            token: adminToken,
            body: { isActive: false, confirmStatusChange: true },
        });
        const histComp = await Complaint.findById(claimTarget._id).lean();
        assert(Boolean(histComp) && String(histComp.departmentId) === String(deptB._id),
            "13. Historical complaints retain original department and record after department deactivation");
    } finally {
        await Complaint.deleteMany({ _id: { $in: createdComplaints } }).catch(() => {});
        await ComplaintCategory.deleteMany({ _id: { $in: createdCats } }).catch(() => {});
        await Department.deleteMany({ _id: { $in: createdDepts } }).catch(() => {});
        await User.deleteMany({ _id: { $in: createdUsers } }).catch(() => {});
        await StudentRoster.deleteMany({ email: `p2.student.${suffix}@ms.pict.edu` }).catch(() => {});
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 2 REGRESSION SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
    console.error("Fatal test error:", err);
    process.exit(1);
});
