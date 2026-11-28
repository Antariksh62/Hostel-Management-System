const path = require('path');
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));

const CANONICAL_IDS = [
    '6ae6fdb559b04e4fca116c7c', // Plumbing
    '6ae6fdb559b04e4fca116c8c', // Electrical
    '6ae6fdb559b04e4fca116c9b', // Workshop
    '6ae6fdb559b04e4fca116caa', // Cleaning
    '6ae6fdb559b04e4fca116cb6', // Wi-Fi
    '6ae6fde259b04e4fca116d30', // Security
    '6ae6fde259b04e4fca116d38', // Anti-Ragging
];

async function performCleanup() {
    await mongoose.connect('mongodb://127.0.0.1:27017/hostelDB');
    console.log("Connected to MongoDB at hostelDB\n");

    const deptCol = mongoose.connection.collection('departments');
    const userCol = mongoose.connection.collection('users');
    const complaintCol = mongoose.connection.collection('complaints');

    // 1. BEFORE STATE
    console.log("=== 1. PRE-CLEANUP DEPARTMENT AUDIT ===");
    const allDeptsBefore = await deptCol.find({}).toArray();
    const activeDeptsBefore = allDeptsBefore.filter(d => d.isActive !== false);
    const inactiveDeptsBefore = allDeptsBefore.filter(d => d.isActive === false);
    const canonicalBefore = allDeptsBefore.filter(d => CANONICAL_IDS.includes(d._id.toString()));
    const nonCanonicalBefore = allDeptsBefore.filter(d => !CANONICAL_IDS.includes(d._id.toString()));

    console.log(`Total departments in DB: ${allDeptsBefore.length}`);
    console.log(`Active departments before: ${activeDeptsBefore.length}`);
    console.log(`Inactive departments before: ${inactiveDeptsBefore.length}`);
    console.log(`Canonical departments before: ${canonicalBefore.length} (all active: ${canonicalBefore.every(d => d.isActive !== false)})`);
    console.log(`Non-canonical departments before: ${nonCanonicalBefore.length}`);

    // Verify non-canonical classifications
    for (const d of nonCanonicalBefore) {
        console.log(`  - [${d._id}] ${d.code} | "${d.name}" (isActive: ${d.isActive}, isSynthetic: ${d.isSynthetic})`);
    }

    // 2. SOFT-DEACTIVATE NON-CANONICAL DEPARTMENTS
    console.log("\n=== 2. SOFT-DEACTIVATING NON-CANONICAL DEPARTMENTS ===");
    const nonCanonicalIds = nonCanonicalBefore.map(d => d._id);
    const deptUpdateRes = await deptCol.updateMany(
        { _id: { $in: nonCanonicalIds } },
        { $set: { isActive: false, isSynthetic: true } }
    );
    console.log(`Soft-deactivated ${deptUpdateRes.modifiedCount} non-canonical departments (matched ${deptUpdateRes.matchedCount}).`);

    // Ensure all 7 canonical departments are strictly isActive: true, isSynthetic: false
    const canonicalObjectIds = CANONICAL_IDS.map(id => new mongoose.Types.ObjectId(id));
    const canonicalUpdateRes = await deptCol.updateMany(
        { _id: { $in: canonicalObjectIds } },
        { $set: { isActive: true, isSynthetic: false } }
    );
    console.log(`Verified/ensured ${canonicalUpdateRes.matchedCount} canonical departments active.`);

    // 3. STAFF ACCOUNT HYGIENE (staff4@test.com)
    console.log("\n=== 3. STAFF ACCOUNT HYGIENE (staff4@test.com) ===");
    const staff4Before = await userCol.findOne({ email: 'staff4@test.com' });
    if (staff4Before) {
        console.log(`Found staff4@test.com: ID=${staff4Before._id}, role=${staff4Before.role}, isActive=${staff4Before.isActive}`);
        const staff4UpdateRes = await userCol.updateOne(
            { _id: staff4Before._id },
            { $set: { isActive: false, role: 'STAFF' } }
        );
        console.log(`Soft-deactivated staff4@test.com (modified: ${staff4UpdateRes.modifiedCount}).`);
    } else {
        console.log("staff4@test.com not found in users collection.");
    }

    // 4. VERIFY CANONICAL CLEANING STAFF
    console.log("\n=== 4. CANONICAL CLEANING STAFF VERIFICATION ===");
    const cleaningStaff = await userCol.findOne({ email: 'housekeeping.staff@pict.edu' });
    if (cleaningStaff) {
        console.log(`Found canonical cleaning staff: ID=${cleaningStaff._id}`);
        console.log(`Name: ${cleaningStaff.name}`);
        console.log(`Email: ${cleaningStaff.email}`);
        console.log(`Role: ${cleaningStaff.role}`);
        console.log(`Staff Role / Designation: ${cleaningStaff.staffRole || cleaningStaff.designation}`);
        console.log(`Department: ${cleaningStaff.department || cleaningStaff.departmentId}`);
        console.log(`Active Status: ${cleaningStaff.isActive !== false ? 'ACTIVE' : 'INACTIVE'}`);
        // Ensure active
        if (cleaningStaff.isActive === false) {
            await userCol.updateOne({ _id: cleaningStaff._id }, { $set: { isActive: true } });
            console.log("Reactivated housekeeping.staff@pict.edu.");
        }
    } else {
        console.error("CRITICAL: housekeeping.staff@pict.edu not found!");
    }

    // 5. CROSS-ROLE HYGIENE AUDIT
    console.log("\n=== 5. CROSS-ROLE OPERATIONAL ACCOUNT AUDIT ===");
    const roleChecks = [
        { role: 'MAIN_ADMIN', label: 'Main Admin' },
        { role: 'INCHARGE', label: 'Hostel Incharge' },
        { role: 'HEAD_WARDEN', label: 'Head Warden' },
        { role: 'WARDEN', label: 'Warden' },
        { role: 'STAFF', staffRole: 'Electrician', label: 'Electrician' },
        { role: 'STAFF', staffRole: 'Plumber', label: 'Plumber' },
        { role: 'STAFF', staffRole: 'Carpenter', label: 'Workshop / Carpenter' },
        { role: 'STAFF', email: 'housekeeping.staff@pict.edu', label: 'Cleaning Staff' },
        { role: 'SECURITY', label: 'Security' },
        { role: 'STUDENT', label: 'Student Resident' },
    ];

    for (const check of roleChecks) {
        const query = { role: check.role, isActive: { $ne: false } };
        if (check.staffRole) query.$or = [{ staffRole: check.staffRole }, { designation: check.staffRole }];
        if (check.email) query.email = check.email;
        const count = await userCol.countDocuments(query);
        const sample = await userCol.findOne(query);
        console.log(`[${check.label}] Active accounts: ${count} (Sample: ${sample ? sample.email : 'NONE'})`);
    }

    // 6. AFTER STATE VERIFICATION
    console.log("\n=== 6. POST-CLEANUP DEPARTMENT INVENTORY ===");
    const allDeptsAfter = await deptCol.find({}).toArray();
    const activeDeptsAfter = allDeptsAfter.filter(d => d.isActive === true);
    const inactiveDeptsAfter = allDeptsAfter.filter(d => d.isActive === false);

    console.log(`Total departments in DB: ${allDeptsAfter.length} (Expected: 43 - ZERO physically deleted)`);
    console.log(`Active departments after: ${activeDeptsAfter.length} (Expected: Exactly 7 canonical)`);
    console.log(`Inactive departments after: ${inactiveDeptsAfter.length} (Expected: Exactly 36)`);

    console.log("\nActive Operational Departments List:");
    activeDeptsAfter.forEach((d, idx) => {
        console.log(`  ${idx + 1}. [${d._id}] ${d.code.padEnd(15)} | ${d.name.padEnd(15)} | isSynthetic: ${d.isSynthetic}`);
    });

    // Check complaint foreign keys preservation
    const totalComplaints = await complaintCol.countDocuments({});
    const complaintsWithDept = await complaintCol.countDocuments({ departmentId: { $exists: true, $ne: null } });
    console.log(`\nTotal complaints in DB: ${totalComplaints}`);
    console.log(`Complaints with preserved department foreign key: ${complaintsWithDept}`);

    console.log("\nDepartment cleanup & hygiene completed successfully!");
    process.exit(0);
}

performCleanup().catch(err => {
    console.error("Cleanup error:", err);
    process.exit(1);
});
