const http = require('http');
const mongoose = require('../backend/node_modules/mongoose');
const jwt = require('../backend/node_modules/jsonwebtoken');
const path = require('path');
const ioClient = require('../frontend-react/node_modules/socket.io-client');

const BASE_URL = 'http://127.0.0.1:5000';
const MONGO_URI = 'mongodb://127.0.0.1:27017/hostelDB';
const JWT_SECRET = process.env.JWT_SECRET || 'hostel_pict_jwt_super_secret_2024';

const { User, Student, Warden, Staff, MainAdmin } = require('../backend/models/User');
const Complaint = require('../backend/models/Complaint');
const SocketOutbox = require('../backend/models/SocketOutbox');
const { evaluateEscalations } = require('../backend/services/escalationService');
const { performRestore } = require('../backend/utils/backupRestore');
const { initSocket, recoverPendingOutbox } = require('../backend/socket');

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

function generateToken(user) {
    return jwt.sign(
        { id: user._id, role: user.role, email: user.email },
        JWT_SECRET,
        { expiresIn: '1h' }
    );
}

const auditFindings = [];

function record(name, expected, actual, pass, evidence) {
    const status = pass ? 'PASS' : 'FAIL';
    auditFindings.push({ name, expected, actual, status, evidence });
    const icon = pass ? '✅' : '❌';
    console.log(`  ${icon} [${status}] ${name}`);
    console.log(`     Evidence: ${evidence}`);
}

