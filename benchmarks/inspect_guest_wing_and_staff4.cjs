const path = require('path');
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));

async function inspect() {
    await mongoose.connect('mongodb://127.0.0.1:27017/hostelDB');

    console.log("=== 1. INSPECTING SPECIAL GUEST WING MAINTENANCE ===");
    const guestWing = await mongoose.connection.collection('departments').findOne({
        $or: [
            { code: 'UNCONFIGURED_DEPT' },
            { name: /Special Guest Wing/i }
        ]
    });
    console.log("Department Document:", JSON.stringify(guestWing, null, 2));

    if (guestWing) {
        const gwStaff = await mongoose.connection.collection('users').find({
            $or: [
                { departmentId: guestWing._id },
                { authorizedDepartments: guestWing._id },
                { department: guestWing.name }
            ]
        }).toArray();
        console.log(`Staff associated with Special Guest Wing: ${gwStaff.length}`);
        gwStaff.forEach(s => console.log(`  - ${s.email} (${s.name}, ${s.role})`));

        const gwComplaints = await mongoose.connection.collection('complaints').find({
            $or: [
                { departmentId: guestWing._id },
                { department: guestWing.name },
                { assignedDepartment: guestWing.name }
            ]
        }).toArray();
        console.log(`Complaints associated with Special Guest Wing: ${gwComplaints.length}`);
        gwComplaints.forEach(c => console.log(`  - ${c._id} [${c.status}] "${c.title}"`));

        const gwAudit = await mongoose.connection.collection('audits').find({
            $or: [
                { "target.id": guestWing._id.toString() },
                { "target.name": guestWing.name }
            ]
        }).toArray();
        console.log(`Audit logs associated with Special Guest Wing: ${gwAudit.length}`);
    }

    console.log("\n=== 2. INSPECTING STAFF4@TEST.COM ===");
    const staff4 = await mongoose.connection.collection('users').findOne({ email: 'staff4@test.com' });
    console.log("staff4 Document:", JSON.stringify(staff4, null, 2));

    if (staff4) {
        const staff4Complaints = await mongoose.connection.collection('complaints').find({
            $or: [
                { assignedTo: staff4._id },
                { staffId: staff4._id },
                { assignedStaffEmail: staff4.email },
                { studentId: staff4._id }
            ]
        }).toArray();
        console.log(`Complaints assigned to / involving staff4: ${staff4Complaints.length}`);
        staff4Complaints.forEach(c => console.log(`  - ${c._id} [${c.status}] "${c.title}"`));

        const staff4Audit = await mongoose.connection.collection('audits').find({
            $or: [
                { "actor.id": staff4._id.toString() },
                { "actor.email": staff4.email },
                { "target.id": staff4._id.toString() }
            ]
        }).toArray();
        console.log(`Audit logs referencing staff4: ${staff4Audit.length}`);
        staff4Audit.forEach(a => console.log(`  - [${a.action}] ${a.details || a.summary}`));
    }

    process.exit(0);
}

inspect().catch(err => {
    console.error(err);
    process.exit(1);
});
