const express = require("express");
const router = express.Router();
const multer = require("multer");
const path = require("path");
const {
    authMiddleware,
    mainAdminOnlyMiddleware,
    managementOnlyMiddleware,
    staffManagementMiddleware,
    wardenOrStaffMiddleware,
    requirePermission,
    requireRecentStepUp
} = require("../middleware/auth");
const controller = require("../controllers/mainAdminController");
const permController = require("../controllers/permissionController");

const staffExcelUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
        const ext = path.extname(file.originalname || "").toLowerCase();
        if ([".xlsx", ".csv"].includes(ext)) {
            cb(null, true);
        } else if (ext === ".xls") {
            cb(new Error("Legacy binary .xls format is disabled for security reasons. Please save as .xlsx or .csv."));
        } else {
            cb(new Error("File type not allowed. Please upload an Excel (.xlsx) or CSV (.csv) file."));
        }
    }
});

// ─── DEPARTMENTS ─────────────────────────────────────────────────────────────
router.get("/departments", authMiddleware, wardenOrStaffMiddleware, controller.getAllDepartments);
router.get("/departments/:id", authMiddleware, wardenOrStaffMiddleware, controller.getDepartmentById);
router.get("/departments/:id/dependencies", authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:view"), controller.getDepartmentDependencies);
router.get("/departments/:id/readiness", authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:view"), controller.getDepartmentReadinessAdmin);
router.get("/departments/:id/history", authMiddleware, managementOnlyMiddleware, requirePermission("departments:view"), controller.getDepartmentHistory);
router.post("/departments", authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:create"), controller.createDepartment);
router.patch("/departments/:id", authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:edit"), controller.updateDepartment);
router.post("/departments/:id/toggle-status", authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:configure"), controller.toggleDepartmentStatus);
router.post("/departments/:id/retire", authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:configure"), controller.retireDepartmentAdmin);
router.post("/departments/:id/assign-staff", authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:edit"), controller.assignStaffToDepartment);
router.post("/departments/:id/remove-staff", authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:edit"), controller.removeStaffFromDepartment);
router.post("/departments/:id/supervisor", authMiddleware, mainAdminOnlyMiddleware, requirePermission("staff:supervisor_toggle"), controller.setDepartmentSupervisor);

// ─── TEMPLATES & INSTANCES ───────────────────────────────────────────────────
router.get("/templates", authMiddleware, managementOnlyMiddleware, controller.getAllTemplates);
router.get("/instances", authMiddleware, managementOnlyMiddleware, controller.getAllInstances);
router.post("/instances", authMiddleware, mainAdminOnlyMiddleware, controller.createInstance);

// ─── SUPER ADMIN: COMPREHENSIVE USER MANAGEMENT ──────────────────────────────
router.get("/users", authMiddleware, mainAdminOnlyMiddleware, requirePermission("users:view"), controller.getAllUsers);
router.get("/users/:id", authMiddleware, mainAdminOnlyMiddleware, requirePermission("users:view"), controller.getUserById);
router.post("/users", authMiddleware, mainAdminOnlyMiddleware, requirePermission("users:create"), controller.createUser);
router.patch("/users/:id", authMiddleware, mainAdminOnlyMiddleware, requirePermission("users:edit"), controller.updateUser);
router.patch("/users/:id/status", authMiddleware, mainAdminOnlyMiddleware, requirePermission("users:deactivate"), controller.updateUserStatus);
router.post("/users/:id/reset-password", authMiddleware, mainAdminOnlyMiddleware, requirePermission("users:reset_password"), requireRecentStepUp(), controller.adminResetUserPassword);
router.post("/users/:id/revoke-sessions", authMiddleware, mainAdminOnlyMiddleware, requirePermission("system:evict_sessions"), requireRecentStepUp(), controller.revokeUserSessionsAdmin);

// ─── CENTRALIZED RBAC & PERMISSION MANAGEMENT ────────────────────────────────
router.get("/permissions/matrix", authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), permController.getPermissionMatrix);
router.post("/permissions/roles/custom", authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), requireRecentStepUp(), permController.createCustomRole);
router.delete("/permissions/roles/custom/:role", authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), requireRecentStepUp(), permController.deleteCustomRole);
router.post("/permissions/role/toggle", authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), requireRecentStepUp(), permController.toggleRolePermission);
router.post("/permissions/role/restore-defaults", authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), requireRecentStepUp(), permController.restoreRoleDefaults);
router.get("/permissions/user/:id", authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), permController.getUserPermissions);
router.post("/permissions/user/:id/override", authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), requireRecentStepUp(), permController.toggleUserPermissionOverride);
router.get("/permissions/audit", authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), permController.getPermissionAuditLogs);

// ─── ACCESS DIAGNOSTICS & CLEARANCE REGISTER ─────────────────────────────────
const accessController = require("../controllers/accessController");
router.get("/access/explain", authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), accessController.explain);
router.get("/access/gates", authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), accessController.listGates);
router.get("/clearances", authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), accessController.listClearances);
router.post("/clearances", authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), requireRecentStepUp(), accessController.grant);
router.post("/clearances/:userId/:clearance/revoke", authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), requireRecentStepUp(), accessController.revoke);
router.post("/clearances/:userId/:clearance/recertify", authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), accessController.recertify);

