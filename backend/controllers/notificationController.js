const { activeAnnouncements, matchesAnnouncementTarget, findAnnouncementReader } = require("../services/announcementAudience");
const notificationService = require("../services/notificationService");
const logger = require("../utils/logger");

/**
 * Get notifications for authenticated user
 */
exports.getMyNotifications = async (req, res) => {
    try {
        const { limit = 30, page = 1, unreadOnly = false } = req.query;
        const result = await notificationService.getUserNotifications(
            req.user.id,
            req.user.role,
            {
                limit: parseInt(limit, 10) || 30,
                page: parseInt(page, 10) || 1,
                unreadOnly: unreadOnly === "true" || unreadOnly === true
            }
        );
        res.json(result);
    } catch (err) {
        logger.error("getMyNotifications error:", err);
        res.status(500).json({ message: "Failed to fetch notifications", error: err.message });
    }
};

/**
 * Fast endpoint for unread notification count
 */
exports.getUnreadCount = async (req, res) => {
    try {
        const count = await notificationService.getUnreadCount(req.user.id, req.user.role);
        res.json({ unreadCount: count });
    } catch (err) {
        logger.error("getUnreadCount error:", err);
        res.status(500).json({ message: "Failed to fetch unread count", error: err.message });
    }
};

/**
 * Mark a single notification as read
 */
exports.markRead = async (req, res) => {
    try {
        const { id } = req.params;
        const result = await notificationService.markAsRead(id, req.user.id, req.user.role);
        if (!result) {
            return res.status(404).json({ message: "Notification not found" });
        }
        if (result.unauthorized) {
            return res.status(403).json({ message: "You are not authorized to modify this notification" });
        }
        res.json({ success: true, id });
    } catch (err) {
        logger.error("markRead error:", err);
        res.status(500).json({ message: "Failed to mark as read", error: err.message });
    }
};

/**
 * Mark all notifications as read
 */
exports.markAllRead = async (req, res) => {
    try {
        await notificationService.markAllAsRead(req.user.id, req.user.role);
        res.json({ success: true, message: "All notifications marked as read" });
    } catch (err) {
        logger.error("markAllRead error:", err);
        res.status(500).json({ message: "Failed to mark all as read", error: err.message });
    }
};

/**
 * Retry delivery of a notification
 */
exports.retryDelivery = async (req, res) => {
    try {
        const { id } = req.params;
        const result = await notificationService.retryNotificationDelivery(id, req.user);
        if (!result.success && result.reason === "Notification not found") {
            return res.status(404).json(result);
        }
        if (result.deliveryStatus === "WITHHELD") return res.status(403).json(result);
        const AuditLog = require("../models/AuditLog");
        await AuditLog.create({
            action: "NOTIFICATION_RETRY_TRIGGERED",
            performedBy: { id: req.user.id, name: req.user.name || "Admin", role: req.user.role, email: req.user.email || "" },
            target: { id, model: "Notification", identifier: String(id) },
            details: { success: Boolean(result.success) }
        }).catch(() => {});
        res.json(result);
    } catch (err) {
        logger.error("retryDelivery error:", err);
        res.status(500).json({ message: "Failed to retry notification delivery", error: err.message });
    }
};

exports.getMyAnnouncements = async (req, res) => {
    try {
        const Announcement = require("../models/Announcement");
        const audience = await findAnnouncementReader(req.user.id);
        const announcements = [];
        const cursor = Announcement.find(activeAnnouncements(req.user.role))
            .populate("createdBy", "name role")
            .sort({ isEmergency: -1, pinned: -1, createdAt: -1 })
            .lean().cursor();

        try {
            for await (const item of cursor) {
                if (!matchesAnnouncementTarget(item, audience)) continue;
                const { acknowledgedBy = [], ...announcement } = item;
                announcements.push({
                    ...announcement,
                    acknowledged: acknowledgedBy.some(ack => String(ack.userId) === String(req.user.id)),
                    acknowledgedCount: acknowledgedBy.length
                });
                if (announcements.length === 30) break;
            }
        } finally {
            await cursor.close();
        }
        res.json({ success: true, announcements });
    } catch (err) {
        logger.error("getMyAnnouncements error:", err);
        res.status(500).json({ message: "Failed to fetch announcements", error: err.message });
    }
};

exports.acknowledgeAnnouncement = async (req, res) => {
    try {
        const Announcement = require("../models/Announcement");
        const id = req.params.id;
        const audience = await findAnnouncementReader(req.user.id);
        const scope = { _id: id, ...activeAnnouncements(req.user.role) };
        const current = await Announcement.findOne(scope).lean();
        if (!current || !matchesAnnouncementTarget(current, audience)) {
            return res.status(403).json({ message: "This announcement is unavailable to your account." });
        }
        const saved = await Announcement.updateOne({
            ...scope,
            updatedAt: current.updatedAt,
            "acknowledgedBy.userId": { $ne: req.user.id }
        }, { $push: { acknowledgedBy: { userId: req.user.id, acknowledgedAt: new Date() } } });
        if (!saved.matchedCount) {
            const latest = await Announcement.findOne(scope).lean();
            if (!latest || !matchesAnnouncementTarget(latest, audience)) {
                return res.status(403).json({ message: "This announcement is unavailable to your account." });
            }
            if (!latest.acknowledgedBy.some(ack => String(ack.userId) === String(req.user.id))) {
                return res.status(409).json({ message: "The announcement changed. Reload it before acknowledging." });
            }
        }
        res.json({ success: true, acknowledged: true });
    } catch (err) {
        logger.error("acknowledgeAnnouncement error:", err);
        res.status(500).json({ message: "Failed to acknowledge announcement", error: err.message });
    }
};

