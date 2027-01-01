const mongoose = require("mongoose");
const Department = require("../models/Department");
const ComplaintCategory = require("../models/ComplaintCategory");
const { User, Staff } = require("../models/User");
const Complaint = require("../models/Complaint");
const ComplaintEvent = require("../models/ComplaintEvent");
const AuditLog = require("../models/AuditLog");
const { broadcastNotification, notifyDepartmentStakeholders, createNotification } = require("./notificationService");
const { isConfidentialComplaint, canAccessComplaint } = require("../utils/antiRaggingAccess");
const { getDepartmentFlags } = require("../utils/departmentPolicy");
const { addBusinessMinutes, shiftCovers } = require("../utils/operationalCalendar");
const { escapeRegex } = require("../utils/sanitize");

const inFlightAssignments = new Map();
const OVERSIGHT_ROLES = ["WARDEN", "HEADWARDEN", "INCHARGE", "MAIN_ADMIN"];

/** SLA/ack alerts: confidential complaints only ever reach Anti-Ragging-cleared recipients, with no title or details. */
function notifyOversight(comp, { type, title, message }) {
    if (comp.securityDeskIntake) return Promise.resolve();
    if (isConfidentialComplaint(comp)) {
        const ref = String(comp._id).slice(-6).toUpperCase();
        return createNotification({
            recipientRole: "ANTI_RAGGING",
            title: "Confidential Anti-Ragging SLA Alert",
            message: `A confidential Anti-Ragging report (#${ref}) requires committee attention.`,
            category: "ANTI_RAGGING",
            priority: "URGENT",
            entityType: "complaint",
            entityId: String(comp._id),
            metadata: { isConfidential: true, type },
            dedupKey: `${type}_${comp._id}`
        }).catch(() => { });
    }
    return broadcastNotification({
        roles: OVERSIGHT_ROLES, type, title, message, entityId: String(comp._id), link: "/admin-dashboard?tab=complaints"
    }).catch(() => {});
}

function stemsMatch(a, b) {
    if (!a || !b) return false;
    const s1 = String(a).toLowerCase().trim().replace(/[_-\s]+/g, " ");
    const s2 = String(b).toLowerCase().trim().replace(/[_-\s]+/g, " ");
    if (s1 === s2 || s1.includes(s2) || s2.includes(s1)) return true;
    const minLen = Math.min(s1.length, s2.length);
    if (minLen >= 4) {
        const stemLen = Math.min(minLen, 5);
        if (s1.slice(0, stemLen) === s2.slice(0, stemLen)) return true;
    }
    return false;
}

function getInFlightCount(empId) {
    return inFlightAssignments.get(String(empId)) || 0;
}

function reserveInFlight(empId) {
    const k = String(empId);
    inFlightAssignments.set(k, getInFlightCount(k) + 1);
}

function releaseInFlight(empId) {
    const k = String(empId);
    const count = getInFlightCount(k);
    if (count <= 1) {
        inFlightAssignments.delete(k);
    } else {
        inFlightAssignments.set(k, count - 1);
    }
}

/**
 * Normalizes priority into canonical institutional tiers
 */
function normalizePriority(p) {
    const s = String(p || "").toLowerCase().trim();
    if (s === "emergency" || s === "urgent") return "Emergency";
    if (s === "high") return "High";
    if (s === "low") return "Low";
    return "Normal";
}

/**
 * Calculates deadline intervals based on department SLA policy and priority
 */
function calculateDeadlines(department, priority = "Normal", baseTime = new Date(), calendar = null) {
    const norm = normalizePriority(priority);
    const policy = department?.workloadPolicy || {};
    const escPolicy = department?.escalationPolicy || {};
    const slaConfig = policy.slaMinutes || {
        emergency: 120, // 2 hours
        high: 360,      // 6 hours
        normal: 1440,   // 24 hours
        low: 2880       // 48 hours
    };

    const normalHours = escPolicy.unresolvedThresholdHours ?? escPolicy.priorityThresholdsHours?.normal;
    let slaMinutes = normalHours ? normalHours * 60 : (slaConfig.normal || 1440);
    if (norm === "Emergency") slaMinutes = escPolicy.priorityThresholdsHours?.emergency ? escPolicy.priorityThresholdsHours.emergency * 60 : (slaConfig.emergency || 120);
    else if (norm === "High") slaMinutes = escPolicy.priorityThresholdsHours?.high ? escPolicy.priorityThresholdsHours.high * 60 : (slaConfig.high || 360);
    else if (norm === "Low") slaMinutes = escPolicy.priorityThresholdsHours?.low ? escPolicy.priorityThresholdsHours.low * 60 : (slaConfig.low || 2880);

    // Authoritative acknowledgement deadline: escalationPolicy.ackDeadlineMinutes takes precedence
    let ackMinutes = escPolicy.ackDeadlineMinutes ?? policy.ackDeadlineMinutes ?? 120;
    if (norm === "Emergency") ackMinutes = Math.min(ackMinutes, 30);
    else if (norm === "High") ackMinutes = Math.min(ackMinutes, 45);

    const nowMs = baseTime.getTime();
    const due = (mins) => (department?.businessHoursSla && calendar)
        ? addBusinessMinutes(baseTime, mins, calendar)
        : new Date(nowMs + mins * 60 * 1000);
    return {
        priority: norm,
        slaMinutes,
        ackDeadlineMinutes: ackMinutes,
        slaDueAt: due(slaMinutes),
        ackDeadline: due(ackMinutes)
    };
}

