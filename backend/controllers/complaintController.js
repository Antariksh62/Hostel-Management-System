const Complaint = require("../models/Complaint");
const Incident = require("../models/Incident");
const { User, Student } = require("../models/User");
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const {
    emitComplaintCreated,
    emitComplaintStatusUpdated,
    emitComplaintAssigned,
    emitComplaintDeleted,
    emitIncidentCreated,
    emitIncidentUpdated,
    emitServiceHeatmapUpdate
} = require("../socket");
const { processComplaintForIncidents } = require("../services/incidentDetector");
const { createNotification, notifyDepartmentStakeholders } = require("../services/notificationService");
const { routeAndAssignComplaint, normalizePriority } = require("../services/workloadRoutingService");
const ComplaintEvent = require("../models/ComplaintEvent");
const AuditLog = require("../models/AuditLog");
const {
    validateTransition,
    validateStatusPermission,
    checkVersionConflict
} = require("../services/complaintLifecycleService");
const {
    hasAntiRaggingAccess,
    excludeConfidential,
    canAccessComplaint,
    AR_DENIED_RESPONSE
} = require("../utils/antiRaggingAccess");
const { getDepartmentFlags, getComplaintTransferPolicy, getConfidentialDepartmentIds } = require("../utils/departmentPolicy");
const { applyPageSnapshot } = require("../utils/pageSnapshot");
const { escapeRegex } = require("../utils/sanitize");

const { getUserScope, roomInScope, isSystemRole } = require("../services/accessPolicy");
const { canViewComplaint, complaintVisibility, omitAdministrativeNotes } = require("../services/complaintVisibility");

/** Wardens and custom roles see complaints through their unified floor/block/department scope. */
const isScopedViewer = (user) => user?.role === "WARDEN" || (user?.role && !isSystemRole(user.role));

/** STAFF may only touch complaints assigned to them or in their own/authorized/acting-supervisor departments. */
async function isStaffInComplaintScope(user, complaint) {
    if (user?.role !== "STAFF") return true;
    if (String(complaint.assignedTo?._id || complaint.assignedTo || "") === String(user.id)) return true;
    const deptIdStr = String(complaint.departmentId?._id || complaint.departmentId || "");
    if (!deptIdStr) return false;
    const scope = await getUserScope(user);
    return scope.departments.includes(deptIdStr);
}

const UNAVAILABLE_STATUSES = ["OFF_DUTY", "ON_LEAVE", "TEMPORARILY_UNAVAILABLE", "INACTIVE"];

/** Loads a complaint for a mutation, enforcing Anti-Ragging confidentiality and STAFF department scope; responds and returns null on failure. */
async function loadAccessibleComplaint(req, res, id, populate = null) {
    const query = Complaint.findById(id);
    const complaint = await (populate ? query.populate(populate) : query);
    if (!complaint) {
        res.status(404).json({ message: "Complaint not found" });
        return null;
    }
    if (!canAccessComplaint(req.user, complaint)) {
        res.status(403).json(AR_DENIED_RESPONSE);
        return null;
    }
    if (complaint.securityDeskIntake || (complaint.isSecurity && !await canViewComplaint(req.user, complaint))) {
        res.status(403).json({ message: "This complaint is outside your work queue." });
        return null;
    }
    if (!(await isStaffInComplaintScope(req.user, complaint))) {
        res.status(403).json({
            message: "Access denied: This complaint does not belong to your department.",
            code: "UNAUTHORIZED_DEPARTMENT_ACCESS"
        });
        return null;
    }
    return complaint;
}

// In-flight mutex to prevent concurrent duplicate submissions within short time window
const inFlightSubmissions = new Map();

let _supportsTransactions = null;
async function deploymentSupportsTransactions() {
    if (_supportsTransactions !== null) return _supportsTransactions;
    try {
        if (mongoose.connection.readyState !== 1) return false;
        const hello = await mongoose.connection.db.command({ hello: 1 });
        _supportsTransactions = Boolean(hello.setName || hello.msg === "isdbgrid");
    } catch (_) {
        _supportsTransactions = false;
    }
    return _supportsTransactions;
}

const deleteComplaintFiles = (complaint) => {
    const uploadDir = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, "..", "uploads"));
    // Helper to safely delete a file given its URL
    const safeDelete = (url) => {
        if (!url) return;
        const filename = path.basename(url);
        const filePath = path.resolve(uploadDir, filename);
        if (filePath.startsWith(uploadDir) && fs.existsSync(filePath)) {
            try { fs.unlinkSync(filePath); } catch (_) { }
        }
    };

    // Delete media[] files
    (complaint.media || []).forEach(({ url }) => safeDelete(url));

    // Delete legacy image field
    if (complaint.image) {
        safeDelete(complaint.image);
    }

    // Delete feedback media files
    if (complaint.feedback && complaint.feedback.media) {
        (complaint.feedback.media || []).forEach(({ url }) => safeDelete(url));
    }
};

