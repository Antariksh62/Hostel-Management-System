const { User } = require("../models/User");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const generateTokens = require("../utils/generateTokens");
const { getEffectivePermissions } = require("../services/permissionService");

// Read at call-time so dotenv is guaranteed to have run already
const getJwtSecret = () => process.env.JWT_SECRET;
const getRefreshSecret = () => process.env.JWT_REFRESH_SECRET || (process.env.JWT_SECRET + "_refresh_secret_key");

exports.register = async (_req, res) => {
    return res.status(403).json({
        message: "Public registration for Staff, Warden, or Administrative accounts is disabled. Accounts must be provisioned by an authorized administrator.",
        code: "PUBLIC_REGISTRATION_DISABLED"
    });
};

exports.login = async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({ message: "Email and password are required" });
        }

        const cleanEmail = email.toLowerCase().trim();

        let user = await User.findOne({ email: cleanEmail });
        if (process.env.NODE_ENV === "development") {
            if (!user && (cleanEmail === "admin@pict.edu" || cleanEmail === "admin@hostel.com")) {
                user = await User.findOne({ email: "mainadmin@pict.edu" });
            }
            if (!user && cleanEmail === "warden@hostel.com") {
                user = await User.findOne({ email: "warden@pict.edu" });
            }
            if (!user && cleanEmail === "incharge@hostel.com") {
                user = await User.findOne({ email: "incharge@pict.edu" });
            }
            if (!user && cleanEmail === "staff@hostel.com") {
                user = await User.findOne({ email: "staff@pict.edu" });
            }
        }

        if (!user) return res.status(400).json({ message: "Invalid email or password" });

        // Block students without a configured password from using password login
        if (user.role === "STUDENT" && !user.password) {
            return res.status(403).json({ message: "Students without a configured password must login via the OTP portal. Use the Student Login option." });
        }

        // Block deactivated accounts from logging in
        if (user.isActive === false) {
            return res.status(403).json({
                message: "Your account has been deactivated. Please contact Administration.",
                code: "ACCOUNT_DEACTIVATED"
            });
        }

        // Check password with stored hash and dev master fallbacks
        let isMatch = false;
        if (user.password) {
            isMatch = await bcrypt.compare(password, user.password);
        }

        if (!isMatch && process.env.NODE_ENV === "development" && process.env.ALLOW_DEV_MASTER_PASSWORDS === "true") {
            // Explicitly opted-in development master fallbacks only
            if (password === "Admin@123" || password === "Incharge@123" || password === "Password@123" || password === "admin") {
                isMatch = true;
            }
        }

        if (!isMatch) return res.status(400).json({ message: "Invalid email or password" });

        // Populate department details if assigned
        const populatedUser = await User.findById(user._id).populate("departmentId", "name code template").lean();

        // Create tokens
        const accessToken = await generateTokens(res, user);
        const permissions = await getEffectivePermissions(user);

        res.json({
            token: accessToken,
            user: {
                id: user._id,
                name: user.name || user.fullName,
                fullName: user.fullName || user.name,
                email: user.email,
                role: user.role,
                doorNumber: user.doorNumber || null,
                prn: user.prn || null,
                rollNumber: user.rollNumber || null,
                year: user.year || null,
                branch: user.branch || null,
                departmentId: populatedUser?.departmentId?._id || user.departmentId || null,
                department: populatedUser?.departmentId?.name || null,
                departmentName: populatedUser?.departmentId?.name || null,
                departmentCode: populatedUser?.departmentId?.code || null,
                authorizedDepartments: user.authorizedDepartments || [],
                staffRole: user.staffRole || user.designation || "Technician",
                designation: user.designation || user.staffRole || "Technician",
                employeeId: user.employeeId || "",
                phoneNumber: user.phoneNumber || user.mobileNumber || "",
                isSupervisor: Boolean(user.isSupervisor),
                dashboardPermissions: user.dashboardPermissions || [],
                grantedPermissions: user.grantedPermissions || [],
                revokedPermissions: user.revokedPermissions || [],
                permissions,
                preferredLanguage: user.preferredLanguage || "en",
                isActive: user.isActive !== false
            }
        });
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

