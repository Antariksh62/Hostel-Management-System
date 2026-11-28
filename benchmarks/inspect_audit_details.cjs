const path = require("path");
const mongoose = require(path.join(__dirname, "../backend/node_modules/mongoose"));

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB";

const { User, Student, Staff } = require("../backend/models/User");
const RoomOccupancy = require("../backend/models/RoomOccupancy");
const Complaint = require("../backend/models/Complaint");
const Notification = require("../backend/models/Notification");
const Department = require("../backend/models/Department");

async function inspect() {
    await mongoose.connect(MONGO_URI);

    console.log("=== 1. DEACTIVATED STAFF WITH OPEN JOBS ===");
    const deactivatedStaff = await User.find({ role: { $in: ["STAFF", "WIFI_INCHARGE"] }, isActive: false }).lean();
    for (const ds of deactivatedStaff) {
        const jobs = await Complaint.find({
            assignedTo: ds._id,
            status: { $in: ["Pending", "In Progress", "Reopened"] },
            lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED"] }
        }).select("_id title status createdAt assignedAt").lean();
        if (jobs.length > 0) {
            console.log(`Staff: ${ds.name} (${ds._id}, email: ${ds.email})`);
            console.log("Jobs:", jobs);
        }
    }

    console.log("\n=== 2. ORPHANED STUDENT REFS IN COMPLAINTS ===");
    const allStudentIds = new Set((await User.find({ role: "STUDENT" }).select("_id").lean()).map(u => String(u._id)));
    const allComplaints = await Complaint.find().select("_id title studentId doorNumber createdAt status").lean();
    const orphaned = allComplaints.filter(c => !c.studentId || !allStudentIds.has(String(c.studentId)));
    console.log(`Found ${orphaned.length} orphaned complaints:`);
    orphaned.slice(0, 5).forEach(c => console.log(`- Complaint ${c._id}: "${c.title}" studentId: ${c.studentId}, room: ${c.doorNumber}, status: ${c.status}`));

    console.log("\n=== 3. ORPHANED ASSIGNEDTO IN COMPLAINTS ===");
    const allStaffIds = new Set((await User.find().select("_id").lean()).map(u => String(u._id)));
    const orphanedStaff = allComplaints.filter(c => c.assignedTo && !allStaffIds.has(String(c.assignedTo)));
    console.log(`Found ${orphanedStaff.length} complaints with orphaned assignedTo:`);
    orphanedStaff.forEach(c => console.log(`- Complaint ${c._id}: "${c.title}" assignedTo: ${c.assignedTo}`));

    console.log("\n=== 4. USER.DOORNUMBER VS ROOMOCCUPANCY MISMATCHES ===");
    const activeStudents = await Student.find({ role: "STUDENT", isActive: true }).select("_id name doorNumber").lean();
    const roomOccupancies = await RoomOccupancy.find().lean();
    const studentOccMap = new Map();
    for (const ro of roomOccupancies) {
        for (const occId of (ro.occupants || [])) {
            studentOccMap.set(String(occId), ro.roomNumber);
        }
    }
    const mismatches = [];
    for (const st of activeStudents) {
        const occRoom = studentOccMap.get(String(st._id));
        if (st.doorNumber && occRoom && st.doorNumber !== occRoom) {
            mismatches.push({ student: st.name, id: st._id, userDoor: st.doorNumber, occRoom });
        } else if (st.doorNumber && !occRoom) {
            mismatches.push({ student: st.name, id: st._id, userDoor: st.doorNumber, occRoom: "NOT_IN_OCCUPANCY" });
        }
    }
    console.log(`Found ${mismatches.length} doorNumber mismatches:`);
    mismatches.slice(0, 8).forEach(m => console.log(`- Student ${m.student} (${m.id}): user.doorNumber="${m.userDoor}", RoomOccupancy="${m.occRoom}"`));

    console.log("\n=== 5. SAMPLE WORKLOAD COUNTER DRIFTS ===");
    const staff = await User.find({ role: { $in: ["STAFF", "WIFI_INCHARGE"] } }).select("_id name activeWorkload").lean();
    const drifts = [];
    for (const s of staff) {
        const actual = await Complaint.countDocuments({
            assignedTo: s._id,
            status: { $in: ["Pending", "In Progress", "Reopened"] },
            lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED"] }
        });
        if ((s.activeWorkload || 0) !== actual) {
            drifts.push({ name: s.name, id: s._id, stored: s.activeWorkload || 0, actual });
        }
    }
    console.log(`Total drifts: ${drifts.length}`);
    drifts.slice(0, 5).forEach(d => console.log(`- Staff ${d.name}: stored activeWorkload=${d.stored}, actual count=${d.actual}`));

    await mongoose.disconnect();
}

inspect().catch(console.error);
