#!/usr/bin/env node
/**
 * Hostel Hub — Backup CLI
 * Creates a lossless EJSON MongoDB + uploads backup with SHA-256 manifest,
 * verifies its integrity, and optionally copies it to an off-host BACKUP_DEST_DIR.
 *
 * Usage:
 *   node backend/scripts/backup.cjs [--out <dir>] [--offhost <dir>]
 * Never prints MONGO_URI or backup credentials.
 */
const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env"), quiet: true });

const { performBackup, verifyBackupIntegrity } = require("../utils/backupRestore");

function getArg(flag) {
    const idx = process.argv.indexOf(flag);
    return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : null;
}

function copyDirRecursive(src, dest) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
        const s = path.join(src, entry.name);
        const d = path.join(dest, entry.name);
        if (entry.isDirectory()) copyDirRecursive(s, d);
        else if (entry.isFile()) fs.copyFileSync(s, d);
    }
}

(async () => {
    try {
        const outDir = getArg("--out");
        const offhostBase = getArg("--offhost") || process.env.BACKUP_DEST_DIR || null;

        const result = await performBackup({
            ...(outDir ? { outDir } : {})
        });

        const integrity = verifyBackupIntegrity(result.backupPath);
        if (!integrity.valid) {
            console.error("[Backup] Integrity verification FAILED:", integrity.errors);
            process.exit(1);
        }

        let offhostCopyPath = null;
        if (offhostBase) {
            const resolvedOffhost = path.resolve(offhostBase, path.basename(result.backupPath));
            copyDirRecursive(result.backupPath, resolvedOffhost);
            const offhostVerify = verifyBackupIntegrity(resolvedOffhost);
            if (!offhostVerify.valid) {
                console.error("[Backup] Off-host copy integrity FAILED:", offhostVerify.errors);
                process.exit(1);
            }
            offhostCopyPath = resolvedOffhost;
        }

        console.log(JSON.stringify({
            status: "SUCCESS",
            backupId: result.manifest.backupId,
            backupPath: result.backupPath,
            offhostCopyPath,
            collectionsCount: Object.keys(result.manifest.collections).length,
            totalDocuments: Object.values(result.manifest.collections).reduce((a, b) => a + b, 0),
            totalMediaFiles: result.manifest.totalMediaFiles,
            integrityVerified: integrity.valid
        }, null, 2));
        process.exit(0);
    } catch (err) {
        console.error("[Backup] Error:", err.message);
        process.exit(1);
    }
})();
