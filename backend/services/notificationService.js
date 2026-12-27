const Notification = require("../models/Notification");
const { getIO } = require("../socket");
const logger = require("../utils/logger");

/**
 * Creates and persists a role-aware administrative notification,
 * then dispatches a real-time event to authorized recipients via Socket.IO.
 */
async function createNotification({
    recipient = null,
    recipientRole = null,
    title,
    message,
    category = "COMPLAINT",
    priority = "MEDIUM",
    entityType = "complaint",
    entityId = null,
    metadata = {},
    dedupKey = null
}) {
    try {
        // Compound recipient-scoped deduplication key: guarantees different recipients
        // and distinct complaints/events never cross-suppress each other
        let effectiveDedupKey = dedupKey;
        if (dedupKey) {
            const scopeSuffix = recipient ? `_u_${recipient}` : (recipientRole ? `_r_${recipientRole}` : "_global");
            if (!dedupKey.includes(scopeSuffix)) {
                effectiveDedupKey = `${dedupKey}${scopeSuffix}`;
            }
        }

        // Deduplication check: if effectiveDedupKey provided, avoid creating duplicates within 5 minutes
        if (effectiveDedupKey) {
            const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
            const existing = await Notification.findOne({
                dedupKey: effectiveDedupKey,
                createdAt: { $gte: fiveMinutesAgo }
            });
            if (existing) {
                return existing;
            }
        }

        const notification = new Notification({
            recipient,
            recipientRole,
            title,
            message,
            category,
            priority,
            entityType,
            entityId,
            metadata,
            dedupKey: effectiveDedupKey
        });

        await notification.save();

        let socketDelivered = false;
        let deliveryStatus = "PENDING_SOCKET";
        let deliveryError = null;

        // Real-time dispatch via Socket.IO
        try {
            const io = getIO();
            const payload = {
                id: notification._id,
                title: notification.title,
                message: notification.message,
                category: notification.category,
                priority: notification.priority,
                entityType: notification.entityType,
                entityId: notification.entityId,
                metadata: notification.metadata,
                createdAt: notification.createdAt,
                read: false
            };

            if (recipient) {
                io.to(`user:${recipient}`).emit("notification:new", payload);
                socketDelivered = true;
            } else if (recipientRole) {
                // Scoped role delivery
                if (recipientRole === "ADMISSION_ADMINS") {
                    io.to("role:HEADWARDEN").to("role:INCHARGE").emit("notification:new", payload);
                } else if (recipientRole === "ANTI_RAGGING") {
                    io.to("clearance:ANTI_RAGGING").emit("notification:new", payload);
                } else {
                    io.to(`role:${recipientRole}`).emit("notification:new", payload);
                }
                socketDelivered = true;
            }
            // Honest delivery semantics: DISPATCHED_SOCKET means emitted to Socket.IO engine (client ACK not guaranteed)
            deliveryStatus = socketDelivered ? "DISPATCHED_SOCKET" : "PENDING_SOCKET";
        } catch (socketErr) {
            // Socket might not be initialized in test or background environments
            logger.warn("Socket notification broadcast skipped: " + socketErr.message);
            deliveryStatus = "FAILED";
            deliveryError = socketErr.message;
        }

        // Update delivery tracking metadata on persisted notification
        notification.metadata = {
            ...(metadata || {}),
            deliveryStatus,
            socketDelivered,
            deliveryAttempts: 1,
            lastAttemptAt: new Date(),
            ...(deliveryError ? { lastError: deliveryError } : {})
        };
        notification.markModified("metadata");
        await notification.save();

        return notification;
    } catch (err) {
        logger.error("createNotification error:", err);
        throw err;
    }
}

/**
 * Retrieve notifications for a specific user and their role.
 */
