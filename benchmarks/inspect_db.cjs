const path = require("path");
const mongoose = require(path.join(__dirname, "../backend/node_modules/mongoose"));

async function check() {
  await mongoose.connect("mongodb://127.0.0.1:27017/hostelDB");
  const User = mongoose.model("User", new mongoose.Schema({}, { strict: false }));
  const Dept = mongoose.model("Department", new mongoose.Schema({}, { strict: false }));
  const StudentRoster = mongoose.model("StudentRoster", new mongoose.Schema({}, { strict: false }));
  const RoomOccupancy = mongoose.model("RoomOccupancy", new mongoose.Schema({}, { strict: false }));
  const Complaint = mongoose.model("Complaint", new mongoose.Schema({}, { strict: false }));
  const SecurityIncident = mongoose.model("SecurityIncident", new mongoose.Schema({}, { strict: false }));
  const AntiRaggingCase = mongoose.model("AntiRaggingCase", new mongoose.Schema({}, { strict: false }));

  console.log("=== USERS BY ROLE ===");
  const roles = await User.aggregate([
    { $group: { _id: "$role", total: { $sum: 1 }, active: { $sum: { $cond: [{ $eq: ["$isActive", true] }, 1, 0] } } } }
  ]);
  console.log(JSON.stringify(roles, null, 2));

  console.log("\n=== DEPARTMENTS (System vs Non-System) ===");
  const depts = await Dept.find().lean();
  console.log(`Total departments: ${depts.length}`);
  const systemDepts = depts.filter(d => d.isSystem);
  const nonSystemDepts = depts.filter(d => !d.isSystem);
  console.log(`System departments (${systemDepts.length}):`, systemDepts.map(d => `${d.name} (${d.code})`));
  console.log(`Non-system / QA departments count: ${nonSystemDepts.length}`);
  console.log(`Sample non-system depts:`, nonSystemDepts.slice(0, 5).map(d => `${d.name} (${d.code})`));

  console.log("\n=== STUDENTS POPULATION & RESIDENTS ===");
  const totalStudents = await User.countDocuments({ role: "STUDENT" });
  const activeStudentUsers = await User.countDocuments({ role: "STUDENT", isActive: true });
  const inactiveStudentUsers = await User.countDocuments({ role: "STUDENT", isActive: false });
  const approvedRoster = await StudentRoster.countDocuments({ admissionStatus: "APPROVED" });
  const pendingRoster = await StudentRoster.countDocuments({ admissionStatus: "PENDING" });
  const totalRoster = await StudentRoster.countDocuments();
  const roomsOccupied = await RoomOccupancy.countDocuments({ currentOccupancy: { $gt: 0 } });
  console.log({ totalStudents, activeStudentUsers, inactiveStudentUsers, approvedRoster, pendingRoster, totalRoster, roomsOccupied });

  console.log("\n=== MAINTENANCE CATEGORIES (PLUMBING, ELECTRICAL, WORKSHOP, CLEANING) ===");
  for (const code of ["PLUMBING", "ELECTRICAL", "WORKSHOP", "CLEANING"]) {
    const d = await Dept.findOne({ code, isSystem: true });
    if (!d) { console.log(code, "NOT FOUND"); continue; }
    const staff = await User.find({
      role: { $in: ["STAFF", "WIFI_INCHARGE"] },
      $or: [{ departmentId: d._id }, { authorizedDepartments: d._id }, { dashboardPermissions: d.code }]
    }).lean();
    
    const complaints = await Complaint.find({ departmentId: d._id }).lean();
    console.log(`\n--- ${code} (${d.name}) ---`);
    console.log(`Department ID: ${d._id}`);
    console.log(`Staff count: total=${staff.length}, active=${staff.filter(s => s.isActive).length}, inactive=${staff.filter(s => !s.isActive).length}`);
    console.log(`Staff details:`);
    staff.forEach(s => {
      console.log(`  - ${s.name} (${s.email}) | Desig: ${s.designation || s.staffRole} | Active: ${s.isActive} | DeptId: ${s.departmentId} | AuthDepts: ${s.authorizedDepartments?.length || 0} | Perms: ${JSON.stringify(s.dashboardPermissions || [])}`);
    });
    console.log(`Complaints count: total=${complaints.length}, pending=${complaints.filter(c => c.status === "Pending").length}, inProgress=${complaints.filter(c => c.status === "In Progress").length}, resolved=${complaints.filter(c => c.status === "Resolved").length}`);
  }

  console.log("\n=== SECURITY CATEGORY ===");
  const secUsers = await User.find({ $or: [{ role: "SECURITY" }, { dashboardPermissions: "SECURITY" }] }).lean();
  const secIncidents = await SecurityIncident.find().lean();
  console.log(`Security staff: total=${secUsers.length}, active=${secUsers.filter(u => u.isActive).length}`);
  secUsers.forEach(u => console.log(`  - ${u.name} (${u.email}) | Desig: ${u.designation} | Active: ${u.isActive}`));
  console.log(`Security incidents: total=${secIncidents.length}, active alerts=${secIncidents.filter(i => ["REPORTED", "IN_PROGRESS", "ESCALATED"].includes(i.status)).length}`);

  console.log("\n=== ANTI-RAGGING CATEGORY ===");
  const arUsers = await User.find({ $or: [{ role: "ANTI_RAGGING" }, { dashboardPermissions: "ANTI_RAGGING" }] }).lean();
  const arCases = await AntiRaggingCase.find().lean();
  console.log(`Anti-Ragging squad: total=${arUsers.length}, active=${arUsers.filter(u => u.isActive).length}`);
  arUsers.forEach(u => console.log(`  - ${u.name} (${u.email}) | Desig: ${u.designation || u.staffRole} | Active: ${u.isActive}`));
  console.log(`Anti-Ragging cases: total=${arCases.length}`);

  console.log("\n=== ADMIN ROLES (INCHARGE, HEADWARDEN, WARDEN) ===");
  for (const role of ["INCHARGE", "HEADWARDEN", "WARDEN"]) {
    const users = await User.find({ role }).lean();
    console.log(`${role}: total=${users.length}, active=${users.filter(u => u.isActive).length}, inactive=${users.filter(u => !u.isActive).length}`);
    users.forEach(u => console.log(`  - ${u.name} (${u.email}) | Desig: ${u.designation || u.staffRole} | Active: ${u.isActive}`));
  }

  await mongoose.disconnect();
}

check().catch(console.error);
