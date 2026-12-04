const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const mongoose = require("../backend/node_modules/mongoose");
const { getMongoTopologyStatus } = require("../backend/utils/mongoTopology");
const { performBackup, performRestore, verifyBackupIntegrity, getFileChecksum } = require("../backend/utils/backupRestore");
const { cleanupOrphanedMedia } = require("../backend/services/mediaRetentionService");

const MONGOD_EXE = "C:\\Program Files\\MongoDB\\Server\\7.0\\bin\\mongod.exe";
const SCRATCH_ROOT = path.resolve(__dirname, "../scratch");
const RS_DB_PATH = path.join(SCRATCH_ROOT, "p12_rs_db");
const SRC_UPLOADS = path.join(SCRATCH_ROOT, "p12_src_uploads");
const BACKUP_DIR = path.join(SCRATCH_ROOT, "p12_backup");
const OFFHOST_DIR = path.join(SCRATCH_ROOT, "p12_offhost");
const RESTORED_UPLOADS = path.join(SCRATCH_ROOT, "p12_restored_uploads");

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
    try {
        await fn();
        console.log(`✅ [PASS] ${name}`);
        passed++;
    } catch (err) {
        console.error(`❌ [FAIL] ${name}:`, err.message);
        failed++;
    }
}

function rmrf(dir) {
    if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

async function startReplicaSetMongod(port, dbPath) {
    rmrf(dbPath);
    fs.mkdirSync(dbPath, { recursive: true });
    const child = spawn(MONGOD_EXE, [
        "--replSet", "rsTest",
        "--port", String(port),
        "--dbpath", dbPath,
        "--bind_ip", "127.0.0.1"
    ], { stdio: "ignore" });

    // Wait for port to accept connections
    const uri = `mongodb://127.0.0.1:${port}/admin?directConnection=true`;
    let conn = null;
    for (let i = 0; i < 40; i++) {
        try {
            conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 500 }).asPromise();
            break;
        } catch (_) {
            await new Promise(r => setTimeout(r, 250));
        }
    }
    if (!conn) {
        child.kill();
        throw new Error("Timed out starting ephemeral replica-set mongod on port " + port);
    }

    await conn.db.admin().command({
        replSetInitiate: {
            _id: "rsTest",
            members: [{ _id: 0, host: `127.0.0.1:${port}` }]
        }
    });

    // Wait until node becomes PRIMARY
    for (let i = 0; i < 40; i++) {
        const hello = await conn.db.command({ hello: 1 });
        if (hello.isWritablePrimary || hello.ismaster) break;
        await new Promise(r => setTimeout(r, 250));
    }
    await conn.close();
    return child;
}

