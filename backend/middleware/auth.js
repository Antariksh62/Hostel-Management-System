const jwt = require("jsonwebtoken");
const StudentRoster = require("../models/StudentRoster");
const { User } = require("../models/User");
const { getEffectivePermissions } = require("../services/permissionService");
const JWT_SECRET = process.env.JWT_SECRET;

const authMiddleware = async (req, res, next) => {
    const token = req.header("Authorization")?.replace("Bearer ", "");

    if (!token) {
        return res.status(401).json({ message: "No token, authorization denied" });
    }

    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        if (decoded.token_type && decoded.token_type !== "access") {
            return res.status(401).json({ message: "Invalid token type: Access token required" });
        }
        req.user = decoded; // Contains id, role, email

        // Validate account active status if ID present
        if (decoded.id) {
            const liveUser = await User.findById(decoded.id, "isActive role name departmentId authorizedDepartments isSupervisor dashboardPermissions exportPermissions grantedPermissions revokedPermissions tokenInvalidBefore stepUpVerifiedAt").lean();
            if (liveUser) {
                if (liveUser.isActive === false) {
                    return res.status(403).json({
                        message: "Your account has been deactivated. Please contact Administration.",
                        code: "ACCOUNT_DEACTIVATED"
                    });
                }
                if (liveUser.tokenInvalidBefore && decoded.iat && (decoded.iat * 1000) < new Date(liveUser.tokenInvalidBefore).getTime()) {
                    return res.status(401).json({
                        message: "Session has been revoked. Please sign in again.",
                        code: "SESSION_REVOKED"
                    });
                }
                req.user.stepUpVerifiedAt = liveUser.stepUpVerifiedAt || null;
                if (liveUser.role) req.user.role = liveUser.role;
                req.user.name = liveUser.name || req.user.name;
                req.user.departmentId = liveUser.departmentId || null;
                req.user.authorizedDepartments = liveUser.authorizedDepartments || [];
                req.user.isSupervisor = Boolean(liveUser.isSupervisor);
                req.user.dashboardPermissions = liveUser.dashboardPermissions || [];
                req.user.exportPermissions = Boolean(liveUser.exportPermissions);
                req.user.grantedPermissions = liveUser.grantedPermissions || [];
                req.user.revokedPermissions = liveUser.revokedPermissions || [];

                // Resolve live effective permissions
                req.user.permissions = await getEffectivePermissions(liveUser);
            }
        }

        // ELIGIBILITY ENFORCEMENT & ACTIVE SESSION REVOCATION:
        // For STUDENT requests, determine institutional affiliation and hostel residency status.
        if (decoded.role === "STUDENT") {
            let email = decoded.email ? decoded.email.toLowerCase() : null;
            const studentDoc = await User.findById(decoded.id).lean();
            if (studentDoc) {
                email = studentDoc.email || email;
                req.user.institution = studentDoc.institution || (email && email.endsWith("@ms.pict.edu") ? "PICT" : "EXTERNAL");
                req.user.isHostelResident = Boolean(studentDoc.isHostelResident);
                req.user.hostelAdmissionStatus = studentDoc.hostelAdmissionStatus || (req.user.isHostelResident ? "ACTIVE" : "NOT_ADMITTED");
                req.user.doorNumber = studentDoc.doorNumber || null;
                req.user.profileComplete = Boolean(studentDoc.profileComplete);
            }

            // For hostel residents, verify active approved eligibility on the StudentRoster.
            // If the student has been revoked or removed from the roster, reject immediately with HTTP 403.
            if (req.user.isHostelResident && email) {
                const roster = await StudentRoster.findOne({ email }, "admissionStatus departureDate");
                if (!roster || roster.admissionStatus === "REVOKED" || roster.admissionStatus === "REJECTED") {
                    return res.status(403).json({
                        message: "Access revoked: Your hostel admission eligibility has been revoked or removed.",
                        code: "ELIGIBILITY_REVOKED"
                    });
                }
                if (roster.departureDate && new Date(roster.departureDate) < new Date()) {
                    req.user.hostelAdmissionStatus = "EXPIRED";
                }
            }
        }

        next();
    } catch (err) {
        res.status(401).json({ message: "Token is not valid" });
    }
};

const ELEVATED = ["MAIN_ADMIN", "WARDEN", "HEADWARDEN", "INCHARGE"];

const mainAdminOnlyMiddleware = (req, res, next) => {
    if (req.user && req.user.role === "MAIN_ADMIN") {
        next();
    } else {
        res.status(403).json({ message: "Access denied: Supreme Main Administrator privileges required" });
    }
};

const staffManagementMiddleware = (req, res, next) => {
    if (req.user && ["MAIN_ADMIN", "INCHARGE"].includes(req.user.role)) {
        next();
    } else {
        res.status(403).json({ message: "Access denied: Main Administrator or Hostel In-Charge required to manage staff accounts" });
    }
};

