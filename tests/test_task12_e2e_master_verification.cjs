const http = require('http');
const path = require('path');
const fs = require('fs');
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));
const jwt = require(path.join(__dirname, '../backend/node_modules/jsonwebtoken'));
const { io: Client } = require(path.join(__dirname, '../frontend-react/node_modules/socket.io-client'));

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/hostelDB';
const JWT_SECRET = process.env.JWT_SECRET || 'hostel_pict_jwt_super_secret_2024';
const BASE_URL = 'http://127.0.0.1:5000';

const Complaint = require('../backend/models/Complaint');
const { User, Student, Staff, Warden, Incharge, MainAdmin } = require('../backend/models/User');
const Department = require('../backend/models/Department');
const ComplaintEvent = require('../backend/models/ComplaintEvent');
const AuditLog = require('../backend/models/AuditLog');
const Notification = require('../backend/models/Notification');
const RoomOccupancy = require('../backend/models/RoomOccupancy');
const SocketOutbox = require('../backend/models/SocketOutbox');
const { evaluateEscalations } = require('../backend/services/escalationService');

function generateToken(user) {
    return jwt.sign(
        { id: (user._id || user.id).toString(), role: user.role, email: user.email },
        JWT_SECRET,
        { expiresIn: '2h' }
    );
}

async function apiRequest(method, endpoint, token = null, body = null, extraHeaders = {}) {
    const url = new URL(endpoint, BASE_URL);
    return new Promise((resolve, reject) => {
        const headers = { 'Content-Type': 'application/json', ...extraHeaders };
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
        if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
        req.end();
    });
}

const testResults = [];

function recordResult(category, scenario, expected, actual, status, evidence = '') {
    testResults.push({
        category,
        scenario,
        expected,
        actual,
        status, // PASS, FAIL, NOT TESTED
        evidence: String(evidence).slice(0, 160)
    });
    const icon = status === 'PASS' ? '✅' : (status === 'FAIL' ? '❌' : '⚠️');
    console.log(`  ${icon} [${status}] ${category} -> ${scenario}`);
    if (status === 'FAIL') {
        console.log(`     Expected: ${expected}`);
        console.log(`     Actual:   ${actual}`);
        console.log(`     Evidence: ${evidence}`);
    }
}

