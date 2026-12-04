const express = require("express");
const router = express.Router();
const {
    getResidents,
    getResidentById,
    revealResidentContacts,
    updateResidentContacts,
    updateResidentRoom,
    getResidentComplaints,
    getRoomOccupancy,
    getResidentReports,
    exportResidentsCSV,
    downloadImportTemplate,
    previewImportResidentsCSV,
    confirmImportResidentsCSV,
    checkoutResident,
    reverseCheckoutResident,
    previewBulkTermTurnover,
    applyBulkTermTurnover
} = require("../controllers/residentController");
const { authMiddleware, residentAdminMiddleware, headWardenOnlyMiddleware, requirePermission } = require("../middleware/auth");

// Base protection: Strictly exclusive to HEADWARDEN, WARDEN and INCHARGE roles
router.use(authMiddleware, residentAdminMiddleware);

// Aggregated & utility routes (must precede /:id)
router.get("/occupancy", getRoomOccupancy);
router.get("/reports", getResidentReports);

// Exclusive HEADWARDEN / INCHARGE / MAIN_ADMIN CSV Import, Export & Bulk Term Turnover
router.get("/export", headWardenOnlyMiddleware, requirePermission("students:export"), exportResidentsCSV);
router.get("/import-template", headWardenOnlyMiddleware, downloadImportTemplate);
router.post("/import-preview", headWardenOnlyMiddleware, previewImportResidentsCSV);
router.post("/import-confirm", headWardenOnlyMiddleware, confirmImportResidentsCSV);
router.post("/term-turnover/preview", headWardenOnlyMiddleware, previewBulkTermTurnover);
router.post("/term-turnover/apply", headWardenOnlyMiddleware, applyBulkTermTurnover);

// Directory collection & individual resident routes
router.get("/", getResidents);
router.get("/:id", getResidentById);
router.post("/:id/reveal-contact", revealResidentContacts);
router.patch("/:id/contacts", updateResidentContacts);
router.patch("/:id/room", requirePermission("rooms:transfer"), updateResidentRoom);
router.post("/:id/checkout", requirePermission("rooms:vacate"), checkoutResident);
router.post("/:id/checkout-reverse", requirePermission("rooms:allocate"), reverseCheckoutResident);
router.get("/:id/complaints", getResidentComplaints);

module.exports = router;
