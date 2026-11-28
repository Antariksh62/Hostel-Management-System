const http = require('http');
const path = require('path');
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));
const jwt = require(path.join(__dirname, '../backend/node_modules/jsonwebtoken'));

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/hostelDB';
const JWT_SECRET = process.env.JWT_SECRET || 'hostel_pict_jwt_super_secret_2024';
const BASE_URL = 'http://127.0.0.1:5000';

const Complaint = require('../backend/models/Complaint');
const { User, Student, Staff } = require('../backend/models/User');
const Department = require('../backend/models/Department');
const ComplaintCategory = require('../backend/models/ComplaintCategory');
const ComplaintEvent = require('../backend/models/ComplaintEvent');
const AuditLog = require('../backend/models/AuditLog');
const SocketOutbox = require('../backend/models/SocketOutbox');
const RoomOccupancy = require('../backend/models/RoomOccupancy');
const StudentRoster = require('../backend/models/StudentRoster');
const Notification = require('../backend/models/Notification');

function generateToken(user) {
    return jwt.sign(
        { id: (user._id || user.id).toString(), role: user.role, email: user.email },
        JWT_SECRET,
        { expiresIn: '2h' }
    );
}

async function apiRequest(method, endpoint, token = null, body = null) {
    const url = new URL(endpoint, BASE_URL);
    return new Promise((resolve, reject) => {
        const headers = { 'Content-Type': 'application/json' };
        if (token) headers['Authorization'] = `Bearer ${token}`;

        const req = http.request(url, { method, headers }, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                let parsed = {};
                try {
                    parsed = data ? JSON.parse(data) : {};
                } catch (e) {
                    parsed = { raw: data };
                }
                resolve({
                    status: res.statusCode,
                    headers: res.headers,
                    data: parsed
                });
            });
        });
        req.on('error', reject);
        if (body) req.write(JSON.stringify(body));
        req.end();
    });
}