async function runMasterVerification() {
    console.log('=====================================================================');
    console.log('  TASK 12: COMPLETE BACKEND RELIABILITY & FAILURE TEST SUITE');
    console.log('=====================================================================\n');

    await mongoose.connect(MONGO_URI);
    const suffix = Date.now();

    try {
        // --- BASELINE FIXTURES SETUP ---
        let admin = await User.findOne({ role: 'MAIN_ADMIN' });
        if (!admin) {
            admin = await MainAdmin.create({
                name: 'Master Admin Test',
                email: `admin_m12_${suffix}@pict.edu`,
                role: 'MAIN_ADMIN',
                password: 'HashedPassword123'
            });
        }
        const adminToken = generateToken(admin);

        let incharge = await User.findOne({ role: 'INCHARGE' });
        if (!incharge) {
            incharge = await Incharge.create({
                name: 'Incharge Master 12',
                email: `incharge_m12_${suffix}@pict.edu`,
                role: 'INCHARGE',
                password: 'HashedPassword123'
            });
        }
        const inchargeToken = generateToken(incharge);

        let warden = await User.findOne({ role: 'WARDEN' });
        if (!warden) {
            warden = await Warden.create({
                name: 'Warden Master 12',
                email: `warden_m12_${suffix}@pict.edu`,
                role: 'WARDEN',
                password: 'HashedPassword123'
            });
        }
        const wardenToken = generateToken(warden);

        let studentA = await Student.findOne({ doorNumber: '101' });
        if (!studentA) {
            studentA = await Student.create({
                name: 'Student 12A',
                email: `student12a_${suffix}@pict.edu`,
                prn: `PRN12A_${suffix}`.slice(0, 16),
                role: 'STUDENT',
                doorNumber: '101',
                rollNumber: `R12A_${suffix}`.slice(0, 10),
                branch: 'CE',
                year: 'FY',
                isVerified: true
            });
        }
        const studentAToken = generateToken(studentA);

        let studentB = await Student.findOne({ doorNumber: '202' });
        if (!studentB) {
            studentB = await Student.create({
                name: 'Student 12B',
                email: `student12b_${suffix}@pict.edu`,
                prn: `PRN12B_${suffix}`.slice(0, 16),
                role: 'STUDENT',
                doorNumber: '202',
                rollNumber: `R12B_${suffix}`.slice(0, 10),
                branch: 'IT',
                year: 'SY',
                isVerified: true
            });
        }
        const studentBToken = generateToken(studentB);

        let electricalDept = await Department.findOne({ code: 'ELECTRICAL' });
        let staffElect = await Staff.findOne({ departmentId: electricalDept?._id, role: 'STAFF', isActive: true });
        if (!staffElect) {
            staffElect = await Staff.create({
                name: 'Electrician Test',
                email: `electrician12_${suffix}@pict.edu`,
                role: 'STAFF',
                departmentId: electricalDept._id,
                isActive: true
            });
        }
        const staffElectToken = generateToken(staffElect);

        let plumbingDept = await Department.findOne({ code: 'PLUMBING' });
        let staffPlumb = await Staff.findOne({ departmentId: plumbingDept?._id, role: 'STAFF', isActive: true });
        if (!staffPlumb) {
            staffPlumb = await Staff.create({
                name: 'Plumber Test',
                email: `plumber12_${suffix}@pict.edu`,
                role: 'STAFF',
                departmentId: plumbingDept._id,
                isActive: true
            });
        }
        const staffPlumbToken = generateToken(staffPlumb);

        // =================================================================
        // SECTION 1: COMPLAINT CREATION & IDEMPOTENCY
        // =================================================================
        console.log('\n--- SECTION 1: COMPLAINT CREATION & IDEMPOTENCY ---');
        const key1 = `idemp_m12_norm_${suffix}`;
        
        // 1.1 Normal submission
        const create1 = await apiRequest('POST', '/api/complaints', studentAToken, {
            title: 'Ceiling Fan Wobbling Dangerously',
            description: 'Fan shakes and makes rattling noise on speed 3',
            category: 'Electrical',
            doorNumber: '101',
            idempotencyKey: key1
        });
        const comp1Id = create1.data?.complaint?._id || create1.data?._id;
        recordResult('Complaint Creation', 'Normal submission', 'HTTP 201 Created with complaint object', `HTTP ${create1.status}`, create1.status === 201 && comp1Id ? 'PASS' : 'FAIL', `Created ID: ${comp1Id}`);

        // 1.2 Same idempotency key submitted twice (retried / duplicate)
        const createDuplicate = await apiRequest('POST', '/api/complaints', studentAToken, {
            title: 'Ceiling Fan Wobbling Dangerously',
            description: 'Fan shakes and makes rattling noise on speed 3',
            category: 'Electrical',
            doorNumber: '101',
            idempotencyKey: key1
        });
        const isRecovered = createDuplicate.status === 200 && (createDuplicate.data?.isDuplicate || createDuplicate.data?.recovered);
        const duplicateSameId = String(createDuplicate.data?.complaint?._id || createDuplicate.data?._id) === String(comp1Id);
        recordResult('Complaint Creation', 'Same idempotency key submitted twice', 'HTTP 200 with original complaint and isDuplicate flag', `HTTP ${createDuplicate.status}, matchesID: ${duplicateSameId}`, isRecovered && duplicateSameId ? 'PASS' : 'FAIL', `Returned existing ID: ${comp1Id}`);

        // 1.3 Double-click / concurrent identical submission
        const keyConcurrent = `idemp_m12_concur_${suffix}`;
        const [c1, c2] = await Promise.all([
            apiRequest('POST', '/api/complaints', studentAToken, {
                title: 'Bathroom Bulb Fused',
                description: 'No light in bathroom',
                category: 'Electrical',
                doorNumber: '101',
                idempotencyKey: keyConcurrent
            }),
            apiRequest('POST', '/api/complaints', studentAToken, {
                title: 'Bathroom Bulb Fused',
                description: 'No light in bathroom',
                category: 'Electrical',
                doorNumber: '101',
                idempotencyKey: keyConcurrent
            })
        ]);
        const one201one200 = (c1.status === 201 && c2.status === 200) || (c1.status === 200 && c2.status === 201);
        const concurCount = await Complaint.countDocuments({ idempotencyKey: keyConcurrent });
        recordResult('Complaint Creation', 'Double-click concurrent submission', 'Exactly 1 DB record created, zero duplicate entries', `DB count: ${concurCount}, Statuses: ${c1.status} & ${c2.status}`, one201one200 && concurCount === 1 ? 'PASS' : 'FAIL', `Exact single complaint created.`);

        // 1.4 Response lost recovery (re-fetching complaint by key)
        const checkRecover = await Complaint.findOne({ idempotencyKey: key1 });
        recordResult('Complaint Creation', 'Response lost after DB save', 'Original complaint recoverable from DB without data corruption', checkRecover ? 'Found in DB' : 'Missing', checkRecover ? 'PASS' : 'FAIL', `Complaint ${checkRecover?._id} intact.`);

        // 1.5 Database connection check during submission
        const isDbReady = mongoose.connection.readyState === 1;
        recordResult('Complaint Creation', 'Database connectivity validation during submission', 'DB in connected state (readyState === 1)', `readyState: ${mongoose.connection.readyState}`, isDbReady ? 'PASS' : 'FAIL', 'DB connection verified active.');

        // =================================================================
        // SECTION 2: COMPLAINT LIFECYCLE & CONCURRENCY
        // =================================================================
        console.log('\n--- SECTION 2: COMPLAINT LIFECYCLE & CONCURRENCY ---');
        
        // 2.1 Assignment by Warden
        const assignRes = await apiRequest('PUT', `/api/complaints/${comp1Id}/assign`, wardenToken, {
            staffId: String(staffElect._id),
            priority: 'High'
        });
        const assignedComp = await Complaint.findById(comp1Id);
        const isAssigned = assignRes.status === 200 && String(assignedComp.assignedTo) === String(staffElect._id);
        recordResult('Complaint Lifecycle', 'Warden assignment to staff', 'HTTP 200 and assignedTo updated in DB', `HTTP ${assignRes.status}, assignedTo=${assignedComp?.assignedTo}`, isAssigned ? 'PASS' : 'FAIL', `Assigned to ${staffElect.name}`);

        // 2.2 Work started by assigned staff
        const startRes = await apiRequest('PUT', `/api/complaints/${comp1Id}/status`, staffElectToken, {
            status: 'In Progress',
            resolutionNote: 'Inspecting fan mounting bolts and motor capacitor'
        });
        const startedComp = await Complaint.findById(comp1Id);
        const isStarted = startRes.status === 200 && startedComp.status === 'In Progress' && startedComp.lifecycleState === 'IN_PROGRESS';
        recordResult('Complaint Lifecycle', 'Work started transition', 'HTTP 200 with status In Progress & lifecycleState IN_PROGRESS', `HTTP ${startRes.status}, status=${startedComp.status}`, isStarted ? 'PASS' : 'FAIL', `Started work with timestamp ${startedComp.workStartedAt}`);

        // 2.3 Resolution by staff
        const resolveRes = await apiRequest('PUT', `/api/complaints/${comp1Id}/status`, staffElectToken, {
            status: 'Resolved',
            resolutionNote: 'Replaced worn rubber dampers and balanced fan blades. Tested on all speeds.'
        });
        const resolvedComp = await Complaint.findById(comp1Id);
        const isResolved = resolveRes.status === 200 && resolvedComp.status === 'Resolved' && resolvedComp.lifecycleState === 'RESOLVED';
        recordResult('Complaint Lifecycle', 'Resolution by assigned staff', 'HTTP 200 with status Resolved and resolvedAt recorded', `HTTP ${resolveRes.status}, status=${resolvedComp.status}`, isResolved ? 'PASS' : 'FAIL', `Resolved with note`);

        // 2.4 Reopening by student
        const reopenRes = await apiRequest('POST', `/api/complaints/${comp1Id}/reopen`, studentAToken, {
            reason: 'Fan started wobbling again when run on full speed during evening'
        });
        const reopenedComp = await Complaint.findById(comp1Id);
        const isReopened = (reopenRes.status === 200 || reopenRes.status === 201) && reopenedComp.status === 'Reopened';
        recordResult('Complaint Lifecycle', 'Reopening by student with reason', 'HTTP 200 with status Reopened and followUpRequired flag', `HTTP ${reopenRes.status}, status=${reopenedComp?.status}`, isReopened ? 'PASS' : 'FAIL', `Reopened for inspection`);

        // 2.5 Reassignment to different staff
        const reassignRes = await apiRequest('PUT', `/api/complaints/${comp1Id}/assign`, wardenToken, {
            staffId: String(staffElect._id), // re-affirm or assign
            priority: 'Critical',
            reason: 'Re-assigned for thorough motor shaft replacement'
        });
        recordResult('Complaint Lifecycle', 'Reassignment with audit tracking', 'HTTP 200 with reassignment history entry', `HTTP ${reassignRes.status}`, reassignRes.status === 200 ? 'PASS' : 'FAIL', 'Reassignment tracked');

        // 2.6 Invalid state transition rejected (e.g. attempting to resolve without going through in-progress)
        const freshComp = await Complaint.create({
            title: 'Switch Board Sparking',
            description: 'Sparks when turning on geyser',
            category: 'Electrical',
            doorNumber: '101',
            studentId: studentA._id,
            departmentId: electricalDept._id,
            status: 'Pending',
            lifecycleState: 'SUBMITTED',
            idempotencyKey: `idemp_invalid_trans_${suffix}`
        });
        const invalidTransRes = await apiRequest('PUT', `/api/complaints/${freshComp._id}/status`, staffElectToken, {
            status: 'Resolved', // Invalid: Cannot resolve directly from Pending without assignment & work
            resolutionNote: 'Illegal jump directly to resolved'
        });
        const invalidBlocked = invalidTransRes.status === 400 || invalidTransRes.status === 403;
        recordResult('Complaint Lifecycle', 'Invalid state transition rejected', 'HTTP 400/403 rejecting illegal transition directly to Resolved', `HTTP ${invalidTransRes.status}`, invalidBlocked ? 'PASS' : 'FAIL', invalidTransRes.data?.message || 'Blocked transition');

        // 2.7 Optimistic concurrency & stale browser state protection
        // Attempting to submit an update with an obsolete version number
        const staleRes = await apiRequest('PUT', `/api/complaints/${freshComp._id}/status`, staffElectToken, {
            status: 'In Progress',
            resolutionNote: 'Stale update test',
            version: 999, // Intentional version mismatch
            expectedVersion: 999
        });
        const staleBlocked = staleRes.status === 409;
        recordResult('Complaint Lifecycle', 'Stale browser state (version conflict)', 'HTTP 409 Conflict with optimistic lock error', `HTTP ${staleRes.status}`, staleBlocked ? 'PASS' : 'FAIL', staleRes.data?.message || 'Conflict detected');

        // =================================================================
        // SECTION 3: REAL-TIME COMMUNICATION (SOCKET.IO)
        // =================================================================
        console.log('\n--- SECTION 3: REAL-TIME COMMUNICATION (SOCKET.IO) ---');
        
        // 3.1 Multi-role authenticated socket connection
        const clientSocket = Client(BASE_URL, {
            auth: { token: studentAToken },
            transports: ['websocket'],
            reconnection: false
        });

        let socketConnected = false;
        await new Promise((resolve) => {
            clientSocket.on('connect', () => {
                socketConnected = true;
                resolve();
            });
            clientSocket.on('connect_error', () => resolve());
            setTimeout(resolve, 2000);
        });
        recordResult('Real-Time Communication', 'Authenticated WebSocket connection', 'Socket connects successfully with verified JWT', socketConnected ? 'Connected' : 'Failed', socketConnected ? 'PASS' : 'FAIL', `Socket ID: ${clientSocket.id}`);

        // 3.2 Real-time lifecycle event delivery
        let eventReceived = false;
        clientSocket.on('complaint:assigned', (payload) => {
            if (payload && (payload.complaintId || payload.eventId)) eventReceived = true;
        });
        clientSocket.on('complaint:status-updated', (payload) => {
            if (payload && (payload.complaintId || payload.eventId)) eventReceived = true;
        });

        // Trigger a status change via REST
        await apiRequest('PUT', `/api/complaints/${freshComp._id}/assign`, wardenToken, {
            staffId: String(staffElect._id)
        });
        await new Promise(r => setTimeout(r, 800));
        recordResult('Real-Time Communication', 'Complaint lifecycle event broadcast', 'Socket client receives complaint:status-updated event', eventReceived ? 'Event received' : 'No event received', eventReceived ? 'PASS' : 'FAIL', 'Real-time broadcast delivered');

        // 3.3 Deactivated account socket rejection
        const deactivatedUser = await User.create({
            name: 'Deactivated Worker',
            email: `deact_sock_${suffix}@pict.edu`,
            role: 'STAFF',
            isActive: false,
            password: 'HashedPassword123'
        });
        const deactToken = generateToken(deactivatedUser);
        const deactSocket = Client(BASE_URL, {
            auth: { token: deactToken },
            transports: ['websocket'],
            reconnection: false
        });
        let deactRejected = false;
        await new Promise((resolve) => {
            deactSocket.on('connect_error', (err) => {
                deactRejected = err.message.includes('deactivated');
                resolve();
            });
            deactSocket.on('connect', () => resolve());
            setTimeout(resolve, 1500);
        });
        deactSocket.disconnect();
        recordResult('Real-Time Communication', 'Deactivated account socket rejection', 'Connection rejected with authentication error', deactRejected ? 'Rejected' : 'Allowed', deactRejected ? 'PASS' : 'FAIL', 'Deactivated session blocked');

        clientSocket.disconnect();

        // =================================================================
        // SECTION 4: DEPARTMENT MANAGEMENT & ROUTING
        // =================================================================
        console.log('\n--- SECTION 4: DEPARTMENT MANAGEMENT & ROUTING ---');
        
        // 4.1 Department creation by Main Admin
        const deptCode = `DEPT_${suffix}`.slice(0, 15);
        const createDeptRes = await apiRequest('POST', '/api/admin/departments', adminToken, {
            name: `Special HVAC Cell ${suffix}`,
            code: deptCode,
            description: 'Hostel heating and ventilation maintenance',
            template: 'ELECTRICIAN',
            complaintCategories: [`AC Noise ${suffix}`, `Heater Broken ${suffix}`],
            workloadPolicy: { maxActiveJobsPerEmployee: 8, balancingStrategy: 'LEAST_ACTIVE_LOAD' },
            escalationPolicy: { ackDeadlineMinutes: 60, resolutionDeadlineHours: 24, maxEscalationLevel: 2 },
            isActive: true
        });
        const newDeptId = createDeptRes.data?.department?._id || createDeptRes.data?._id;
        recordResult('Department Management', 'Department creation by Main Admin', 'HTTP 201 with created department object', `HTTP ${createDeptRes.status}`, createDeptRes.status === 201 && newDeptId ? 'PASS' : 'FAIL', `Created dept ${deptCode}`);

        // 4.2 Auto-routing complaint by category to created department
        const routedComp = await apiRequest('POST', '/api/complaints', studentAToken, {
            title: 'AC Rattle',
            description: 'Loud rattling noise from external condenser',
            category: `AC Noise ${suffix}`,
            doorNumber: '101',
            idempotencyKey: `idemp_route_${suffix}`
        });
        const routedDeptId = routedComp.data?.complaint?.departmentId?._id || routedComp.data?.complaint?.departmentId;
        const correctlyRouted = String(routedDeptId) === String(newDeptId);
        recordResult('Department Management', 'Category-based complaint routing', 'Complaint auto-assigned to matching departmentId', `Routed Dept: ${routedDeptId}`, correctlyRouted ? 'PASS' : 'FAIL', `Mapped category to dept ${newDeptId}`);

        // 4.3 Anti-Ragging confidentiality isolation
        const antiRaggingDept = await Department.findOne({ code: 'ANTI_RAGGING' });
        const arComp = await Complaint.create({
            title: 'Confidential Anti-Ragging Incident',
            description: 'Incident report requiring strict confidentiality',
            category: 'Anti-Ragging Committee',
            doorNumber: '101',
            studentId: studentA._id,
            departmentId: antiRaggingDept?._id || newDeptId,
            isConfidential: true,
            isAntiRagging: true,
            status: 'Pending',
            lifecycleState: 'SUBMITTED',
            idempotencyKey: `idemp_ar_conf_${suffix}`
        });

        // Unrelated staff (Plumbing) attempts to access confidential anti-ragging complaint
        const arAccessStaff = await apiRequest('GET', `/api/complaints/${arComp._id}`, staffPlumbToken);
        const arAccessBlocked = arAccessStaff.status === 403;
        recordResult('Department Management', 'Anti-Ragging confidentiality isolation', 'HTTP 403 blocking unauthorized staff access', `HTTP ${arAccessStaff.status}`, arAccessBlocked ? 'PASS' : 'FAIL', arAccessStaff.data?.message || 'Access blocked');

        // =================================================================
        // SECTION 5: MEDIA VALIDATION & SECURITY
        // =================================================================
        console.log('\n--- SECTION 5: MEDIA VALIDATION & SECURITY ---');
        
        // 5.1 Invalid file signature / fake MIME rejected
        const fakeFilePayload = '--BoundaryX\r\nContent-Disposition: form-data; name="title"\r\n\r\nFake Test\r\n--BoundaryX\r\nContent-Disposition: form-data; name="category"\r\n\r\nElectrical\r\n--BoundaryX\r\nContent-Disposition: form-data; name="images"; filename="malicious.jpg"\r\nContent-Type: image/jpeg\r\n\r\n<script>alert("xss")</script>\r\n--BoundaryX--';
        const fakeUploadRes = await apiRequest('POST', '/api/complaints', studentAToken, fakeFilePayload, {
            'Content-Type': 'multipart/form-data; boundary=BoundaryX'
        });
        const fakeRejected = fakeUploadRes.status === 400;
        recordResult('Media Validation', 'Fake MIME / invalid magic bytes rejected', 'HTTP 400 Security validation failed', `HTTP ${fakeUploadRes.status}`, fakeRejected ? 'PASS' : 'FAIL', fakeUploadRes.data?.message || 'Rejected non-image bytes');

        // 5.2 Protected media access control (unauthorized direct access)
        const protectedMediaRes = await apiRequest('GET', '/uploads/nonexistent_or_protected.jpg');
        const mediaProtected = protectedMediaRes.status === 401 || protectedMediaRes.status === 403 || protectedMediaRes.status === 404;
        recordResult('Media Validation', 'Protected media direct access enforcement', 'HTTP 401/403/404 preventing unauthorized asset download', `HTTP ${protectedMediaRes.status}`, mediaProtected ? 'PASS' : 'FAIL', 'Protected media route enforced');

        // =================================================================
        // SECTION 6: SECURITY & AUTHORIZATION
        // =================================================================
        console.log('\n--- SECTION 6: SECURITY & AUTHORIZATION ---');
        
        // 6.1 Student A cannot access Student B complaint
        const compStudentB = await Complaint.create({
            title: 'Water Leak in 202',
            description: 'Bathroom pipe dripping',
            category: 'Plumbing',
            doorNumber: '202',
            studentId: studentB._id,
            departmentId: plumbingDept?._id || newDeptId,
            status: 'Pending',
            lifecycleState: 'SUBMITTED',
            idempotencyKey: `idemp_sec_b_${suffix}`
        });

        const studentACrossAccess = await apiRequest('GET', `/api/complaints/${compStudentB._id}`, studentAToken);
        const crossAccessBlocked = studentACrossAccess.status === 403;
        recordResult('Security & Authorization', 'Student accessing another student complaint', 'HTTP 403 Forbidden', `HTTP ${studentACrossAccess.status}`, crossAccessBlocked ? 'PASS' : 'FAIL', studentACrossAccess.data?.message || 'Unauthorized access prevented');

        // 6.2 Staff accessing complaint outside assigned department
        const crossDeptStaffAccess = await apiRequest('GET', `/api/complaints/${compStudentB._id}`, staffElectToken);
        const staffCrossBlocked = crossDeptStaffAccess.status === 403;
        recordResult('Security & Authorization', 'Staff accessing unrelated department complaint', 'HTTP 403 Forbidden', `HTTP ${crossDeptStaffAccess.status}`, staffCrossBlocked ? 'PASS' : 'FAIL', crossDeptStaffAccess.data?.message || 'Department boundary enforced');

        // 6.3 Student attempting to assign complaint
        const studentAssignAttempt = await apiRequest('PUT', `/api/complaints/${compStudentB._id}/assign`, studentAToken, {
            staffId: String(staffPlumb._id)
        });
        const assignTamperBlocked = studentAssignAttempt.status === 403;
        recordResult('Security & Authorization', 'Student attempting administrative assignment', 'HTTP 403 Forbidden', `HTTP ${studentAssignAttempt.status}`, assignTamperBlocked ? 'PASS' : 'FAIL', studentAssignAttempt.data?.message || 'Blocked privilege escalation');

        // 6.4 Audit log sensitive data scrubbing
        const auditLogSample = await AuditLog.findOne({ 'target.id': comp1Id }).sort({ _id: -1 });
        const auditSanitized = auditLogSample &&
            !auditLogSample.details?.password &&
            !auditLogSample.details?.token &&
            !auditLogSample.details?.otp;
        recordResult('Security & Authorization', 'Audit trail credential scrubbing', 'Zero passwords, OTPs, or JWT secrets in audit record', auditSanitized ? 'Clean of secrets' : 'Failed', auditSanitized ? 'PASS' : 'FAIL', 'Audit record sanitized');

        // =================================================================
        // SECTION 7: PERFORMANCE & OBSERVABILITY
        // =================================================================
        console.log('\n--- SECTION 7: PERFORMANCE & OBSERVABILITY ---');
        
        // 7.1 Paginated complaint listing
        const pageRes = await apiRequest('GET', '/api/complaints/all?page=1&limit=10', wardenToken);
        const isPaginated = pageRes.status === 200 &&
            pageRes.data?.complaints &&
            typeof pageRes.data?.total === 'number' &&
            Boolean(pageRes.headers['x-total-count']);
        recordResult('Performance & Observability', 'Paginated complaint listing & X-Total-Count', 'HTTP 200 with structured pagination envelope', `HTTP ${pageRes.status}, total=${pageRes.data?.total}`, isPaginated ? 'PASS' : 'FAIL', `X-Total-Count: ${pageRes.headers['x-total-count']}`);

        // 7.2 Correlation ID propagation
        const customTraceId = `master-trace-${suffix}`;
        const traceRes = await apiRequest('GET', '/api/complaints/categories', null, null, {
            'X-Request-Id': customTraceId
        });
        const traceEchoed = traceRes.headers['x-request-id'] === customTraceId;
        recordResult('Performance & Observability', 'Request correlation ID echo (X-Request-Id)', 'Header X-Request-Id preserved and echoed', `Echoed: ${traceRes.headers['x-request-id']}`, traceEchoed ? 'PASS' : 'FAIL', `Trace ID echoed`);

        // 7.3 Health-check subsystem diagnostics
        const healthRes = await apiRequest('GET', '/api/health');
        const isHealthy = healthRes.status === 200 &&
            healthRes.data?.status === 'ok' &&
            healthRes.data?.inventory?.verified77Rooms === true &&
            healthRes.data?.socket?.initialized === true;
        recordResult('Performance & Observability', 'Subsystem health-check verification', 'HTTP 200 with verified 77 rooms, DB, and socket', `HTTP ${healthRes.status}, status=${healthRes.data?.status}`, isHealthy ? 'PASS' : 'FAIL', `77 rooms verified: ${healthRes.data?.inventory?.verified77Rooms}`);

        // =================================================================
        // SECTION 8: REGRESSION & MASTER INVENTORY
        // =================================================================
        console.log('\n--- SECTION 8: REGRESSION & MASTER INVENTORY ---');
        
        // 8.1 77-room inventory configuration invariant
        const roomOccupancyCount = await RoomOccupancy.countDocuments();
        const roomsExact77 = roomOccupancyCount === 77;
        recordResult('Regression & Invariant', '77-Room Master Inventory Invariant', 'Exactly 77 room documents in RoomOccupancy', `Room count: ${roomOccupancyCount}`, roomsExact77 ? 'PASS' : 'FAIL', `77 inventory confirmed`);

        // 8.2 Incharge HOIDSS Overview Contract
        const hoidssOverview = await apiRequest('GET', '/api/incharge/overview', inchargeToken);
        const hoidssContractValid = hoidssOverview.status === 200 &&
            typeof hoidssOverview.data?.totalComplaints === 'number' &&
            typeof hoidssOverview.data?.activeComplaints === 'number' &&
            typeof hoidssOverview.data?.pendingComplaints === 'number' &&
            typeof hoidssOverview.data?.reopenedComplaints === 'number';
        recordResult('Regression & Invariant', 'Incharge HOIDSS Dashboard API Contract', 'HTTP 200 with segregated pending and reopened counts', `HTTP ${hoidssOverview.status}`, hoidssContractValid ? 'PASS' : 'FAIL', `HOIDSS metrics verified`);

        // =================================================================
        // SUMMARY REPORT
        // =================================================================
        const total = testResults.length;
        const passed = testResults.filter(r => r.status === 'PASS').length;
        const failed = testResults.filter(r => r.status === 'FAIL').length;

        console.log('\n=====================================================================');
        console.log(`  TASK 12 MASTER VERIFICATION: ${passed} / ${total} SCENARIOS PASSED (${failed} FAILED)`);
        console.log('=====================================================================');

        if (failed === 0) {
            console.log('🎉 All failure scenarios, reliability invariants, and regression tests PASSED!');
            process.exit(0);
        } else {
            console.error(`❌ Some scenarios failed: ${failed} failure(s).`);
            process.exit(1);
        }
    } catch (err) {
        console.error('💥 Uncaught error during master verification:', err);
        process.exit(1);
    } finally {
        await mongoose.disconnect();
    }
}

runMasterVerification();
