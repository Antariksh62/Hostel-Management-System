/**
 * TASK 7 AUTOMATED TEST SUITE: HARDEN COMPLAINT MEDIA UPLOADS
 *
 * Tests:
 * 1. Valid image upload & safe server-side filename generation (HTTP 201)
 * 2. File signature / Magic-byte validation: Fake disguised images rejected (HTTP 400)
 * 3. File extension & MIME type whitelist enforcement (.exe/.sh rejected)
 * 4. Image size limit enforcement (> 10 MB rejected with HTTP 400)
 * 5. Path traversal prevention on media endpoints (/uploads/../../package.json -> 404)
 * 6. Confidential media access gatekeeping (Ordinary staff 403, Admin 200)
 * 7. Failed write cleanup (Zero orphaned files when database mutation fails)
 * 8. Orphaned media scanner & cleanup (removes unreferenced files from uploads directory)
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));
const jwt = require(path.join(__dirname, '../backend/node_modules/jsonwebtoken'));

const JWT_SECRET = process.env.JWT_SECRET || 'hostel_pict_jwt_super_secret_2024';
const BASE_URL = 'http://127.0.0.1:5000';
const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/hostelDB';
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, '../backend/uploads'));

const Complaint = require('../backend/models/Complaint');
const Department = require('../backend/models/Department');
const { User, Student } = require('../backend/models/User');
const StudentRoster = require('../backend/models/StudentRoster');
const { cleanupOrphanedMedia } = require('../backend/services/mediaRetentionService');

function generateToken(user) {
    return jwt.sign(
        { id: (user._id || user.id).toString(), role: user.role, email: user.email },
        JWT_SECRET,
        { expiresIn: '2h' }
    );
}

// 1x1 valid PNG buffer with real PNG header
const REAL_PNG_BUFFER = Buffer.from([
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
    0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4,
    0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41,
    0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00,
    0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE,
    0x42, 0x60, 0x82
]);

function buildMultipart(fields, files, boundary) {
    const CRLF = '\r\n';
    let body = Buffer.alloc(0);

    for (const [key, val] of Object.entries(fields)) {
        if (val === undefined || val === null) continue;
        const part = `--${boundary}${CRLF}` +
            `Content-Disposition: form-data; name="${key}"${CRLF}${CRLF}` +
            `${val}${CRLF}`;
        body = Buffer.concat([body, Buffer.from(part, 'utf8')]);
    }

    for (const file of files) {
        const header = `--${boundary}${CRLF}` +
            `Content-Disposition: form-data; name="${file.fieldname}"; filename="${file.filename}"${CRLF}` +
            `Content-Type: ${file.contentType}${CRLF}${CRLF}`;
        body = Buffer.concat([body, Buffer.from(header, 'utf8'), file.buffer, Buffer.from(CRLF, 'utf8')]);
    }

    body = Buffer.concat([body, Buffer.from(`--${boundary}--${CRLF}`, 'utf8')]);
    return body;
}

function sendMultipartRequest(endpoint, token, fields, files) {
    const boundary = `----WebKitFormBoundary${Date.now().toString(36)}`;
    const body = buildMultipart(fields, files, boundary);
    const url = new URL(endpoint, BASE_URL);

    return new Promise((resolve, reject) => {
        const headers = {
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            'Content-Length': body.length
        };
        if (token) headers['Authorization'] = `Bearer ${token}`;

        const req = http.request(url, { method: 'POST', headers }, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    const parsed = data ? JSON.parse(data) : {};
                    resolve({ status: res.statusCode, data: parsed });
                } catch (_) {
                    resolve({ status: res.statusCode, raw: data });
                }
            });
        });
        req.on('error', reject);
        req.write(body);
        req.end();
    });
}

function apiRequest(method, endpoint, token = null, body = null) {
    const url = new URL(endpoint, BASE_URL);
    return new Promise((resolve, reject) => {
        const headers = { 'Content-Type': 'application/json' };
        if (token) headers['Authorization'] = `Bearer ${token}`;

        const req = http.request(url, { method, headers }, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    const parsed = data ? JSON.parse(data) : {};
                    resolve({ status: res.statusCode, data: parsed, headers: res.headers });
                } catch (_) {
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
    console.log('  TASK 7: COMPLAINT MEDIA UPLOADS & STORAGE HARDENING TEST SUITE');
    console.log('=====================================================================');

    await mongoose.connect(MONGO_URI);
    let passed = 0;
    let failed = 0;

    const suffix = Date.now();
    const studentEmail = `t7_student_${suffix}@pict.edu`;
    const adminEmail = `t7_admin_${suffix}@pict.edu`;
    const plumberEmail = `t7_plumber_${suffix}@pict.edu`;

    await StudentRoster.create({
        prn: `PRN_T7_${suffix}`,
        name: 'Task7 Student',
        fullName: 'Task7 Student',
        email: studentEmail,
        rollNumber: `R_${suffix.toString().slice(-4)}`,
        branch: 'CE',
        year: 'FY',
        roomNumber: '205',
        doorNumber: '205',
        floor: 2,
        studentMobile: '9666666661',
        parentMobile: '9666666662',
        admissionStatus: 'APPROVED'
    });

    const studentUser = await Student.create({
        name: 'Task7 Student',
        fullName: 'Task7 Student',
        email: studentEmail,
        prn: `PRN_T7_${suffix}`,
        rollNumber: `R_${suffix.toString().slice(-4)}`,
        branch: 'CE',
        year: 'FY',
        role: 'STUDENT',
        doorNumber: '205',
        mobileNumber: '9666666661',
        profileComplete: true,
        isActive: true
    });

    const adminUser = await User.create({
        name: 'Task7 Admin',
        email: adminEmail,
        role: 'MAIN_ADMIN',
        isActive: true
    });

    let plumbingDept = await Department.findOne({ code: 'PLUMBING' });
    if (!plumbingDept) {
        plumbingDept = await Department.create({ name: 'Plumbing', code: 'PLUMBING', isActive: true });
    }

    const plumberUser = await User.create({
        name: 'Task7 Plumber',
        email: plumberEmail,
        role: 'STAFF',
        staffRole: 'Plumber',
        departmentId: plumbingDept._id,
        isActive: true
    });

    const studentToken = generateToken(studentUser);
    const adminToken = generateToken(adminUser);
    const plumberToken = generateToken(plumberUser);

    let savedFilename = null;
    let createdComplaintId = null;

    // ─── TEST 1: Valid Image Upload with Safe Server-Side Filename ────────────
    console.log('\n--- TEST 1: Valid Image Upload & Safe UUID Filename ---');
    try {
        const uploadRes = await sendMultipartRequest('/api/complaints', studentToken, {
            title: 'Water pipe dripping',
            description: 'Photo attached showing water leak under basin',
            category: 'Plumbing',
            doorNumber: '205',
            idempotencyKey: `t7-valid-${suffix}`
        }, [
            {
                fieldname: 'images',
                filename: 'user_exploit_../../hack.png',
                contentType: 'image/png',
                buffer: REAL_PNG_BUFFER
            }
        ]);

        const complaint = uploadRes.data?.complaint;
        createdComplaintId = complaint?._id;
        const mediaItem = complaint?.media?.[0];

        if (uploadRes.status === 201 && mediaItem && mediaItem.url) {
            savedFilename = path.basename(mediaItem.url);
            const savedPath = path.join(UPLOAD_DIR, savedFilename);
            const fileOnDisk = fs.existsSync(savedPath);

            // Verify safe UUID naming and no user-supplied traversal characters
            const isSafeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/i.test(savedFilename);

            if (fileOnDisk && isSafeUuid) {
                console.log(`✅ Passed: Valid image stored as safe UUID filename '${savedFilename}' (on disk: true)`);
                passed++;
            } else {
                console.error(`❌ Failed: Unsafe filename or file not found on disk:`, { savedFilename, isSafeUuid, fileOnDisk });
                failed++;
            }
        } else {
            console.error(`❌ Failed: Status ${uploadRes.status}, data:`, uploadRes.data);
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 1 Exception:', err.message);
        failed++;
    }

    // ─── TEST 2: Magic-Byte Validation Rejects Disguised Fake Files ───────────
    console.log('\n--- TEST 2: Magic-Byte Signature Validation (Fake Image Rejection) ---');
    try {
        const fakeScriptBuffer = Buffer.from('#!/bin/bash\necho "malicious code execution"\nexit 0\n');
        const countBefore = fs.readdirSync(UPLOAD_DIR).length;

        const fakeUploadRes = await sendMultipartRequest('/api/complaints', studentToken, {
            title: 'Test Disguised File',
            description: 'Shell script named fake.png',
            category: 'Plumbing',
            doorNumber: '205',
            idempotencyKey: `t7-fake-${suffix}`
        }, [
            {
                fieldname: 'images',
                filename: 'malicious.png',
                contentType: 'image/png',
                buffer: fakeScriptBuffer
            }
        ]);

        const countAfter = fs.readdirSync(UPLOAD_DIR).length;

        if (fakeUploadRes.status === 400 && countAfter === countBefore) {
            console.log(`✅ Passed: Disguised shell script rejected with HTTP 400: "${fakeUploadRes.data?.message}". Temporary file immediately deleted.`);
            passed++;
        } else {
            console.error(`❌ Failed: Status ${fakeUploadRes.status}, countBefore=${countBefore}, countAfter=${countAfter}:`, fakeUploadRes.data);
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 2 Exception:', err.message);
        failed++;
    }

    // ─── TEST 3: Pre-filter Rejects Unauthorized Extensions & MIME Types ──────
    console.log('\n--- TEST 3: Pre-Upload Extension & MIME Whitelist Enforcement ---');
    try {
        const exeUploadRes = await sendMultipartRequest('/api/complaints', studentToken, {
            title: 'Executable Upload Test',
            description: 'Attempting to upload .exe file',
            category: 'Plumbing',
            doorNumber: '205',
            idempotencyKey: `t7-exe-${suffix}`
        }, [
            {
                fieldname: 'images',
                filename: 'payload.exe',
                contentType: 'application/x-msdownload',
                buffer: Buffer.from('MZ executable binary payload')
            }
        ]);

        if (exeUploadRes.status === 400 && String(exeUploadRes.data?.message).includes('File type not allowed')) {
            console.log(`✅ Passed: .exe extension rejected by pre-upload filter with HTTP 400: "${exeUploadRes.data?.message}"`);
            passed++;
        } else {
            console.error(`❌ Failed: Expected 400 with 'File type not allowed', got ${exeUploadRes.status}:`, exeUploadRes.data);
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 3 Exception:', err.message);
        failed++;
    }

    // ─── TEST 4: Oversized Image Rejection (> 10 MB) ──────────────────────────
    console.log('\n--- TEST 4: Strict Size Limit Enforcement (Oversized Image > 10 MB) ---');
    try {
        // Create an 11 MB buffer with a valid PNG header
        const oversizedBuffer = Buffer.alloc(11 * 1024 * 1024);
        REAL_PNG_BUFFER.copy(oversizedBuffer, 0);

        const countBefore = fs.readdirSync(UPLOAD_DIR).length;

        const oversizedRes = await sendMultipartRequest('/api/complaints', studentToken, {
            title: 'Huge 11MB image',
            description: 'Should exceed 10MB limit',
            category: 'Plumbing',
            doorNumber: '205',
            idempotencyKey: `t7-huge-${suffix}`
        }, [
            {
                fieldname: 'images',
                filename: 'large_photo.png',
                contentType: 'image/png',
                buffer: oversizedBuffer
            }
        ]);

        const countAfter = fs.readdirSync(UPLOAD_DIR).length;

        if (oversizedRes.status === 400 && countAfter === countBefore && String(oversizedRes.data?.message).includes('exceeds maximum size limit of 10 MB')) {
            console.log(`✅ Passed: 11 MB image rejected with HTTP 400: "${oversizedRes.data?.message}". Temporary file immediately deleted.`);
            passed++;
        } else {
            console.error(`❌ Failed: Oversized upload not properly rejected:`, { status: oversizedRes.status, data: oversizedRes.data, countBefore, countAfter });
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 4 Exception:', err.message);
        failed++;
    }

    // ─── TEST 5: Path Traversal Prevention on Media Endpoints ─────────────────
    console.log('\n--- TEST 5: Path Traversal Prevention on Media Endpoints ---');
    try {
        const traversalRes1 = await apiRequest('GET', '/uploads/../../package.json');
        const traversalRes2 = await apiRequest('GET', '/uploads/..%2f..%2fbackend%2fserver.js');

        if (traversalRes1.status === 404 && traversalRes2.status === 404) {
            console.log('✅ Passed: Path traversal attempts (/uploads/../../package.json) safely blocked with HTTP 404.');
            passed++;
        } else {
            console.error('❌ Failed: Traversal attempt was not blocked with 404:', { res1: traversalRes1.status, res2: traversalRes2.status });
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 5 Exception:', err.message);
        failed++;
    }

    // ─── TEST 6: Confidential Anti-Ragging Media Gatekeeper ───────────────────
    console.log('\n--- TEST 6: Confidential Anti-Ragging Media Gatekeeper ---');
    try {
        // Upload confidential image under Anti-Ragging category
        const confidentialUploadRes = await sendMultipartRequest('/api/complaints', studentToken, {
            title: 'Confidential harassment evidence',
            description: 'Incident report with photo evidence',
            category: 'Anti-Ragging',
            doorNumber: '205',
            idempotencyKey: `t7-confidential-${suffix}`
        }, [
            {
                fieldname: 'images',
                filename: 'evidence.png',
                contentType: 'image/png',
                buffer: REAL_PNG_BUFFER
            }
        ]);

        const confComplaint = confidentialUploadRes.data?.complaint;
        const evidenceUrl = confComplaint?.media?.[0]?.url;

        // 6.1: Ordinary maintenance staff accessing confidential evidence is blocked (HTTP 403)
        const staffAccessRes = await apiRequest('GET', evidenceUrl, plumberToken);

        // 6.2: Authorized Administrator accessing confidential evidence succeeds (HTTP 200)
        const adminAccessRes = await apiRequest('GET', evidenceUrl, adminToken);

        // 6.3: Student owner accessing their own evidence succeeds (HTTP 200)
        const ownerAccessRes = await apiRequest('GET', evidenceUrl, studentToken);

        if (staffAccessRes.status === 403 && adminAccessRes.status === 200 && ownerAccessRes.status === 200) {
            console.log('✅ Passed: Maintenance staff blocked with HTTP 403 (ANTI_RAGGING_BOUNDARY); Admin and Owner successfully served media (HTTP 200).');
            passed++;
        } else {
            console.error('❌ Failed: Access gatekeeping mismatch:', {
                staffStatus: staffAccessRes.status,
                adminStatus: adminAccessRes.status,
                ownerStatus: ownerAccessRes.status
            });
            failed++;
        }

        if (confComplaint?._id) await Complaint.deleteOne({ _id: confComplaint._id });
    } catch (err) {
        console.error('❌ Test 6 Exception:', err.message);
        failed++;
    }

    // ─── TEST 7: Failed Database Write Cleanup (Zero Orphaned Files) ──────────
    console.log('\n--- TEST 7: Failed Database Write Cleanup (Zero Orphaned Files) ---');
    try {
        const countBefore = fs.readdirSync(UPLOAD_DIR).length;

        // Send invalid complaint (title too short for Joi validation) with valid image
        const failedSaveRes = await sendMultipartRequest('/api/complaints', studentToken, {
            title: 'x', // Fails Joi min(3) validation
            description: 'Failed save test',
            category: 'Plumbing',
            doorNumber: '205',
            idempotencyKey: `t7-fail-db-${suffix}`
        }, [
            {
                fieldname: 'images',
                filename: 'should_cleanup.png',
                contentType: 'image/png',
                buffer: REAL_PNG_BUFFER
            }
        ]);

        const countAfter = fs.readdirSync(UPLOAD_DIR).length;

        if (failedSaveRes.status === 400 && countAfter === countBefore) {
            console.log(`✅ Passed: When database validation failed, temporary file was immediately unlinked. Uploads directory file count unchanged.`);
            passed++;
        } else {
            console.error(`❌ Failed: File left orphaned after failed write: countBefore=${countBefore}, countAfter=${countAfter}`);
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 7 Exception:', err.message);
        failed++;
    }

    // ─── TEST 8: Automated Cleanup of Abandoned / Orphaned Media ──────────────
    console.log('\n--- TEST 8: Automated Cleanup of Abandoned / Orphaned Media ---');
    try {
        // Create an unreferenced file in UPLOAD_DIR
        const orphanedName = `abandoned_test_${suffix}.png`;
        const orphanedPath = path.join(UPLOAD_DIR, orphanedName);
        fs.writeFileSync(orphanedPath, REAL_PNG_BUFFER);

        // Run cleanup with maxAgeMinutes = 0 so test file is processed immediately
        const cleanupResult = await cleanupOrphanedMedia(0);
        const existsAfter = fs.existsSync(orphanedPath);

        if (cleanupResult.deleted >= 1 && !existsAfter) {
            console.log(`✅ Passed: cleanupOrphanedMedia() detected and safely removed unreferenced abandoned file '${orphanedName}'.`);
            passed++;
        } else {
            console.error(`❌ Failed: Orphaned file was not removed: exists=${existsAfter}, result:`, cleanupResult);
            failed++;
        }
    } catch (err) {
        console.error('❌ Test 8 Exception:', err.message);
        failed++;
    }

    // ─── Cleanup ─────────────────────────────────────────────────────────────
    if (savedFilename) {
        const p = path.join(UPLOAD_DIR, savedFilename);
        if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    if (createdComplaintId) await Complaint.deleteOne({ _id: createdComplaintId });
    await Student.deleteOne({ _id: studentUser._id });
    await User.deleteMany({ _id: { $in: [adminUser._id, plumberUser._id] } });
    await StudentRoster.deleteOne({ email: studentEmail });
    await mongoose.connection.close();

    console.log('\n=====================================================================');
    console.log(`  TASK 7 TEST RESULTS: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    console.log('=====================================================================');

    process.exit(failed > 0 ? 1 : 0);
}

runTests().catch(err => {
    console.error('Fatal test error:', err);
    process.exit(1);
});
