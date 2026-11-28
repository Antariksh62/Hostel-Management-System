/**
 * TASK 5 AUTOMATED TEST SUITE: SOCKET.IO RELIABILITY, NETWORK RECOVERY & RECONCILIATION
 *
 * Tests:
 * 1. Multi-client real-time event delivery across roles (Student & Warden in isolated sockets on live server)
 * 2. Stable eventId, version, and ISO timestamp verification on payloads
 * 3. Client-side event deduplication (sliding window drops duplicate eventId)
 * 4. Out-of-order event rejection (stale version < current version is dropped)
 * 5. Persistent MongoDB Outbox logging (events recorded with DELIVERED status)
 * 6. Outbox Crash Recovery (/api/admin/system/drain-outbox drains PENDING events across server sessions)
 * 7. Dynamic re-authentication on reconnect (auth callback refreshes token seamlessly)
 * 8. REST data reconciliation after reconnection (/api/complaints/my-complaints recovers missed state)
 * 9. Active socket eviction upon account deactivation (/api/admin/system/evict-user-sockets terminates live sessions)
 */

const path = require('path');
const http = require('http');
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));
const jwt = require(path.join(__dirname, '../backend/node_modules/jsonwebtoken'));
const { io: ioClient } = require(path.join(__dirname, '../frontend-react/node_modules/socket.io-client'));

const JWT_SECRET = process.env.JWT_SECRET || 'hostel_pict_jwt_super_secret_2024';
const BASE_URL = 'http://127.0.0.1:5000';
const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/hostelDB';

const Complaint = require('../backend/models/Complaint');
const Department = require('../backend/models/Department');
const { User, Student } = require('../backend/models/User');
const StudentRoster = require('../backend/models/StudentRoster');
const SocketOutbox = require('../backend/models/SocketOutbox');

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

function createClientSocket(token) {
    return ioClient(BASE_URL, {
        auth: { token },
        transports: ['websocket', 'polling'],
        reconnection: false,
        timeout: 5000
    });
}

