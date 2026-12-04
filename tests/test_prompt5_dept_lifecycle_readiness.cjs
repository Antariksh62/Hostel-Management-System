const path = require("path");
require(path.join(__dirname, "../backend/node_modules/dotenv")).config({ path: path.join(__dirname, "../backend/.env") });
const mongoose = require(path.join(__dirname, "../backend/node_modules/mongoose"));
const bcrypt = require(path.join(__dirname, "../backend/node_modules/bcryptjs"));
const jwt = require(path.join(__dirname, "../backend/node_modules/jsonwebtoken"));

const { User, MainAdmin, Staff, Student } = require("../backend/models/User");
const Department = require("../backend/models/Department");
const ComplaintCategory = require("../backend/models/ComplaintCategory");
const Complaint = require("../backend/models/Complaint");
const { DashboardInstance } = require("../backend/models/DashboardInstance");
const AuditLog = require("../backend/models/AuditLog");
const { bootstrapDepartmentsAndTemplates } = require("../backend/services/bootstrapService");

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
            name: `P5D Admin ${suffix}`,
            email: `p5d_adm_${suffix}@pict.edu`,
            password: pwHash,
            role: "MAIN_ADMIN",
            isActive: true,
        });
        const destDept = await Department.create({
            name: `P5D Dest ${suffix}`,
            code: `P5DEST_${suffix}`,
            isActive: true,
            lifecycleStatus: "ACTIVE",
        });
        const stud = await Student.create({
            name: `P5D Stud ${suffix}`,
            email: `p5d_stud_${suffix}@ms.pict.edu`,
            prn: `F24P5D_${suffix}`,
            role: "STUDENT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            doorNumber: "101",
            isActive: true,
        });
        cleanup.users.push(admin._id, stud._id);
        cleanup.depts.push(destDept._id);

        const adminToken = jwt.sign({ id: admin._id, role: "MAIN_ADMIN" }, JWT_SECRET, { expiresIn: "15m" });

        // 1. Draft creation keeps department inactive and lifecycleStatus=DRAFT
        const draftRes = await httpReq("POST", "/api/admin/departments", {
            token: adminToken,
            body: {
                name: `P5D Draft ${suffix}`,
                code: `P5DRF_${suffix}`,
                complaintCategories: [`P5Cat_${suffix}`],
                isDraft: true,
            },
        });
        const draftId = draftRes.json?.department?._id;
        if (draftId) cleanup.depts.push(draftId);
        const draftCat = await ComplaintCategory.findOne({ departmentId: draftId }).lean();
        if (draftCat) cleanup.cats.push(draftCat._id);
        assert(
            "1. Draft creation sets lifecycleStatus=DRAFT, isActive=false, and keeps category inactive",
            draftRes.status === 201 && draftRes.json?.department?.lifecycleStatus === "DRAFT" && draftRes.json?.department?.isActive === false && draftCat?.isActive === false,
            `status=${draftRes.status}, lc=${draftRes.json?.department?.lifecycleStatus}, act=${draftRes.json?.department?.isActive}`
        );

        // 2. Activation blocked when incomplete (400 DEPARTMENT_NOT_READY with missingItems)
        const readyCheckBefore = await httpReq("GET", `/api/admin/departments/${draftId}/readiness`, { token: adminToken });
        const activateBlocked = await httpReq("POST", `/api/admin/departments/${draftId}/toggle-status`, {
            token: adminToken,
            body: { isActive: true, confirmStatusChange: true },
        });
        assert(
            "2. Incomplete Draft department fails readiness check and cannot be activated (400 DEPARTMENT_NOT_READY)",
            readyCheckBefore.status === 200 && readyCheckBefore.json?.ready === false && (readyCheckBefore.json?.missingItems || []).length >= 2 && activateBlocked.status === 400 && activateBlocked.json?.code === "DEPARTMENT_NOT_READY",
            `ready=${readyCheckBefore.json?.ready}, blocked=${activateBlocked.status}, code=${activateBlocked.json?.code}`
        );

        // 3. Assign active staff + supervisor -> readiness passes -> activation succeeds (200)
        const deptStaff = await Staff.create({
            name: `P5D Staff ${suffix}`,
            email: `p5d_staff_${suffix}@pict.edu`,
            password: pwHash,
            role: "STAFF",
            departmentId: draftId,
            isActive: true,
            isAvailable: true,
        });
        cleanup.users.push(deptStaff._id);
        await httpReq("POST", `/api/admin/departments/${draftId}/supervisor`, {
            token: adminToken,
            body: { supervisorId: deptStaff._id },
        });
        const activateOk = await httpReq("POST", `/api/admin/departments/${draftId}/toggle-status`, {
            token: adminToken,
            body: { isActive: true, confirmStatusChange: true },
        });
        assert(
            "3. Ready Draft department activates cleanly (200) and transitions to lifecycleStatus=ACTIVE",
            activateOk.status === 200 && activateOk.json?.department?.lifecycleStatus === "ACTIVE" && activateOk.json?.department?.isActive === true,
            `status=${activateOk.status}, lc=${activateOk.json?.department?.lifecycleStatus}`
        );

        // 4. Safe retirement requires reason & resolution plans, transfers open work & categories, preserves historical resolved complaints
        const openComp = await Complaint.create({
            studentId: stud._id,
            doorNumber: "101",
            category: `P5Cat_${suffix}`,
            departmentId: draftId,
            title: `P5D Open ${suffix}`,
            description: "Open ticket",
            status: "Pending",
            lifecycleState: "ROUTED",
        });
        const histComp = await Complaint.create({
            studentId: stud._id,
            doorNumber: "101",
            category: `P5Cat_${suffix}`,
            departmentId: draftId,
            title: `P5D Hist ${suffix}`,
            description: "Resolved ticket",
            status: "Resolved",
            lifecycleState: "CONFIRMED",
        });
        cleanup.complaints.push(openComp._id, histComp._id);

        const retireNoPlan = await httpReq("POST", `/api/admin/departments/${draftId}/retire`, {
            token: adminToken,
            body: { reason: "Merging operations" },
        });
        const retireOk = await httpReq("POST", `/api/admin/departments/${draftId}/retire`, {
            token: adminToken,
            body: {
                reason: "End-of-term consolidation",
                openWorkPlan: "TRANSFER_TO_DEPARTMENT",
                categoryPlan: "REASSIGN_TO_DEPARTMENT",
                targetDepartmentId: destDept._id,
            },
        });
        const openAfter = await Complaint.findById(openComp._id).lean();
        const histAfter = await Complaint.findById(histComp._id).lean();
        const catAfter = await ComplaintCategory.findById(draftCat._id).lean();
        const supAfter = await User.findById(deptStaff._id).lean();
        const retireAudit = await AuditLog.findOne({ action: "DEPARTMENT_RETIRED", "target.id": draftId }).lean();

        assert(
            "4. Retirement requires plan (400), transfers open work & categories, preserves historical complaint departmentId, clears supervisor, and logs AuditLog",
            retireNoPlan.status === 400 && retireOk.status === 200 && retireOk.json?.department?.lifecycleStatus === "RETIRED" && String(openAfter.departmentId) === String(destDept._id) && String(histAfter.departmentId) === String(draftId) && String(catAfter.departmentId) === String(destDept._id) && supAfter.isSupervisor === false && Boolean(retireAudit),
            `noPlan=${retireNoPlan.status}, ok=${retireOk.status}, openDept=${openAfter.departmentId}, histDept=${histAfter.departmentId}, sup=${supAfter.isSupervisor}`
        );

        // 5. Bootstrap restart preserves RETIRED status
        await bootstrapDepartmentsAndTemplates();
        const deptAfterBootstrap = await Department.findById(draftId).lean();
        assert(
            "5. Bootstrap restart preserves RETIRED lifecycleStatus and isActive=false",
            deptAfterBootstrap?.lifecycleStatus === "RETIRED" && deptAfterBootstrap?.isActive === false,
            `lc=${deptAfterBootstrap?.lifecycleStatus}, act=${deptAfterBootstrap?.isActive}`
        );
    } finally {
        await Complaint.deleteMany({ _id: { $in: cleanup.complaints } });
        await ComplaintCategory.deleteMany({ _id: { $in: cleanup.cats } });
        await DashboardInstance.deleteMany({ departmentId: { $in: cleanup.depts } });
        await Department.deleteMany({ _id: { $in: cleanup.depts } });
        await User.deleteMany({ _id: { $in: cleanup.users } });
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 5 DEPT LIFECYCLE SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
    console.error("Test runner error:", err);
    process.exit(1);
});