// ─── HOSTEL LAYOUT & CAPACITY ────────────────────────────────────────────────
const topologyController = require("../controllers/topologyController");
router.get("/topology/rooms", authMiddleware, mainAdminOnlyMiddleware, requirePermission("rooms:view"), topologyController.list);
router.post("/topology/rooms", authMiddleware, mainAdminOnlyMiddleware, requirePermission("rooms:manage_layout"), topologyController.add);
router.patch("/topology/rooms/:roomNumber", authMiddleware, mainAdminOnlyMiddleware, requirePermission("rooms:manage_layout"), topologyController.update);
router.post("/topology/rooms/:roomNumber/block", authMiddleware, mainAdminOnlyMiddleware, requirePermission("rooms:manage_layout"), topologyController.block);
router.post("/topology/rooms/:roomNumber/unblock", authMiddleware, mainAdminOnlyMiddleware, requirePermission("rooms:manage_layout"), topologyController.unblock);
router.post("/topology/rooms/:roomNumber/retire", authMiddleware, mainAdminOnlyMiddleware, requirePermission("rooms:manage_layout"), requireRecentStepUp(), topologyController.retire);

// ─── STAFF MANAGEMENT ────────────────────────────────────────────────────────
router.get("/staff", authMiddleware, staffManagementMiddleware, requirePermission("users:view"), controller.getAllStaff);
router.get("/staff/search", authMiddleware, staffManagementMiddleware, requirePermission("users:view"), controller.searchStaff);
router.get("/staff/import-template", authMiddleware, staffManagementMiddleware, requirePermission("users:create"), controller.downloadStaffImportTemplate);
router.post("/staff/import-preview", authMiddleware, staffManagementMiddleware, requirePermission("users:create"), staffExcelUpload.single("file"), controller.previewStaffImport);
router.post("/staff/import-commit", authMiddleware, staffManagementMiddleware, requirePermission("users:create"), staffExcelUpload.single("file"), controller.commitStaffImport);
router.post("/staff", authMiddleware, staffManagementMiddleware, requirePermission("users:create"), controller.createStaff);
router.patch("/staff/:id", authMiddleware, staffManagementMiddleware, requirePermission("users:edit"), controller.updateStaff);
router.post("/staff/:id/reset-password", authMiddleware, mainAdminOnlyMiddleware, requirePermission("users:reset_password"), requireRecentStepUp(), controller.resetStaffPassword);
router.patch("/staff/:id/availability", authMiddleware, staffManagementMiddleware, requirePermission("users:edit"), controller.updateStaffAvailability);
router.get("/staff/:id/dependencies", authMiddleware, staffManagementMiddleware, requirePermission("users:view"), controller.getStaffDependenciesAdmin);
router.post("/staff/:id/deactivate", authMiddleware, staffManagementMiddleware, requirePermission("users:deactivate"), controller.deactivateStaff);
router.delete("/staff/:id", authMiddleware, staffManagementMiddleware, requirePermission("users:deactivate"), controller.deactivateStaff);
router.post("/staff/:id/restore", authMiddleware, staffManagementMiddleware, requirePermission("users:deactivate"), controller.restoreStaff);
router.post("/staff/transfer-work", authMiddleware, staffManagementMiddleware, requirePermission("users:edit"), controller.transferWork);
router.post("/staff/:id/transfer-department", authMiddleware, staffManagementMiddleware, requirePermission("users:edit"), controller.transferStaffDepartment);
router.post("/staff/:id/permissions", authMiddleware, mainAdminOnlyMiddleware, requireRecentStepUp(), controller.updateStaffPermissions);
router.patch("/staff/:id/export-permissions", authMiddleware, mainAdminOnlyMiddleware, requireRecentStepUp(), controller.updateStaffExportPermissions);

