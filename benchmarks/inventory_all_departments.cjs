const path = require('path');
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));

async function inventory() {
    await mongoose.connect('mongodb://127.0.0.1:27017/hostelDB');
    const depts = await mongoose.connection.collection('departments').find({}).toArray();
    console.log(`Total Department Records in MongoDB: ${depts.length}\n`);

    const results = [];
    for (const d of depts) {
        const id = d._id;
        // Count staff with this departmentId or department string
        const staffCount = await mongoose.connection.collection('users').countDocuments({
            $or: [
                { departmentId: id },
                { authorizedDepartments: id },
                { department: d.name },
                { department: d.type }
            ]
        });

        // Count complaints with this department
        const complaintCount = await mongoose.connection.collection('complaints').countDocuments({
            $or: [
                { departmentId: id },
                { department: d.name },
                { department: d.type },
                { assignedDepartment: d.name }
            ]
        });

        results.push({
            _id: id.toString(),
            name: d.name,
            code: d.code || d.type || 'N/A',
            type: d.type,
            isActive: d.isActive,
            isOperational: d.isOperational,
            isSynthetic: d.isSynthetic || d.name?.includes('QA') || d.name?.includes('Automated') || d.code?.startsWith('QA_') || d.name?.includes('Carpentry & Woodwork 69936') || false,
            handledCategories: d.handledCategories || [],
            activeStaffCountFromDoc: d.activeStaffCount,
            actualAssociatedStaff: staffCount,
            associatedComplaints: complaintCount,
            createdAt: d.createdAt
        });
    }

    console.log(JSON.stringify(results, null, 2));
    process.exit(0);
}

inventory().catch(err => {
    console.error(err);
    process.exit(1);
});