async function getUserNotifications(userId, userRole, { limit = 30, page = 1, unreadOnly = false } = {}) {
    const query = {
        $or: [
            { recipient: userId },
            { recipientRole: userRole }
        ]
    };

    // If role is HEADWARDEN or INCHARGE, also include notifications with recipientRole 'ADMISSION_ADMINS'
    if (["HEADWARDEN", "INCHARGE"].includes(userRole)) {
        query.$or.push({ recipientRole: "ADMISSION_ADMINS" });
    }

    if (unreadOnly) {
        query.$and = [
            {
                $or: [
                    { recipient: userId, read: false },
                    { recipientRole: { $in: [userRole, "ADMISSION_ADMINS"] }, readBy: { $ne: userId } }
                ]
            }
        ];
    }

    const skip = (page - 1) * limit;
    const [rawNotifications, total] = await Promise.all([
        Notification.find(query)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        Notification.countDocuments(query)
    ]);

    const notifications = rawNotifications.map(n => {
        const isRead = n.recipient ? n.read : (n.readBy || []).some(id => String(id) === String(userId));
        return {
            ...n,
            read: isRead
        };
    });

    return {
        notifications,
        total,
        page,
        totalPages: Math.ceil(total / limit)
    };
}

/**
 * Fast query for unread notification count.
 */
async function getUnreadCount(userId, userRole) {
    const roles = [userRole];
    if (["HEADWARDEN", "INCHARGE"].includes(userRole)) {
        roles.push("ADMISSION_ADMINS");
    }

    const count = await Notification.countDocuments({
        $or: [
            { recipient: userId, read: false },
            { recipientRole: { $in: roles }, readBy: { $ne: userId } }
        ]
    });

    return count;
}

/**
 * Mark a single notification as read by this user.
 */
async function markAsRead(notificationId, userId, userRole) {
    const notif = await Notification.findById(notificationId);
    if (!notif) return null;

    const isDirectRecipient = notif.recipient && String(notif.recipient) === String(userId);
    const isRoleRecipient = notif.recipientRole === userRole ||
        (["HEADWARDEN", "INCHARGE"].includes(userRole) && notif.recipientRole === "ADMISSION_ADMINS");

    if (!isDirectRecipient && !isRoleRecipient) {
        return { success: false, unauthorized: true };
    }

    if (isDirectRecipient) {
        notif.read = true;
        notif.readAt = new Date();
        await notif.save();
    } else {
        // Role-based notification: atomically isolate read state per administrator
        await Notification.findByIdAndUpdate(notificationId, {
            $addToSet: { readBy: userId }
        });
    }

    return { success: true };
}

/**
 * Mark all notifications for this user as read.
 */
async function markAllAsRead(userId, userRole) {
    const roles = [userRole];
    if (["HEADWARDEN", "INCHARGE"].includes(userRole)) {
        roles.push("ADMISSION_ADMINS");
    }

    await Promise.all([
        Notification.updateMany(
            { recipient: userId, read: false },
            { $set: { read: true, readAt: new Date() } }
        ),
        Notification.updateMany(
            { recipientRole: { $in: roles }, readBy: { $ne: userId } },
            { $addToSet: { readBy: userId } }
        )
    ]);

    return { success: true };
}

async function broadcastNotification({ roles = [], userIds = [], title, message, category = "OPERATIONS", priority = "HIGH", entityType = "complaint", entityId = null, type, link, dedupKey }) {
    try {
        if (Array.isArray(roles) && roles.length > 0) {
            for (const r of roles) {
                await createNotification({
                    recipientRole: r,
                    title,
                    message,
                    category,
                    priority,
                    entityType,
                    entityId,
                    metadata: { type, link },
                    dedupKey: dedupKey ? `${dedupKey}_${r}` : null
                });
            }
        }
        if (Array.isArray(userIds) && userIds.length > 0) {
            // Guarantee that only active users receive notifications
            const { User } = require("../models/User");
            const activeUsers = await User.find({
                _id: { $in: userIds },
                isActive: true
            }).select("_id").lean();

            for (const u of activeUsers) {
                const uid = u._id;
                await createNotification({
                    recipient: uid,
                    title,
                    message,
                    category,
                    priority,
                    entityType,
                    entityId,
                    metadata: { type, link },
                    dedupKey: dedupKey ? `${dedupKey}_${uid}` : null
                });
            }
        }
    } catch (e) {
        logger.error("broadcastNotification error:", e.message);
    }
}