// =============================================================================
// POST /api/complaints
// Student: create a new complaint with optional images + video
// =============================================================================
exports.createComplaint = async (req, res) => {
    let subKey;
    let resolveSubmission = () => { };
    let rejectSubmission = () => { };
    const media = [];

    try {
        let { title, description, category, quickCategory, departmentId, department, departmentCode, departmentName, parentComplaintId, idempotencyKey: bodyIdempotencyKey } = req.body;

        // Build media array from uploaded files early so they can be cleaned up on error
        (req.files?.images || []).forEach((f) =>
            media.push({ url: `/uploads/${f.filename}`, type: "image" })
        );
        (req.files?.video || []).forEach((f) =>
            media.push({ url: `/uploads/${f.filename}`, type: "video" })
        );
        // Backward-compat: if upload.single was used
        if (req.file) {
            media.push({ url: `/uploads/${req.file.filename}`, type: "image" });
        }

        // Student-Directed Department Resolution & Validation
        const Department = require("../models/Department");
        let selectedDeptDoc = null;
        const requestedDept = departmentId || department || departmentCode || departmentName;

        if (requestedDept) {
            if (mongoose.Types.ObjectId.isValid(requestedDept)) {
                selectedDeptDoc = await Department.findById(requestedDept);
            }
            if (!selectedDeptDoc) {
                selectedDeptDoc = await Department.findOne({
                    $or: [
                        { code: String(requestedDept).toUpperCase() },
                        { name: new RegExp(`^${escapeRegex(requestedDept)}$`, "i") }
                    ]
                });
            }
            if (!selectedDeptDoc) {
                deleteComplaintFiles({ media });
                return res.status(400).json({
                    message: `Selected department "${requestedDept}" does not exist.`,
                    code: "INVALID_DEPARTMENT"
                });
            }
            if (selectedDeptDoc.isActive === false) {
                deleteComplaintFiles({ media });
                return res.status(400).json({
                    message: `Selected department "${selectedDeptDoc.name}" is currently inactive.`,
                    code: "DEPARTMENT_INACTIVE"
                });
            }
        }

        // Normalize quick-service selections before resolving the destination.
        if (category === "NO_WATER_SUPPLY") {
            quickCategory = "NO_WATER_SUPPLY";
            category = "Plumbing";
        } else if (category === "NO_ELECTRICITY") {
            quickCategory = "NO_ELECTRICITY";
            category = "Electrical";
        } else if (category === "WIFI_NOT_WORKING") {
            quickCategory = "WIFI_NOT_WORKING";
            category = "Internet";
        }

        let categoryDoc = null;
        let resolvedCategory = category;
        if (selectedDeptDoc && (!category || category === "Other" || category === "General")) {
            resolvedCategory = selectedDeptDoc.name;
        } else if (!resolvedCategory || resolvedCategory === "Other") {
            if (quickCategory === "NO_WATER_SUPPLY") resolvedCategory = "Plumbing";
            else if (quickCategory === "NO_ELECTRICITY") resolvedCategory = "Electrical";
            else if (quickCategory === "WIFI_NOT_WORKING") resolvedCategory = "Internet";
            else resolvedCategory = "Other";
        }

        // Validate category activation and ownership against ComplaintCategory
        let categoryDefaultPriority = null;
        if (resolvedCategory && resolvedCategory !== "Other") {
            const ComplaintCategory = require("../models/ComplaintCategory");
            const escapedCat = String(resolvedCategory).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const catCodeGuess = String(resolvedCategory).toUpperCase().replace(/\s+/g, "_").replace(/[^A-Z0-9_]/g, "");
            const catDoc = await ComplaintCategory.findOne({
                $or: [
                    { name: new RegExp(`^${escapedCat}$`, "i") },
                    ...(catCodeGuess ? [{ code: catCodeGuess }] : [])
                ]
            }).lean();

            if (catDoc) {
                categoryDoc = catDoc;
                if (catDoc.isActive === false) {
                    deleteComplaintFiles({ media });
                    return res.status(400).json({
                        message: `Selected category "${catDoc.name}" is currently inactive.`,
                        code: "CATEGORY_INACTIVE"
                    });
                }
                if (selectedDeptDoc && catDoc.departmentId && String(catDoc.departmentId) !== String(selectedDeptDoc._id)) {
                    deleteComplaintFiles({ media });
                    return res.status(400).json({
                        message: `Category "${catDoc.name}" does not belong to the selected department "${selectedDeptDoc.name}".`,
                        code: "CATEGORY_DEPARTMENT_MISMATCH"
                    });
                }
                categoryDefaultPriority = catDoc.defaultPriority || null;
            }
        }

        const destination = selectedDeptDoc || (categoryDoc?.departmentId && await Department.findById(categoryDoc.departmentId));
        const deptFlags = getDepartmentFlags(destination);
        const isAntiRagging = category === "Anti-Ragging" || category === "Anti Ragging" || category === "Ragging" ||
            deptFlags.confidential;
        const isSecurityReport = !isAntiRagging && deptFlags.securityDesk;

        // Auto-fetch door number from verified student profile
        const student = (await Student.findById(req.user.id)) || (await User.findById(req.user.id));
        let doorNumber = student?.doorNumber;

        // Anti-Ragging reporting gate: institutional email domain, independent of hostel roster
        if (isAntiRagging && req.user.role === "STUDENT") {
            const { getSettings } = require("../services/settingsService");
            const settings = await getSettings();
            const domains = (settings?.allowedStudentDomains?.length ? settings.allowedStudentDomains : ["ms.pict.edu"]).map(d => d.toLowerCase());
            const studentEmail = String(student?.email || req.user.email || "").toLowerCase();
            if (!domains.some(d => studentEmail.endsWith("@" + d))) {
                deleteComplaintFiles({ media });
                return res.status(403).json({
                    message: "Anti-Ragging reports require an official institutional student email account.",
                    code: "INSTITUTIONAL_EMAIL_REQUIRED"
                });
            }
        }

        // Non-resident check: only active hostel residents can file, unless the department allows non-residents
        if (!isAntiRagging && !deptFlags.allowsNonResidents) {
            const isResident = student?.isHostelResident !== false && req.user.isHostelResident !== false;
            const admissionStatus = student?.hostelAdmissionStatus || req.user.hostelAdmissionStatus || "ACTIVE";

            if (!isResident || admissionStatus !== "ACTIVE") {
                deleteComplaintFiles({ media });
                return res.status(403).json({
                    message: "Access restricted: Only registered hostel residents can submit hostel maintenance complaints. Non-resident students may only submit institutional Anti-Ragging reports.",
                    code: "HOSTEL_RESIDENCY_REQUIRED"
                });
            }
        }

        const hasRoom = Boolean(doorNumber && doorNumber !== "N/A" && doorNumber.trim() !== "");
        if (!isAntiRagging && deptFlags.requiresRoom && !hasRoom) {
            // Server-side room validation: room-bound departments need a registered room assignment
            deleteComplaintFiles({ media });
            return res.status(400).json({
                message: "Registered room assignment is missing. Please complete your room profile before submitting complaints."
            });
        }
        if (!hasRoom) {
            // Room-optional reports (e.g. Anti-Ragging, Security): record as campus-level
            doorNumber = "Campus / Non-Hostel";
        }

        // Extract client-supplied idempotency key (header takes precedence, then body)
        const idempotencyKey = (
            req.header("X-Idempotency-Key") ||
            req.header("Idempotency-Key") ||
            bodyIdempotencyKey ||
            ""
        ).trim() || null;

        // ─── 1. Idempotency Check: Safe Recovery of Lost Responses ───────────────
        if (idempotencyKey) {
            const existingIdempotentComplaint = await Complaint.findOne({
                studentId: req.user.id,
                idempotencyKey
            })
                .populate("studentId", "name fullName email prn rollNumber classDiv year doorNumber")
                .populate("assignedTo", "name email staffRole")
                .populate("departmentId", "name code template supervisor")
                .populate("incidentId", "incidentNumber title status");

            if (existingIdempotentComplaint) {
                // Delete duplicate request files since the original already recorded media
                deleteComplaintFiles({ media });
                return res.status(200).json({
                    message: "Complaint already submitted and recorded (idempotent recovery)",
                    complaint: omitAdministrativeNotes(existingIdempotentComplaint),
                    isDuplicate: true,
                    recovered: true
                });
            }
        }

        let parentComplaint = null;
        if (parentComplaintId) {
            parentComplaint = await Complaint.findOne({
                _id: parentComplaintId,
                studentId: req.user.id,
                doorNumber,
                category: resolvedCategory,
                status: { $in: ["Pending", "In Progress", "Reopened"] }
            });
            if (!parentComplaint) {
                deleteComplaintFiles({ media });
                return res.status(400).json({ message: "Select an active report of your own in the same room and category." });
            }
        }

        // ─── 2. In-Flight Duplicate Prevention & Concurrent Race Gate ──────────
        subKey = `${req.user.id}:${idempotencyKey || (title.trim() + ':' + resolvedCategory)}`;
        if (inFlightSubmissions.has(subKey)) {
            try {
                const inFlightResult = await inFlightSubmissions.get(subKey);
                deleteComplaintFiles({ media });
                return res.status(200).json({
                    message: "Complaint already received and recorded (in-flight duplicate retry filtered)",
                    complaint: omitAdministrativeNotes(inFlightResult),
                    isDuplicate: true
                });
            } catch (_) {
                // Continue if previous in-flight errored out
            }
        }

        const subPromise = new Promise((resFn, rejFn) => {
            resolveSubmission = resFn;
            rejectSubmission = rejFn;
        });
        inFlightSubmissions.set(subKey, subPromise);
        setTimeout(() => inFlightSubmissions.delete(subKey), 10000);

        // ─── 3. Fallback duplicate window for requests without idempotency keys ──
        if (!idempotencyKey) {
            const duplicateWindow = new Date(Date.now() - 5000);
            const existingRecentComplaint = await Complaint.findOne({
                studentId: req.user.id,
                title: title.trim(),
                category: resolvedCategory,
                createdAt: { $gte: duplicateWindow }
            });
            if (existingRecentComplaint) {
                resolveSubmission(existingRecentComplaint);
                deleteComplaintFiles({ media });
                return res.status(200).json({
                    message: "Complaint already received and recorded (duplicate retry filtered)",
                    complaint: omitAdministrativeNotes(existingRecentComplaint),
                    isDuplicate: true
                });
            }
        }

        const { parseCustomFields, validateSubmission, snapshotFromCategory } = require("../utils/intakeWorkflow");
        const intake = categoryDoc ? validateSubmission({ intakeSchema: categoryDoc.intakeSchema, customFields: parseCustomFields(req.body.customFields) }) : { cleaned: {} };
        if (intake.error) {
            deleteComplaintFiles({ media });
            return res.status(400).json({ message: intake.error, code: intake.code });
        }
        const workflowSnapshot = categoryDoc ? snapshotFromCategory(categoryDoc) : {};

        const now = new Date();
        const newComplaint = new Complaint({
            title: title.trim(),
            description: (description || (quickCategory ? `Quick report: ${title}` : "")).trim(),
            category: resolvedCategory,
            quickCategory: quickCategory || null,
            media,
            doorNumber: String(doorNumber).trim(),
            studentId: req.user.id,
            idempotencyKey,
            parentComplaintId: parentComplaint ? parentComplaint._id : null,
            isAntiRagging: Boolean(isAntiRagging),
            isConfidential: Boolean(isAntiRagging),
            isSecurity: isSecurityReport,
            ...(categoryDefaultPriority ? { priority: normalizePriority(categoryDefaultPriority) } : {}),
            ...(Object.keys(intake.cleaned || {}).length ? { customFields: intake.cleaned } : {}),
            ...workflowSnapshot,
            statusHistory: [{
                status: "Pending",
                timestamp: now,
                note: parentComplaint
                    ? `Associated with active room issue #${parentComplaint._id.toString().slice(-6)}`
                    : "Complaint raised by student"
            }]
        });

        // ─── 4. Transactional / Atomic Multi-Document Write Protection ─────────
        const supportsTx = await deploymentSupportsTransactions();
        let session = null;

        if (supportsTx) {
            try {
                session = await mongoose.startSession();
                session.startTransaction();
                await newComplaint.save({ session });

                await ComplaintEvent.create([
                    {
                        complaintId: newComplaint._id,
                        eventType: "SUBMITTED",
                        actor: { id: req.user.id, name: student?.name || "Student", role: "STUDENT" },
                        newState: { title: newComplaint.title, category: resolvedCategory, doorNumber },
                        note: `Complaint submitted by student in Room ${doorNumber}`
                    }
                ], { session });

                if (parentComplaint) {
                    if (!parentComplaint.associatedComplaints) parentComplaint.associatedComplaints = [];
                    parentComplaint.associatedComplaints.push(newComplaint._id);
                    parentComplaint.statusHistory.push({
                        status: parentComplaint.status,
                        timestamp: now,
                        actor: "Student",
                        note: `Student submitted a follow-up report #${newComplaint._id.toString().slice(-6)} associated with this issue.`
                    });
                    await parentComplaint.save({ session });
                }

                await session.commitTransaction();
                session.endSession();
                session = null;
            } catch (txErr) {
                if (session) {
                    try {
                        await session.abortTransaction();
                        session.endSession();
                    } catch (_) { }
                }
                throw txErr;
            }
        } else {
            // Standalone MongoDB fallback with compensating rollback
            await newComplaint.save();

            try {
                await ComplaintEvent.create({
                    complaintId: newComplaint._id,
                    eventType: "SUBMITTED",
                    actor: { id: req.user.id, name: student?.name || "Student", role: "STUDENT" },
                    newState: { title: newComplaint.title, category: resolvedCategory, doorNumber },
                    note: `Complaint submitted by student in Room ${doorNumber}`
                });

                if (parentComplaint) {
                    if (!parentComplaint.associatedComplaints) parentComplaint.associatedComplaints = [];
                    parentComplaint.associatedComplaints.push(newComplaint._id);
                    parentComplaint.statusHistory.push({
                        status: parentComplaint.status,
                        timestamp: now,
                        actor: "Student",
                        note: `Student submitted a follow-up report #${newComplaint._id.toString().slice(-6)} associated with this issue.`
                    });
                    await parentComplaint.save();
                }
            } catch (cascadeErr) {
                try {
                    await Complaint.findByIdAndDelete(newComplaint._id);
                } catch (_) { }
                throw cascadeErr;
            }
        }

        resolveSubmission(newComplaint);

        // Record complaint creation in immutable AuditLog (sanitize confidential Anti-Ragging details)
        AuditLog.create({
            action: "COMPLAINT_CREATED",
            performedBy: {
                id: req.user.id,
                name: student?.fullName || student?.name || "Student",
                role: req.user.role || "STUDENT",
                email: student?.email || req.user.email || ""
            },
            target: {
                id: newComplaint._id,
                model: isAntiRagging ? "AntiRaggingCase" : "Complaint",
                identifier: isAntiRagging ? "Confidential Anti-Ragging Report" : newComplaint.title
            },
            details: {
                category: resolvedCategory,
                isConfidential: Boolean(isAntiRagging),
                ...(isAntiRagging ? {} : { doorNumber: newComplaint.doorNumber }),
                outcome: "SUCCESS"
            }
        }).catch(e => console.error("AuditLog COMPLAINT_CREATED error:", e.message));

        // ─── 5. Workload Routing & Async Side Effects ─────────────────────────
        try {
            await routeAndAssignComplaint({
                complaintId: newComplaint._id,
                selectedDepartment: destination?._id || requestedDept,
                selectedCategory: resolvedCategory,
                studentId: req.user.id,
                actor: { id: req.user.id, name: student?.name || "Student", role: "STUDENT" }
            });
        } catch (routeErr) {
            console.error("[ROUTING_ERROR]", routeErr.message);
        }

        // Check for shared incidents (Water / Electricity)
        await processComplaintForIncidents(newComplaint, { emitIncidentCreated, emitIncidentUpdated }).catch(() => { });

        const populatedComplaint = await Complaint.findById(newComplaint._id)
            .populate("studentId", "name fullName email prn rollNumber classDiv year doorNumber")
            .populate("assignedTo", "name email staffRole")
            .populate("departmentId", "name code template supervisor")
            .populate("incidentId", "incidentNumber title status");

        emitComplaintCreated(populatedComplaint || newComplaint);

        // Persistent administrative notification with strict role boundaries
        const notifCat = newComplaint.quickCategory || newComplaint.category;
        const isWifiNotif = notifCat === "WIFI_NOT_WORKING" || notifCat === "Internet";

        if (isAntiRagging || populatedComplaint?.isConfidential) {
            // Strictly notify ONLY designated Anti-Ragging Committee without exposing title, room, or complainant identity
            createNotification({
                recipientRole: "ANTI_RAGGING",
                title: "Confidential Anti-Ragging Report Filed",
                message: `A new confidential Anti-Ragging report (#${newComplaint._id.toString().slice(-6).toUpperCase()}) requires committee review.`,
                category: "ANTI_RAGGING",
                priority: "URGENT",
                entityType: "complaint",
                entityId: newComplaint._id.toString(),
                metadata: { isConfidential: true },
                dedupKey: `antiragging_created_${newComplaint._id}_ANTI_RAGGING`
            }).catch(e => console.error("Notification error:", e.message));
        } else if (populatedComplaint?.isSecurity || isSecurityReport) {
            await Promise.all(["WARDEN", "HEADWARDEN", "INCHARGE"].map(recipientRole =>
                createNotification({
                    recipientRole,
                    title: "New Security complaint",
                    message: "A student submitted a Security complaint for review.",
                    category: "COMPLAINT",
                    entityType: "complaint",
                    entityId: String(newComplaint._id),
                    dedupKey: `security_complaint_created_${newComplaint._id}`
                })
            ));
        } else if (isWifiNotif) {
            createNotification({
                recipientRole: "WIFI_INCHARGE",
                title: "New Wi-Fi Complaint",
                message: `Room ${doorNumber}: ${newComplaint.title}`,
                category: "COMPLAINT",
                priority: newComplaint.priority === "Urgent" ? "URGENT" : "HIGH",
                entityType: "complaint",
                entityId: newComplaint._id.toString(),
                metadata: { room: doorNumber, category: notifCat },
                dedupKey: `complaint_created_${newComplaint._id}`
            }).catch(e => console.error("Notification error:", e.message));
        }
        if (!isSecurityReport && !isAntiRagging && !populatedComplaint?.isSecurity && !populatedComplaint?.isConfidential) {
            emitServiceHeatmapUpdate({
                room: doorNumber,
                category: newComplaint.category,
                quickCategory: newComplaint.quickCategory
            });
        }

        res.status(201).json({
            message: "Complaint created successfully",
            complaint: populatedComplaint || newComplaint
        });
    } catch (err) {
        if (typeof subKey !== "undefined") {
            inFlightSubmissions.delete(subKey);
        }
        rejectSubmission(err);

        // Handle concurrent submission race caught by MongoDB unique index
        const idempotencyKey = (
            req.header("X-Idempotency-Key") ||
            req.header("Idempotency-Key") ||
            req.body?.idempotencyKey ||
            ""
        ).trim();

        if (err.code === 11000 && (err.keyPattern?.idempotencyKey || err.message?.includes("idempotencyKey"))) {
            deleteComplaintFiles({ media });
            try {
                const recovered = await Complaint.findOne({
                    studentId: req.user.id,
                    idempotencyKey
                })
                    .populate("studentId", "name fullName email prn rollNumber classDiv year doorNumber")
                    .populate("assignedTo", "name email staffRole")
                    .populate("departmentId", "name code template supervisor")
                    .populate("incidentId", "incidentNumber title status");

                if (recovered) {
                    resolveSubmission(recovered);
                    return res.status(200).json({
                        message: "Complaint already received and recorded (recovered from concurrent race)",
                        complaint: omitAdministrativeNotes(recovered),
                        isDuplicate: true,
                        recovered: true
                    });
                }
            } catch (_) { }
        }

        // Clean up media files on failure
        deleteComplaintFiles({ media });

        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// =============================================================================
// GET /api/complaints/my-complaints
// Student: view their own complaints (supports optional ?page=&limit=)
// =============================================================================
exports.getStudentComplaints = async (req, res) => {
    try {
        const filter = { studentId: req.user.id };

        // Exclude archived records from active operational view unless explicitly requested
        const { isArchived, includeArchived } = req.query;
        if (isArchived === "true") {
            filter.isArchived = true;
        } else if (includeArchived !== "true") {
            filter.$or = [
                { isArchived: { $ne: true } },
                { lifecycleState: "AWAITING_STUDENT_CONFIRMATION" }
            ];
        }

        const snapshotAt = req.query.page ? applyPageSnapshot(filter, req.query.snapshotAt) : null;
        if (req.query.page && !snapshotAt) return res.status(400).json({ message: "Invalid complaint page snapshot" });
        const total = await Complaint.countDocuments(filter);
        res.set("X-Total-Count", String(total));

        if (req.query.page) {
            const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
            const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
            const skip = (page - 1) * limit;
            const totalPages = Math.ceil(total / limit);

            const complaints = await Complaint.find(filter)
                .populate("studentId", "name fullName email prn rollNumber classDiv year branch doorNumber")
                .populate("assignedTo", "name email staffRole")
                .populate("departmentId", "name code template supervisor")
                .populate("securityIncident", "sourceComplaintId incidentNumber status resolutionSummary")
                .sort({ createdAt: -1, _id: -1 })
                .skip(skip)
                .limit(limit)
                .lean();

            res.set("X-Page", String(page));
            res.set("X-Per-Page", String(limit));
            res.set("X-Total-Pages", String(totalPages));

            return res.json({
                complaints: complaints.map(omitAdministrativeNotes),
                total,
                page,
                totalPages,
                limit,
                hasMore: page < totalPages,
                snapshotAt
            });
        }

        const safeLimit = req.query.limit ? Math.min(parseInt(req.query.limit, 10), 200) : 200;
        const complaints = await Complaint.find(filter)
            .populate("studentId", "name fullName email prn rollNumber classDiv year branch doorNumber")
            .populate("assignedTo", "name email staffRole")
            .populate("departmentId", "name code template supervisor")
            .populate("securityIncident", "sourceComplaintId incidentNumber status resolutionSummary")
            .sort({ createdAt: -1 })
            .limit(safeLimit)
            .lean();
        res.json(complaints.map(omitAdministrativeNotes));
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// =============================================================================
// GET /api/complaints/:id
// Get single complaint with strict role/department/anti-ragging authorization
// =============================================================================
exports.getComplaintById = async (req, res) => {
    try {
        const { id } = req.params;
        const complaint = await Complaint.findById(id)
            .populate("studentId", "name fullName email prn rollNumber classDiv year branch joiningYear doorNumber mobileNumber guardianName guardianPhone emergencyName emergencyPhone isVerified profileComplete")
            .populate("assignedTo", "name email staffRole designation phoneNumber employeeId")
            .populate("departmentId", "name code template supervisor description")
            .populate("securityIncident", "sourceComplaintId incidentNumber status resolutionSummary")
            .lean();

        if (!complaint) return res.status(404).json({ message: "Complaint not found" });

        if (!canAccessComplaint(req.user, complaint)) {
            return res.status(403).json(AR_DENIED_RESPONSE);
        }
        if (!await canViewComplaint(req.user, complaint)) {
            return res.status(403).json({ message: "Complaint access requires an assigned handler or reporter." });
        }

        // 🔒 Student isolation: Students must only access their own complaints
        if (req.user?.role === "STUDENT") {
            const studentOwnerId = String(complaint.studentId?._id || complaint.studentId);
            const isSelf = studentOwnerId === String(req.user.id);
            if (!isSelf) {
                return res.status(403).json({
                    message: "Access denied: You can view only complaints you submitted.",
                    code: "UNAUTHORIZED_STUDENT_ACCESS"
                });
            }
        }

        // 🔒 Staff isolation: Can view ONLY if assigned to them or belongs to their department (or active acting supervisor delegation)
        if (!(await isStaffInComplaintScope(req.user, complaint))) {
            return res.status(403).json({
                message: "Access denied: You can only view complaints in your assigned department.",
                code: "UNAUTHORIZED_DEPARTMENT_ACCESS"
            });
        }

        // Floor/block & custom-role scope (wardens and custom roles; includes delegated scopes)
        if (isScopedViewer(req.user)) {
            const scope = await getUserScope(req.user);
            const deptStr = String(complaint.departmentId?._id || complaint.departmentId || "");
            const outOfDept = scope.level === "DEPARTMENT" && !scope.departments.includes(deptStr);
            const notOwn = scope.level === "OWN" && String(complaint.assignedTo?._id || complaint.assignedTo || "") !== String(req.user.id);
            if (!roomInScope(scope, complaint.doorNumber) || outOfDept || notOwn) {
                return res.status(403).json({
                    message: "Access denied: Complaint is outside your assigned floor/block scope.",
                    code: "UNAUTHORIZED_SCOPE_ACCESS"
                });
            }
        }

        // Accountability Audit Logging for sensitive / confidential access
        if (complaint.isAntiRagging || complaint.isConfidential) {
            AuditLog.create({
                action: "CONFIDENTIAL_COMPLAINT_ACCESSED",
                performedBy: {
                    id: req.user?.id || req.user?._id,
                    name: req.user?.name || req.user?.role || "User",
                    role: req.user?.role || "USER",
                    email: req.user?.email || ""
                },
                target: { id: complaint._id, model: "Complaint", identifier: complaint.title },
                details: {
                    isAntiRagging: Boolean(complaint.isAntiRagging),
                    isConfidential: Boolean(complaint.isConfidential),
                    accessType: "VIEW_DETAILS",
                    outcome: "SUCCESS"
                }
            }).catch(e => console.error("AuditLog CONFIDENTIAL_COMPLAINT_ACCESSED error:", e.message));
        }

        // Fetch authoritative chronological lifecycle events
        let events = await ComplaintEvent.find({ complaintId: complaint._id })
            .sort({ timestamp: 1 })
            .lean();

        // If requesting user is STUDENT, sanitize internal events and internal remarks
        if (req.user?.role === "STUDENT") {
            events = events.filter(e => !["ESCALATED", "MANAGEMENT_ACKNOWLEDGED", "NOTIFICATION_SENT"].includes(e.eventType));
        }

        const visibleComplaint = req.user?.role === "STUDENT" ? omitAdministrativeNotes(complaint) : complaint;
        res.json({ success: true, complaint: { ...visibleComplaint, events } });
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};



// =============================================================================
// GET /api/complaints/all
// Warden / Staff: view all complaints with optional filters
// Query params: status, category, from, to, search, student
// =============================================================================
exports.getAllComplaints = async (req, res) => {
    try {
        const { status, category, from, to, search, student, isArchived, includeArchived } = req.query;

        const filter = { securityDeskIntake: { $ne: true } };

        // Exclude archived complaints from operational queues unless explicitly requested for historical audit
        if (isArchived === "true") {
            filter.isArchived = true;
        } else if (includeArchived !== "true") {
            filter.isArchived = { $ne: true };
        }

        // Patch: Force string type to prevent object injection
        if (status) filter.status = String(status);
        if (category) filter.category = String(category);

        if (from || to) {
            filter.createdAt = {};
            if (from) filter.createdAt.$gte = new Date(from);
            if (to) {
                const toDate = new Date(to);
                toDate.setHours(23, 59, 59, 999);
                filter.createdAt.$lte = toDate;
            }
        }

        if (search) {
            const safeSearch = escapeRegex(String(search).trim());
            if (safeSearch) {
                filter.$or = [
                    { title: { $regex: safeSearch, $options: "i" } },
                    { description: { $regex: safeSearch, $options: "i" } }
                ];
            }
        }

        // 🔒 Mandatory Privacy Barrier: Anti-Ragging / confidential departments strictly isolated
        const Department = require("../models/Department");
        const confidentialGuards = [];

        if (!hasAntiRaggingAccess(req.user)) {
            if (category && /ragging/i.test(String(category))) {
                return res.status(403).json(AR_DENIED_RESPONSE);
            }
            confidentialGuards.push(...excludeConfidential().$and);
            const confidentialDeptIds = await getConfidentialDepartmentIds();
            if (confidentialDeptIds.length) confidentialGuards.push({ departmentId: { $nin: confidentialDeptIds } });
        }

        // Optional department filter
        const { department: deptQuery } = req.query;
        if (deptQuery && deptQuery !== "all") {
            const dDoc = await Department.findOne({
                $or: [
                    { _id: require("mongoose").isValidObjectId(deptQuery) ? deptQuery : null },
                    { code: String(deptQuery).toUpperCase() },
                    { name: deptQuery }
                ]
            });
            if (dDoc) filter.departmentId = dDoc._id;
        }

        // 🔒 Staff Workload Isolation: Employees can access ONLY their own assigned complaints
        if (req.user?.role === "STAFF") {
            filter.assignedTo = req.user.id;
        }

        // Exclude Wi-Fi complaints from Warden / Management complaint queues
        if (["WARDEN", "HEADWARDEN", "Warden", "Head Warden"].includes(req.user?.role)) {
            if (category === "Internet" || category === "WIFI_NOT_WORKING") {
                return res.json([]);
            }
            if (!category) {
                filter.category = { $ne: "Internet" };
            }
            filter.quickCategory = { $ne: "WIFI_NOT_WORKING" };
        }

        // Floor/block & custom-role scope (wardens and custom roles; includes delegated scopes)
        if (isScopedViewer(req.user)) {
            const scope = await getUserScope(req.user);
            const scopePrefixes = [...scope.floors, ...scope.blocks].map(s => String(s).trim()).filter(Boolean);
            if (scopePrefixes.length > 0) {
                const escaped = scopePrefixes.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
                filter.doorNumber = { $regex: `^(${escaped.join("|")})`, $options: "i" };
            }
            if (scope.level === "DEPARTMENT") {
                filter.$and = [...(filter.$and || []), { departmentId: { $in: scope.departments.map(id => new mongoose.Types.ObjectId(id)) } }];
            } else if (scope.level === "OWN") {
                filter.assignedTo = req.user.id;
            }
        }

        // Student search optimization using indexed student ID lookup
        if (student) {
            const { Student } = require("../models/User");
            const safeStudent = escapeRegex(String(student).trim());
            const matchingStudents = safeStudent ? await Student.find({
                $or: [
                    { name: { $regex: safeStudent, $options: "i" } },
                    { fullName: { $regex: safeStudent, $options: "i" } },
                    { rollNumber: { $regex: safeStudent, $options: "i" } },
                    { prn: { $regex: safeStudent, $options: "i" } }
                ]
            }).select("_id").lean() : [];
            const studentIds = matchingStudents.map(s => s._id);
            filter.studentId = { $in: studentIds };
        }

        filter.$and = [...(filter.$and || []), ...confidentialGuards, await complaintVisibility(req.user)];

        const populateFields = req.user?.role === "STAFF"
            ? "name doorNumber mobileNumber"
            : "name fullName email prn rollNumber classDiv year doorNumber";

        const snapshotAt = req.query.page ? applyPageSnapshot(filter, req.query.snapshotAt) : null;
        if (req.query.page && !snapshotAt) return res.status(400).json({ message: "Invalid complaint page snapshot" });
        const total = await Complaint.countDocuments(filter);
        res.set("X-Total-Count", String(total));

        // Paginated mode when ?page= is supplied
        if (req.query.page) {
            const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
            const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
            const skip = (page - 1) * limit;
            const totalPages = Math.ceil(total / limit);

            const complaints = await Complaint.find(filter)
                .populate("studentId", populateFields)
                .populate("assignedTo", "name email staffRole")
                .populate("departmentId", "name code template supervisor")
                .sort({ createdAt: -1, _id: -1 })
                .skip(skip)
                .limit(limit)
                .lean();

            res.set("X-Page", String(page));
            res.set("X-Per-Page", String(limit));
            res.set("X-Total-Pages", String(totalPages));

            return res.json({
                complaints,
                total,
                page,
                totalPages,
                limit,
                hasMore: page < totalPages,
                snapshotAt
            });
        }

        // Bounded standard array response (backward-compatible)
        const safeLimit = req.query.limit ? Math.min(parseInt(req.query.limit, 10), 500) : 500;
        const complaints = await Complaint.find(filter)
            .populate("studentId", populateFields)
            .populate("assignedTo", "name email staffRole")
            .populate("departmentId", "name code template supervisor")
            .sort({ createdAt: -1 })
            .limit(safeLimit)
            .lean();

        res.json(complaints);
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// =============================================================================
// GET /api/complaints/analytics
// Warden: aggregated stats for the dashboard
// Query: ?days=7 (default) or ?days=30
// =============================================================================
exports.getAnalytics = async (req, res) => {
    try {
        const days = Math.min(parseInt(req.query.days) || 7, 90);
        const sinceDate = new Date();
        sinceDate.setDate(sinceDate.getDate() - days);

        // Enforce Wi-Fi isolation for WARDEN: strictly exclude Wi-Fi records
        const baseMatch = {};
        if (req.user?.role === "WARDEN") {
            baseMatch.category = { $ne: "Internet" };
            baseMatch.quickCategory = { $ne: "WIFI_NOT_WORKING" };
        }

        if (!hasAntiRaggingAccess(req.user)) {
            baseMatch.$and = excludeConfidential().$and;
        }

        const [statusSummary, byCategory, trend, avgResolution] = await Promise.all([
            // Counts grouped by status
            Complaint.aggregate([
                ...(Object.keys(baseMatch).length ? [{ $match: baseMatch }] : []),
                { $group: { _id: "$status", count: { $sum: 1 } } }
            ]),

            // Counts grouped by category
            Complaint.aggregate([
                ...(Object.keys(baseMatch).length ? [{ $match: baseMatch }] : []),
                { $group: { _id: "$category", count: { $sum: 1 } } },
                { $sort: { count: -1 } }
            ]),

            // Daily complaint volume for the last N days
            Complaint.aggregate([
                { $match: { ...baseMatch, createdAt: { $gte: sinceDate } } },
                {
                    $group: {
                        _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
                        count: { $sum: 1 }
                    }
                },
                { $sort: { _id: 1 } }
            ]),

            // Average resolution time for resolved complaints (in ms)
            Complaint.aggregate([
                {
                    $match: {
                        status: "Resolved",
                        resolvedAt: { $exists: true, $ne: null }
                    }
                },
                {
                    $project: {
                        resolutionMs: {
                            $cond: [
                                { $gt: ["$resolvedAt", "$createdAt"] },
                                { $subtract: ["$resolvedAt", "$createdAt"] },
                                0
                            ]
                        }
                    }
                },
                {
                    $group: { _id: null, avgMs: { $avg: "$resolutionMs" } }
                }
            ])
        ]);

        // Build status map
        const statusMap = { Pending: 0, "In Progress": 0, Resolved: 0, Reopened: 0 };
        statusSummary.forEach(({ _id, count }) => {
            if (_id && _id in statusMap) statusMap[_id] = count;
        });
        const total = Object.values(statusMap).reduce((a, b) => a + b, 0);

        // Fill every day in the range (even days with 0 complaints)
        const trendMap = {};
        trend.forEach(({ _id, count }) => { trendMap[_id] = count; });
        const filledTrend = [];
        for (let i = days - 1; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            const key = d.toISOString().split("T")[0];
            filledTrend.push({ date: key, count: trendMap[key] || 0 });
        }

        // Average resolution time rounded to 1 decimal hour
        const avgResolutionHours = avgResolution[0]
            ? Math.round((avgResolution[0].avgMs / (1000 * 60 * 60)) * 10) / 10
            : null;

        res.json({
            total,
            pending: statusMap["Pending"],
            inProgress: statusMap["In Progress"],
            resolved: statusMap["Resolved"],
            reopened: statusMap["Reopened"],
            byCategory,
            trend: filledTrend,
            avgResolutionHours,
            days
        });

    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// =============================================================================
// PUT /api/complaints/:id/status
// Warden / Staff: update complaint status with strict lifecycle & concurrency control
// =============================================================================
exports.updateComplaintStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { status, resolutionNote, expectedVersion, version } = req.body;
        const targetVersion = expectedVersion !== undefined ? expectedVersion : version;

        const allowedStatuses = ["Pending", "In Progress", "Resolved", "Reopened"];
        if (!status || !allowedStatuses.includes(status)) {
            return res.status(400).json({
                message: `Status must be one of: ${allowedStatuses.join(", ")}`
            });
        }

        const existingDoc = await loadAccessibleComplaint(req, res, id);
        if (!existingDoc) return;

        // Unavailable staff cannot claim unassigned/other work (emergencies excepted)
        if (req.user?.role === "STAFF" && status === "In Progress" &&
            String(existingDoc.assignedTo || "") !== String(req.user.id) && existingDoc.priority !== "Emergency") {
            const me = await User.findById(req.user.id, "isAvailable availabilityStatus").lean();
            if (me && (me.isAvailable === false || UNAVAILABLE_STATUSES.includes(me.availabilityStatus))) {
                return res.status(403).json({
                    message: `Claim blocked: Your availability status is '${me.availabilityStatus || "OFF_DUTY"}'.`,
                    code: "EMPLOYEE_UNAVAILABLE"
                });
            }
        }

        // Archival immutability check
        if (existingDoc.isArchived) {
            return res.status(400).json({
                message: "Cannot modify an archived complaint.",
                code: "COMPLAINT_ARCHIVED"
            });
        }

        // Stale update check using document version
        const versionCheck = checkVersionConflict(existingDoc, targetVersion);
        if (versionCheck.hasConflict) {
            return res.status(409).json(versionCheck);
        }

        const currentStatus = existingDoc.status || "Pending";

        // Validate state machine transition & safe duplicate detection
        const transitionCheck = validateTransition(currentStatus, status);
        if (transitionCheck.isDuplicate) {
            // If already In Progress but work has not started (still in ASSIGNED lifecycleState), commence work
            if (status === "In Progress" && existingDoc.lifecycleState === "ASSIGNED") {
                const now = new Date();
                existingDoc.lifecycleState = "IN_PROGRESS";
                if (!existingDoc.workStartedAt) existingDoc.workStartedAt = now;
                existingDoc.statusHistory.push({
                    status: "In Progress",
                    timestamp: now,
                    note: resolutionNote || "Work commenced by maintenance staff",
                    actor: req.user?.name || req.user?.role || "Staff",
                    actorId: req.user?._id || req.user?.id || null,
                    staffId: req.user?.id || req.user?._id
                });
                await existingDoc.save();

                emitComplaintStatusUpdated(existingDoc);

                return res.status(200).json({
                    message: "Work commenced successfully.",
                    isDuplicate: false,
                    complaint: existingDoc
                });
            }
            return res.status(200).json({
                message: transitionCheck.message,
                isDuplicate: true,
                complaint: existingDoc
            });
        }
        if (!transitionCheck.valid) {
            return res.status(400).json({ message: transitionCheck.message });
        }

        // Enforce role-based and assignment permissions
        const permCheck = validateStatusPermission(req.user, existingDoc, status);
        if (!permCheck.allowed) {
            return res.status(permCheck.status || 403).json({
                message: permCheck.message,
                code: permCheck.code
            });
        }

        const now = new Date();
        const defaultNote = {
            "Pending": "Status set back to Pending",
            "In Progress": resolutionNote || "Work commenced by maintenance staff",
            "Resolved": resolutionNote || "Issue resolved and checked by staff",
            "Reopened": resolutionNote || "Complaint reopened for inspection"
        }[status] || "";

        const previousState = {
            status: currentStatus,
            assignedTo: existingDoc.assignedTo,
            lifecycleState: existingDoc.lifecycleState
        };

        const resolvedStaffId = req.user?.role === "STAFF"
            ? (req.user.id || req.user._id)
            : (existingDoc?.assignedTo || null);

        if (status === "Resolved" && existingDoc.requireAfterPhoto) {
            const photo = String(req.body?.completionPhoto || "");
            if (!photo.startsWith("/uploads/")) {
                return res.status(400).json({
                    message: "This category requires an after photo before the complaint can be resolved.",
                    code: "AFTER_PHOTO_REQUIRED"
                });
            }
            existingDoc.media.push({ url: photo, type: "image" });
        }
        if (req.body?.subStatus !== undefined && req.body.subStatus !== "") {
            const allowed = existingDoc.subStatuses || [];
            if (!allowed.includes(req.body.subStatus)) {
                return res.status(400).json({
                    message: "That sub-status is not configured for this category.",
                    code: "INVALID_SUBSTATUS"
                });
            }
            existingDoc.subStatus = req.body.subStatus;
        }

        existingDoc.status = status;
        if (status === "In Progress") {
            if (!existingDoc.workStartedAt) existingDoc.workStartedAt = now;
            existingDoc.lifecycleState = "IN_PROGRESS";
        } else if (status === "Resolved") {
            existingDoc.resolvedAt = now;
            existingDoc.resolutionNote = resolutionNote || defaultNote;
            existingDoc.lifecycleState = existingDoc.requiresStudentConfirmation === false
                ? "CONFIRMED"
                : "AWAITING_STUDENT_CONFIRMATION";
        } else if (status === "Reopened") {
            existingDoc.followUpRequired = true;
            existingDoc.roomConfirmedWorking = false;
            existingDoc.lifecycleState = "REOPENED";
        }

        existingDoc.statusHistory.push({
            status,
            timestamp: now,
            note: defaultNote,
            actor: req.user?.name || req.user?.role || "Staff",
            actorId: req.user?._id || req.user?.id || null,
            staffId: resolvedStaffId
        });

        await existingDoc.save();

        // Record ComplaintEvent preserving previous and new state
        const eventType = status === "Resolved" ? "WORK_COMPLETED"
            : (status === "Reopened" ? "REOPENED"
                : (status === "In Progress" ? "WORK_STARTED" : "STATUS_UPDATED"));

        await ComplaintEvent.create({
            complaintId: existingDoc._id,
            eventType,
            actor: { id: req.user?.id || req.user?._id, name: req.user?.name || "Staff", role: req.user?.role || "STAFF" },
            previousState,
            newState: { status, assignedTo: existingDoc.assignedTo, lifecycleState: existingDoc.lifecycleState },
            note: defaultNote
        }).catch(e => console.error("ComplaintEvent error:", e.message));

        // Administrative & Operational Audit Logging
        if (status === "Resolved") {
            await AuditLog.create({
                action: "COMPLAINT_RESOLVED",
                performedBy: {
                    id: req.user?.id || req.user?._id,
                    name: req.user?.name || req.user?.role || "Staff",
                    role: req.user?.role || "STAFF",
                    email: req.user?.email || ""
                },
                target: { id: existingDoc._id, model: "Complaint", identifier: existingDoc.title },
                details: {
                    previousStatus: currentStatus,
                    newStatus: status,
                    resolutionNote: resolutionNote || defaultNote,
                    previousState,
                    newState: { status, assignedTo: existingDoc.assignedTo, lifecycleState: existingDoc.lifecycleState },
                    outcome: "SUCCESS"
                }
            }).catch(e => console.error("AuditLog COMPLAINT_RESOLVED error:", e.message));

            // Notify department stakeholders of resolved work
            notifyDepartmentStakeholders({
                departmentId: existingDoc.departmentId,
                eventType: "onResolution",
                complaint: existingDoc,
                title: `Complaint Resolved: ${existingDoc.title}`,
                message: `Complaint in Room ${existingDoc.doorNumber || "General"} marked resolved by ${req.user?.name || "Staff"}. Awaiting resident confirmation.`,
                priority: "LOW"
            }).catch(() => {});
        } else if (status === "Reopened") {
            await AuditLog.create({
                action: "COMPLAINT_REOPENED",
                performedBy: {
                    id: req.user?.id || req.user?._id,
                    name: req.user?.name || req.user?.role || "User",
                    role: req.user?.role || "STUDENT",
                    email: req.user?.email || ""
                },
                target: { id: existingDoc._id, model: "Complaint", identifier: existingDoc.title },
                details: { previousStatus: currentStatus, newStatus: status, reason: resolutionNote || defaultNote, previousState, newState: { status, assignedTo: existingDoc.assignedTo, lifecycleState: existingDoc.lifecycleState }, outcome: "SUCCESS" }
            }).catch(e => console.error("AuditLog COMPLAINT_REOPENED error:", e.message));
        } else {
            await AuditLog.create({
                action: "COMPLAINT_STATUS_CHANGED",
                performedBy: {
                    id: req.user?.id || req.user?._id,
                    name: req.user?.name || req.user?.role || "Staff",
                    role: req.user?.role || "STAFF",
                    email: req.user?.email || ""
                },
                target: { id: existingDoc._id, model: "Complaint", identifier: existingDoc.title },
                details: {
                    previousStatus: currentStatus,
                    newStatus: status,
                    previousState,
                    newState: { status, assignedTo: existingDoc.assignedTo, lifecycleState: existingDoc.lifecycleState },
                    outcome: "SUCCESS"
                }
            }).catch(e => console.error("AuditLog COMPLAINT_STATUS_CHANGED error:", e.message));
        }

        const populatedComplaint = await Complaint.findById(id)
            .populate("studentId", "name fullName email prn rollNumber classDiv year doorNumber")
            .populate("assignedTo", "name email staffRole")
            .populate("departmentId", "name code template supervisor");

        emitComplaintStatusUpdated(populatedComplaint || existingDoc);

        res.json({ message: "Status updated successfully", complaint: populatedComplaint || existingDoc });
    } catch (err) {
        if (err.name === "VersionError") {
            return res.status(409).json({
                message: "Concurrent update detected: The complaint status was modified simultaneously by another user. Please refresh and retry.",
                code: "STALE_UPDATE_CONFLICT"
            });
        }
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// =============================================================================
// PUT /api/complaints/assign/:id
// Warden: assign complaint to a staff member with concurrency conflict checks
// =============================================================================
exports.assignComplaint = async (req, res) => {
    try {
        const { id } = req.params;
        const { staffId, reason, allowReassign, expectedVersion, version } = req.body;
        const targetVersion = expectedVersion !== undefined ? expectedVersion : version;

        if (!staffId) {
            return res.status(400).json({ message: "staffId is required" });
        }

        const staffMember = await User.findById(staffId);
        if (!staffMember) {
            return res.status(404).json({ message: "Staff member not found" });
        }
        if (staffMember.role !== "STAFF" && staffMember.role !== "WIFI_INCHARGE") {
            return res.status(400).json({ message: "Assigned user must have STAFF role" });
        }
        if (staffMember.isActive === false) {
            return res.status(400).json({ message: "Cannot assign complaint: This staff member account is deactivated." });
        }

        const existingComplaint = await loadAccessibleComplaint(req, res, id);
        if (!existingComplaint) return;

        // Archival immutability check
        if (existingComplaint.isArchived) {
            return res.status(400).json({
                message: "Cannot assign an archived complaint.",
                code: "COMPLAINT_ARCHIVED"
            });
        }

        // Department isolation check: Staff (including supervisors) must belong to the complaint's department
        if (existingComplaint.departmentId && staffMember.departmentId) {
            const complaintDeptStr = String(existingComplaint.departmentId._id || existingComplaint.departmentId);
            const staffDeptStr = String(staffMember.departmentId._id || staffMember.departmentId);
            const authorizedDepts = (staffMember.authorizedDepartments || []).map(d => String(d._id || d));

            if (complaintDeptStr !== staffDeptStr && !authorizedDepts.includes(complaintDeptStr)) {
                return res.status(400).json({ message: "Cannot assign complaint: Staff member does not belong to the complaint's department." });
            }
        }

        if (!canAccessComplaint(staffMember, existingComplaint)) {
            return res.status(400).json({
                message: "Cannot assign a confidential Anti-Ragging complaint to a staff member without Anti-Ragging clearance.",
                code: "ANTI_RAGGING_CLEARANCE_REQUIRED"
            });
        }

        // If actor is a department supervisor (or acting supervisor via active delegation), enforce actor's own/delegated department scope
        if (req.user?.role === "STAFF") {
            const { getActiveDelegationsForUser } = require("../services/delegationService");
            const activeDelegations = await getActiveDelegationsForUser(req.user.id);
            const actingDepts = activeDelegations
                .filter(d => d.responsibility === "ACTING_SUPERVISOR" && d.departmentId)
                .map(d => String(d.departmentId._id || d.departmentId));
            if (req.user?.isSupervisor || actingDepts.length > 0) {
                const complaintDeptStr = String(existingComplaint.departmentId?._id || existingComplaint.departmentId || "");
                const actorAllowedDepts = [
                    ...(req.user?.isSupervisor ? [String(req.user.departmentId || ""), ...(req.user.authorizedDepartments || []).map(String)] : []),
                    ...actingDepts
                ].filter(Boolean);
                if (!complaintDeptStr || !actorAllowedDepts.includes(complaintDeptStr)) {
                    return res.status(403).json({
                        message: "Access denied: Department supervisors can only assign complaints within their own department.",
                        code: "UNAUTHORIZED_DEPARTMENT_ACCESS"
                    });
                }
            }
        }

        // Stale update check
        const versionCheck = checkVersionConflict(existingComplaint, targetVersion);
        if (versionCheck.hasConflict) {
            return res.status(409).json(versionCheck);
        }

        // Cannot assign a resolved complaint
        if (existingComplaint.status === "Resolved") {
            return res.status(400).json({
                message: "Cannot assign a resolved complaint. The complaint must be reopened first."
            });
        }

        // Repeated assignment check: safe idempotent return
        if (existingComplaint.assignedTo && String(existingComplaint.assignedTo) === String(staffId)) {
            return res.status(200).json({
                message: "Complaint is already assigned to this staff member.",
                isDuplicate: true,
                complaint: existingComplaint
            });
        }

        // Concurrent assignment conflict protection:
        // If already assigned to another staff member and this is a plain assign without explicit reason
        if (existingComplaint.assignedTo && String(existingComplaint.assignedTo) !== String(staffId) && !reason && !allowReassign) {
            return res.status(409).json({
                message: "Assignment conflict: This complaint was already assigned to another staff member. Please refresh to view the latest assignment.",
                code: "CONCURRENT_ASSIGNMENT_CONFLICT",
                currentAssignedTo: existingComplaint.assignedTo
            });
        }

        const now = new Date();
        const assignReason = reason || "Management operational intervention";
        const note = `Assigned to ${staffMember.name}. Reason: ${assignReason}`;

        const isReassignment = Boolean(existingComplaint.assignedTo && String(existingComplaint.assignedTo) !== String(staffId));
        const previousState = {
            assignedTo: existingComplaint.assignedTo,
            status: existingComplaint.status,
            lifecycleState: existingComplaint.lifecycleState
        };

        if (isReassignment) {
            existingComplaint.reassignmentHistory.push({
                previousStaff: existingComplaint.assignedTo,
                newStaff: staffId,
                reason: assignReason,
                reassignedBy: req.user?.id || req.user?._id,
                reassignedByRole: req.user?.role || "MANAGEMENT",
                timestamp: now
            });
        }

        existingComplaint.assignedTo = staffId;
        existingComplaint.assignedAt = now;
        existingComplaint.lifecycleState = "ASSIGNED";
        existingComplaint.status = "In Progress";
        existingComplaint.statusHistory.push({
            status: "Assigned",
            timestamp: now,
            note,
            actor: req.user?.name || "Warden",
            actorId: req.user?._id || req.user?.id || null,
            staffId
        });
        const assignmentEvent = {
            complaintId: existingComplaint._id,
            eventType: isReassignment ? "REASSIGNED" : "ASSIGNED",
            actor: { id: req.user?.id || req.user?._id, name: req.user?.name || "Management", role: req.user?.role || "MANAGEMENT" },
            previousState,
            newState: { assignedTo: staffId, staffName: staffMember.name },
            note: isReassignment ? assignReason : `Assigned by ${req.user?.name || "Management"}`
        };
        if (await deploymentSupportsTransactions()) {
            await mongoose.connection.transaction(async session => {
                await existingComplaint.save({ session });
                await ComplaintEvent.create([assignmentEvent], { session });
            });
        } else {
            await existingComplaint.save();
            await ComplaintEvent.create(assignmentEvent);
        }

        await AuditLog.create({
            action: isReassignment ? "COMPLAINT_REASSIGNED" : "COMPLAINT_ASSIGNED",
            performedBy: {
                id: req.user?.id || req.user?._id,
                name: req.user?.name || "Management",
                role: req.user?.role || "MANAGEMENT",
                email: req.user?.email || ""
            },
            target: { id: existingComplaint._id, model: "Complaint", identifier: existingComplaint.title },
            details: {
                assignedStaffId: staffId,
                staffName: staffMember.name,
                reason: assignReason,
                previousState,
                newState: { assignedTo: staffId, staffName: staffMember.name, status: "In Progress" },
                outcome: "SUCCESS"
            }
        }).catch(e => console.error("AuditLog assignment error:", e.message));

        const complaint = existingComplaint;

        const populatedComplaint = await Complaint.findById(id)
            .populate("studentId", "name fullName email prn rollNumber classDiv year doorNumber")
            .populate("assignedTo", "name email staffRole")
            .populate("departmentId", "name code template supervisor");

        emitComplaintAssigned(populatedComplaint || complaint);

        // Notify assigned staff member
        const assignedCat = complaint.quickCategory || complaint.category;
        const assignedRoom = complaint.doorNumber || "";

        createNotification({
            recipient: staffId,
            title: "Task Assigned",
            message: `You were assigned to: ${complaint.title}${assignedRoom ? ` (Room ${assignedRoom})` : ""}`,
            category: "COMPLAINT",
            priority: "HIGH",
            entityType: "complaint",
            entityId: id.toString(),
            metadata: { room: assignedRoom, category: assignedCat },
            dedupKey: `complaint_assigned_${id}_${staffId}`
        }).catch(e => console.error("Staff notification error:", e.message));

        res.json({ message: "Complaint assigned successfully", complaint: populatedComplaint || complaint });
    } catch (err) {
        if (err.name === "VersionError") {
            return res.status(409).json({
                message: "Concurrent update detected: This complaint was modified simultaneously by another user. Please refresh and retry.",
                code: "CONCURRENT_ASSIGNMENT_CONFLICT"
            });
        }
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// =============================================================================
// DELETE /api/complaints/:id
// Disabled for transparency: No manual complaint deletion is permitted
// =============================================================================
exports.deleteComplaint = async (req, res) => {
    return res.status(403).json({
        message: "Manual complaint deletion is disabled across the system for transparency and audit compliance. Complaints are automatically retained for 6 months."
    });
};

// =============================================================================
// Automatic 6-Month Complaint Retention Policy
// Removes complaints older than 180 days (6 months) along with their media files
// =============================================================================
exports.cleanupOldComplaints = async ({ complaintId } = {}) => {
    try {
        const sixMonthsAgo = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000);
        // Preserve historical data: mark resolved older complaints as archived rather than hard-deleting
        const result = await Complaint.updateMany(
            {
                createdAt: { $lt: sixMonthsAgo },
                status: "Resolved",
                lifecycleState: { $ne: "AWAITING_STUDENT_CONFIRMATION" },
                isArchived: { $ne: true },
                ...(complaintId ? { _id: complaintId } : {})
            },
            { $set: { isArchived: true, archivedAt: new Date() } }
        );
        if (result.modifiedCount > 0) {
            console.log(`[Retention Policy] Safely archived ${result.modifiedCount} historical complaints older than 6 months (zero data loss).`);
        }
        return result.modifiedCount;
    } catch (err) {
        console.error("[Retention Policy] Error during automatic complaint archival:", err);
    }
};

// =============================================================================
// POST /api/complaints/:id/feedback
// Student: Submit feedback for a resolved complaint
// =============================================================================
exports.submitFeedback = async (req, res) => {
    let feedbackCommitted = false;
    res.once("finish", () => {
        if (!feedbackCommitted) {
            const uploaded = Object.values(req.files || {}).flat();
            deleteComplaintFiles({ media: uploaded.map(file => ({ url: file.filename })) });
        }
    });
    try {
        const { id } = req.params;
        const { isSatisfied, text } = req.body;

        const complaint = await Complaint.findById(id);

        if (!complaint) return res.status(404).json({ message: "Complaint not found" });

        if (complaint.securityDeskIntake) return res.status(409).json({ message: "This report is tracked by the Security desk." });

        // Ensure ONLY original complainant (persisted submitter ID) can confirm!
        const originalComplainantId = String(complaint.studentId?._id || complaint.studentId);
        if (originalComplainantId !== String(req.user.id)) {
            return res.status(403).json({
                message: "Access denied: Resolution confirmation can only be submitted by the original complainant.",
                code: "ORIGINAL_COMPLAINANT_REQUIRED"
            });
        }

        if (complaint.isArchived || ["CONFIRMED", "CLOSED", "ADMINISTRATIVELY_CLOSED"].includes(complaint.lifecycleState)) {
            return res.status(409).json({ message: "This repair no longer accepts feedback.", code: "FEEDBACK_ALREADY_DECIDED" });
        }

        if (complaint.status !== "Resolved" && complaint.lifecycleState !== "AWAITING_STUDENT_CONFIRMATION") {
            return res.status(400).json({ message: "Can only confirm resolution for complaints awaiting confirmation or marked resolved." });
        }

        const isSatisfiedBool = isSatisfied === 'true' || isSatisfied === true;

        if (!isSatisfiedBool) {
            if (!text || !text.trim()) {
                return res.status(400).json({ message: "Explanation text is required if not satisfied" });
            }
        }

        const media = [];
        if (req.files) {
            if (req.files["images"]) {
                req.files["images"].forEach(file => {
                    media.push({
                        url: `/uploads/${file.filename}`,
                        type: "image"
                    });
                });
            }
            if (req.files["video"]) {
                req.files["video"].forEach(file => {
                    media.push({
                        url: `/uploads/${file.filename}`,
                        type: "video"
                    });
                });
            }
        }

        const now = new Date();

        complaint.feedback = {
            isSatisfied: isSatisfiedBool,
            text: text || "",
            submittedAt: now,
            media: media
        };

        const studentUser = (await Student.findById(req.user.id)) || (await User.findById(req.user.id));
        const studentName = studentUser?.fullName || studentUser?.name || "Student Complainant";
        const actor = { id: req.user.id, name: studentName, role: "STUDENT" };
        let event;
        let audit;

        if (!isSatisfiedBool) {
            complaint.status = "Reopened";
            complaint.lifecycleState = "REOPENED";
            complaint.followUpRequired = true;
            complaint.roomConfirmedWorking = false;
            complaint.studentConfirmation = {
                isSatisfied: false,
                confirmedBy: req.user.id,
                confirmedByName: studentName,
                confirmedAt: now,
                note: text.trim()
            };
            complaint.statusHistory.push({
                status: "Reopened",
                timestamp: now,
                actor: studentName,
                note: `Student reopened issue: ${text.trim()}`
            });

            event = {
                complaintId: complaint._id,
                eventType: "REOPENED",
                actor,
                newState: { status: "Reopened", lifecycleState: "REOPENED" },
                note: `Student reported resolution unsatisfactory: ${text.trim()}`
            };

            audit = {
                action: "COMPLAINT_REOPENED_BY_STUDENT",
                details: { reason: text.trim(), outcome: "REOPENED" }
            };
        } else {
            // Student confirmed satisfied — permits complaint to be confirmed/closed
            complaint.status = "Resolved";
            complaint.lifecycleState = "CONFIRMED";
            complaint.roomConfirmedWorking = true;
            complaint.followUpRequired = false;
            complaint.studentConfirmation = {
                isSatisfied: true,
                confirmedBy: req.user.id,
                confirmedByName: studentName,
                confirmedAt: now,
                note: text ? text.trim() : "Student confirmed issue resolved to satisfaction"
            };
            complaint.statusHistory.push({
                status: "Closed",
                timestamp: now,
                actor: studentName,
                note: text ? `Student confirmed resolution: ${text.trim()}` : "Student confirmed issue resolved to satisfaction. Ticket closed."
            });

            event = {
                complaintId: complaint._id,
                eventType: "STUDENT_CONFIRMED",
                actor,
                newState: { status: "Resolved", lifecycleState: "CONFIRMED" },
                note: text ? `Student confirmed resolution: ${text.trim()}` : "Student confirmed issue resolved satisfactorily."
            };

            audit = {
                action: "COMPLAINT_CONFIRMED_BY_STUDENT",
                details: { outcome: "CONFIRMED_SATISFIED" }
            };
        }

        if (await deploymentSupportsTransactions()) {
            await mongoose.connection.transaction(async session => {
                await complaint.save({ session });
                await ComplaintEvent.create([event], { session });
            });
            feedbackCommitted = true;
        } else {
            await complaint.save();
            feedbackCommitted = true;
            await ComplaintEvent.create(event);
        }

        await AuditLog.create({
            ...audit,
            performedBy: { ...actor, email: req.user.email || "" },
            target: { id: complaint._id, model: "Complaint", identifier: complaint.title }
        }).catch(() => {});

        const populatedComplaint = await Complaint.findById(id)
            .populate("studentId", "name fullName email prn rollNumber classDiv year doorNumber")
            .populate("assignedTo", "name email staffRole")
            .populate("departmentId", "name code template supervisor");

        emitComplaintStatusUpdated(populatedComplaint || complaint);

        res.json({ message: "Feedback submitted successfully", complaint: omitAdministrativeNotes(populatedComplaint || complaint) });
    } catch (err) {
        if (err.name === "VersionError") {
            return res.status(409).json({ message: "This repair changed before feedback could be saved. Please refresh.", code: "STALE_UPDATE_CONFLICT" });
        }
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// =============================================================================
// POST /api/complaints/:id/administrative-close
// Management / Supervisor: Close an unconfirmed complaint with mandatory audit reason
// =============================================================================
exports.administrativeCloseComplaint = async (req, res) => {
    try {
        const { id } = req.params;
        const { reason } = req.body;

        const closeReason = (reason || "").trim();
        if (!closeReason) {
            return res.status(400).json({ message: "An administrative closure reason is mandatory." });
        }

        const complaint = await loadAccessibleComplaint(req, res, id);
        if (!complaint) return;

        // Archival immutability check
        if (complaint.isArchived) {
            return res.status(400).json({
                message: "Cannot modify an archived complaint.",
                code: "COMPLAINT_ARCHIVED"
            });
        }

        const allowedRoles = ["MAIN_ADMIN", "INCHARGE", "HEADWARDEN", "WARDEN"];
        if (!allowedRoles.includes(req.user?.role)) {
            const { getActiveDelegationsForUser } = require("../services/delegationService");
            const activeDelegations = req.user?.role === "STAFF" ? await getActiveDelegationsForUser(req.user.id) : [];
            const actingDepts = activeDelegations
                .filter(d => d.responsibility === "ACTING_SUPERVISOR" && d.departmentId)
                .map(d => String(d.departmentId._id || d.departmentId));
            if (req.user?.role === "STAFF" && (req.user?.isSupervisor || actingDepts.length > 0)) {
                const complaintDeptStr = String(complaint.departmentId?._id || complaint.departmentId || "");
                const actorAllowedDepts = [
                    ...(req.user?.isSupervisor ? [String(req.user.departmentId || ""), ...(req.user.authorizedDepartments || []).map(String)] : []),
                    ...actingDepts
                ].filter(Boolean);
                if (!complaintDeptStr || !actorAllowedDepts.includes(complaintDeptStr)) {
                    return res.status(403).json({
                        message: "Access denied: Department supervisors can only close complaints within their own department.",
                        code: "UNAUTHORIZED_DEPARTMENT_ACCESS"
                    });
                }
            } else {
                return res.status(403).json({
                    message: "Access denied: Authorized administrative clearance required for administrative closure.",
                    code: "ADMIN_CLOSURE_UNAUTHORIZED"
                });
            }
        }

        const now = new Date();
        const previousState = {
            status: complaint.status,
            lifecycleState: complaint.lifecycleState
        };

        complaint.status = "Resolved";
        complaint.lifecycleState = "ADMINISTRATIVELY_CLOSED";
        complaint.followUpRequired = false;

        complaint.administrativeClosure = {
            closedBy: req.user.id,
            closedByName: req.user.name || "Administrator",
            closedByRole: req.user.role || "ADMIN",
            closedAt: now,
            reason: closeReason
        };

        complaint.statusHistory.push({
            status: "Closed",
            timestamp: now,
            actor: `${req.user.name || "Administrator"} (${req.user.role || "ADMIN"})`,
            note: `Administrative closure: ${closeReason}`
        });

        await complaint.save();

        await ComplaintEvent.create({
            complaintId: complaint._id,
            eventType: "ADMINISTRATIVE_CLOSURE",
            actor: { id: req.user.id, name: req.user.name || "Administrator", role: req.user.role || "ADMIN" },
            previousState,
            newState: { status: "Resolved", lifecycleState: "ADMINISTRATIVELY_CLOSED" },
            note: `Administrative closure: ${closeReason}`
        });

        await AuditLog.create({
            action: "COMPLAINT_ADMINISTRATIVE_CLOSURE",
            performedBy: { id: req.user.id, name: req.user.name, role: req.user.role, email: req.user.email },
            target: { id: complaint._id, model: "Complaint", identifier: complaint.title },
            details: { reason: closeReason, previousState, outcome: "SUCCESS" }
        });

        const populated = await Complaint.findById(id)
            .populate("studentId", "name fullName email doorNumber mobileNumber")
            .populate("assignedTo", "name email staffRole designation")
            .populate("departmentId", "name code template supervisor")
            .lean();

        emitComplaintStatusUpdated(populated || complaint);
        res.json({
            success: true,
            message: "Complaint administratively closed and audited.",
            complaint: populated || complaint
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to administratively close complaint", error: err.message });
    }
};

// =============================================================================
// POST /api/complaints/:id/reopen
// Student / Management: Reopen a resolved complaint with lifecycle & permission checks
// =============================================================================
exports.reopenComplaint = async (req, res) => {
    try {
        const { id } = req.params;
        const { reason, expectedVersion, version } = req.body;
        const targetVersion = expectedVersion !== undefined ? expectedVersion : version;

        const complaint = await loadAccessibleComplaint(req, res, id);
        if (!complaint) return;

        // Archival immutability check
        if (complaint.isArchived) {
            return res.status(400).json({
                message: "Cannot modify an archived complaint.",
                code: "COMPLAINT_ARCHIVED"
            });
        }

        // Stale update check
        const versionCheck = checkVersionConflict(complaint, targetVersion);
        if (versionCheck.hasConflict) {
            return res.status(409).json(versionCheck);
        }

        // Permission check before any response that echoes the complaint: only the student owner or management can reopen
        const permCheck = validateStatusPermission(req.user, complaint, "Reopened");
        if (!permCheck.allowed) {
            return res.status(permCheck.status || 403).json({
                message: permCheck.message,
                code: permCheck.code
            });
        }
        if (req.user.role !== "STUDENT" && !["MAIN_ADMIN", "INCHARGE", "HEADWARDEN", "WARDEN"].includes(req.user.role)) {
            return res.status(403).json({ message: "Access denied: Only the complainant or hostel management can reopen complaints." });
        }

        // Duplicate safe handling
        if (complaint.status === "Reopened") {
            return res.status(200).json({
                success: true,
                message: "Complaint is already reopened.",
                isDuplicate: true,
                complaint
            });
        }

        if (complaint.reopenLimit !== null && complaint.reopenLimit !== undefined) {
            const used = (complaint.statusHistory || []).filter((entry) => entry.status === "Reopened").length;
            if (used >= complaint.reopenLimit) {
                return res.status(400).json({
                    message: `This complaint has reached its reopen limit of ${complaint.reopenLimit}.`,
                    code: "REOPEN_LIMIT_REACHED"
                });
            }
        }

        // State machine transition validation: Only Resolved can be Reopened!
        if (complaint.status !== "Resolved") {
            return res.status(400).json({
                message: `Invalid transition: Only resolved complaints can be reopened. Current status is "${complaint.status}".`
            });
        }

        const now = new Date();
        const actorName = req.user.name || "Student";
        const previousState = {
            status: complaint.status,
            lifecycleState: complaint.lifecycleState
        };

        complaint.status = "Reopened";
        complaint.followUpRequired = true;
        complaint.roomConfirmedWorking = false;
        complaint.lifecycleState = "REOPENED";

        // Check if assigned technician is still active; if inactive, return ticket to unassigned queue
        if (complaint.assignedTo) {
            const assignedTech = await User.findById(complaint.assignedTo, "isActive");
            if (!assignedTech || assignedTech.isActive === false) {
                complaint.assignedTo = null;
                complaint.lifecycleState = "SUBMITTED";
                complaint.statusHistory.push({
                    status: "Reopened",
                    timestamp: now,
                    actor: "System",
                    note: "Previous technician account is inactive; complaint returned to unassigned pending queue."
                });
            }
        }

        complaint.statusHistory.push({
            status: "Reopened",
            timestamp: now,
            actor: actorName,
            actorId: req.user.id || req.user._id,
            note: reason ? `Complaint reopened: ${reason}` : "Complaint reopened for further inspection"
        });
        await complaint.save();

        await ComplaintEvent.create({
            complaintId: complaint._id,
            eventType: "REOPENED",
            actor: { id: req.user.id || req.user._id, name: actorName, role: req.user.role },
            previousState,
            newState: { status: "Reopened", lifecycleState: "REOPENED" },
            note: reason || "Complaint reopened"
        });

        await AuditLog.create({
            action: "COMPLAINT_REOPENED",
            performedBy: { id: req.user.id || req.user._id, name: actorName, role: req.user.role, email: req.user.email || "" },
            target: { id: complaint._id, model: "Complaint", identifier: complaint.title },
            details: { reason: reason || "Complaint reopened for further inspection", outcome: "SUCCESS" }
        }).catch(e => console.error("AuditLog error:", e.message));

        const populated = await Complaint.findById(id)
            .populate("studentId", "name fullName email prn rollNumber classDiv year doorNumber")
            .populate("assignedTo", "name email staffRole")
            .populate("departmentId", "name code template supervisor");

        emitComplaintStatusUpdated(populated || complaint);
        const visibleComplaint = req.user.role === "STUDENT" ? omitAdministrativeNotes(populated || complaint) : (populated || complaint);
        res.json({ success: true, message: "Complaint reopened successfully", complaint: visibleComplaint });
    } catch (err) {
        if (err.name === "VersionError") {
            return res.status(409).json({
                message: "Conflict: This complaint was modified simultaneously by another session. Please refresh.",
                code: "STALE_UPDATE_CONFLICT"
            });
        }
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// =============================================================================
// GET /api/complaints/check-duplicate
// Student: checks if an active complaint already exists for this room & category
// =============================================================================
exports.checkDuplicate = async (req, res) => {
    try {
        const { category, quickCategory } = req.query;
        const student = await Student.findById(req.user.id);
        const doorNumber = student?.doorNumber;

        if (!doorNumber) {
            return res.json({ hasDuplicate: false });
        }

        let catQuery = category;
        if (category === "NO_WATER_SUPPLY" || quickCategory === "NO_WATER_SUPPLY") catQuery = "Plumbing";
        if (category === "NO_ELECTRICITY" || quickCategory === "NO_ELECTRICITY") catQuery = "Electrical";
        if (category === "WIFI_NOT_WORKING" || quickCategory === "WIFI_NOT_WORKING") catQuery = "Internet";

        const existing = await Complaint.findOne({
            doorNumber,
            studentId: req.user.id,
            $or: [
                { category: catQuery },
                { quickCategory: category || quickCategory }
            ],
            status: { $in: ["Pending", "In Progress", "Reopened"] }
        }).populate("studentId", "name fullName").sort({ createdAt: -1 });

        if (existing) {
            const reporterName = existing.studentId?.fullName || existing.studentId?.name || "Student";
            return res.json({
                hasDuplicate: true,
                existingComplaint: {
                    id: existing._id,
                    title: existing.title,
                    status: existing.status,
                    createdAt: existing.createdAt,
                    studentId: existing.studentId?._id || existing.studentId,
                    studentName: reporterName,
                    isOwnReport: true
                }
            });
        }

        return res.json({ hasDuplicate: false });
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// =============================================================================
// GET /api/complaints/:id/student-contact
// Authorized on-demand retrieval of student contact details (with permission checks)
// =============================================================================
exports.getStudentContact = async (req, res) => {
    try {
        const { id } = req.params;
        const complaint = await Complaint.findById(id).populate("studentId");
        if (!complaint) return res.status(404).json({ message: "Complaint not found" });

        const student = complaint.studentId;
        if (!student) return res.status(404).json({ message: "Student record not found" });

        const userRole = req.user.role;
        const userId = req.user.id;

        // Permissions boundary:
        // 1. Student themselves can always access their own contact details
        // 2. Wi-Fi complaints: Exclusively accessible by the authorized Wi-Fi In-Charge
        // 3. Water/Electricity/General complaints: Accessible by Wardens and Management
        const isSelf = userId === String(student._id || student.id);
        if (!await canViewComplaint(req.user, complaint)) {
            return res.status(403).json({ message: "Complaint contact access requires an assigned handler or reporter." });
        }
        if (userRole === "STUDENT" && !isSelf) {
            return res.status(403).json({ message: "Access denied: You can view only your own contact details." });
        }
        if (!canAccessComplaint(req.user, complaint)) {
            return res.status(403).json(AR_DENIED_RESPONSE);
        }

        const isWifiComplaint = (complaint.category === "Internet" || complaint.quickCategory === "WIFI_NOT_WORKING");

        if (isWifiComplaint) {
            if (!isSelf && userRole !== "WIFI_INCHARGE" && userRole !== "MAIN_ADMIN") {
                return res.status(403).json({
                    message: "Access denied: Student contact details for Wi-Fi complaints are restricted to the authorized Wi-Fi In-Charge."
                });
            }
        } else {
            const isManagement = ["MAIN_ADMIN", "WARDEN", "HEADWARDEN", "INCHARGE"].includes(userRole);
            const isAssignedStaff = userRole === "STAFF" && String(complaint.assignedTo?._id || complaint.assignedTo) === String(userId);
            if (!isSelf && !isManagement && !isAssignedStaff) {
                return res.status(403).json({
                    message: "Access denied: You are not authorized to view this student's contact details."
                });
            }

        }

        res.json({
            studentId: student._id,
            name: student.name || student.fullName,
            fullName: student.fullName || student.name,
            prn: student.prn,
            email: student.email,
            doorNumber: complaint.doorNumber || student.doorNumber,
            mobileNumber: student.mobileNumber || "Not registered"
        });
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// =============================================================================
// GET /api/complaints/wifi/queue
// Wi-Fi In-Charge: queue of all Wi-Fi complaints with filtering
// =============================================================================
exports.getWifiQueue = async (req, res) => {
    try {
        const { status, floor, search } = req.query;
        const filter = {
            isArchived: { $ne: true },
            $or: [
                { category: "Internet" },
                { quickCategory: "WIFI_NOT_WORKING" }
            ]
        };

        if (status && status !== "ALL") {
            filter.status = String(status);
        }

        if (floor) {
            filter.doorNumber = { $regex: `^${escapeRegex(String(floor).trim())}` };
        }

        if (search) {
            const safeSearch = escapeRegex(String(search).trim());
            if (safeSearch) {
                filter.$and = [
                    {
                        $or: [
                            { title: { $regex: safeSearch, $options: "i" } },
                            { description: { $regex: safeSearch, $options: "i" } },
                            { doorNumber: { $regex: safeSearch, $options: "i" } }
                        ]
                    }
                ];
            }
        }

        const snapshotAt = req.query.page ? applyPageSnapshot(filter, req.query.snapshotAt) : null;
        if (req.query.page && !snapshotAt) return res.status(400).json({ message: "Invalid complaint page snapshot" });
        const total = await Complaint.countDocuments(filter);
        res.set("X-Total-Count", String(total));

        if (req.query.page) {
            const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
            const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
            const skip = (page - 1) * limit;
            const totalPages = Math.ceil(total / limit);

            const complaints = await Complaint.find(filter)
                .populate("studentId", "name fullName email prn rollNumber classDiv year doorNumber")
                .populate("assignedTo", "name email staffRole")
                .populate("departmentId", "name code template supervisor")
                .sort({ createdAt: -1, _id: -1 })
                .skip(skip)
                .limit(limit)
                .lean();

            res.set("X-Page", String(page));
            res.set("X-Per-Page", String(limit));
            res.set("X-Total-Pages", String(totalPages));

            return res.json({
                complaints,
                total,
                page,
                totalPages,
                limit,
                hasMore: page < totalPages,
                snapshotAt
            });
        }

        const safeLimit = req.query.limit ? Math.min(parseInt(req.query.limit, 10), 200) : 200;
        // Mobile number is explicitly NOT populated in list queries to prevent leaks
        const complaints = await Complaint.find(filter)
            .populate("studentId", "name fullName email prn rollNumber classDiv year doorNumber")
            .populate("assignedTo", "name email staffRole")
            .populate("departmentId", "name code template supervisor")
            .sort({ createdAt: -1 })
            .limit(safeLimit)
            .lean();

        res.json(complaints);
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// =============================================================================
// PUT /api/complaints/wifi/:id/status
// Wi-Fi In-Charge: update status & record progress with concurrency safety
// =============================================================================
exports.updateWifiComplaintStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { status, note, expectedVersion, version } = req.body;
        const targetVersion = expectedVersion !== undefined ? expectedVersion : version;

        const allowed = ["Pending", "In Progress", "Resolved"];
        if (!status || !allowed.includes(status)) {
            return res.status(400).json({ message: `Status must be one of: ${allowed.join(", ")}` });
        }

        const complaint = await loadAccessibleComplaint(req, res, id);
        if (!complaint) return;

        // Archival immutability check
        if (complaint.isArchived) {
            return res.status(400).json({
                message: "Cannot modify an archived complaint.",
                code: "COMPLAINT_ARCHIVED"
            });
        }

        // Stale update check
        const versionCheck = checkVersionConflict(complaint, targetVersion);
        if (versionCheck.hasConflict) return res.status(409).json(versionCheck);

        // Transition check
        const currentStatus = complaint.status || "Pending";
        const transitionCheck = validateTransition(currentStatus, status);
        if (transitionCheck.isDuplicate) {
            return res.status(200).json({
                message: transitionCheck.message,
                isDuplicate: true,
                complaint
            });
        }
        if (!transitionCheck.valid) {
            return res.status(400).json({ message: transitionCheck.message });
        }

        const cat = complaint.quickCategory || complaint.category;
        if (cat !== "WIFI_NOT_WORKING" && cat !== "Internet") {
            return res.status(400).json({ message: "This action is restricted to Wi-Fi complaints only." });
        }

        const now = new Date();
        const previousState = {
            status: complaint.status,
            lifecycleState: complaint.lifecycleState
        };

        complaint.status = status;
        if (status === "In Progress") {
            if (!complaint.workStartedAt) complaint.workStartedAt = now;
            complaint.lifecycleState = "IN_PROGRESS";
        } else if (status === "Resolved") {
            complaint.resolvedAt = now;
            complaint.resolutionNote = note || "Wi-Fi issue inspected and resolved";
            complaint.lifecycleState = complaint.requiresStudentConfirmation === false
                ? "CONFIRMED"
                : "AWAITING_STUDENT_CONFIRMATION";
        }

        complaint.statusHistory.push({
            status,
            timestamp: now,
            actor: "Wi-Fi In-Charge",
            actorId: req.user.id || req.user._id,
            note: note || `Wi-Fi status updated to ${status}`
        });

        await complaint.save();

        await ComplaintEvent.create({
            complaintId: complaint._id,
            eventType: status === "Resolved" ? "WORK_COMPLETED" : "WORK_STARTED",
            actor: { id: req.user.id, name: req.user.name || "Wi-Fi In-Charge", role: req.user.role },
            previousState,
            newState: { status, lifecycleState: complaint.lifecycleState },
            note: note || `Wi-Fi status updated to ${status}`
        }).catch(e => console.error("ComplaintEvent error:", e.message));

        const updatedComplaint = await Complaint.findById(id)
            .populate("studentId", "name fullName email prn rollNumber classDiv year doorNumber")
            .populate("assignedTo", "name email staffRole")
            .populate("departmentId", "name code template supervisor");

        emitComplaintStatusUpdated(updatedComplaint);
        emitServiceHeatmapUpdate({
            room: updatedComplaint.doorNumber,
            category: "Internet",
            quickCategory: "WIFI_NOT_WORKING"
        });

        res.json({
            message: "Wi-Fi complaint status updated successfully",
            complaint: updatedComplaint
        });
    } catch (err) {
        if (err.name === "VersionError") {
            return res.status(409).json({
                message: "Conflict: This complaint was modified simultaneously by another session. Please refresh.",
                code: "STALE_UPDATE_CONFLICT"
            });
        }
        res.status(500).json({ message: "Server error", error: err.message });
    }
};
// =============================================================================
// POST /api/complaints/:id/reassign
// Operational Reassignment with mandatory reason and history
// =============================================================================
exports.reassignComplaint = async (req, res) => {
    try {
        const { id } = req.params;
        const { newStaffId, reason, expectedVersion, version } = req.body;
        const targetVersion = expectedVersion !== undefined ? expectedVersion : version;

        if (!reason || !reason.trim()) {
            return res.status(400).json({ message: "A mandatory reassignment reason must be provided." });
        }
        if (!(await loadAccessibleComplaint(req, res, id))) return;
        const actor = {
            id: req.user?.id || req.user?._id,
            name: req.user?.name || req.user?.role || "Management",
            role: req.user?.role || "MANAGEMENT",
            email: req.user?.email
        };
        const { reassignComplaint } = require("../services/workloadRoutingService");
        const result = await reassignComplaint({
            complaintId: id,
            newStaffId,
            reason,
            actor,
            expectedVersion: targetVersion
        });
        res.json({ message: "Complaint reassigned successfully", ...result });
    } catch (err) {
        if (err.name === "VersionError" || err.statusCode === 409) {
            return res.status(409).json({ message: err.message, code: "STALE_UPDATE_CONFLICT" });
        }
        res.status(400).json({ message: err.message });
    }
};

exports.getActiveDepartments = async (req, res) => {
    try {
        const Department = require("../models/Department");
        const departments = await Department.find({ isActive: true })
            .sort({ order: 1, name: 1 })
            .lean();

        // Non-resident students only see departments configured to accept non-residents (e.g. Anti-Ragging, Security)
        const isStudent = req.user?.role === "STUDENT";
        const isNonResident = req.user?.isHostelResident === false || req.user?.hostelAdmissionStatus !== "ACTIVE";

        let available = departments;
        if (isStudent && isNonResident) {
            available = departments.filter(d => {
                const f = getDepartmentFlags(d);
                return f.allowsNonResidents || f.confidential;
            });
        }

        res.json({
            success: true,
            count: available.length,
            departments: available.map(d => ({
                id: d._id,
                _id: d._id,
                name: d.name,
                code: d.code,
                template: d.template,
                description: d.description || "",
                workloadPolicy: d.workloadPolicy || {},
                flags: getDepartmentFlags(d)
            }))
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch active departments", error: err.message });
    }
};

exports.getActiveCategories = async (req, res) => {
    try {
        const ComplaintCategory = require("../models/ComplaintCategory");
        const categories = await ComplaintCategory.find({ isActive: true })
            .populate("departmentId", "name code isActive")
            .sort({ name: 1 })
            .lean();

        // Only return categories whose mapped department is currently active
        const activeCategories = categories.filter(c => c.departmentId && c.departmentId.isActive !== false);

        res.json({
            success: true,
            count: activeCategories.length,
            categories: activeCategories.map(c => ({
                id: c._id,
                name: c.name,
                code: c.code,
                departmentId: c.departmentId._id,
                departmentName: c.departmentId.name,
                departmentCode: c.departmentId.code,
                defaultPriority: c.defaultPriority,
                isConfidential: Boolean(c.isConfidential),
                intakeSchema: c.intakeSchema || [],
                workflow: c.workflow || {}
            }))
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch active complaint categories", error: err.message });
    }
};

exports.changeDepartment = async (req, res) => {
    try {
        const { id } = req.params;
        const { departmentId, reason } = req.body;
        if (!departmentId) return res.status(400).json({ message: "Target departmentId is required." });

        const complaint = await loadAccessibleComplaint(req, res, id);
        if (!complaint) return;

        // Archival immutability check
        if (complaint.isArchived) {
            return res.status(400).json({
                message: "Cannot modify an archived complaint.",
                code: "COMPLAINT_ARCHIVED"
            });
        }

        const Department = require("../models/Department");
        const dept = await Department.findById(departmentId);
        if (!dept) return res.status(404).json({ message: "Target department not found" });
        if (dept.isActive === false || ["DRAFT", "RETIRED"].includes(dept.lifecycleStatus)) {
            return res.status(409).json({
                message: "Move the complaint to an active department.",
                code: "TARGET_DEPARTMENT_INACTIVE"
            });
        }

        const transfer = getComplaintTransferPolicy(complaint, getDepartmentFlags(dept));
        if (transfer.error) return res.status(409).json(transfer.error);

        const previousDept = complaint.departmentId;
        complaint.departmentId = dept._id;
        complaint.assignedTo = null; // Unassign from previous staff since department changed
        complaint.lifecycleState = "ROUTED";
        if (transfer.isSecurity !== undefined) complaint.isSecurity = transfer.isSecurity;
        complaint.statusHistory.push({
            status: complaint.status,
            actor: req.user.name || "Main Admin",
            actorId: req.user.id,
            timestamp: new Date(),
            note: reason ? `Department changed to ${dept.name}: ${reason}` : `Department reassigned to ${dept.name}`
        });
        await complaint.save();

        await ComplaintEvent.create({
            complaintId: complaint._id,
            eventType: "ROUTED",
            actor: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role },
            previousState: { departmentId: previousDept },
            newState: { departmentId: dept._id, departmentName: dept.name },
            note: reason || `Department changed to ${dept.name}`
        });

        await AuditLog.create({
            action: "COMPLAINT_DEPARTMENT_CHANGED",
            performedBy: { id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email },
            target: { id: complaint._id, model: "Complaint", identifier: complaint.title },
            details: { previousDepartmentId: previousDept, newDepartmentId: dept._id, newDepartmentName: dept.name, reason }
        });

        const populated = await Complaint.findById(id)
            .populate("studentId", "name fullName email prn rollNumber classDiv year branch joiningYear doorNumber mobileNumber")
            .populate("departmentId", "name code template supervisor description")
            .lean();

        emitComplaintStatusUpdated(populated || complaint);
        res.json({ success: true, message: `Complaint routed to ${dept.name}`, complaint: populated });
    } catch (err) {
        res.status(500).json({ message: "Failed to change complaint department", error: err.message });
    }
};

exports.addAdminNote = async (req, res) => {
    try {
        const { id } = req.params;
        const { note } = req.body;
        if (!note || !note.trim()) return res.status(400).json({ message: "Note text is required." });

        const complaint = await loadAccessibleComplaint(req, res, id);
        if (!complaint) return;

        // Archival immutability check
        if (complaint.isArchived) {
            return res.status(400).json({
                message: "Cannot modify an archived complaint.",
                code: "COMPLAINT_ARCHIVED"
            });
        }

        complaint.workNotes.push({
            note: note.trim(),
            addedBy: req.user.id,
            addedByName: `${req.user.name || "Admin"} (${req.user.role || "ADMIN"})`,
            addedAt: new Date(),
            isInternal: true
        });
        complaint.statusHistory.push({
            status: complaint.status,
            actor: req.user.name || "Admin",
            actorId: req.user.id,
            timestamp: new Date(),
            isInternal: true,
            note: `Admin note added: ${note.trim().slice(0, 100)}`
        });
        await complaint.save();

        await AuditLog.create({
            action: "COMPLAINT_ADMIN_NOTE_ADDED",
            performedBy: { id: req.user.id, name: req.user.name || "Admin", role: req.user.role, email: req.user.email },
            target: { id: complaint._id, model: "Complaint", identifier: complaint.title },
            details: { note: note.trim() }
        });

        res.json({ success: true, workNotes: complaint.workNotes });
    } catch (err) {
        res.status(500).json({ message: "Failed to add administrative note", error: err.message });
    }
};

// =============================================================================
// PATCH /api/complaints/:id/priority
// Management/Supervisor: Update priority and recalculate SLA / acknowledgement deadlines
// =============================================================================
exports.updateComplaintPriority = async (req, res) => {
    try {
        const { id } = req.params;
        const { priority, reason } = req.body;

        if (!priority) {
            return res.status(400).json({ message: "Priority is required." });
        }

        const complaint = await loadAccessibleComplaint(req, res, id, "departmentId");
        if (!complaint) return;

        if (complaint.isArchived) {
            return res.status(400).json({
                message: "Cannot modify an archived complaint.",
                code: "COMPLAINT_ARCHIVED"
            });
        }

        const { normalizePriority, resolveDeadlines } = require("../services/workloadRoutingService");
        const newPriority = normalizePriority(priority);
        const previousPriority = complaint.priority || "Normal";

        complaint.priority = newPriority;

        // Recalculate deadlines if routed/assigned
        const baseTime = complaint.routedAt || complaint.createdAt || new Date();
        const { ackDeadline, slaDueAt } = await resolveDeadlines(complaint.departmentId, newPriority, baseTime);
        complaint.slaDueAt = slaDueAt;
        if (!complaint.acceptedAt) {
            complaint.ackDeadline = ackDeadline;
        }

        complaint.statusHistory.push({
            status: complaint.status,
            actor: req.user.name || "Manager",
            actorId: req.user.id,
            timestamp: new Date(),
            note: `Priority changed from ${previousPriority} to ${newPriority}${reason ? `. Reason: ${reason}` : ""}`
        });

        await complaint.save();

        await ComplaintEvent.create({
            complaintId: complaint._id,
            eventType: "PRIORITY_CHANGED",
            actor: { id: req.user.id, name: req.user.name || "Manager", role: req.user.role },
            previousState: { priority: previousPriority },
            newState: { priority: newPriority, slaDueAt, ackDeadline: complaint.ackDeadline },
            note: reason || `Priority adjusted to ${newPriority}`
        });

        await AuditLog.create({
            action: "COMPLAINT_PRIORITY_CHANGED",
            performedBy: { id: req.user.id, name: req.user.name || "Manager", role: req.user.role, email: req.user.email },
            target: { id: complaint._id, model: "Complaint", identifier: complaint.title },
            details: { previousPriority, newPriority, slaDueAt, reason }
        });

        const populated = await Complaint.findById(id)
            .populate("studentId", "name fullName email prn rollNumber classDiv year doorNumber mobileNumber")
            .populate("assignedTo", "name email staffRole designation")
            .populate("departmentId", "name code template supervisor")
            .lean();

        emitComplaintStatusUpdated(populated || complaint);

        res.json({
            success: true,
            message: `Priority updated to ${newPriority}`,
            complaint: populated || complaint
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to update complaint priority", error: err.message });
    }
};

// =============================================================================
// POST /api/complaints/run-overdue-checks
// Trigger acknowledgement timeout & SLA breach detection engine
// =============================================================================
exports.runOverdueChecks = async (req, res) => {
    try {
        const { checkOverdueAcknowledgements, checkSLABreaches } = require("../services/workloadRoutingService");
        const [newlyFlaggedAcks, newlyFlaggedSlas] = await Promise.all([
            checkOverdueAcknowledgements(),
            checkSLABreaches()
        ]);

        const ackCount = typeof newlyFlaggedAcks === "number"
            ? newlyFlaggedAcks
            : (Array.isArray(newlyFlaggedAcks) ? newlyFlaggedAcks.length : (newlyFlaggedAcks?.count ?? 0));
        const slaCount = typeof newlyFlaggedSlas === "number"
            ? newlyFlaggedSlas
            : (Array.isArray(newlyFlaggedSlas) ? newlyFlaggedSlas.length : (newlyFlaggedSlas?.count ?? 0));

        const now = new Date();
        const totalActiveOverdueCount = await Complaint.countDocuments({
            status: { $in: ["Pending", "In Progress", "Reopened"] },
            lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED", "ADMINISTRATIVELY_CLOSED"] },
            $or: [
                { slaBreached: true },
                { ackOverdue: true },
                { slaDueAt: { $lt: now } },
                { assignedTo: { $ne: null }, acceptedAt: null, ackDeadline: { $lt: now } }
            ]
        });

        res.json({
            success: true,
            timestamp: now,
            overdueAcknowledgementsCount: ackCount,
            slaBreachesCount: slaCount,
            totalActiveOverdueCount
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to run overdue checks", error: err.message });
    }
};

