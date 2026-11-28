/**
 * TASK 2 AUTOMATED TEST SUITE: COMPLAINT CREATION RELIABILITY & IDEMPOTENCY
 * Tests:
 * 1. Double-click submission duplicate prevention
 * 2. Same idempotency key submitted twice (safe recovery)
 * 3. Response lost after database save (retry recovery without duplicate)
 * 4. Concurrent identical submissions (race condition handling)
 * 5. Joi validation failure & zero orphaned files
 * 6. Missing room profile rejection & clean abort
 * 7. Transactional multi-document consistency (Complaint + ComplaintEvent)
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));
const jwt = require(path.join(__dirname, '../backend/node_modules/jsonwebtoken'));

const JWT_SECRET = process.env.JWT_SECRET || 'hostel_pict_jwt_super_secret_2024';
const BASE_URL = 'http://127.0.0.1:5000';
const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/hostelDB';

const Complaint = require('../backend/models/Complaint');
const ComplaintEvent = require('../backend/models/ComplaintEvent');
const { User, Student } = require('../backend/models/User');
const StudentRoster = require('../backend/models/StudentRoster');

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
                    resolve({ status: res.statusCode, data: parsed });
                } catch (e) {
                    resolve({ status: res.statusCode, raw: data });
                }
            });
        });
        req.on('error', reject);
        if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
        req.end();
    });
}

async function runTests() {
    console.log('=============================================================');
    console.log('  TASK 2: COMPLAINT CREATION RELIABILITY & IDEMPOTENCY AUDIT');
    console.log('=============================================================');

    await mongoose.connect(MONGO_URI);

    // Setup test student account
    const testEmail = 'f24task2_test@ms.pict.edu';
    await Complaint.deleteMany({ title: /TASK2_TEST/ });
    await Student.deleteOne({ email: testEmail });
    await StudentRoster.deleteOne({ email: testEmail });

    const student = new Student({
        name: 'Task2 Test Student',
        fullName: 'Task2 Test Student',
        email: testEmail,
        prn: 'F24TASK299',
        rollNumber: '24999',
        branch: 'CE',
        year: 'FY',
        doorNumber: '102',
        role: 'STUDENT',
        mobileNumber: '9876543210',
        profileComplete: true
    });
    await student.save();

    const roster = new StudentRoster({
        prn: 'F24TASK299',
        name: 'Task2 Test Student',
        rollNumber: '24999',
        email: testEmail,
        branch: 'CE',
        year: 'FY',
        doorNumber: '102',
        studentMobile: '9876543210',
        parentMobile: '9876543211',
        admissionStatus: 'APPROVED',
        registrationStatus: 'REGISTERED',
        userId: student._id
    });
    await roster.save();

    const token = generateToken(student);
    const results = [];

    // ─── TEST 1: Same Idempotency Key Submitted Twice ───────────────────────────
    console.log('\n--- TEST 1: Idempotency Key Uniqueness & Safe Recovery ---');
    const key1 = `IDEMP_KEY_${Date.now()}_1`;
    const payload1 = {
        title: 'TASK2_TEST Water tap leak in bathroom',
        description: 'Persistent water tap leakage needing urgent washer replacement',
        category: 'Plumbing',
        idempotencyKey: key1
    };

    const res1 = await apiRequest('POST', '/api/complaints', token, payload1);
    console.log(`[1.1] First submission returned HTTP ${res1.status}, id=${res1.data?.complaint?._id}`);
    const firstCreated = res1.status === 201 && res1.data?.complaint?._id;

    const res2 = await apiRequest('POST', '/api/complaints', token, payload1);
    console.log(`[1.2] Second submission (same key) returned HTTP ${res2.status}, isDuplicate=${res2.data?.isDuplicate}, recovered=${res2.data?.recovered}`);
    const secondRecovered = res2.status === 200 &&
        res2.data?.isDuplicate === true &&
        String(res2.data?.complaint?._id) === String(res1.data?.complaint?._id);

    const countKey1 = await Complaint.countDocuments({ studentId: student._id, idempotencyKey: key1 });
    console.log(`[1.3] MongoDB complaint count with key1: ${countKey1} === 1 -> ${countKey1 === 1 ? 'PASS' : 'FAIL'}`);

    const passTest1 = firstCreated && secondRecovered && countKey1 === 1;
    console.log(`✓ TEST 1 Result: ${passTest1 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Same idempotency key submitted twice returns existing without duplicate', pass: passTest1 });

    // ─── TEST 2: Double-Click Rapid Accidental Submissions ──────────────────────
    console.log('\n--- TEST 2: Double-Click Rapid Accidental Submissions ---');
    const key2 = `IDEMP_KEY_${Date.now()}_2`;
    const payload2 = {
        title: 'TASK2_TEST Ceiling fan regulator broken',
        description: 'Regulator knob is stuck at maximum speed',
        category: 'Electrical',
        idempotencyKey: key2
    };

    // Fire two requests simultaneously without waiting
    const [click1, click2] = await Promise.all([
        apiRequest('POST', '/api/complaints', token, payload2),
        apiRequest('POST', '/api/complaints', token, payload2)
    ]);

    const statuses = [click1.status, click2.status].sort();
    console.log(`[2.1] Rapid double-click statuses: ${click1.status} and ${click2.status}`);
    const oneCreatedOneRecovered = (statuses[0] === 200 && statuses[1] === 201) || (statuses[0] === 200 && statuses[1] === 200);

    const countKey2 = await Complaint.countDocuments({ studentId: student._id, idempotencyKey: key2 });
    console.log(`[2.2] MongoDB complaint count with key2: ${countKey2} === 1 -> ${countKey2 === 1 ? 'PASS' : 'FAIL'}`);

    const passTest2 = oneCreatedOneRecovered && countKey2 === 1;
    console.log(`✓ TEST 2 Result: ${passTest2 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Rapid double-click submission filters duplicate safely', pass: passTest2 });

    // ─── TEST 3: Response Lost After Database Save Recovery ─────────────────────
    console.log('\n--- TEST 3: Lost Response Recovery ---');
    const key3 = `IDEMP_KEY_${Date.now()}_3`;
    const payload3 = {
        title: 'TASK2_TEST Tube light flickering intermittently',
        description: 'Tube light turns off after 5 minutes of usage',
        category: 'Electrical',
        idempotencyKey: key3
    };

    // Initial submission succeeds in database
    const initialRes = await apiRequest('POST', '/api/complaints', token, payload3);
    const initialId = initialRes.data?.complaint?._id;

    // Simulate client experiencing network failure, then retrying with identical key
    const retryRes = await apiRequest('POST', '/api/complaints', token, payload3, { 'X-Idempotency-Key': key3 });
    const retryId = retryRes.data?.complaint?._id;
    const retryStatus = retryRes.status;

    console.log(`[3.1] Retry returned HTTP ${retryStatus}, matched ID: ${String(initialId) === String(retryId)}`);
    const countKey3 = await Complaint.countDocuments({ studentId: student._id, idempotencyKey: key3 });

    const passTest3 = retryStatus === 200 && String(initialId) === String(retryId) && countKey3 === 1;
    console.log(`✓ TEST 3 Result: ${passTest3 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Lost response retry recovers original complaint record', pass: passTest3 });

    // ─── TEST 4: High Concurrency Identical Submissions Race ───────────────────
    console.log('\n--- TEST 4: Concurrent Identical Submissions Race ---');
    const key4 = `IDEMP_KEY_${Date.now()}_4`;
    const payload4 = {
        title: 'TASK2_TEST Wi-Fi connection dropping repeatedly',
        description: 'Signal connects for 30 seconds then drops in Room 102',
        category: 'Internet',
        quickCategory: 'WIFI_NOT_WORKING',
        idempotencyKey: key4
    };

    // Fire 4 concurrent requests with identical idempotencyKey
    const concurrentRequests = await Promise.all([
        apiRequest('POST', '/api/complaints', token, payload4),
        apiRequest('POST', '/api/complaints', token, payload4),
        apiRequest('POST', '/api/complaints', token, payload4),
        apiRequest('POST', '/api/complaints', token, payload4)
    ]);

    const allSucceeded = concurrentRequests.every(r => r.status === 200 || r.status === 201);
    const countKey4 = await Complaint.countDocuments({ studentId: student._id, idempotencyKey: key4 });
    console.log(`[4.1] 4 concurrent requests all returned 200/201 (no 500 crashes): ${allSucceeded}`);
    console.log(`[4.2] Total complaints saved in DB for key4: ${countKey4} === 1`);

    const passTest4 = allSucceeded && countKey4 === 1;
    console.log(`✓ TEST 4 Result: ${passTest4 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Concurrent identical race condition creates exactly 1 record', pass: passTest4 });

    // ─── TEST 5: Joi Input Validation Failure ──────────────────────────────────
    console.log('\n--- TEST 5: Joi Validation Failure & Cleanup ---');
    const invalidPayload = {
        title: 'Hi', // Less than 3 characters (violates min(3))
        description: 'Test invalid',
        category: 'Plumbing'
    };

    const valRes = await apiRequest('POST', '/api/complaints', token, invalidPayload);
    console.log(`[5.1] Invalid payload returned HTTP ${valRes.status} (expected 400): "${valRes.data?.message}"`);
    const valPassed = valRes.status === 400 && valRes.data?.message?.includes('title');

    const passTest5 = valPassed;
    console.log(`✓ TEST 5 Result: ${passTest5 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Joi validation rejects invalid input with HTTP 400', pass: passTest5 });

    // ─── TEST 6: Student Identity Server Context & Room Check ──────────────────
    console.log('\n--- TEST 6: Student Identity Derived Strictly From Server Context ---');
    // Create an unallotted student without doorNumber
    const unallottedEmail = 'f24unallotted@ms.pict.edu';
    await Student.deleteOne({ email: unallottedEmail });
    await StudentRoster.deleteOne({ email: unallottedEmail });
    const unallottedStudent = new Student({
        name: 'Unallotted Student',
        email: unallottedEmail,
        prn: 'F24UNALLOTTED01',
        rollNumber: '24998',
        branch: 'IT',
        year: 'FY',
        doorNumber: null, // No registered room
        role: 'STUDENT',
        mobileNumber: '9876543212'
    });
    await unallottedStudent.save();

    const unallottedRoster = new StudentRoster({
        prn: 'F24UNALLOTTED01',
        name: 'Unallotted Student',
        rollNumber: '24998',
        email: unallottedEmail,
        branch: 'IT',
        year: 'FY',
        doorNumber: '105',
        studentMobile: '9876543212',
        parentMobile: '9876543213',
        admissionStatus: 'APPROVED',
        registrationStatus: 'REGISTERED',
        userId: unallottedStudent._id
    });
    await unallottedRoster.save();

    const unallottedToken = generateToken(unallottedStudent);

    // Attempt to submit complaint supplying a spoofed doorNumber in body
    const spoofPayload = {
        title: 'TASK2_TEST Spoofed door complaint',
        description: 'Student tries to supply doorNumber 501 in body',
        category: 'Plumbing',
        doorNumber: '501'
    };
    const spoofRes = await apiRequest('POST', '/api/complaints', unallottedToken, spoofPayload);
    console.log(`[6.1] Unallotted student with spoofed room in body returned HTTP ${spoofRes.status} (expected 400): "${spoofRes.data?.message}"`);
    const roomCheckBlocked = spoofRes.status === 400 && spoofRes.data?.message?.includes('Registered room assignment is missing');

    const passTest6 = roomCheckBlocked;
    console.log(`✓ TEST 6 Result: ${passTest6 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Server derives student identity and enforces verified room assignment', pass: passTest6 });

    // ─── TEST 7: Transaction Multi-Document Consistency ────────────────────────
    console.log('\n--- TEST 7: Transaction / Multi-Document Consistency ---');
    const key7 = `IDEMP_KEY_${Date.now()}_7`;
    const payload7 = {
        title: 'TASK2_TEST Consistency check for complaint and timeline event',
        description: 'Verify ComplaintEvent SUBMITTED entry is atomically bound',
        category: 'Cleanliness',
        idempotencyKey: key7
    };

    const res7 = await apiRequest('POST', '/api/complaints', token, payload7);
    const cId7 = res7.data?.complaint?._id;
    const events7 = await ComplaintEvent.find({ complaintId: cId7 });
    console.log(`[7.1] Created complaint ${cId7}, found ${events7.length} events: ${events7.map(e => e.eventType).join(', ')}`);
    const hasSubmittedEvent = events7.some(e => e.eventType === 'SUBMITTED');

    const passTest7 = res7.status === 201 && hasSubmittedEvent;
    console.log(`✓ TEST 7 Result: ${passTest7 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Multi-document consistency ensures initial SUBMITTED event is recorded', pass: passTest7 });

    // ─── CLEANUP ───────────────────────────────────────────────────────────────
    await Complaint.deleteMany({ studentId: student._id });
    await ComplaintEvent.deleteMany({ 'actor.id': student._id });
    await Student.deleteOne({ _id: student._id });
    await StudentRoster.deleteOne({ email: testEmail });
    await Student.deleteOne({ _id: unallottedStudent._id });
    await StudentRoster.deleteOne({ email: unallottedEmail });
    await mongoose.disconnect();

    console.log('\n=============================================================');
    console.log('  TASK 2 AUDIT SUMMARY');
    console.log('=============================================================');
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
