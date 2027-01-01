const express = require("express");
const router = express.Router();
const { authMiddleware, securityAccessMiddleware } = require("../middleware/auth");
const { validate, validateObjectId, schemas } = require("../middleware/validate");
const controller = require("../controllers/securityController");

router.use(authMiddleware);
router.use(securityAccessMiddleware);

router.get("/reports", controller.requireStudentReportHandler, controller.listStudentReports);
router.patch("/reports/:id/acknowledge", controller.requireStudentReportHandler, validateObjectId("id"), controller.acknowledgeStudentReport);
router.post("/reports/:id/incident", controller.requireStudentReportHandler, validateObjectId("id"), controller.openIncidentForReport);
router.get("/incidents", controller.getAllIncidents);
router.post("/incidents", validate(schemas.reportSecurityIncident), controller.reportIncident);
router.patch("/incidents/:id/status", validateObjectId("id"), validate(schemas.updateSecurityIncidentStatus), controller.updateIncidentStatus);
router.post("/incidents/:id/notes", validateObjectId("id"), validate(schemas.addNote), controller.addIncidentNote);

module.exports = router;

