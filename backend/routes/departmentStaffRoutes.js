const express = require("express");
const router = express.Router();
const { authMiddleware, wifiInchargeOrWardenMiddleware } = require("../middleware/auth");
const { validate, validateObjectId, schemas } = require("../middleware/validate");
const controller = require("../controllers/departmentStaffController");
const { upload, validateFileMagicBytes } = require("../middleware/upload");

router.use(authMiddleware);
router.use(wifiInchargeOrWardenMiddleware);

router.get("/department-info", controller.getMyDepartmentInfo);
router.get("/department-complaints", controller.getDepartmentComplaints);
router.get("/department-colleagues", controller.getDepartmentColleagues);
router.post("/complaint/:id/claim", validateObjectId("id"), controller.claimComplaint);
router.post("/complaint/:id/assign", validateObjectId("id"), controller.assignDepartmentComplaint);

router.get("/my-jobs", controller.getMyAssignedJobs);
router.get("/my-history", controller.getMyWorkHistory);
router.patch("/my-availability", controller.updateMyAvailability);
router.put("/my-availability", controller.updateMyAvailability);
router.post("/complaint/:id/accept", validateObjectId("id"), controller.acceptJob);
router.post("/complaint/:id/start", validateObjectId("id"), controller.startWork);
router.post("/complaint/:id/start-work", validateObjectId("id"), controller.startWork);
router.post("/complaint/:id/note", validateObjectId("id"), validate(schemas.addNote), controller.addWorkNote);
router.post("/complaint/:id/delay", validateObjectId("id"), controller.recordDelay);
const completionPhoto = upload.fields([{ name: "images", maxCount: 1 }]);
router.post("/complaint/:id/complete", validateObjectId("id"), completionPhoto, validateFileMagicBytes, controller.completeWork);
router.post("/complaint/:id/complete-work", validateObjectId("id"), completionPhoto, validateFileMagicBytes, controller.completeWork);
router.get("/complaint/:id/events", validateObjectId("id"), controller.getComplaintTimeline);

module.exports = router;