async function resolveDeadlines(department, priority, baseTime) {
    let calendar = null;
    if (department?.businessHoursSla) {
        const { getSettings } = require("./settingsService");
        calendar = (await getSettings())?.operationalCalendar;
    }
    return calculateDeadlines(department, priority, baseTime, calendar);
}

/** First routing rule whose floor and category match. Empty floors/category means "any". */
function matchRoutingRule(rules, complaint) {
    if (!Array.isArray(rules) || !rules.length) return null;
    const floor = String(complaint?.floor || "");
    const door = String(complaint?.doorNumber || "");
    const category = String(complaint?.category || "").trim().toLowerCase();
    return rules.find((rule) => {
        if (!rule?.assignTo) return false;
        const floors = (rule.floors || []).map((f) => String(f).trim()).filter(Boolean);
        const floorOk = !floors.length || floors.includes(floor) || floors.includes(door) || floors.some((f) => door.startsWith(f));
        const cat = String(rule.category || "").trim().toLowerCase();
        return floorOk && (!cat || cat === category);
    }) || null;
}

/**
 * Calculates current weighted workload for an employee.
 * Multiple concurrent complaints supported without arbitrary 1-complaint limit.
 */
async function calculateEmployeeWorkload(employeeId, workloadPolicy = {}) {
    const weightPending = workloadPolicy.weightPending || 1;
    const weightOverdue = workloadPolicy.weightOverdue || 2;
    const now = new Date();

    const openComplaints = await Complaint.find({
        assignedTo: employeeId,
        status: { $in: ["Pending", "In Progress", "Reopened"] },
        lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED"] }
    }).select("status priority createdAt assignedAt escalationLevel slaDueAt ackDeadline");

    let pendingCount = 0;
    let inProgressCount = 0;
    let overdueCount = 0;
    let emergencyCount = 0;

    for (const c of openComplaints) {
        if (c.status === "Pending") pendingCount++;
        else inProgressCount++;

        if (c.priority === "Emergency" || c.priority === "Urgent") emergencyCount++;

        // Overdue check against SLA due date or 48 hours fallback
        const isSlaBreached = c.slaDueAt && now > new Date(c.slaDueAt);
        const ageHours = (now - new Date(c.createdAt)) / (1000 * 60 * 60);
        if (isSlaBreached || ageHours > 48 || c.escalationLevel > 0) {
            overdueCount++;
        }
    }

    const inFlight = getInFlightCount(employeeId);
    const activeCount = openComplaints.length + inFlight;
    const totalScore = (pendingCount * weightPending) + (inProgressCount * 1) + (overdueCount * weightOverdue) + (inFlight * 2);

    return {
        totalScore,
        activeCount,
        pendingCount,
        inProgressCount,
        overdueCount,
        emergencyCount
    };
}

let routingLock = Promise.resolve();

/**
 * Automatically routes and assigns a complaint to an eligible active employee in the department.
 * Implements student-directed department routing, immediate inbox delivery, and workload-aware assignment.
 */
