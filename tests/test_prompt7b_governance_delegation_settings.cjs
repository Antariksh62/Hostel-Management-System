const path = require("path");
require(path.join(__dirname, "../backend/node_modules/dotenv")).config({ path: path.join(__dirname, "../backend/.env") });
const mongoose = require(path.join(__dirname, "../backend/node_modules/mongoose"));
const bcrypt = require(path.join(__dirname, "../backend/node_modules/bcryptjs"));
const jwt = require(path.join(__dirname, "../backend/node_modules/jsonwebtoken"));

const { User, Staff, Student } = require("../backend/models/User");
const Department = require("../backend/models/Department");
const Complaint = require("../backend/models/Complaint");
const Notification = require("../backend/models/Notification");
const ActingDelegation = require("../backend/models/ActingDelegation");
const InstitutionalSettings = require("../backend/models/InstitutionalSettings");
const AuditLog = require("../backend/models/AuditLog");

const BASE_URL = "http://localhost:5000";
const JWT_SECRET = process.env.JWT_SECRET || "hostel_dev_secret_key_2026_pict";
const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB";

async function httpReq(method, path, { token, body } = {}) {
    const res = await fetch(`${BASE_URL}${path}`, {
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

    const createdIds = { users: [], complaints: [], notifications: [], delegations: [] };
    let originalSettings = null;

    try {
        originalSettings = await InstitutionalSettings.findOne({ key: "DEFAULT" }).lean();
        const pwHash = await bcrypt.hash("TestPass@123", 6);
        const plumbingDept = await Department.findOne({ code: "PLUMBING" });
        const electricalDept = await Department.findOne({ code: "ELECTRICAL" });

        const mainAdmin = await User.create({
            name: `P7B Admin ${suffix}`,
            email: `p7b_admin_${suffix}@pict.edu`,
            password: pwHash,
            role: "MAIN_ADMIN",
            isActive: true,
        });
        const plumbingSup = await Staff.create({
            name: `P7B Plumb Sup ${suffix}`,
            email: `p7b_plumb_sup_${suffix}@pict.edu`,
            password: pwHash,
            role: "STAFF",
            staffRole: "Plumber",
            departmentId: plumbingDept._id,
            isSupervisor: true,
            isActive: true,
        });
        const electricalStaff = await Staff.create({
            name: `P7B Elec Staff ${suffix}`,
            email: `p7b_elec_staff_${suffix}@pict.edu`,
            password: pwHash,
            role: "STAFF",
            staffRole: "Electrician",
            departmentId: electricalDept._id,
            isSupervisor: false,
            isActive: true,
        });
        const scopedWarden = await User.create({
            name: `P7B Warden ${suffix}`,
            email: `p7b_warden_${suffix}@pict.edu`,
            password: pwHash,
            role: "WARDEN",
            assignedFloors: ["2"],
            isActive: true,
        });
        const student201 = await Student.create({
            name: `P7B Student 201 ${suffix}`,
            email: `p7b_stud201_${suffix}@ms.pict.edu`,
            prn: `F24P7B201_${suffix}`,
            role: "STUDENT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            doorNumber: "201",
            isActive: true,
        });
        const student101 = await Student.create({
            name: `P7B Student 101 ${suffix}`,
            email: `p7b_stud101_${suffix}@ms.pict.edu`,
            prn: `F24P7B101_${suffix}`,
            role: "STUDENT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            doorNumber: "101",
            isActive: true,
        });
        createdIds.users.push(mainAdmin._id, plumbingSup._id, electricalStaff._id, scopedWarden._id, student201._id, student101._id);

        const adminToken = jwt.sign({ id: mainAdmin._id, role: "MAIN_ADMIN" }, JWT_SECRET, { expiresIn: "15m" });
        const plumbSupToken = jwt.sign({ id: plumbingSup._id, role: "STAFF" }, JWT_SECRET, { expiresIn: "15m" });
        const elecStaffToken = jwt.sign({ id: electricalStaff._id, role: "STAFF" }, JWT_SECRET, { expiresIn: "15m" });
        const wardenToken = jwt.sign({ id: scopedWarden._id, role: "WARDEN" }, JWT_SECRET, { expiresIn: "15m" });

        const elecComp = await Complaint.create({
            studentId: student201._id,
            doorNumber: "201",
            category: "Electrical",
            departmentId: electricalDept._id,
            title: `P7B Elec 201 ${suffix}`,
            description: "Socket issue",
            status: "Pending",
            lifecycleState: "ROUTED",
        });
        const floor1Comp = await Complaint.create({
            studentId: student101._id,
            doorNumber: "101",
            category: "Plumbing",
            departmentId: plumbingDept._id,
            title: `P7B Plumb 101 ${suffix}`,
            description: "Tap issue",
            status: "Pending",
            lifecycleState: "ROUTED",
        });
        createdIds.complaints.push(elecComp._id, floor1Comp._id);

        // 1. Department-scoped supervisor access & cross-department denial
        const crossDeptRes = await httpReq("GET", `/api/complaints/${elecComp._id}`, { token: plumbSupToken });
        assert("1. Department supervisor blocked (403) from cross-department complaint", crossDeptRes.status === 403, `status=${crossDeptRes.status}`);

        // 2. Warden floor scope enforcement
        const wardenFloor2Res = await httpReq("GET", `/api/complaints/${elecComp._id}`, { token: wardenToken });
        const wardenFloor1Res = await httpReq("GET", `/api/complaints/${floor1Comp._id}`, { token: wardenToken });
        assert(
            "2. Warden floor scope allows assigned floor 2 (200) and blocks unassigned floor 1 (403)",
            wardenFloor2Res.status === 200 && wardenFloor1Res.status === 403,
            `f2=${wardenFloor2Res.status}, f1=${wardenFloor1Res.status}`
        );

        // 3. Acting delegation creation, authority ceiling, overlap conflict, and expiry
        const now = Date.now();
        const exceedRes = await httpReq("POST", "/api/admin/delegations", {
            token: adminToken,
            body: {
                delegateeId: electricalStaff._id,
                responsibility: "ACTING_SUPERVISOR",
                departmentId: plumbingDept._id,
                delegatedPermissions: ["NON_EXISTENT_SUPER_PERM"],
                startsAt: new Date(now - 60000).toISOString(),
                endsAt: new Date(now + 3600000).toISOString(),
                reason: "Authority ceiling test",
            },
        });
        const delCreateRes = await httpReq("POST", "/api/admin/delegations", {
            token: adminToken,
            body: {
                delegateeId: electricalStaff._id,
                responsibility: "ACTING_SUPERVISOR",
                departmentId: plumbingDept._id,
                delegatedPermissions: ["DASHBOARD:STAFF"],
                startsAt: new Date(now - 60000).toISOString(),
                endsAt: new Date(now + 3600000).toISOString(),
                reason: "Covering Plumbing supervisor leave",
            },
        });
        const delId = delCreateRes.json?.delegation?._id;
        if (delId) createdIds.delegations.push(delId);

        const overlapRes = await httpReq("POST", "/api/admin/delegations", {
            token: adminToken,
            body: {
                delegateeId: plumbingSup._id,
                responsibility: "ACTING_SUPERVISOR",
                departmentId: plumbingDept._id,
                startsAt: new Date(now).toISOString(),
                endsAt: new Date(now + 1800000).toISOString(),
                reason: "Duplicate supervisor overlap",
            },
        });
        const activeAccessRes = await httpReq("GET", `/api/complaints/${floor1Comp._id}`, { token: elecStaffToken });

        // Force expiry on DB record and verify access immediately revoked + AuditLog written
        await ActingDelegation.findByIdAndUpdate(delId, { endsAt: new Date(Date.now() - 1000) });
        const expiredAccessRes = await httpReq("GET", `/api/complaints/${floor1Comp._id}`, { token: elecStaffToken });
        const expiredAudit = await AuditLog.findOne({ action: "ACTING_DELEGATION_EXPIRED", "target.id": delId }).lean();
        assert(
            "3. Acting delegation enforces authority ceiling (403), prevents overlap (409), grants scoped access while active (200), and revokes on expiry (403)",
            exceedRes.status === 403 && delCreateRes.status === 201 && overlapRes.status === 409 && activeAccessRes.status === 200 && expiredAccessRes.status === 403 && Boolean(expiredAudit),
            `exceed=${exceedRes.status}, create=${delCreateRes.status}, overlap=${overlapRes.status}, active=${activeAccessRes.status}, expired=${expiredAccessRes.status}, audit=${Boolean(expiredAudit)}`
        );

        // 4. Staff availability & assignment eligibility
        const availRes = await httpReq("PATCH", `/api/admin/staff/${electricalStaff._id}/availability`, {
            token: adminToken,
            body: { availabilityStatus: "ON_LEAVE", reason: "Medical leave" },
        });
        const { routeAndAssignComplaint } = require("../backend/services/workloadRoutingService");
        const unavailDept = await Department.create({
            name: `P7B Unavail Dept ${suffix}`,
            code: `P7BU_${suffix}`,
            isActive: true,
            workloadPolicy: { autoAssign: true, assignmentStrategy: "LEAST_LOADED", maxActiveJobsPerEmployee: 5 },
        });
        const unavailStaff = await Staff.create({
            name: `P7B Off Staff ${suffix}`,
            email: `p7b_off_${suffix}@pict.edu`,
            password: pwHash,
            role: "STAFF",
            departmentId: unavailDept._id,
            availabilityStatus: "OFF_DUTY",
            isAvailable: false,
            isActive: true,
        });
        createdIds.users.push(unavailStaff._id);
        const unavailComp = await Complaint.create({
            studentId: student201._id,
            doorNumber: "201",
            category: unavailDept.name,
            departmentId: unavailDept._id,
            title: `P7B Unavail Comp ${suffix}`,
            description: "Test unassigned",
            status: "Pending",
            lifecycleState: "SUBMITTED",
        });
        createdIds.complaints.push(unavailComp._id);
        const routeRes = await routeAndAssignComplaint({ complaintId: unavailComp._id, departmentId: unavailDept._id });
        await Department.deleteOne({ _id: unavailDept._id });
        assert(
            "4. Staff availability update succeeds (200) and unavailable staff causes QUEUED_UNASSIGNED with NO_AVAILABLE_STAFF",
            availRes.status === 200 && routeRes.status === "QUEUED_UNASSIGNED" && routeRes.unassignedReason === "NO_AVAILABLE_STAFF",
            `avail=${availRes.status}, route=${routeRes.status}, reason=${routeRes.unassignedReason}`
        );

        // 5. Institutional settings persistence, validation, secret guard, and OTP domain consumption
        const invalidSetRes = await httpReq("PATCH", "/api/admin/settings", {
            token: adminToken,
            body: { otpExpiryMinutes: -5, reason: "Invalid test" },
        });
        const secretSetRes = await httpReq("PATCH", "/api/admin/settings", {
            token: adminToken,
            body: { JWT_SECRET: "hack", reason: "Secret test" },
        });
        const validSetRes = await httpReq("PATCH", "/api/admin/settings", {
            token: adminToken,
            body: { allowedStudentDomains: ["ms.pict.edu", "alumni.pict.edu"], otpExpiryMinutes: 15, reason: "Pilot domain expansion" },
        });
        const getSetRes = await httpReq("GET", "/api/admin/settings", { token: adminToken });
        const settingsAudit = await AuditLog.findOne({ action: "INSTITUTIONAL_SETTINGS_UPDATED", "details.reason": "Pilot domain expansion" }).lean();
        assert(
            "5. Institutional settings reject invalid/secret payloads (400), persist updates, and log AuditLog with reason",
            invalidSetRes.status === 400 && secretSetRes.status === 400 && validSetRes.status === 200 && getSetRes.json?.settings?.otpExpiryMinutes === 15 && Boolean(settingsAudit),
            `inv=${invalidSetRes.status}, sec=${secretSetRes.status}, upd=${validSetRes.status}, exp=${getSetRes.json?.settings?.otpExpiryMinutes}, audit=${Boolean(settingsAudit)}`
        );

        // 6. Failed notifications view & safe retry (including Anti-Ragging sanitization)
        const failedNotif = await Notification.create({
            recipientRole: "WARDEN",
            title: `P7B Failed Notif ${suffix}`,
            message: "Socket offline test",
            category: "OPERATIONS",
            metadata: { deliveryStatus: "FAILED", deliveryAttempts: 1 },
        });
        const failedArNotif = await Notification.create({
            recipientRole: "ANTI_RAGGING",
            title: `Secret Victim Name ${suffix}`,
            message: "Sensitive ragging details",
            category: "ANTI_RAGGING",
            metadata: { deliveryStatus: "FAILED", isConfidential: true },
        });
        createdIds.notifications.push(failedNotif._id, failedArNotif._id);
        const failedListRes = await httpReq("GET", "/api/admin/notifications/failed", { token: adminToken });
        const arSanitized = (failedListRes.json?.notifications || []).find(n => String(n._id) === String(failedArNotif._id));
        const retryRes = await httpReq("POST", `/api/notifications/${failedNotif._id}/retry`, { token: adminToken });
        assert(
            "6. Failed notifications list returns failed items, sanitizes Anti-Ragging content, and retry endpoint succeeds (200)",
            failedListRes.status === 200 && arSanitized && !String(arSanitized.title).includes("Secret Victim") && retryRes.status === 200,
            `list=${failedListRes.status}, arTitle=${arSanitized?.title}, retry=${retryRes.status}`
        );

        // 7. Critical safety alert authorization & external delivery gate
        const critDenied = await httpReq("POST", "/api/admin/notifications/critical-alert", {
            token: wardenToken,
            body: { title: "Drill", message: "Test", reason: "Drill" },
        });
        const critAllowed = await httpReq("POST", "/api/admin/notifications/critical-alert", {
            token: adminToken,
            body: { title: `P7B Safety Drill ${suffix}`, message: "Evacuation drill at 5 PM", reason: "Scheduled drill" },
        });
        assert(
            "7. Critical safety alert restricted to Main Admin (403 for Warden, 201 for Admin) and skips unconfigured external provider",
            critDenied.status === 403 && critAllowed.status === 201 && critAllowed.json?.externalDeliveryStatus === "SKIPPED_NOT_CONFIGURED",
            `denied=${critDenied.status}, allowed=${critAllowed.status}, ext=${critAllowed.json?.externalDeliveryStatus}`
        );

        // 8. Resident retention safeguards & controlled archival
        const retSummaryRes = await httpReq("GET", "/api/admin/retention/summary", { token: adminToken });
        const archNoReason = await httpReq("POST", "/api/admin/retention/archive-complaints", { token: adminToken, body: {} });
        const archWithReason = await httpReq("POST", "/api/admin/retention/archive-complaints", {
            token: adminToken,
            body: { reason: "Annual controlled archival", olderThanDays: 365 },
        });
        assert(
            "8. Retention summary enforces autoDeleteEnabled=false and controlled archival requires reason (400 without, 200 with)",
            retSummaryRes.status === 200 && retSummaryRes.json?.autoDeleteEnabled === false && archNoReason.status === 400 && archWithReason.status === 200,
            `sum=${retSummaryRes.status}, autoDel=${retSummaryRes.json?.autoDeleteEnabled}, noReason=${archNoReason.status}, ok=${archWithReason.status}`
        );
    } finally {
        if (originalSettings) {
            await InstitutionalSettings.findOneAndUpdate({ key: "DEFAULT" }, { $set: originalSettings });
        } else {
            await InstitutionalSettings.deleteOne({ key: "DEFAULT" });
        }
        await Complaint.deleteMany({ _id: { $in: createdIds.complaints } });
        await Notification.deleteMany({ _id: { $in: createdIds.notifications } });
        await ActingDelegation.deleteMany({ _id: { $in: createdIds.delegations } });
        await User.deleteMany({ _id: { $in: createdIds.users } });
        await Notification.deleteMany({ title: { $regex: String(suffix) } });
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 7B REGRESSION SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
    console.error("Test runner error:", err);
    process.exit(1);
});