/**
 * Dispatches targeted notifications to department stakeholders based on department configuration.
 * Respects active staff status, department boundaries, deduplication, and Anti-Ragging isolation.
 */
async function notifyDepartmentStakeholders({
    departmentId,
    department = null,
    eventType, // "onNewComplaint" | "onAssignment" | "onUnassigned" | "onAckDelay" | "onStartDelay" | "onEscalation" | "onReassignment" | "onResolution"
    complaint,
    title,
    message,
    priority = "MEDIUM",
    category = "COMPLAINT",
    extraUserIds = [],
    dedupKey = null
}) {
    try {
        const Department = require("../models/Department");
        const { User } = require("../models/User");

        let dept = department;
        if (!dept && departmentId) {
            dept = await Department.findById(departmentId).lean();
        }
        if (!dept && complaint?.departmentId) {
            dept = await Department.findById(complaint.departmentId).lean();
        }

        const config = dept?.notificationConfig || {};
        const events = config.events || {};

        // 1. Check if the event is enabled (defaults to true if undefined)
        if (eventType && events[eventType] === false) {
            return { sent: false, reason: `Event '${eventType}' is disabled in department notification settings` };
        }

        // 2. Anti-Ragging confidentiality boundary check
        const { getDepartmentFlags } = require("../utils/departmentPolicy");
        const { isConfidentialComplaint } = require("../utils/antiRaggingAccess");
        const isAntiRagging = Boolean(isConfidentialComplaint(complaint) || (dept && getDepartmentFlags(dept).confidential));

        // 3. Collect recipient user IDs
        const recipientUserIds = new Set();

        // 3a. Custom department notification recipients
        if (config.notifyCustomRecipients !== false && Array.isArray(dept?.notificationRecipients)) {
            for (const r of dept.notificationRecipients) {
                const rid = r?._id || r;
                if (rid) recipientUserIds.add(String(rid));
            }
        }

        // 3b. Department supervisor
        if (config.notifySupervisor !== false && dept?.supervisor) {
            const sid = dept.supervisor?._id || dept.supervisor;
            if (sid) recipientUserIds.add(String(sid));
        }

        // 3c. Extra user IDs (e.g. assigned employee)
        if (config.notifyAssignedStaff !== false && Array.isArray(extraUserIds)) {
            for (const uid of extraUserIds) {
                const id = uid?._id || uid;
                if (id) recipientUserIds.add(String(id));
            }
        }

        // 4. Filter recipients to ONLY active users (prevent sending to deactivated staff)
        let activeRecipientIds = [];
        if (recipientUserIds.size > 0) {
            const activeUsers = await User.find({
                _id: { $in: Array.from(recipientUserIds) },
                isActive: true
            }).select("_id role email dashboardPermissions grantedPermissions revokedPermissions").lean();

            // Anti-Ragging guard: only users with Anti-Ragging access can receive Anti-Ragging alerts
            if (isAntiRagging) {
                const { hasAntiRaggingAccess } = require("../utils/antiRaggingAccess");
                activeRecipientIds = activeUsers
                    .filter(hasAntiRaggingAccess)
                    .map(u => String(u._id));
            } else {
                activeRecipientIds = activeUsers.map(u => String(u._id));
            }
        }

        // 5. Determine operational role broadcasts
        const targetRoles = [];
        if (!isAntiRagging) {
            if (config.notifyIncharge !== false) {
                targetRoles.push("INCHARGE");
                // For unassigned alerts or escalations, also notify Wardens
                if (["onUnassigned", "onEscalation"].includes(eventType)) {
                    targetRoles.push("WARDEN", "HEADWARDEN");
                }
            }
        } else {
            // Anti-Ragging strictly isolated to ANTI_RAGGING committee
            targetRoles.push("ANTI_RAGGING");
        }

        // 6. Broadcast to active users and authorized roles (sanitize confidential Anti-Ragging content)
        const finalDedup = dedupKey || (complaint ? `${eventType}_${complaint._id || complaint}` : null);
        const finalTitle = isAntiRagging ? "Confidential Anti-Ragging Update" : title;
        const finalMessage = isAntiRagging
            ? `A confidential Anti-Ragging report (#${String(complaint?._id || "").slice(-6).toUpperCase()}) requires committee attention.`
            : message;
        const finalCategory = isAntiRagging ? "ANTI_RAGGING" : category;
        const finalLink = isAntiRagging
            ? "/anti-ragging-dashboard"
            : (complaint ? `/incharge-dashboard?tab=complaints&id=${complaint._id || complaint}` : null);

        await broadcastNotification({
            roles: targetRoles,
            userIds: activeRecipientIds,
            title: finalTitle,
            message: finalMessage,
            category: finalCategory,
            priority,
            entityType: "complaint",
            entityId: complaint ? String(complaint._id || complaint) : null,
            type: eventType,
            link: finalLink,
            dedupKey: finalDedup
        });

        return {
            sent: true,
            recipients: activeRecipientIds,
            roles: targetRoles,
            eventType
        };
    } catch (err) {
        logger.error("notifyDepartmentStakeholders error:", err);
        return { sent: false, error: err.message };
    }
}

