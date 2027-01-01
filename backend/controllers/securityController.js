const SecurityIncident = require("../models/SecurityIncident");
const Complaint = require("../models/Complaint");
const { User } = require("../models/User");
const { broadcastNotification } = require("../services/notificationService");
const { getIO, emitSecurityReportsChanged } = require("../socket");
const { canHandleSecurity: canHandleStudentReports } = require("../services/complaintVisibility");

exports.requireStudentReportHandler = (req, res, next) => {
    if (canHandleStudentReports(req.user)) return next();
    res.status(403).json({ message: "Student reports require Security officer access." });
};

function notifyStudentReportUpdated(report) {
    emitSecurityReportsChanged();
    try {
        getIO().to(`user:${report.studentId}`).emit("security:report-updated");
    } catch (_) {
        // Student pages also load the stored status when reopened.
    }
}

exports.listStudentReports = async (req, res) => {
    try {
        const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
        const limit = 50;
        const filter = { securityDeskIntake: true, isArchived: { $ne: true } };
        const [reports, total] = await Promise.all([
            Complaint.find(filter)
                .select("title description doorNumber studentId createdAt securityAcknowledgedAt media")
                .populate("studentId", "fullName name")
                .populate("securityIncident", "sourceComplaintId incidentNumber status")
                .sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
            Complaint.countDocuments(filter)
        ]);
        res.json({ reports, page, pages: Math.ceil(total / limit) });
    } catch (err) {
        res.status(500).json({ message: "Failed to load student Security reports." });
    }
};

exports.acknowledgeStudentReport = async (req, res) => {
    try {
        const report = await Complaint.findOneAndUpdate({
            _id: req.params.id, securityDeskIntake: true, securityAcknowledgedAt: null
        }, { $set: { securityAcknowledgedAt: new Date(), securityAcknowledgedBy: req.user.id } }, {
            new: true
        }).select("studentId securityAcknowledgedAt") ||
            await Complaint.findOne({ _id: req.params.id, securityDeskIntake: true }).select("studentId securityAcknowledgedAt");
        if (!report) return res.status(404).json({ message: "Student Security report not found." });
        notifyStudentReportUpdated(report);
        res.json({ acknowledgedAt: report.securityAcknowledgedAt });
    } catch (err) {
        res.status(500).json({ message: "Failed to acknowledge the Security report." });
    }
};

exports.openIncidentForReport = async (req, res) => {
    try {
        const report = await Complaint.findOne({ _id: req.params.id, securityDeskIntake: true }).lean();
        if (!report) return res.status(404).json({ message: "Student Security report not found." });
        if (!report.securityAcknowledgedAt) return res.status(409).json({ message: "Acknowledge the report before opening an incident." });
        const sourceComplaintId = report._id;
        const incident = await SecurityIncident.findOneAndUpdate({ sourceComplaintId }, {
            $setOnInsert: {
                sourceComplaintId,
                incidentNumber: `SEC-${sourceComplaintId}`.toUpperCase(),
                title: report.title,
                description: report.description,
                location: report.doorNumber || "Hostel campus",
                reportedBy: { id: report.studentId, role: "STUDENT", name: "Student reporter" },
                assignedTo: req.user.id,
                assignedAt: new Date(),
                status: "INVESTIGATING",
                auditHistory: [{
                    action: "OPENED_FROM_STUDENT_REPORT",
                    actor: req.user.name || "Security officer",
                    actorId: req.user.id
                }]
            }
        }, { upsert: true, new: true, runValidators: true }).catch(err => {
            if (err.code !== 11000) throw err;
            return SecurityIncident.findOne({ sourceComplaintId });
        });
        notifyStudentReportUpdated(report);
        res.json({ incident });
    } catch (err) {
        res.status(500).json({ message: "Failed to open the linked Security incident." });
    }
};

function emitSecurityEvent(eventName, incident) {
    try {
        const io = getIO();
        if (incident.sourceComplaintId) {
            io.to("role:SECURITY").to("dept:SECURITY").emit(eventName);
            return;
        }
        io.to("dept:SECURITY").to("management").emit(eventName, {
            incidentId: String(incident._id),
            incident,
            timestamp: new Date().toISOString()
        });
    } catch (_) {
        // Socket.IO may not be initialized in isolated unit tests
    }
}

