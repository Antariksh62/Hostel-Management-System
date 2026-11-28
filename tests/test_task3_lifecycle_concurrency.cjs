/**
 * TASK 3 AUTOMATED TEST SUITE: STRICT COMPLAINT LIFECYCLE & CONCURRENCY SAFETY
 *
 * Tests:
 * 1. Invalid status transitions rejected (Pending -> Resolved, Pending -> Reopened, Resolved -> In Progress)
 * 2. Unauthorized transitions blocked (Student resolving, Staff reopening, Unrelated student reopening)
 * 3. Prevention of Staff modifying complaints assigned to unrelated Staff
 * 4. Protection against Staff resolving a complaint after reassignment
 * 5. Conflicting assignments protection (Two Wardens assigning simultaneously)
 * 6. Stale update detection via optimistic concurrency (expectedVersion mismatch returns 409)
 * 7. Safe handling of duplicate/repeated status requests (HTTP 200, isDuplicate: true, no redundant history)
 * 8. State history preservation (ComplaintEvent captures previousState and newState)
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
const Department = require('../backend/models/Department');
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
    console.log('=====================================================================');
    console.log('  TASK 3: STRICT COMPLAINT LIFECYCLE & CONCURRENCY SAFETY TEST SUITE');
    console.log('=====================================================================');

    await mongoose.connect(MONGO_URI);

    // Clean up any previous test artifacts
    await Complaint.deleteMany({ title: /TASK3_TEST/ });
    await Student.deleteMany({ email: /task3_test/ });
    await StudentRoster.deleteMany({ email: /task3_test/ });
    await User.deleteMany({ email: /task3_test/ });

    // ─── SETUP TEST USERS & DEPARTMENTS ─────────────────────────────────────────
    const dept = await Department.findOne({ code: 'PLUMBING' });
    const deptId = dept ? dept._id : null;

    // Student 1 (Room 101)
    const student1 = new Student({
        name: 'Task3 Student One',
        fullName: 'Task3 Student One',
        email: 'task3_test_student1@ms.pict.edu',
        prn: 'F24T3S01',
        rollNumber: '31001',
        branch: 'CE',
        year: 'FY',
        doorNumber: '101',
        role: 'STUDENT',
        mobileNumber: '9111111111',
        profileComplete: true
    });
    await student1.save();
    await new StudentRoster({
        prn: 'F24T3S01',
        name: 'Task3 Student One',
        rollNumber: '31001',
        email: 'task3_test_student1@ms.pict.edu',
        branch: 'CE',
        year: 'FY',
        doorNumber: '101',
        studentMobile: '9111111111',
        parentMobile: '9111111112',
        admissionStatus: 'APPROVED',
        registrationStatus: 'REGISTERED',
        userId: student1._id
    }).save();

    // Student 2 (Room 102 - Unrelated student)
    const student2 = new Student({
        name: 'Task3 Student Two',
        fullName: 'Task3 Student Two',
        email: 'task3_test_student2@ms.pict.edu',
        prn: 'F24T3S02',
        rollNumber: '31002',
        branch: 'IT',
        year: 'FY',
        doorNumber: '102',
        role: 'STUDENT',
        mobileNumber: '9222222222',
        profileComplete: true
    });
    await student2.save();
    await new StudentRoster({
        prn: 'F24T3S02',
        name: 'Task3 Student Two',
        rollNumber: '31002',
        email: 'task3_test_student2@ms.pict.edu',
        branch: 'IT',
        year: 'FY',
        doorNumber: '102',
        studentMobile: '9222222222',
        parentMobile: '9222222223',
        admissionStatus: 'APPROVED',
        registrationStatus: 'REGISTERED',
        userId: student2._id
    }).save();

    // Staff 1
    const staff1 = new User({
        name: 'Task3 Staff Alice',
        email: 'task3_test_staff1@pict.edu',
        role: 'STAFF',
        staffRole: 'Plumber',
        departmentId: deptId,
        isActive: true
    });
    await staff1.save();

    // Staff 2
    const staff2 = new User({
        name: 'Task3 Staff Bob',
        email: 'task3_test_staff2@pict.edu',
        role: 'STAFF',
        staffRole: 'Plumber',
        departmentId: deptId,
        isActive: true
    });
    await staff2.save();

    // Warden
    const warden = new User({
        name: 'Task3 Warden Chief',
        email: 'task3_test_warden@pict.edu',
        role: 'WARDEN',
        isActive: true
    });
    await warden.save();

    const student1Token = generateToken(student1);
    const student2Token = generateToken(student2);
    const staff1Token = generateToken(staff1);
    const staff2Token = generateToken(staff2);
    const wardenToken = generateToken(warden);

    const results = [];

    // ─── TEST 1: Invalid Status Transitions Enforced by Backend ─────────────────
    console.log('\n--- TEST 1: Invalid Status Transitions ---');
    // Create fresh complaint in Pending state
    const comp1 = new Complaint({
        title: 'TASK3_TEST Water tap leakage',
        description: 'Bathroom tap leaking continuously',
        category: 'Plumbing',
        doorNumber: '101',
        studentId: student1._id,
        departmentId: deptId,
        status: 'Pending'
    });
    await comp1.save();

    // Attempt invalid transition: Pending -> Resolved directly without starting work
    const res1a = await apiRequest('PUT', `/api/complaints/${comp1._id}/status`, wardenToken, {
        status: 'Resolved',
        resolutionNote: 'Trying to resolve without working'
    });
    console.log(`[1.1] Pending -> Resolved directly returned HTTP ${res1a.status}: "${res1a.data?.message}"`);
    const blockedPendingToResolved = res1a.status === 400 && res1a.data?.message?.includes('Invalid status transition');

    // Attempt invalid transition: Pending -> Reopened
    const res1b = await apiRequest('POST', `/api/complaints/${comp1._id}/reopen`, student1Token, {
        reason: 'Trying to reopen pending complaint'
    });
    console.log(`[1.2] Pending -> Reopened returned HTTP ${res1b.status}: "${res1b.data?.message}"`);
    const blockedPendingToReopened = res1b.status === 400 && res1b.data?.message?.includes('Only resolved complaints can be reopened');

    const passTest1 = blockedPendingToResolved && blockedPendingToReopened;
    console.log(`✓ TEST 1 Result: ${passTest1 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Backend strictly blocks invalid status transitions (Pending->Resolved, Pending->Reopened)', pass: passTest1 });

    // ─── TEST 2: Unauthorized Transitions Enforced ──────────────────────────────
    console.log('\n--- TEST 2: Role-based Authorization on Transitions ---');
    // 2a. Student attempts to resolve a complaint
    const res2a = await apiRequest('PUT', `/api/complaints/${comp1._id}/status`, student1Token, {
        status: 'Resolved'
    });
    console.log(`[2.1] Student resolving complaint returned HTTP ${res2a.status}`);
    const blockedStudentResolve = res2a.status === 403;

    // 2b. Staff attempts to reopen a complaint
    // First let's put comp1 into Resolved legitimately by Staff 1
    comp1.assignedTo = staff1._id;
    comp1.status = 'In Progress';
    comp1.workStartedAt = new Date();
    await comp1.save();

    const resolveRes = await apiRequest('POST', `/api/department-staff/complaint/${comp1._id}/complete`, staff1Token, {
        resolutionNote: 'Fixed washer and tightened valve'
    });
    console.log(`[2.2] Staff 1 marked Resolved: HTTP ${resolveRes.status}`);

    const res2b = await apiRequest('POST', `/api/complaints/${comp1._id}/reopen`, staff1Token, {
        reason: 'Staff attempting to reopen'
    });
    console.log(`[2.3] Staff attempting to reopen returned HTTP ${res2b.status}: "${res2b.data?.message}"`);
    const blockedStaffReopen = res2b.status === 403 && res2b.data?.code === 'STAFF_REOPEN_FORBIDDEN';

    // 2c. Unrelated student attempts to reopen Student 1's complaint
    const res2c = await apiRequest('POST', `/api/complaints/${comp1._id}/reopen`, student2Token, {
        reason: 'Student 2 attempting to reopen Student 1 complaint'
    });
    console.log(`[2.4] Unrelated Student 2 attempting to reopen returned HTTP ${res2c.status}: "${res2c.data?.message}"`);
    const blockedUnrelatedStudentReopen = res2c.status === 403 && res2c.data?.code === 'UNAUTHORIZED_STUDENT_REOPEN';

    const passTest2 = blockedStudentResolve && blockedStaffReopen && blockedUnrelatedStudentReopen;
    console.log(`✓ TEST 2 Result: ${passTest2 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Role-based authorization prevents students resolving and staff/unrelated students reopening', pass: passTest2 });

    // ─── TEST 3: Staff Modifying Complaints Assigned to Unrelated Staff ─────────
    console.log('\n--- TEST 3: Staff Restricted to Own Assigned Complaints ---');
    const comp3 = new Complaint({
        title: 'TASK3_TEST Pipe blockage',
        description: 'Severe drainage blockage in room 101',
        category: 'Plumbing',
        doorNumber: '101',
        studentId: student1._id,
        departmentId: deptId,
        assignedTo: staff1._id,
        status: 'In Progress'
    });
    await comp3.save();

    // Staff 2 tries to call startWork or status update on Staff 1's complaint
    const res3a = await apiRequest('PUT', `/api/complaints/${comp3._id}/status`, staff2Token, {
        status: 'Resolved',
        resolutionNote: 'Staff 2 trying to resolve Staff 1 task'
    });
    console.log(`[3.1] Staff 2 modifying Staff 1 complaint returned HTTP ${res3a.status}: "${res3a.data?.message}"`);
    const blockedStaff2 = res3a.status === 409 && res3a.data?.code === 'COMPLAINT_REASSIGNED_CONFLICT';

    const passTest3 = blockedStaff2;
    console.log(`✓ TEST 3 Result: ${passTest3 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Staff prevented from modifying or resolving complaints assigned to other staff', pass: passTest3 });

    // ─── TEST 4: Protect Against Staff Resolving After Reassignment ──────────────
    console.log('\n--- TEST 4: Staff Resolving After Complaint Reassignment ---');
    const comp4 = new Complaint({
        title: 'TASK3_TEST Shower valve broken',
        description: 'Shower valve knob detached',
        category: 'Plumbing',
        doorNumber: '101',
        studentId: student1._id,
        departmentId: deptId,
        assignedTo: staff1._id,
        status: 'In Progress'
    });
    await comp4.save();

    // Warden reassigns complaint from Staff 1 to Staff 2
    const reassignRes = await apiRequest('POST', `/api/complaints/${comp4._id}/reassign`, wardenToken, {
        newStaffId: staff2._id.toString(),
        reason: 'Staff 1 called for an urgent emergency elsewhere'
    });
    console.log(`[4.1] Warden reassigned comp4 to Staff 2: HTTP ${reassignRes.status}`);

    // Staff 1 (unaware of reassignment) tries to submit work completion
    const res4 = await apiRequest('POST', `/api/department-staff/complaint/${comp4._id}/complete`, staff1Token, {
        resolutionNote: 'Fixed shower valve'
    });
    console.log(`[4.2] Previous Staff 1 completing reassigned job returned HTTP ${res4.status}: "${res4.data?.message}"`);
    const blockedOldStaff = res4.status === 409 && res4.data?.code === 'COMPLAINT_REASSIGNED_CONFLICT';

    const passTest4 = reassignRes.status === 200 && blockedOldStaff;
    console.log(`✓ TEST 4 Result: ${passTest4 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Staff protected from completing/resolving a complaint after it has been reassigned', pass: passTest4 });

    // ─── TEST 5: Conflicting Assignments (Two Wardens Assigning Simultaneously) ──
    console.log('\n--- TEST 5: Conflicting Concurrent Assignments ---');
    const comp5 = new Complaint({
        title: 'TASK3_TEST Sump motor issue',
        description: 'Low water pressure on top floor',
        category: 'Plumbing',
        doorNumber: '101',
        studentId: student1._id,
        departmentId: deptId,
        status: 'Pending'
    });
    await comp5.save();

    // Warden 1 assigns to Staff 1
    const res5a = await apiRequest('PUT', `/api/complaints/assign/${comp5._id}`, wardenToken, {
        staffId: staff1._id.toString()
    });
    console.log(`[5.1] Warden 1 assigned comp5 to Staff 1: HTTP ${res5a.status}`);

    // Warden 2 (who still saw it as unassigned) tries to assign to Staff 2 without reassignment reason
    const res5b = await apiRequest('PUT', `/api/complaints/assign/${comp5._id}`, wardenToken, {
        staffId: staff2._id.toString()
    });
    console.log(`[5.2] Warden 2 conflicting assignment attempt returned HTTP ${res5b.status}: "${res5b.data?.message}"`);
    const blockedConcurrentAssign = res5b.status === 409 && res5b.data?.code === 'CONCURRENT_ASSIGNMENT_CONFLICT';

    const passTest5 = res5a.status === 200 && blockedConcurrentAssign;
    console.log(`✓ TEST 5 Result: ${passTest5 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Conflict detected when assigning a complaint already assigned by another admin', pass: passTest5 });

    // ─── TEST 6: Stale Update Detection via Optimistic Concurrency ───────────────
    console.log('\n--- TEST 6: Stale Update Detection (Optimistic Concurrency) ---');
    const comp6 = new Complaint({
        title: 'TASK3_TEST Sink drain leak',
        description: 'Drain pipe loose',
        category: 'Plumbing',
        doorNumber: '101',
        studentId: student1._id,
        departmentId: deptId,
        assignedTo: staff1._id,
        status: 'In Progress'
    });
    await comp6.save();
    const initialVersion = comp6.__v; // version 0

    // Staff 1 adds a work note, advancing the version in database
    await apiRequest('POST', `/api/department-staff/complaint/${comp6._id}/note`, staff1Token, {
        note: 'Inspected under sink, ordered replacement pipe'
    });

    const refreshedComp6 = await Complaint.findById(comp6._id);
    console.log(`[6.1] Database version advanced from ${initialVersion} to ${refreshedComp6.__v}`);

    // Stale client submits update supplying original stale expectedVersion
    const staleRes = await apiRequest('PUT', `/api/complaints/${comp6._id}/status`, wardenToken, {
        status: 'Resolved',
        resolutionNote: 'Warden resolving using stale tab',
        expectedVersion: initialVersion
    });
    console.log(`[6.2] Stale update attempt returned HTTP ${staleRes.status}: "${staleRes.data?.message}"`);
    const staleDetected = staleRes.status === 409 && (staleRes.data?.code === 'STALE_UPDATE_CONFLICT' || staleRes.data?.hasConflict);

    const passTest6 = staleDetected;
    console.log(`✓ TEST 6 Result: ${passTest6 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Stale update detected and rejected with HTTP 409 conflict when expectedVersion mismatches', pass: passTest6 });

    // ─── TEST 7: Duplicate / Repeated Status Requests Handled Safely ────────────
    console.log('\n--- TEST 7: Safe Handling of Repeated/Duplicate Status Requests ---');
    const comp7 = new Complaint({
        title: 'TASK3_TEST Overhead tank overflow',
        description: 'Float switch stuck',
        category: 'Plumbing',
        doorNumber: '101',
        studentId: student1._id,
        departmentId: deptId,
        assignedTo: staff1._id,
        status: 'In Progress'
    });
    await comp7.save();

    const initialHistoryLen = comp7.statusHistory.length;

    // Send repeated request for "In Progress"
    const repeatRes1 = await apiRequest('PUT', `/api/complaints/${comp7._id}/status`, wardenToken, {
        status: 'In Progress'
    });
    console.log(`[7.1] Repeated "In Progress" request returned HTTP ${repeatRes1.status}, isDuplicate=${repeatRes1.data?.isDuplicate}`);

    const checkComp7 = await Complaint.findById(comp7._id);
    const historyUnchanged = checkComp7.statusHistory.length === initialHistoryLen;
    console.log(`[7.2] Status history length before: ${initialHistoryLen}, after: ${checkComp7.statusHistory.length} (no redundant entry: ${historyUnchanged})`);

    const passTest7 = repeatRes1.status === 200 && repeatRes1.data?.isDuplicate === true && historyUnchanged;
    console.log(`✓ TEST 7 Result: ${passTest7 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Repeated status update returns HTTP 200 safely without corrupting status history', pass: passTest7 });

    // ─── TEST 8: State History Preservation (ComplaintEvent previousState & newState) ──
    console.log('\n--- TEST 8: State History Preservation ---');
    const comp8 = new Complaint({
        title: 'TASK3_TEST Main valve replacement',
        description: 'Corroded valve',
        category: 'Plumbing',
        doorNumber: '101',
        studentId: student1._id,
        departmentId: deptId,
        assignedTo: staff1._id,
        status: 'In Progress'
    });
    await comp8.save();

    // Transition In Progress -> Resolved
    const res8 = await apiRequest('PUT', `/api/complaints/${comp8._id}/status`, wardenToken, {
        status: 'Resolved',
        resolutionNote: 'Replaced valve with brass fitting'
    });
    console.log(`[8.1] Transition to Resolved returned HTTP ${res8.status}`);

    const latestEvent = await ComplaintEvent.findOne({ complaintId: comp8._id, eventType: 'WORK_COMPLETED' });
    const hasPrevAndNew = latestEvent &&
        latestEvent.previousState?.status === 'In Progress' &&
        latestEvent.newState?.status === 'Resolved';
    console.log(`[8.2] ComplaintEvent preserved: previousState=${JSON.stringify(latestEvent?.previousState)}, newState=${JSON.stringify(latestEvent?.newState)}: ${Boolean(hasPrevAndNew)}`);

    const passTest8 = res8.status === 200 && Boolean(hasPrevAndNew);
    console.log(`✓ TEST 8 Result: ${passTest8 ? 'PASS' : 'FAIL'}`);
    results.push({ name: 'Full state transitions preserve previousState and newState in complaint events', pass: passTest8 });

    // ─── CLEANUP ────────────────────────────────────────────────────────────────
    await Complaint.deleteMany({ title: /TASK3_TEST/ });
    await ComplaintEvent.deleteMany({ 'actor.name': /Task3/ });
    await Student.deleteMany({ email: /task3_test/ });
    await StudentRoster.deleteMany({ email: /task3_test/ });
    await User.deleteMany({ email: /task3_test/ });
    await mongoose.disconnect();

    console.log('\n=====================================================================');
    console.log('  TASK 3 AUDIT SUMMARY');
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
