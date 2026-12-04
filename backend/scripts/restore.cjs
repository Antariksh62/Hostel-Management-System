#!/usr/bin/env node
/**
 * Hostel Hub — Restore & Verification CLI
 * Restores a backup directory (EJSON + uploads) into an isolated target database and uploads directory.
 * Refuses to overwrite live 'hostelDB' unless --allow-primary-overwrite is explicitly passed.
 *
 * Usage:
 *   node backend/scripts/restore.cjs --backup <dir> [--target-uri <uri>] [--target-uploads <dir>] [--allow-primary-overwrite]
 */
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env"), quiet: true });

const { performRestore } = require("../utils/backupRestore");

function getArg(flag) {
    const idx = process.argv.indexOf(flag);
    return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : null;
}

(async () => {
    try {
        const backupDir = getArg("--backup");
        if (!backupDir) {
            console.error("Usage: node backend/scripts/restore.cjs --backup <dir> [--target-uri <uri>] [--target-uploads <dir>] [--allow-primary-overwrite]");
            process.exit(1);
        }

        const targetDbUri = getArg("--target-uri") || "mongodb://127.0.0.1:27017/hostelDB_restore_drill";
        const targetUploadsDir = getArg("--target-uploads") || path.resolve(__dirname, "../../test_uploads_restore");
        const allowPrimaryOverwrite = process.argv.includes("--allow-primary-overwrite");

        const result = await performRestore({
            backupDir,
            targetDbUri,
            targetUploadsDir,
            allowPrimaryOverwrite
        });

        console.log(JSON.stringify({
            status: result.success ? "SUCCESS" : "VERIFICATION_WARNINGS",
            backupId: result.backupId,
            targetDatabase: result.targetDatabase,
            collectionsRestored: Object.keys(result.restoredCounts).length,
            totalDocumentsRestored: Object.values(result.restoredCounts).reduce((a, b) => a + b, 0),
            restoredMediaErrors: result.restoredMediaErrors,
            mediaVerification: result.mediaVerification,
            roomConsistency: result.roomConsistency
        }, null, 2));

        process.exit(result.success ? 0 : 1);
    } catch (err) {
        console.error("[Restore] Error:", err.message);
        process.exit(1);
    }
})();
