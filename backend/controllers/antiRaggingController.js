const AntiRaggingCase = require("../models/AntiRaggingCase");
const Complaint = require("../models/Complaint");
const SystemCounter = require("../models/SystemCounter");
const AuditLog = require("../models/AuditLog");
const { broadcastNotification } = require("../services/notificationService");
const { getIO } = require("../socket");
const { hasAntiRaggingAccess } = require("../utils/antiRaggingAccess");
const { applyPageSnapshot } = require("../utils/pageSnapshot");

function refreshVault(event) {
    try {
        getIO().to("clearance:ANTI_RAGGING").emit(event);
    } catch (_) {
        // Realtime is optional for isolated controller runs.
    }
}

// Helper to atomically generate sequential professional reference IDs: AR-YYYY-XXX
const generateNextReferenceId = async (year) => {
    const yr = year || new Date().getFullYear();
    const key = `anti_ragging_${yr}`;

    // Ensure atomic counter document exists and is seeded with at least the current max sequence
    let counter = await SystemCounter.findOne({ key });
    if (!counter) {
        const regex = new RegExp(`^AR-${yr}-(\\d+)$`, "i");
        const existingCases = await AntiRaggingCase.find({ referenceId: regex }).select("referenceId").lean();
        let maxSeq = 0;
        for (const c of existingCases) {
            if (c.referenceId) {
                const m = c.referenceId.match(regex);
                if (m && m[1]) {
                    const num = parseInt(m[1], 10);
                    if (!isNaN(num) && num > maxSeq) maxSeq = num;
                }
            }
        }
        try {
            await SystemCounter.create({ key, sequence: maxSeq });
        } catch (_) {
            // Concurrent creation caught gracefully
        }
    }

    // Atomic increment
    const updated = await SystemCounter.findOneAndUpdate(
        { key },
        { $inc: { sequence: 1 } },
        { returnDocument: 'after', upsert: true }
    );

    return `AR-${yr}-${String(updated.sequence).padStart(3, "0")}`;
};

