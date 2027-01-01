const mongoose = require("mongoose");
const Incident = require("../models/Incident");
const Complaint = require("../models/Complaint");
const ComplaintEvent = require("../models/ComplaintEvent");
const { User } = require("../models/User");
const { emitIncidentCreated, emitIncidentUpdated, emitComplaintStatusUpdated, emitServiceHeatmapUpdate } = require("../socket");
const logger = require("../utils/logger");
const { getMongoTopologyStatus } = require("../utils/mongoTopology");

// POST /api/incidents
// Warden: Manually create a shared incident for selected complaints/rooms
exports.createIncident = async (req, res) => {
    try {
        const { serviceType, title, description, complaintIds = [], affectedRooms = [] } = req.body;

        if (!serviceType || !["WATER", "ELECTRICITY"].includes(serviceType)) {
            return res.status(400).json({ message: "serviceType must be WATER or ELECTRICITY" });
        }
        if (!title) {
            return res.status(400).json({ message: "title is required" });
        }

        const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
        const randomCode = Math.floor(100 + Math.random() * 900);
        const incidentNumber = `INC-${serviceType.slice(0, 3)}-${dateStr}-${randomCode}`;

        // Fetch complaints to link
        const complaints = await Complaint.find({ _id: { $in: complaintIds } });
        const rooms = new Set(affectedRooms);
        complaints.forEach(c => {
            if (c.doorNumber && c.doorNumber !== "N/A") rooms.add(c.doorNumber);
        });

        const incident = new Incident({
            incidentNumber,
            serviceType,
            serviceCategory: serviceType === "WATER" ? "NO_WATER_SUPPLY" : "NO_ELECTRICITY",
            title,
            description: description || `Manually created shared incident for ${serviceType.toLowerCase()}`,
            status: "CONFIRMED",
            confirmedAt: new Date(),
            affectedRooms: Array.from(rooms),
            linkedComplaints: complaints.map(c => c._id),
            statusHistory: [{
                status: "CONFIRMED",
                timestamp: new Date(),
                actor: req.user?.role || "Warden",
                note: `Incident manually created by ${req.user?.role || "Warden"}`
            }]
        });

        await incident.save();

        if (complaints.length > 0) {
            await Complaint.updateMany(
                { _id: { $in: complaints.map(c => c._id) } },
                { $set: { incidentId: incident._id } }
            );
        }

        const populated = await Incident.findById(incident._id)
            .populate("linkedComplaints")
            .populate("assignedTo", "name email");

        if (emitIncidentCreated) emitIncidentCreated(populated);
        emitServiceHeatmapUpdate({ service: serviceType });

        res.status(201).json({ message: "Shared incident created successfully", incident: populated });
    } catch (err) {
        logger.error("createIncident error:", err);
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// GET /api/incidents
exports.getAllIncidents = async (req, res) => {
    try {
        const { serviceType, status } = req.query;
        const filter = {};
        if (serviceType) filter.serviceType = String(serviceType);
        if (status) filter.status = String(status);

        const incidents = await Incident.find(filter)
            .populate({
                path: "linkedComplaints",
                select: "title description category status doorNumber createdAt studentId",
                populate: { path: "studentId", select: "name fullName prn doorNumber" }
            })
            .populate("assignedTo", "name email role")
            .sort({ createdAt: -1 });

        res.json(incidents);
    } catch (err) {
        logger.error("getAllIncidents error:", err);
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// GET /api/incidents/:id
exports.getIncidentById = async (req, res) => {
    try {
        const { id } = req.params;
        const incident = await Incident.findById(id)
            .populate({
                path: "linkedComplaints",
                populate: { path: "studentId", select: "name fullName prn doorNumber" }
            })
            .populate("assignedTo", "name email role");

        if (!incident) return res.status(404).json({ message: "Incident not found" });

        res.json(incident);
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// PUT /api/incidents/:id/confirm
// Warden confirms a proposed shared incident
exports.confirmIncident = async (req, res) => {
    try {
        const { id } = req.params;
        const now = new Date();
        const populated = await Incident.findOneAndUpdate({ _id: id, status: "PROPOSED" }, {
            $set: { status: "CONFIRMED", confirmedAt: now },
            $push: { statusHistory: {
                status: "CONFIRMED",
                timestamp: now,
                actor: req.user?.role || "Warden",
                note: "Proposed shared incident confirmed by warden"
            } }
        }, { returnDocument: "after" })
            .populate("linkedComplaints")
            .populate("assignedTo", "name email");

        if (!populated) {
            const current = await Incident.findById(id).select("status");
            if (!current) return res.status(404).json({ message: "Incident not found" });
            return res.status(400).json({ message: `Cannot confirm incident with status ${current.status}` });
        }

        emitIncidentUpdated(populated);
        emitServiceHeatmapUpdate({ service: populated.serviceType });

        res.json({ message: "Incident confirmed successfully", incident: populated });
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// PUT /api/incidents/:id/reject
// Warden rejects a proposed shared incident (unlinks complaints, keeps complaints intact)
exports.rejectIncident = async (req, res) => {
    try {
        const { id } = req.params;
        const now = new Date();
        const applyRejection = async (session = null) => {
            const rejected = await Incident.findOneAndUpdate({ _id: id, status: "PROPOSED" }, {
                $set: { status: "REJECTED", linkedComplaints: [], affectedRooms: [] },
                $push: { statusHistory: {
                    status: "REJECTED",
                    timestamp: now,
                    actor: req.user?.role || "Warden",
                    note: "Proposed grouping rejected by warden. Individual complaints unlinked and retained."
                } }
            }, { returnDocument: "after", session });

            if (rejected) await Complaint.updateMany({ incidentId: rejected._id }, { $set: { incidentId: null } }, { session });
            return rejected;
        };

        const { supportsTransactions } = await getMongoTopologyStatus();
        const incident = supportsTransactions
            ? await mongoose.connection.transaction(applyRejection)
            : await applyRejection();
        if (!incident) {
            const current = await Incident.findById(id).select("status");
            if (!current) return res.status(404).json({ message: "Incident not found" });
            return res.status(409).json({ message: `Cannot reject incident with status ${current.status}` });
        }

        emitIncidentUpdated(incident);
        emitServiceHeatmapUpdate({ service: incident.serviceType });

        res.json({ message: "Incident rejected. Linked complaints remain intact.", incident });
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// PUT /api/incidents/:id/status
exports.updateIncidentStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { status, note, restorationDetails } = req.body;

        const allowed = ["CONFIRMED", "IN_PROGRESS", "RESTORATION_REPORTED"];
        if (!allowed.includes(status)) {
            return res.status(400).json({ message: `Status must be one of: ${allowed.join(", ")}` });
        }

        const incident = await Incident.findById(id);
        if (!incident) return res.status(404).json({ message: "Incident not found" });

        const now = new Date();
        incident.status = status;
        incident.statusHistory.push({
            status,
            timestamp: now,
            actor: req.user?.role || "Warden",
            note: note || restorationDetails || `Incident status updated to ${status}`
        });

        await incident.save();

        const populated = await Incident.findById(id)
            .populate("linkedComplaints")
            .populate("assignedTo", "name email");

        emitIncidentUpdated(populated);
        emitServiceHeatmapUpdate({ service: incident.serviceType });

        res.json({ message: "Incident status updated successfully", incident: populated });
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// PUT /api/incidents/:id/assign
exports.assignIncident = async (req, res) => {
    try {
        const { id } = req.params;
        const { staffId, assignedTo, assignedTeam, note, notes } = req.body;

        const incident = await Incident.findById(id);
        if (!incident) return res.status(404).json({ message: "Incident not found" });

        let assigneeLabel = assignedTeam || assignedTo || "Maintenance Team";
        const candidateId = staffId || (mongoose.Types.ObjectId.isValid(assignedTo) ? assignedTo : null);

        if (candidateId && mongoose.Types.ObjectId.isValid(candidateId)) {
            const staff = await User.findById(candidateId);
            if (staff) {
                incident.assignedTo = staff._id;
                assigneeLabel = staff.name;
            }
        }

        const now = new Date();
        incident.status = "IN_PROGRESS";
        incident.statusHistory.push({
            status: "IN_PROGRESS",
            timestamp: now,
            actor: req.user?.role || "Warden",
            note: note || notes || `Assigned to ${assigneeLabel}`
        });

        await incident.save();

        const populated = await Incident.findById(id)
            .populate("linkedComplaints")
            .populate("assignedTo", "name email");

        emitIncidentUpdated(populated);

        res.json({ message: "Incident assigned successfully", incident: populated });
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// PUT /api/incidents/:id/unlink-complaint
// Unlink a single complaint that was mistakenly grouped
exports.unlinkComplaint = async (req, res) => {
    try {
        const { id } = req.params;
        const { complaintId } = req.body;

        if (!complaintId) return res.status(400).json({ message: "complaintId is required" });

        const complaint = await Complaint.findById(complaintId);
        if (!complaint) return res.status(404).json({ message: "Complaint not found" });

        complaint.incidentId = null;
        await complaint.save();

        const incident = await Incident.findById(id);
        if (!incident) return res.status(404).json({ message: "Incident not found" });

        incident.linkedComplaints = incident.linkedComplaints.filter(c => String(c) !== String(complaintId));

        // Recalculate affected rooms from remaining linked complaints
        const remaining = await Complaint.find({ _id: { $in: incident.linkedComplaints } });
        incident.affectedRooms = Array.from(new Set(remaining.map(r => r.doorNumber).filter(Boolean)));

        incident.statusHistory.push({
            status: incident.status,
            timestamp: new Date(),
            actor: req.user?.role || "Warden",
            note: `Unlinked complaint ${complaintId} (Room ${complaint.doorNumber}) from incident.`
        });

        await incident.save();

        const populated = await Incident.findById(id)
            .populate("linkedComplaints")
            .populate("assignedTo", "name email");

        emitIncidentUpdated(populated);

        res.json({ message: "Complaint unlinked successfully", incident: populated });
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// POST /api/incidents/:id/resolve
// Requires review decisions on linked unresolved complaints
exports.resolveIncident = async (req, res) => {
    try {
        const { id } = req.params;
        const { resolutionNote, resolutionSummary, complaintDecisions = [] } = req.body;
        if (!Array.isArray(complaintDecisions)) return res.status(400).json({ message: "Complaint decisions must be an array." });
        const decisionMap = new Map(complaintDecisions.filter(Boolean).map(decision => [String(decision.complaintId), decision]));
        const effectiveNote = resolutionSummary || resolutionNote || "Service restored and verified.";
        const actor = { id: req.user?.id, name: req.user?.name || "Warden", role: req.user?.role || "WARDEN" };

        const closeIncident = async (session = null) => {
            const incident = await Incident.findById(id).session(session).populate("linkedComplaints");
            if (!incident) throw Object.assign(new Error("Incident not found"), { statusCode: 404 });
            if (incident.status === "RESOLVED") return { changed: [], alreadyClosed: true };
            if (!["CONFIRMED", "IN_PROGRESS", "RESTORATION_REPORTED"].includes(incident.status)) {
                throw Object.assign(new Error("Confirm the incident before closing it."), { statusCode: 409 });
            }
            const unresolved = incident.linkedComplaints.filter(complaint => complaint.status !== "Resolved");
            const getDecision = complaint => decisionMap.get(String(complaint._id));
            const getAction = complaint => getDecision(complaint)?.action || getDecision(complaint)?.decision;
            if (unresolved.some(complaint => !["RESOLVE", "KEEP_OPEN"].includes(getAction(complaint)))) {
                throw Object.assign(new Error("Choose Resolve or Keep Open for every unresolved report."), { statusCode: 400 });
            }

            const changed = [];
            const detached = new Set();
            const now = new Date();
            for (const complaint of unresolved) {
                const decision = getDecision(complaint);
                const keepOpen = getAction(complaint) === "KEEP_OPEN";
                const previousState = { status: complaint.status, lifecycleState: complaint.lifecycleState };
                const note = keepOpen
                    ? decision.note || "Kept open for independent follow-up after incident closure."
                    : `Shared incident ${incident.incidentNumber}: ${effectiveNote}`;
                if (keepOpen) {
                    complaint.incidentId = null;
                    detached.add(String(complaint._id));
                } else {
                    complaint.status = "Resolved";
                    complaint.lifecycleState = "AWAITING_STUDENT_CONFIRMATION";
                    complaint.resolvedAt = now;
                    complaint.resolutionNote = note;
                }
                complaint.statusHistory.push({ status: complaint.status, timestamp: now, actor: actor.name, note });
                await complaint.save({ session });
                if (!keepOpen) {
                    const event = new ComplaintEvent({
                        complaintId: complaint._id, eventType: "WORK_COMPLETED", actor, previousState,
                        newState: { status: complaint.status, lifecycleState: complaint.lifecycleState, resolvedAt: now }, note
                    });
                    await event.save({ session });
                }
                changed.push(complaint);
            }

            incident.linkedComplaints = incident.linkedComplaints
                .filter(complaint => !detached.has(String(complaint._id)))
                .map(complaint => complaint._id);
            incident.status = "RESOLVED";
            incident.resolvedAt = now;
            incident.resolutionNote = effectiveNote;
            incident.statusHistory.push({ status: "RESOLVED", timestamp: now, actor: actor.name, note: effectiveNote });
            await incident.save({ session });
            return { changed, alreadyClosed: false };
        };

        let result;
        if ((await getMongoTopologyStatus()).supportsTransactions) {
            const session = await mongoose.startSession();
            try {
                result = await session.withTransaction(() => closeIncident(session));
            } finally {
                await session.endSession();
            }
        } else {
            result = await closeIncident();
        }

        const populated = await Incident.findById(id)
            .populate("linkedComplaints")
            .populate("assignedTo", "name email");
        if (!result.alreadyClosed) {
            result.changed.forEach(emitComplaintStatusUpdated);
            emitIncidentUpdated(populated);
            emitServiceHeatmapUpdate({ service: populated.serviceType });
        }

        res.json({ message: "Incident resolved successfully", incident: populated });
    } catch (err) {
        logger.error("resolveIncident error:", err);
        res.status(err.statusCode || 500).json({ message: err.statusCode ? err.message : "Server error" });
    }
};
