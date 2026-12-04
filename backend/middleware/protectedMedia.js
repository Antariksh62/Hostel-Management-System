const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const Complaint = require("../models/Complaint");
const AntiRaggingCase = require("../models/AntiRaggingCase");
const { User } = require("../models/User");

const getRefreshSecret = () => process.env.JWT_REFRESH_SECRET || (process.env.JWT_SECRET + "_refresh_secret_key");

/**
 * Authenticates media requests via Bearer access token OR httpOnly refresh cookie (for browser <img>/<video> tags).
 * Never accepts tokens in URL query parameters.
 */
async function authenticateMediaRequest(req) {
    const bearerToken = req.header("Authorization")?.replace("Bearer ", "");
    if (bearerToken) {
        try {
            const decoded = jwt.verify(bearerToken, process.env.JWT_SECRET);
            if (decoded.token_type && decoded.token_type !== "access") {
                return { error: "Invalid token type", status: 401 };
            }
            const user = await User.findById(
                decoded.id,
                "role isActive departmentId authorizedDepartments dashboardPermissions grantedPermissions revokedPermissions prn doorNumber tokenInvalidBefore"
            ).lean();
            if (!user || user.isActive === false) {
                return { error: "Account inactive or unauthorized", status: 403, code: "ACCOUNT_DEACTIVATED" };
            }
            if (user.tokenInvalidBefore && decoded.iat && (decoded.iat * 1000) < new Date(user.tokenInvalidBefore).getTime()) {
                return { error: "Session has been revoked", status: 401, code: "SESSION_REVOKED" };
            }
            return { user };
        } catch (_) {
            return { error: "Invalid or expired authorization token", status: 401 };
        }
    }

    const cookieToken = req.cookies?.jwt;
    if (cookieToken) {
        try {
            const decoded = jwt.verify(cookieToken, getRefreshSecret());
            if (decoded.token_type !== "refresh") {
                return { error: "Invalid cookie token type", status: 401 };
            }
            const user = await User.findById(
                decoded.id,
                "role isActive departmentId authorizedDepartments dashboardPermissions grantedPermissions revokedPermissions prn doorNumber refreshTokenHash"
            ).lean();
            if (!user || user.isActive === false) {
                return { error: "Account inactive or unauthorized", status: 403, code: "ACCOUNT_DEACTIVATED" };
            }
            const presentedHash = crypto.createHash("sha256").update(cookieToken).digest("hex");
            if (!user.refreshTokenHash || user.refreshTokenHash !== presentedHash) {
                return { error: "Session revoked or expired", status: 401 };
            }
            return { user };
        } catch (_) {
            return { error: "Invalid or expired session cookie", status: 401 };
        }
    }

    return { error: "Authentication required to access complaint media", status: 401, code: "AUTH_REQUIRED" };
}

/**
 * Protects ALL uploaded media files.
 * - Unauthenticated requests are rejected (HTTP 401).
 * - Confidential / Anti-Ragging evidence is strictly isolated to Anti-Ragging clearance + owner.
 * - Standard complaint media is accessible only to authorized management, assigned/department staff, or the complaint owner/roommate.
 */
async function protectedMediaMiddleware(req, res, _next) {
    try {
        const safeFilename = path.basename(req.path);
        const uploadsDir = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, "..", "uploads"));
        const filePath = path.resolve(uploadsDir, safeFilename);

        if (!safeFilename || safeFilename === "uploads" || !filePath.startsWith(uploadsDir + path.sep) || !fs.existsSync(filePath)) {
            return res.status(404).json({ message: "File not found" });
        }

        const authResult = await authenticateMediaRequest(req);
        if (authResult.error) {
            return res.status(authResult.status).json({
                message: authResult.error,
                ...(authResult.code ? { code: authResult.code } : {})
            });
        }
        const user = authResult.user;
        const relativeUrl = `/uploads/${safeFilename}`;

        const [complaint, arCase] = await Promise.all([
            Complaint.findOne({
                $or: [
                    { "media.url": relativeUrl },
                    { "feedback.media.url": relativeUrl },
                    { image: relativeUrl },
                    { beforePhotos: relativeUrl },
                    { afterPhotos: relativeUrl }
                ]
            }).select("isAntiRagging isConfidential category studentId departmentId assignedTo doorNumber").lean(),
            AntiRaggingCase.findOne({
                $or: [
                    { "evidenceMedia.url": relativeUrl },
                    { "investigationNotes.attachments": relativeUrl }
                ]
            }).select("victimInfo assignedOfficer").lean()
        ]);

        const isComplaintConfidential = complaint && (
            complaint.isAntiRagging ||
            complaint.isConfidential ||
            (complaint.category && complaint.category.match(/ragging/i))
        );
        const isConfidential = Boolean(isComplaintConfidential || arCase);

        if (isConfidential) {
            const isRevokedAR = Array.isArray(user.revokedPermissions) && user.revokedPermissions.includes("ANTIRAGGING:VIEW");
            const hasAntiRaggingClearance = !isRevokedAR && (
                (user.dashboardPermissions || []).includes("ANTI_RAGGING") ||
                (user.grantedPermissions || []).includes("ANTIRAGGING:VIEW") ||
                user.role === "ANTI_RAGGING"
            );

            let isAuthorizedVictimOrStudent = false;
            if (complaint && complaint.studentId && String(complaint.studentId) === String(user._id)) {
                isAuthorizedVictimOrStudent = true;
            }
            if (arCase && arCase.victimInfo && arCase.victimInfo.prn && user.prn && String(arCase.victimInfo.prn).trim().toLowerCase() === String(user.prn).trim().toLowerCase()) {
                isAuthorizedVictimOrStudent = true;
            }

            if (hasAntiRaggingClearance || isAuthorizedVictimOrStudent) {
                return res.sendFile(filePath);
            }

            return res.status(403).json({
                message: "Access denied: Strictly confidential Anti-Ragging evidence clearance required",
                code: "ANTI_RAGGING_CONFIDENTIALITY_BOUNDARY"
            });
        }

        // Standard complaint media authorization
        if (["MAIN_ADMIN", "INCHARGE", "HEADWARDEN", "WARDEN"].includes(user.role)) {
            return res.sendFile(filePath);
        }

        if (!complaint) {
            return res.status(403).json({ message: "Access denied: Insufficient permissions for unlinked media" });
        }

        if (user.role === "WIFI_INCHARGE" || user.role === "STAFF") {
            const isAssigned = complaint.assignedTo && String(complaint.assignedTo) === String(user._id);
            const deptIdStr = String(complaint.departmentId || "");
            const isDeptMember = deptIdStr && (
                deptIdStr === String(user.departmentId || "") ||
                (user.authorizedDepartments || []).map(String).includes(deptIdStr)
            );
            if (isAssigned || isDeptMember || user.role === "WIFI_INCHARGE") {
                return res.sendFile(filePath);
            }
            return res.status(403).json({ message: "Access denied: Media belongs to another department" });
        }

        if (user.role === "STUDENT") {
            const isOwner = complaint.studentId && String(complaint.studentId) === String(user._id);
            const isRoommate = Boolean(user.doorNumber && complaint.doorNumber && user.doorNumber === complaint.doorNumber);
            if (isOwner || isRoommate) {
                return res.sendFile(filePath);
            }
            return res.status(403).json({ message: "Access denied: You can only view attachments for your own room's complaints" });
        }

        return res.status(403).json({ message: "Access denied" });
    } catch (err) {
        return res.status(500).json({ message: "Server error serving media", error: err.message });
    }
}

module.exports = protectedMediaMiddleware;