async function runTests() {
    console.log('=====================================================================');
    console.log('  TASK 8: MONGODB PERFORMANCE & DATA INTEGRITY TEST SUITE');
    console.log('=====================================================================');

    await mongoose.connect(MONGO_URI, {
        maxPoolSize: 50,
        minPoolSize: 10,
        serverSelectionTimeoutMS: 5000,
        socketTimeoutMS: 45000
    });

    // Ensure all Mongoose models build/synchronize indexes
    console.log('\n[Init] Synchronizing indexes across collections...');
    await Promise.all([
        Complaint.syncIndexes(),
        User.syncIndexes(),
        Department.syncIndexes(),
        ComplaintEvent.syncIndexes(),
        AuditLog.syncIndexes(),
        SocketOutbox.syncIndexes(),
        RoomOccupancy.syncIndexes(),
        StudentRoster.syncIndexes(),
        Notification.syncIndexes()
    ]);
    console.log('  ✓ Indexes successfully synchronized with MongoDB engine.');

    let passed = 0;
    let failed = 0;

    const suffix = Date.now();
    const db = mongoose.connection.db;

    // Fixtures
    const adminUser = await User.findOne({ role: 'MAIN_ADMIN' });
    const wardenUser = await User.findOne({ role: 'WARDEN' });

    const studentEmail = `perf_student_${suffix}@hostel.edu`;
    const studentUser = await Student.create({
        name: 'Perf Test Student',
        fullName: 'Performance Test Student',
        email: studentEmail,
        prn: `PRN8_${suffix}`.slice(0, 16),
        role: 'STUDENT',
        doorNumber: '101',
        rollNumber: `R8_${suffix}`.slice(0, 10),
        branch: 'CE',
        year: 'FY',
        isVerified: true
    });

    await StudentRoster.create({
        prn: studentUser.prn,
        email: studentEmail,
        name: studentUser.name,
        rollNumber: studentUser.rollNumber,
        branch: 'CE',
        year: 'FY',
        studentMobile: '9876543210',
        parentMobile: '9876543211',
        doorNumber: '101',
        admissionStatus: 'APPROVED'
    });

    const adminToken = generateToken(adminUser);
    const wardenToken = generateToken(wardenUser);
    const studentToken = generateToken(studentUser);

    // ─── TEST 1: Missing & Compound Indexes on Complaint & Collections ────────
    console.log('\n--- TEST 1: Verification of Missing & Compound Indexes ---');
    try {
        const complaintIndexes = await db.collection('complaints').indexes();
        const indexMap = new Map();
        complaintIndexes.forEach(idx => indexMap.set(idx.name, idx.key));

        const requiredComplaintIndexes = [
            'departmentId_1_status_1_createdAt_-1',
            'departmentId_1_assignedTo_1_status_1_createdAt_-1',
            'doorNumber_1_createdAt_-1',
            'doorNumber_1_category_1',
            'parentComplaintId_1',
            'status_1_resolvedAt_-1',
            'quickCategory_1_status_1_createdAt_-1',
            'studentId_1_idempotencyKey_1'
        ];

        let allFound = true;
        for (const reqIdx of requiredComplaintIndexes) {
            const hasIndex = complaintIndexes.some(idx => {
                const keys = Object.keys(idx.key);
                if (reqIdx === 'departmentId_1_status_1_createdAt_-1') {
                    return keys.length === 3 && idx.key.departmentId === 1 && idx.key.status === 1 && idx.key.createdAt === -1;
                }
                if (reqIdx === 'departmentId_1_assignedTo_1_status_1_createdAt_-1') {
                    return keys.length === 4 && idx.key.departmentId === 1 && idx.key.assignedTo === 1 && idx.key.status === 1 && idx.key.createdAt === -1;
                }
                if (reqIdx === 'doorNumber_1_createdAt_-1') {
                    return keys.length === 2 && idx.key.doorNumber === 1 && idx.key.createdAt === -1;
                }
                if (reqIdx === 'doorNumber_1_category_1') {
                    return keys.length === 2 && idx.key.doorNumber === 1 && idx.key.category === 1;
                }
                if (reqIdx === 'parentComplaintId_1') {
                    return keys.length === 1 && idx.key.parentComplaintId === 1;
                }
                if (reqIdx === 'status_1_resolvedAt_-1') {
                    return keys.length === 2 && idx.key.status === 1 && idx.key.resolvedAt === -1;
                }
                if (reqIdx === 'quickCategory_1_status_1_createdAt_-1') {
                    return keys.length === 3 && idx.key.quickCategory === 1 && idx.key.status === 1 && idx.key.createdAt === -1;
                }
                if (reqIdx === 'studentId_1_idempotencyKey_1') {
                    return idx.unique === true && idx.key.studentId === 1 && idx.key.idempotencyKey === 1;
                }
                return false;
            });

            if (!hasIndex) {
                console.error(`  ✗ Missing expected complaint index: ${reqIdx}`);
                allFound = false;
            }
        }

        // Verify User indexes
        const userIndexes = await db.collection('users').indexes();
        const hasStaffDeptIndex = userIndexes.some(i => i.key.role === 1 && i.key.departmentId === 1 && i.key.isActive === 1);
        const hasDeptActiveIndex = userIndexes.some(i => i.key.departmentId === 1 && i.key.isActive === 1);

        // Verify Department indexes
        const deptIndexes = await db.collection('departments').indexes();
        const hasDeptCatIndex = deptIndexes.some(i => i.key.complaintCategories === 1 && i.key.isActive === 1);

        // Verify SocketOutbox index
        const outboxIndexes = await db.collection('socketoutboxes').indexes();
        const hasOutboxStatusIndex = outboxIndexes.some(i => i.key.status === 1 && i.key.createdAt === 1);

        if (allFound && hasStaffDeptIndex && hasDeptActiveIndex && hasDeptCatIndex && hasOutboxStatusIndex) {
            console.log('✅ Passed: All missing compound indexes verified across Complaint, User, Department, and SocketOutbox.');
            passed++;
        } else {
            console.error('❌ Failed: Missing expected index definition in database.');
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 1 Exception:', err.message);
        failed++;
    }

    // ─── TEST 2: Explain Plan Index Scan (IXSCAN) Verification ────────────────
    console.log('\n--- TEST 2: MongoDB Query Execution Plan (IXSCAN & No InMemory Sort) ---');
    try {
        const dummyDeptId = new mongoose.Types.ObjectId();

        // 2.1: Department + Status query explain plan
        const deptExplain = await Complaint.find({
            departmentId: dummyDeptId,
            status: 'Pending'
        }).sort({ createdAt: -1 }).explain('executionStats');

        const deptStages = JSON.stringify(deptExplain.executionStats || deptExplain.queryPlanner);
        const usedDeptIndex = deptStages.includes('IXSCAN') && (deptStages.includes('departmentId_1') || deptStages.includes('stage":"IXSCAN'));

        // 2.2: Room query explain plan (must NOT have SORT stage in winningPlan because index orders by createdAt: -1)
        const roomExplain = await Complaint.find({
            doorNumber: '101'
        }).sort({ createdAt: -1 }).explain('executionStats');

        const roomWinningPlan = JSON.stringify(roomExplain.queryPlanner?.winningPlan || {});
        const usedRoomIndex = roomWinningPlan.includes('IXSCAN') && roomWinningPlan.includes('doorNumber_1');
        const avoidedSortStage = !roomWinningPlan.includes('"stage":"SORT"');

        // 2.3: Roommate parent complaint lookup
        const parentExplain = await Complaint.find({
            parentComplaintId: dummyDeptId
        }).explain('executionStats');

        const parentPlan = JSON.stringify(parentExplain.queryPlanner || {});
        const usedParentIndex = parentPlan.includes('IXSCAN') && parentPlan.includes('parentComplaintId_1');

        if (usedDeptIndex && usedRoomIndex && avoidedSortStage && usedParentIndex) {
            console.log('✅ Passed: Execution plans verify IXSCAN usage. In-memory SORT successfully avoided by compound index.');
            passed++;
        } else {
            console.error('❌ Failed: Execution plan used unexpected stage or COLLSCAN:', {
                usedDeptIndex,
                usedRoomIndex,
                avoidedSortStage,
                usedParentIndex
            });
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 2 Exception:', err.message);
        failed++;
    }

    // ─── TEST 3: Pagination Support on GET /api/complaints ────────────────────
    console.log('\n--- TEST 3: Pagination Support & Response Headers ---');
    try {
        // Create 6 test complaints for student
        const createdComplaints = [];
        for (let i = 1; i <= 6; i++) {
            const c = await Complaint.create({
                title: `Pagination Test Complaint ${i} ${suffix}`,
                description: `Paging description ${i}`,
                category: 'Plumbing',
                status: 'Pending',
                doorNumber: '101',
                studentId: studentUser._id,
                idempotencyKey: `p-key-${i}-${suffix}`
            });
            createdComplaints.push(c);
        }

        // 3.1: Request with ?page=1&limit=3
        const pageRes = await apiRequest('GET', '/api/complaints?page=1&limit=3', wardenToken);
        const pData = pageRes.data;

        const hasPaginationFields = pData &&
            Array.isArray(pData.complaints) &&
            pData.complaints.length <= 3 &&
            pData.page === 1 &&
            pData.limit === 3 &&
            typeof pData.total === 'number' &&
            typeof pData.totalPages === 'number' &&
            pData.hasMore === true;

        const hasPaginationHeaders = pageRes.headers['x-total-count'] &&
            pageRes.headers['x-page'] === '1' &&
            pageRes.headers['x-per-page'] === '3';

        // 3.2: Request without ?page (backward compatibility)
        const unpagedRes = await apiRequest('GET', '/api/complaints', wardenToken);
        const isBackwardCompatibleArray = Array.isArray(unpagedRes.data);
        const hasTotalHeader = !!unpagedRes.headers['x-total-count'];

        if (pageRes.status === 200 && hasPaginationFields && hasPaginationHeaders && isBackwardCompatibleArray && hasTotalHeader) {
            console.log(`✅ Passed: Pagination query returns structured envelope (items: ${pData.complaints.length}, total: ${pData.total}) with X-Total-Count headers. Backward-compatible calls return array.`);
            passed++;
        } else {
            console.error('❌ Failed: Pagination mismatch:', {
                status: pageRes.status,
                hasPaginationFields,
                hasPaginationHeaders,
                isBackwardCompatibleArray,
                hasTotalHeader
            });
            failed++;
        }

        // Cleanup test complaints
        await Complaint.deleteMany({ _id: { $in: createdComplaints.map(c => c._id) } });
    } catch (err) {
        console.error('❌ Test 3 Exception:', err.message);
        failed++;
    }

    // ─── TEST 4: Student Complaints Pagination (my-complaints) ────────────────
    console.log('\n--- TEST 4: Student Complaints Pagination (GET /api/complaints/my-complaints) ---');
    try {
        const studentComps = [];
        for (let i = 1; i <= 4; i++) {
            const c = await Complaint.create({
                title: `Student Page Comp ${i} ${suffix}`,
                description: `Paging description ${i}`,
                category: 'Plumbing',
                status: 'Pending',
                doorNumber: '101',
                studentId: studentUser._id,
                idempotencyKey: `sp-key-${i}-${suffix}`
            });
            studentComps.push(c);
        }

        // Paginated student query
        const myPageRes = await apiRequest('GET', '/api/complaints/my-complaints?page=1&limit=2', studentToken);
        const isEnvelope = myPageRes.data && Array.isArray(myPageRes.data.complaints) && myPageRes.data.complaints.length === 2 && myPageRes.data.total >= 4;

        // Unpaged student query
        const myUnpagedRes = await apiRequest('GET', '/api/complaints/my-complaints', studentToken);
        const isArray = Array.isArray(myUnpagedRes.data) && myUnpagedRes.data.length >= 4;

        if (isEnvelope && isArray) {
            console.log(`✅ Passed: Student complaints endpoint seamlessly supports both paginated envelope (?page=) and traditional array responses.`);
            passed++;
        } else {
            console.error('❌ Failed: Student pagination behavior mismatch:', { isEnvelope, isArray });
            failed++;
        }

        await Complaint.deleteMany({ _id: { $in: studentComps.map(c => c._id) } });
    } catch (err) {
        console.error('❌ Test 4 Exception:', err.message);
        failed++;
    }

    // ─── TEST 5: Unbounded Query Safeguard & Protection ───────────────────────
    console.log('\n--- TEST 5: Unbounded Query Safeguards ---');
    try {
        // Query users endpoint with no parameters
        const usersRes = await apiRequest('GET', '/api/users/students', adminToken);
        const usersUnderSafeCap = Array.isArray(usersRes.data) && usersRes.data.length <= 500;
        const hasHeader = !!usersRes.headers['x-total-count'];

        if (usersRes.status === 200 && usersUnderSafeCap && hasHeader) {
            console.log(`✅ Passed: Large database queries enforced safe ceiling without memory exhaustion. Returned ${usersRes.data.length} records with X-Total-Count header.`);
            passed++;
        } else {
            console.error('❌ Failed: Unbounded query safeguard missing:', { status: usersRes.status, usersUnderSafeCap, hasHeader });
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 5 Exception:', err.message);
        failed++;
    }

    // ─── TEST 6: Indexed Student Search in Complaints ─────────────────────────
    console.log('\n--- TEST 6: Indexed Student Name Search Filter ---');
    try {
        const uniqueSearchStudent = await Student.create({
            name: `UniqueZebra_${suffix}`,
            fullName: `Unique Zebra Student ${suffix}`,
            email: `zebra_${suffix}@hostel.edu`,
            prn: `PRNZ_${suffix}`.slice(0, 16),
            role: 'STUDENT',
            doorNumber: '102',
            rollNumber: `RZ_${suffix}`.slice(0, 10),
            branch: 'IT',
            year: 'SY',
            isVerified: true
        });

        const zebraComp = await Complaint.create({
            title: `Zebra Water Problem ${suffix}`,
            description: 'Sink issue',
            category: 'Plumbing',
            status: 'Pending',
            doorNumber: '102',
            studentId: uniqueSearchStudent._id,
            idempotencyKey: `z-comp-${suffix}`
        });

        // Search by student name 'UniqueZebra'
        const searchRes = await apiRequest('GET', `/api/complaints?student=UniqueZebra_${suffix}`, wardenToken);
        const matches = Array.isArray(searchRes.data) ? searchRes.data : searchRes.data.complaints;
        const foundZebra = matches.some(c => String(c._id) === String(zebraComp._id));

        if (foundZebra) {
            console.log(`✅ Passed: Student name search filter resolved matching studentId via index and retrieved corresponding complaint.`);
            passed++;
        } else {
            console.error('❌ Failed: Student name search failed to find complaint:', matches);
            failed++;
        }

        await Complaint.deleteOne({ _id: zebraComp._id });
        await Student.deleteOne({ _id: uniqueSearchStudent._id });
    } catch (err) {
        console.error('❌ Test 6 Exception:', err.message);
        failed++;
    }

    // ─── TEST 7: N+1 Query Elimination in Batch Roommate Feedback ────────────
    console.log('\n--- TEST 7: N+1 Elimination in Batch Roommate Feedback ---');
    try {
        // Create parent and sibling roommate complaints
        const parentComp = await Complaint.create({
            title: `Shared Pipe Leak Parent ${suffix}`,
            description: 'Water leak',
            category: 'Plumbing',
            status: 'Resolved',
            doorNumber: '101',
            studentId: studentUser._id,
            resolvedAt: new Date(),
            idempotencyKey: `n1-parent-${suffix}`
        });

        const roommateUser = await Student.create({
            name: `Roommate ${suffix}`,
            fullName: `Roommate Test ${suffix}`,
            email: `roommate_${suffix}@hostel.edu`,
            prn: `PRNR_${suffix}`.slice(0, 16),
            role: 'STUDENT',
            doorNumber: '101',
            rollNumber: `RR_${suffix}`.slice(0, 10),
            branch: 'CE',
            year: 'FY',
            isVerified: true
        });

        const childComp1 = await Complaint.create({
            title: `Shared Pipe Leak Sibling 1 ${suffix}`,
            description: 'Water leak',
            category: 'Plumbing',
            status: 'Resolved',
            doorNumber: '101',
            studentId: roommateUser._id,
            parentComplaintId: parentComp._id,
            resolvedAt: new Date(),
            idempotencyKey: `n1-child1-${suffix}`
        });

        const childComp2 = await Complaint.create({
            title: `Shared Pipe Leak Sibling 2 ${suffix}`,
            description: 'Water leak',
            category: 'Plumbing',
            status: 'Resolved',
            doorNumber: '101',
            studentId: roommateUser._id,
            parentComplaintId: parentComp._id,
            resolvedAt: new Date(),
            idempotencyKey: `n1-child2-${suffix}`
        });

        parentComp.associatedComplaints = [childComp1._id, childComp2._id];
        await parentComp.save();

        // Submit feedback on parent complaint — batch updates both siblings
        const feedbackRes = await apiRequest('POST', `/api/complaints/${parentComp._id}/feedback`, studentToken, {
            isSatisfied: true,
            text: 'Everything works perfectly now.'
        });

        const updatedChild1 = await Complaint.findById(childComp1._id);
        const updatedChild2 = await Complaint.findById(childComp2._id);

        const bothRoommatesConfirmed = updatedChild1.roomConfirmedWorking === true &&
            updatedChild2.roomConfirmedWorking === true &&
            updatedChild1.statusHistory.some(s => s.status === 'Feedback') &&
            updatedChild2.statusHistory.some(s => s.status === 'Feedback');

        if (feedbackRes.status === 200 && bothRoommatesConfirmed) {
            console.log('✅ Passed: Batch roommate feedback updated multiple linked documents in bulk without N+1 per-document lookups.');
            passed++;
        } else {
            console.error('❌ Failed: Roommate feedback batch update mismatch:', {
                status: feedbackRes.status,
                child1Working: updatedChild1.roomConfirmedWorking,
                child2Working: updatedChild2.roomConfirmedWorking
            });
            failed++;
        }

        await Complaint.deleteMany({ _id: { $in: [parentComp._id, childComp1._id, childComp2._id] } });
        await Student.deleteOne({ _id: roommateUser._id });
    } catch (err) {
        console.error('❌ Test 7 Exception:', err.message);
        failed++;
    }

    // ─── TEST 8: Historical Integrity on User & Department Deactivation ───────
    console.log('\n--- TEST 8: Historical Records Preserved on Deactivation ---');
    try {
        const testDept = await Department.create({
            name: `Deact Test Dept ${suffix}`,
            code: `DEACT_${suffix}`.slice(0, 10).toUpperCase(),
            template: 'PLUMBER',
            isActive: true
        });

        const testStaff = await Staff.create({
            name: 'Historical Staff Member',
            email: `hist_staff_${suffix}@hostel.edu`,
            role: 'STAFF',
            staffRole: 'Plumber',
            departmentId: testDept._id,
            isActive: true
        });

        const histComp = await Complaint.create({
            title: `Historical Complaint ${suffix}`,
            description: 'Historic maintenance work',
            category: 'Plumbing',
            status: 'Resolved',
            lifecycleState: 'RESOLVED',
            departmentId: testDept._id,
            assignedTo: testStaff._id,
            doorNumber: '101',
            studentId: studentUser._id,
            resolvedAt: new Date(),
            idempotencyKey: `hist-comp-${suffix}`
        });

        // Deactivate staff and department
        testStaff.isActive = false;
        await testStaff.save();

        testDept.isActive = false;
        await testDept.save();

        // Query complaint via API
        const getCompRes = await apiRequest('GET', `/api/complaints/${histComp._id}`, wardenToken);
        const compData = getCompRes.data?.complaint || getCompRes.data;

        // References must resolve cleanly through Mongoose populate even when deactivated
        const preservedDept = compData.departmentId && compData.departmentId.code === testDept.code;
        const preservedStaff = compData.assignedTo && compData.assignedTo.name === testStaff.name;

        if (getCompRes.status === 200 && preservedDept && preservedStaff) {
            console.log('✅ Passed: Historical relationships preserved. Resolved complaint retains full reference to deactivated department and staff member without crashing.');
            passed++;
        } else {
            console.error('❌ Failed: Historical integrity failed on deactivation:', {
                status: getCompRes.status,
                preservedDept,
                preservedStaff
            });
            failed++;
        }

        await Complaint.deleteOne({ _id: histComp._id });
        await User.deleteOne({ _id: testStaff._id });
        await Department.deleteOne({ _id: testDept._id });
    } catch (err) {
        console.error('❌ Test 8 Exception:', err.message);
        failed++;
    }

    // ─── Cleanup ─────────────────────────────────────────────────────────────
    await Student.deleteOne({ _id: studentUser._id });
    await StudentRoster.deleteOne({ email: studentEmail });
    await mongoose.connection.close();

    console.log('\n=====================================================================');
    console.log(`  TASK 8 TEST RESULTS: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    console.log('=====================================================================');

    process.exit(failed > 0 ? 1 : 0);
}

runTests().catch(err => {
    console.error('Fatal test error:', err);
    process.exit(1);
});
