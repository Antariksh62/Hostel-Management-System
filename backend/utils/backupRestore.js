const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const mongoose = require("mongoose");
const { EJSON } = require("bson");

/**
 * Calculates SHA-256 checksum of a file.
 */
function getFileChecksum(filePath) {
    if (!fs.existsSync(filePath)) return null;
    const hash = crypto.createHash("sha256");
    hash.update(fs.readFileSync(filePath));
    return hash.digest("hex");
}

/**
 * Resolves the configured uploads directory, respecting UPLOAD_DIR.
 */
function resolveUploadsDir(customDir) {
    return path.resolve(customDir || process.env.UPLOAD_DIR || path.join(__dirname, "..", "uploads"));
}

/**
 * Recursively collects all regular files under rootDir with POSIX relative paths.
 */
function listFilesRecursive(rootDir, baseDir = rootDir) {
    if (!fs.existsSync(rootDir)) return [];
    const results = [];
    const entries = fs.readdirSync(rootDir, { withFileTypes: true });
    for (const entry of entries) {
        const fullPath = path.join(rootDir, entry.name);
        if (entry.isDirectory()) {
            results.push(...listFilesRecursive(fullPath, baseDir));
        } else if (entry.isFile()) {
            const relPath = path.relative(baseDir, fullPath).split(path.sep).join("/");
            results.push({ fullPath, relPath });
        }
    }
    return results;
}

/**
 * Copies a directory recursively.
 */
function copyDirSync(src, dest) {
    if (!fs.existsSync(dest)) {
        fs.mkdirSync(dest, { recursive: true });
    }
    const entries = fs.readdirSync(src, { withFileTypes: true });
    for (const entry of entries) {
        const srcPath = path.join(src, entry.name);
        const destPath = path.join(dest, entry.name);
        if (entry.isDirectory()) {
            copyDirSync(srcPath, destPath);
        } else if (entry.isFile()) {
            fs.copyFileSync(srcPath, destPath);
        }
    }
}

/**
 * Performs a lossless BSON/EJSON backup of all MongoDB collections, indexes, and uploaded media.
 */
async function performBackup(options = {}) {
    const backupTimestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const outDir = path.resolve(options.outDir || path.join(__dirname, "..", "..", "backups", `backup_${backupTimestamp}`));
    const dbDir = path.join(outDir, "db");
    const mediaDir = path.join(outDir, "media");
    const uploadsDir = resolveUploadsDir(options.uploadsDir);

    fs.mkdirSync(dbDir, { recursive: true });
    fs.mkdirSync(mediaDir, { recursive: true });

    let disconnectOnFinish = false;
    if (mongoose.connection.readyState !== 1) {
        const sourceUri = options.sourceDbUri || process.env.MONGO_URI || process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/hostelDB";
        await mongoose.connect(sourceUri);
        disconnectOnFinish = true;
    }

    const db = mongoose.connection.db;
    const collections = await db.listCollections().toArray();
    const manifest = {
        backupId: `hostelhub_backup_${backupTimestamp}`,
        format: "EJSON_V2",
        timestamp: new Date().toISOString(),
        sourceDatabase: mongoose.connection.name,
        uploadsSourceDir: uploadsDir,
        collections: {},
        collectionIndexes: {},
        collectionChecksums: {},
        mediaFiles: [],
        totalMediaFiles: 0,
        status: "IN_PROGRESS"
    };

    try {
        // 1. Dump all database collections using lossless Extended JSON (preserves ObjectId, Date, Int32, etc.)
        for (const colInfo of collections) {
            const colName = colInfo.name;
            if (colName.startsWith("system.")) continue;

            const collection = db.collection(colName);
            const docs = await collection.find({}).toArray();
            const indexes = await collection.indexes().catch(() => []);
            const customIndexes = indexes
                .filter(idx => idx.name !== "_id_")
                .map(({ key, name, unique, sparse, expireAfterSeconds, partialFilterExpression }) => ({
                    key,
                    name,
                    ...(unique ? { unique } : {}),
                    ...(sparse ? { sparse } : {}),
                    ...(expireAfterSeconds !== undefined ? { expireAfterSeconds } : {}),
                    ...(partialFilterExpression ? { partialFilterExpression } : {})
                }));

            const ejsonPath = path.join(dbDir, `${colName}.ejson`);
            const serialized = EJSON.stringify(docs, { relaxed: false }, 2);
            fs.writeFileSync(ejsonPath, serialized, "utf8");

            manifest.collections[colName] = docs.length;
            manifest.collectionIndexes[colName] = customIndexes;
            manifest.collectionChecksums[colName] = getFileChecksum(ejsonPath);
        }

        // 2. Backup uploaded media files (complaint attachments + Anti-Ragging evidence + private docs) with SHA-256 checksums
        if (fs.existsSync(uploadsDir)) {
            const files = listFilesRecursive(uploadsDir);
            for (const { fullPath, relPath } of files) {
                if (path.basename(relPath).startsWith(".") || path.basename(relPath).startsWith("tmp_")) {
                    continue;
                }
                const destPath = path.join(mediaDir, ...relPath.split("/"));
                fs.mkdirSync(path.dirname(destPath), { recursive: true });
                fs.copyFileSync(fullPath, destPath);
                const checksum = getFileChecksum(destPath);
                manifest.mediaFiles.push({
                    filename: relPath,
                    sizeBytes: fs.statSync(destPath).size,
                    sha256: checksum
                });
            }
            manifest.totalMediaFiles = manifest.mediaFiles.length;
        }

        manifest.status = "COMPLETED";
        fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");

        return {
            success: true,
            backupPath: outDir,
            manifest
        };
    } finally {
        if (disconnectOnFinish) {
            await mongoose.disconnect();
        }
    }
}