async function _doRouteAndAssign({ complaintId, selectedDepartment, departmentId, selectedCategory, studentId, actor = { name: "System", role: "SYSTEM" } }) {
    const complaint = await Complaint.findById(complaintId);
    if (!complaint) throw new Error("Complaint not found");

    if (complaint.isArchived) throw new Error("Cannot reassign an archived complaint.");
    if (complaint.status === "Resolved") {
        throw new Error("Cannot route or assign a complaint that is already Resolved. Please reopen the complaint first if further maintenance is required.");
    }

    // 1. Resolve Target Department (Student-directed selection takes absolute precedence)
    let department = null;
    const targetDept = selectedDepartment || departmentId;

    if (targetDept) {
        if (mongoose.Types.ObjectId.isValid(targetDept)) {
            department = await Department.findOne({ _id: targetDept, isActive: true });
        }
        if (!department) {
            const deptClean = String(targetDept).trim();
            department = await Department.findOne({
                $or: [
                    { code: deptClean.toUpperCase() },
                    { name: { $regex: new RegExp(`^${escapeRegex(deptClean)}$`, "i") } }
                ],
                isActive: true
            });
        }
    }

    // Fallback: Resolve via explicit exact active ComplaintCategory only when student did NOT select a department
    if (!targetDept && !department && selectedCategory) {
        const catClean = String(selectedCategory).trim();
        const escapedCat = catClean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        department = await Department.findOne({
            $or: [
                { name: { $regex: new RegExp(`^${escapedCat}$`, "i") } },
                { code: catClean.toUpperCase() }
            ],
            isActive: true
        });

        if (!department) {
            const categoryDoc = await ComplaintCategory.findOne({
                name: { $regex: new RegExp(`^${escapedCat}$`, "i") },
                isActive: true
            }).populate("departmentId");

            if (categoryDoc && categoryDoc.departmentId && categoryDoc.departmentId.isActive !== false) {
                department = categoryDoc.departmentId;
            }
        }
    }

    // If no active department mapping, route to Management Review Queue
    if (!department) {
        complaint.departmentId = null;
        complaint.lifecycleState = "SUBMITTED";
        complaint.status = "Pending";
        complaint.statusHistory.push({
            status: "Pending",
            note: `No active department mapping configured for '${selectedDepartment || selectedCategory}'. Placed in Management Review Queue.`,
            timestamp: new Date(),
            actor: "System Router"
        });
        await complaint.save();

        await ComplaintEvent.create({
            complaintId: complaint._id,
            eventType: "ROUTED",
            actor: { name: "System Workload Router", role: "SYSTEM" },
            note: `No configured department mapping for '${selectedDepartment || selectedCategory}'. Placed in Management Review Queue.`
        });

        broadcastNotification({
            roles: ["WARDEN", "HEADWARDEN", "INCHARGE", "MAIN_ADMIN"],
            type: "UNROUTED_COMPLAINT_MANAGEMENT_REVIEW",
            entityId: complaint.id,
            title: "Complaint in Management Review",
            message: `Complaint #${complaint._id.toString().slice(-6)} has no configured department mapping for "${selectedDepartment || selectedCategory}". Management review required.`,
            link: "/admin-dashboard?tab=complaints"
        }).catch(() => { });

        return {
            success: true,
            status: "MANAGEMENT_REVIEW",
            department: null,
            assignedEmployee: null,
            message: "No configured department mapping. Placed in Management Review Queue."
        };
    }

    complaint.departmentId = department._id;
    const deptFlags = getDepartmentFlags(department);
    if (deptFlags.confidential) {
        complaint.isConfidential = true;
        complaint.isAntiRagging = true;
    }
    if (deptFlags.securityDesk && !isConfidentialComplaint(complaint)) {
        complaint.isSecurity = true;
    }

    const now = new Date();
    const deadlines = await resolveDeadlines(department, complaint.priority, now);

    complaint.priority = deadlines.priority;
    complaint.routedAt = now;
    complaint.slaDueAt = deadlines.slaDueAt;
    complaint.ackDeadline = deadlines.ackDeadline;

    // Append ROUTED event into authoritative event log
    await ComplaintEvent.create({
        complaintId: complaint._id,
        eventType: "ROUTED",
        actor,
        newState: {
            departmentId: department._id,
            departmentCode: department.code,
            departmentName: department.name,
            priority: complaint.priority,
            slaDueAt: complaint.slaDueAt,
            ackDeadline: complaint.ackDeadline
        },
        note: `Complaint placed in ${department.name} department inbox per student selection (Priority: ${complaint.priority})`
    });

    complaint.statusHistory.push({
        status: "Pending",
        note: `Complaint placed in ${department.name} department inbox per student selection (Priority: ${complaint.priority})`,
        timestamp: now,
        actor: actor.name || "Student"
    });

    // Notify department stakeholders of new incoming complaint
    await notifyDepartmentStakeholders({
        department,
        eventType: "onNewComplaint",
        complaint,
        title: `New Complaint in ${department.name}`,
        message: `New complaint received: "${complaint.title}" in Room ${complaint.doorNumber || "General"} (Priority: ${complaint.priority}).`,
        priority: complaint.priority === "Emergency" || complaint.priority === "High" ? "HIGH" : "MEDIUM"
    }).catch(() => { });

    // 2. Automatic Assignment Strategy Check
    const strategy = department.workloadPolicy?.balancingStrategy || "LOWEST_WORKLOAD";
    const manualQueue = strategy === "MANUAL_FALLBACK" || strategy === "MANUAL_TRIAGE";
    const autoAssign = department.workloadPolicy?.autoAssignIndividual !== false && !manualQueue;

    if (!autoAssign) {
        complaint.assignedTo = null;
        complaint.lifecycleState = "ROUTED";
        complaint.status = "Pending";
        await complaint.save();

        await notifyDepartmentStakeholders({
            department,
            eventType: "onUnassigned",
            complaint,
            title: `Complaint Awaiting Manual Assignment in ${department.name}`,
            message: `Complaint #${complaint._id.toString().slice(-6)} in ${department.name} placed in queue for manual assignment.`,
            priority: complaint.priority === "Emergency" || complaint.priority === "High" ? "HIGH" : "MEDIUM"
        }).catch(() => { });

        return {
            success: true,
            status: "ROUTED_TO_DEPARTMENT",
            unassignedReason: "AUTO_ASSIGN_DISABLED",
            department: department.name,
            assignedEmployee: null,
            message: `Routed to ${department.name} department queue (Strategy: ${strategy}).`
        };
    }

    // 3. Find eligible, active, AVAILABLE employees belonging to this department (authoritative ID/permissions only, no free-text staffRole matching)
    const query = {
        role: { $in: ["STAFF", "WIFI_INCHARGE"] },
        isActive: true,
        isAvailable: { $ne: false },
        availabilityStatus: { $in: ["AVAILABLE", null, undefined] },
        $or: [
            { departmentId: department._id },
            { authorizedDepartments: department._id },
            { dashboardPermissions: department.code }
        ]
    };

    if (deptFlags.confidential) {
        query.dashboardPermissions = "ANTI_RAGGING";
    } else if (deptFlags.securityDesk) {
        query.dashboardPermissions = "SECURITY";
    }
    if (deptFlags.networkService) {
        query.$or.push({ role: "WIFI_INCHARGE" });
    }

    // Confidential complaints are only ever routed to staff whose Anti-Ragging access is not revoked
    const eligibleEmployees = (await User.find(query)).filter(e => canAccessComplaint(e, complaint));

    // 4. Handle Empty Staff Queue (Preserve complaint safely in department unassigned pool)
    if (eligibleEmployees.length === 0) {
        complaint.assignedTo = null;
        complaint.lifecycleState = "ROUTED";
        complaint.status = "Pending";
        complaint.statusHistory.push({
            status: "Pending",
            note: `No active employees currently available in ${department.name}. Placed in department unassigned queue awaiting assignment.`,
            timestamp: now,
            actor: "Automatic Assignment Engine"
        });
        await complaint.save();

        await ComplaintEvent.create({
            complaintId: complaint._id,
            eventType: "ROUTED",
            actor: { name: "Automatic Assignment Engine", role: "SYSTEM" },
            note: `No active employees currently available in ${department.name}. Placed in department unassigned queue awaiting assignment.`
        });

        // Broadcast warning to Incharge, Wardens, and configured department recipients
        await notifyDepartmentStakeholders({
            department,
            eventType: "onUnassigned",
            complaint,
            title: `Unassigned Complaint in ${department.name}`,
            message: `Complaint #${complaint._id.toString().slice(-6)} in ${department.name} could not be automatically assigned: No active staff available. Immediate attention required.`,
            priority: complaint.priority === "Emergency" || complaint.priority === "High" ? "HIGH" : "MEDIUM"
        }).catch(() => { });

        return {
            success: true,
            status: "QUEUED_UNASSIGNED",
            unassignedReason: "NO_AVAILABLE_STAFF",
            department: department.name,
            assignedEmployee: null,
            message: `No active staff available in ${department.name}. Placed in department unassigned queue.`
        };
    }

    // 5. Workload Capacity & Policy Filtering
    const maxActiveJobsPolicy = department.workloadPolicy?.maxActiveJobsPerEmployee || 10;
    const candidates = [];

    for (const emp of eligibleEmployees) {
        const stats = await calculateEmployeeWorkload(emp._id, department.workloadPolicy);
        const empLimit = emp.maxConcurrentJobs || maxActiveJobsPolicy;

        if (stats.activeCount < empLimit) {
            candidates.push({
                employee: emp,
                score: stats.totalScore,
                activeCount: stats.activeCount,
                pendingCount: stats.pendingCount,
                emergencyCount: stats.emergencyCount,
                lastAssignedAt: emp.lastAssignedAt || new Date(0),
                limit: empLimit
            });
        }
    }

    // Handle all staff at maximum workload capacity
    if (candidates.length === 0) {
        complaint.assignedTo = null;
        complaint.lifecycleState = "ROUTED";
        complaint.status = "Pending";
        complaint.statusHistory.push({
            status: "Pending",
            note: `All active employees in ${department.name} are currently at maximum workload capacity (Limit: ${maxActiveJobsPolicy}). Placed in department queue awaiting available capacity.`,
            timestamp: now,
            actor: "Automatic Assignment Engine"
        });
        await complaint.save();

        await ComplaintEvent.create({
            complaintId: complaint._id,
            eventType: "ROUTED",
            actor: { name: "Automatic Assignment Engine", role: "SYSTEM" },
            note: `All active employees in ${department.name} at workload capacity. Placed in unassigned queue.`
        });

        await notifyDepartmentStakeholders({
            department,
            eventType: "onUnassigned",
            complaint,
            title: `Staff Capacity Limit Reached in ${department.name}`,
            message: `All employees in ${department.name} are at capacity. Complaint #${complaint._id.toString().slice(-6)} queued in unassigned pool.`,
            priority: complaint.priority === "Emergency" || complaint.priority === "High" ? "HIGH" : "MEDIUM"
        }).catch(() => { });

        return {
            success: true,
            status: "CAPACITY_REACHED_QUEUED",
            unassignedReason: "ALL_STAFF_AT_CAPACITY",
            department: department.name,
            assignedEmployee: null,
            message: `All employees in ${department.name} are at maximum capacity. Placed in department unassigned queue.`
        };
    }

    // 6. Strategy-Based Selection. A matching routing rule wins over the strategy.
    let chosenCandidate;
    const routingRule = matchRoutingRule(department.routingRules, complaint);
    if (routingRule) {
        const forced = candidates.find((c) => String(c.employee._id) === String(routingRule.assignTo));
        if (forced) chosenCandidate = forced.employee;
    }
    if (!chosenCandidate && strategy === "SHIFT_AWARE") {
        const onShift = candidates.filter((c) => shiftCovers(c.employee.shift, now));
        const pool = onShift.length ? onShift : candidates;
        pool.sort((a, b) => a.score - b.score || a.activeCount - b.activeCount);
        chosenCandidate = pool[0].employee;
    } else if (!chosenCandidate && strategy === "ROUND_ROBIN") {
        // Round-robin: least recently assigned first, then stable ID
        candidates.sort((a, b) => new Date(a.lastAssignedAt) - new Date(b.lastAssignedAt) || String(a.employee._id).localeCompare(String(b.employee._id)));
        chosenCandidate = candidates[0].employee;
    } else if (!chosenCandidate && strategy === "PRIORITY_AWARE" && (complaint.priority === "Emergency" || complaint.priority === "High")) {
        // Priority-aware: lowest active emergency jobs, lowest pending jobs, lowest score
        candidates.sort((a, b) => a.emergencyCount - b.emergencyCount || a.pendingCount - b.pendingCount || a.score - b.score);
        chosenCandidate = candidates[0].employee;
    } else if (!chosenCandidate && strategy === "SKILL_WEIGHTED") {
        // Skill-weighted: exact designation/role match preference, then lowest load
        const targetWord = (complaint.title + " " + (complaint.category || "")).toLowerCase();
        candidates.sort((a, b) => {
            const matchA = stemsMatch(a.employee.staffRole || a.employee.designation, targetWord) ? -1 : 1;
            const matchB = stemsMatch(b.employee.staffRole || b.employee.designation, targetWord) ? -1 : 1;
            if (matchA !== matchB) return matchA - matchB;
            return a.score - b.score || a.activeCount - b.activeCount;
        });
        chosenCandidate = candidates[0].employee;
    } else if (!chosenCandidate) {
        // Default: LOWEST_WORKLOAD / LEAST_ACTIVE_LOAD
        candidates.sort((a, b) => a.score - b.score || a.activeCount - b.activeCount || String(a.employee._id).localeCompare(String(b.employee._id)));
        chosenCandidate = candidates[0].employee;
    }

    // Reserve in-flight slot for concurrency safety
    reserveInFlight(chosenCandidate._id);

    try {
        // 7. Atomic Assignment
        complaint.assignedTo = chosenCandidate._id;
        complaint.assignedAt = now;
        complaint.lifecycleState = "ASSIGNED";
        complaint.status = "Pending";
        complaint.statusHistory.push({
            status: "Pending",
            note: `Automatically assigned to ${chosenCandidate.name} (${chosenCandidate.staffRole || department.name + ' Staff'}) [Strategy: ${strategy}]`,
            timestamp: now,
            actor: "Automatic Assignment Engine",
            staffId: chosenCandidate._id
        });
        await complaint.save();

        // Update employee's lastAssignedAt timestamp for round-robin continuity
        await User.collection.updateOne(
            { _id: chosenCandidate._id },
            { $set: { lastAssignedAt: now } }
        );
    } finally {
        releaseInFlight(chosenCandidate._id);
    }

    // 8. Append ASSIGNED event to authoritative event log
    await ComplaintEvent.create({
        complaintId: complaint._id,
        eventType: "ASSIGNED",
        actor: { name: "Automatic Assignment Engine", role: "SYSTEM" },
        newState: {
            assignedTo: chosenCandidate._id,
            assignedName: chosenCandidate.name,
            staffRole: chosenCandidate.staffRole || department.name + " Staff",
            assignedAt: now,
            ackDeadline: complaint.ackDeadline,
            slaDueAt: complaint.slaDueAt,
            workloadScore: candidates[0].score,
            strategy
        },
        note: `Automatically assigned to ${chosenCandidate.name} (${chosenCandidate.staffRole || department.name + ' Staff'}) [Strategy: ${strategy}]`
    });

    // 9. Notify assigned employee & department stakeholders
    await notifyDepartmentStakeholders({
        department,
        eventType: "onAssignment",
        complaint,
        title: "New Job Assigned",
        message: `You have been assigned: "${complaint.title}" in Room ${complaint.doorNumber || "General"} (Priority: ${complaint.priority})`,
        priority: complaint.priority === "Emergency" ? "HIGH" : "MEDIUM",
        extraUserIds: [chosenCandidate._id]
    }).catch(() => { });

    return {
        success: true,
        status: "ASSIGNED",
        department: department.name,
        assignedEmployee: {
            id: chosenCandidate._id,
            name: chosenCandidate.name,
            email: chosenCandidate.email,
            staffRole: chosenCandidate.staffRole
        },
        priority: complaint.priority,
        ackDeadline: complaint.ackDeadline,
        slaDueAt: complaint.slaDueAt,
        strategy
    };
}

