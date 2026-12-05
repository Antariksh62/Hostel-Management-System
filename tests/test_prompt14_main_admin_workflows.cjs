const assert = require("assert");
const path = require("path");
require("../backend/node_modules/dotenv").config({ path: path.resolve(__dirname, "../backend/.env"), quiet: true });
const mongoose = require("../backend/node_modules/mongoose");
const jwt = require("../backend/node_modules/jsonwebtoken");

const { User, Staff } = require("../backend/models/User");
const Department = require("../backend/models/Department");
const Announcement = require("../backend/models/Announcement");
const AuditLog = require("../backend/models/AuditLog");
const Notification = require("../backend/models/Notification");

const BASE_URL = "http://127.0.0.1:5000";
let passed = 0;
let failed = 0;

async function runTest(name, fn) {
    try {
        await fn();
        console.log(`✅ [PASS] ${name}`);
        passed++;
    } catch (err) {
        console.error(`❌ [FAIL] ${name}:`, err.message);
        failed++;
    }
}

(async () => {
    const createdUserIds = [];
    const createdAnnouncementIds = [];
    const createdNotifIds = [];
    const suffix = Date.now();

    await mongoose.connect(process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB");
    let restoreStepUp = null;

    try {
        const mainAdmin = await User.findOne({ role: "MAIN_ADMIN", isActive: true }).lean();
        assert.ok(mainAdmin, "Active MAIN_ADMIN required");
        // Password resets require recent step-up MFA: simulate a completed verification, restored afterwards
        restoreStepUp = { id: mainAdmin._id, value: mainAdmin.stepUpVerifiedAt || null };
        await User.updateOne({ _id: mainAdmin._id }, { $set: { stepUpVerifiedAt: new Date() } });
        const token = jwt.sign(
            { id: mainAdmin._id, role: "MAIN_ADMIN", token_type: "access" },
            process.env.JWT_SECRET,
            { expiresIn: "15m" }
        );
        const headers = {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${token}`
        };

        // 1. Staff create -> edit -> reset password -> AuditLog persistence
        await runTest("1. Staff lifecycle: create, edit profile, reset password, and verify AuditLog", async () => {
            const dept = await Department.findOne({ isActive: true, isSynthetic: { $ne: true } }).lean();
            assert.ok(dept, "Active department required");

            const createRes = await fetch(`${BASE_URL}/api/admin/staff`, {
                method: "POST",
                headers,
                body: JSON.stringify({
                    name: `P14 Tech ${suffix}`,
                    email: `p14tech_${suffix}@pict.edu`,
                    password: "TempPass123!",
                    phoneNumber: "9876543210",
                    departmentId: String(dept._id),
                    designation: "Technician"
                })
            });
            const createBody = await createRes.json();
            assert.strictEqual(createRes.status, 201, `Create staff failed: ${JSON.stringify(createBody)}`);
            const staffId = createBody.staff?.staff?._id || createBody.staff?._id || createBody.staff?.id || createBody.user?._id;
            assert.ok(staffId, "Created staff ID missing");
            createdUserIds.push(staffId);

            // Edit Staff
            const editRes = await fetch(`${BASE_URL}/api/admin/staff/${staffId}`, {
                method: "PATCH",
                headers,
                body: JSON.stringify({
                    name: `P14 Senior Tech ${suffix}`,
                    designation: "Senior Technician",
                    phoneNumber: "9988776655"
                })
            });
            assert.strictEqual(editRes.status, 200);
            const updatedStaff = await Staff.findById(staffId).lean();
            assert.strictEqual(updatedStaff.name, `P14 Senior Tech ${suffix}`);
            assert.strictEqual(updatedStaff.designation, "Senior Technician");

            // Reset Staff Password
            const resetRes = await fetch(`${BASE_URL}/api/admin/staff/${staffId}/reset-password`, {
                method: "POST",
                headers,
                body: JSON.stringify({ newPassword: "NewSecurePass99!" })
            });
            assert.strictEqual(resetRes.status, 200);

            const resetAudit = await AuditLog.findOne({
                action: "STAFF_PASSWORD_RESET",
                "target.id": new mongoose.Types.ObjectId(staffId)
            }).lean();
            assert.ok(resetAudit, "STAFF_PASSWORD_RESET audit entry must be persisted");
        });

        // 2. Security Protection: cannot directly reset another MAIN_ADMIN password
        await runTest("2. Security guard blocks resetting another MAIN_ADMIN password (403)", async () => {
            const otherAdmin = await User.create({
                name: `Other Admin ${suffix}`,
                email: `otheradmin_${suffix}@pict.edu`,
                password: "$2a$10$hashedPlaceholderPassword1234567890",
                role: "MAIN_ADMIN",
                isActive: true
            });
            createdUserIds.push(otherAdmin._id);

            const res = await fetch(`${BASE_URL}/api/admin/users/${otherAdmin._id}/reset-password`, {
                method: "POST",
                headers,
                body: JSON.stringify({ newPassword: "AttemptReset123!" })
            });
            const body = await res.json();
            assert.strictEqual(res.status, 403);
            assert.strictEqual(body.code, "MAIN_ADMIN_PASSWORD_RESET_RESTRICTED");
        });

        // 3. Wi-Fi Queue, Wi-Fi Heat Map, and Security Incident Desk access for MAIN_ADMIN
        await runTest("3. MAIN_ADMIN accesses Wi-Fi queue, Wi-Fi heat map, and Security incidents (200)", async () => {
            const [wifiQRes, wifiHmRes, secRes] = await Promise.all([
                fetch(`${BASE_URL}/api/complaints/wifi/queue`, { headers }),
                fetch(`${BASE_URL}/api/services/heat-map?service=wifi`, { headers }),
                fetch(`${BASE_URL}/api/security/incidents?limit=20`, { headers })
            ]);
            assert.strictEqual(wifiQRes.status, 200, "Wi-Fi queue must return 200 for MAIN_ADMIN");
            assert.strictEqual(wifiHmRes.status, 200, "Wi-Fi heatmap must return 200 for MAIN_ADMIN");
            assert.strictEqual(secRes.status, 200, "Security incidents must return 200 for MAIN_ADMIN");
        });

        // 4. Announcements & Emergency Broadcast create + toggle publish + AuditLog
        await runTest("4. Announcements & Emergency Broadcast persist, toggle publish, and write AuditLog", async () => {
            const annRes = await fetch(`${BASE_URL}/api/admin/announcements`, {
                method: "POST",
                headers,
                body: JSON.stringify({
                    title: `P14 Emergency Drill ${suffix}`,
                    body: "Scheduled water maintenance notice",
                    targetRole: "ALL",
                    isEmergency: true
                })
            });
            const annBody = await annRes.json();
            assert.strictEqual(annRes.status, 201, `Create announcement failed: ${JSON.stringify(annBody)}`);
            const annId = annBody.announcement?._id;
            assert.ok(annId);
            assert.strictEqual(annBody.announcement.isEmergency, true);
            assert.strictEqual(annBody.announcement.priority, "URGENT");
            createdAnnouncementIds.push(annId);

            // Toggle unpublish
            const patchRes = await fetch(`${BASE_URL}/api/admin/announcements/${annId}`, {
                method: "PATCH",
                headers,
                body: JSON.stringify({ isPublished: false })
            });
            assert.strictEqual(patchRes.status, 200);
            const savedAnn = await Announcement.findById(annId).lean();
            assert.strictEqual(savedAnn.isPublished, false);

            const audit = await AuditLog.findOne({
                action: "EMERGENCY_BROADCAST_SENT",
                "target.id": new mongoose.Types.ObjectId(annId)
            }).lean();
            assert.ok(audit, "EMERGENCY_BROADCAST_SENT audit log must exist");
        });

        // 5. Notification Bell fetch & mark-read for MAIN_ADMIN
        await runTest("5. Notification Bell fetch & mark-read work for MAIN_ADMIN", async () => {
            const notif = await Notification.create({
                recipient: mainAdmin._id,
                recipientRole: "MAIN_ADMIN",
                title: `P14 Escalation Alert ${suffix}`,
                message: "Test operational escalation",
                category: "ESCALATION",
                priority: "HIGH",
                entityType: "complaint"
            });
            createdNotifIds.push(notif._id);

            const listRes = await fetch(`${BASE_URL}/api/notifications`, { headers });
            const listBody = await listRes.json();
            assert.strictEqual(listRes.status, 200);
            assert.ok(Array.isArray(listBody.notifications), "Notifications array expected");

            const readRes = await fetch(`${BASE_URL}/api/notifications/${notif._id}/read`, {
                method: "PATCH",
                headers
            });
            assert.strictEqual(readRes.status, 200);
            const updated = await Notification.findById(notif._id).lean();
            assert.strictEqual(updated.read, true);
        });
    } finally {
        if (restoreStepUp) await User.updateOne({ _id: restoreStepUp.id }, { $set: { stepUpVerifiedAt: restoreStepUp.value } }).catch(() => {});
        if (createdUserIds.length > 0) await User.deleteMany({ _id: { $in: createdUserIds } }).catch(() => {});
        if (createdAnnouncementIds.length > 0) await Announcement.deleteMany({ _id: { $in: createdAnnouncementIds } }).catch(() => {});
        if (createdNotifIds.length > 0) await Notification.deleteMany({ _id: { $in: createdNotifIds } }).catch(() => {});
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 14 MAIN ADMIN WORKFLOWS SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
})();
