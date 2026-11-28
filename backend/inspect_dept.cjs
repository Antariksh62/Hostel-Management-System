const mongoose = require("mongoose");
require("dotenv").config();

mongoose.connect(process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB").then(async () => {
    const Department = require("./models/Department");
    const depts = await Department.find();
    console.log("--- Departments (" + depts.length + "):");
    depts.forEach(d => console.log(`  _id: ${d._id} | name: ${d.name} | code: ${d.code} | template: ${d.template} | autoAssign: ${d.workloadPolicy?.autoAssignIndividual}`));

    const ComplaintCategory = require("./models/ComplaintCategory");
    const cats = await ComplaintCategory.find().populate("departmentId");
    console.log("\n--- Complaint Categories (" + cats.length + "):");
    cats.forEach(c => console.log(`  name: ${c.name} -> dept: ${c.departmentId?.name} (${c.departmentId?.code})`));

    const { User } = require("./models/User");
    const staff = await User.find({ role: { $in: ["STAFF", "WIFI_INCHARGE"] } });
    console.log("\n--- Staff/Employees (" + staff.length + "):");
    staff.forEach(s => console.log(`  _id: ${s._id} | name: ${s.name} | email: ${s.email} | role: ${s.role} | deptId: ${s.departmentId} | staffRole: ${s.staffRole} | active: ${s.isActive} | perms: ${s.dashboardPermissions}`));

    process.exit(0);
});