async function routeAndAssignComplaint(params) {
    const nextInQueue = () => _doRouteAndAssign(params);
    const execution = routingLock.then(nextInQueue, nextInQueue);
    routingLock = execution.catch(() => { });
    return execution;
}

/**
 * Operational manual or automatic reassignment with reason and full audit trail.
 * Preserves all existing workNotes, photos, and status history.
 */
async function reassignComplaint({ complaintId, newStaffId, reason, actor = { name: "System", role: "SYSTEM" }, expectedVersion }) {
    if (!reason || !reason.trim()) {
        throw new Error("A mandatory reassignment reason must be provided.");
    }

    const complaint = await Complaint.findById(complaintId);
    if (!complaint) throw new Error("Complaint not found");

    if (complaint.status === "Resolved") {
        throw new Error("Cannot reassign a complaint that is already Resolved. Please reopen the complaint first if further maintenance is required.");
    }

    if (expectedVersion !== undefined && expectedVersion !== null && complaint.__v !== Number(expectedVersion)) {
        const conflictErr = new Error("Conflict: This complaint was modified simultaneously by another session. Please refresh and retry.");
        conflictErr.name = "VersionError";
        conflictErr.statusCode = 409;
        throw conflictErr;
    }

    const prevStaffId = complaint.assignedTo;
    let targetStaff = null;
    if (newStaffId) {
        if (complaint.assignedTo && String(complaint.assignedTo) === String(newStaffId)) {
            return {
                success: true,
                isDuplicate: true,
                message: "Complaint is already assigned to this staff member."
            };
        }
        targetStaff = await User.findById(newStaffId);
        if (!targetStaff?.isActive || !["STAFF", "WIFI_INCHARGE"].includes(targetStaff.role)) {
            throw new Error("Target user is not an active staff member.");
        }
        const departments = [targetStaff.departmentId, ...targetStaff.authorizedDepartments].filter(Boolean).map(String);
        const dept = complaint.departmentId && await Department.findById(complaint.departmentId).select("code").lean();
        if (dept && !departments.includes(String(dept._id)) && !targetStaff.dashboardPermissions.includes(dept.code)) {
            throw new Error("Target staff member does not belong to the complaint's department.");
        }
        if (!canAccessComplaint(targetStaff, complaint)) {
            const err = new Error("Cannot reassign a confidential Anti-Ragging complaint to a staff member without Anti-Ragging clearance.");
            err.statusCode = 400;
            throw err;
        }
    } else {
        // Automatic selection of next best eligible candidate in department excluding current staff
        const dept = await Department.findById(complaint.departmentId);
        if (!dept) throw new Error("Complaint department not found");

        const eligible = (await User.find({
            role: { $in: ["STAFF", "WIFI_INCHARGE"] },
            isActive: true,
            isAvailable: { $ne: false },
            availabilityStatus: { $in: ["AVAILABLE", null, undefined] },
            _id: { $ne: prevStaffId },
            $or: [
                { departmentId: dept._id },
                { authorizedDepartments: dept._id },
                { dashboardPermissions: dept.code }
            ]
        })).filter(e => canAccessComplaint(e, complaint));

        if (eligible.length === 0) {
            // Unassign safely
            complaint.assignedTo = null;
            complaint.lifecycleState = "ROUTED";
            complaint.status = "Pending";
            complaint.statusHistory.push({
                status: "Pending",
                note: `Reassignment requested (${reason}), but no alternate staff available. Placed in department unassigned queue.`,
                timestamp: new Date(),
                actor: actor.name || "System"
            });
            await complaint.save();
            const { emitComplaintStatusUpdated, emitStaffWorkScopeChanged } = require("../socket");
            emitStaffWorkScopeChanged(prevStaffId);
            emitComplaintStatusUpdated(complaint);
            return {
                success: true,
                unassigned: true,
                message: "No alternate staff available. Placed in department queue."
            };
        }

        const scores = [];
        for (const e of eligible) {
            const stats = await calculateEmployeeWorkload(e._id, dept.workloadPolicy);
            scores.push({ employee: e, score: stats.totalScore, activeCount: stats.activeCount });
        }
        scores.sort((a, b) => a.score - b.score || a.activeCount - b.activeCount);
        targetStaff = scores[0].employee;
    }

    const prevStaff = prevStaffId ? await User.findById(prevStaffId) : null;
    const now = new Date();

    const deptDoc = await Department.findById(complaint.departmentId);
    const deadlines = await resolveDeadlines(deptDoc, complaint.priority, now);

    complaint.assignedTo = targetStaff._id;
    complaint.assignedAt = now;
    complaint.ackDeadline = deadlines.ackDeadline;
    complaint.ackOverdue = false;

    // Reset accepted status unless already in progress and preserving
    if (complaint.lifecycleState === "ASSIGNED" || !complaint.workStartedAt) {
        complaint.acceptedAt = null;
        complaint.lifecycleState = "ASSIGNED";
    }

    complaint.reassignmentHistory.push({
        previousStaff: prevStaffId,
        newStaff: targetStaff._id,
        reason: reason.trim(),
        reassignedBy: actor.id || null,
        reassignedByRole: actor.role || "SYSTEM",
        timestamp: now
    });

    complaint.statusHistory.push({
        status: complaint.status || "Pending",
        note: `Reassigned from ${prevStaff ? prevStaff.name : 'Unassigned'} to ${targetStaff.name}. Reason: ${reason}`,
        timestamp: now,
        actor: actor.name || "Management",
        actorId: actor.id || null,
        staffId: targetStaff._id
    });
    await complaint.save();
    const { emitComplaintAssigned, emitStaffWorkScopeChanged } = require("../socket");
    emitStaffWorkScopeChanged(prevStaffId);

    // Event History
    await ComplaintEvent.create({
        complaintId: complaint._id,
        eventType: "REASSIGNED",
        actor: { id: actor.id || null, name: actor.name || "System", role: actor.role || "SYSTEM" },
        previousState: { assignedTo: prevStaffId, staffName: prevStaff ? prevStaff.name : "None" },
        newState: { assignedTo: targetStaff._id, staffName: targetStaff.name, ackDeadline: complaint.ackDeadline },
        note: reason.trim()
    });

    // Audit Log
    await AuditLog.create({
        action: "COMPLAINT_REASSIGNED",
        performedBy: { id: actor.id || null, name: actor.name || "System", role: actor.role || "SYSTEM", email: actor.email || "" },
        target: { id: complaint._id, model: "Complaint", identifier: complaint.title },
        details: {
            previousStaff: prevStaff ? prevStaff.name : "Unassigned",
            newStaff: targetStaff.name,
            reason: reason.trim()
        }
    });

    emitComplaintAssigned(complaint);
    broadcastNotification({
        userIds: [targetStaff._id],
        category: isConfidentialComplaint(complaint) ? "ANTI_RAGGING" : "COMPLAINT",
        entityId: complaint.id,
        type: "REASSIGNED_JOB",
        title: "Work Reassigned to You",
        message: `You have been reassigned complaint: "${complaint.title}". Reason: ${reason}`,
        link: "/staff-dashboard"
    }).catch(() => { });

    return {
        success: true,
        previousStaff: prevStaff ? prevStaff.name : "None",
        newStaff: targetStaff.name,
        newStaffId: targetStaff._id,
        reassignedAt: now
    };
}