/**
 * Anti-Ragging Strict Confidentiality Barrier (Section 4, 6 & 12).
 * Strictly accessible ONLY by:
 * 1. MAIN_ADMIN
 * 2. Specifically authorized Anti-Ragging committee members (role === 'ANTI_RAGGING')
 * 3. Users explicitly granted dashboardPermissions includes 'ANTI_RAGGING'
 * 4. Users explicitly granted 'ANTIRAGGING:VIEW' in grantedPermissions
 *
 * INCHARGE, HEADWARDEN, WARDEN, SECURITY, STAFF, STUDENT are ALL BLOCKED
 * unless they fall into one of the explicit grant categories above.
 * Role-derived permissions alone do NOT grant access.
 */
const antiRaggingAccessMiddleware = async (req, res, next) => {
    if (!req.user) {
        return res.status(401).json({ message: "Authentication required" });
    }

    // Check if permission has been explicitly restricted for this user
    if (Array.isArray(req.user.revokedPermissions) && req.user.revokedPermissions.includes("ANTIRAGGING:VIEW")) {
        return res.status(403).json({
            message: "Access denied: Anti-Ragging clearance explicitly restricted",
            code: "ANTI_RAGGING_CONFIDENTIALITY_BOUNDARY"
        });
    }

    // Strictly confidential: ONLY designated Anti-Ragging committee members or explicitly cleared users
    // MAIN_ADMIN, INCHARGE, HEADWARDEN, WARDEN, SECURITY, STAFF, STUDENT do NOT have automatic investigator access.
    const isAntiRaggingRole = req.user.role === "ANTI_RAGGING";
    const hasExplicitDashboardGrant = (req.user.dashboardPermissions || []).includes("ANTI_RAGGING");
    const hasExplicitPermGrant = (Array.isArray(req.user.grantedPermissions) && req.user.grantedPermissions.includes("ANTIRAGGING:VIEW"));

    if (isAntiRaggingRole || hasExplicitDashboardGrant || hasExplicitPermGrant) {
        next();
    } else {
        res.status(403).json({
            message: "Access denied: Strictly confidential Anti-Ragging clearance required. General operational visibility does not grant access.",
            code: "ANTI_RAGGING_CONFIDENTIALITY_BOUNDARY"
        });
    }
};

/**
 * Security Management Authorization (Section 4 & 11).
 * Accessible by: MAIN_ADMIN, INCHARGE, HEADWARDEN, or authorized Security staff.
 * WARDEN, STUDENT, and ordinary staff are BLOCKED.
 */
const securityAccessMiddleware = (req, res, next) => {
    if (!req.user) {
        return res.status(401).json({ message: "Authentication required" });
    }

    const isAuthorizedElevated = ["MAIN_ADMIN", "INCHARGE", "HEADWARDEN"].includes(req.user.role);
    const isSecurityPersonnel = (req.user.dashboardPermissions || []).includes("SECURITY");

    if (isAuthorizedElevated || isSecurityPersonnel) {
        next();
    } else {
        res.status(403).json({ message: "Access denied: Authorized Security clearance required" });
    }
};

const wardenMiddleware = (req, res, next) => {
    if (req.user && ELEVATED.includes(req.user.role)) {
        next();
    } else {
        res.status(403).json({ message: "Access denied: Wardens only" });
    }
};

const wardenOrStaffMiddleware = (req, res, next) => {
    if (req.user && (ELEVATED.includes(req.user.role) || req.user.role === "STAFF")) {
        next();
    } else {
        res.status(403).json({ message: "Access denied: Elevated rights required" });
    }
};

const wifiInchargeOrWardenMiddleware = (req, res, next) => {
    if (req.user && (ELEVATED.includes(req.user.role) || req.user.role === "WIFI_INCHARGE" || req.user.role === "STAFF")) {
        next();
    } else {
        res.status(403).json({ message: "Access denied: Wi-Fi In-Charge or Warden rights required" });
    }
};

const wifiInchargeOnlyMiddleware = (req, res, next) => {
    if (req.user && (req.user.role === "WIFI_INCHARGE" || req.user.role === "MAIN_ADMIN")) {
        next();
    } else {
        res.status(403).json({ message: "Access denied: Authorized Wi-Fi In-Charge or Main Admin only" });
    }
};

/**
 * Resident Management Module authorization.
 * Allows MAIN_ADMIN, HEADWARDEN, WARDEN and INCHARGE roles.
 * Disallows STAFF, WIFI_INCHARGE, and STUDENT.
 */
const residentAdminMiddleware = (req, res, next) => {
    if (req.user && ["MAIN_ADMIN", "HEADWARDEN", "WARDEN", "INCHARGE"].includes(req.user.role)) {
        next();
    } else {
        res.status(403).json({ message: "Access denied: Authorized Head Warden, Warden, or In-Charge only" });
    }
};

/**
 * Resident CSV Import and Export authorized management.
 * Allows HEADWARDEN, INCHARGE, and MAIN_ADMIN.
 * Disallows WARDEN, STAFF, WIFI_INCHARGE, and STUDENT.
 */