/**
 * Verifies backup manifest, collection file checksums/parseability, and media SHA-256 checksums.
 */
function verifyBackupIntegrity(backupDir) {
    if (!backupDir || !fs.existsSync(backupDir)) {
        throw new Error(`Backup directory not found: ${backupDir}`);
    }
    const manifestPath = path.join(backupDir, "manifest.json");
    if (!fs.existsSync(manifestPath)) {
        throw new Error(`Manifest not found in backup directory: ${manifestPath}`);
    }

    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (manifest.status !== "COMPLETED") {
        throw new Error(`Backup manifest status is ${manifest.status}, expected COMPLETED`);
    }

    const dbDir = path.join(backupDir, "db");
    const mediaDir = path.join(backupDir, "media");
    const errors = [];

    for (const [colName, expectedCount] of Object.entries(manifest.collections || {})) {
        const ejsonPath = path.join(dbDir, `${colName}.ejson`);
        const legacyJsonPath = path.join(dbDir, `${colName}.json`);
        const dataPath = fs.existsSync(ejsonPath) ? ejsonPath : legacyJsonPath;

        if (!fs.existsSync(dataPath)) {
            errors.push(`Missing collection dump for ${colName}`);
            continue;
        }
        const expectedHash = manifest.collectionChecksums?.[colName];
        if (expectedHash) {
            const actualHash = getFileChecksum(dataPath);
            if (actualHash !== expectedHash) {
                errors.push(`Collection checksum mismatch for ${colName}`);
            }
        }
        try {
            const raw = fs.readFileSync(dataPath, "utf8");
            const docs = dataPath.endsWith(".ejson") ? EJSON.parse(raw, { relaxed: false }) : JSON.parse(raw);
            if (!Array.isArray(docs) || docs.length !== expectedCount) {
                errors.push(`Document count mismatch for ${colName}: expected ${expectedCount}, got ${Array.isArray(docs) ? docs.length : "non-array"}`);
            }
        } catch (parseErr) {
            errors.push(`Corrupt collection dump ${colName}: ${parseErr.message}`);
        }
    }

    for (const mediaEntry of manifest.mediaFiles || []) {
        const mediaPath = path.join(mediaDir, ...mediaEntry.filename.split("/"));
        if (!fs.existsSync(mediaPath)) {
            errors.push(`Missing media file in backup: ${mediaEntry.filename}`);
            continue;
        }
        const actualHash = getFileChecksum(mediaPath);
        if (mediaEntry.sha256 && actualHash !== mediaEntry.sha256) {
            errors.push(`Media SHA-256 mismatch for ${mediaEntry.filename}`);
        }
    }

    return {
        valid: errors.length === 0,
        backupId: manifest.backupId,
        collectionsChecked: Object.keys(manifest.collections || {}).length,
        mediaFilesChecked: (manifest.mediaFiles || []).length,
        errors
    };
}

