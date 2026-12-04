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
        const result = await notificationService.retryNotificationDelivery(id);
        if (!result.success && result.reason === "Notification not found") {
            return res.status(404).json(result);
        }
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

/**
 * Get active published announcements targeted to the authenticated user's role
 */
exports.getMyAnnouncements = async (req, res) => {
    try {
        const Announcement = require("../models/Announcement");
        const { User } = require("../models/User");
        const now = new Date();
        const role = req.user?.role || "STUDENT";
        const userDoc = await User.findById(req.user.id).select("departmentId authorizedDepartments doorNumber").lean();
        const userDepts = [
            ...(userDoc?.departmentId ? [String(userDoc.departmentId)] : []),
            ...(userDoc?.authorizedDepartments || []).map(String)
        ];
        const door = String(userDoc?.doorNumber || "").trim().toUpperCase();

        const list = await Announcement.find({
            isPublished: { $ne: false },
            targetRole: { $in: ["ALL", role] },
            $and: [
                { $or: [{ startsAt: null }, { startsAt: { $lte: now } }] },
                { $or: [{ expiresAt: null }, { expiresAt: { $gte: now } }] }
            ]
        })
            .populate("createdBy", "name role")
            .sort({ isEmergency: -1, pinned: -1, createdAt: -1 })
            .limit(50)
            .lean();

        const filtered = list.filter((a) => {
            if (Array.isArray(a.targetDepartmentIds) && a.targetDepartmentIds.length > 0) {
                const targetSet = a.targetDepartmentIds.map(String);
                if (!userDepts.some((d) => targetSet.includes(d))) return false;
            }
            if (Array.isArray(a.targetFloors) && a.targetFloors.length > 0) {
                if (!door || !a.targetFloors.some((f) => door.startsWith(String(f).trim().toUpperCase()))) return false;
            }
            if (Array.isArray(a.targetBlocks) && a.targetBlocks.length > 0) {
                if (!door || !a.targetBlocks.some((b) => door.startsWith(String(b).trim().toUpperCase()))) return false;
            }
            if (a.targetRoomRange?.from && a.targetRoomRange?.to) {
                const doorNum = parseInt(door.replace(/\D/g, ""), 10);
                const fromNum = parseInt(String(a.targetRoomRange.from).replace(/\D/g, ""), 10);
                const toNum = parseInt(String(a.targetRoomRange.to).replace(/\D/g, ""), 10);
                if (Number.isNaN(doorNum) || doorNum < fromNum || doorNum > toNum) return false;
            }
            return true;
        });

        const announcements = filtered.slice(0, 30).map((a) => ({
            ...a,
            acknowledged: (a.acknowledgedBy || []).some((ack) => String(ack.userId) === String(req.user.id)),
            acknowledgedCount: (a.acknowledgedBy || []).length
        }));

        res.json({ success: true, announcements });
    } catch (err) {
        logger.error("getMyAnnouncements error:", err);
        res.status(500).json({ message: "Failed to fetch announcements", error: err.message });
    }
};

/**
 * Record user acknowledgement for an announcement / emergency broadcast
 */
exports.acknowledgeAnnouncement = async (req, res) => {
    try {
        const Announcement = require("../models/Announcement");
        const { id } = req.params;
        const ann = await Announcement.findById(id);
        if (!ann) return res.status(404).json({ message: "Announcement not found" });

        const role = req.user?.role || "STUDENT";
        if (ann.targetRole !== "ALL" && ann.targetRole !== role) {
            return res.status(403).json({ message: "Access denied: Announcement is not targeted to your role." });
        }

        const already = (ann.acknowledgedBy || []).some((a) => String(a.userId) === String(req.user.id));
        if (!already) {
            ann.acknowledgedBy.push({ userId: req.user.id, acknowledgedAt: new Date() });
            await ann.save();
        }
        res.json({ success: true, acknowledged: true });
    } catch (err) {
        logger.error("acknowledgeAnnouncement error:", err);
        res.status(500).json({ message: "Failed to acknowledge announcement", error: err.message });
    }
};

