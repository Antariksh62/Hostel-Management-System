const path = require('path');
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));
const bcrypt = require(path.join(__dirname, '../backend/node_modules/bcryptjs'));

async function check() {
    await mongoose.connect('mongodb://127.0.0.1:27017/hostelDB');
    const users = await mongoose.connection.collection('users').find({}).toArray();
    console.log(`Total users: ${users.length}`);

    const candidatePasswords = ['Admin@123', 'admin123', 'password', 'password123', 'Warden@123', 'Staff@123', 'Student@123', '123456'];

    const targetRoles = ['MAIN_ADMIN', 'INCHARGE', 'HEADWARDEN', 'WARDEN', 'STAFF', 'STUDENT', 'SECURITY', 'ANTI_RAGGING'];
    
    for (const u of users) {
        if (!u.email) continue;
        const matched = [];
        for (const p of candidatePasswords) {
            if (u.password && await bcrypt.compare(p, u.password)) {
                matched.push(p);
            }
        }
        if (matched.length > 0) {
            console.log(`[PASS MATCH] ${u.email} (${u.role}) -> ${matched.join(', ')}`);
        } else if (u.email.includes('pict.edu') || u.email.includes('test.com')) {
            console.log(`[NO MATCH] ${u.email} (${u.role})`);
        }
    }
    process.exit(0);
}

check().catch(console.error);