const headWardenOnlyMiddleware = (req, res, next) => {
    if (req.user && ["HEADWARDEN", "INCHARGE", "MAIN_ADMIN"].includes(req.user.role)) {
        next();
    } else {
        res.status(403).json({ message: "Access denied: Authorized Head Warden, Hostel In-Charge, or Main Admin permission required for CSV operations" });
    }
};

/**
 * Legacy In-Charge only middleware (preserved for compatibility)
 */
const inchargeOnlyMiddleware = (req, res, next) => {
    if (req.user && ["INCHARGE", "MAIN_ADMIN"].includes(req.user.role)) {
        next();
    } else {
        res.status(403).json({ message: "Access denied: Authorized Hostel In-Charge access only" });
    }
};

/**
 * Student Admission & Eligibility Management authorization.
 * Strictly equal authority for HEADWARDEN, INCHARGE, and MAIN_ADMIN.
 * Absolute restriction: WARDEN, WIFI_INCHARGE, STAFF, and STUDENT are blocked with HTTP 403.
 */
const admissionAdminMiddleware = (req, res, next) => {
    if (req.user && ["HEADWARDEN", "INCHARGE", "MAIN_ADMIN"].includes(req.user.role)) {
        next();
    } else {
        res.status(403).json({
            message: "Access denied: Authorized Head Warden or Hostel In-Charge permissions required for Student Admission administration"
        });
    }
};

const wardenOrSupervisorMiddleware = (req, res, next) => {
    if (req.user && (ELEVATED.includes(req.user.role) || req.user.isSupervisor)) {
        next();
    } else {
        res.status(403).json({ message: "Access denied: Management or Supervisor rights required" });
    }
};

/**
 * Access restricted to authorized management roles: MAIN_ADMIN, INCHARGE, HEADWARDEN
 */
const managementOnlyMiddleware = (req, res, next) => {
    if (req.user && ["MAIN_ADMIN", "INCHARGE", "HEADWARDEN"].includes(req.user.role)) {
        next();
    } else {
        res.status(403).json({ message: "Access denied: Authorized management privileges required" });
    }
};

/**
 * Centralized RBAC Permission enforcement middleware.
 * Verifies effective permissions (Role defaults + Individual Grants - Individual Restrictions).
 */
const requirePermission = (permissionId) => {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ message: "Authentication required" });
        }

        const cleanPerm = String(permissionId).toUpperCase().trim();

        // Supreme admin default: allow unless explicit individual restriction exists
        if (req.user.role === "MAIN_ADMIN") {
            if (Array.isArray(req.user.revokedPermissions) && req.user.revokedPermissions.includes(cleanPerm)) {
                return res.status(403).json({
                    message: `Access denied: Permission '${permissionId}' has been explicitly restricted on your administrator account.`,
                    code: "PERMISSION_DENIED",
                    requiredPermission: permissionId
                });
            }
            return next();
        }

        // Check computed effective permissions
        if (Array.isArray(req.user.permissions) && req.user.permissions.includes(cleanPerm)) {
            return next();
        }

        return res.status(403).json({
            message: `Access denied: Missing required permission '${permissionId}'`,
            code: "PERMISSION_DENIED",
            requiredPermission: permissionId
        });
    };
};

/**
 * Hostel Residency Enforcement Barrier:
 * Verifies that the student is an active resident currently admitted to a hostel room.
 * Non-resident institutional students (e.g. Day scholars) are strictly prohibited from
 * accessing room allotments or submitting ordinary hostel maintenance requests.
 */
const requireHostelResident = (req, res, next) => {
    if (req.user && req.user.role === "STUDENT") {
        if (!req.user.isHostelResident || req.user.hostelAdmissionStatus !== "ACTIVE") {
            return res.status(403).json({
                message: "Access restricted: Active hostel residency required. Non-resident students cannot access hostel maintenance operations.",
                code: "HOSTEL_RESIDENCY_REQUIRED"
            });
        }
    }
    next();
};

const requireRecentStepUp = (maxAgeMinutes = 10) => {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ message: "Authentication required" });
        }
        const verifiedAt = req.user.stepUpVerifiedAt ? new Date(req.user.stepUpVerifiedAt).getTime() : 0;
        if (!verifiedAt || (Date.now() - verifiedAt) > maxAgeMinutes * 60 * 1000) {
            return res.status(403).json({
                message: "Recent second-factor (step-up MFA) verification is required for this sensitive administrative action.",
                code: "STEPUP_MFA_REQUIRED"
            });
        }
        next();
    };
};

module.exports = {
    authMiddleware,
    requireHostelResident,
    requirePermission,
    requireRecentStepUp,
    mainAdminOnlyMiddleware,
    managementOnlyMiddleware,
    staffManagementMiddleware,
    antiRaggingAccessMiddleware,
    securityAccessMiddleware,
    wardenMiddleware,
    wardenOrSupervisorMiddleware,
    wardenOrStaffMiddleware,
    wifiInchargeOrWardenMiddleware,
    wifiInchargeOnlyMiddleware,
    residentAdminMiddleware,
    headWardenOnlyMiddleware,
    inchargeOnlyMiddleware,
    admissionAdminMiddleware
};
