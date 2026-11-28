/**
 * TASK 4 AUTOMATED TEST SUITE: SECURITY & AUTHORIZATION HARDENING
 *
 * Tests:
 * 1. Horizontal privilege escalation (IDOR): Student blocked from viewing another student's complaint (HTTP 403)
 * 2. Department isolation: Staff blocked from viewing complaints in other departments (HTTP 403)
 * 3. Anti-Ragging confidentiality boundary: Ordinary staff blocked from Anti-Ragging complaints and media (HTTP 403)
 * 4. Account deactivation: Deactivated staff blocked on API (HTTP 403 ACCOUNT_DEACTIVATED) and Socket.IO handshake
 * 5. Student eligibility revocation: Revoked student blocked immediately with HTTP 403 ELIGIBILITY_REVOKED
 * 6. Role tampering: Student blocked from management endpoints (HTTP 403)
 * 7. OTP security: Single-use deletion and max attempt limits enforced
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));
const jwt = require(path.join(__dirname, '../backend/node_modules/jsonwebtoken'));
const bcrypt = require(path.join(__dirname, '../backend/node_modules/bcryptjs'));
const { io: ioClient } = require(path.join(__dirname, '../frontend-react/node_modules/socket.io-client'));

const JWT_SECRET = process.env.JWT_SECRET || 'hostel_pict_jwt_super_secret_2024';
const BASE_URL = 'http://127.0.0.1:5000';
const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/hostelDB';

const Complaint = require('../backend/models/Complaint');
const Department = require('../backend/models/Department');
const { User, Student } = require('../backend/models/User');
const StudentRoster = require('../backend/models/StudentRoster');
const OTP = require('../backend/models/OTP');

function generateToken(user) {
    return jwt.sign(
        { id: (user._id || user.id).toString(), role: user.role, email: user.email },
        JWT_SECRET,
        { expiresIn: '2h' }
    );
}

function apiRequest(method, endpoint, token = null, body = null, extraHeaders = {}) {
    const url = new URL(endpoint, BASE_URL);
    return new Promise((resolve, reject) => {
        const headers = { 'Content-Type': 'application/json', ...extraHeaders };
        if (token) headers['Authorization'] = `Bearer ${token}`;

        const req = http.request(url, { method, headers }, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    const parsed = data ? JSON.parse(data) : {};
                    resolve({ status: res.statusCode, data: parsed, headers: res.headers });
                } catch (e) {
                    resolve({ status: res.statusCode, raw: data, headers: res.headers });
                }
            });
        });
        req.on('error', reject);
        if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
        req.end();
    });
}

async function runTests() {
    console.log('=====================================================================');
    console.log('  TASK 4: SECURITY & AUTHORIZATION HARDENING AUDIT TEST SUITE');
    console.log('=====================================================================');

    await mongoose.connect(MONGO_URI);

    // Clean up test data
    await Complaint.deleteMany({ title: /TASK4_TEST/ });
    await Student.deleteMany({ email: /task4_test/ });
    await StudentRoster.deleteMany({ email: /task4_test/ });
    await User.deleteMany({ email: /task4_test/ });
    await OTP.deleteMany({ email: /task4_test/ });

    // Departments
    let plumbingDept = await Department.findOne({ code: 'PLUMBING' });
    let electricalDept = await Department.findOne({ code: 'ELECTRICAL' });
    let antiRaggingDept = await Department.findOne({ code: 'ANTI_RAGGING' });

    // ─── 1. SETUP USERS ────────────────────────────────────────────────────────
    // Student 1 (Room 101)
    const s1 = new Student({
        name: 'Task4 Student One',
        fullName: 'Task4 Student One',
        email: 'task4_test_s1@ms.pict.edu',
        prn: 'F24T4S01',
        rollNumber: '41001',
        branch: 'CE',
        year: 'FY',
        doorNumber: '101',
        role: 'STUDENT',
        mobileNumber: '9444444441',
        profileComplete: true
    });
    await s1.save();
    await new StudentRoster({
        prn: 'F24T4S01',
        name: 'Task4 Student One',
        rollNumber: '41001',
        email: 'task4_test_s1@ms.pict.edu',
        branch: 'CE',
        year: 'FY',
        doorNumber: '101',
        studentMobile: '9444444441',
        parentMobile: '9444444442',
        admissionStatus: 'APPROVED',
        registrationStatus: 'REGISTERED',
        userId: s1._id
    }).save();

    // Student 2 (Room 102 - Unrelated student)
    const s2 = new Student({
        name: 'Task4 Student Two',
        fullName: 'Task4 Student Two',
        email: 'task4_test_s2@ms.pict.edu',
        prn: 'F24T4S02',
        rollNumber: '41002',
        branch: 'IT',
        year: 'FY',
        doorNumber: '102',
        role: 'STUDENT',
        mobileNumber: '9444444443',
        profileComplete: true
    });
    await s2.save();
    await new StudentRoster({
        prn: 'F24T4S02',
        name: 'Task4 Student Two',
        rollNumber: '41002',
        email: 'task4_test_s2@ms.pict.edu',
        branch: 'IT',
        year: 'FY',
        doorNumber: '102',
        studentMobile: '9444444443',
        parentMobile: '9444444444',
        admissionStatus: 'APPROVED',
        registrationStatus: 'REGISTERED',
        userId: s2._id
    }).save();

    // Staff Plumber
    const staffPlumber = new User({
        name: 'Task4 Plumber Staff',
        email: 'task4_test_plumber@pict.edu',
        role: 'STAFF',
        staffRole: 'Plumber',
        departmentId: plumbingDept?._id,
        isActive: true
    });
    await staffPlumber.save();

    // Staff Electrician
    const staffElectrician = new User({
        name: 'Task4 Electrician Staff',
        email: 'task4_test_electrician@pict.edu',
        role: 'STAFF',
        staffRole: 'Electrician',
        departmentId: electricalDept?._id,
        isActive: true
    });
    await staffElectrician.save();

    // Staff Disabled
    const staffDisabled = new User({
        name: 'Task4 Disabled Staff',
        email: 'task4_test_disabled@pict.edu',
        role: 'STAFF',
        staffRole: 'Carpenter',
        isActive: false // Deactivated
    });
    await staffDisabled.save();

    // Incharge
    const incharge = new User({
        name: 'Task4 Incharge',
        email: 'task4_test_incharge@pict.edu',
        role: 'INCHARGE',
        isActive: true
    });
    await incharge.save();

    const s1Token = generateToken(s1);
    const s2Token = generateToken(s2);
    const plumberToken = generateToken(staffPlumber);
    const electricianToken = generateToken(staffElectrician);
    const disabledToken = generateToken(staffDisabled);
    const inchargeToken = generateToken(incharge);

    const results = [];

    // ─── TEST 1: Horizontal Privilege Escalation (IDOR) ────────────────────────
    console.log('\n--- TEST 1: Horizontal Privilege Escalation (IDOR) ---');
    const comp1 = new Complaint({
        title: 'TASK4_TEST Private complaint for room 101',
        description: 'Room 101 private issue',
        category: 'Plumbing',
        doorNumber: '101',
        studentId: s1._id,
        departmentId: plumbingDept?._id,
        status: 'Pending'
    });
    await comp1.save();

    // Student 2 attempts to fetch Student 1's complaint via GET /api/complaints/:id
    const res1 = await apiRequest('GET', `/api/complaints/${comp1._id}`, s2Token);
    console.log(`[1.1] Student 2 fetching Student 1 complaint returned HTTP ${res1.status}: "${res1.data?.message}"`);
    const passTest1 = res1.status === 403 && res1.data?.code === 'UNAUTHORIZED_STUDENT_ACCESS';
    console.log(`✓ TEST 1 Result: ${passTest1 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Horizontal IDOR blocked: Student cannot view another student complaint', pass: passTest1 });

    // ─── TEST 2: Department Isolation for Staff ────────────────────────────────
    console.log('\n--- TEST 2: Department Isolation for Staff ---');
    // Electrician attempts to view Plumbing complaint
    const res2 = await apiRequest('GET', `/api/complaints/${comp1._id}`, electricianToken);
    console.log(`[2.1] Electrician fetching Plumbing complaint returned HTTP ${res2.status}: "${res2.data?.message}"`);
    const passTest2 = res2.status === 403 && res2.data?.code === 'UNAUTHORIZED_DEPARTMENT_ACCESS';
    console.log(`✓ TEST 2 Result: ${passTest2 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Department isolation enforced: Staff cannot access complaints of other departments', pass: passTest2 });

    // ─── TEST 3: Anti-Ragging Confidentiality Boundary ──────────────────────────
    console.log('\n--- TEST 3: Anti-Ragging Confidentiality Boundary ---');
    // Create confidential anti-ragging media dummy file
    const uploadsDir = path.resolve(__dirname, '../backend/uploads');
    if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
    const dummyMediaName = `task4_antiragging_${Date.now()}.jpg`;
    fs.writeFileSync(path.join(uploadsDir, dummyMediaName), 'DUMMY_CONFIDENTIAL_IMAGE_DATA');

    const compAntiRagging = new Complaint({
        title: 'TASK4_TEST Anti-Ragging incident report',
        description: 'Confidential student report',
        category: 'Anti-Ragging',
        isAntiRagging: true,
        isConfidential: true,
        doorNumber: '101',
        studentId: s1._id,
        departmentId: antiRaggingDept?._id,
        media: [{ url: `/uploads/${dummyMediaName}`, type: 'image' }],
        status: 'Pending'
    });
    await compAntiRagging.save();

    // 3a. Plumber staff attempts to view Anti-Ragging complaint
    const res3a = await apiRequest('GET', `/api/complaints/${compAntiRagging._id}`, plumberToken);
    console.log(`[3.1] Maintenance Staff accessing Anti-Ragging complaint returned HTTP ${res3a.status}: "${res3a.data?.message}"`);
    const blockedStaffAccess = res3a.status === 403 && res3a.data?.code === 'ANTI_RAGGING_CONFIDENTIALITY_BOUNDARY';

    // 3b. Maintenance Staff attempts to fetch protected Anti-Ragging media file
    const res3b = await apiRequest('GET', `/uploads/${dummyMediaName}`, plumberToken);
    console.log(`[3.2] Maintenance Staff accessing confidential media returned HTTP ${res3b.status}: "${res3b.data?.message}"`);
    const blockedMediaAccess = res3b.status === 403 && res3b.data?.code === 'ANTI_RAGGING_CONFIDENTIALITY_BOUNDARY';

    // 3c. Authorized Incharge accesses Anti-Ragging complaint
    const res3c = await apiRequest('GET', `/api/complaints/${compAntiRagging._id}`, inchargeToken);
    console.log(`[3.3] Authorized Incharge accessing Anti-Ragging complaint returned HTTP ${res3c.status}`);
    const allowedIncharge = res3c.status === 200;

    // Clean up dummy media file
    try { fs.unlinkSync(path.join(uploadsDir, dummyMediaName)); } catch (_) {}

    const passTest3 = blockedStaffAccess && blockedMediaAccess && allowedIncharge;
    console.log(`✓ TEST 3 Result: ${passTest3 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Anti-Ragging confidentiality boundary strictly protects complaints and evidence', pass: passTest3 });

    // ─── TEST 4: Account Deactivation & Active Token Invalidation ───────────────
    console.log('\n--- TEST 4: Account Deactivation & Active Token Behavior ---');
    // Disabled staff attempts API call with valid JWT
    const res4a = await apiRequest('GET', '/api/complaints/all', disabledToken);
    console.log(`[4.1] Disabled staff API request returned HTTP ${res4a.status}: "${res4a.data?.message}"`);
    const apiDeactivationBlocked = res4a.status === 403 && res4a.data?.code === 'ACCOUNT_DEACTIVATED';

    // Disabled staff attempts Socket.IO connection
    const socketAuthRejected = await new Promise((resolve) => {
        const client = ioClient(BASE_URL, {
            auth: { token: disabledToken },
            transports: ['websocket'],
            reconnection: false,
            timeout: 3000
        });
        client.on('connect_error', (err) => {
            console.log(`[4.2] Disabled staff Socket.IO connection rejected: "${err.message}"`);
            client.close();
            resolve(err.message.includes('Account deactivated'));
        });
        client.on('connect', () => {
            client.close();
            resolve(false);
        });
    });

    const passTest4 = apiDeactivationBlocked && socketAuthRejected;
    console.log(`✓ TEST 4 Result: ${passTest4 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Deactivated staff token invalidated on API and Socket.IO handshake', pass: passTest4 });

    // ─── TEST 5: Student Eligibility Revocation ─────────────────────────────────
    console.log('\n--- TEST 5: Student Eligibility Revocation ---');
    // Revoke student 1 eligibility on roster
    await StudentRoster.updateOne({ email: s1.email }, { $set: { admissionStatus: 'REVOKED' } });

    const res5 = await apiRequest('GET', '/api/complaints/my-complaints', s1Token);
    console.log(`[5.1] Revoked student request returned HTTP ${res5.status}: "${res5.data?.message}"`);
    const passTest5 = res5.status === 403 && res5.data?.code === 'ELIGIBILITY_REVOKED';

    // Restore for any remaining tests
    await StudentRoster.updateOne({ email: s1.email }, { $set: { admissionStatus: 'APPROVED' } });
    console.log(`✓ TEST 5 Result: ${passTest5 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Student hostel eligibility revocation actively enforced across all routes', pass: passTest5 });

    // ─── TEST 6: Role Tampering & Management Route Protection ───────────────────
    console.log('\n--- TEST 6: Role Tampering & Management Routes ---');
    // Student attempts to call management endpoint (Warden analytics)
    const res6a = await apiRequest('GET', '/api/complaints/analytics', s2Token);
    console.log(`[6.1] Student calling /api/complaints/analytics returned HTTP ${res6a.status}`);
    const studentBlockedFromWarden = res6a.status === 403;

    // Student attempts to call Incharge Staff Management
    const res6b = await apiRequest('GET', '/api/admin/staff', s2Token);
    console.log(`[6.2] Student calling /api/admin/staff returned HTTP ${res6b.status}`);
    const studentBlockedFromAdmin = res6b.status === 403;

    const passTest6 = studentBlockedFromWarden && studentBlockedFromAdmin;
    console.log(`✓ TEST 6 Result: ${passTest6 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Role tampering strictly blocked from privileged management routes', pass: passTest6 });

    // ─── TEST 7: OTP Single-Use & Attempt Limits ────────────────────────────────
    console.log('\n--- TEST 7: OTP Expiry, Single-Use & Attempt Limits ---');
    const otpEmail = 'task4_test_otp_student@ms.pict.edu';
    await StudentRoster.deleteOne({ email: otpEmail });
    await new StudentRoster({
        prn: 'F24T4S99',
        name: 'Task4 OTP Student',
        rollNumber: '49999',
        email: otpEmail,
        branch: 'CE',
        year: 'FY',
        doorNumber: '101',
        studentMobile: '9444444499',
        parentMobile: '9444444498',
        admissionStatus: 'APPROVED',
        registrationStatus: 'REGISTERED'
    }).save();

    // 7a. Send OTP
    const sendRes = await apiRequest('POST', '/api/auth/student/send-otp', null, { email: otpEmail });
    console.log(`[7.1] Send OTP returned HTTP ${sendRes.status}, isRegistered=${sendRes.data?.isRegistered}`);
    const rawOtp = sendRes.data?.devOtp;

    // 7b. Verify once (should succeed)
    const verify1 = await apiRequest('POST', '/api/auth/student/verify-otp', null, { email: otpEmail, otp: rawOtp });
    console.log(`[7.2] First verify returned HTTP ${verify1.status} (token received: ${Boolean(verify1.data?.token)})`);
    const verify1Passed = verify1.status === 200 && Boolean(verify1.data?.token);

    // 7c. Verify same OTP second time (must fail due to single-use deletion)
    const verify2 = await apiRequest('POST', '/api/auth/student/verify-otp', null, { email: otpEmail, otp: rawOtp });
    console.log(`[7.3] Second verify (replay) returned HTTP ${verify2.status}: "${verify2.data?.message}"`);
    const singleUsePassed = verify2.status === 400 && verify2.data?.message?.includes('No OTP found');

    // 7d. Send new OTP and test 5-attempt brute-force limit
    const sendRes2 = await apiRequest('POST', '/api/auth/student/send-otp', null, { email: otpEmail });
    // If cooldown hit, update lastSentAt in DB to simulate expired cooldown
    await OTP.updateOne({ email: otpEmail }, { $set: { lastSentAt: new Date(Date.now() - 70000) } });
    const sendRes3 = await apiRequest('POST', '/api/auth/student/send-otp', null, { email: otpEmail });

    // Submit 5 wrong attempts
    let finalAttemptStatus = 0;
    for (let i = 1; i <= 5; i++) {
        const wrongRes = await apiRequest('POST', '/api/auth/student/verify-otp', null, { email: otpEmail, otp: '000000' });
        finalAttemptStatus = wrongRes.status;
    }
    console.log(`[7.4] 5th incorrect attempt returned HTTP ${finalAttemptStatus} (expected 429)`);
    const maxAttemptsEnforced = finalAttemptStatus === 429;

    const passTest7 = verify1Passed && singleUsePassed && maxAttemptsEnforced;
    console.log(`✓ TEST 7 Result: ${passTest7 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'OTP single-use deletion and 5-attempt brute-force protection enforced', pass: passTest7 });

    // ─── CLEANUP ────────────────────────────────────────────────────────────────
    await Complaint.deleteMany({ title: /TASK4_TEST/ });
    await Student.deleteMany({ email: /task4_test/ });
    await StudentRoster.deleteMany({ email: /task4_test/ });
    await User.deleteMany({ email: /task4_test/ });
    await OTP.deleteMany({ email: /task4_test/ });
    await mongoose.disconnect();

    console.log('\n=====================================================================');
    console.log('  TASK 4 AUDIT SUMMARY');
    console.log('=====================================================================');
    results.forEach((r, idx) => {
        console.log(`[${idx + 1}] ${r.pass ? '✓ PASS' : '✗ FAIL'}: ${r.name}`);
    });

    const allPassed = results.every(r => r.pass);
    console.log(`\nOVERALL STATUS: ${allPassed ? 'ALL TESTS PASSED' : 'SOME TESTS FAILED'}`);
    process.exit(allPassed ? 0 : 1);
}

runTests().catch(err => {
    console.error('Fatal test error:', err);
    process.exit(1);
});
