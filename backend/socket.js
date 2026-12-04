const { Server } = require("socket.io");
const jwt = require("jsonwebtoken");
const logger = require("./utils/logger");
const SocketOutbox = require("./models/SocketOutbox");

let io = null;

const MANAGEMENT_ROLES = ["WARDEN", "HEADWARDEN", "INCHARGE", "MAIN_ADMIN"];

const initSocket = (server) => {
    const defaultOrigins = ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:3000"];
    const envOrigins = (process.env.ALLOWED_ORIGINS || process.env.CLIENT_URL || "")
        .split(",")
        .map(s => s.trim())
        .filter(Boolean);
    const allowedOrigins = envOrigins.length > 0 ? Array.from(new Set([...envOrigins, ...defaultOrigins])) : defaultOrigins;

    io = new Server(server, {
        cors: {
            origin: allowedOrigins,
            credentials: true
        }
    });

    // JWT Authentication middleware for socket connections with live account status checks
    io.use(async (socket, next) => {
        const token =
            socket.handshake.auth?.token ||
            socket.handshake.headers?.authorization?.replace("Bearer ", "");

        if (!token) {
            return next(new Error("Authentication error: No token provided"));
        }

        try {
            const decoded = jwt.verify(token, process.env.JWT_SECRET);
            if (decoded.token_type && decoded.token_type !== "access") {
                return next(new Error("Authentication error: Access token required"));
            }
            const { User } = require("./models/User");
            const liveUser = await User.findById(decoded.id, "isActive role name email isHostelResident hostelAdmissionStatus tokenInvalidBefore").lean();
            if (!liveUser || liveUser.isActive === false) {
                return next(new Error("Authentication error: Account deactivated or not found"));
            }
            if (liveUser.tokenInvalidBefore && decoded.iat && (decoded.iat * 1000) < new Date(liveUser.tokenInvalidBefore).getTime()) {
                return next(new Error("Authentication error: Session revoked"));
            }

            // For students, verify roster admission status & check-out state
            if (liveUser.role === "STUDENT") {
                if (liveUser.hostelAdmissionStatus === "CHECKED_OUT" || liveUser.hostelAdmissionStatus === "REVOKED" || liveUser.hostelAdmissionStatus === "EXPIRED") {
                    return next(new Error("Authentication error: Hostel residency ended or checked out"));
                }
                const StudentRoster = require("./models/StudentRoster");
                let email = decoded.email?.toLowerCase();
                if (!email && liveUser.email) email = liveUser.email.toLowerCase();
                const isHostelResident = Boolean(liveUser.isHostelResident);
                if (isHostelResident && email) {
                    const roster = await StudentRoster.findOne({ email }, "admissionStatus");
                    if (!roster || roster.admissionStatus === "REVOKED" || roster.admissionStatus === "REJECTED") {
                        return next(new Error("Authentication error: Eligibility revoked"));
                    }
                }
            }

            socket.user = {
                id: decoded.id,
                role: liveUser.role || decoded.role,
                email: decoded.email
            };
            next();
        } catch (err) {
            return next(new Error("Authentication error: Invalid token"));
        }
    });

    io.on("connection", async (socket) => {
        const { id, role } = socket.user;
        logger.info(`🔌 Socket connected: ${socket.id} (User: ${id}, Role: ${role})`);

        // Join personal user room
        socket.join(`user:${id}`);

        // Join role-specific room
        if (role) {
            socket.join(`role:${role}`);
        }

        // Join management/wardens room
        if (MANAGEMENT_ROLES.includes(role)) {
            socket.join("wardens");
            socket.join("management");
        }

        // Join department-specific rooms
        try {
            const { User } = require("./models/User");
            const Department = require("./models/Department");
            const liveUser = await User.findById(id, "role departmentId authorizedDepartments dashboardPermissions grantedPermissions revokedPermissions").lean();

            if (liveUser) {
                if (liveUser.departmentId) {
                    socket.join(`dept:${liveUser.departmentId}`);
                    const d = await Department.findById(liveUser.departmentId, "code").lean();
                    if (d && d.code) socket.join(`dept:${d.code}`);
                }

                if (Array.isArray(liveUser.authorizedDepartments)) {
                    for (const authDeptId of liveUser.authorizedDepartments) {
                        socket.join(`dept:${authDeptId}`);
                    }
                }

                const isRevokedAR = Array.isArray(liveUser.revokedPermissions) && liveUser.revokedPermissions.includes("ANTIRAGGING:VIEW");
                if (Array.isArray(liveUser.dashboardPermissions)) {
                    for (const perm of liveUser.dashboardPermissions) {
                        if (perm.toUpperCase() === "ANTI_RAGGING") {
                            if (!isRevokedAR) socket.join("clearance:ANTI_RAGGING");
                        } else {
                            socket.join(`dept:${perm.toUpperCase()}`);
                        }
                    }
                }
                if (!isRevokedAR && (liveUser.role === "ANTI_RAGGING" || (Array.isArray(liveUser.grantedPermissions) && liveUser.grantedPermissions.includes("ANTIRAGGING:VIEW")))) {
                    socket.join("clearance:ANTI_RAGGING");
                }
            }
        } catch (err) {
            logger.error(`Error joining department rooms for user ${id}: ${err.message}`);
        }

        socket.on("disconnect", (reason) => {
            logger.info(`🔌 Socket disconnected: ${socket.id} (Reason: ${reason})`);
        });
    });

    return io;
};

