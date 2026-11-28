/**
 * TASK 6 AUTOMATED TEST SUITE: CONFIGURABLE DEPARTMENTS, STAFF ACCOUNTS & COMPLAINT ROUTING
 *
 * Tests:
 * 1. Dynamic department creation & configuration (Main Admin)
 * 2. Custom category-to-department mapping
 * 3. Staff creation, assignment & department association
 * 4. Dynamic student submission & routing to department queue (assignedTo: null)
 * 5. Department isolation & staff queue access controls
 * 6. Manual individual staff assignment by Warden
 * 7. Department deactivation & explicit handling of unresolved assignments
 * 8. Rejection of assignments to deactivated staff members
 * 9. Explicit staff reassignment with full audit history preservation
 */

const path = require('path');
const http = require('http');
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));
const jwt = require(path.join(__dirname, '../backend/node_modules/jsonwebtoken'));

const JWT_SECRET = process.env.JWT_SECRET || 'hostel_pict_jwt_super_secret_2024';
const BASE_URL = 'http://127.0.0.1:5000';
const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/hostelDB';

const Department = require('../backend/models/Department');
const ComplaintCategory = require('../backend/models/ComplaintCategory');
const Complaint = require('../backend/models/Complaint');
const ComplaintEvent = require('../backend/models/ComplaintEvent');
const { User, Student, Staff } = require('../backend/models/User');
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
    console.log('  TASK 6: CONFIGURABLE DEPARTMENTS, STAFF & ROUTING TEST SUITE');
    console.log('=====================================================================');

    await mongoose.connect(MONGO_URI);
    let passed = 0;
    let failed = 0;

    const suffix = Date.now();
    const adminEmail = `t6_admin_${suffix}@ms.pict.edu`;
    const wardenEmail = `t6_warden_${suffix}@ms.pict.edu`;
    const studentEmail = `t6_student_${suffix}@ms.pict.edu`;
    const plumberEmail = `t6_plumber_${suffix}@ms.pict.edu`;

    // Fixture Users
    const adminUser = await User.create({
        name: 'Task6 Main Admin',
        email: adminEmail,
        role: 'MAIN_ADMIN',
        isActive: true
    });

    const wardenUser = await User.create({
        name: 'Task6 Warden',
        email: wardenEmail,
        role: 'WARDEN',
        isActive: true
    });

    await StudentRoster.create({
        prn: `PRN_T6_${suffix}`,
        name: 'Task6 Student',
        fullName: 'Task6 Student',
        email: studentEmail,
        rollNumber: `R_${suffix.toString().slice(-4)}`,
        branch: 'CE',
        year: 'FY',
        roomNumber: '102',
        doorNumber: '102',
        floor: 1,
        studentMobile: '9777777771',
        parentMobile: '9777777772',
        admissionStatus: 'APPROVED'
    });

    const studentUser = await Student.create({
        name: 'Task6 Student',
        fullName: 'Task6 Student',
        email: studentEmail,
        prn: `PRN_T6_${suffix}`,
        rollNumber: `R_${suffix.toString().slice(-4)}`,
        branch: 'CE',
        year: 'FY',
        role: 'STUDENT',
        doorNumber: '102',
        mobileNumber: '9777777771',
        profileComplete: true,
        isActive: true
    });

    let plumbingDept = await Department.findOne({ code: 'PLUMBING' });
    if (!plumbingDept) {
        plumbingDept = await Department.create({ name: 'Plumbing', code: 'PLUMBING', isActive: true });
    }

    const plumberUser = await User.create({
        name: 'Task6 Plumber',
        email: plumberEmail,
        role: 'STAFF',
        staffRole: 'Plumber',
        departmentId: plumbingDept._id,
        isActive: true
    });

    const adminToken = generateToken(adminUser);
    const wardenToken = generateToken(wardenUser);
    const studentToken = generateToken(studentUser);
    const plumberToken = generateToken(plumberUser);

    let createdDeptId = null;
    let createdStaffUser = null;
    let createdStaffToken = null;
    let createdComplaintId = null;

    // ─── TEST 1: Main Admin Configures New Department ──────────────────────────
    console.log('\n--- TEST 1: Configurable Department Creation (Main Admin) ---');
    try {
        const deptCode = `HVAC_${suffix.toString().slice(-4)}`;
        const deptName = `Air Conditioning & Climate ${suffix.toString().slice(-4)}`;

        const createDeptRes = await apiRequest('POST', '/api/admin/departments', adminToken, {
            name: deptName,
            code: deptCode,
            description: 'Maintains air conditioners, ventilation and climate units',
            complaintCategories: ['AC Cooling Failure', 'Ventilation Leak'],
            modules: ['assigned_work', 'work_history']
        });

        if (createDeptRes.status === 201 && createDeptRes.data?.department?._id) {
            createdDeptId = createDeptRes.data.department._id;
            console.log(`✅ Passed: Department '${deptName}' created successfully with code '${deptCode}' (ID: ${createdDeptId})`);
            passed++;
        } else {
            console.error(`❌ Failed: Status ${createDeptRes.status}, data:`, createDeptRes.data);
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 1 Exception:', err.message);
        failed++;
    }

    // ─── TEST 2: Complaint Category Mapping to Department ─────────────────────
    console.log('\n--- TEST 2: Category-to-Department Mapping Verification ---');
    try {
        // Verify ComplaintCategory records were automatically generated or mapped
        const catDoc = await ComplaintCategory.findOne({
            departmentId: createdDeptId,
            name: 'AC Cooling Failure',
            isActive: true
        });

        // Also create a standalone category via admin API
        const createCatRes = await apiRequest('POST', '/api/admin/categories', adminToken, {
            name: `HVAC Filter Replacement ${suffix.toString().slice(-4)}`,
            departmentId: createdDeptId,
            description: 'Routine AC filter cleaning and replacements',
            defaultPriority: 'Low',
            routingKeywords: ['filter', 'ac dust']
        });

        if (catDoc && createCatRes.status === 201) {
            console.log(`✅ Passed: Category '${catDoc.name}' correctly mapped to department ${catDoc.departmentId}`);
            passed++;
        } else {
            console.error('❌ Failed: Category mapping failed:', { catDoc, createCatStatus: createCatRes.status });
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 2 Exception:', err.message);
        failed++;
    }

    // ─── TEST 3: Add Staff Member & Assign to Department ──────────────────────
    console.log('\n--- TEST 3: Staff Member Creation & Department Assignment ---');
    try {
        const staffEmail = `hvac_tech_${suffix}@pict.edu`;
        const createStaffRes = await apiRequest('POST', '/api/admin/staff', adminToken, {
            name: 'HVAC Specialist One',
            email: staffEmail,
            password: 'Password@123',
            role: 'STAFF',
            designation: 'HVAC Senior Technician',
            departmentId: createdDeptId,
            employeeId: `EMP_HVAC_${suffix.toString().slice(-4)}`,
            phoneNumber: '9888888888'
        });

        if (createStaffRes.status === 201 && createStaffRes.data?.staff?.id) {
            const staffId = createStaffRes.data.staff.id;
            createdStaffUser = await User.findById(staffId);
            createdStaffToken = generateToken(createdStaffUser);
            console.log(`✅ Passed: Staff member '${createdStaffUser.name}' added and assigned to department ${createdDeptId}`);
            passed++;
        } else {
            console.error(`❌ Failed: Status ${createStaffRes.status}, data:`, createStaffRes.data);
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 3 Exception:', err.message);
        failed++;
    }

    // ─── TEST 4: Student Complaint Submission & Queue Routing ─────────────────
    console.log('\n--- TEST 4: Student Submission & Dynamic Queue Routing (assignedTo: null) ---');
    try {
        // Student submits without specifying any employee
        const createComplaintRes = await apiRequest('POST', '/api/complaints', studentToken, {
            title: 'AC unit leaking water rapidly',
            description: 'Water dripping directly on desk from the ceiling AC unit in room 102',
            category: 'AC Cooling Failure',
            doorNumber: '102',
            idempotencyKey: `t6-submit-${suffix}`
        });

        const complaint = await Complaint.findById(createComplaintRes.data?.complaint?._id);
        createdComplaintId = complaint?._id;

        if (
            createComplaintRes.status === 201 &&
            complaint &&
            String(complaint.departmentId) === String(createdDeptId) &&
            complaint.assignedTo === null &&
            complaint.lifecycleState === 'ROUTED' &&
            complaint.status === 'Pending'
        ) {
            console.log(`✅ Passed: Complaint derived target department ${complaint.departmentId}, assignedTo is null (unassigned department queue).`);
            passed++;
        } else {
            console.error(`❌ Failed: Incorrect routing or assignment:`, {
                status: createComplaintRes.status,
                dept: complaint?.departmentId,
                assignedTo: complaint?.assignedTo,
                lifecycle: complaint?.lifecycleState
            });
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 4 Exception:', err.message);
        failed++;
    }

    // ─── TEST 5: Department Queue Access & Isolation ──────────────────────────
    console.log('\n--- TEST 5: Department Queue Access & Department Isolation ---');
    try {
        // 5.1: HVAC staff can view unassigned complaints in their own department queue
        const hvacQueueRes = await apiRequest('GET', '/api/staff/department-complaints?scope=unassigned', createdStaffToken);
        const hvacComplaints = hvacQueueRes.data?.complaints || [];
        const canSeeMyDeptQueue = hvacComplaints.some(c => String(c.id || c._id) === String(createdComplaintId));

        // 5.2: Unrelated staff (Plumber) attempting to access HVAC complaint directly is blocked with HTTP 403
        const plumberDirectRes = await apiRequest('GET', `/api/complaints/${createdComplaintId}`, plumberToken);

        if (canSeeMyDeptQueue && plumberDirectRes.status === 403) {
            console.log(`✅ Passed: HVAC staff sees complaint in department unassigned queue; Plumber blocked with HTTP 403 (Department Isolation).`);
            passed++;
        } else {
            console.error(`❌ Failed: canSeeMyDeptQueue=${canSeeMyDeptQueue}, plumberDirectRes=${plumberDirectRes.status}`);
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 5 Exception:', err.message);
        failed++;
    }

    // ─── TEST 6: Warden Manual Individual Staff Assignment ────────────────────
    console.log('\n--- TEST 6: Warden Manual Staff Assignment from Department Queue ---');
    try {
        const assignRes = await apiRequest('PATCH', `/api/complaints/${createdComplaintId}/assign`, wardenToken, {
            staffId: createdStaffUser._id.toString(),
            reason: 'Assigned to on-duty HVAC technician'
        });

        const updatedComp = await Complaint.findById(createdComplaintId);

        if (
            assignRes.status === 200 &&
            updatedComp &&
            String(updatedComp.assignedTo) === String(createdStaffUser._id) &&
            updatedComp.lifecycleState === 'ASSIGNED'
        ) {
            console.log(`✅ Passed: Warden assigned complaint to staff '${createdStaffUser.name}'. Lifecycle state: ASSIGNED.`);
            passed++;
        } else {
            console.error(`❌ Failed: Status ${assignRes.status}, assignedTo=${updatedComp?.assignedTo}`);
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 6 Exception:', err.message);
        failed++;
    }

    // ─── TEST 7: Department Deactivation & Unresolved Complaint Handling ──────
    console.log('\n--- TEST 7: Department Deactivation & Historical Integrity ---');
    try {
        // Deactivate department
        const deactRes = await apiRequest('PATCH', `/api/admin/departments/${createdDeptId}`, adminToken, {
            isActive: false
        });

        const updatedDept = await Department.findById(createdDeptId);
        const mappedCategories = await ComplaintCategory.find({ departmentId: createdDeptId });
        const allCategoriesInactive = mappedCategories.every(c => c.isActive === false);

        // Open complaint was unresolved -> should have been moved to Management Review Queue
        const unresComp = await Complaint.findById(createdComplaintId);

        if (
            deactRes.status === 200 &&
            updatedDept.isActive === false &&
            allCategoriesInactive &&
            unresComp.departmentId === null &&
            unresComp.lifecycleState === 'SUBMITTED'
        ) {
            console.log(`✅ Passed: Department deactivated; categories deactivated; open complaint safely moved to Management Review Queue.`);
            passed++;
        } else {
            console.error(`❌ Failed: deactRes=${deactRes.status}, deptActive=${updatedDept?.isActive}, compDept=${unresComp?.departmentId}`);
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 7 Exception:', err.message);
        failed++;
    }

    // ─── TEST 8: Disabled Staff Cannot Receive New Assignments ────────────────
    console.log('\n--- TEST 8: Disabled Staff Rejection on New Assignments ---');
    try {
        // Deactivate the HVAC staff member
        const deactStaffRes = await apiRequest('POST', `/api/admin/staff/${createdStaffUser._id}/deactivate`, adminToken, {
            reason: 'Staff left the institution'
        });

        // Create a new complaint in Plumbing
        const plumbComplaintRes = await apiRequest('POST', '/api/complaints', studentToken, {
            title: 'Showerhead leaking in room 102',
            description: 'Water spraying everywhere',
            category: 'Plumbing',
            doorNumber: '102',
            idempotencyKey: `t6-disabled-test-${suffix}`
        });

        const plumbCompId = plumbComplaintRes.data?.complaint?._id;

        // Attempt to assign to the deactivated HVAC staff member
        const illegalAssignRes = await apiRequest('PATCH', `/api/complaints/${plumbCompId}/assign`, wardenToken, {
            staffId: createdStaffUser._id.toString()
        });

        if (deactStaffRes.status === 200 && illegalAssignRes.status === 400) {
            console.log(`✅ Passed: Attempt to assign complaint to deactivated staff member rejected with HTTP 400: "${illegalAssignRes.data?.message}"`);
            passed++;
        } else {
            console.error(`❌ Failed: Expected 400, got ${illegalAssignRes.status}:`, illegalAssignRes.data);
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 8 Exception:', err.message);
        failed++;
    }

    // ─── TEST 9: Staff Reassignment with Audit History ────────────────────────
    console.log('\n--- TEST 9: Staff Reassignment with Reason & History Preservation ---');
    try {
        // Create another active staff member in Plumbing
        const plumber2User = await User.create({
            name: 'Task6 Plumber Two',
            email: `plumber2_${suffix}@pict.edu`,
            role: 'STAFF',
            staffRole: 'Plumber',
            departmentId: plumbingDept._id,
            isActive: true
        });

        // Create complaint in Plumbing
        const compRes = await apiRequest('POST', '/api/complaints', studentToken, {
            title: 'Washroom tap loose',
            description: 'Tap spins freely without stopping water',
            category: 'Plumbing',
            doorNumber: '102',
            idempotencyKey: `t6-reassign-${suffix}`
        });
        const compId = compRes.data?.complaint?._id;

        // 1. Assign to Plumber 1
        await apiRequest('PATCH', `/api/complaints/${compId}/assign`, wardenToken, {
            staffId: plumberUser._id.toString(),
            reason: 'Initial assignment to Plumber 1'
        });

        // 2. Reassign to Plumber 2 with explicit reason
        const reassignRes = await apiRequest('PATCH', `/api/complaints/${compId}/assign`, wardenToken, {
            staffId: plumber2User._id.toString(),
            allowReassign: true,
            reason: 'Plumber 1 reassigned to emergency pipeline issue'
        });

        const updatedComp = await Complaint.findById(compId);
        const hasReassignHistory = updatedComp.reassignmentHistory?.length >= 1;
        const reassignEvent = await ComplaintEvent.findOne({
            complaintId: compId,
            eventType: 'REASSIGNED'
        });

        if (
            reassignRes.status === 200 &&
            String(updatedComp.assignedTo) === String(plumber2User._id) &&
            hasReassignHistory &&
            reassignEvent
        ) {
            console.log(`✅ Passed: Reassigned to Plumber 2; reassignmentHistory preserved; REASSIGNED event recorded with reason: "${reassignEvent.note}"`);
            passed++;
        } else {
            console.error('❌ Failed: Reassignment history not properly preserved:', {
                status: reassignRes.status,
                assignedTo: updatedComp?.assignedTo,
                hasReassignHistory,
                reassignEvent
            });
            failed++;
        }

        await User.deleteOne({ _id: plumber2User._id });
    } catch (err) {
        console.error('❌ Test 9 Exception:', err.message);
        failed++;
    }

    // ─── Cleanup ─────────────────────────────────────────────────────────────
    if (createdDeptId) await Department.deleteOne({ _id: createdDeptId });
    await ComplaintCategory.deleteMany({ departmentId: createdDeptId });
    await Complaint.deleteMany({ title: { $regex: /AC unit|Showerhead|Washroom tap/i } });
    await Student.deleteOne({ _id: studentUser._id });
    await User.deleteMany({ _id: { $in: [adminUser._id, wardenUser._id, plumberUser._id, createdStaffUser?._id].filter(Boolean) } });
    await StudentRoster.deleteOne({ email: studentEmail });
    await mongoose.connection.close();

    console.log('\n=====================================================================');
    console.log(`  TASK 6 TEST RESULTS: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    console.log('=====================================================================');

    process.exit(failed > 0 ? 1 : 0);
}

runTests().catch(err => {
    console.error('Fatal test error:', err);
    process.exit(1);
});
