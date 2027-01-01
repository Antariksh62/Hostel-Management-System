const express = require("express");
const router = express.Router();
const { authMiddleware, antiRaggingAccessMiddleware } = require("../middleware/auth");
const { exportLimiter } = require("../middleware/rateLimiter");
const { validateObjectId } = require("../middleware/validate");
const controller = require("../controllers/antiRaggingController");

router.use(authMiddleware);
router.use(antiRaggingAccessMiddleware);

router.get("/reports", controller.listStudentReports);
router.get("/cases", controller.getAllCases);
router.get("/cases/:id", validateObjectId("id"), controller.getCaseById);
router.get("/cases/:id/export", validateObjectId("id"), exportLimiter, controller.exportCaseReport);
router.post("/cases", controller.createCase);
router.post("/cases/from-complaint/:complaintId", validateObjectId("complaintId"), controller.createCaseFromComplaint);
router.patch("/cases/:id/status", validateObjectId("id"), controller.updateCaseStatus);
router.patch("/cases/:id/assign", validateObjectId("id"), controller.assignCaseOfficer);
router.post("/cases/:id/notes", validateObjectId("id"), controller.addInvestigationNote);
router.post("/cases/:id/actions", validateObjectId("id"), controller.recordActionTaken);
router.post("/cases/:id/evidence", validateObjectId("id"), controller.addEvidence);

module.exports = router;

