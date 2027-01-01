const Complaint = require("../models/Complaint");
const Department = require("../models/Department");
const EscalationEvent = require("../models/EscalationEvent");
const ComplaintEvent = require("../models/ComplaintEvent");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const { broadcastNotification, createNotification, notifyDepartmentStakeholders } = require("./notificationService");
const { getISTDayRange } = require("../utils/istTime");
const { isConfidentialComplaint } = require("../utils/antiRaggingAccess");
const { businessMinutesBetween } = require("../utils/operationalCalendar");
const logger = require("../utils/logger");

let isEvaluating = false;

/**
 * Evaluates open complaints against their department's escalation policy.
 * Idempotent, mutex-protected, and strictly ignores resolved complaints.
 */
async function evaluateEscalations(options = {}) {
    if (isEvaluating) {
        logger.warn("[EscalationEngine] Skipped tick: Previous escalation evaluation still in progress.");
        return { skipped: true, reason: "CONCURRENT_EXECUTION_BLOCKED" };
    }

    isEvaluating = true;
    const now = new Date();
    const escalatedResults = [];
    const reminderResults = [];

    try {
        const { getSettings } = require("./settingsService");
        const settings = await getSettings();
        const openQuery = {
            securityDeskIntake: { $ne: true },
            status: { $in: ["Pending", "In Progress", "Reopened"] },
            lifecycleState: { $nin: ["CONFIRMED", "CLOSED", "ADMINISTRATIVELY_CLOSED"] }
        };
        if (options.complaintId) openQuery._id = options.complaintId;
        const openComplaints = await Complaint.find(openQuery).populate("departmentId assignedTo");

        for (const comp of openComplaints) {
            const dept = comp.departmentId;
            const defaultPolicy = {
                unresolvedThresholdHours: settings?.overdueResolutionHours ?? 48,
                priorityThresholdsHours: { emergency: 2, high: 12, normal: settings?.overdueResolutionHours ?? 48, low: 72 },
                ackDeadlineMinutes: settings?.overdueAckMinutes ?? 120,
                startDeadlineMinutes: 240,
                resolveDeadlineMinutes: (settings?.overdueResolutionHours ?? 48) * 60,
                reEscalationIntervalMinutes: settings?.escalationReIntervalMinutes ?? 360
            };
            const policy = dept?.escalationPolicy || defaultPolicy;

            let shouldEscalate = false;
            let triggerType = null;
            let reason = "";
            let chainActions = null;
            let chainRoles = null;

            const createdTime = new Date(comp.createdAt);
            const ageHours = (now - createdTime) / (1000 * 60 * 60);

            const priority = String(comp.priority || "Normal").toLowerCase();
            const isEmergency = priority === "emergency" || priority === "urgent" || Boolean(comp.isSecurity);

            let thresholdHours = 48;
            if (isEmergency) {
                thresholdHours = policy.priorityThresholdsHours?.emergency ?? 2;
            } else if (priority === "high") {
                thresholdHours = policy.priorityThresholdsHours?.high ?? 12;
            } else if (priority === "low") {
                thresholdHours = policy.priorityThresholdsHours?.low ?? 72;
            } else {
                thresholdHours = policy.unresolvedThresholdHours ?? policy.priorityThresholdsHours?.normal ?? 48;
            }

            // Authoritative Resolution SLA check: honor stored comp.slaDueAt if set; otherwise fall back to policy threshold
            if (comp.slaDueAt) {
                if (now >= new Date(comp.slaDueAt)) {
                    shouldEscalate = true;
                    triggerType = isEmergency ? "EMERGENCY_UNRESOLVED" : "UNRESOLVED_THRESHOLD";
                    reason = isEmergency
                        ? `Urgent emergency safety issue exceeded authoritative SLA deadline (${Math.round(ageHours)} hrs elapsed)`
                        : `Complaint exceeded authoritative SLA deadline (${Math.round(ageHours)} hrs elapsed)`;
                }
            } else if (ageHours >= thresholdHours) {
                shouldEscalate = true;
                triggerType = isEmergency ? "EMERGENCY_UNRESOLVED" : "UNRESOLVED_THRESHOLD";
                reason = isEmergency
                    ? `Urgent emergency safety issue unresolved for ${Math.round(ageHours)} hrs (Emergency threshold: ${thresholdHours} hrs)`
                    : `Complaint unresolved for ${Math.round(ageHours)} hrs (Configured threshold: ${thresholdHours} hrs)`;
            }

            const assignedTime = comp.assignedAt ? new Date(comp.assignedAt) : createdTime;
            const ageMinutes = (now - assignedTime) / (1000 * 60);

            // Reminders: If assigned and pending acknowledgment, send reminder before breach (idempotent via dedupKey)
            if (comp.assignedTo && !comp.acceptedAt) {
                const reminderDedupKey = `staff_remind_ack_${comp._id}_${comp.assignedTo._id || comp.assignedTo}`;
                const alreadyReminded = await Notification.exists({ dedupKey: reminderDedupKey });
                const effectiveAckMs = comp.ackDeadline
                    ? (new Date(comp.ackDeadline).getTime() - assignedTime.getTime())
                    : (policy.ackDeadlineMinutes ? policy.ackDeadlineMinutes * 60 * 1000 : 0);
                const elapsedAckMs = now.getTime() - assignedTime.getTime();
                if (!alreadyReminded && effectiveAckMs > 0 && elapsedAckMs >= (effectiveAckMs * 0.5)) {
                    const minsLeft = Math.max(1, Math.round((effectiveAckMs - elapsedAckMs) / (1000 * 60)));
                    await createNotification({
                        recipient: comp.assignedTo._id || comp.assignedTo,
                        title: "⏰ Reminder: Awaiting Acknowledgment",
                        message: `Complaint "${comp.title}" assigned to you is awaiting acknowledgment (${minsLeft} mins until escalation).`,
                        category: "COMPLAINT",
                        priority: "MEDIUM",
                        entityType: "complaint",
                        entityId: String(comp._id),
                        dedupKey: reminderDedupKey
                    }).catch(err => logger.warn(`[EscalationEngine] Ack reminder notification error for ${comp._id}: ${err.message}`));
                    reminderResults.push(comp._id);
                }
            }

            // Check 1: Unacknowledged beyond authoritative ackDeadline (or policy fallback if unset)
            if (!shouldEscalate && !comp.acceptedAt) {
                if (comp.ackDeadline && now > new Date(comp.ackDeadline)) {
                    shouldEscalate = true;
                    triggerType = "UNACKNOWLEDGED_DEADLINE";
                    reason = `Job unacknowledged beyond authoritative acknowledgement deadline (${Math.round(ageMinutes)} mins elapsed)`;
                } else if (!comp.ackDeadline && policy.ackDeadlineMinutes && ageMinutes > policy.ackDeadlineMinutes) {
                    shouldEscalate = true;
                    triggerType = "UNACKNOWLEDGED_DEADLINE";
                    reason = `Job unacknowledged for ${Math.round(ageMinutes)} mins (Deadline: ${policy.ackDeadlineMinutes} mins)`;
                }
            }
            // Check 2: Unstarted beyond deadline
            else if (!shouldEscalate && comp.acceptedAt && !comp.workStartedAt && policy.startDeadlineMinutes) {
                const acceptedMinutes = (now - new Date(comp.acceptedAt)) / (1000 * 60);
                if (acceptedMinutes > policy.startDeadlineMinutes) {
                    shouldEscalate = true;
                    triggerType = "UNSTARTED_DEADLINE";
                    reason = `Work not started after ${Math.round(acceptedMinutes)} mins of acceptance (Deadline: ${policy.startDeadlineMinutes} mins)`;
                }
            }
            // Check 3: In progress beyond resolution deadline
            else if (!shouldEscalate && comp.workStartedAt && policy.resolveDeadlineMinutes) {
                const progressMinutes = (now - new Date(comp.workStartedAt)) / (1000 * 60);
                if (progressMinutes > policy.resolveDeadlineMinutes) {
                    shouldEscalate = true;
                    triggerType = "IN_PROGRESS_OVERDUE";
                    reason = `Work in progress for ${Math.round(progressMinutes)} mins without resolution (Deadline: ${policy.resolveDeadlineMinutes} mins)`;
                }
            }
            // Check 4: Repeatedly Reopened
            else if (!shouldEscalate && comp.status === "Reopened") {
                const reopenCount = (comp.statusHistory || []).filter(s => s.status === "Reopened").length;
                if (reopenCount >= 2) {
                    shouldEscalate = true;
                    triggerType = "REPEATEDLY_REOPENED";
                    reason = `Complaint repeatedly reopened ${reopenCount} times by resident`;
                }
            }

            // A configured chain replaces the default threshold checks. An empty chain keeps today's behaviour.
            if (Array.isArray(dept?.escalationChain) && dept.escalationChain.length) {
                shouldEscalate = false;
                triggerType = null;
                reason = "";
                const sorted = [...dept.escalationChain].sort((a, b) => (a.order || 0) - (b.order || 0));
                const level = sorted[comp.escalationLevel || 0];
                if (level) {
                    const anchor = level.condition === "UNACKNOWLEDGED"
                        ? (comp.assignedAt || comp.createdAt)
                        : (level.condition === "UNSTARTED" ? (comp.acceptedAt || comp.createdAt) : comp.createdAt);
                    const elapsed = dept.businessHoursSla
                        ? businessMinutesBetween(anchor, now, settings?.operationalCalendar)
                        : (now - new Date(anchor)) / 60000;
                    const conditionMet = level.condition === "UNRESOLVED"
                        || (level.condition === "UNACKNOWLEDGED" && !comp.acceptedAt)
                        || (level.condition === "UNSTARTED" && comp.acceptedAt && !comp.workStartedAt)
                        || (level.condition === "REOPENED" && comp.status === "Reopened");
                    if (conditionMet && elapsed >= Number(level.afterMinutes)) {
                        const triggerMap = {
                            UNACKNOWLEDGED: "UNACKNOWLEDGED_DEADLINE",
                            UNSTARTED: "UNSTARTED_DEADLINE",
                            UNRESOLVED: "UNRESOLVED_THRESHOLD",
                            REOPENED: "REPEATEDLY_REOPENED"
                        };
                        shouldEscalate = true;
                        triggerType = triggerMap[level.condition];
                        reason = `Escalation chain level ${level.order || ((comp.escalationLevel || 0) + 1)}: ${level.condition} for ${Math.round(elapsed)} minutes (threshold ${level.afterMinutes})`;
                        chainActions = Array.isArray(level.actions) && level.actions.length ? level.actions : ["NOTIFY"];
                        chainRoles = Array.isArray(level.notifyRoles) ? level.notifyRoles.filter(Boolean) : null;
                    }
                }
            }

            if (shouldEscalate) {
                const reEscalationIntervalMinutes = policy.reEscalationIntervalMinutes || 360;
                // Deduplication window check: Has this complaint already escalated within reEscalationIntervalMinutes?
                if (comp.lastEscalatedAt) {
                    const sinceLastEscalateMins = (now - new Date(comp.lastEscalatedAt)) / (1000 * 60);
                    if (sinceLastEscalateMins < reEscalationIntervalMinutes) {
                        continue; // Skip duplicate notification within the same cycle
                    }
                }

                // Increment escalation cycle & persist
                const newLevel = (comp.escalationLevel || 0) + 1;

                // Idempotency check: has this cycle already been created in EscalationEvent?
                const existingCycle = await EscalationEvent.findOne({
                    complaintId: comp._id,
                    escalationCycle: newLevel
                });
                if (existingCycle) {
                    continue;
                }

                comp.escalationLevel = newLevel;
                comp.lastEscalatedAt = now;

                const configuredRoles = (chainRoles && chainRoles.length)
                    ? (chainRoles.includes("MAIN_ADMIN") ? chainRoles : [...chainRoles, "MAIN_ADMIN"])
                    : settings?.approvedNotificationRecipients?.escalationRoles;
                const notifiedRoles = Array.isArray(configuredRoles) && configuredRoles.length > 0
                    ? configuredRoles
                    : ["WARDEN", "HEADWARDEN", "INCHARGE", "MAIN_ADMIN"];
                const notifiedUsers = [];
                const recipientNames = [];

                if (dept?.supervisor) {
                    notifiedUsers.push(dept.supervisor);
                }

                // Scoped notifications: Anti-Ragging escalations go ONLY to ANTI_RAGGING committee, never to WARDEN/HEADWARDEN/INCHARGE
                const isConfidential = isConfidentialComplaint(comp);
                const targetRoles = isConfidential
                    ? ["ANTI_RAGGING"]
                    : notifiedRoles;

                if (!Array.isArray(comp.escalationHistory)) {
                    comp.escalationHistory = [];
                }
                comp.escalationHistory.push({
                    escalationLevel: newLevel,
                    triggerType,
                    reason,
                    escalatedAt: now,
                    notifiedRoles: targetRoles,
                    notifiedUsers,
                    recipientNames,
                    priority: comp.priority || "Normal",
                    thresholdHours
                });

                comp.statusHistory.push({
                    status: comp.status,
                    note: `[Escalation Level ${newLevel}] ${reason}. Escalated to Supervisor and Wardens.`,
                    timestamp: now,
                    actor: "Escalation Engine"
                });

                await comp.save();

                // Record EscalationEvent — skip if no departmentId (legacy/unrouted complaint)
                const resolvedDeptId = dept?._id || comp.departmentId;
                if (resolvedDeptId) {
                    await EscalationEvent.create({
                        complaintId: comp._id,
                        departmentId: resolvedDeptId,
                        triggerType,
                        escalationCycle: newLevel,
                        notifiedRoles: targetRoles,
                        notifiedUsers,
                        assignedStaffId: comp.assignedTo?._id || null,
                        timestamp: now
                    });
                } else {
                    logger.warn(`[EscalationEngine] Skipping EscalationEvent for complaint ${comp._id} — no departmentId assigned (legacy/unrouted complaint). Escalation notification still sent.`);
                }

                // Append to ComplaintEvent
                await ComplaintEvent.create({
                    complaintId: comp._id,
                    eventType: "ESCALATED",
                    actor: { name: "System Escalation Engine", role: "SYSTEM" },
                    newState: { escalationLevel: newLevel, triggerType, priority: comp.priority },
                    note: `[Cycle ${newLevel}] ${reason}. Supervisor and Wardens notified.`
                });

                await AuditLog.create({
                    action: "COMPLAINT_ESCALATED",
                    performedBy: { id: comp.studentId || comp._id, name: "System Escalation Engine", role: "SYSTEM", email: "system@pict.edu" },
                    target: { id: comp._id, model: "Complaint", identifier: comp.title },
                    details: { escalationLevel: newLevel, triggerType, reason, outcome: "SUCCESS" }
                }).catch(e => console.error("AuditLog escalation error:", e.message));

                // Map trigger to configured event channel
                const eventChannel = triggerType === "UNACKNOWLEDGED_DEADLINE" ? "onAckDelay"
                    : (triggerType === "UNSTARTED_DEADLINE" ? "onStartDelay" : "onEscalation");

                if (isConfidential) {
                    await createNotification({
                        recipientRole: "ANTI_RAGGING",
                        title: `🚨 Confidential Anti-Ragging Escalation (Level ${newLevel})`,
                        message: `A confidential Anti-Ragging case (#${String(comp._id).slice(-6).toUpperCase()}) requires immediate committee attention.`,
                        category: "ANTI_RAGGING",
                        priority: "URGENT",
                        entityType: "complaint",
                        entityId: String(comp._id),
                        metadata: { isConfidential: true, escalationLevel: newLevel },
                        dedupKey: `escalation_ar_${comp._id}_lvl${newLevel}`
                    }).catch(() => {});
                } else {
                    await notifyDepartmentStakeholders({
                        department: dept,
                        eventType: eventChannel,
                        complaint: comp,
                        title: `🚨 Escalation Level ${newLevel}: ${comp.title}`,
                        message: `[${dept ? dept.name : 'General'}] ${reason}. Assigned to: ${comp.assignedTo ? comp.assignedTo.name : 'Unassigned'}`,
                        priority: "HIGH",
                        extraUserIds: comp.assignedTo ? [comp.assignedTo._id || comp.assignedTo] : [],
                        dedupKey: `escalation_${comp._id}_lvl${newLevel}`
                    }).catch(() => {});
                }

                if (chainActions?.includes("RAISE_PRIORITY")) {
                    const ladder = ["Low", "Normal", "High", "Emergency"];
                    const idx = ladder.indexOf(comp.priority || "Normal");
                    if (idx >= 0 && idx < ladder.length - 1) {
                        comp.priority = ladder[idx + 1];
                        await comp.save();
                    }
                }
                if (chainActions?.includes("REASSIGN") && !isConfidential) {
                    const { reassignComplaint } = require("./workloadRoutingService");
                    await reassignComplaint({
                        complaintId: comp._id,
                        reason: `Escalation chain level ${newLevel} reassignment`,
                        actor: { name: "Escalation Chain", role: "SYSTEM" }
                    }).catch((e) => logger.warn(`[EscalationEngine] Chain reassignment skipped for ${comp._id}: ${e.message}`));
                }

                escalatedResults.push({
                    complaintId: comp._id,
                    title: comp.title,
                    department: dept ? dept.name : "Unknown",
                    escalationLevel: newLevel,
                    triggerType,
                    reason
                });
            }
        }

        return {
            timestamp: now,
            escalatedCount: escalatedResults.length,
            remindedCount: reminderResults.length,
            escalations: escalatedResults
        };
    } catch (err) {
        logger.error(`[EscalationEngine] Uncaught failure: ${err.message}`);
        return { error: err.message, escalatedCount: 0 };
    } finally {
        isEvaluating = false;
    }
}