const getIO = () => {
    if (!io) {
        throw new Error("Socket.io has not been initialized!");
    }
    return io;
};

const getEntityId = (entity) => {
    if (!entity) return null;
    if (typeof entity === "string") return entity;
    if (entity._id) return String(entity._id);
    if (entity.id) return String(entity.id);
    return String(entity);
};

const sanitizeComplaintForSocket = (complaint) => {
    if (!complaint) return null;
    const obj = complaint.toObject ? complaint.toObject() : JSON.parse(JSON.stringify(complaint));
    if (obj.studentId && typeof obj.studentId === "object") {
        delete obj.studentId.password;
        delete obj.studentId.otp;
        delete obj.studentId.tempToken;
        delete obj.studentId.parentMobile;
    }
    if (obj.assignedTo && typeof obj.assignedTo === "object") {
        delete obj.assignedTo.password;
        delete obj.assignedTo.otp;
    }
    return obj;
};

const generateEventId = (prefix, id, status, version) => {
    const v = version !== undefined && version !== null ? `v${version}` : "v0";
    const s = status ? `_${String(status).replace(/\s+/g, "_")}` : "";
    const rand = Math.random().toString(36).substring(2, 8);
    return `evt_${prefix}_${id}${s}_${v}_${Date.now()}_${rand}`;
};

/**
 * Persist event to MongoDB persistent outbox and emit to targeted Socket.IO rooms.
 *
 * NOTE ON DELIVERY SEMANTICS:
 * status: "DELIVERED" signifies that the event was successfully dispatched to the
 * local Socket.IO server engine for immediate broadcast to connected sockets.
 * It does NOT guarantee client-side recipient application acknowledgement (ACK).
 * REST API and React Query cache reconciliation remain the authoritative ground truth:
 * clients automatically refetch fresh state via queryClient.invalidateQueries() upon
 * WebSocket reconnect or network recovery, preventing permanently stale views.
 */
const recordAndEmit = async (eventType, rooms, payload) => {
    const targetRooms = Array.isArray(rooms) ? Array.from(new Set(rooms)) : [rooms];

    if (!payload.eventId) {
        payload.eventId = generateEventId(
            eventType.replace(/[^a-zA-Z0-9]/g, "_"),
            payload.complaintId || payload.incidentId || "msg",
            payload.status,
            payload.version
        );
    }
    if (!payload.timestamp) {
        payload.timestamp = new Date().toISOString();
    }

    let outboxEntry = null;
    try {
        outboxEntry = await SocketOutbox.create({
            eventId: payload.eventId,
            eventType,
            rooms: targetRooms,
            payload,
            status: "PENDING",
            attempts: 1,
            lastAttemptAt: new Date()
        });
    } catch (err) {
        logger.warn(`[Socket Outbox] Error creating outbox entry: ${err.message}`);
    }

    if (io) {
        try {
            io.to(targetRooms).emit(eventType, payload);
            if (outboxEntry) {
                await SocketOutbox.findByIdAndUpdate(outboxEntry._id, {
                    status: "DELIVERED",
                    deliveredAt: new Date()
                }).catch(() => { });
            }
        } catch (emitErr) {
            logger.error(`[Socket Outbox] Error during socket emit for ${payload.eventId}: ${emitErr.message}`);
            if (outboxEntry) {
                await SocketOutbox.findByIdAndUpdate(outboxEntry._id, {
                    status: "PENDING",
                    error: emitErr.message
                }).catch(() => { });
            }
        }
    } else {
        logger.warn(`[Socket Outbox] Socket.IO not initialized. Event ${payload.eventId} queued in outbox.`);
    }
};

