const express = require("express");
const router = express.Router();
const { authMiddleware, managementOnlyMiddleware } = require("../middleware/auth");
const notificationController = require("../controllers/notificationController");

router.use(authMiddleware);

router.get("/announcements", notificationController.getMyAnnouncements);
router.post("/announcements/:id/acknowledge", notificationController.acknowledgeAnnouncement);
router.get("/", notificationController.getMyNotifications);
router.get("/unread-count", notificationController.getUnreadCount);
router.patch("/:id/read", notificationController.markRead);
router.post("/:id/retry", managementOnlyMiddleware, notificationController.retryDelivery);
router.post("/mark-all-read", notificationController.markAllRead);

module.exports = router;

