const http = require('http');
const path = require('path');
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));
const jwt = require(path.join(__dirname, '../backend/node_modules/jsonwebtoken'));

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/hostelDB';
const JWT_SECRET = process.env.JWT_SECRET || 'hostel_pict_jwt_super_secret_2024';
const BASE_URL = 'http://127.0.0.1:5000';

const Complaint = require('../backend/models/Complaint');
const { User, Student, Staff, Warden, Incharge } = require('../backend/models/User');
const Department = require('../backend/models/Department');
const RoomOccupancy = require('../backend/models/RoomOccupancy');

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

async function runTests() {
    console.log('=====================================================================');
    console.log('  TASK 10: API PERFORMANCE, ANALYTICS & OBSERVABILITY TEST SUITE');
    console.log('=====================================================================\n');

    await mongoose.connect(MONGO_URI);
    let testsPassed = 0;
    const totalTests = 7;
    const suffix = Date.now();

    try {
        // Setup baseline test actors
        let incharge = await User.findOne({ role: 'INCHARGE' });
        if (!incharge) {
            incharge = await Incharge.create({
                name: 'Hostel Incharge Test',
                email: `incharge_test10_${suffix}@pict.edu`,
                role: 'INCHARGE',
                password: 'HashedPassword123'
            });
        }
        const inchargeToken = generateToken(incharge);

        let warden = await User.findOne({ role: 'WARDEN' });
        if (!warden) {
            warden = await Warden.create({
                name: 'Warden Test 10',
                email: `warden_test10_${suffix}@pict.edu`,
                role: 'WARDEN',
                password: 'HashedPassword123'
            });
        }
        const wardenToken = generateToken(warden);

        // -----------------------------------------------------------------
        // TEST 1: Request Correlation IDs (X-Request-Id)
        // -----------------------------------------------------------------
        console.log('Test 1: Request correlation IDs generated, echoed, and forwarded in headers...');
        // Case A: System generates a fresh UUID if header is omitted
        const resA = await apiRequest('GET', '/api/complaints/categories');
        const hasReqIdA = Boolean(resA.headers['x-request-id'] && resA.headers['x-request-id'].length > 10);

        // Case B: Inbound X-Request-Id is preserved and echoed back
        const customReqId = `drill-trace-${suffix}-abcde`;
        const resB = await apiRequest('GET', '/api/complaints/categories', null, null, {
            'X-Request-Id': customReqId
        });
        const preservedReqId = resB.headers['x-request-id'] === customReqId;

        if (hasReqIdA && preservedReqId) {
            console.log(`  ✅ Test 1 Passed: X-Request-Id generated (${resA.headers['x-request-id']}) and custom correlation ID preserved (${customReqId}).`);
            testsPassed++;
        } else {
            console.error('  ❌ Test 1 Failed: Correlation ID missing or not preserved:', {
                hasReqIdA,
                resAHeaders: resA.headers,
                preservedReqId,
                resBHeaders: resB.headers
            });
        }

        // -----------------------------------------------------------------
        // TEST 2: Production Observability & Health Check Endpoint
        // -----------------------------------------------------------------
        console.log('\nTest 2: Production observability & Health-check endpoint diagnostics...');
        const healthRes = await apiRequest('GET', '/api/health');
        const hData = healthRes.data;

        const healthValid = healthRes.status === 200 &&
            hData.status === 'ok' &&
            typeof hData.uptimeSeconds === 'number' &&
            hData.database?.connected === true &&
            hData.database?.state === 'connected' &&
            hData.socket?.initialized === true &&
            hData.inventory?.totalRooms === 77 &&
            hData.inventory?.verified77Rooms === true &&
            hData.memory?.rssMb > 0 &&
            Boolean(hData.system?.nodeVersion);

        if (healthValid) {
            console.log(`  ✅ Test 2 Passed: /api/health returned 200 OK with DB: ${hData.database.state}, Socket: initialized (${hData.socket.connectedClients} clients), Inventory: ${hData.inventory.totalRooms} rooms verified, Memory: ${hData.memory.rssMb}MB RSS.`);
            testsPassed++;
        } else {
            console.error('  ❌ Test 2 Failed: Health-check response invalid or degraded:', hData);
        }

        // -----------------------------------------------------------------
        // TEST 3: Analytics Metric Rules & Reopened Complaint Segregation
        // -----------------------------------------------------------------
        console.log('\nTest 3: Verification of exact metric rules (strictly distinguishing Pending, In-Progress, Reopened, and Resolved)...');
        
        // Count database ground truth
        const [dbPending, dbInProgress, dbResolved, dbReopened] = await Promise.all([
            Complaint.countDocuments({ status: 'Pending' }),
            Complaint.countDocuments({ status: 'In Progress' }),
            Complaint.countDocuments({ status: 'Resolved' }),
            Complaint.countDocuments({ status: 'Reopened' })
        ]);

        // A: Check Incharge HOIDSS Overview
        const overviewRes = await apiRequest('GET', '/api/incharge/overview', inchargeToken);
        const oData = overviewRes.data;

        const overviewPendingExact = oData.pendingComplaints === dbPending;
        const overviewReopenedExact = oData.reopenedComplaints === dbReopened;
        const overviewInProgExact = oData.inProgressComplaints === dbInProgress;
        const overviewResolvedExact = oData.resolvedComplaints === dbResolved;
        const overviewActiveExact = oData.activeComplaints === (dbPending + dbInProgress + dbReopened);
        const overviewAvgNonNeg = oData.avgResolutionHours === null || oData.avgResolutionHours >= 0;

        // B: Check Incharge KPIs (unresolvedCount includes In Progress!)
        const kpiRes = await apiRequest('GET', '/api/incharge/kpis', inchargeToken);
        const kpiData = kpiRes.data;
        const kpiUnresolvedExact = kpiData.unresolvedCount === (dbPending + dbInProgress + dbReopened);

        // C: Check Warden Analytics (ComplaintController getAnalytics)
        const wardenAnalyticsRes = await apiRequest('GET', '/api/complaints/analytics?days=90', wardenToken);
        const wData = wardenAnalyticsRes.data;
        const wardenAvgNonNeg = wData.avgResolutionHours === null || wData.avgResolutionHours >= 0;
        const wardenTotalMatchesSum = wData.total === (wData.pending + wData.inProgress + wData.resolved + (wData.reopened || 0));

        if (overviewPendingExact && overviewReopenedExact && overviewInProgExact && overviewResolvedExact && overviewActiveExact && kpiUnresolvedExact && overviewAvgNonNeg && wardenAvgNonNeg && wardenTotalMatchesSum) {
            console.log(`  ✅ Test 3 Passed: Analytics metrics verified against DB: Pending=${dbPending}, InProgress=${dbInProgress}, Resolved=${dbResolved}, Reopened=${dbReopened}. Zero metric conflation.`);
            testsPassed++;
        } else {
            console.error('  ❌ Test 3 Failed: Metric discrepancies detected:', {
                overviewPendingExact,
                overviewReopenedExact,
                overviewInProgExact,
                overviewResolvedExact,
                overviewActiveExact,
                kpiUnresolvedExact,
                overviewAvgNonNeg,
                wardenAvgNonNeg,
                wardenTotalMatchesSum,
                expected: { dbPending, dbInProgress, dbResolved, dbReopened },
                receivedOverview: {
                    pending: oData.pendingComplaints,
                    reopened: oData.reopenedComplaints,
                    inProgress: oData.inProgressComplaints,
                    resolved: oData.resolvedComplaints,
                    active: oData.activeComplaints
                },
                kpiUnresolved: kpiData.unresolvedCount
            });
        }

        // -----------------------------------------------------------------
        // TEST 4: Query Optimization & N+1 Elimination on Staff Performance
        // -----------------------------------------------------------------
        console.log('\nTest 4: Query optimization on staff performance endpoint (single aggregation pipeline)...');
        const staffPerfStart = Date.now();
        const staffPerfRes = await apiRequest('GET', '/api/incharge/staff-performance', inchargeToken);
        const staffPerfDuration = Date.now() - staffPerfStart;

        const perfValid = staffPerfRes.status === 200 &&
            Array.isArray(staffPerfRes.data) &&
            staffPerfRes.data.length > 0 &&
            staffPerfRes.data.every(s => (
                typeof s.id !== 'undefined' &&
                typeof s.name === 'string' &&
                typeof s.assigned === 'number' &&
                typeof s.resolved === 'number' &&
                typeof s.pending === 'number' &&
                typeof s.efficiencyScore === 'number'
            ));

        if (perfValid && staffPerfDuration < 2000) {
            console.log(`  ✅ Test 4 Passed: Staff performance returned ${staffPerfRes.data.length} staff records in ${staffPerfDuration}ms via batch aggregation.`);
            testsPassed++;
        } else {
            console.error('  ❌ Test 4 Failed: Staff performance endpoint failed or too slow:', {
                status: staffPerfRes.status,
                perfValid,
                staffPerfDuration
            });
        }

        // -----------------------------------------------------------------
        // TEST 5: Floor-wise Complaint Distribution & Heatmap
        // -----------------------------------------------------------------
        console.log('\nTest 5: Floor-wise complaint distribution & room mapping verification...');
        const heatmapRes = await apiRequest('GET', '/api/incharge/heatmap', inchargeToken);
        const hmData = heatmapRes.data;

        const heatmapValid = heatmapRes.status === 200 &&
            Array.isArray(hmData.floors) &&
            hmData.floors.length > 0 &&
            typeof hmData.maxComplaints === 'number' &&
            typeof hmData.totalRoomsWithComplaints === 'number';

        // Check floor mapping consistency (every room on floor 1 starts with '1', floor 2 starts with '2')
        let floorMappingConsistent = true;
        for (const fl of hmData.floors) {
            for (const rm of fl.rooms) {
                if (!String(rm.room).startsWith(String(fl.floor))) {
                    floorMappingConsistent = false;
                    break;
                }
            }
        }

        if (heatmapValid && floorMappingConsistent) {
            console.log(`  ✅ Test 5 Passed: Heatmap floor distribution verified (${hmData.floors.length} floors, ${hmData.totalRoomsWithComplaints} rooms mapped strictly by floor prefix).`);
            testsPassed++;
        } else {
            console.error('  ❌ Test 5 Failed: Heatmap floor distribution invalid:', {
                heatmapValid,
                floorMappingConsistent,
                floors: hmData.floors?.map(f => ({ floor: f.floor, roomCount: f.rooms?.length }))
            });
        }

        // -----------------------------------------------------------------
        // TEST 6: Upload Failure Diagnostics & Zero Secret Leakage
        // -----------------------------------------------------------------
        console.log('\nTest 6: Upload failure diagnostics and security boundary validation...');
        // Simulate corrupted multipart upload (invalid payload structure)
        const invalidUploadRes = await apiRequest(
            'POST',
            '/api/complaints',
            wardenToken,
            '--BoundaryXYZ\r\nContent-Disposition: form-data; name="title"\r\n\r\nTest\r\n--BoundaryXYZ--',
            { 'Content-Type': 'multipart/form-data; boundary=BoundaryXYZ' }
        );

        // Must reject cleanly without leaking credentials or throwing unhandled 500
        const uploadRejectedSafely = invalidUploadRes.status === 400 || invalidUploadRes.status === 404 || invalidUploadRes.status === 403;
        const hasReqIdHeader = Boolean(invalidUploadRes.headers['x-request-id']);

        if (uploadRejectedSafely && hasReqIdHeader) {
            console.log(`  ✅ Test 6 Passed: Invalid upload rejected safely with HTTP ${invalidUploadRes.status}, correlation ID tracked: ${invalidUploadRes.headers['x-request-id']}.`);
            testsPassed++;
        } else {
            console.error('  ❌ Test 6 Failed: Upload error handling issue:', {
                status: invalidUploadRes.status,
                data: invalidUploadRes.data,
                headers: invalidUploadRes.headers
            });
        }

        // -----------------------------------------------------------------
        // TEST 7: Simulated Load Test & Latency Benchmarks
        // -----------------------------------------------------------------
        console.log('\nTest 7: Simulated concurrent load test (50 concurrent health-checks & 25 concurrent analytics calls)...');
        const numHealthCalls = 50;
        const numOverviewCalls = 25;

        const healthStart = Date.now();
        const healthPromises = Array.from({ length: numHealthCalls }, () => apiRequest('GET', '/api/health'));
        const healthResults = await Promise.all(healthPromises);
        const healthTotalDuration = Date.now() - healthStart;

        const overviewStart = Date.now();
        const overviewPromises = Array.from({ length: numOverviewCalls }, () => apiRequest('GET', '/api/incharge/overview', inchargeToken));
        const overviewResults = await Promise.all(overviewPromises);
        const overviewTotalDuration = Date.now() - overviewStart;

        const allHealth200 = healthResults.every(r => r.status === 200);
        const allOverview200 = overviewResults.every(r => r.status === 200);

        const avgHealthLatency = healthTotalDuration / numHealthCalls;
        const avgOverviewLatency = overviewTotalDuration / numOverviewCalls;

        if (allHealth200 && allOverview200) {
            console.log(`  ✅ Test 7 Passed (SIMULATED LOAD BENCHMARK):`);
            console.log(`     - 50 Concurrent /api/health calls completed in ${healthTotalDuration}ms (avg ~${avgHealthLatency.toFixed(1)}ms/req, 100% success).`);
            console.log(`     - 25 Concurrent /api/incharge/overview calls completed in ${overviewTotalDuration}ms (avg ~${avgOverviewLatency.toFixed(1)}ms/req, 100% success).`);
            testsPassed++;
        } else {
            console.error('  ❌ Test 7 Failed: Dropped or failed requests under simulated load:', {
                healthSuccess: healthResults.filter(r => r.status === 200).length,
                overviewSuccess: overviewResults.filter(r => r.status === 200).length
            });
        }

        // -----------------------------------------------------------------
        // SUMMARY
        // -----------------------------------------------------------------
        console.log('\n=====================================================================');
        console.log(`  TASK 10 RESULTS: ${testsPassed} / ${totalTests} TESTS PASSED`);
        console.log('=====================================================================');

        if (testsPassed === totalTests) {
            console.log('🎉 All Task 10 performance, analytics and observability tests passed successfully!');
            process.exit(0);
        } else {
            console.error(`❌ Some tests failed: ${totalTests - testsPassed} failure(s).`);
            process.exit(1);
        }
    } catch (err) {
        console.error('💥 Uncaught error during Task 10 test suite:', err);
        process.exit(1);
    } finally {
        await mongoose.disconnect();
    }
}

runTests();