/**
 * Scans active complaints and flags unacknowledged assignments past deadline.
 * If department configured with autoReassignOnAckTimeout, automatically reassigns.
 */
async function checkOverdueAcknowledgements() {
    const now = new Date();
    const overdueList = await Complaint.find({
        assignedTo: { $ne: null },
        acceptedAt: null,
        lifecycleState: "ASSIGNED",
        status: { $in: ["Pending", "In Progress"] },
        ackDeadline: { $lt: now },
        ackOverdue: { $ne: true }
    }).populate("departmentId assignedTo");

    let count = 0;
    for (const comp of overdueList) {
        const flagged = await Complaint.updateOne(
            { _id: comp._id, ackOverdue: { $ne: true } },
            {
                $set: { ackOverdue: true },
                $push: {
                    statusHistory: {
                        status: comp.status,
                        note: `Assignment acknowledgement deadline breached. Staff ${comp.assignedTo?.name || 'Assigned Staff'} did not acknowledge within deadline.`,
                        timestamp: now,
                        actor: "SLA Monitor"
                    }
                }
            }
        );
        if (!flagged.modifiedCount) continue;

        await ComplaintEvent.create({
            complaintId: comp._id,
            eventType: "ESCALATED",
            actor: { name: "SLA Monitor", role: "SYSTEM" },
            note: `Assignment acknowledgement deadline breached by staff ${comp.assignedTo?.name || 'Assigned Staff'}. Alert dispatched.`
        });

        notifyOversight(comp, {
            type: "ACK_DEADLINE_BREACHED",
            title: `Acknowledgement Overdue: #${comp._id.toString().slice(-6)}`,
            message: `Staff ${comp.assignedTo?.name} has not acknowledged complaint "${comp.title}" within deadline.`
        });

        count++;

        // Auto-reassign if configured on department policy
        if (comp.departmentId?.workloadPolicy?.autoReassignOnAckTimeout) {
            try {
                await reassignComplaint({
                    complaintId: comp._id,
                    reason: `Automatic reassignment: Previous technician (${comp.assignedTo?.name}) failed to acknowledge within deadline.`,
                    actor: { name: "Automatic Reassignment Engine", role: "SYSTEM" }
                });
            } catch (err) {
                console.error(`[AUTO_REASSIGN_FAILED] Complaint ${comp._id}:`, err.message);
            }
        }
    }
    return count;
}

