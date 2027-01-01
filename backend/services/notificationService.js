const Notification = require("../models/Notification");
const { getIO } = require("../socket");
const logger = require("../utils/logger");
const { hasAntiRaggingAccess } = require("../utils/antiRaggingAccess");

function isConfidentialNotice({ category, metadata, recipientRole }) {
    return category === "ANTI_RAGGING" || metadata?.isConfidential || recipientRole === "ANTI_RAGGING";
}

const excludeConfidentialNotices = {
    category: { $ne: "ANTI_RAGGING" },
    "metadata.isConfidential": { $ne: true },
    recipientRole: { $ne: "ANTI_RAGGING" }
};

const recordSpecificTypes = [
    "REASSIGNED_JOB",
    "NEW_ASSIGNMENT",
    "COMPLAINT_RESOLVED_PENDING_CONFIRMATION",
    "UNROUTED_COMPLAINT_MANAGEMENT_REVIEW",
    "ACK_DEADLINE_BREACHED",
    "SLA_BREACHED"
];
const complaintCategories = ["COMPLAINT", "ESCALATION"];
const complaintNotice = {
    entityType: "complaint",
    category: { $ne: "ANTI_RAGGING" },
    "metadata.type": { $ne: "SECURITY_INCIDENT_ESCALATED" },
    $or: [
        { entityId: { $nin: [null, ""] } },
        { category: { $in: complaintCategories } },
        { "metadata.type": { $in: recordSpecificTypes } }
    ]
};

async function complaintNoticeGuard(user) {
    const Complaint = require("../models/Complaint");
    const { complaintVisibility } = require("./complaintVisibility");
    const ids = await Complaint.distinct("_id", await complaintVisibility(user));
    return { $or: [{ $nor: [complaintNotice] }, { entityId: { $in: ids.map(String) } }] };
}

async function notificationRooms(notification) {
    const { recipient, recipientRole, entityType, entityId, category, metadata } = notification;
    const { User } = require("../models/User");
    const confidential = isConfidentialNotice(notification);
    if (confidential && !recipient) return ["clearance:ANTI_RAGGING"];
    if (confidential) {
        const user = await User.findOne({ _id: recipient, isActive: true }).lean();
        return hasAntiRaggingAccess(user) ? [`user:${recipient}`] : [];
    }
    const complaintLinked = entityType === "complaint" && metadata?.type !== "SECURITY_INCIDENT_ESCALATED" &&
        Boolean(entityId || complaintCategories.includes(category) || recordSpecificTypes.includes(metadata?.type));
    if (complaintLinked) {
        if (!require("mongoose").isValidObjectId(entityId) || (!recipient && !recipientRole)) return [];
        const Complaint = require("../models/Complaint");
        const { canViewComplaint } = require("./complaintVisibility");
        const complaint = await Complaint.findById(entityId).lean();
        if (!complaint) return [];
        const accounts = await User.find({ isActive: true, ...(recipient ? { _id: recipient } : { role: recipientRole }) }).lean();
        const decisions = await Promise.all(accounts.map(account => canViewComplaint(account, complaint)));
        return accounts.filter((_, i) => decisions[i]).map(account => `user:${account._id}`);
    }
    if (recipient) return [`user:${recipient}`];
    if (recipientRole === "ADMISSION_ADMINS") return ["role:HEADWARDEN", "role:INCHARGE"];
    return recipientRole ? [`role:${recipientRole}`] : [];
}

