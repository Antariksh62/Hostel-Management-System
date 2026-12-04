const fs = require("fs");
const path = require("path");
const Complaint = require("../models/Complaint");
const AntiRaggingCase = require("../models/AntiRaggingCase");
const logger = require("../utils/logger");

let isCleaning = false;

/**
 * Scans the uploads directory and safely removes unmanaged, abandoned or orphaned
 * files that are older than maxAgeMinutes and not referenced by any complaint document.
 */
async function cleanupOrphanedMedia(maxAgeMinutes = 60) {
    if (isCleaning) {
        logger.warn("[MediaCleanup] Previous cleanup run still active. Skipping concurrent execution.");
        return { scanned: 0, deleted: 0, skipped: true };
    }
    isCleaning = true;
    try {
        const uploadDir = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, "..", "uploads"));
        if (!fs.existsSync(uploadDir)) return { scanned: 0, deleted: 0 };

        const files = fs.readdirSync(uploadDir);
        const cutoffTime = maxAgeMinutes <= 0
            ? Date.now() + 5000 // Include newly created files in immediate cleanup/drill mode
            : Date.now() - (maxAgeMinutes * 60 * 1000);
        let deletedCount = 0;
        let scannedCount = 0;

        for (const filename of files) {
            if (filename === ".gitkeep" || filename.startsWith(".")) continue;

            const filePath = path.join(uploadDir, filename);
            let stats;
            try {
                stats = fs.statSync(filePath);
            } catch (_) {
                continue;
            }

            if (!stats.isFile()) continue;
            scannedCount++;

            // Only inspect files older than cutoffTime to prevent removing files mid-upload
            if (stats.mtimeMs > cutoffTime) {
                continue;
            }

            const relativeUrl = `/uploads/${filename}`;
            const [existsInComplaint, existsInAntiRagging] = await Promise.all([
                Complaint.exists({
                    $or: [
                        { "media.url": relativeUrl },
                        { "feedback.media.url": relativeUrl },
                        { image: relativeUrl },
                        { beforePhotos: relativeUrl },
                        { afterPhotos: relativeUrl }
                    ]
                }),
                AntiRaggingCase.exists({
                    $or: [
                        { "evidenceMedia.url": relativeUrl },
                        { "investigationNotes.attachments": relativeUrl }
                    ]
                })
            ]);

            if (!existsInComplaint && !existsInAntiRagging) {
                try {
                    fs.unlinkSync(filePath);
                    deletedCount++;
                } catch (unlinkErr) {
                    logger.warn(`[MediaCleanup] Failed to unlink orphaned file ${filename}: ${unlinkErr.message}`);
                }
            }
        }

        if (deletedCount > 0) {
            logger.info(`[MediaCleanup] Successfully cleaned up ${deletedCount} abandoned/orphaned media files older than ${maxAgeMinutes} minutes.`);
        }

        return { scanned: scannedCount, deleted: deletedCount };
    } catch (err) {
        logger.error(`[MediaCleanup] Error during orphaned media cleanup: ${err.message}`);
        return { scanned: 0, deleted: 0, error: err.message };
    } finally {
        isCleaning = false;
    }
}

module.exports = { cleanupOrphanedMedia };