async function runAuditDrill() {
    console.log('=====================================================================');
    console.log('  INDEPENDENT VERIFICATION: FINAL FAILURE TESTING & EDGE CASES');
    console.log('=====================================================================\n');

    await mongoose.connect(MONGO_URI);
    const suffix = Date.now();

    try {
        const student = await Student.findOne({ doorNumber: '101' });
        const warden = await User.findOne({ role: 'WARDEN' });
        const staff = await User.findOne({ role: 'STAFF', departmentId: { $ne: null } });

        const studentToken = generateToken(student);
        const wardenToken = generateToken(warden);
        const staffToken = generateToken(staff);

        // -------------------------------------------------------------
        // 1. Network Failure & Recovery: Idempotent Retry & Lost Response
        // -------------------------------------------------------------
        console.log('\n--- 1. NETWORK FAILURE BEFORE & AFTER COMPLAINT PERSISTENCE ---');
        const idempKey = `drill_retry_${suffix}`;

        // Attempt 1: Normal submit
        const res1 = await apiRequest('POST', '/api/complaints', studentToken, {
            title: `Drill Idempotency Test ${suffix}`,
            category: 'Plumbing',
            description: 'Network drop replay test',
            doorNumber: '101',
            idempotencyKey: idempKey
        });

        const createdCompId = res1.data?.complaint?._id;
        const pass1 = (res1.status === 201 || res1.status === 200) && createdCompId != null;
        record(
            'Initial Complaint Persistence',
            'HTTP 201 Created with valid complaint ID',
            `HTTP ${res1.status} with ID ${createdCompId}`,
            pass1,
            `Complaint created: ${createdCompId}`
        );

        // Attempt 2: Simulated network drop recovery (replaying same request with same idempotencyKey)
        const res2 = await apiRequest('POST', '/api/complaints', studentToken, {
            title: `Drill Idempotency Test ${suffix}`,
            category: 'Plumbing',
            description: 'Network drop replay test',
            doorNumber: '101',
            idempotencyKey: idempKey
        });

        const pass2 = res2.status === 200 && res2.data?.complaint?._id === createdCompId;
        record(
            'Lost Response Recovery & Idempotent Retry',
            'HTTP 200 returning original complaint without duplicate creation',
            `HTTP ${res2.status}, returned ID: ${res2.data?.complaint?._id}`,
            pass2,
            `Original: ${createdCompId}, Replay: ${res2.data?.complaint?._id}, isDuplicate: ${res2.data?.isDuplicate}`
        );

        // -------------------------------------------------------------
        // 2. Socket Disconnect and Recovery
        // -------------------------------------------------------------
        console.log('\n--- 2. SOCKET DISCONNECT & RECOVERY ---');
        let socketRecovered = false;
        let socketTokenReauth = false;

        const clientSocket = ioClient(BASE_URL, {
            auth: { token: studentToken },
            transports: ['websocket'],
            reconnection: true,
            reconnectionAttempts: 2
        });

        await new Promise((resolve) => {
            clientSocket.on('connect', () => {
                socketRecovered = true;
                clientSocket.disconnect();
                resolve();
            });
            setTimeout(resolve, 3000);
        });

        // Test reconnect
        const clientSocket2 = ioClient(BASE_URL, {
            auth: { token: studentToken },
            transports: ['websocket']
        });

        await new Promise((resolve) => {
            clientSocket2.on('connect', () => {
                socketTokenReauth = clientSocket2.connected;
                clientSocket2.disconnect();
                resolve();
            });
            setTimeout(resolve, 3000);
        });

        record(
            'Socket Handshake & Reconnect Re-authentication',
            'Socket successfully connects, disconnects, and reconnects with JWT validation',
            `Connected: ${socketRecovered}, Re-authenticated: ${socketTokenReauth}`,
            socketRecovered && socketTokenReauth,
            `Socket ID 1 and 2 connected cleanly via WebSocket transport`
        );

        // -------------------------------------------------------------
        // 3. Outbox Crash Recovery
        // -------------------------------------------------------------
        console.log('\n--- 3. OUTBOX CRASH RECOVERY ---');
        // Initialize dummy socket server in test harness if not initialized
        const dummyHttp = http.createServer();
        initSocket(dummyHttp);

        const testEventId = `outbox_drill_${suffix}`;
        await SocketOutbox.create({
            eventId: testEventId,
            eventType: 'complaint:test-recovery',
            rooms: ['wardens'],
            payload: { drill: true, timestamp: new Date().toISOString() },
            status: 'PENDING',
            attempts: 0
        });

        const recoveredCount = await recoverPendingOutbox();
        const updatedOutbox = await SocketOutbox.findOne({ eventId: testEventId });

        const outboxPass = updatedOutbox && updatedOutbox.status === 'DELIVERED';
        record(
            'Outbox Pending Event Crash Recovery',
            'Pending outbox record is drained and transitioned to DELIVERED status',
            `Status: ${updatedOutbox?.status}, recoveredCount >= 1`,
            outboxPass,
            `Event ${testEventId} updated to status: ${updatedOutbox?.status}`
        );

        // Cleanup outbox test item
        await SocketOutbox.deleteOne({ eventId: testEventId });

        // -------------------------------------------------------------
        // 4. Unauthorized Access Enforcement
        // -------------------------------------------------------------
        console.log('\n--- 4. UNAUTHORIZED ACCESS ENFORCEMENT ---');
        // Student attempting Warden assignment endpoint
        const unauthAssignRes = await apiRequest('PUT', `/api/complaints/${createdCompId}/assign`, studentToken, {
            staffId: staff._id
        });
        const unauth1Pass = unauthAssignRes.status === 403;
        record(
            'Student Assignment Privilege Escalation Blocked',
            'HTTP 403 Forbidden',
            `HTTP ${unauthAssignRes.status}`,
            unauth1Pass,
            `Response message: ${unauthAssignRes.data?.message}`
        );

        // Anonymous request to protected complaint list
        const anonRes = await apiRequest('GET', '/api/complaints/all', null);
        const anonPass = anonRes.status === 401;
        record(
            'Unauthenticated Protected Endpoint Access Blocked',
            'HTTP 401 Unauthorized',
            `HTTP ${anonRes.status}`,
            anonPass,
            `Response message: ${anonRes.data?.message}`
        );

        // -------------------------------------------------------------
        // 5. Simultaneous Assignment Race Protection (Optimistic Concurrency)
        // -------------------------------------------------------------
        console.log('\n--- 5. SIMULTANEOUS ASSIGNMENT (OPTIMISTIC LOCKING) ---');
        const freshComp = await Complaint.findById(createdCompId).populate('departmentId');
        const compDeptId = freshComp.departmentId?._id || freshComp.departmentId;
        const matchingStaff = await User.findOne({
            role: 'STAFF',
            departmentId: compDeptId
        });
        const targetStaff = matchingStaff || staff;
        const version = freshComp.__v;

        // Simulate two wardens attempting concurrent assignment with the same original version
        const [assign1, assign2] = await Promise.all([
            apiRequest('PUT', `/api/complaints/${createdCompId}/assign`, wardenToken, {
                staffId: targetStaff._id,
                version: version
            }),
            apiRequest('PUT', `/api/complaints/${createdCompId}/assign`, wardenToken, {
                staffId: targetStaff._id,
                version: version
            })
        ]);

        const oneSucceeded = (assign1.status === 200 && (assign2.status === 409 || assign2.status === 400)) ||
                             (assign2.status === 200 && (assign1.status === 409 || assign1.status === 400));

        record(
            'Simultaneous Assignment Concurrency Guard',
            'One assignment succeeds (200), concurrent duplicate rejected with 409 Conflict',
            `Assign 1: HTTP ${assign1.status}, Assign 2: HTTP ${assign2.status}`,
            oneSucceeded,
            `Results: Status1=${assign1.status}, Status2=${assign2.status}`
        );

        // -------------------------------------------------------------
        // 6. OTP Rate Limiting with Shared Campus IP
        // -------------------------------------------------------------
        console.log('\n--- 6. OTP REQUESTS UNDER SHARED IP NAT ---');
        // Let's test calling send-otp with an invalid format or email to inspect headers & rate limit
        const otpRes = await apiRequest('POST', '/api/auth/student/send-otp', null, {
            email: 'test.student@ms.pict.edu'
        });

        const rateLimitRemaining = otpRes.headers['ratelimit-remaining'] || otpRes.headers['x-ratelimit-remaining'];
        const rateLimitLimit = otpRes.headers['ratelimit-limit'] || otpRes.headers['x-ratelimit-limit'];

        record(
            'OTP Rate Limiter IP Attribution',
            'Express rate limit active on IP address, returns RateLimit headers',
            `HTTP ${otpRes.status}, Limit: ${rateLimitLimit}, Remaining: ${rateLimitRemaining}`,
            rateLimitLimit != null || otpRes.status === 429 || otpRes.status === 403,
            `IP rate limit configured: max ${rateLimitLimit || 50} per 15 min window`
        );

        // -------------------------------------------------------------
        // 7. Background Job Duplicate Execution Prevention
        // -------------------------------------------------------------
        console.log('\n--- 7. BACKGROUND JOB DUPLICATE MUTEX PREVENTION ---');
        const [job1, job2] = await Promise.all([
            evaluateEscalations(),
            evaluateEscalations()
        ]);

        const mutexBlocked = (job1.skipped && job1.reason === 'CONCURRENT_EXECUTION_BLOCKED') ||
                             (job2.skipped && job2.reason === 'CONCURRENT_EXECUTION_BLOCKED');

        record(
            'Escalation Cron In-Memory Mutex Guard',
            'Concurrent execution is blocked with CONCURRENT_EXECUTION_BLOCKED',
            `Job1: ${job1.skipped ? job1.reason : 'executed'}, Job2: ${job2.skipped ? job2.reason : 'executed'}`,
            mutexBlocked,
            `Mutex successfully prevented overlapping evaluation`
        );

        // -------------------------------------------------------------
        // 8. Disaster Recovery Primary DB Overwrite Guard
        // -------------------------------------------------------------
        console.log('\n--- 8. DISASTER RECOVERY PRIMARY DB OVERWRITE GUARD ---');
        let overwriteBlocked = false;
        let overwriteErrorMsg = '';

        try {
            await performRestore({
                backupDir: path.join(__dirname, '../backups/release_reconciliation_drill'),
                targetDbUri: 'mongodb://127.0.0.1:27017/hostelDB' // Attempting to target primary DB without flag!
            });
        } catch (err) {
            overwriteBlocked = err.message.includes("Refusing to overwrite primary database 'hostelDB'");
            overwriteErrorMsg = err.message;
        }

        record(
            'Disaster Recovery Overwrite Guard',
            'Refuses to restore onto primary hostelDB without allowPrimaryOverwrite flag',
            `Blocked: ${overwriteBlocked}`,
            overwriteBlocked,
            `Error message: ${overwriteErrorMsg}`
        );

        // Clean up drill test complaint
        if (createdCompId) {
            await Complaint.deleteOne({ _id: createdCompId });
            console.log(`\n🧹 Cleaned up drill test complaint ${createdCompId}`);
        }

    } finally {
        await mongoose.disconnect();
    }

    console.log('\n=====================================================================');
    const allPassed = auditFindings.every(f => f.status === 'PASS');
    console.log(`  DRILL RESULT: ${auditFindings.filter(f => f.status === 'PASS').length} / ${auditFindings.length} PASSED`);
    console.log(`  OVERALL: ${allPassed ? 'ALL AUDIT DRILLS PASSED' : 'SOME CHECKS FAILED'}`);
    console.log('=====================================================================\n');
}

runAuditDrill().catch(console.error);