/**
 * Scans active complaints and flags breached resolution SLAs.
 * Escalation levels are owned exclusively by escalationService.evaluateEscalations; this scan only
 * records the breach once (atomically) so a breached complaint is never escalated twice.
 */
async function checkSLABreaches() {
    const now = new Date();
    const breached = await Complaint.find({
        status: { $in: ["Pending", "In Progress", "Reopened"] },
        lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED"] },
        slaDueAt: { $lt: now },
        slaBreached: { $ne: true }
    }).populate("departmentId", "name");

    let count = 0;
    for (const comp of breached) {
        const note = "Resolution SLA deadline breached. Flagged for escalation review.";
        const flagged = await Complaint.updateOne(
            { _id: comp._id, slaBreached: { $ne: true } },
            {
                $set: { slaBreached: true },
                $push: { statusHistory: { status: comp.status, note, timestamp: now, actor: "SLA Monitor" } }
            }
        );
        if (!flagged.modifiedCount) continue;

        await ComplaintEvent.create({
            complaintId: comp._id,
            eventType: "ESCALATED",
            actor: { name: "SLA Monitor", role: "SYSTEM" },
            note
        });

        notifyOversight(comp, {
            type: "SLA_BREACHED",
            title: `SLA Breached: Complaint #${comp._id.toString().slice(-6)}`,
            message: `Complaint "${comp.title}" in ${comp.departmentId?.name || 'Department'} has exceeded resolution deadline.`
        });

        count++;
    }
    return count;
}

module.exports = {
    calculateEmployeeWorkload,
    routeAndAssignComplaint,
    reassignComplaint,
    checkOverdueAcknowledgements,
    checkSLABreaches,
    calculateDeadlines,
    resolveDeadlines,
    matchRoutingRule,
    normalizePriority
};
