const mongoose = require("mongoose");
require("dotenv").config();

mongoose.connect(process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB").then(async () => {
    const Department = require("./models/Department");
    const { User } = require("./models/User");

    const codes = ["PLUMBING", "ELECTRICAL", "WORKSHOP", "CLEANING", "SECURITY", "ANTI_RAGGING", "WIFI"];
    for (const code of codes) {
        const d = await Department.findOne({ code });
        if (!d) {
            console.log(`Department ${code}: NOT FOUND in database!`);
            continue;
        }
        const staff = await User.find({
            role: { $in: ["STAFF", "WIFI_INCHARGE"] },
            isActive: true,
            $or: [
                { departmentId: d._id },
                { authorizedDepartments: d._id },
                { dashboardPermissions: d.code },
                { staffRole: new RegExp(d.name, "i") }
            ]
        });
        console.log(`${d.name} (${d.code}) [autoAssign: ${d.workloadPolicy?.autoAssignIndividual}]: ${staff.length} staff -> ${staff.map(s => s.name + ' (' + s.email + ')').join(', ')}`);
    }
    process.exit(0);
});