/**
 * Restores a backup to a specified target database and target media directory.
 * Verifies backup integrity, restores lossless BSON documents + indexes, restores uploads,
 * and validates file references across BOTH Complaints and AntiRaggingCases plus RoomOccupancy consistency.
 */
async function performRestore(options = {}) {
    const backupDir = options.backupDir ? path.resolve(options.backupDir) : null;
    const targetDbUri = options.targetDbUri || "mongodb://127.0.0.1:27017/hostelDB_backup_drill_test";
    const targetUploadsDir = path.resolve(options.targetUploadsDir || path.join(__dirname, "..", "..", "test_uploads_restore"));

    const integrity = verifyBackupIntegrity(backupDir);
    if (!integrity.valid) {
        throw new Error(`Backup integrity check failed: ${integrity.errors.join("; ")}`);
    }

    const manifest = JSON.parse(fs.readFileSync(path.join(backupDir, "manifest.json"), "utf8"));
    const dbDir = path.join(backupDir, "db");
    const mediaDir = path.join(backupDir, "media");

    const targetConn = await mongoose.createConnection(targetDbUri).asPromise();
    try {
        const targetDb = targetConn.db;

        // Safety: refuse overwriting primary live database unless explicitly authorized
        if (targetDb.databaseName === "hostelDB" && !options.allowPrimaryOverwrite) {
            throw new Error("Refusing to overwrite primary database 'hostelDB' without explicit allowPrimaryOverwrite flag.");
        }

        const restoredCounts = {};

        // 1. Restore database collections + indexes
        for (const colName of Object.keys(manifest.collections || {})) {
            const ejsonPath = path.join(dbDir, `${colName}.ejson`);
            const legacyJsonPath = path.join(dbDir, `${colName}.json`);
            const dataPath = fs.existsSync(ejsonPath) ? ejsonPath : legacyJsonPath;

            const rawData = fs.readFileSync(dataPath, "utf8");
            const bsonDocs = dataPath.endsWith(".ejson")
                ? EJSON.parse(rawData, { relaxed: false })
                : JSON.parse(rawData, (key, value) => {
                    if (typeof value === "string") {
                        if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value)) return new Date(value);
                        if ((key === "_id" || key.endsWith("Id")) && /^[a-fA-F0-9]{24}$/.test(value)) {
                            return new mongoose.Types.ObjectId(value);
                        }
                    }
                    return value;
                });

            const collection = targetDb.collection(colName);
            await collection.deleteMany({});
            if (bsonDocs.length > 0) {
                await collection.insertMany(bsonDocs, { ordered: true });
            }

            // Recreate non-_id_ indexes captured in manifest
            const customIndexes = manifest.collectionIndexes?.[colName] || [];
            for (const idx of customIndexes) {
                const { key, ...opts } = idx;
                try {
                    await collection.createIndex(key, opts);
                } catch (_) {
                    // Ignore duplicate index spec if already present
                }
            }

            restoredCounts[colName] = bsonDocs.length;
        }

        // 2. Restore media directory & verify restored media checksums
        fs.mkdirSync(targetUploadsDir, { recursive: true });
        if (fs.existsSync(mediaDir)) {
            copyDirSync(mediaDir, targetUploadsDir);
        }

        const restoredMediaErrors = [];
        for (const mediaEntry of manifest.mediaFiles || []) {
            const restoredFilePath = path.join(targetUploadsDir, ...mediaEntry.filename.split("/"));
            if (!fs.existsSync(restoredFilePath)) {
                restoredMediaErrors.push(`Missing restored media file: ${mediaEntry.filename}`);
            } else if (mediaEntry.sha256 && getFileChecksum(restoredFilePath) !== mediaEntry.sha256) {
                restoredMediaErrors.push(`Restored media checksum mismatch: ${mediaEntry.filename}`);
            }
        }

        // 3. Media Reference Integrity Verification Pass (Complaints + AntiRaggingCases)
        let totalMediaReferences = 0;
        let verifiedMediaReferences = 0;
        const brokenReferences = [];

        const checkRef = (source, ownerId, label, url) => {
            if (!url) return;
            totalMediaReferences++;
            const filename = path.basename(url);
            const expectedPath = path.join(targetUploadsDir, filename);
            if (fs.existsSync(expectedPath)) {
                verifiedMediaReferences++;
            } else {
                brokenReferences.push({ ownerId: String(ownerId), label, source, url, expectedPath });
            }
        };

        const restoredComplaints = await targetDb.collection("complaints").find({}).toArray();
        for (const c of restoredComplaints) {
            if (Array.isArray(c.media)) c.media.forEach(m => checkRef("complaint.media", c._id, c.title, m?.url));
            if (c.image) checkRef("complaint.image", c._id, c.title, c.image);
            if (Array.isArray(c.feedback?.media)) c.feedback.media.forEach(m => checkRef("complaint.feedback.media", c._id, c.title, m?.url));
            if (Array.isArray(c.beforePhotos)) c.beforePhotos.forEach(p => checkRef("complaint.beforePhotos", c._id, c.title, p));
            if (Array.isArray(c.afterPhotos)) c.afterPhotos.forEach(p => checkRef("complaint.afterPhotos", c._id, c.title, p));
        }

        const restoredAntiRagging = await targetDb.collection("antiraggingcases").find({}).toArray();
        for (const ar of restoredAntiRagging) {
            if (Array.isArray(ar.evidenceMedia)) {
                ar.evidenceMedia.forEach(m => checkRef("antiragging.evidenceMedia", ar._id, ar.caseNumber, m?.url));
            }
            if (Array.isArray(ar.investigationNotes)) {
                ar.investigationNotes.forEach(note => {
                    if (Array.isArray(note.attachments)) {
                        note.attachments.forEach(att => checkRef("antiragging.investigationNotes.attachments", ar._id, ar.caseNumber, att));
                    }
                });
            }
        }

        // 4. Room Occupancy vs Active Student Consistency Check
        const activeStudents = await targetDb.collection("users").find(
            { role: "STUDENT", isActive: { $ne: false }, doorNumber: { $exists: true, $nin: [null, ""] } },
            { projection: { _id: 1, doorNumber: 1 } }
        ).toArray();
        const occDocs = await targetDb.collection("roomoccupancies").find({}).toArray();
        const occSet = new Set();
        for (const occ of occDocs) {
            for (const occId of occ.occupants || []) {
                occSet.add(`${occ.roomNumber}::${String(occId)}`);
            }
        }
        const missingRoomAssignments = activeStudents
            .filter(s => !occSet.has(`${String(s.doorNumber).trim()}::${String(s._id)}`))
            .map(s => ({ studentId: String(s._id), doorNumber: s.doorNumber }));

        return {
            success: brokenReferences.length === 0 && restoredMediaErrors.length === 0,
            backupId: manifest.backupId,
            targetDatabase: targetDb.databaseName,
            restoredCounts,
            restoredMediaErrors,
            mediaVerification: {
                totalMediaReferences,
                verifiedMediaReferences,
                brokenReferencesCount: brokenReferences.length,
                brokenReferences
            },
            roomConsistency: {
                activeAssignedStudents: activeStudents.length,
                roomOccupancyDocs: occDocs.length,
                missingRoomAssignmentsCount: missingRoomAssignments.length,
                missingRoomAssignments
            }
        };
    } finally {
        await targetConn.close();
    }
}

module.exports = {
    performBackup,
    performRestore,
    verifyBackupIntegrity,
    getFileChecksum,
    resolveUploadsDir
};
