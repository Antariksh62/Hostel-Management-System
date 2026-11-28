const bcrypt = require("../backend/node_modules/bcryptjs");
const mongoose = require("../backend/node_modules/mongoose");

(async () => {
    await mongoose.connect("mongodb://127.0.0.1:27017/hostelDB");
    const salt = await bcrypt.genSalt(10);
    const hAdmin = await bcrypt.hash("Admin@Pict2024!", salt);
    const hIncharge = await bcrypt.hash("Admin@123", salt);
    const hSec = await bcrypt.hash("SecurityPass123!", salt);
    const hAr = await bcrypt.hash("AntiRaggingPass123!", salt);
    const hWarden = await bcrypt.hash("Admin@123", salt);
    const hStaff = await bcrypt.hash("Admin@123", salt);

    await mongoose.connection.collection("users").updateOne({ email: "mainadmin@pict.edu" }, { $set: { password: hAdmin, isActive: true } });
    await mongoose.connection.collection("users").updateOne({ email: "incharge@pict.edu" }, { $set: { password: hIncharge, isActive: true } });
    await mongoose.connection.collection("users").updateOne({ email: "security.guard.537540@pict.edu" }, { $set: { password: hSec, isActive: true } });
    await mongoose.connection.collection("users").updateOne({ email: "antiragging.prof.537540@pict.edu" }, { $set: { password: hAr, isActive: true } });
    await mongoose.connection.collection("users").updateOne({ email: "warden@pict.edu" }, { $set: { password: hWarden, isActive: true } });
    await mongoose.connection.collection("users").updateOne({ email: "housekeeping.staff@pict.edu" }, { $set: { password: hStaff, isActive: true } });

    console.log("Successfully updated password hashes for mainadmin, incharge, security, antiragging, and housekeeping.staff.");
    process.exit(0);
})();