// ─── COMPLAINT CATEGORIES ───────────────────────────────────────────────────
router.get("/categories", authMiddleware, wardenOrStaffMiddleware, controller.getAllCategories);
router.post("/categories", authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:configure"), controller.createCategory);
router.patch("/categories/:id", authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:configure"), controller.updateCategory);

// ─── GLOBAL MONITORING FEED & OVERVIEW ───────────────────────────────────────
router.get("/monitoring/feed", authMiddleware, managementOnlyMiddleware, requirePermission("complaints:view"), controller.getGlobalMonitoringFeed);
router.get("/exceptions", authMiddleware, managementOnlyMiddleware, requirePermission("complaints:view"), controller.getExceptionInbox);
router.get("/overview/stats", authMiddleware, managementOnlyMiddleware, requirePermission("reports:view"), controller.getSystemOverview);
router.get("/analytics/department-complaints", authMiddleware, mainAdminOnlyMiddleware, requirePermission("reports:view"), controller.getDepartmentComplaintAnalytics);
router.get("/operational-categories", authMiddleware, managementOnlyMiddleware, controller.getOperationalCategories);
router.get("/operational-categories/:key", authMiddleware, managementOnlyMiddleware, controller.getOperationalCategoryDetail);
router.get("/operational-dashboard", authMiddleware, managementOnlyMiddleware, require("../controllers/inchargeDashboardController").getOperationalDashboard);

// ─── ESCALATIONS, ANNOUNCEMENTS & AUDIT LOGS ─────────────────────────────────
router.post("/escalations/trigger", authMiddleware, managementOnlyMiddleware, requirePermission("escalations:trigger"), controller.triggerEscalationCheck);
router.get("/audit-logs", authMiddleware, managementOnlyMiddleware, requirePermission("audit:view"), controller.getAuditLogs);
router.get("/announcements", authMiddleware, managementOnlyMiddleware, controller.getAnnouncementsAdmin);
router.post("/announcements", authMiddleware, mainAdminOnlyMiddleware, controller.createAnnouncementAdmin);
router.patch("/announcements/:id", authMiddleware, mainAdminOnlyMiddleware, controller.updateAnnouncementAdmin);

// ─── ACTING DELEGATIONS, INSTITUTIONAL SETTINGS & RETENTION ──────────────────
router.get("/delegations", authMiddleware, managementOnlyMiddleware, controller.getDelegationsAdmin);
router.post("/delegations", authMiddleware, mainAdminOnlyMiddleware, controller.createDelegationAdmin);
router.post("/delegations/:id/revoke", authMiddleware, mainAdminOnlyMiddleware, controller.revokeDelegationAdmin);

router.get("/settings", authMiddleware, managementOnlyMiddleware, controller.getInstitutionalSettingsAdmin);
router.patch("/settings", authMiddleware, mainAdminOnlyMiddleware, controller.updateInstitutionalSettingsAdmin);

router.get("/notifications/failed", authMiddleware, managementOnlyMiddleware, controller.getFailedNotificationsAdmin);
router.post("/notifications/critical-alert", authMiddleware, mainAdminOnlyMiddleware, controller.dispatchCriticalAlertAdmin);

router.get("/retention/summary", authMiddleware, managementOnlyMiddleware, controller.getRetentionSummaryAdmin);
router.post("/retention/archive-complaints", authMiddleware, mainAdminOnlyMiddleware, controller.archiveOldComplaintsAdmin);

// ─── EXCEPTION INTERVENTIONS, SCORECARDS, JOBS, APPROVALS & MIGRATIONS ────────
router.post("/exceptions/:key/acknowledge", authMiddleware, mainAdminOnlyMiddleware, controller.acknowledgeExceptionAdmin);
router.post("/exceptions/:key/snooze", authMiddleware, mainAdminOnlyMiddleware, controller.snoozeExceptionAdmin);

router.get("/scorecards", authMiddleware, managementOnlyMiddleware, requirePermission("reports:view"), controller.getDepartmentScorecardsAdmin);
router.get("/system/health-jobs", authMiddleware, managementOnlyMiddleware, requirePermission("system:view_health"), controller.getSystemHealthJobsAdmin);

router.get("/approvals", authMiddleware, managementOnlyMiddleware, controller.getApprovalsAdmin);
router.post("/approvals", authMiddleware, mainAdminOnlyMiddleware, controller.createApprovalAdmin);
router.post("/approvals/:id/decide", authMiddleware, mainAdminOnlyMiddleware, controller.decideApprovalAdmin);

router.get("/announcements/:id/acknowledgements", authMiddleware, managementOnlyMiddleware, controller.getAnnouncementAcknowledgementsAdmin);
router.get("/migrations/occupancy-preview", authMiddleware, managementOnlyMiddleware, controller.getOccupancyMigrationPreviewAdmin);
router.post("/migrations/occupancy-preview/rollback", authMiddleware, mainAdminOnlyMiddleware, controller.rollbackOccupancyMigrationAdmin);

// ─── SOCKET OUTBOX RECOVERY & EVICTION ────────────────────────────────────────
router.post("/system/drain-outbox", authMiddleware, managementOnlyMiddleware, async (req, res) => {
    try {
        const { recoverPendingOutbox } = require("../socket");
        const count = await recoverPendingOutbox();
        res.json({ success: true, count });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

router.post("/system/evict-user-sockets", authMiddleware, managementOnlyMiddleware, async (req, res) => {
    try {
        const { userId } = req.body;
        const { disconnectUserSockets } = require("../socket");
        const count = disconnectUserSockets(userId);
        res.json({ success: true, count });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

router.post("/system/cleanup-orphaned-media", authMiddleware, managementOnlyMiddleware, async (req, res) => {
    try {
        const { cleanupOrphanedMedia } = require("../services/mediaRetentionService");
        const maxAge = req.body.maxAgeMinutes !== undefined ? Number(req.body.maxAgeMinutes) : 60;
        const result = await cleanupOrphanedMedia(maxAge);
        res.json({ success: true, ...result });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

module.exports = router;

