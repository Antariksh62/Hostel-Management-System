const path = require('path');
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));

async function inspectSynthetic() {
    await mongoose.connect('mongodb://127.0.0.1:27017/hostelDB');

    const canonicalIds = [
        '6ae6fdb559b04e4fca116c7c', // Plumbing
        '6ae6fdb559b04e4fca116c8c', // Electrical
        '6ae6fdb559b04e4fca116c9b', // Workshop
        '6ae6fdb559b04e4fca116caa', // Cleaning
        '6ae6fdb559b04e4fca116cb6', // Wi-Fi
        '6ae6fde259b04e4fca116d30', // Security
        '6ae6fde259b04e4fca116d38', // Anti-Ragging
    ];

    const allDepts = await mongoose.connection.collection('departments').find({}).toArray();
    console.log(`Total departments in DB: ${allDepts.length}`);

    const nonCanonical = allDepts.filter(d => !canonicalIds.includes(d._id.toString()));
    console.log(`Non-canonical departments to verify: ${nonCanonical.length}`);

    let totalStaffLinked = 0;
    let totalComplaintsLinked = 0;
    const syntheticList = [];

    for (const d of nonCanonical) {
        const staff = await mongoose.connection.collection('users').find({
            $or: [
                { departmentId: d._id },
                { authorizedDepartments: d._id },
                { department: d.name }
            ]
        }).toArray();

        const complaints = await mongoose.connection.collection('complaints').find({
            $or: [
                { departmentId: d._id },
                { department: d.name },
                { assignedDepartment: d.name }
            ]
        }).toArray();

        totalStaffLinked += staff.length;
        totalComplaintsLinked += complaints.length;

        syntheticList.push({
            id: d._id.toString(),
            name: d.name,
            code: d.code,
            isActive: d.isActive,
            isSynthetic: d.isSynthetic,
            staffCount: staff.length,
            complaintCount: complaints.length,
            staffEmails: staff.map(s => s.email)
        });
    }

    console.log(`Summary:`);
    console.log(`- Total non-canonical depts: ${nonCanonical.length}`);
    console.log(`- Total staff linked across all non-canonical depts: ${totalStaffLinked}`);
    console.log(`- Total complaints linked across all non-canonical depts: ${totalComplaintsLinked}`);

    // Show depts that have staff or complaints
    const withRefs = syntheticList.filter(s => s.staffCount > 0 || s.complaintCount > 0);
    console.log(`\nNon-canonical depts with staff or complaints (${withRefs.length}):`);
    withRefs.forEach(w => {
        console.log(`  - [${w.code}] ${w.name}: ${w.staffCount} staff (${w.staffEmails.join(', ')}), ${w.complaintCount} complaints`);
    });

    process.exit(0);
}

inspectSynthetic().catch(err => {
    console.error(err);
    process.exit(1);
});