/**
 * Startup recovery: drain and re-emit any PENDING outbox events created in the last 15 minutes.
 */
const recoverPendingOutbox = async () => {
    if (!io) {
        logger.warn("[Socket Outbox Recovery] Cannot recover outbox: Socket.IO is not initialized.");
        return 0;
    }
    try {
        const cutoff = new Date(Date.now() - 15 * 60 * 1000);
        const pendingEvents = await SocketOutbox.find({
            status: "PENDING",
            createdAt: { $gte: cutoff }
        }).sort({ createdAt: 1 }).limit(100);

        if (pendingEvents.length === 0) {
            return 0;
        }

        logger.info(`[Socket Outbox Recovery] Draining ${pendingEvents.length} pending outbox events...`);
        let recoveredCount = 0;

        for (const item of pendingEvents) {
            if (item.attempts >= 5) {
                await SocketOutbox.findByIdAndUpdate(item._id, {
                    status: "FAILED",
                    error: "Max retry attempts exceeded"
                }).catch(() => { });
                continue;
            }

            try {
                io.to(item.rooms).emit(item.eventType, item.payload);
                await SocketOutbox.findByIdAndUpdate(item._id, {
                    status: "DELIVERED",
                    deliveredAt: new Date(),
                    $inc: { attempts: 1 },
                    lastAttemptAt: new Date()
                }).catch(() => { });
                recoveredCount++;
            } catch (err) {
                await SocketOutbox.findByIdAndUpdate(item._id, {
                    $inc: { attempts: 1 },
                    lastAttemptAt: new Date(),
                    error: err.message
                }).catch(() => { });
            }
        }

        logger.info(`[Socket Outbox Recovery] Successfully drained ${recoveredCount} pending events.`);
        return recoveredCount;
    } catch (err) {
        logger.error(`[Socket Outbox Recovery] Error draining outbox: ${err.message}`);
        return 0;
    }
};

/**
 * Force disconnect any active socket connections for a deactivated or revoked user.
 */
const disconnectUserSockets = (userId) => {
    if (!io) return 0;
    const targetId = String(userId);
    let count = 0;
    for (const [id, socket] of io.of("/").sockets) {
        if (socket.user && (String(socket.user.id) === targetId || String(socket.user._id) === targetId)) {
            socket.disconnect(true);
            count++;
        }
    }
    if (count > 0) {
        logger.info(`[Socket] Evicted ${count} active socket connection(s) for user ${targetId}`);
    }
    return count;
};

/**
 * Remove a user from a specific socket room.
 */
const removeUserFromRoom = (userId, room) => {
    if (!io) return 0;
    const targetId = String(userId);
    let count = 0;
    for (const [id, socket] of io.of("/").sockets) {
        if (socket.user && String(socket.user.id) === targetId) {
            socket.leave(room);
            count++;
        }
    }
    return count;
};