async function notificationAudience(userId, userRole) {
    const { User } = require("../models/User");
    const user = await User.findById(userId).select("role dashboardPermissions grantedPermissions revokedPermissions isActive assignedFloors assignedBlocks").lean();
    const canReadConfidential = Boolean(user && user.isActive !== false && hasAntiRaggingAccess(user));
    const roles = [userRole].filter(role => role !== "ANTI_RAGGING");
    if (["HEADWARDEN", "INCHARGE"].includes(userRole)) roles.push("ADMISSION_ADMINS");
    if (canReadConfidential) roles.push("ANTI_RAGGING");
    const clearance = canReadConfidential ? {} : excludeConfidentialNotices;
    const guards = { $and: [clearance, await complaintNoticeGuard(user)] };
    return { roles, guards };
}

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

            const rooms = await notificationRooms(notification);
            if (rooms.length) io.to(rooms).emit("notification:new", payload);
            socketDelivered = rooms.length > 0;
            // Honest delivery semantics: DISPATCHED_SOCKET means emitted to Socket.IO engine (client ACK not guaranteed)
            deliveryStatus = socketDelivered ? "DISPATCHED_SOCKET" : "WITHHELD";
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
    const { roles, guards } = await notificationAudience(userId, userRole);
    const query = {
        ...guards,
        $or: [
            { recipient: userId },
            { recipient: null, recipientRole: { $in: roles } }
        ]
    };

    if (unreadOnly) {
        query.$and.push(
            {
                $or: [
                    { recipient: userId, read: false },
                    { recipient: null, recipientRole: { $in: roles }, readBy: { $ne: userId } }
                ]
            }
        );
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
    const { roles, guards } = await notificationAudience(userId, userRole);
    const count = await Notification.countDocuments({
        ...guards,
        $or: [
            { recipient: userId, read: false },
            { recipient: null, recipientRole: { $in: roles }, readBy: { $ne: userId } }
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

    const { roles, guards } = await notificationAudience(userId, userRole);
    if (!await Notification.exists({ _id: notificationId, ...guards })) {
        return { success: false, unauthorized: true };
    }
    const isDirectRecipient = notif.recipient && String(notif.recipient) === String(userId);
    const isRoleRecipient = !notif.recipient && roles.includes(notif.recipientRole);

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
    const { roles, guards } = await notificationAudience(userId, userRole);

    await Promise.all([
        Notification.updateMany(
            { ...guards, recipient: userId, read: false },
            { $set: { read: true, readAt: new Date() } }
        ),
        Notification.updateMany(
            { $and: [guards, { recipient: null, recipientRole: { $in: roles }, readBy: { $ne: userId } }] },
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
                const { canViewComplaint } = require("./complaintVisibility");
                const visible = await Promise.all(activeUsers.map(u => !complaint || canViewComplaint(u, complaint)));
                activeRecipientIds = activeUsers.filter((_, index) => visible[index]).map(u => String(u._id));
            }
        }

        // 5. Determine operational role broadcasts
        const targetRoles = [];
        if (!isAntiRagging && !complaint) {
            if (config.notifyIncharge !== false) {
                targetRoles.push("INCHARGE");
                // For unassigned alerts or escalations, also notify Wardens
                if (["onUnassigned", "onEscalation"].includes(eventType)) {
                    targetRoles.push("WARDEN", "HEADWARDEN");
                }
            }
        } else if (isAntiRagging) {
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
async function retryNotificationDelivery(notificationId, actor = null) {
    const notification = await Notification.findById(notificationId);
    if (!notification) {
        return { success: false, reason: "Notification not found" };
    }
    if (actor && isConfidentialNotice(notification) && !hasAntiRaggingAccess(actor)) {
        return { success: false, deliveryStatus: "WITHHELD", reason: "Confidential notice clearance is required." };
    }
    if (await Notification.exists({ _id: notificationId, ...complaintNotice })) {
        if (actor && !await Notification.exists({ _id: notificationId, ...await complaintNoticeGuard(actor) })) {
            return { success: false, deliveryStatus: "WITHHELD", reason: "Complaint audience must be reauthorized." };
        }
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

        const rooms = await notificationRooms(notification);
        if (rooms.length) io.to(rooms).emit("notification:new", payload);
        socketDelivered = rooms.length > 0;
        deliveryStatus = socketDelivered ? "DISPATCHED_SOCKET" : "WITHHELD";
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
async function getFailedNotifications({ limit = 50, user } = {}) {
    const clearance = hasAntiRaggingAccess(user) ? {} : excludeConfidentialNotices;
    const docs = await Notification.find({ "metadata.deliveryStatus": "FAILED", ...clearance, ...await complaintNoticeGuard(user) })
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

