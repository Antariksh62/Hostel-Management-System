const express = require("express");
const router = express.Router();
const { authMiddleware, antiRaggingAccessMiddleware } = require("../middleware/auth");
const controller = require("../controllers/antiRaggingController");

router.use(authMiddleware);
router.use(antiRaggingAccessMiddleware);

router.get("/cases", controller.getAllCases);
router.get("/cases/:id", controller.getCaseById);
router.get("/cases/:id/export", controller.exportCaseReport);
router.post("/cases", controller.createCase);
router.post("/cases/from-complaint/:complaintId", controller.createCaseFromComplaint);
router.patch("/cases/:id/status", controller.updateCaseStatus);
router.patch("/cases/:id/assign", controller.assignCaseOfficer);
router.post("/cases/:id/notes", controller.addInvestigationNote);
router.post("/cases/:id/actions", controller.recordActionTaken);
router.post("/cases/:id/evidence", controller.addEvidence);

module.exports = router;

