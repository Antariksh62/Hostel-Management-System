const path = require('path');
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));

async function check() {
    await mongoose.connect('mongodb://127.0.0.1:27017/hostelDB');
    const { User, Student } = require('../backend/models/User');
    const Department = require('../backend/models/Department');

    console.log("=== ROLE ACCOUNTS SUMMARY ===");
    const users = await User.find().select('name email role staffRole designation departmentId dashboardPermissions isActive isHostelResident doorNumber').lean();
    
    const depts = await Department.find().select('_id name code').lean();
    const deptMap = new Map(depts.map(d => [String(d._id), `${d.name} (${d.code})`]));

    const byRole = {};
    for (const u of users) {
        if (!byRole[u.role]) byRole[u.role] = [];
        byRole[u.role].push({
            name: u.name,
            email: u.email,
            designation: u.designation || u.staffRole,
            dept: deptMap.get(String(u.departmentId)) || 'None',
            perms: u.dashboardPermissions || [],
            active: u.isActive,
            isResident: u.isHostelResident,
            room: u.doorNumber
        });
    }

    for (const [r, list] of Object.entries(byRole)) {
        console.log(`\nRole: ${r} (${list.length} accounts)`);
        list.slice(0, 5).forEach(acc => console.log(`  - ${acc.email} | ${acc.name} | Dept: ${acc.dept} | Active: ${acc.active} | Perms: ${acc.perms.join(',')} | Room: ${acc.room || 'N/A'}`));
    }

    await mongoose.disconnect();
}

check().catch(console.error);
