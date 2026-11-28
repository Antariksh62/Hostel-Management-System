const multer = require("multer");
const path = require("path");
const fs = require("fs");
const { v4: uuidv4 } = require("uuid");
const FileType = require("file-type");
const logger = require("../utils/logger");

// ─── Allowed MIME types and extensions ───────────────────────────────────────
const ALLOWED_IMAGE_MIME = new Set([
    "image/jpeg", "image/png", "image/gif", "image/webp",
    "image/heic", "image/heif", "image/bmp", "image/tiff"
]);

const ALLOWED_VIDEO_MIME = new Set([
    "video/mp4", "video/webm", "video/quicktime", "video/x-matroska",
    "video/avi", "video/3gpp", "video/mpeg", "video/ogg", "video/x-msvideo"
]);

const ALL_ALLOWED_MIME = new Set([...ALLOWED_IMAGE_MIME, ...ALLOWED_VIDEO_MIME]);
const ALLOWED_EXTS = new Set([
    ".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic", ".heif", ".bmp",
    ".mp4", ".webm", ".mov", ".mkv", ".avi", ".3gp", ".mpeg", ".mpg", ".ogv"
]);

const MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB per image
const MAX_VIDEO_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB per video

// ─── Storage: UUID filenames (no user-controlled strings hit the filesystem) ───
const uploadDir = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, "../uploads"));
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadDir),
    filename: (_req, _file, cb) => {
        // Temporary safe UUID without user extension until verified by magic-byte checker
        cb(null, `tmp_${uuidv4()}`);
    }
});

// ─── Pre-upload MIME & Extension filter ──────────────────────────────────────
const fileFilter = (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (ALL_ALLOWED_MIME.has(file.mimetype) || ALLOWED_EXTS.has(ext)) {
        cb(null, true);
    } else {
        cb(new Error(
            "File type not allowed. Accepted: images (jpeg/png/gif/webp/heic) and videos (mp4/webm/mov/mkv/avi)."
        ));
    }
};

// ─── Multer instance ─────────────────────────────────────────────────────────
const upload = multer({
    storage,
    limits: {
        fileSize: MAX_VIDEO_SIZE_BYTES, // Upper ceiling handled at stream level (50 MB)
        files: 6                         // 5 images + 1 video max
    },
    fileFilter
});

// ─── Post-upload magic-byte, size & extension validation ─────────────────────
const validateFileMagicBytes = async (req, res, next) => {
    const allFiles = [
        ...(req.files?.images || []),
        ...(req.files?.video || []),
        req.file                        // backward compat with upload.single()
    ].filter(Boolean);

    const cleanupAll = () => {
        for (const f of allFiles) {
            try {
                if (f.path && fs.existsSync(f.path)) fs.unlinkSync(f.path);
            } catch (_) {}
        }
    };

    for (const file of allFiles) {
        try {
            // 1. Strict size checks per media type
            const isVideoField = file.fieldname === "video" || file.mimetype.startsWith("video/");
            const maxAllowedSize = isVideoField ? MAX_VIDEO_SIZE_BYTES : MAX_IMAGE_SIZE_BYTES;

            if (file.size > maxAllowedSize) {
                cleanupAll();
                logger.warn(`[UploadDiagnostics] File size limit exceeded: originalName=${file.originalname}, field=${file.fieldname}, sizeBytes=${file.size}, maxAllowed=${maxAllowedSize}, requestId=${req.id || 'N/A'}`);
                const limitMb = isVideoField ? 50 : 10;
                return res.status(400).json({
                    message: `${isVideoField ? "Video" : "Image"} file "${file.originalname}" exceeds maximum size limit of ${limitMb} MB.`
                });
            }

            // 2. Real file signature (magic bytes) validation via file-type
            const type = await FileType.fromFile(file.path);

            if (!type || !ALL_ALLOWED_MIME.has(type.mime)) {
                cleanupAll();
                logger.warn(`[UploadDiagnostics] Security signature validation failed: originalName=${file.originalname}, declaredMime=${file.mimetype}, detectedMime=${type?.mime || 'unknown'}, size=${file.size}, requestId=${req.id || 'N/A'}`);
                return res.status(400).json({
                    message: `File "${file.originalname}" failed security validation. File signature did not match an authorized image or video format.`
                });
            }

            // 3. Field consistency verification (cannot upload video into images field or vice versa)
            if (file.fieldname === "images" && !type.mime.startsWith("image/")) {
                cleanupAll();
                return res.status(400).json({
                    message: `File "${file.originalname}" is not a valid image format.`
                });
            }
            if (file.fieldname === "video" && !type.mime.startsWith("video/")) {
                cleanupAll();
                return res.status(400).json({
                    message: `File "${file.originalname}" is not a valid video format.`
                });
            }

            // 4. Safe server-side rename with verified extension & path traversal prevention
            const safeExt = type.ext || (type.mime.startsWith("image/") ? "jpg" : "mp4");
            const safeBaseName = uuidv4();
            const safeFilename = `${safeBaseName}.${safeExt}`;
            const safePath = path.join(uploadDir, safeFilename);

            if (fs.existsSync(file.path)) {
                fs.renameSync(file.path, safePath);
            }

            // Update file object for downstream controllers
            file.path = safePath;
            file.filename = safeFilename;
            file.mimetype = type.mime;

        } catch (err) {
            cleanupAll();
            logger.error(`Error during file verification: ${err.message}`);
            return res.status(500).json({ message: "Error processing uploaded media." });
        }
    }
    next();
};

module.exports = {
    upload,
    validateFileMagicBytes,
    MAX_IMAGE_SIZE_BYTES,
    MAX_VIDEO_SIZE_BYTES
};
