const path = require('path');
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));

async function checkRoles() {
    await mongoose.connect('mongodb://127.0.0.1:27017/hostelDB');
    const userCol = mongoose.connection.collection('users');

    const distinctRoles = await userCol.distinct('role');
    console.log("Distinct roles in DB:", distinctRoles);

    const headWardens = await userCol.find({
        $or: [
            { role: /head/i },
            { designation: /head/i },
            { staffRole: /head/i },
            { email: /head/i }
        ]
    }).toArray();
    console.log("\nHead Warden matches:", headWardens.map(u => ({ email: u.email, role: u.role, designation: u.designation, isActive: u.isActive })));

    const secMatches = await userCol.find({
        $or: [
            { role: /sec/i },
            { designation: /sec/i },
            { staffRole: /sec/i },
            { email: /sec/i }
        ]
    }).toArray();
    console.log("\nSecurity matches:", secMatches.map(u => ({ email: u.email, role: u.role, staffRole: u.staffRole, designation: u.designation, isActive: u.isActive })));

    const antiRagging = await userCol.find({
        $or: [
            { email: /antiragging/i },
            { role: /rag/i },
            { designation: /rag/i }
        ]
    }).toArray();
    console.log("\nAnti-Ragging matches:", antiRagging.map(u => ({ email: u.email, role: u.role, staffRole: u.staffRole, designation: u.designation, isActive: u.isActive })));

    process.exit(0);
}

checkRoles().catch(console.error);