/**
 * Daily Operational Summary Report Generator.
 * Aggregates complaint volume, resolution metrics, over-capacity rooms, and pending escalations.
 */
async function generateDailyOperationalReport(referenceDate = new Date()) {
    const { dateKey, startUtc, endUtc } = getISTDayRange(referenceDate);

    const [openCount, resolvedTodayCount, pendingEscalations, overCapacityRooms] = await Promise.all([
        Complaint.countDocuments({ status: { $in: ["Pending", "In Progress", "Reopened"] } }),
        Complaint.countDocuments({ status: "Resolved", resolvedAt: { $gte: startUtc, $lte: endUtc } }),
        Complaint.countDocuments({ escalationLevel: { $gt: 0 }, status: { $ne: "Resolved" } }),
        require("../models/RoomOccupancy").countDocuments({ isOverCapacity: true })
    ]);

    const report = {
        generatedAt: new Date(),
        timezone: "Asia/Kolkata",
        date: dateKey,
        windowUtc: { start: startUtc, end: endUtc },
        metrics: {
            openComplaints: openCount,
            resolvedToday: resolvedTodayCount,
            pendingEscalations,
            overCapacityRooms
        },
        status: "GENERATED"
    };

    logger.info(`[DailyReport] Generated IST (${dateKey}) operational report: Open=${openCount}, ResolvedToday=${resolvedTodayCount}, Escalations=${pendingEscalations}, OverCapacityRooms=${overCapacityRooms}`);
    return report;
}

module.exports = {
    evaluateEscalations,
    generateDailyOperationalReport
};

