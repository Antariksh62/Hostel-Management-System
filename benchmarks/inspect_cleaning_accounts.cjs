const path = require('path');
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));

async function inspect() {
    await mongoose.connect('mongodb://127.0.0.1:27017/hostelDB');
    const users = await mongoose.connection.collection('users').find({
        $or: [
            { email: /cleaning/i },
            { email: /housekeeping/i },
            { email: 'staff4@test.com' },
            { designation: /cleaning/i },
            { designation: /housekeeping/i }
        ]
    }).toArray();
    console.log("Cleaning / Housekeeping Accounts Found:", users.length);
    for (const u of users) {
        console.log({
            _id: u._id,
            name: u.name,
            email: u.email,
            role: u.role,
            isActive: u.isActive,
            department: u.department,
            departmentId: u.departmentId,
            authorizedDepartments: u.authorizedDepartments,
            dashboardPermissions: u.dashboardPermissions,
            designation: u.designation
        });
    }

    // Also check departments collection for Cleaning / Housekeeping
    const depts = await mongoose.connection.collection('departments').find({
        $or: [
            { name: /clean/i },
            { name: /housekeeping/i },
            { type: /clean/i }
        ]
    }).toArray();
    console.log("\nCleaning Departments Found:", depts.length);
    for (const d of depts) {
        console.log({
            _id: d._id,
            name: d.name,
            type: d.type,
            isActive: d.isActive,
            activeStaffCount: d.activeStaffCount,
            handledCategories: d.handledCategories
        });
    }

    process.exit(0);
}

inspect().catch(err => {
    console.error(err);
    process.exit(1);
});
