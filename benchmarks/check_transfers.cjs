const path = require("path");
const mongoose = require(path.join(__dirname, "../backend/node_modules/mongoose"));

async function run() {
  await mongoose.connect("mongodb://127.0.0.1:27017/hostelDB");
  const User = mongoose.model("User", new mongoose.Schema({}, { strict: false }));
  const Dept = mongoose.model("Department", new mongoose.Schema({}, { strict: false }));
  const AuditLog = mongoose.model("AuditLog", new mongoose.Schema({}, { strict: false }));

  const staff = await User.find({ role: { $in: ["STAFF", "WIFI_INCHARGE"] } }).lean();
  console.log("Total STAFF users:", staff.length);
  for (const s of staff) {
    const authLen = s.authorizedDepartments ? s.authorizedDepartments.length : 0;
    if (authLen > 1) {
      console.log("Staff with >1 authorizedDepts:", s.name, s.email, "deptId:", s.departmentId, "authDepts:", s.authorizedDepartments);
    }
  }

  const transfers = await AuditLog.find({ action: "STAFF_DEPARTMENT_TRANSFERRED" }).lean();
  console.log("Transfer audit logs found:", transfers.length);
  transfers.forEach(t => console.log("Transfer record:", t.details));

  await mongoose.disconnect();
}

run().catch(console.error);