/**
 * Retries delivery of a failed or pending notification via Socket.IO
 */
async function retryNotificationDelivery(notificationId) {
    const notification = await Notification.findById(notificationId);
    if (!notification) {
        return { success: false, reason: "Notification not found" };
    }

    const currentAttempts = (notification.metadata?.deliveryAttempts || 1) + 1;
    let socketDelivered = false;
    let deliveryStatus = "FAILED";
    let deliveryError = null;

    try {
        const io = getIO();
        const payload = {
            id: notification._id,
            title: notification.title,
            message: notification.message,
            category: notification.category,
            priority: notification.priority,
            entityType: notification.entityType,
            entityId: notification.entityId,
            metadata: notification.metadata,
            createdAt: notification.createdAt,
            read: notification.read
        };

        if (notification.recipient) {
            io.to(`user:${notification.recipient}`).emit("notification:new", payload);
            socketDelivered = true;
        } else if (notification.recipientRole) {
            if (notification.recipientRole === "ADMISSION_ADMINS") {
                io.to("role:HEADWARDEN").to("role:INCHARGE").emit("notification:new", payload);
            } else if (notification.recipientRole === "ANTI_RAGGING") {
                io.to("clearance:ANTI_RAGGING").emit("notification:new", payload);
            } else {
                io.to(`role:${notification.recipientRole}`).emit("notification:new", payload);
            }
            socketDelivered = true;
        }
        deliveryStatus = socketDelivered ? "DISPATCHED_SOCKET" : "PENDING_SOCKET";
    } catch (socketErr) {
        deliveryStatus = "FAILED";
        deliveryError = socketErr.message;
    }

    notification.metadata = {
        ...(notification.metadata || {}),
        deliveryStatus,
        socketDelivered,
        deliveryAttempts: currentAttempts,
        lastAttemptAt: new Date(),
        ...(deliveryError ? { lastError: deliveryError } : {})
    };
    notification.markModified("metadata");
    await notification.save();

    return {
        success: deliveryStatus === "DISPATCHED_SOCKET",
        deliveryStatus,
        socketDelivered,
        attempts: currentAttempts,
        notificationId: notification._id
    };
}

/**
 * Lists failed notifications for Main Admin operational recovery,
 * sanitizing confidential Anti-Ragging payloads.
 */
