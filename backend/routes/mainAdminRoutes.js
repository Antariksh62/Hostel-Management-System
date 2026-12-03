const express = require("express");
const router = express.Router();
const multer = require("multer");
const path = require("path");
const {
    authMiddleware,
    mainAdminOnlyMiddleware,
    managementOnlyMiddleware,
    staffManagementMiddleware
} = require("../middleware/auth");
const controller = require("../controllers/mainAdminController");
const permController = require("../controllers/permissionController");

const staffExcelUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
        const ext = path.extname(file.originalname || "").toLowerCase();
        if ([".xlsx", ".xls", ".csv"].includes(ext)) {
            cb(null, true);
        } else {
            cb(new Error("File type not allowed. Please upload an Excel (.xlsx, .xls) or CSV file."));
        }
    }
});

// ─── DEPARTMENTS ─────────────────────────────────────────────────────────────
router.get("/departments", authMiddleware, controller.getAllDepartments);
router.get("/departments/:id", authMiddleware, controller.getDepartmentById);
router.get("/departments/:id/dependencies", authMiddleware, mainAdminOnlyMiddleware, controller.getDepartmentDependencies);
router.get("/departments/:id/history", authMiddleware, controller.getDepartmentHistory);
router.post("/departments", authMiddleware, mainAdminOnlyMiddleware, controller.createDepartment);
router.patch("/departments/:id", authMiddleware, mainAdminOnlyMiddleware, controller.updateDepartment);
router.post("/departments/:id/toggle-status", authMiddleware, mainAdminOnlyMiddleware, controller.toggleDepartmentStatus);
router.post("/departments/:id/assign-staff", authMiddleware, mainAdminOnlyMiddleware, controller.assignStaffToDepartment);
router.post("/departments/:id/remove-staff", authMiddleware, mainAdminOnlyMiddleware, controller.removeStaffFromDepartment);
router.post("/departments/:id/supervisor", authMiddleware, mainAdminOnlyMiddleware, controller.setDepartmentSupervisor);

// ─── TEMPLATES & INSTANCES ───────────────────────────────────────────────────
router.get("/templates", authMiddleware, controller.getAllTemplates);
router.get("/instances", authMiddleware, controller.getAllInstances);
router.post("/instances", authMiddleware, mainAdminOnlyMiddleware, controller.createInstance);

// ─── SUPER ADMIN: COMPREHENSIVE USER MANAGEMENT ──────────────────────────────
router.get("/users", authMiddleware, mainAdminOnlyMiddleware, controller.getAllUsers);
router.get("/users/:id", authMiddleware, mainAdminOnlyMiddleware, controller.getUserById);
router.post("/users", authMiddleware, mainAdminOnlyMiddleware, controller.createUser);
router.patch("/users/:id", authMiddleware, mainAdminOnlyMiddleware, controller.updateUser);
router.patch("/users/:id/status", authMiddleware, mainAdminOnlyMiddleware, controller.updateUserStatus);
router.post("/users/:id/reset-password", authMiddleware, mainAdminOnlyMiddleware, controller.adminResetUserPassword);

// ─── CENTRALIZED RBAC & PERMISSION MANAGEMENT ────────────────────────────────
router.get("/permissions/matrix", authMiddleware, mainAdminOnlyMiddleware, permController.getPermissionMatrix);
router.post("/permissions/roles/custom", authMiddleware, mainAdminOnlyMiddleware, permController.createCustomRole);
router.delete("/permissions/roles/custom/:role", authMiddleware, mainAdminOnlyMiddleware, permController.deleteCustomRole);
router.post("/permissions/role/toggle", authMiddleware, mainAdminOnlyMiddleware, permController.toggleRolePermission);
router.post("/permissions/role/restore-defaults", authMiddleware, mainAdminOnlyMiddleware, permController.restoreRoleDefaults);
router.get("/permissions/user/:id", authMiddleware, mainAdminOnlyMiddleware, permController.getUserPermissions);
router.post("/permissions/user/:id/override", authMiddleware, mainAdminOnlyMiddleware, permController.toggleUserPermissionOverride);
router.get("/permissions/audit", authMiddleware, mainAdminOnlyMiddleware, permController.getPermissionAuditLogs);

// ─── STAFF MANAGEMENT ────────────────────────────────────────────────────────
router.get("/staff", authMiddleware, staffManagementMiddleware, controller.getAllStaff);
router.get("/staff/search", authMiddleware, staffManagementMiddleware, controller.searchStaff);
router.get("/staff/import-template", authMiddleware, staffManagementMiddleware, controller.downloadStaffImportTemplate);
router.post("/staff/import-preview", authMiddleware, staffManagementMiddleware, staffExcelUpload.single("file"), controller.previewStaffImport);
router.post("/staff/import-commit", authMiddleware, staffManagementMiddleware, controller.commitStaffImport);
router.post("/staff", authMiddleware, staffManagementMiddleware, controller.createStaff);
router.patch("/staff/:id", authMiddleware, staffManagementMiddleware, controller.updateStaff);
router.post("/staff/:id/reset-password", authMiddleware, mainAdminOnlyMiddleware, controller.resetStaffPassword);
router.patch("/staff/:id/availability", authMiddleware, staffManagementMiddleware, controller.updateStaffAvailability);
router.post("/staff/:id/deactivate", authMiddleware, staffManagementMiddleware, controller.deactivateStaff);
router.delete("/staff/:id", authMiddleware, staffManagementMiddleware, controller.deactivateStaff);
router.post("/staff/:id/restore", authMiddleware, staffManagementMiddleware, controller.restoreStaff);
router.post("/staff/transfer-work", authMiddleware, staffManagementMiddleware, controller.transferWork);
router.post("/staff/:id/transfer-department", authMiddleware, staffManagementMiddleware, controller.transferStaffDepartment);
router.post("/staff/:id/permissions", authMiddleware, mainAdminOnlyMiddleware, controller.updateStaffPermissions);
router.patch("/staff/:id/export-permissions", authMiddleware, mainAdminOnlyMiddleware, controller.updateStaffExportPermissions);

// ─── COMPLAINT CATEGORIES ───────────────────────────────────────────────────
router.get("/categories", authMiddleware, controller.getAllCategories);
router.post("/categories", authMiddleware, mainAdminOnlyMiddleware, controller.createCategory);
router.patch("/categories/:id", authMiddleware, mainAdminOnlyMiddleware, controller.updateCategory);

// ─── GLOBAL MONITORING FEED & OVERVIEW ───────────────────────────────────────
router.get("/monitoring/feed", authMiddleware, controller.getGlobalMonitoringFeed);
router.get("/overview/stats", authMiddleware, controller.getSystemOverview);
router.get("/analytics/department-complaints", authMiddleware, mainAdminOnlyMiddleware, controller.getDepartmentComplaintAnalytics);
router.get("/operational-categories", authMiddleware, controller.getOperationalCategories);
router.get("/operational-categories/:key", authMiddleware, controller.getOperationalCategoryDetail);
router.get("/operational-dashboard", authMiddleware, managementOnlyMiddleware, require("../controllers/inchargeDashboardController").getOperationalDashboard);

// ─── ESCALATIONS & AUDIT LOGS ────────────────────────────────────────────────
router.post("/escalations/trigger", authMiddleware, controller.triggerEscalationCheck);
router.get("/audit-logs", authMiddleware, managementOnlyMiddleware, controller.getAuditLogs);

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

