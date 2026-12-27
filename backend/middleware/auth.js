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

        // Validate account active status & fetch role/residency fields in a single DB query
        let liveUser = null;
        if (decoded.id) {
            liveUser = await User.findById(
                decoded.id,
                "isActive role name email departmentId authorizedDepartments assignedFloors assignedBlocks isSupervisor dashboardPermissions exportPermissions grantedPermissions revokedPermissions tokenInvalidBefore stepUpVerifiedAt institution isHostelResident hostelAdmissionStatus doorNumber profileComplete"
            ).lean();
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
                req.user.assignedFloors = liveUser.assignedFloors || [];
                req.user.assignedBlocks = liveUser.assignedBlocks || [];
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
            if (liveUser) {
                email = liveUser.email || email;
                req.user.institution = liveUser.institution || (email && email.endsWith("@ms.pict.edu") ? "PICT" : "EXTERNAL");
                req.user.isHostelResident = Boolean(liveUser.isHostelResident);
                req.user.hostelAdmissionStatus = liveUser.hostelAdmissionStatus || (req.user.isHostelResident ? "ACTIVE" : "NOT_ADMITTED");
                req.user.doorNumber = liveUser.doorNumber || null;
                req.user.profileComplete = Boolean(liveUser.profileComplete);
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

const mainAdminOnlyMiddleware = (req, res, next) => {
    if (req.user && req.user.role === "MAIN_ADMIN") {
        next();
    } else {
        res.status(403).json({ message: "Access denied: Supreme Main Administrator privileges required" });
    }
};

// Route-group gates (services/accessPolicy.js): system-role baseline + Main Admin-composed capabilities
const { requireGate } = require("../services/accessPolicy");
const staffManagementMiddleware = requireGate("STAFF_MANAGEMENT");

/** Anti-Ragging confidentiality barrier — policy lives in utils/antiRaggingAccess.js. */
const antiRaggingAccessMiddleware = (req, res, next) => {
    if (!req.user) {
        return res.status(401).json({ message: "Authentication required" });
    }
    const { hasAntiRaggingAccess, AR_DENIED_RESPONSE } = require("../utils/antiRaggingAccess");
    if (hasAntiRaggingAccess(req.user)) return next();
    return res.status(403).json(AR_DENIED_RESPONSE);
};

const securityAccessMiddleware = requireGate("SECURITY_DESK");
const wardenMiddleware = requireGate("WARDEN_OPS");
const wardenOrStaffMiddleware = requireGate("WARDEN_OR_STAFF");
const wifiInchargeOrWardenMiddleware = requireGate("SERVICE_MONITOR");
const wifiInchargeOnlyMiddleware = requireGate("WIFI_QUEUE");
const residentAdminMiddleware = requireGate("RESIDENT_ADMIN");
const headWardenOnlyMiddleware = requireGate("RESIDENT_CSV");
const inchargeOnlyMiddleware = requireGate("INCHARGE_PORTAL");
const admissionAdminMiddleware = requireGate("ADMISSIONS");
const wardenOrSupervisorMiddleware = requireGate("WARDEN_OR_SUPERVISOR");
const managementOnlyMiddleware = requireGate("MANAGEMENT");
const seniorManagementMiddleware = requireGate("SENIOR_ANALYTICS");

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
    admissionAdminMiddleware,
    seniorManagementMiddleware
};