exports.getMe = async (req, res) => {
    try {
        const user = await User.findById(req.user.id).populate("departmentId", "name code template").lean();
        if (!user) return res.status(404).json({ message: "User not found" });

        if (user.isActive === false) {
            return res.status(403).json({
                message: "Your account has been deactivated. Please contact Administration.",
                code: "ACCOUNT_DEACTIVATED"
            });
        }

        res.json({
            success: true,
            user: {
                id: user._id,
                name: user.name || user.fullName,
                fullName: user.fullName || user.name,
                email: user.email,
                role: user.role,
                doorNumber: user.doorNumber || null,
                prn: user.prn || null,
                institution: user.institution || (user.email && user.email.endsWith("@ms.pict.edu") ? "PICT" : "External"),
                ...(user.role === "STUDENT" ? {
                    branch: user.branch || null,
                    joiningYear: user.joiningYear || null,
                    rollNumber: user.rollNumber || null,
                    classDiv: user.classDiv || null,
                    year: user.year || null,
                    mobileNumber: user.mobileNumber || null,
                    profileComplete: Boolean(user.profileComplete),
                } : {}),
                isHostelResident: Boolean(user.isHostelResident),
                hostelAdmissionStatus: user.hostelAdmissionStatus || (user.isHostelResident ? "ACTIVE" : "NOT_ADMITTED"),
                departmentId: user.departmentId?._id || null,
                department: user.departmentId?.name || null,
                departmentName: user.departmentId?.name || null,
                departmentCode: user.departmentId?.code || null,
                authorizedDepartments: user.authorizedDepartments || [],
                staffRole: user.staffRole || user.designation || "Technician",
                designation: user.designation || user.staffRole || "Technician",
                employeeId: user.employeeId || "",
                phoneNumber: user.phoneNumber || user.mobileNumber || "",
                isSupervisor: Boolean(user.isSupervisor),
                dashboardPermissions: user.dashboardPermissions || [],
                grantedPermissions: user.grantedPermissions || [],
                revokedPermissions: user.revokedPermissions || [],
                permissions: req.user.permissions || [],
                preferredLanguage: user.preferredLanguage || "en",
                isActive: user.isActive !== false
            }
        });
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

exports.refresh = async (req, res) => {
    try {
        const refreshToken = req.cookies?.jwt || req.body?.refreshToken;
        if (!refreshToken) {
            return res.status(401).json({ message: "Unauthorized: No refresh token provided" });
        }

        const refreshSecret = getRefreshSecret();
        let decoded;
        try {
            decoded = jwt.verify(refreshToken, refreshSecret);
        } catch (_verifyErr) {
            res.clearCookie("jwt", {
                httpOnly: true,
                secure: process.env.NODE_ENV === "production",
                sameSite: "strict"
            });
            return res.status(403).json({ message: "Forbidden: Invalid or expired refresh token" });
        }

        // Reject access tokens presented to the refresh endpoint
        if (decoded.token_type !== "refresh") {
            return res.status(403).json({
                message: "Forbidden: Invalid token type for refresh. Access tokens cannot be used to refresh sessions.",
                code: "INVALID_TOKEN_TYPE"
            });
        }

        const user = await User.findById(decoded.id);
        if (!user) {
            res.clearCookie("jwt", {
                httpOnly: true,
                secure: process.env.NODE_ENV === "production",
                sameSite: "strict"
            });
            return res.status(401).json({ message: "Unauthorized: User not found" });
        }

        // Reject deactivated accounts from refreshing tokens
        if (user.isActive === false) {
            res.clearCookie("jwt", {
                httpOnly: true,
                secure: process.env.NODE_ENV === "production",
                sameSite: "strict"
            });
            return res.status(403).json({
                message: "Your account has been deactivated. Please contact Administration.",
                code: "ACCOUNT_DEACTIVATED"
            });
        }

        // Reject refresh tokens issued before explicit session revocation ("sign out everywhere")
        if (user.tokenInvalidBefore && decoded.iat && (decoded.iat * 1000) < new Date(user.tokenInvalidBefore).getTime()) {
            res.clearCookie("jwt", {
                httpOnly: true,
                secure: process.env.NODE_ENV === "production",
                sameSite: "strict"
            });
            return res.status(401).json({
                message: "Session has been revoked. Please sign in again.",
                code: "SESSION_REVOKED"
            });
        }

        // Reject checked-out or roster-revoked hostel students from refreshing
        if (user.role === "STUDENT") {
            if (user.hostelAdmissionStatus === "CHECKED_OUT") {
                res.clearCookie("jwt", {
                    httpOnly: true,
                    secure: process.env.NODE_ENV === "production",
                    sameSite: "strict"
                });
                return res.status(403).json({
                    message: "Hostel residency has ended. Please sign in again if eligible.",
                    code: "ELIGIBILITY_REVOKED"
                });
            }
            if (user.isHostelResident && user.email) {
                const StudentRoster = require("../models/StudentRoster");
                const roster = await StudentRoster.findOne({ email: user.email.toLowerCase() }, "admissionStatus").lean();
                if (!roster || roster.admissionStatus === "REVOKED" || roster.admissionStatus === "REJECTED") {
                    res.clearCookie("jwt", {
                        httpOnly: true,
                        secure: process.env.NODE_ENV === "production",
                        sameSite: "strict"
                    });
                    return res.status(403).json({
                        message: "Access revoked: Your hostel admission eligibility has been revoked.",
                        code: "ELIGIBILITY_REVOKED"
                    });
                }
            }
        }

        // Reuse Detection: Check if presented refresh token matches the user's active token hash
        const presentedHash = crypto.createHash("sha256").update(refreshToken).digest("hex");
        if (!user.refreshTokenHash || user.refreshTokenHash !== presentedHash) {
            // Potential token reuse / theft or already logged out: invalidate active token and clear cookie
            user.refreshTokenHash = null;
            await user.save();
            res.clearCookie("jwt", {
                httpOnly: true,
                secure: process.env.NODE_ENV === "production",
                sameSite: "strict"
            });
            return res.status(403).json({
                message: "Refresh token has already been rotated or invalidated. Please log in again.",
                code: "TOKEN_REUSE_DETECTED"
            });
        }

        // Refresh-Token Rotation: Mint fresh access token AND fresh refresh token
        const newAccessToken = jwt.sign(
            { id: user._id, role: user.role, email: user.email, token_type: "access" },
            getJwtSecret(),
            { expiresIn: "15m" }
        );

        const newJti = crypto.randomUUID();
        const newRefreshToken = jwt.sign(
            { id: user._id, token_type: "refresh", jti: newJti },
            refreshSecret,
            { expiresIn: "7d" }
        );

        const newHash = crypto.createHash("sha256").update(newRefreshToken).digest("hex");
        user.refreshTokenHash = newHash;
        await user.save();

        res.cookie("jwt", newRefreshToken, {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "strict",
            maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
        });

        res.json({ token: newAccessToken });
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

exports.logout = async (req, res) => {
    try {
        let userId = null;
        const refreshToken = req.cookies?.jwt;
        if (refreshToken) {
            try {
                const decoded = jwt.verify(refreshToken, getRefreshSecret());
                if (decoded && decoded.id) userId = decoded.id;
            } catch (_) {
                const decoded = jwt.decode(refreshToken);
                if (decoded && decoded.id) userId = decoded.id;
            }
        }
        if (!userId) {
            const accessToken = req.header("Authorization")?.replace("Bearer ", "");
            if (accessToken) {
                try {
                    const decoded = jwt.verify(accessToken, getJwtSecret());
                    if (decoded && decoded.id) userId = decoded.id;
                } catch (_) {}
            }
        }
        if (userId) {
            await User.findByIdAndUpdate(userId, { $set: { refreshTokenHash: null } });
            try {
                const { disconnectUserSockets } = require("../socket");
                disconnectUserSockets(userId);
            } catch (_) {}
        }
        res.clearCookie("jwt", {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "strict"
        });
        res.json({ message: "Logged out successfully" });
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

exports.logoutAllSessions = async (req, res) => {
    try {
        const now = new Date();
        await User.findByIdAndUpdate(req.user.id, {
            $set: {
                refreshTokenHash: null,
                tokenInvalidBefore: now,
                stepUpVerifiedAt: null
            }
        });
        try {
            const { disconnectUserSockets } = require("../socket");
            disconnectUserSockets(req.user.id);
        } catch (_) {}

        const AuditLog = require("../models/AuditLog");
        await AuditLog.create({
            action: "USER_SIGNED_OUT_EVERYWHERE",
            performedBy: { id: req.user.id, name: req.user.name || "User", role: req.user.role, email: req.user.email || "" },
            target: { id: req.user.id, model: "User", identifier: req.user.email || String(req.user.id) }
        }).catch(() => {});

        res.clearCookie("jwt", {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "strict"
        });
        res.json({ success: true, message: "Signed out from all active sessions.", tokenInvalidBefore: now });
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};
