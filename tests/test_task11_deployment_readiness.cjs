const http = require('http');
const path = require('path');
const fs = require('fs');
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));
const { validateEnvironment, INSECURE_JWT_DEFAULTS } = require('../backend/config/envValidator');
const { performBackup, performRestore, getFileChecksum } = require('../backend/utils/backupRestore');

const BASE_URL = 'http://127.0.0.1:5000';
const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/hostelDB';
const DRILL_DB_URI = 'mongodb://127.0.0.1:27017/hostelDB_task11_drill_test';

async function apiRequest(method, endpoint, headers = {}) {
    const url = new URL(endpoint, BASE_URL);
    return new Promise((resolve, reject) => {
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
        req.end();
    });
}

async function runTests() {
    console.log('=====================================================================');
    console.log('  TASK 11: PRODUCTION DEPLOYMENT & DISASTER RECOVERY TEST SUITE');
    console.log('=====================================================================\n');

    let testsPassed = 0;
    const totalTests = 5;
    const suffix = Date.now();
    const drillBackupDir = path.join(__dirname, `../backups/task11_drill_${suffix}`);
    const drillRestoreUploadsDir = path.join(__dirname, `../backups/task11_drill_uploads_${suffix}`);

    try {
        // -----------------------------------------------------------------
        // TEST 1: Environment Variable Validation & Zero Secret Exposure
        // -----------------------------------------------------------------
        console.log('Test 1: Environment variable validation at startup without exposing secret values...');
        // A. Valid config
        const validRes = validateEnvironment({
            NODE_ENV: 'development',
            PORT: '5000',
            MONGO_URI: 'mongodb://127.0.0.1:27017/hostelDB',
            JWT_SECRET: 'a_very_long_secure_random_key_with_sufficient_entropy_12345',
            UPLOAD_DIR: 'uploads/'
        });

        // B. Production enforcement: missing JWT_SECRET or insecure default string must be rejected
        let prodInsecureRejected = false;
        try {
            validateEnvironment({
                NODE_ENV: 'production',
                PORT: '5000',
                MONGO_URI: 'mongodb://127.0.0.1:27017/hostelDB',
                JWT_SECRET: INSECURE_JWT_DEFAULTS[0], // Insecure default
                UPLOAD_DIR: 'uploads/'
            });
        } catch (err) {
            prodInsecureRejected = err.message.includes('Production startup aborted');
        }

        // C. Invalid MONGO_URI protocol must fail
        const invalidMongoRes = validateEnvironment({
            NODE_ENV: 'development',
            PORT: '5000',
            MONGO_URI: 'http://invalid-mongo-protocol:27017',
            JWT_SECRET: 'some_secret_key_12345',
            UPLOAD_DIR: 'uploads/'
        });

        const test1Valid = validRes.isValid &&
            prodInsecureRejected &&
            !invalidMongoRes.isValid &&
            !JSON.stringify(validRes.sanitizedReport).includes('a_very_long_secure_random_key');

        if (test1Valid) {
            console.log('  ✅ Test 1 Passed: Environment validator enforces requirements, rejects production defaults, and zeroes out secrets.');
            testsPassed++;
        } else {
            console.error('  ❌ Test 1 Failed: Environment validator issue:', { validRes, prodInsecureRejected, invalidMongoRes });
        }

        // -----------------------------------------------------------------
        // TEST 2: CORS, Exposed Headers & Production Origin Safeguards
        // -----------------------------------------------------------------
        console.log('\nTest 2: CORS policy and exposed headers (X-Request-Id, X-Total-Count)...');
        const corsRes = await apiRequest('GET', '/api/health', {
            'Origin': 'http://localhost:5173'
        });

        const allowOrigin = corsRes.headers['access-control-allow-origin'];
        const exposeHeaders = corsRes.headers['access-control-expose-headers'] || '';
        const hasReqIdExposed = exposeHeaders.includes('X-Request-Id');
        const hasTotalExposed = exposeHeaders.includes('X-Total-Count');

        if (allowOrigin === 'http://localhost:5173' && hasReqIdExposed && hasTotalExposed) {
            console.log(`  ✅ Test 2 Passed: CORS correctly allows authorized origins and exposes headers: "${exposeHeaders}".`);
            testsPassed++;
        } else {
            console.error('  ❌ Test 2 Failed: CORS headers mismatch:', {
                allowOrigin,
                exposeHeaders
            });
        }

        // -----------------------------------------------------------------
        // TEST 3: Health-Check Endpoint & Production Diagnostics
        // -----------------------------------------------------------------
        console.log('\nTest 3: Production health-check endpoint (/health & /api/health)...');
        const [h1, h2] = await Promise.all([
            apiRequest('GET', '/health'),
            apiRequest('GET', '/api/health')
        ]);

        const h1Valid = h1.status === 200 && h1.data.status === 'ok' && h1.data.database?.connected === true && h1.data.inventory?.verified77Rooms === true;
        const h2Valid = h2.status === 200 && h2.data.status === 'ok' && h2.data.socket?.initialized === true;

        if (h1Valid && h2Valid) {
            console.log(`  ✅ Test 3 Passed: Both /health and /api/health report 200 OK with full subsystem diagnostics.`);
            testsPassed++;
        } else {
            console.error('  ❌ Test 3 Failed: Health endpoints degraded or invalid:', { h1: h1.data, h2: h2.data });
        }

        // -----------------------------------------------------------------
        // TEST 4: Isolated Backup Drill & Media Manifest Verification
        // -----------------------------------------------------------------
        console.log('\nTest 4: Non-destructive isolated backup drill (MongoDB collections + Media)...');
        const backupResult = await performBackup({
            outDir: drillBackupDir,
            uploadsDir: path.join(__dirname, '../backend/uploads')
        });

        const manifestPath = path.join(drillBackupDir, 'manifest.json');
        const manifestExists = fs.existsSync(manifestPath);
        const manifest = manifestExists ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : null;

        const backupSuccess = backupResult.success &&
            manifest &&
            manifest.status === 'COMPLETED' &&
            Object.keys(manifest.collections).length > 10 &&
            Array.isArray(manifest.mediaFiles) &&
            manifest.mediaFiles.every(m => typeof m.sha256 === 'string' && m.sha256.length === 64);

        if (backupSuccess) {
            console.log(`  ✅ Test 4 Passed: Backup generated successfully (${Object.keys(manifest.collections).length} collections, ${manifest.mediaFiles.length} media files with verified SHA-256).`);
            testsPassed++;
        } else {
            console.error('  ❌ Test 4 Failed: Backup generation issue:', backupResult);
        }

        // -----------------------------------------------------------------
        // TEST 5: Isolated Restoration Drill & Primary Database Overwrite Protection
        // -----------------------------------------------------------------
        console.log('\nTest 5: Isolated restore drill & primary database overwrite safety guard...');
        // A. Primary DB Protection: must reject restoring directly onto 'hostelDB' without explicit flag
        let primaryProtectionTriggered = false;
        try {
            await performRestore({
                backupDir: drillBackupDir,
                targetDbUri: MONGO_URI,
                allowPrimaryOverwrite: false
            });
        } catch (guardErr) {
            primaryProtectionTriggered = guardErr.message.includes('Refusing to overwrite primary database');
        }

        // B. Restore into isolated test DB
        const restoreResult = await performRestore({
            backupDir: drillBackupDir,
            targetDbUri: DRILL_DB_URI,
            targetUploadsDir: drillRestoreUploadsDir,
            allowPrimaryOverwrite: true
        });

        const numCollections = Object.keys(restoreResult.restoredCounts || {}).length;
        const restoreSuccess = primaryProtectionTriggered &&
            restoreResult.success &&
            numCollections > 10 &&
            restoreResult.mediaVerification?.brokenReferencesCount === 0;

        if (restoreSuccess) {
            console.log(`  ✅ Test 5 Passed: Safety guard prevented primary DB overwrite; isolated test DB restored with ${numCollections} collections and 0 broken media references.`);
            testsPassed++;
        } else {
            console.error('  ❌ Test 5 Failed: Restore drill failed or protection failed:', {
                primaryProtectionTriggered,
                restoreResult
            });
        }

        // -----------------------------------------------------------------
        // CLEANUP OF TEST DRILL ARTIFACTS
        // -----------------------------------------------------------------
        console.log('\n[Cleanup] Cleaning up temporary drill test artifacts...');
        if (fs.existsSync(drillBackupDir)) {
            fs.rmSync(drillBackupDir, { recursive: true, force: true });
        }
        if (fs.existsSync(drillRestoreUploadsDir)) {
            fs.rmSync(drillRestoreUploadsDir, { recursive: true, force: true });
        }
        // Drop isolated drill test database
        try {
            const drillConn = await mongoose.createConnection(DRILL_DB_URI).asPromise();
            await drillConn.db.dropDatabase();
            await drillConn.close();
            console.log('  ✓ Dropped isolated drill database hostelDB_task11_drill_test');
        } catch (_) {}

        // -----------------------------------------------------------------
        // SUMMARY
        // -----------------------------------------------------------------
        console.log('\n=====================================================================');
        console.log(`  TASK 11 RESULTS: ${testsPassed} / ${totalTests} TESTS PASSED`);
        console.log('=====================================================================');

        if (testsPassed === totalTests) {
            console.log('🎉 All Task 11 deployment and disaster recovery tests passed successfully!');
            process.exit(0);
        } else {
            console.error(`❌ Some tests failed: ${totalTests - testsPassed} failure(s).`);
            process.exit(1);
        }
    } catch (err) {
        console.error('💥 Uncaught error during Task 11 test suite:', err);
        // Clean up even on error
        if (fs.existsSync(drillBackupDir)) fs.rmSync(drillBackupDir, { recursive: true, force: true });
        if (fs.existsSync(drillRestoreUploadsDir)) fs.rmSync(drillRestoreUploadsDir, { recursive: true, force: true });
        process.exit(1);
    }
}

runTests();