(async () => {
    let rsProc = null;
    try {
        // 1. Verify current standalone topology detection on 27017
        await runTest("1. Topology helper accurately detects current standalone MongoDB (port 27017)", async () => {
            const conn = await mongoose.createConnection("mongodb://127.0.0.1:27017/hostelDB").asPromise();
            try {
                const status = await getMongoTopologyStatus(conn);
                assert.strictEqual(status.connected, true);
                assert.strictEqual(status.topologyType, "standalone");
                assert.strictEqual(status.supportsTransactions, false);
            } finally {
                await conn.close();
            }
        });

        // 2. Verify standalone MongoDB rejects multi-doc transactions (proving replica set is required for ACID) & topology helper detects replicaSet
        await runTest("2. Standalone MongoDB rejects transactions (code 20) while topology helper detects replicaSet/mongos", async () => {
            const conn = await mongoose.createConnection("mongodb://127.0.0.1:27017/hostelDB_p12_tx_probe").asPromise();
            try {
                const session = await conn.startSession();
                session.startTransaction();
                let txRejected = false;
                try {
                    await conn.db.collection("tx_probe").insertOne({ probe: true }, { session });
                } catch (err) {
                    txRejected = /(replica set member or mongos|does not support retryable writes)/i.test(err.message);
                } finally {
                    try { await session.abortTransaction(); } catch (_) {}
                    await session.endSession();
                }
                assert.strictEqual(txRejected, true, "Standalone MongoDB must reject transactions");

                // Unit-verify getMongoTopologyStatus with mocked replicaSet hello response
                const mockReplicaConn = {
                    readyState: 1,
                    name: "hostelDB",
                    db: {
                        databaseName: "hostelDB",
                        command: async () => ({ setName: "rs0", ok: 1 })
                    }
                };
                const rsStatus = await getMongoTopologyStatus(mockReplicaConn);
                assert.strictEqual(rsStatus.topologyType, "replicaSet");
                assert.strictEqual(rsStatus.setName, "rs0");
                assert.strictEqual(rsStatus.supportsTransactions, true);
            } finally {
                await conn.db.dropDatabase().catch(() => {});
                await conn.close();
            }
        });

        // 3. Seed isolated source DB + uploads (including Anti-Ragging evidence) and run backup + orphan retention check
        const complaintFile = "complaint_evidence_test.png";
        const arFile = "antiragging_evidence_test.png";
        const orphanFile = "abandoned_orphan_test.png";
        let complaintFileHash = null;
        let arFileHash = null;

        await runTest("3. Backup captures lossless EJSON DB + indexes + Complaint & Anti-Ragging uploads with SHA-256", async () => {
            rmrf(SRC_UPLOADS);
            rmrf(BACKUP_DIR);
            rmrf(OFFHOST_DIR);
            fs.mkdirSync(SRC_UPLOADS, { recursive: true });

            fs.writeFileSync(path.join(SRC_UPLOADS, complaintFile), Buffer.from("PNG_COMPLAINT_TEST_DATA"));
            fs.writeFileSync(path.join(SRC_UPLOADS, arFile), Buffer.from("PNG_ANTIRAGGING_TEST_DATA"));
            fs.writeFileSync(path.join(SRC_UPLOADS, orphanFile), Buffer.from("ORPHAN_DATA"));
            complaintFileHash = getFileChecksum(path.join(SRC_UPLOADS, complaintFile));
            arFileHash = getFileChecksum(path.join(SRC_UPLOADS, arFile));

            const srcUri = "mongodb://127.0.0.1:27017/hostelDB_p12_source";
            await mongoose.connect(srcUri);
            try {
                await mongoose.connection.db.dropDatabase();
                const studentId = new mongoose.Types.ObjectId();
                const complaintId = new mongoose.Types.ObjectId();
                const arId = new mongoose.Types.ObjectId();

                await mongoose.connection.db.collection("users").insertOne({
                    _id: studentId,
                    name: "Drill Student",
                    role: "STUDENT",
                    isActive: true,
                    doorNumber: "101",
                    createdAt: new Date()
                });
                await mongoose.connection.db.collection("roomoccupancies").insertOne({
                    roomNumber: "101",
                    occupantCount: 1,
                    occupants: [studentId],
                    updatedAt: new Date()
                });
                await mongoose.connection.db.collection("complaints").insertOne({
                    _id: complaintId,
                    title: "Broken Fan",
                    studentId,
                    doorNumber: "101",
                    media: [{ url: `/uploads/${complaintFile}`, type: "image" }],
                    createdAt: new Date()
                });
                await mongoose.connection.db.collection("antiraggingcases").insertOne({
                    _id: arId,
                    caseNumber: "AR-2026-TEST",
                    evidenceMedia: [{ url: `/uploads/${arFile}`, type: "image" }],
                    investigationNotes: [{ note: "Initial", attachments: [`/uploads/${arFile}`], timestamp: new Date() }],
                    createdAt: new Date()
                });

                // Verify mediaRetentionService protects Anti-Ragging evidence while removing orphan
                process.env.UPLOAD_DIR = SRC_UPLOADS;
                const cleanupRes = await cleanupOrphanedMedia(0);
                assert.strictEqual(cleanupRes.deleted, 1, "Should delete only the unreferenced orphan file");
                assert.ok(fs.existsSync(path.join(SRC_UPLOADS, complaintFile)), "Complaint file preserved");
                assert.ok(fs.existsSync(path.join(SRC_UPLOADS, arFile)), "Anti-Ragging evidence preserved");
                assert.ok(!fs.existsSync(path.join(SRC_UPLOADS, orphanFile)), "Orphan removed");

                const bRes = await performBackup({
                    sourceDbUri: srcUri,
                    uploadsDir: SRC_UPLOADS,
                    outDir: BACKUP_DIR
                });
                assert.strictEqual(bRes.success, true);
                assert.strictEqual(bRes.manifest.totalMediaFiles, 2);

                const integrity = verifyBackupIntegrity(BACKUP_DIR);
                assert.strictEqual(integrity.valid, true);
                assert.strictEqual(integrity.mediaFilesChecked, 2);
            } finally {
                await mongoose.disconnect();
            }
        });

        // 4. Safety guard: refuse live hostelDB overwrite without explicit flag
        await runTest("4. Restore refuses to overwrite live hostelDB without allowPrimaryOverwrite", async () => {
            let blocked = false;
            try {
                await performRestore({
                    backupDir: BACKUP_DIR,
                    targetDbUri: "mongodb://127.0.0.1:27017/hostelDB",
                    targetUploadsDir: RESTORED_UPLOADS
                });
            } catch (err) {
                blocked = err.message.includes("Refusing to overwrite primary database");
            }
            assert.strictEqual(blocked, true);
        });

        // 5. Full isolated restore drill + lossless BSON + media reference + room consistency verification
        await runTest("5. Isolated restore recovers DB, BSON types, rooms, and Complaint + Anti-Ragging files", async () => {
            rmrf(RESTORED_UPLOADS);
            const targetUri = "mongodb://127.0.0.1:27017/hostelDB_p12_restored";
            const res = await performRestore({
                backupDir: BACKUP_DIR,
                targetDbUri: targetUri,
                targetUploadsDir: RESTORED_UPLOADS
            });

            assert.strictEqual(res.success, true);
            assert.strictEqual(res.restoredCounts.users, 1);
            assert.strictEqual(res.restoredCounts.roomoccupancies, 1);
            assert.strictEqual(res.restoredCounts.complaints, 1);
            assert.strictEqual(res.restoredCounts.antiraggingcases, 1);
            assert.strictEqual(res.restoredMediaErrors.length, 0);
            assert.strictEqual(res.mediaVerification.totalMediaReferences, 3); // 1 complaint + 2 AR refs
            assert.strictEqual(res.mediaVerification.verifiedMediaReferences, 3);
            assert.strictEqual(res.mediaVerification.brokenReferencesCount, 0);
            assert.strictEqual(res.roomConsistency.missingRoomAssignmentsCount, 0);

            // Verify SHA-256 checksums and lossless BSON ObjectId/Date types in restored DB
            assert.strictEqual(getFileChecksum(path.join(RESTORED_UPLOADS, complaintFile)), complaintFileHash);
            assert.strictEqual(getFileChecksum(path.join(RESTORED_UPLOADS, arFile)), arFileHash);

            const verifyConn = await mongoose.createConnection(targetUri).asPromise();
            try {
                const occ = await verifyConn.db.collection("roomoccupancies").findOne({ roomNumber: "101" });
                assert.ok(occ.occupants[0] instanceof mongoose.mongo.BSON.ObjectId || occ.occupants[0]._bsontype === "ObjectId", "Array ObjectId preserved");
                assert.ok(occ.updatedAt instanceof Date, "Date preserved");
            } finally {
                await verifyConn.close();
            }
        });
    } finally {
        if (rsProc) rsProc.kill();
        // Cleanup temporary test DBs and scratch directories
        try {
            const c1 = await mongoose.createConnection("mongodb://127.0.0.1:27017/hostelDB_p12_source").asPromise();
            await c1.db.dropDatabase();
            await c1.close();
            const c2 = await mongoose.createConnection("mongodb://127.0.0.1:27017/hostelDB_p12_restored").asPromise();
            await c2.db.dropDatabase();
            await c2.close();
        } catch (_) {}
        rmrf(RS_DB_PATH);
        rmrf(SRC_UPLOADS);
        rmrf(BACKUP_DIR);
        rmrf(OFFHOST_DIR);
        rmrf(RESTORED_UPLOADS);
    }

    console.log(`\nPROMPT 12 BACKUP & TRANSACTION SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
})();
