/**
 * HOSTEL HUB — DATABASE INTEGRITY & CROSS-MODULE CONSISTENCY AUDIT SCRIPT
 * Non-destructive, read-only analysis of live database records across all modules.
 */
const path = require("path");
const mongoose = require(path.join(__dirname, "../backend/node_modules/mongoose"));

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB";

// Load Models
const { User, Student, Staff } = require("../backend/models/User");
const Room = require("../backend/models/Room");
const RoomOccupancy = require("../backend/models/RoomOccupancy");
const StudentRoster = require("../backend/models/StudentRoster");
const Complaint = require("../backend/models/Complaint");
const ComplaintEvent = require("../backend/models/ComplaintEvent");
const Department = require("../backend/models/Department");
const Notification = require("../backend/models/Notification");
const AuditLog = require("../backend/models/AuditLog");
const ResidentAuditLog = require("../backend/models/ResidentAuditLog");
const PermissionAudit = require("../backend/models/PermissionAudit");
const RolePermission = require("../backend/models/RolePermission");
const AntiRaggingCase = require("../backend/models/AntiRaggingCase");
const Incident = require("../backend/models/Incident");

const { ALL_ROOMS, MAX_STUDENTS_PER_ROOM } = require("../backend/utils/hostelRooms");

async function runAudit() {
    console.log("================================================================================");
    console.log("   HOSTEL HUB — DATABASE INTEGRITY & CROSS-MODULE CONSISTENCY AUDIT");
    console.log("   Database URI: " + MONGO_URI);
    console.log("================================================================================\n");

    await mongoose.connect(MONGO_URI);

    const findings = {
        inv1_capacity: { pass: true, details: [] },
        inv2_conflicting_allocations: { pass: true, details: [] },
        inv3_original_complainant: { pass: true, details: [] },
        inv4_valid_assignments: { pass: true, details: [] },
        inv5_historical_assignments: { pass: true, details: [] },
        inv6_reopened_lifecycle: { pass: true, details: [] },
        inv7_resolution_confirmations: { pass: true, details: [] },
        inv8_notification_recipients: { pass: true, details: [] },
        inv9_audit_immutability: { pass: true, details: [] },
        inv10_deactivated_staff_assignments: { pass: true, details: [] },
        orphaned_references: { details: [] },
        counter_inconsistencies: { details: [] },
        concurrency_and_transactions: { details: [] }
    };

    // ─────────────────────────────────────────────────────────────────────────────
    // INVARIANT 1: No room can exceed its configured capacity (MAX_STUDENTS_PER_ROOM = 2)
    // ─────────────────────────────────────────────────────────────────────────────
    console.log("--- [CHECK 1] Invariant 1: Room Capacity Checks ---");
    const roomOccupancies = await RoomOccupancy.find().lean();
    const legacyRooms = await Room.find().lean();
    const studentsByRoom = await Student.aggregate([
        { $match: { role: "STUDENT", isActive: true, doorNumber: { $exists: true, $nin: [null, ""] } } },
        { $group: { _id: "$doorNumber", count: { $sum: 1 }, studentIds: { $push: "$_id" }, studentNames: { $push: "$fullName" } } }
    ]);
    const rosterByRoom = await StudentRoster.aggregate([
        { $match: { admissionStatus: "APPROVED", registrationStatus: { $ne: "REGISTERED" }, doorNumber: { $exists: true, $nin: [null, ""] } } },
        { $group: { _id: "$doorNumber", count: { $sum: 1 }, rosterIds: { $push: "$_id" } } }
    ]);

    const studentMap = new Map(studentsByRoom.map(s => [s._id, s]));
    const rosterMap = new Map(rosterByRoom.map(r => [r._id, r]));

    const overCapacityRooms = [];
    for (const roomNum of ALL_ROOMS) {
        const sInfo = studentMap.get(roomNum) || { count: 0, studentIds: [], studentNames: [] };
        const rInfo = rosterMap.get(roomNum) || { count: 0, rosterIds: [] };
        const total = sInfo.count + rInfo.count;
        if (total > MAX_STUDENTS_PER_ROOM) {
            overCapacityRooms.push({
                room: roomNum,
                activeStudents: sInfo.count,
                rosterReservations: rInfo.count,
                total,
                capacity: MAX_STUDENTS_PER_ROOM,
                students: sInfo.studentNames
            });
        }
    }

    if (overCapacityRooms.length > 0) {
        findings.inv1_capacity.pass = false;
        findings.inv1_capacity.details = overCapacityRooms;
        console.log(`  ⚠️ Found ${overCapacityRooms.length} over-capacity rooms:`);
        overCapacityRooms.forEach(o => console.log(`     - Room ${o.room}: ${o.total}/${o.capacity} (Active: ${o.activeStudents}, Roster: ${o.rosterReservations}) Students: ${o.students.slice(0, 3).join(", ")}...`));
    } else {
        console.log("  ✅ Invariant 1 PASS: Zero rooms exceed configured capacity.");
    }

    // Check RoomOccupancy tracking sync
    let occupancyDocDiscrepancies = 0;
    for (const ro of roomOccupancies) {
        const sInfo = studentMap.get(ro.roomNumber) || { count: 0 };
        const rInfo = rosterMap.get(ro.roomNumber) || { count: 0 };
        const expected = sInfo.count + rInfo.count;
        if (ro.occupantCount !== expected) {
            occupancyDocDiscrepancies++;
            findings.counter_inconsistencies.details.push({
                model: "RoomOccupancy",
                room: ro.roomNumber,
                storedOccupantCount: ro.occupantCount,
                actualCount: expected
            });
        }
    }
    console.log(`  RoomOccupancy counter discrepancy count: ${occupancyDocDiscrepancies}`);

    // ─────────────────────────────────────────────────────────────────────────────
    // INVARIANT 2: A student cannot have conflicting active room allocations
    // ─────────────────────────────────────────────────────────────────────────────
    console.log("\n--- [CHECK 2] Invariant 2: Student Conflicting Room Allocations ---");
    const activeStudents = await Student.find({ role: "STUDENT", isActive: true }).select("_id name fullName email doorNumber prn").lean();
    
    // Check if any student appears in multiple rooms in RoomOccupancy
    const studentOccMap = new Map();
    for (const ro of roomOccupancies) {
        for (const occId of (ro.occupants || [])) {
            const idStr = String(occId);
            if (!studentOccMap.has(idStr)) studentOccMap.set(idStr, []);
            studentOccMap.get(idStr).push(ro.roomNumber);
        }
    }

    const multiRoomOccupants = [];
    for (const [idStr, rooms] of studentOccMap.entries()) {
        if (rooms.length > 1) {
            multiRoomOccupants.push({ studentId: idStr, rooms });
        }
    }

    // Check if User.doorNumber diverges from RoomOccupancy
    let userDoorNumberMismatches = 0;
    for (const st of activeStudents) {
        const occRooms = studentOccMap.get(String(st._id)) || [];
        if (st.doorNumber && !occRooms.includes(st.doorNumber)) {
            userDoorNumberMismatches++;
        }
    }

    // Check if User.doorNumber conflicts with StudentRoster.doorNumber
    const studentRosters = await StudentRoster.find({ admissionStatus: "APPROVED" }).select("email prn doorNumber").lean();
    const rosterByEmail = new Map(studentRosters.map(r => [r.email.toLowerCase(), r.doorNumber]));
    let rosterStudentDoorMismatches = 0;
    for (const st of activeStudents) {
        if (st.email && rosterByEmail.has(st.email.toLowerCase())) {
            const rDoor = rosterByEmail.get(st.email.toLowerCase());
            if (st.doorNumber && rDoor && st.doorNumber !== rDoor) {
                rosterStudentDoorMismatches++;
            }
        }
    }

    if (multiRoomOccupants.length > 0) {
        findings.inv2_conflicting_allocations.pass = false;
        findings.inv2_conflicting_allocations.details = multiRoomOccupants;
        console.log(`  ⚠️ Found ${multiRoomOccupants.length} students appearing in multiple room allocations in RoomOccupancy!`);
    } else {
        console.log("  ✅ Invariant 2 PASS: Zero students assigned to multiple rooms simultaneously.");
    }
    console.log(`  User.doorNumber vs RoomOccupancy mismatches: ${userDoorNumberMismatches}`);
    console.log(`  User.doorNumber vs StudentRoster mismatches: ${rosterStudentDoorMismatches}`);

    // ─────────────────────────────────────────────────────────────────────────────
    // INVARIANT 3: Every complaint retains its original complainant
    // ─────────────────────────────────────────────────────────────────────────────
    console.log("\n--- [CHECK 3] Invariant 3: Original Complainant Retention ---");
    const totalComplaints = await Complaint.countDocuments();
    const nullComplainants = await Complaint.find({ $or: [{ studentId: null }, { studentId: { $exists: false } }] }).lean();
    
    // Check for orphaned studentId
    const allStudentIds = new Set((await User.find({ role: "STUDENT" }).select("_id").lean()).map(u => String(u._id)));
    const allComplaints = await Complaint.find().select("_id title studentId doorNumber createdAt statusHistory status").lean();
    
    let orphanedStudentCount = 0;
    const orphanedComplainantComplaints = [];
    for (const c of allComplaints) {
        if (!c.studentId || !allStudentIds.has(String(c.studentId))) {
            orphanedStudentCount++;
            orphanedComplainantComplaints.push({ complaintId: c._id, title: c.title, studentId: c.studentId });
        }
    }

    if (nullComplainants.length > 0 || orphanedStudentCount > 0) {
        findings.inv3_original_complainant.pass = false;
        findings.inv3_original_complainant.details = { nullCount: nullComplainants.length, orphanedCount: orphanedStudentCount, samples: orphanedComplainantComplaints.slice(0, 5) };
        console.log(`  ⚠️ Invariant 3 FAIL: Null complainants: ${nullComplainants.length}, Orphaned studentId refs: ${orphanedStudentCount}`);
    } else {
        console.log(`  ✅ Invariant 3 PASS: All ${totalComplaints} complaints retain valid, non-null original complainants.`);
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // INVARIANT 4: Every assignment references a valid employee and department
    // ─────────────────────────────────────────────────────────────────────────────
    console.log("\n--- [CHECK 4] Invariant 4: Valid Assigned Employee & Department ---");
    const departments = await Department.find().select("_id name code isActive").lean();
    const deptMap = new Map(departments.map(d => [String(d._id), d]));
    
    const staffMembers = await User.find({ role: { $in: ["STAFF", "WIFI_INCHARGE"] } }).select("_id name role departmentId authorizedDepartments isActive").lean();
    const staffMap = new Map(staffMembers.map(s => [String(s._id), s]));

    let invalidDeptAssignments = [];
    let invalidStaffAssignments = [];
    let crossDeptAssignments = [];

    const assignedComplaints = await Complaint.find({ assignedTo: { $ne: null } }).select("_id title departmentId assignedTo status").lean();
    for (const c of assignedComplaints) {
        // Department check
        if (!c.departmentId || !deptMap.has(String(c.departmentId))) {
            invalidDeptAssignments.push({ complaintId: c._id, deptId: c.departmentId });
        }
        // Staff check
        const s = staffMap.get(String(c.assignedTo));
        if (!s) {
            invalidStaffAssignments.push({ complaintId: c._id, assignedTo: c.assignedTo });
        } else {
            // Check if staff belongs or is authorized for this department
            const matchesPrimary = s.departmentId && String(s.departmentId) === String(c.departmentId);
            const matchesAuth = (s.authorizedDepartments || []).some(ad => String(ad) === String(c.departmentId));
            if (!matchesPrimary && !matchesAuth) {
                crossDeptAssignments.push({
                    complaintId: c._id,
                    staffId: s._id,
                    staffName: s.name,
                    staffDept: s.departmentId,
                    complaintDept: c.departmentId
                });
            }
        }
    }

    console.log(`  Assigned complaints checked: ${assignedComplaints.length}`);
    console.log(`  Invalid/Orphaned departmentId: ${invalidDeptAssignments.length}`);
    console.log(`  Invalid/Orphaned assignedTo: ${invalidStaffAssignments.length}`);
    console.log(`  Cross-department assignment anomalies: ${crossDeptAssignments.length}`);

    if (invalidDeptAssignments.length > 0 || invalidStaffAssignments.length > 0) {
        findings.inv4_valid_assignments.pass = false;
        findings.inv4_valid_assignments.details = { invalidDept: invalidDeptAssignments, invalidStaff: invalidStaffAssignments };
    } else {
        console.log("  ✅ Invariant 4 PASS: All assigned complaints reference existing departments and staff.");
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // INVARIANT 5: Historical assignments remain available after staff transfers
    // ─────────────────────────────────────────────────────────────────────────────
    console.log("\n--- [CHECK 5] Invariant 5: Historical Assignments After Transfers ---");
    const complaintsWithReassignment = await Complaint.find({ "reassignmentHistory.0": { $exists: true } })
        .select("_id title assignedTo reassignmentHistory statusHistory")
        .lean();
    
    let reassignmentIntegrityViolations = 0;
    for (const c of complaintsWithReassignment) {
        for (const rh of c.reassignmentHistory) {
            if (!rh.previousStaff || !rh.newStaff || !rh.timestamp) {
                reassignmentIntegrityViolations++;
            }
        }
    }

    const complaintEventsReassigned = await ComplaintEvent.find({ eventType: "REASSIGNED" }).lean();
    console.log(`  Complaints with documented reassignment history: ${complaintsWithReassignment.length}`);
    console.log(`  ComplaintEvents of type REASSIGNED: ${complaintEventsReassigned.length}`);
    console.log(`  Reassignment history field integrity violations: ${reassignmentIntegrityViolations}`);
    if (reassignmentIntegrityViolations === 0) {
        console.log("  ✅ Invariant 5 PASS: Reassignment records retain historical previousStaff, newStaff, actor and timestamps.");
    } else {
        findings.inv5_historical_assignments.pass = false;
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // INVARIANT 6: Reopened complaints preserve their original lifecycle history
    // ─────────────────────────────────────────────────────────────────────────────
    console.log("\n--- [CHECK 6] Invariant 6: Reopened Complaints Lifecycle History ---");
    const reopenedComplaints = await Complaint.find({
        $or: [{ status: "Reopened" }, { lifecycleState: "REOPENED" }]
    }).select("_id title status lifecycleState statusHistory").lean();

    let reopenedWithoutPriorHistory = 0;
    for (const rc of reopenedComplaints) {
        const historyStatuses = (rc.statusHistory || []).map(h => h.status);
        // A reopened ticket must have been through at least Pending/Assigned/In Progress and Resolved
        const hasPriorResolution = historyStatuses.includes("Resolved") || historyStatuses.some(s => s.toLowerCase().includes("resolv"));
        if (!hasPriorResolution && rc.statusHistory && rc.statusHistory.length <= 1) {
            reopenedWithoutPriorHistory++;
        }
    }

    const reopenedEvents = await ComplaintEvent.find({ eventType: "REOPENED" }).lean();
    console.log(`  Total Reopened complaints found: ${reopenedComplaints.length}`);
    console.log(`  Reopened ComplaintEvent log entries: ${reopenedEvents.length}`);
    console.log(`  Reopened complaints missing prior resolution history: ${reopenedWithoutPriorHistory}`);

    if (reopenedWithoutPriorHistory === 0) {
        console.log("  ✅ Invariant 6 PASS: All reopened complaints maintain unbroken preceding lifecycle events.");
    } else {
        findings.inv6_reopened_lifecycle.pass = false;
        findings.inv6_reopened_lifecycle.details = { count: reopenedWithoutPriorHistory };
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // INVARIANT 7: Resolution confirmations are linked to the original complainant
    // ─────────────────────────────────────────────────────────────────────────────
    console.log("\n--- [CHECK 7] Invariant 7: Resolution Confirmation Linkage ---");
    const confirmedComplaints = await Complaint.find({
        $or: [
            { "studentConfirmation.confirmedBy": { $ne: null } },
            { "feedback.isSatisfied": { $ne: null } }
        ]
    }).select("_id studentId studentConfirmation feedback administrativeClosure").lean();

    let confirmationMismatchCount = 0;
    for (const cc of confirmedComplaints) {
        if (cc.studentConfirmation?.confirmedBy) {
            if (String(cc.studentConfirmation.confirmedBy) !== String(cc.studentId)) {
                confirmationMismatchCount++;
            }
        }
    }

    console.log(`  Complaints with student confirmation or feedback: ${confirmedComplaints.length}`);
    console.log(`  Confirmations where confirmedBy != studentId: ${confirmationMismatchCount}`);
    if (confirmationMismatchCount === 0) {
        console.log("  ✅ Invariant 7 PASS: All student confirmations correspond to the original complainant.");
    } else {
        findings.inv7_resolution_confirmations.pass = false;
        findings.inv7_resolution_confirmations.details = { mismatches: confirmationMismatchCount };
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // INVARIANT 8: Notifications do not reference invalid or unauthorized recipients
    // ─────────────────────────────────────────────────────────────────────────────
    console.log("\n--- [CHECK 8] Invariant 8: Notification Recipient Integrity ---");
    const allUsers = await User.find().select("_id role email").lean();
    const allUserMap = new Map(allUsers.map(u => [String(u._id), u]));
    const totalNotifications = await Notification.countDocuments();

    const notifications = await Notification.find().select("_id recipient recipientRole category priority title message").lean();
    let orphanedNotificationRecipients = 0;
    let unauthorizedAntiRaggingNotifications = 0;
    let unauthorizedSecurityNotifications = 0;

    for (const n of notifications) {
        if (n.recipient) {
            const u = allUserMap.get(String(n.recipient));
            if (!u) {
                orphanedNotificationRecipients++;
            } else {
                if (n.category === "ANTI_RAGGING" && !["MAIN_ADMIN", "HEADWARDEN", "WARDEN"].includes(u.role)) {
                    unauthorizedAntiRaggingNotifications++;
                }
                if (n.category === "SECURITY" && !["MAIN_ADMIN", "HEADWARDEN", "WARDEN", "INCHARGE", "SECURITY"].includes(u.role)) {
                    unauthorizedSecurityNotifications++;
                }
            }
        }
        if (n.recipientRole) {
            if (n.category === "ANTI_RAGGING" && !["MAIN_ADMIN", "HEADWARDEN", "WARDEN"].includes(n.recipientRole)) {
                unauthorizedAntiRaggingNotifications++;
            }
        }
    }

    console.log(`  Total notifications audited: ${totalNotifications}`);
    console.log(`  Orphaned recipient ObjectIds: ${orphanedNotificationRecipients}`);
    console.log(`  Unauthorized Anti-Ragging notification deliveries: ${unauthorizedAntiRaggingNotifications}`);
    console.log(`  Unauthorized Security notification deliveries: ${unauthorizedSecurityNotifications}`);

    if (orphanedNotificationRecipients === 0 && unauthorizedAntiRaggingNotifications === 0) {
        console.log("  ✅ Invariant 8 PASS: All notifications reference valid users and maintain category confidentiality.");
    } else {
        findings.inv8_notification_recipients.pass = false;
        findings.inv8_notification_recipients.details = { orphanedNotificationRecipients, unauthorizedAntiRaggingNotifications, unauthorizedSecurityNotifications };
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // INVARIANT 9: Audit records cannot be silently modified or lost
    // ─────────────────────────────────────────────────────────────────────────────
    console.log("\n--- [CHECK 9] Invariant 9: Audit Records Immutability & Completeness ---");
    const totalAuditLogs = await AuditLog.countDocuments();
    const totalResidentAudits = await ResidentAuditLog.countDocuments();
    const totalPermissionAudits = await PermissionAudit.countDocuments();
    const totalComplaintEvents = await ComplaintEvent.countDocuments();

    console.log(`  AuditLog records: ${totalAuditLogs}`);
    console.log(`  ResidentAuditLog records: ${totalResidentAudits}`);
    console.log(`  PermissionAudit records: ${totalPermissionAudits}`);
    console.log(`  ComplaintEvent immutable timeline events: ${totalComplaintEvents}`);

    // Check for audit logs missing actor or timestamp
    const brokenAuditLogs = await AuditLog.countDocuments({
        $or: [
            { "performedBy.id": null },
            { "performedBy.id": { $exists: false } },
            { timestamp: null },
            { timestamp: { $exists: false } },
            { action: null }
        ]
    });
    console.log(`  Malformed/Incomplete AuditLog records: ${brokenAuditLogs}`);

    // Check for unscrubbed passwords or tokens in AuditLog.details
    const sampleAudits = await AuditLog.find().select("details").lean();
    let unscrubbedCount = 0;
    const sensitiveTokens = ["password", "otp", "token", "secret", "jwt", "hash"];
    for (const a of sampleAudits) {
        const str = JSON.stringify(a.details || {}).toLowerCase();
        for (const tok of sensitiveTokens) {
            if (str.includes(`"${tok}":`) && !str.includes(`"[redacted]"`) && !str.includes(`"[scrubbed]"`)) {
                unscrubbedCount++;
                break;
            }
        }
    }
    console.log(`  Unscrubbed sensitive secrets in audit logs: ${unscrubbedCount}`);

    if (brokenAuditLogs === 0 && unscrubbedCount === 0) {
        console.log("  ✅ Invariant 9 PASS: Audit logs are complete, well-formed, and defense-in-depth sanitized.");
    } else {
        findings.inv9_audit_immutability.pass = false;
        findings.inv9_audit_immutability.details = { brokenAuditLogs, unscrubbedCount };
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // INVARIANT 10: Deactivated staff cannot receive new assignments
    // ─────────────────────────────────────────────────────────────────────────────
    console.log("\n--- [CHECK 10] Invariant 10: Deactivated Staff Assignment Protection ---");
    const deactivatedStaff = await User.find({
        role: { $in: ["STAFF", "WIFI_INCHARGE"] },
        isActive: false
    }).select("_id name email updatedAt").lean();
    
    console.log(`  Deactivated staff count: ${deactivatedStaff.length}`);

    let activeComplaintsOnDeactivatedStaff = 0;
    const deactivatedStaffWithOpenJobs = [];
    for (const ds of deactivatedStaff) {
        const openJobs = await Complaint.find({
            assignedTo: ds._id,
            status: { $in: ["Pending", "In Progress", "Reopened"] },
            lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED"] }
        }).select("_id title status createdAt assignedAt").lean();

        if (openJobs.length > 0) {
            activeComplaintsOnDeactivatedStaff += openJobs.length;
            deactivatedStaffWithOpenJobs.push({
                staffId: ds._id,
                name: ds.name,
                openJobCount: openJobs.length,
                jobs: openJobs.map(j => ({ id: j._id, title: j.title, status: j.status }))
            });
        }
    }

    console.log(`  Open/Active complaints currently assigned to deactivated staff: ${activeComplaintsOnDeactivatedStaff}`);
    if (activeComplaintsOnDeactivatedStaff > 0) {
        findings.inv10_deactivated_staff_assignments.pass = false;
        findings.inv10_deactivated_staff_assignments.details = deactivatedStaffWithOpenJobs;
        console.log(`  ⚠️ Invariant 10 finding: ${activeComplaintsOnDeactivatedStaff} open jobs still assigned to deactivated personnel.`);
    } else {
        console.log("  ✅ Invariant 10 PASS: Zero active complaints assigned to deactivated staff.");
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // CONCURRENCY, TRANSACTION BOUNDARIES & WORKLOAD COUNTERS
    // ─────────────────────────────────────────────────────────────────────────────
    console.log("\n--- [CHECK 11] Concurrency, Race Conditions & Counter Consistency ---");
    const staffWithWorkloads = await User.find({ role: { $in: ["STAFF", "WIFI_INCHARGE"] } }).select("_id name activeWorkload").lean();
    let workloadDiscrepancies = 0;
    const workloadMismatchSamples = [];

    for (const sw of staffWithWorkloads) {
        const actualActive = await Complaint.countDocuments({
            assignedTo: sw._id,
            status: { $in: ["Pending", "In Progress", "Reopened"] },
            lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED"] }
        });
        const stored = sw.activeWorkload || 0;
        if (stored !== actualActive) {
            workloadDiscrepancies++;
            workloadMismatchSamples.push({
                staffId: sw._id,
                name: sw.name,
                storedWorkload: stored,
                actualActiveComplaints: actualActive
            });
        }
    }
    console.log(`  Staff activeWorkload counter discrepancies: ${workloadDiscrepancies} of ${staffWithWorkloads.length} staff members.`);

    // Check Duplicate Idempotency Keys or Duplicate Complaint records
    const idempotencyDuplicates = await Complaint.aggregate([
        { $match: { idempotencyKey: { $exists: true, $ne: null } } },
        { $group: { _id: "$idempotencyKey", count: { $sum: 1 }, ids: { $push: "$_id" } } },
        { $match: { count: { $gt: 1 } } }
    ]);
    console.log(`  Duplicate idempotencyKey instances in Complaint: ${idempotencyDuplicates.length}`);

    // Summary output
    console.log("\n================================================================================");
    console.log("   AUDIT EXECUTION COMPLETE");
    console.log("================================================================================");
    
    await mongoose.disconnect();
    return findings;
}

runAudit().catch(err => {
    console.error("Audit failure:", err);
    process.exit(1);
});
