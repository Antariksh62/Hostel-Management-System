const path = require("path");
require(path.join(__dirname, "../backend/node_modules/dotenv")).config({ path: path.join(__dirname, "../backend/.env") });
const mongoose = require(path.join(__dirname, "../backend/node_modules/mongoose"));
const bcrypt = require(path.join(__dirname, "../backend/node_modules/bcryptjs"));
const jwt = require(path.join(__dirname, "../backend/node_modules/jsonwebtoken"));

const { User, Staff, Student } = require("../backend/models/User");
const Department = require("../backend/models/Department");
const Complaint = require("../backend/models/Complaint");
const AntiRaggingCase = require("../backend/models/AntiRaggingCase");
const ExceptionState = require("../backend/models/ExceptionState");
const ApprovalRequest = require("../backend/models/ApprovalRequest");
const Announcement = require("../backend/models/Announcement");
const StudentRoster = require("../backend/models/StudentRoster");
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

    const createdIds = { users: [], complaints: [], cases: [], approvals: [], announcements: [], exceptionKeys: [] };

    try {
        const pwHash = await bcrypt.hash("TestPass@123", 6);
        const plumbingDept = await Department.findOne({ code: "PLUMBING" });

        // Main Admins have automatic Anti-Ragging access unless ANTIRAGGING:VIEW is explicitly revoked
        const admin1 = await User.create({
            name: `P7C Admin1 ${suffix}`,
            email: `p7c_admin1_${suffix}@pict.edu`,
            password: pwHash,
            role: "MAIN_ADMIN",
            revokedPermissions: ["ANTIRAGGING:VIEW"],
            isActive: true,
        });
        const admin2 = await User.create({
            name: `P7C Admin2 ${suffix}`,
            email: `p7c_admin2_${suffix}@pict.edu`,
            password: pwHash,
            role: "MAIN_ADMIN",
            isActive: true,
        });
        const arOfficer = await Staff.create({
            name: `P7C AR Officer ${suffix}`,
            email: `p7c_ar_${suffix}@pict.edu`,
            password: pwHash,
            role: "STAFF",
            dashboardPermissions: ["ANTI_RAGGING"],
            isActive: true,
        });
        const inactiveStaff = await Staff.create({
            name: `P7C Inactive ${suffix}`,
            email: `p7c_inact_${suffix}@pict.edu`,
            password: pwHash,
            role: "STAFF",
            departmentId: plumbingDept._id,
            isActive: false,
        });
        const studFloor2 = await Student.create({
            name: `P7C Stud2 ${suffix}`,
            email: `p7c_stud2_${suffix}@ms.pict.edu`,
            prn: `F24P7C2_${suffix}`,
            role: "STUDENT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            doorNumber: "202",
            isActive: true,
        });
        const studFloor1 = await Student.create({
            name: `P7C Stud1 ${suffix}`,
            email: `p7c_stud1_${suffix}@ms.pict.edu`,
            prn: `F24P7C1_${suffix}`,
            role: "STUDENT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            doorNumber: "102",
            isActive: true,
        });
        createdIds.users.push(admin1._id, admin2._id, arOfficer._id, inactiveStaff._id, studFloor2._id, studFloor1._id);
        await StudentRoster.create([
            { email: studFloor2.email, prn: studFloor2.prn, name: studFloor2.name, rollNumber: "20201", branch: "CE", studentMobile: "9876543210", parentMobile: "9876543211", doorNumber: "202", admissionStatus: "APPROVED", registrationStatus: "REGISTERED", institution: "PICT" },
            { email: studFloor1.email, prn: studFloor1.prn, name: studFloor1.name, rollNumber: "10201", branch: "CE", studentMobile: "9876543212", parentMobile: "9876543213", doorNumber: "102", admissionStatus: "APPROVED", registrationStatus: "REGISTERED", institution: "PICT" }
        ]);

        const admin1Token = jwt.sign({ id: admin1._id, role: "MAIN_ADMIN" }, JWT_SECRET, { expiresIn: "15m" });
        const admin2Token = jwt.sign({ id: admin2._id, role: "MAIN_ADMIN" }, JWT_SECRET, { expiresIn: "15m" });
        const arToken = jwt.sign({ id: arOfficer._id, role: "STAFF" }, JWT_SECRET, { expiresIn: "15m" });
        const stud2Token = jwt.sign({ id: studFloor2._id, role: "STUDENT" }, JWT_SECRET, { expiresIn: "15m" });
        const stud1Token = jwt.sign({ id: studFloor1._id, role: "STUDENT" }, JWT_SECRET, { expiresIn: "15m" });

        // Seed complaints for exception inbox & AR linking
        const noDeptComp = await Complaint.create({
            studentId: studFloor2._id,
            doorNumber: "202",
            category: "General",
            departmentId: null,
            title: `P7C NoDept ${suffix}`,
            description: "No department",
            status: "Pending",
            lifecycleState: "SUBMITTED",
        });
        const inactiveAssigneeComp = await Complaint.create({
            studentId: studFloor2._id,
            doorNumber: "202",
            category: "Plumbing",
            departmentId: plumbingDept._id,
            assignedTo: inactiveStaff._id,
            title: `P7C InactiveEmp ${suffix}`,
            description: "Inactive assignee",
            status: "Pending",
            lifecycleState: "ASSIGNED",
        });
        const awaitingConfirmComp = await Complaint.create({
            studentId: studFloor2._id,
            doorNumber: "202",
            category: "Plumbing",
            departmentId: plumbingDept._id,
            title: `P7C AwaitConfirm ${suffix}`,
            description: "Old resolved",
            status: "Resolved",
            lifecycleState: "AWAITING_STUDENT_CONFIRMATION",
        });
        await Complaint.collection.updateOne(
            { _id: awaitingConfirmComp._id },
            { $set: { updatedAt: new Date(Date.now() - 72 * 60 * 60 * 1000) } }
        );
        const arSecretComp = await Complaint.create({
            studentId: studFloor1._id,
            doorNumber: "102",
            category: "Anti-Ragging",
            isAntiRagging: true,
            isConfidential: true,
            title: `SECRET_AR_TITLE_${suffix}`,
            description: "Confidential ragging report",
            status: "Pending",
            lifecycleState: "SUBMITTED",
            slaDueAt: new Date(Date.now() - 60000),
        });
        createdIds.complaints.push(noDeptComp._id, inactiveAssigneeComp._id, awaitingConfirmComp._id, arSecretComp._id);

        // 1. Unified exception inbox + confidential AR isolation
        const exRes = await httpReq("GET", "/api/admin/exceptions", { token: admin1Token });
        const exList = exRes.json?.exceptions || [];
        const hasNoDept = exList.some(e => e.id === `nodept_${noDeptComp._id}`);
        const hasInactive = exList.some(e => e.id === `inactive_${inactiveAssigneeComp._id}`);
        const hasAwait = exList.some(e => e.id === `confirm_${awaitingConfirmComp._id}`);
        const hasGenericAR = exList.some(e => e.category === "CONFIDENTIAL_AR_EXCEPTION");
        const leakedSecret = JSON.stringify(exRes.json || {}).includes(`SECRET_AR_TITLE_${suffix}`);
        assert(
            "1. Unified exception inbox detects NO_VALID_DEPARTMENT, ASSIGNED_INACTIVE_EMPLOYEE, AWAITING_STUDENT_CONFIRMATION_OVERDUE, and generic AR indicator without leaking secrets",
            exRes.status === 200 && hasNoDept && hasInactive && hasAwait && hasGenericAR && !leakedSecret,
            `status=${exRes.status}, noDept=${hasNoDept}, inact=${hasInactive}, await=${hasAwait}, ar=${hasGenericAR}, leaked=${leakedSecret}`
        );

        // 2. Exception acknowledgement & snoozing (mandatory reason + hides when snoozed)
        const exKey = `nodept_${noDeptComp._id}`;
        createdIds.exceptionKeys.push(exKey);
        const ackRes = await httpReq("POST", `/api/admin/exceptions/${exKey}/acknowledge`, {
            token: admin1Token,
            body: { category: "NO_VALID_DEPARTMENT", note: "Reviewing dept mapping" },
        });
        const snoozeNoReason = await httpReq("POST", `/api/admin/exceptions/${exKey}/snooze`, {
            token: admin1Token,
            body: { category: "NO_VALID_DEPARTMENT", snoozeHours: 2 },
        });
        const snoozeOk = await httpReq("POST", `/api/admin/exceptions/${exKey}/snooze`, {
            token: admin1Token,
            body: { category: "NO_VALID_DEPARTMENT", reason: "Waiting for student room confirmation", snoozeHours: 2 },
        });
        const exAfterSnooze = await httpReq("GET", "/api/admin/exceptions", { token: admin1Token });
        const hiddenAfterSnooze = !(exAfterSnooze.json?.exceptions || []).some(e => e.id === exKey);
        assert(
            "2. Exception acknowledge & snooze require reason (400 without, 200 with) and hide snoozed item from active inbox",
            ackRes.status === 200 && snoozeNoReason.status === 400 && snoozeOk.status === 200 && hiddenAfterSnooze,
            `ack=${ackRes.status}, noReason=${snoozeNoReason.status}, ok=${snoozeOk.status}, hidden=${hiddenAfterSnooze}`
        );

        // 3. Anti-Ragging report-to-case linking, duplicate prevention, and committee authorization
        const arConvertDenied = await httpReq("POST", `/api/anti-ragging/cases/from-complaint/${arSecretComp._id}`, {
            token: admin1Token,
            body: {},
        });
        const arConvertOk = await httpReq("POST", `/api/anti-ragging/cases/from-complaint/${arSecretComp._id}`, {
            token: arToken,
            body: {},
        });
        if (arConvertOk.json?.case?._id) createdIds.cases.push(arConvertOk.json.case._id);
        const arConvertDup = await httpReq("POST", `/api/anti-ragging/cases/from-complaint/${arSecretComp._id}`, {
            token: arToken,
            body: {},
        });
        const origStillExists = await Complaint.findById(arSecretComp._id).lean();
        assert(
            "3. Anti-Ragging report-to-case restricts access (403 for un-cleared Admin), creates linked AR case (201), prevents duplicates (409), and preserves original report",
            arConvertDenied.status === 403 && arConvertOk.status === 201 && /^AR-\d{4}-\d+/.test(arConvertOk.json?.case?.referenceId || "") && arConvertDup.status === 409 && Boolean(origStillExists),
            `denied=${arConvertDenied.status}, ok=${arConvertOk.status}, ref=${arConvertOk.json?.case?.referenceId}, dup=${arConvertDup.status}`
        );

        // 4. Department performance scorecards (real records, excludes AR, transparent definitions)
        const scRes = await httpReq("GET", "/api/admin/scorecards", { token: admin1Token });
        const scList = scRes.json?.scorecards || [];
        const hasARDept = scList.some(s => s.departmentCode === "ANTI_RAGGING");
        assert(
            "4. Department scorecards return real SLA/median/capacity metrics, exclude Anti-Ragging, and include calculationDefinitions",
            scRes.status === 200 && scList.length > 0 && !hasARDept && Boolean(scRes.json?.calculationDefinitions?.slaCompliancePct),
            `status=${scRes.status}, count=${scList.length}, hasAR=${hasARDept}`
        );

        // 5. Background-job health & safe outbox retry
        const healthJobsRes = await httpReq("GET", "/api/admin/system/health-jobs", { token: admin1Token });
        const slaJob = (healthJobsRes.json?.jobs || []).find(j => j.jobName === "SLA_ESCALATION_SCAN");
        const drainRes = await httpReq("POST", "/api/admin/system/drain-outbox", { token: admin1Token });
        assert(
            "5. Background job health tracks real SLA_ESCALATION_SCAN execution and safe outbox retry succeeds (200)",
            healthJobsRes.status === 200 && slaJob && ["SUCCESS", "FAILED"].includes(slaJob.lastStatus) && drainRes.status === 200,
            `health=${healthJobsRes.status}, sla=${slaJob?.lastStatus}, drain=${drainRes.status}`
        );

        // 6. Selective high-impact approvals & separation of duties
        const appCreateRes = await httpReq("POST", "/api/admin/approvals", {
            token: admin1Token,
            body: {
                actionType: "CREATE_MAIN_ADMIN",
                targetModel: "User",
                targetIdentifier: `new_admin_${suffix}@pict.edu`,
                reason: "Backup Main Admin for pilot coverage",
                beforeState: { role: "STAFF" },
            },
        });
        const appId = appCreateRes.json?.approval?._id;
        if (appId) createdIds.approvals.push(appId);
        const selfApproveRes = await httpReq("POST", `/api/admin/approvals/${appId}/decide`, {
            token: admin1Token,
            body: { decision: "APPROVED", reason: "Self approve attempt" },
        });
        const peerApproveRes = await httpReq("POST", `/api/admin/approvals/${appId}/decide`, {
            token: admin2Token,
            body: { decision: "APPROVED", reason: "Verified independent second approval", afterState: { role: "MAIN_ADMIN" } },
        });
        assert(
            "6. High-impact approval blocks self-approval (403 SELF_APPROVAL_FORBIDDEN) and allows independent admin approval (200)",
            appCreateRes.status === 201 && selfApproveRes.status === 403 && peerApproveRes.status === 200 && peerApproveRes.json?.approval?.status === "APPROVED",
            `create=${appCreateRes.status}, self=${selfApproveRes.status}, peer=${peerApproveRes.status}`
        );

        // 7. Targeted announcements (floor targeting + acknowledgement tracking)
        const annRes = await httpReq("POST", "/api/admin/announcements", {
            token: admin1Token,
            body: {
                title: `P7C Floor 2 Water Shutdown ${suffix}`,
                body: "Maintenance on Floor 2",
                targetRole: "STUDENT",
                targetFloors: ["2"],
                isEmergency: true,
            },
        });
        const annId = annRes.json?.announcement?._id;
        if (annId) createdIds.announcements.push(annId);
        const s2List = await httpReq("GET", "/api/notifications/announcements", { token: stud2Token });
        const s1List = await httpReq("GET", "/api/notifications/announcements", { token: stud1Token });
        const s2Sees = (s2List.json?.announcements || []).some(a => String(a._id) === String(annId));
        const s1Sees = (s1List.json?.announcements || []).some(a => String(a._id) === String(annId));
        await httpReq("POST", `/api/notifications/announcements/${annId}/acknowledge`, { token: stud2Token });
        const ackTrackRes = await httpReq("GET", `/api/admin/announcements/${annId}/acknowledgements`, { token: admin1Token });
        assert(
            "7. Targeted floor announcement reaches Floor 2 student, hides from Floor 1 student, and tracks acknowledgements",
            annRes.status === 201 && s2Sees && !s1Sees && ackTrackRes.status === 200 && ackTrackRes.json?.acknowledgedCount >= 1,
            `ann=${annRes.status}, s2Status=${s2List.status}, s2=${s2Sees}, s1=${s1Sees}, ackStatus=${ackTrackRes.status}, ackCount=${ackTrackRes.json?.acknowledgedCount}`
        );

        // 8. Occupancy migration preview & rollback verification
        const migPreviewRes = await httpReq("GET", "/api/admin/migrations/occupancy-preview", { token: admin1Token });
        const migRollbackRes = await httpReq("POST", "/api/admin/migrations/occupancy-preview/rollback", {
            token: admin1Token,
            body: { reason: "Dry-run rollback verification" },
        });
        assert(
            "8. Occupancy migration preview runs dry-run without mutating ledgers and rollback verification preserves historical records",
            migPreviewRes.status === 200 && migPreviewRes.json?.dryRun === true && migRollbackRes.status === 200 && migRollbackRes.json?.preservedHistoricalRecords === true,
            `preview=${migPreviewRes.status}, rollback=${migRollbackRes.status}`
        );
    } finally {
        await ExceptionState.deleteMany({ exceptionKey: { $in: createdIds.exceptionKeys } });
        await AntiRaggingCase.deleteMany({ _id: { $in: createdIds.cases } });
        await ApprovalRequest.deleteMany({ _id: { $in: createdIds.approvals } });
        await Announcement.deleteMany({ _id: { $in: createdIds.announcements } });
        await Complaint.deleteMany({ _id: { $in: createdIds.complaints } });
        await StudentRoster.deleteMany({ email: { $in: [`p7c_stud2_${suffix}@ms.pict.edu`, `p7c_stud1_${suffix}@ms.pict.edu`] } });
        await User.deleteMany({ _id: { $in: createdIds.users } });
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 7C REGRESSION SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
    console.error("Test runner error:", err);
    process.exit(1);
});