// Helper event emitters with strict authorization scope
const emitComplaintCreated = (complaint) => {
    const cid = getEntityId(complaint._id || complaint.id);
    const complaintObj = sanitizeComplaintForSocket(complaint);
    const version = complaint.version !== undefined ? complaint.version : (complaint.__v !== undefined ? complaint.__v : 0);
    const eventId = generateEventId("complaint_created", cid, "Submitted", version);

    const payload = {
        eventId,
        version,
        timestamp: new Date().toISOString(),
        complaintId: cid,
        complaint: complaintObj
    };
    const studentIdStr = getEntityId(complaint.studentId);

    const cat = complaint.quickCategory || complaint.category;
    const isWifi = cat === "WIFI_NOT_WORKING" || cat === "Internet";
    const isAntiRagging = complaint.isAntiRagging || complaint.isConfidential || (cat && cat.match(/ragging/i));

    const rooms = [];
    if (studentIdStr) rooms.push(`user:${studentIdStr}`);

    if (isAntiRagging) {
        // Strict privacy: Anti-Ragging emitted ONLY to authorized committee and Main Admin
        rooms.push("role:MAIN_ADMIN");
        rooms.push("clearance:ANTI_RAGGING");
    } else {
        if (isWifi) {
            rooms.push("role:WIFI_INCHARGE");
        }
        rooms.push("wardens");
        rooms.push("role:MAIN_ADMIN");
        if (complaint.departmentId) {
            const deptId = getEntityId(complaint.departmentId);
            rooms.push(`dept:${deptId}`);
            if (complaint.departmentId.code) {
                rooms.push(`dept:${complaint.departmentId.code}`);
            }
        }
    }

    recordAndEmit("complaint:created", rooms, payload).catch(err => {
        logger.error(`Error in emitComplaintCreated: ${err.message}`);
    });
};

const emitComplaintStatusUpdated = (complaint) => {
    const cid = getEntityId(complaint._id || complaint.id);
    const complaintObj = sanitizeComplaintForSocket(complaint);
    const version = complaint.version !== undefined ? complaint.version : (complaint.__v !== undefined ? complaint.__v : 0);
    const eventId = generateEventId("complaint_status", cid, complaint.status, version);

    const payload = {
        eventId,
        version,
        timestamp: new Date().toISOString(),
        complaintId: cid,
        status: complaint.status,
        complaint: complaintObj
    };
    const studentIdStr = getEntityId(complaint.studentId);
    const assignedStaffId = getEntityId(complaint.assignedTo);

    const cat = complaint.quickCategory || complaint.category;
    const isWifi = cat === "WIFI_NOT_WORKING" || cat === "Internet";
    const isAntiRagging = complaint.isAntiRagging || complaint.isConfidential || (cat && cat.match(/ragging/i));

    const rooms = [];
    if (studentIdStr) rooms.push(`user:${studentIdStr}`);
    if (assignedStaffId) rooms.push(`user:${assignedStaffId}`);

    if (isAntiRagging) {
        rooms.push("role:MAIN_ADMIN");
        rooms.push("clearance:ANTI_RAGGING");
    } else {
        if (isWifi) {
            rooms.push("role:WIFI_INCHARGE");
        }
        rooms.push("wardens");
        rooms.push("role:MAIN_ADMIN");
        if (complaint.departmentId) {
            const deptId = getEntityId(complaint.departmentId);
            rooms.push(`dept:${deptId}`);
            if (complaint.departmentId.code) {
                rooms.push(`dept:${complaint.departmentId.code}`);
            }
        }
    }

    recordAndEmit("complaint:status-updated", rooms, payload).catch(err => {
        logger.error(`Error in emitComplaintStatusUpdated: ${err.message}`);
    });
};

const emitComplaintAssigned = (complaint) => {
    const cid = getEntityId(complaint._id || complaint.id);
    const complaintObj = sanitizeComplaintForSocket(complaint);
    const version = complaint.version !== undefined ? complaint.version : (complaint.__v !== undefined ? complaint.__v : 0);
    const eventId = generateEventId("complaint_assigned", cid, complaint.status, version);

    const payload = {
        eventId,
        version,
        timestamp: new Date().toISOString(),
        complaintId: cid,
        assignedTo: complaint.assignedTo,
        status: complaint.status,
        complaint: complaintObj
    };
    const studentIdStr = getEntityId(complaint.studentId);
    const assignedStaffId = getEntityId(complaint.assignedTo);

    const cat = complaint.quickCategory || complaint.category;
    const isWifi = cat === "WIFI_NOT_WORKING" || cat === "Internet";
    const isAntiRagging = complaint.isAntiRagging || complaint.isConfidential || (cat && cat.match(/ragging/i));

    const rooms = [];
    if (studentIdStr) rooms.push(`user:${studentIdStr}`);
    if (assignedStaffId) rooms.push(`user:${assignedStaffId}`);

    if (isAntiRagging) {
        rooms.push("role:MAIN_ADMIN");
        rooms.push("clearance:ANTI_RAGGING");
    } else {
        if (isWifi) {
            rooms.push("role:WIFI_INCHARGE");
        }
        rooms.push("wardens");
        rooms.push("role:MAIN_ADMIN");
        if (complaint.departmentId) {
            const deptId = getEntityId(complaint.departmentId);
            rooms.push(`dept:${deptId}`);
            if (complaint.departmentId.code) {
                rooms.push(`dept:${complaint.departmentId.code}`);
            }
        }
    }

    recordAndEmit("complaint:assigned", rooms, payload).catch(err => {
        logger.error(`Error in emitComplaintAssigned: ${err.message}`);
    });
};