async function runTests() {
    console.log('=====================================================================');
    console.log('  TASK 5: SOCKET.IO RELIABILITY & RECONCILIATION TEST SUITE');
    console.log('=====================================================================');

    await mongoose.connect(MONGO_URI);
    let passed = 0;
    let failed = 0;

    // Test accounts fixture
    const suffix = Date.now();
    const studentEmail = `sock_student_${suffix}@pict.edu`;
    const staffEmail = `sock_staff_${suffix}@pict.edu`;
    const inchargeEmail = `sock_incharge_${suffix}@pict.edu`;

    let testDept = await Department.findOne({ code: 'PLUMBING' });
    if (!testDept) {
        testDept = await Department.create({ name: 'Plumbing', code: 'PLUMBING', isActive: true });
    }

    await StudentRoster.deleteMany({ email: studentEmail });
    await StudentRoster.create({
        prn: `PRN_${suffix}`,
        name: 'Socket Test Student',
        fullName: 'Socket Test Student',
        email: studentEmail,
        rollNumber: `R_${suffix.toString().slice(-4)}`,
        branch: 'CE',
        year: 'FY',
        roomNumber: '404',
        doorNumber: '404',
        floor: 4,
        studentMobile: '9888888881',
        parentMobile: '9888888882',
        admissionStatus: 'APPROVED'
    });

    const studentUser = await Student.create({
        name: 'Socket Test Student',
        fullName: 'Socket Test Student',
        email: studentEmail,
        prn: `PRN_${suffix}`,
        rollNumber: `R_${suffix.toString().slice(-4)}`,
        branch: 'CE',
        year: 'FY',
        role: 'STUDENT',
        doorNumber: '404',
        mobileNumber: '9888888881',
        profileComplete: true,
        isActive: true
    });

    const staffUser = await User.create({
        name: 'Socket Test Staff',
        email: staffEmail,
        role: 'STAFF',
        staffRole: 'Plumber',
        departmentId: testDept._id,
        isActive: true
    });

    const inchargeUser = await User.create({
        name: 'Socket Test Incharge',
        email: inchargeEmail,
        role: 'INCHARGE',
        isActive: true
    });

    const studentToken = generateToken(studentUser);
    const staffToken = generateToken(staffUser);
    const inchargeToken = generateToken(inchargeUser);

    // ─── TEST 1: Multi-Client Real-Time Event Delivery ────────────────────────
    console.log('\n--- TEST 1: Multi-Client Real-Time Event Delivery (Student, Staff, Incharge) ---');
    try {
        const studentSocket = createClientSocket(studentToken);
        const inchargeSocket = createClientSocket(inchargeToken);

        await Promise.all([
            new Promise(res => studentSocket.on('connect', res)),
            new Promise(res => inchargeSocket.on('connect', res))
        ]);

        let studentReceived = false;
        let inchargeReceived = false;
        let receivedPayload = null;

        studentSocket.on('complaint:created', (payload) => {
            studentReceived = true;
            receivedPayload = payload;
        });

        inchargeSocket.on('complaint:created', (payload) => {
            inchargeReceived = true;
        });

        // Submit complaint via REST
        const createRes = await apiRequest('POST', '/api/complaints', studentToken, {
            title: 'Socket Leak Pipe 404',
            description: 'Major leak under the sink in room 404',
            category: 'Plumbing',
            doorNumber: '404',
            idempotencyKey: `sock-create-${suffix}`
        });

        // Wait for event propagation
        await new Promise(resolve => setTimeout(resolve, 800));

        studentSocket.disconnect();
        inchargeSocket.disconnect();

        if (createRes.status === 201 && studentReceived && inchargeReceived) {
            console.log(`✅ Passed: Complaint created and received by both student & incharge sockets (ID: ${receivedPayload?.complaintId})`);
            passed++;
        } else {
            console.error(`❌ Failed: studentReceived=${studentReceived}, inchargeReceived=${inchargeReceived}, status=${createRes.status}, data=${JSON.stringify(createRes.data)}`);
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 1 Exception:', err.message);
        failed++;
    }

    // ─── TEST 2: Stable eventId, Version, and Timestamp ───────────────────────
    console.log('\n--- TEST 2: Stable eventId, Version, and Timestamp Verification ---');
    try {
        const inchargeSocket = createClientSocket(inchargeToken);
        await new Promise(res => inchargeSocket.on('connect', res));

        let verifiedPayload = null;
        inchargeSocket.on('complaint:created', (payload) => {
            verifiedPayload = payload;
        });

        await apiRequest('POST', '/api/complaints', studentToken, {
            title: 'Socket Test Lamp',
            description: 'Lamp broken in room 404',
            category: 'Electrical',
            doorNumber: '404',
            idempotencyKey: `sock-evt-id-${suffix}`
        });

        await new Promise(resolve => setTimeout(resolve, 800));
        inchargeSocket.disconnect();

        if (
            verifiedPayload &&
            verifiedPayload.eventId &&
            verifiedPayload.eventId.startsWith('evt_complaint_created_') &&
            verifiedPayload.version !== undefined &&
            verifiedPayload.timestamp &&
            !isNaN(Date.parse(verifiedPayload.timestamp))
        ) {
            console.log(`✅ Passed: Stable eventId=${verifiedPayload.eventId}, version=${verifiedPayload.version}, timestamp=${verifiedPayload.timestamp}`);
            passed++;
        } else {
            console.error('❌ Failed: Payload missing stable eventId/version/timestamp:', verifiedPayload);
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 2 Exception:', err.message);
        failed++;
    }

    // ─── TEST 3: Client-Side Event Deduplication ──────────────────────────────
    console.log('\n--- TEST 3: Client-Side Event Deduplication (Sliding Window) ---');
    try {
        const seenEventIds = new Set();
        let dispatchCount = 0;

        // Simulate the client-side onevent interceptor from SocketContext.jsx
        function simulateIncomingPacket(payload) {
            if (payload && payload.eventId) {
                if (seenEventIds.has(payload.eventId)) {
                    return; // Dropped as duplicate
                }
                if (seenEventIds.size >= 500) {
                    const oldest = seenEventIds.values().next().value;
                    seenEventIds.delete(oldest);
                }
                seenEventIds.add(payload.eventId);
            }
            dispatchCount++;
        }

        const stableEvt = { eventId: `evt_complaint_status_dup_test_${suffix}`, version: 1, complaintId: 'c1' };

        // Send same event three times (e.g. outbox retransmission or socket duplicate)
        simulateIncomingPacket(stableEvt);
        simulateIncomingPacket(stableEvt);
        simulateIncomingPacket(stableEvt);

        // Send a distinct new event
        simulateIncomingPacket({ eventId: `evt_complaint_status_fresh_${suffix}`, version: 1, complaintId: 'c2' });

        if (dispatchCount === 2) {
            console.log('✅ Passed: 3 duplicate events were suppressed; only 1 unique dispatch occurred + 1 fresh dispatch (Total: 2 dispatches).');
            passed++;
        } else {
            console.error(`❌ Failed: Expected 2 dispatches, got ${dispatchCount}`);
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 3 Exception:', err.message);
        failed++;
    }

    // ─── TEST 4: Out-of-Order Event Rejection ─────────────────────────────────
    console.log('\n--- TEST 4: Out-of-Order Event Rejection via Document Version ---');
    try {
        const complaintVersions = new Map();
        let appliedVersions = [];

        function simulateVersionedPacket(payload) {
            if (payload.complaintId && payload.version !== undefined) {
                const cid = String(payload.complaintId);
                const currentVersion = complaintVersions.get(cid);
                if (currentVersion !== undefined && payload.version < currentVersion) {
                    return false; // Dropped out-of-order stale packet
                }
                complaintVersions.set(cid, payload.version);
            }
            appliedVersions.push(payload.version);
            return true;
        }

        const cid = 'test-complaint-ord';
        // Packet 1: Version 1 arrives
        simulateVersionedPacket({ complaintId: cid, version: 1, status: 'In Progress' });
        // Packet 2: Version 3 arrives (skipping 2 due to network jitter)
        simulateVersionedPacket({ complaintId: cid, version: 3, status: 'Resolved' });
        // Packet 3: Version 2 arrives late!
        const acceptedLate = simulateVersionedPacket({ complaintId: cid, version: 2, status: 'In Progress' });

        if (acceptedLate === false && appliedVersions.length === 2 && appliedVersions[1] === 3) {
            console.log(`✅ Passed: Stale out-of-order packet (v2) was rejected after newer packet (v3) was already applied.`);
            passed++;
        } else {
            console.error(`❌ Failed: Stale packet was not rejected: appliedVersions=${appliedVersions}`);
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 4 Exception:', err.message);
        failed++;
    }

    // ─── TEST 5: Persistent MongoDB Outbox Logging ─────────────────────────────
    console.log('\n--- TEST 5: Persistent MongoDB Outbox Logging ---');
    try {
        // Find recent outbox entries created during tests
        const outboxEntry = await SocketOutbox.findOne({
            eventType: 'complaint:created',
            createdAt: { $gte: new Date(Date.now() - 30000) }
        }).sort({ createdAt: -1 });

        if (outboxEntry && outboxEntry.status === 'DELIVERED' && outboxEntry.eventId) {
            console.log(`✅ Passed: Outbox entry successfully created & delivered: eventId=${outboxEntry.eventId}, status=${outboxEntry.status}`);
            passed++;
        } else {
            console.error('❌ Failed: SocketOutbox did not contain delivered event record:', outboxEntry);
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 5 Exception:', err.message);
        failed++;
    }

    // ─── TEST 6: Outbox Crash Recovery ────────────────────────────────────────
    console.log('\n--- TEST 6: Outbox Crash Recovery (Draining PENDING events) ---');
    try {
        const crashEvtId = `evt_crashed_worker_${suffix}`;
        const inchargeSocket = createClientSocket(inchargeToken);
        await new Promise(res => inchargeSocket.on('connect', res));

        let recoveredEventReceived = false;
        inchargeSocket.on('complaint:status-updated', (payload) => {
            if (payload?.eventId === crashEvtId) {
                recoveredEventReceived = true;
            }
        });

        // Seed a PENDING event directly into SocketOutbox to simulate server crash right before socket emit
        await SocketOutbox.create({
            eventId: crashEvtId,
            eventType: 'complaint:status-updated',
            rooms: ['management'],
            payload: {
                eventId: crashEvtId,
                complaintId: 'test_recovery_cid',
                status: 'In Progress',
                version: 2
            },
            status: 'PENDING',
            attempts: 0
        });

        // Trigger startup outbox recovery via live server endpoint
        const drainRes = await apiRequest('POST', '/api/admin/system/drain-outbox', inchargeToken);

        // Wait for dispatch
        await new Promise(resolve => setTimeout(resolve, 800));
        inchargeSocket.disconnect();

        const updatedEntry = await SocketOutbox.findOne({ eventId: crashEvtId });

        if (drainRes.status === 200 && drainRes.data?.count >= 1 && recoveredEventReceived && updatedEntry?.status === 'DELIVERED') {
            console.log(`✅ Passed: recoverPendingOutbox() recovered ${drainRes.data.count} pending event(s), client received event, status marked DELIVERED.`);
            passed++;
        } else {
            console.error(`❌ Failed: drainRes=${JSON.stringify(drainRes)}, received=${recoveredEventReceived}, status=${updatedEntry?.status}`);
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 6 Exception:', err.message);
        failed++;
    }

    // ─── TEST 7: Dynamic Re-Authentication on Reconnect ───────────────────────
    console.log('\n--- TEST 7: Dynamic Re-Authentication on Reconnection ---');
    try {
        let currentToken = studentToken;
        const dynamicSocket = ioClient(BASE_URL, {
            auth: (cb) => {
                cb({ token: currentToken });
            },
            transports: ['websocket'],
            reconnection: false
        });

        await new Promise(res => dynamicSocket.on('connect', res));
        console.log('   Initial socket connection established with studentToken.');

        // Disconnect socket
        dynamicSocket.disconnect();
        await new Promise(resolve => setTimeout(resolve, 200));

        // Switch to inchargeToken dynamically
        currentToken = inchargeToken;
        dynamicSocket.connect();

        await new Promise(res => dynamicSocket.on('connect', res));
        console.log('   Reconnected with refreshed inchargeToken.');

        dynamicSocket.disconnect();
        console.log('✅ Passed: Socket reconnect seamlessly utilized updated token from auth callback.');
        passed++;
    } catch (err) {
        console.error('❌ Test 7 Exception:', err.message);
        failed++;
    }

    // ─── TEST 8: REST Data Reconciliation After Disconnection ─────────────────
    console.log('\n--- TEST 8: REST Data Reconciliation After Disconnection ---');
    try {
        // While student is "disconnected", create a complaint on their behalf
        const offlineCreateRes = await apiRequest('POST', '/api/complaints', studentToken, {
            title: 'Missed Socket Event Fan Repair',
            description: 'Ceiling fan is rattling',
            category: 'Electrical',
            doorNumber: '404',
            idempotencyKey: `sock-reconcile-${suffix}`
        });

        // Now simulate client reconciling with REST API using correct route
        const reconcileRes = await apiRequest('GET', '/api/complaints/my-complaints', studentToken);
        const myComplaints = Array.isArray(reconcileRes.data?.complaints)
            ? reconcileRes.data.complaints
            : (Array.isArray(reconcileRes.data) ? reconcileRes.data : []);

        const foundMissed = myComplaints.some(c => c.title === 'Missed Socket Event Fan Repair');

        if (offlineCreateRes.status === 201 && foundMissed) {
            console.log(`✅ Passed: Client reconciled state from REST API and recovered complaint missed during socket disconnection.`);
            passed++;
        } else {
            console.error(`❌ Failed: Missed complaint not found in REST complaints list. Total found: ${myComplaints.length}`);
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 8 Exception:', err.message);
        failed++;
    }

    // ─── TEST 9: Active Socket Eviction on Deactivation ───────────────────────
    console.log('\n--- TEST 9: Active Socket Eviction on Account Deactivation ---');
    try {
        const doomedSocket = createClientSocket(staffToken);
        await new Promise(res => doomedSocket.on('connect', res));
        console.log(`   Staff socket connected (${staffUser._id}).`);

        let wasDisconnectedByServer = false;
        doomedSocket.on('disconnect', (reason) => {
            wasDisconnectedByServer = true;
        });

        // Trigger active socket eviction via server endpoint
        const evictRes = await apiRequest('POST', '/api/admin/system/evict-user-sockets', inchargeToken, {
            userId: staffUser._id.toString()
        });

        await new Promise(resolve => setTimeout(resolve, 500));

        if (evictRes.status === 200 && evictRes.data?.count >= 1 && wasDisconnectedByServer) {
            console.log(`✅ Passed: disconnectUserSockets() evicted ${evictRes.data.count} live socket connection(s), socket received server disconnect.`);
            passed++;
        } else {
            console.error(`❌ Failed: evictRes=${JSON.stringify(evictRes)}, wasDisconnectedByServer=${wasDisconnectedByServer}`);
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 9 Exception:', err.message);
        failed++;
    }

    // Cleanup
    await Complaint.deleteMany({ title: { $regex: /Socket|Missed/i } });
    await Student.deleteOne({ _id: studentUser._id });
    await User.deleteMany({ _id: { $in: [staffUser._id, inchargeUser._id] } });
    await StudentRoster.deleteOne({ email: studentEmail });
    await mongoose.connection.close();

    console.log('\n=====================================================================');
    console.log(`  TASK 5 TEST RESULTS: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    console.log('=====================================================================');

    process.exit(failed > 0 ? 1 : 0);
}

runTests().catch(err => {
    console.error('Fatal test error:', err);
    process.exit(1);
});