exports.getAllCases = async (req, res) => {
    try {
        const { status, severity, page = 1, limit = 50 } = req.query;
        const scope = {};

        // If specific squad member, show assigned cases or all unassigned
        if (req.user.role === "STAFF") {
            scope.$or = [
                { assignedOfficer: req.user.id },
                { assignedOfficer: null }
            ];
        }

        const snapshotAt = applyPageSnapshot(scope, req.query.snapshotAt, { includeUndated: true });
        if (!snapshotAt) return res.status(400).json({ message: "Invalid snapshotAt" });
        const filter = {};
        if (status && status !== "all") filter.status = String(status);
        if (severity && severity !== "all") filter.severity = String(severity);
        const pageNum = Math.max(1, parseInt(page, 10) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
        const skip = (pageNum - 1) * limitNum;
        const [cases, [result]] = await Promise.all([
            AntiRaggingCase.find({ ...scope, ...filter })
                .populate("assignedOfficer", "name email staffRole")
                .sort({ createdAt: -1, _id: -1 })
                .skip(skip)
                .limit(limitNum)
                .lean(),
            AntiRaggingCase.aggregate([
                { $match: AntiRaggingCase.find(scope).cast(AntiRaggingCase) },
                { $facet: {
                total: [{ $match: filter }, { $count: "count" }],
                summary: [{ $group: {
                    _id: null,
                    total: { $sum: 1 },
                    active: { $sum: { $cond: [{ $in: ["$status", ["ACTION_TAKEN", "CLOSED"]] }, 0, 1] } },
                    highRisk: { $sum: { $cond: [
                        { $in: ["$severity", ["CRITICAL_EMERGENCY", "SEVERE", "CRITICAL", "HIGH"]] }, 1, 0
                    ] } }
                } }, { $project: { _id: 0 } }]
                } }
            ])
        ]);
        const total = result.total[0]?.count || 0;

        res.json({
            success: true,
            total,
            page: pageNum,
            pages: Math.ceil(total / limitNum),
            snapshotAt,
            summary: result.summary[0] || { total: 0, active: 0, highRisk: 0 },
            cases
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch anti-ragging cases", error: err.message });
    }
};

exports.listStudentReports = async (req, res) => {
    try {
        const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
        const limit = 50;
        const [result] = await Complaint.aggregate([
            { $match: {
                isArchived: { $ne: true },
                $or: [{ isAntiRagging: true }, { category: "Anti-Ragging" }, { quickCategory: "ANTI_RAGGING" }]
            } },
            { $project: { title: 1, description: 1, doorNumber: 1, studentId: 1, createdAt: 1 } },
            { $lookup: { from: AntiRaggingCase.collection.name, localField: "_id", foreignField: "sourceComplaintId", as: "existingCase" } },
            { $match: { "existingCase.0": { $exists: false } } },
            { $sort: { createdAt: -1, _id: -1 } },
            { $facet: {
                reports: [
                    { $skip: (page - 1) * limit }, { $limit: limit }, { $unset: "existingCase" }
                ],
                total: [{ $count: "count" }]
            } }
        ]);
        const { Student } = require("../models/User");
        const reports = await Student.populate(result.reports, { path: "studentId", model: Student, select: "name fullName" });
        res.json({ reports, page, pages: Math.ceil((result.total[0]?.count || 0) / limit) });
    } catch (err) {
        res.status(500).json({ message: "Failed to load confidential student reports." });
    }
};

exports.getCaseById = async (req, res) => {
    try {
        const { id } = req.params;
        const caseRecord = await AntiRaggingCase.findById(id).populate("assignedOfficer", "name email phoneNumber designation staffRole");
        if (!caseRecord) return res.status(404).json({ message: "Case not found" });

        // Record confidential access audit
        await AuditLog.create({
            action: "ANTI_RAGGING_CASE_ACCESSED",
            performedBy: { id: req.user.id, name: req.user.name || "Officer", role: req.user.role, email: req.user.email },
            target: { id: caseRecord._id, model: "AntiRaggingCase", identifier: caseRecord.caseNumber }
        });

        // Resolve student resident profile if not anonymous
        let victimProfile = null;
        if (caseRecord.victimInfo && !caseRecord.victimInfo.isAnonymous) {
            const { User } = require("../models/User");
            const queries = [];
            if (caseRecord.victimInfo.prn) {
                const escapedPrn = caseRecord.victimInfo.prn.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                queries.push({ prn: new RegExp(`^${escapedPrn}$`, "i") });
            }
            if (caseRecord.victimInfo.contactNumber) {
                queries.push({ mobileNumber: caseRecord.victimInfo.contactNumber.trim() });
            }
            if (queries.length > 0) {
                victimProfile = await User.findOne({ $or: queries, role: "STUDENT" })
                    .select("name fullName prn rollNumber classDiv year branch joiningYear doorNumber mobileNumber email guardianName guardianPhone emergencyName emergencyPhone")
                    .lean();
            }
        }

        res.json({ success: true, caseRecord, victimProfile });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch case details", error: err.message });
    }
};

exports.createCase = async (req, res) => {
    try {
        const { title, description, incidentDate, location, victimInfo, accusedInfo, severity = "SERIOUS", assignedOfficer, isAnonymous } = req.body;
        if (!title || !description) {
            return res.status(400).json({ message: "Case title and description are required." });
        }

        const year = new Date().getFullYear();
        let attempts = 0;
        let caseRecord = null;
        let referenceId = null;

        while (attempts < 3) {
            attempts++;
            try {
                const caseNumber = `ARC-${year}-${Date.now().toString().slice(-4)}${attempts > 1 ? `-${attempts}` : ''}`;
                referenceId = await generateNextReferenceId(year);
                caseRecord = await AntiRaggingCase.create({
                    caseNumber,
                    referenceId,
                    title: title.trim(),
                    description: description.trim(),
                    incidentDate: incidentDate || new Date(),
                    location: location || "Hostel Campus",
                    victimInfo: victimInfo || { isAnonymous: Boolean(isAnonymous) },
                    accusedInfo: accusedInfo || [],
                    severity,
                    status: "CONFIDENTIAL_REPORTED",
                    assignedOfficer: assignedOfficer || null
                });
                break;
            } catch (err) {
                if (err.code === 11000 && attempts < 3) {
                    continue; // Atomic retry in the rare event of index collision
                }
                throw err;
            }
        }

        broadcastNotification({
            roles: ["ANTI_RAGGING"],
            category: "ANTI_RAGGING",
            type: "CONFIDENTIAL_ANTI_RAGGING_ALERT",
            title: `🔒 Anti-Ragging Case Reported: ${referenceId}`,
            message: `Confidential incident filed with severity ${severity}. Direct investigation mandated.`,
            link: "/anti-ragging-dashboard"
        }).catch(() => {});
        refreshVault("antiragging:created");

        res.status(201).json({ success: true, caseRecord });
    } catch (err) {
        res.status(500).json({ message: "Failed to create anti-ragging case", error: err.message });
    }
};

exports.updateCaseStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { status, resolutionSummary } = req.body;

        const caseRecord = await AntiRaggingCase.findById(id);
        if (!caseRecord) return res.status(404).json({ message: "Case not found" });

        caseRecord.status = status;
        if (status === "ACTION_TAKEN" || status === "CLOSED") {
            caseRecord.resolvedAt = new Date();
            if (resolutionSummary) caseRecord.resolutionSummary = resolutionSummary;
        }

        await caseRecord.save();

        await AuditLog.create({
            action: "ANTI_RAGGING_STATUS_UPDATED",
            performedBy: { id: req.user.id, name: req.user.name || "Officer", role: req.user.role, email: req.user.email },
            target: { id: caseRecord._id, model: "AntiRaggingCase", identifier: caseRecord.caseNumber },
            details: { newStatus: status }
        });

        refreshVault("antiragging:updated");
        res.json({ success: true, caseRecord });
    } catch (err) {
        res.status(500).json({ message: "Failed to update case status", error: err.message });
    }
};

exports.addInvestigationNote = async (req, res) => {
    try {
        const { id } = req.params;
        const { note, attachments } = req.body;
        if (!note || !note.trim()) return res.status(400).json({ message: "Note text is required." });

        const caseRecord = await AntiRaggingCase.findById(id);
        if (!caseRecord) return res.status(404).json({ message: "Case not found" });

        caseRecord.investigationNotes.push({
            note: note.trim(),
            author: req.user.name || "Anti-Ragging Squad Member",
            authorId: req.user.id,
            authorRole: req.user.role,
            attachments: attachments || [],
            timestamp: new Date()
        });

        await caseRecord.save();
        refreshVault("antiragging:updated");
        res.json({ success: true, notes: caseRecord.investigationNotes });
    } catch (err) {
        res.status(500).json({ message: "Failed to add investigation note", error: err.message });
    }
};

exports.recordActionTaken = async (req, res) => {
    try {
        const { id } = req.params;
        const { actionType, details } = req.body;
        if (!actionType || !details) return res.status(400).json({ message: "Action type and details are required." });

        const caseRecord = await AntiRaggingCase.findById(id);
        if (!caseRecord) return res.status(404).json({ message: "Case not found" });

        caseRecord.actionsTaken.push({
            actionType,
            details: details.trim(),
            decidedBy: req.user.name || "Anti-Ragging Committee",
            decidedById: req.user.id,
            timestamp: new Date()
        });

        await caseRecord.save();
        refreshVault("antiragging:updated");
        res.json({ success: true, actionsTaken: caseRecord.actionsTaken });
    } catch (err) {
        res.status(500).json({ message: "Failed to record action taken", error: err.message });
    }
};

exports.assignCaseOfficer = async (req, res) => {
    try {
        const { id } = req.params;
        const { officerId } = req.body;
        if (!officerId) return res.status(400).json({ message: "Officer ID is required." });

        const { User } = require("../models/User");
        const officer = await User.findById(officerId);
        if (!officer) return res.status(404).json({ message: "Investigation officer not found." });
        if (!officer.isActive || officer.role === "STUDENT" || !hasAntiRaggingAccess(officer)) {
            return res.status(400).json({ message: "Select an active officer with Anti-Ragging clearance." });
        }

        const caseRecord = await AntiRaggingCase.findById(id);
        if (!caseRecord) return res.status(404).json({ message: "Case not found" });

        const previousOfficer = caseRecord.assignedOfficerName || "None";
        caseRecord.assignedOfficer = officer._id;
        caseRecord.assignedOfficerName = officer.name;
        if (caseRecord.status === "CONFIDENTIAL_REPORTED") {
            caseRecord.status = "UNDER_INVESTIGATION";
        }

        caseRecord.actionsTaken.push({
            actionType: "OFFICER_ASSIGNED",
            details: `Investigation assigned to ${officer.name} (${officer.staffRole || officer.designation || officer.role})`,
            decidedBy: req.user.name || "Main Admin",
            decidedById: req.user.id,
            timestamp: new Date()
        });

        await caseRecord.save();

        await AuditLog.create({
            action: "ANTI_RAGGING_OFFICER_ASSIGNED",
            performedBy: { id: req.user.id, name: req.user.name, role: req.user.role, email: req.user.email },
            target: { id: caseRecord._id, model: "AntiRaggingCase", identifier: caseRecord.caseNumber },
            details: { previousOfficer, assignedOfficer: officer.name, officerId: officer._id }
        });

        refreshVault("antiragging:updated");
        res.json({ success: true, caseRecord });
    } catch (err) {
        res.status(500).json({ message: "Failed to assign investigation officer", error: err.message });
    }
};

exports.addEvidence = async (req, res) => {
    try {
        const { id } = req.params;
        const { url, type = "image", name = "Supporting Evidence" } = req.body;
        if (!url) return res.status(400).json({ message: "Evidence URL is required." });

        const caseRecord = await AntiRaggingCase.findById(id);
        if (!caseRecord) return res.status(404).json({ message: "Case not found" });

        caseRecord.evidenceMedia.push({ url, type });
        caseRecord.investigationNotes.push({
            note: `Evidence uploaded: ${name} (${type.toUpperCase()})`,
            author: req.user.name || "Investigator",
            authorId: req.user.id,
            authorRole: req.user.role,
            attachments: [url],
            timestamp: new Date()
        });

        await caseRecord.save();

        await AuditLog.create({
            action: "ANTI_RAGGING_EVIDENCE_UPLOADED",
            performedBy: { id: req.user.id, name: req.user.name, role: req.user.role, email: req.user.email },
            target: { id: caseRecord._id, model: "AntiRaggingCase", identifier: caseRecord.caseNumber },
            details: { evidenceType: type, url }
        });

        refreshVault("antiragging:updated");
        res.json({ success: true, evidenceMedia: caseRecord.evidenceMedia });
    } catch (err) {
        res.status(500).json({ message: "Failed to add evidence", error: err.message });
    }
};

exports.exportCaseReport = async (req, res) => {
    try {
        const { id } = req.params;
        const caseRecord = await AntiRaggingCase.findById(id).populate("assignedOfficer", "name email designation staffRole");
        if (!caseRecord) return res.status(404).json({ message: "Case not found" });

        await AuditLog.create({
            action: "ANTI_RAGGING_REPORT_EXPORTED",
            performedBy: { id: req.user.id, name: req.user.name, role: req.user.role, email: req.user.email },
            target: { id: caseRecord._id, model: "AntiRaggingCase", identifier: caseRecord.caseNumber },
            details: { exportedBy: req.user.email, role: req.user.role }
        });

        const report = {
            institution: "Pune Institute of Computer Technology (PICT)",
            header: "CONFIDENTIAL ANTI-RAGGING SQUAD CASE REPORT",
            statutoryNotice: "STRICTLY CONFIDENTIAL — Access and distribution restricted under UGC Anti-Ragging Regulations.",
            generatedAt: new Date().toISOString(),
            generatedBy: { name: req.user.name, role: req.user.role, email: req.user.email },
            caseNumber: caseRecord.caseNumber,
            referenceId: caseRecord.referenceId || caseRecord.caseNumber,
            title: caseRecord.title,
            description: caseRecord.description,
            severity: caseRecord.severity,
            status: caseRecord.status,
            incidentDate: caseRecord.incidentDate,
            reportedDate: caseRecord.createdAt,
            location: caseRecord.location,
            victimInfo: caseRecord.victimInfo,
            accusedInfo: caseRecord.accusedInfo,
            assignedOfficer: caseRecord.assignedOfficer ? {
                name: caseRecord.assignedOfficer.name,
                designation: caseRecord.assignedOfficer.designation || caseRecord.assignedOfficer.staffRole,
                email: caseRecord.assignedOfficer.email
            } : { name: "Unassigned" },
            investigationNotes: caseRecord.investigationNotes,
            actionsTaken: caseRecord.actionsTaken,
            evidenceMediaCount: caseRecord.evidenceMedia?.length || 0,
            resolutionSummary: caseRecord.resolutionSummary || "Pending resolution",
            resolvedAt: caseRecord.resolvedAt || null
        };

        res.set("Cache-Control", "no-store").json({ success: true, report });
    } catch (err) {
        res.status(500).json({ message: "Failed to export case report", error: err.message });
    }
};

exports.createCaseFromComplaint = async (req, res) => {
    try {
        const Complaint = require("../models/Complaint");
        const { complaintId } = req.params;

        const existingCase = await AntiRaggingCase.findOne({ sourceComplaintId: complaintId }).lean();
        if (existingCase) {
            return res.status(409).json({
                message: "An official Anti-Ragging case already exists for this student report.",
                code: "CASE_ALREADY_EXISTS",
                caseId: existingCase._id,
                referenceId: existingCase.referenceId
            });
        }

        const complaint = await Complaint.findById(complaintId).populate("studentId", "name fullName prn doorNumber mobileNumber").lean();
        if (!complaint) {
            return res.status(404).json({ message: "Source student report not found." });
        }
        if (!complaint.isAntiRagging && complaint.category !== "Anti-Ragging" && complaint.quickCategory !== "ANTI_RAGGING") {
            return res.status(400).json({ message: "Only Anti-Ragging reports can be converted to an Anti-Ragging case." });
        }

        const referenceId = await generateNextReferenceId();
        const caseNumber = referenceId;
        const evidenceMedia = Array.isArray(complaint.media)
            ? complaint.media.map(m => ({ url: m.url, type: m.type === "video" ? "video" : "image" }))
            : [];

        const newCase = await AntiRaggingCase.create({
            caseNumber,
            referenceId,
            title: complaint.title || "Confidential Anti-Ragging Report",
            description: complaint.description || "Converted from confidential student report.",
            location: complaint.doorNumber ? `Room ${complaint.doorNumber}` : "Hostel Campus",
            severity: req.body?.severity || (complaint.priority === "Emergency" ? "CRITICAL_EMERGENCY" : "SERIOUS"),
            status: "CONFIDENTIAL_REPORTED",
            sourceComplaintId: complaint._id,
            victimInfo: {
                isAnonymous: Boolean(complaint.isAnonymous),
                name: complaint.isAnonymous ? "Anonymous" : (complaint.studentId?.fullName || complaint.studentId?.name || "Confidential"),
                prn: complaint.isAnonymous ? "" : (complaint.studentId?.prn || ""),
                roomNumber: complaint.doorNumber || complaint.studentId?.doorNumber || "",
                contactNumber: complaint.isAnonymous ? "" : (complaint.studentId?.mobileNumber || "")
            },
            evidenceMedia,
            investigationNotes: [{
                note: `Case initialized from preserved student report #${String(complaint._id).slice(-6).toUpperCase()}.`,
                author: req.user.name || "Anti-Ragging Officer",
                authorId: req.user.id,
                authorRole: req.user.role,
                isConfidential: true
            }]
        });

        await AuditLog.create({
            action: "ANTI_RAGGING_CASE_CREATED_FROM_REPORT",
            performedBy: { id: req.user.id, name: req.user.name || "Officer", role: req.user.role, email: req.user.email || "" },
            target: { id: newCase._id, model: "AntiRaggingCase", identifier: referenceId },
            details: { sourceComplaintId: complaint._id, referenceId }
        });

        refreshVault("antiragging:created");
        res.status(201).json({ success: true, case: newCase });
    } catch (err) {
        if (err.code === 11000) {
            return res.status(409).json({ message: "An official Anti-Ragging case already exists for this student report.", code: "CASE_ALREADY_EXISTS" });
        }
        res.status(500).json({ message: "Failed to convert report to Anti-Ragging case", error: err.message });
    }
};

