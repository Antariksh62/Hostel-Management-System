const SecurityIncident = require("../models/SecurityIncident");
const { User } = require("../models/User");
const { broadcastNotification } = require("../services/notificationService");
const { getIO } = require("../socket");

function emitSecurityEvent(eventName, incident) {
    try {
        const io = getIO();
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

