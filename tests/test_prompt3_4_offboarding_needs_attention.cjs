const path = require("path");
require(path.join(__dirname, "../backend/node_modules/dotenv")).config({ path: path.join(__dirname, "../backend/.env") });
const mongoose = require(path.join(__dirname, "../backend/node_modules/mongoose"));
const bcrypt = require(path.join(__dirname, "../backend/node_modules/bcryptjs"));
const jwt = require(path.join(__dirname, "../backend/node_modules/jsonwebtoken"));
const { io } = require(path.join(__dirname, "../frontend-react/node_modules/socket.io-client"));

const { User, MainAdmin, Staff, Student } = require("../backend/models/User");
const Department = require("../backend/models/Department");
const ComplaintCategory = require("../backend/models/ComplaintCategory");
const Complaint = require("../backend/models/Complaint");
const ActingDelegation = require("../backend/models/ActingDelegation");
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

    const cleanup = { users: [], depts: [], cats: [], complaints: [], delegations: [] };

    try {
        const pwHash = await bcrypt.hash("TestPass@123", 6);
        const admin = await MainAdmin.create({
            name: `P34 Admin ${suffix}`,
            email: `p34_adm_${suffix}@pict.edu`,
            password: pwHash,
            role: "MAIN_ADMIN",
            isActive: true,
        });
        const dept = await Department.create({
            name: `P34 Dept ${suffix}`,
            code: `P34_${suffix}`,
            isActive: true,
            workloadPolicy: { autoAssign: true, assignmentStrategy: "LEAST_LOADED", maxActiveJobsPerEmployee: 5 },
        });
        const inactiveDept = await Department.create({
            name: `P34 InactiveDept ${suffix}`,
            code: `P34I_${suffix}`,
            isActive: false,
        });
        const badCat = await ComplaintCategory.create({
            name: `P34 BadCat ${suffix}`,
            code: `P34BC_${suffix}`,
            departmentId: inactiveDept._id,
            isActive: true,
        });
        const supStaff = await Staff.create({
            name: `P34 Sup ${suffix}`,
            email: `p34_sup_${suffix}@pict.edu`,
            password: pwHash,
            role: "STAFF",
            departmentId: dept._id,
            isSupervisor: true,
            isActive: true,
            isAvailable: true,
            availabilityStatus: "AVAILABLE",
            refreshTokenHash: "dummy_hash",
        });
        const peerStaff = await Staff.create({
            name: `P34 Peer ${suffix}`,
            email: `p34_peer_${suffix}@pict.edu`,
            password: pwHash,
            role: "STAFF",
            departmentId: dept._id,
            isActive: true,
            isAvailable: true,
            availabilityStatus: "AVAILABLE",
        });
        const unavailStaff = await Staff.create({
            name: `P34 Unavail ${suffix}`,
            email: `p34_unavail_${suffix}@pict.edu`,
            password: pwHash,
            role: "STAFF",
            departmentId: dept._id,
            isActive: true,
            isAvailable: false,
            availabilityStatus: "ON_LEAVE",
            grantedPermissions: ["ROLES:MANAGE"],
        });
        const stud = await Student.create({
            name: `P34 Stud ${suffix}`,
            email: `p34_stud_${suffix}@ms.pict.edu`,
            prn: `F24P34_${suffix}`,
            role: "STUDENT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            doorNumber: "305",
            isActive: true,
        });
        dept.supervisor = supStaff._id;
        dept.notificationRecipients = [supStaff._id];
        await dept.save();

        cleanup.users.push(admin._id, supStaff._id, peerStaff._id, unavailStaff._id, stud._id);
        cleanup.depts.push(dept._id, inactiveDept._id);
        cleanup.cats.push(badCat._id);

        const adminToken = jwt.sign({ id: admin._id, role: "MAIN_ADMIN" }, JWT_SECRET, { expiresIn: "15m" });
        const supToken = jwt.sign({ id: supStaff._id, role: "STAFF" }, JWT_SECRET, { expiresIn: "15m" });

        const c1 = await Complaint.create({
            studentId: stud._id,
            doorNumber: "305",
            category: "Plumbing",
            departmentId: dept._id,
            assignedTo: supStaff._id,
            title: `P34 Open1 ${suffix}`,
            description: "Leak",
            status: "Pending",
            lifecycleState: "ASSIGNED",
        });
        const c2 = await Complaint.create({
            studentId: stud._id,
            doorNumber: "305",
            category: "Plumbing",
            departmentId: dept._id,
            assignedTo: supStaff._id,
            title: `P34 Open2 ${suffix}`,
            description: "Leak 2",
            status: "In Progress",
            lifecycleState: "IN_PROGRESS",
            acceptedAt: new Date(),
        });
        const cUnavail = await Complaint.create({
            studentId: stud._id,
            doorNumber: "305",
            category: "Plumbing",
            departmentId: dept._id,
            assignedTo: unavailStaff._id,
            title: `P34 UnavailOpen ${suffix}`,
            description: "Leak 3 (repeat room+cat)",
            status: "Pending",
            lifecycleState: "ASSIGNED",
        });
        cleanup.complaints.push(c1._id, c2._id, cUnavail._id);

        const expDel = await ActingDelegation.create({
            grantedBy: admin._id,
            delegatee: peerStaff._id,
            responsibility: "OPERATIONAL_COVERAGE",
            startsAt: new Date(Date.now() - 60000),
            endsAt: new Date(Date.now() + 2 * 3600 * 1000),
            reason: "Short coverage",
            status: "ACTIVE",
        });
        cleanup.delegations.push(expDel._id);

        // 1. Staff dependencies preview
        const prevRes = await httpReq("GET", `/api/admin/staff/${supStaff._id}/dependencies`, { token: adminToken });
        assert(
            "1. Staff dependencies preview returns open complaints (2), awaitingAck (1), supervisedDepts (1), and eligible replacements",
            prevRes.status === 200 && prevRes.json?.openComplaintsCount === 2 && prevRes.json?.awaitingAckCount === 1 && prevRes.json?.supervisedDepartments?.length === 1 && prevRes.json?.eligibleReplacements?.length >= 1,
            `status=${prevRes.status}, open=${prevRes.json?.openComplaintsCount}, ack=${prevRes.json?.awaitingAckCount}, sup=${prevRes.json?.supervisedDepartments?.length}`
        );

        // 2. Failed deactivation (missing reason or ineligible replacement) leaves staff active & complaints untouched
        const noReasonRes = await httpReq("POST", `/api/admin/staff/${supStaff._id}/deactivate`, {
            token: adminToken,
            body: { handoverMode: "REASSIGN", reassignToStaffId: peerStaff._id },
        });
        const badRepRes = await httpReq("POST", `/api/admin/staff/${supStaff._id}/deactivate`, {
            token: adminToken,
            body: { reason: "Resigned", handoverMode: "REASSIGN", reassignToStaffId: admin._id },
        });
        const supStillActive = await User.findById(supStaff._id).lean();
        const c1StillAssigned = await Complaint.findById(c1._id).lean();
        assert(
            "2. Failed deactivation (missing reason / ineligible replacement) returns 400 and leaves staff active & work untouched",
            noReasonRes.status === 400 && badRepRes.status === 400 && supStillActive.isActive === true && String(c1StillAssigned.assignedTo) === String(supStaff._id),
            `noReason=${noReasonRes.status}, badRep=${badRepRes.status}, active=${supStillActive.isActive}`
        );

        // 3. Safe deactivation with REASSIGN transfers complaints, clears supervisor & notification recipients, revokes REST & Socket.IO
        const deactRes = await httpReq("POST", `/api/admin/staff/${supStaff._id}/deactivate`, {
            token: adminToken,
            body: { reason: "Transferred out of hostel", handoverMode: "REASSIGN", reassignToStaffId: peerStaff._id },
        });
        const supAfter = await User.findById(supStaff._id).lean();
        const deptAfter = await Department.findById(dept._id).lean();
        const c1After = await Complaint.findById(c1._id).lean();
        const supRestAfter = await httpReq("GET", "/api/auth/me", { token: supToken });
        const supSocketRejected = await new Promise((resolve) => {
            const s = io(BASE_URL, { auth: { token: supToken }, transports: ["websocket"], reconnection: false });
            s.on("connect", () => { s.disconnect(); resolve(false); });
            s.on("connect_error", () => { s.disconnect(); resolve(true); });
            setTimeout(() => { s.disconnect(); resolve(false); }, 3000);
        });
        const deactAudit = await AuditLog.findOne({ action: "STAFF_DEACTIVATED", "target.id": supStaff._id }).lean();
        assert(
            "3. Deactivation with REASSIGN transfers work, clears supervisor & notification recipients, revokes REST/Socket sessions, and logs AuditLog",
            deactRes.status === 200 && deactRes.json?.reallocatedCount === 2 && supAfter.isActive === false && supAfter.isSupervisor === false && deptAfter.supervisor === null && (deptAfter.notificationRecipients || []).length === 0 && String(c1After.assignedTo) === String(peerStaff._id) && supRestAfter.status === 403 && supSocketRejected && Boolean(deactAudit),
            `deact=${deactRes.status}, realloc=${deactRes.json?.reallocatedCount}, sup=${deptAfter.supervisor}, rest=${supRestAfter.status}, sock=${supSocketRejected}`
        );

        // 4. Consolidated updateUserStatus deactivates STAFF safely via staffLifecycleService (QUEUE handover)
        const statusDeactRes = await httpReq("PATCH", `/api/admin/users/${unavailStaff._id}/status`, {
            token: adminToken,
            body: { isActive: false, reason: "Consolidated offboarding" },
        });
        const cUnavailAfter = await Complaint.findById(cUnavail._id).lean();
        assert(
            "4. Consolidated PATCH /api/admin/users/:id/status routes STAFF deactivation through staffLifecycleService and queues open work",
            statusDeactRes.status === 200 && cUnavailAfter.assignedTo === null && cUnavailAfter.status === "Pending",
            `status=${statusDeactRes.status}, assignedTo=${cUnavailAfter.assignedTo}, compStatus=${cUnavailAfter.status}`
        );

        // 5. Prompt 4 Needs Attention inbox detects DEPT_NO_SUPERVISOR, CATEGORY_INVALID_DEPARTMENT, ACTING_DELEGATION_EXPIRING_SOON, REPEAT_ROOM_COMPLAINT
        const exRes = await httpReq("GET", "/api/admin/exceptions", { token: adminToken });
        const exList = exRes.json?.exceptions || [];
        const hasDeptNoSup = exList.some(e => e.category === "DEPT_NO_SUPERVISOR" && e.id === `deptnosup_${dept._id}`);
        const hasCatInv = exList.some(e => e.category === "CATEGORY_INVALID_DEPARTMENT" && e.id === `catinv_${badCat._id}`);
        const hasDelExp = exList.some(e => e.category === "ACTING_DELEGATION_EXPIRING_SOON" && e.id === `delexp_${expDel._id}`);
        const hasRepeat = exList.some(e => e.category === "REPEAT_ROOM_COMPLAINT" && e.complaintRef === "RM-305");
        assert(
            "5. Needs Attention inbox detects DEPT_NO_SUPERVISOR, CATEGORY_INVALID_DEPARTMENT, ACTING_DELEGATION_EXPIRING_SOON, and REPEAT_ROOM_COMPLAINT",
            exRes.status === 200 && hasDeptNoSup && hasCatInv && hasDelExp && hasRepeat,
            `status=${exRes.status}, noSup=${hasDeptNoSup}, catInv=${hasCatInv}, delExp=${hasDelExp}, repeat=${hasRepeat}`
        );
    } finally {
        await ActingDelegation.deleteMany({ _id: { $in: cleanup.delegations } });
        await Complaint.deleteMany({ _id: { $in: cleanup.complaints } });
        await ComplaintCategory.deleteMany({ _id: { $in: cleanup.cats } });
        await Department.deleteMany({ _id: { $in: cleanup.depts } });
        await User.deleteMany({ _id: { $in: cleanup.users } });
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 3 & 4 REGRESSION SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
    console.error("Test runner error:", err);
    process.exit(1);
});