async function getFailedNotifications({ limit = 50 } = {}) {
    const docs = await Notification.find({ "metadata.deliveryStatus": "FAILED" })
        .sort({ createdAt: -1 })
        .limit(Math.min(Number(limit) || 50, 100))
        .lean();

    return docs.map(n => {
        if (n.category === "ANTI_RAGGING" || n.metadata?.isConfidential) {
            return {
                _id: n._id,
                category: n.category,
                priority: n.priority,
                recipientRole: n.recipientRole,
                title: "Confidential Case Notification (Restricted)",
                message: "Details restricted to Anti-Ragging Committee.",
                metadata: {
                    deliveryStatus: n.metadata?.deliveryStatus,
                    deliveryAttempts: n.metadata?.deliveryAttempts || 0,
                    lastAttemptAt: n.metadata?.lastAttemptAt || null,
                    lastError: n.metadata?.lastError || "Delivery failed"
                },
                createdAt: n.createdAt
            };
        }
        return n;
    });
}

/**
 * Dispatches a critical safety alert to institution-approved emergency roles.
 * Never sends real external SMS/Email unless explicitly configured & authorized,
 * and never exposes confidential Anti-Ragging details externally.
 */
async function dispatchCriticalSafetyAlert({
    title,
    message,
    entityType = "system",
    entityId = null,
    isConfidential = false,
    dedupKey = null
}) {
    const { getSettings } = require("./settingsService");
    const settings = await getSettings();
    const emergencyRoles = isConfidential
        ? ["ANTI_RAGGING"]
        : (settings?.approvedNotificationRecipients?.emergencyRoles?.length
            ? settings.approvedNotificationRecipients.emergencyRoles
            : ["MAIN_ADMIN", "INCHARGE", "HEADWARDEN", "SECURITY"]);

    const extConfig = settings?.approvedNotificationRecipients || {};
    const externalAuthorized = !isConfidential && (extConfig.criticalExternalEmailEnabled || extConfig.criticalExternalSmsEnabled) && extConfig.criticalExternalProvider && extConfig.criticalExternalProvider !== "NONE";

    await broadcastNotification({
        roles: emergencyRoles,
        title,
        message,
        category: isConfidential ? "ANTI_RAGGING" : "SECURITY",
        priority: "URGENT",
        entityType,
        entityId,
        dedupKey
    });

    return {
        notifiedRoles: emergencyRoles,
        count: emergencyRoles.length,
        externalDeliveryStatus: externalAuthorized ? "IN_APP_ONLY_EXTERNAL_NOT_IMPLEMENTED" : "SKIPPED_NOT_CONFIGURED"
    };
}

/**
 * Retries notifications in FAILED state up to maxAttempts.
 * Returns a summary of attempted, succeeded, and still-failing notifications.
 */
async function retryFailedNotifications({ maxAttempts = 5, limit = 50 } = {}) {
    const failedDocs = await Notification.find({
        "metadata.deliveryStatus": "FAILED",
        $or: [
            { "metadata.deliveryAttempts": { $lt: maxAttempts } },
            { "metadata.deliveryAttempts": { $exists: false } }
        ]
    })
        .sort({ createdAt: 1 })
        .limit(Math.min(Number(limit) || 50, 100))
        .select("_id")
        .lean();

    let attempted = 0;
    let succeeded = 0;
    let failed = 0;

    for (const doc of failedDocs) {
        attempted++;
        try {
            const res = await retryNotificationDelivery(doc._id);
            if (res.success) succeeded++;
            else failed++;
        } catch (err) {
            failed++;
            logger.warn(`[NotificationRetry] Retry failed for ${doc._id}: ${err.message}`);
        }
    }

    return { attempted, succeeded, failed };
}

module.exports = {
    createNotification,
    broadcastNotification,
    notifyDepartmentStakeholders,
    getUserNotifications,
    getUnreadCount,
    markAsRead,
    markAllAsRead,
    retryNotificationDelivery,
    retryFailedNotifications,
    getFailedNotifications,
    dispatchCriticalSafetyAlert
};