const emitComplaintDeleted = (complaintId, studentId = null) => {
    const cid = getEntityId(complaintId);
    const eventId = generateEventId("complaint_deleted", cid, "Deleted", 0);
    const payload = {
        eventId,
        version: 0,
        timestamp: new Date().toISOString(),
        complaintId: cid
    };
    const rooms = ["wardens", "role:WIFI_INCHARGE", "role:MAIN_ADMIN"];
    const studentIdStr = getEntityId(studentId);
    if (studentIdStr) rooms.push(`user:${studentIdStr}`);

    recordAndEmit("complaint:deleted", rooms, payload).catch(err => {
        logger.error(`Error in emitComplaintDeleted: ${err.message}`);
    });
};

// ─── Shared Incident Emitters ────────────────────────────────────────────────
const emitIncidentCreated = (incident) => {
    const iid = getEntityId(incident._id || incident.id);
    const eventId = generateEventId("incident_created", iid, incident.status || "Created", incident.__v || 0);
    const payload = {
        eventId,
        version: incident.__v || 0,
        timestamp: new Date().toISOString(),
        incidentId: iid,
        incident: incident.toObject ? incident.toObject() : incident
    };
    recordAndEmit("incident:created", ["wardens"], payload).catch(err => {
        logger.error(`Error in emitIncidentCreated: ${err.message}`);
    });
};

const emitIncidentUpdated = (incident) => {
    const iid = getEntityId(incident._id || incident.id);
    const eventId = generateEventId("incident_updated", iid, incident.status || "Updated", incident.__v || 0);
    const payload = {
        eventId,
        version: incident.__v || 0,
        timestamp: new Date().toISOString(),
        incidentId: iid,
        incident: incident.toObject ? incident.toObject() : incident
    };
    recordAndEmit("incident:updated", ["wardens"], payload).catch(err => {
        logger.error(`Error in emitIncidentUpdated: ${err.message}`);
    });
};

const emitServiceHeatmapUpdate = (delta) => {
    const cat = delta?.quickCategory || delta?.category;
    const isWifi = cat === "WIFI_NOT_WORKING" || cat === "Internet";
    const rooms = isWifi ? ["role:WIFI_INCHARGE"] : ["wardens"];
    const eventId = generateEventId("heatmap_update", "delta", "Update", 0);
    const payload = {
        eventId,
        timestamp: new Date().toISOString(),
        ...delta
    };
    recordAndEmit("service:heatmap-update", rooms, payload).catch(err => {
        logger.error(`Error in emitServiceHeatmapUpdate: ${err.message}`);
    });
};

const getSocketDiagnostics = async () => {
    const isInit = Boolean(io);
    let connectedClients = 0;
    let roomCount = 0;
    if (isInit) {
        try {
            connectedClients = io.sockets?.sockets?.size || io.engine?.clientsCount || 0;
            roomCount = io.sockets?.adapter?.rooms?.size || 0;
        } catch (_) {}
    }
    let pendingOutbox = 0;
    try {
        pendingOutbox = await SocketOutbox.countDocuments({ status: "PENDING" });
    } catch (_) {}

    return {
        initialized: isInit,
        connectedClients,
        roomCount,
        pendingOutbox
    };
};

module.exports = {
    initSocket,
    getIO,
    getSocketDiagnostics,
    generateEventId,
    recordAndEmit,
    recoverPendingOutbox,
    disconnectUserSockets,
    removeUserFromRoom,
    emitComplaintCreated,
    emitComplaintStatusUpdated,
    emitComplaintAssigned,
    emitComplaintDeleted,
    emitIncidentCreated,
    emitIncidentUpdated,
    emitServiceHeatmapUpdate
};