exports.getAllIncidents = async (req, res) => {
    try {
        const { status, severity, page = 1, limit = 50 } = req.query;
        const filter = {};

        // If individual security staff, show assigned incidents plus unassigned ones
        if (req.user.role === "STAFF") {
            filter.$or = [
                { assignedTo: req.user.id },
                { assignedTo: null }
            ];
        }

        if (status && status !== "all") filter.status = String(status);
        if (severity && severity !== "all") filter.severity = String(severity);

        const pageNum = Math.max(1, parseInt(page, 10) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
        const skip = (pageNum - 1) * limitNum;
        const incidents = await SecurityIncident.find(filter)
            .populate("assignedTo", "name email staffRole")
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limitNum)
            .lean();

        const total = await SecurityIncident.countDocuments(filter);

        res.json({
            success: true,
            total,
            page: pageNum,
            pages: Math.ceil(total / limitNum),
            incidents
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to fetch security incidents", error: err.message });
    }
};

exports.reportIncident = async (req, res) => {
    try {
        const { title, description, location, severity = "MEDIUM", assignedTo } = req.body;
        if (!title || !location) {
            return res.status(400).json({ message: "Title and location are required." });
        }

        const incidentNumber = `SEC-${Date.now().toString().slice(-6)}`;
        const now = new Date();

        const incident = await SecurityIncident.create({
            incidentNumber,
            title: title.trim(),
            description: description || "",
            location: location.trim(),
            severity,
            status: assignedTo ? "INVESTIGATING" : "REPORTED",
            reportedBy: {
                id: req.user.id,
                name: req.user.name || "Security Officer",
                role: req.user.role
            },
            assignedTo: assignedTo || null,
            assignedAt: assignedTo ? now : null,
            auditHistory: [{
                action: "REPORTED",
                actor: req.user.name || "Staff",
                actorId: req.user.id,
                timestamp: now,
                details: { severity, location }
            }]
        });

        // Broadcast to MAIN_ADMIN, INCHARGE, HEADWARDEN
        broadcastNotification({
            roles: ["MAIN_ADMIN", "INCHARGE", "HEADWARDEN"],
            type: "SECURITY_INCIDENT_REPORTED",
            title: `🚨 Security Alert [${severity}]: ${title}`,
            message: `Location: ${location}. Reported by ${req.user.name || 'Security'}.`,
            link: "/security-dashboard"
        }).catch(() => {});

        emitSecurityEvent("incident:created", incident);
        res.status(201).json({ success: true, incident });
    } catch (err) {
        res.status(500).json({ message: "Failed to report security incident", error: err.message });
    }
};

exports.updateIncidentStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { status, note, resolutionSummary } = req.body;

        const incident = await SecurityIncident.findById(id);
        if (!incident) return res.status(404).json({ message: "Security incident not found" });
        if (incident.sourceComplaintId && !canHandleStudentReports(req.user)) {
            return res.status(403).json({ message: "Only a Security officer may update a student report's incident." });
        }

        const now = new Date();
        const prevStatus = incident.status;
        incident.status = status;

        if (status === "RESOLVED" || status === "CLOSED") {
            incident.resolvedAt = now;
            if (resolutionSummary) incident.resolutionSummary = resolutionSummary;
        }

        if (note) {
            incident.notes.push({
                note: note.trim(),
                addedBy: req.user.id,
                addedByName: req.user.name || "Security Officer",
                addedAt: now
            });
        }

        incident.auditHistory.push({
            action: `STATUS_CHANGED_${status}`,
            actor: req.user.name || "Staff",
            actorId: req.user.id,
            timestamp: now,
            details: { previousStatus: prevStatus, newStatus: status, note }
        });

        await incident.save();

        emitSecurityEvent("incident:updated", incident);
        if (incident.sourceComplaintId) {
            if (status === "ESCALATED" && prevStatus !== "ESCALATED") {
                await broadcastNotification({
                    roles: ["WARDEN"],
                    category: "SECURITY",
                    type: "SECURITY_INCIDENT_ESCALATED",
                    title: `Security incident ${incident.incidentNumber} escalated`,
                    message: "A Security officer escalated a student report for Warden attention.",
                    entityId: String(incident.sourceComplaintId),
                    link: "/admin-dashboard"
                });
            }
            notifyStudentReportUpdated({ studentId: incident.reportedBy.id });
        }
        res.json({ success: true, incident });
    } catch (err) {
        res.status(500).json({ message: "Failed to update incident status", error: err.message });
    }
};

exports.addIncidentNote = async (req, res) => {
    try {
        const { id } = req.params;
        const { note, attachments } = req.body;
        if (!note || !note.trim()) return res.status(400).json({ message: "Note text is required." });

        const incident = await SecurityIncident.findById(id);
        if (!incident) return res.status(404).json({ message: "Security incident not found" });
        if (incident.sourceComplaintId && !canHandleStudentReports(req.user)) {
            return res.status(403).json({ message: "Only a Security officer may add notes to a student report's incident." });
        }

        const now = new Date();
        incident.notes.push({
            note: note.trim(),
            addedBy: req.user.id,
            addedByName: req.user.name || "Security Officer",
            attachments: attachments || [],
            addedAt: now
        });

        await incident.save();
        res.json({ success: true, notes: incident.notes });
    } catch (err) {
        res.status(500).json({ message: "Failed to add incident note", error: err.message });
    }
};

