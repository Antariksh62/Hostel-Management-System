const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, ".env") });
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const helmet = require("helmet");
const logger = require("./utils/logger");
const { validateEnvironment } = require("./config/envValidator");

// Validate environment variables on startup without leaking secrets
validateEnvironment();

const app = express();

// Trust reverse proxy headers when explicitly configured or in production behind Nginx/ALB
if (process.env.TRUST_PROXY !== undefined) {
    const tp = process.env.TRUST_PROXY;
    app.set("trust proxy", tp === "true" ? 1 : (tp === "false" ? false : (Number(tp) || tp)));
} else if (process.env.NODE_ENV === "production") {
    app.set("trust proxy", 1);
}

app.use(helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" }
}));

const defaultOrigins = ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:3000"];
const envOrigins = (process.env.ALLOWED_ORIGINS || process.env.CLIENT_URL || "")
    .split(",")
    .map(s => s.trim())
    .filter(Boolean);
const allowedOrigins = envOrigins.length > 0 ? Array.from(new Set([...envOrigins, ...defaultOrigins])) : defaultOrigins;

app.use(cors({
    origin: (origin, callback) => {
        // Allow requests with no origin (like mobile apps, curl, server-to-server)
        if (!origin || allowedOrigins.includes(origin)) {
            return callback(null, true);
        }
        return callback(new Error("CORS policy violation: Origin not allowed"));
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With", "X-Request-Id", "X-Idempotency-Key"],
    exposedHeaders: ["X-Request-Id", "X-Total-Count"],
    credentials: true
}));

const crypto = require("crypto");
const { runWithRequestContext } = require("./utils/requestContext");
const { nosqlSanitizerMiddleware } = require("./utils/sanitize");

// ─── Request Correlation & Structured Access Logging ──────────────────────────
app.use((req, res, next) => {
    const requestId = req.headers["x-request-id"] || crypto.randomUUID();
    req.id = requestId;
    res.setHeader("X-Request-Id", requestId);

    const startTime = Date.now();
    res.on("finish", () => {
        const durationMs = Date.now() - startTime;
        const isHealth = req.originalUrl === "/health" || req.originalUrl === "/api/health";
        if (!isHealth) {
            logger.info(`${req.method} ${req.originalUrl || req.url} ${res.statusCode} ${durationMs}ms`, {
                requestId,
                method: req.method,
                url: req.originalUrl || req.url,
                statusCode: res.statusCode,
                durationMs,
                ip: req.ip || req.connection?.remoteAddress
            });
        }
    });
    runWithRequestContext({ requestId }, () => next());
});

app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));
app.use(cookieParser());
app.use(nosqlSanitizerMiddleware);

// ─── Health Check Endpoints (Enriched Observability) ──────────────────────────
const { getSocketDiagnostics } = require("./socket");
const RoomOccupancy = require("./models/RoomOccupancy");

const healthHandler = async (_req, res) => {
    const isDbConnected = mongoose.connection.readyState === 1;
    const socketDiag = await getSocketDiagnostics().catch(() => ({ initialized: false, connectedClients: 0 }));

    let roomCount = 0;
    let inventoryVerified = false;
    if (isDbConnected) {
        try {
            roomCount = await RoomOccupancy.countDocuments();
            inventoryVerified = (roomCount === 77);
        } catch (_) { }
    }

    const isDegraded = !isDbConnected || !socketDiag.initialized;
    const status = isDegraded ? 503 : 200;

    res.status(status).json({
        status: isDegraded ? "degraded" : "ok",
        uptimeSeconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
        database: {
            connected: isDbConnected,
            state: ["disconnected", "connected", "connecting", "disconnecting"][mongoose.connection.readyState] || "unknown"
        },
        socket: {
            initialized: Boolean(socketDiag.initialized),
            connectedClients: socketDiag.connectedClients || 0
        },
        environment: process.env.NODE_ENV || "development"
    });
};
app.get("/health", healthHandler);
app.get("/api/health", healthHandler);

// ─── Routes ───────────────────────────────────────────────────────────────────
const authRoutes = require("./routes/authRoutes");
const complaintRoutes = require("./routes/complaintRoutes");
const userRoutes = require("./routes/userRoutes");
const roomRoutes = require("./routes/roomRoutes");
const inchargeRoutes = require("./routes/inchargeRoutes");
const incidentRoutes = require("./routes/incidentRoutes");
const serviceRoutes = require("./routes/serviceRoutes");
const residentRoutes = require("./routes/residentRoutes");
const staffAnalyticsRoutes = require("./routes/staffAnalyticsRoutes");
const admissionRoutes = require("./routes/admissionRoutes");
const notificationRoutes = require("./routes/notificationRoutes");
const mainAdminRoutes = require("./routes/mainAdminRoutes");
const securityRoutes = require("./routes/securityRoutes");
const antiRaggingRoutes = require("./routes/antiRaggingRoutes");
const departmentStaffRoutes = require("./routes/departmentStaffRoutes");

app.use("/api/auth", authRoutes);
app.use("/api/complaints", complaintRoutes);
app.use("/api/users", userRoutes);
app.use("/api/rooms", roomRoutes);
app.use("/api/incharge", inchargeRoutes);
app.use("/api/incidents", incidentRoutes);
app.use("/api/services", serviceRoutes);
app.use("/api/residents", residentRoutes);
app.use("/api/staff-analytics", staffAnalyticsRoutes);
app.use("/api/admissions", admissionRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/admin", mainAdminRoutes);
app.use("/api/security", securityRoutes);
app.use("/api/anti-ragging", antiRaggingRoutes);
app.use("/api/staff", departmentStaffRoutes);
app.use("/api/department-staff", departmentStaffRoutes);

// ─── Static / Protected Media Serving ────────────────────────────────────────
const protectedMedia = require("./middleware/protectedMedia");
app.use("/uploads", protectedMedia);

// ─── Unmatched API 404 Handler ───────────────────────────────────────────────
app.use("/api", (req, res) => {
    res.status(404).json({
        message: "API endpoint not found",
        code: "ROUTE_NOT_FOUND",
        requestId: req.id || "N/A"
    });
});

// ─── Global Error Handler with Request Correlation & Upload Diagnostics ──────
app.use((err, req, res, _next) => {
    const reqId = req.id || "N/A";
    if (err.type === "entity.parse.failed" || (err instanceof SyntaxError && err.status === 400 && "body" in err)) {
        logger.warn(`[RequestDiagnostics] Malformed JSON body (reqId=${reqId})`);
        return res.status(400).json({ message: "Invalid JSON request body", code: "INVALID_JSON", requestId: reqId });
    }
    if (err.message?.includes("CORS policy violation")) {
        logger.warn(`[SecurityDiagnostics] CORS blocked origin=${req.headers?.origin || "unknown"} (reqId=${reqId})`);
        return res.status(403).json({ message: err.message, code: "CORS_FORBIDDEN", requestId: reqId });
    }
    if (err.name === "CastError") {
        logger.warn(`[ValidationDiagnostics] Mongoose CastError on ${err.path || "id"} (reqId=${reqId})`);
        return res.status(400).json({ message: "Invalid identifier format", code: "INVALID_OBJECT_ID", requestId: reqId });
    }
    if (err.name === "ValidationError") {
        logger.warn(`[ValidationDiagnostics] Mongoose ValidationError: ${err.message} (reqId=${reqId})`);
        return res.status(400).json({ message: err.message, code: "VALIDATION_ERROR", requestId: reqId });
    }
    if (err.code === "LIMIT_FILE_SIZE") {
        logger.warn(`[UploadDiagnostics] LIMIT_FILE_SIZE exceeded (reqId=${reqId})`);
        return res.status(400).json({ message: "File too large. Maximum size is 10 MB for images and 50 MB for videos.", requestId: reqId });
    }
    if (err.code === "LIMIT_FILE_COUNT") {
        logger.warn(`[UploadDiagnostics] LIMIT_FILE_COUNT exceeded (reqId=${reqId})`);
        return res.status(400).json({ message: "Too many files. Maximum is 5 images + 1 video.", requestId: reqId });
    }
    if (err.code === "ENOSPC") {
        logger.error(`[StorageDiagnostics] Storage full (ENOSPC) (reqId=${reqId})`);
        return res.status(507).json({ message: "Storage full. Unable to process media upload.", requestId: reqId });
    }
    if (err.code === "EACCES" || err.code === "EROFS") {
        logger.error(`[StorageDiagnostics] Storage write permission error (${err.code}) (reqId=${reqId})`);
        return res.status(500).json({ message: "Storage write permission error. Unable to save media.", requestId: reqId });
    }
    if (err.message?.includes("File type not allowed") || err.message?.includes("Legacy binary .xls")) {
        logger.warn(`[UploadDiagnostics] File type not allowed: ${err.message} (reqId=${reqId})`);
        return res.status(400).json({ message: err.message, requestId: reqId });
    }
    logger.error(`Unhandled error on ${req.method} ${req.originalUrl || req.url} (reqId=${reqId}):`, {
        message: err.message,
        stack: err.stack,
        requestId: reqId
    });
    res.status(err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500).json({
        message: err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.message : "Internal server error",
        requestId: reqId
    });
});

const http = require("http");
const { initSocket, initMongoSocketAdapter, getIO } = require("./socket");

const server = http.createServer(app);
server.requestTimeout = Number(process.env.HTTP_REQUEST_TIMEOUT_MS || 60000);
server.headersTimeout = Number(process.env.HTTP_HEADERS_TIMEOUT_MS || 20000);
server.keepAliveTimeout = Number(process.env.HTTP_KEEPALIVE_TIMEOUT_MS || 65000);
initSocket(server);

// ─── MongoDB & Retention Service ──────────────────────────────────────────────
const MONGO_URI = process.env.MONGO_URI || process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/hostelDB";
const { cleanupOldComplaints } = require("./controllers/complaintController");
const { syncRoomOccupancy } = require("./services/roomOccupancyService");
const { backfillExistingStudents } = require("./services/admissionService");

// Database connection lifecycle logging
mongoose.connection.on("disconnected", () => {
    logger.warn("[Database] MongoDB connection disconnected. Driver attempting reconnection...");
});
mongoose.connection.on("reconnected", () => {
    logger.info("[Database] MongoDB connection reconnected successfully.");
});
mongoose.connection.on("error", (err) => {
    logger.error("[Database] MongoDB connection error:", { error: err.message });
});

mongoose.connect(MONGO_URI, {
    maxPoolSize: 50,
    minPoolSize: 10,
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 45000,
    family: 4
})
    .then(async () => {
        logger.info(`✅ MongoDB Connected (host=${mongoose.connection.host || "localhost"}, db=${mongoose.connection.name || "hostelDB"})`);
        const { getMongoTopologyStatus } = require("./utils/mongoTopology");
        const topo = await getMongoTopologyStatus();
        if (topo.supportsTransactions) {
            logger.info(`[Database] Topology: ${topo.topologyType}${topo.setName ? ` (${topo.setName})` : ""} | Multi-document ACID transactions: SUPPORTED`);
        } else {
            logger.warn(`[Database] Topology: ${topo.topologyType} | Multi-document ACID transactions: NOT SUPPORTED (standalone fallback active; deploy a replica set for ACID multi-document writes)`);
        }
        if (process.env.SOCKET_MONGO_ADAPTER === "true") {
            if (!topo.supportsTransactions) throw new Error("SOCKET_MONGO_ADAPTER requires a replica set or sharded cluster");
            await initMongoSocketAdapter(mongoose.connection.db);
            logger.info("[Socket] MongoDB adapter enabled");
            startServer();
        }
        const { runScheduledJob } = require("./utils/jobScheduler");
        const { evaluateEscalations, generateDailyOperationalReport } = require("./services/escalationService");
        const { checkOverdueAcknowledgements, checkSLABreaches } = require("./services/workloadRoutingService");
        const { expireStaleDelegations } = require("./services/delegationService");
        const { processScheduledLeaves } = require("./services/staffLifecycleService");
        const { retryFailedNotifications } = require("./services/notificationService");
        const { recoverPendingOutbox } = require("./socket");
        const { cleanupOrphanedMedia } = require("./services/mediaRetentionService");

        // Load the admin-managed room layout, then synchronize occupancy and flag over-capacity rooms
        const { initTopology, releaseExpiredBlocks } = require("./services/topologyService");
        initTopology()
            .then(() => syncRoomOccupancy())
            .catch(err => logger.error("Room layout / occupancy startup error:", err));
        // Backfill existing registered student accounts into authorized roster (zero lockouts)
        backfillExistingStudents().catch(err => logger.error("backfillExistingStudents startup error:", err));
        // Bootstrap 7 departments, categories, templates and initial MAIN_ADMIN
        const { bootstrapDepartmentsAndTemplates } = require("./services/bootstrapService");
        bootstrapDepartmentsAndTemplates().catch(err => logger.error("bootstrapDepartments startup error:", err));

        // ─── Distributed-Lock Scheduled Jobs ──────────────────────────────────
        const run5MinCycle = async () => {
            runScheduledJob("DELEGATION_EXPIRY_SCAN", expireStaleDelegations, { leaseMs: 4 * 60 * 1000 });
            runScheduledJob("STAFF_LEAVE_SCAN", processScheduledLeaves, { leaseMs: 4 * 60 * 1000 });
            runScheduledJob("NOTIFICATION_RETRY_SCAN", () => retryFailedNotifications({ maxAttempts: 5, limit: 50 }), { leaseMs: 4 * 60 * 1000 });
            runScheduledJob("OUTBOX_RECOVERY", recoverPendingOutbox, { leaseMs: 4 * 60 * 1000 });
            runScheduledJob("CLEARANCE_EXPIRY_SCAN", () => require("./services/clearanceService").expireClearances(), { leaseMs: 4 * 60 * 1000 });
            // Every instance refreshes its room cache; only the lock holder releases expired maintenance blocks
            runScheduledJob("ROOM_BLOCK_RELEASE_SCAN", releaseExpiredBlocks, { leaseMs: 4 * 60 * 1000 });
            require("./utils/hostelRooms").loadRoomCache().catch(() => {});
            // Complaint scans run in sequence so they never mutate the same complaints concurrently
            await runScheduledJob("SLA_BREACH_SCAN", async () => ({ newlyBreached: await checkSLABreaches() }), { leaseMs: 4 * 60 * 1000 });
            await runScheduledJob("OVERDUE_ACK_SCAN", async () => ({ newlyFlagged: await checkOverdueAcknowledgements() }), { leaseMs: 4 * 60 * 1000 });
            await runScheduledJob("SLA_ESCALATION_SCAN", evaluateEscalations, { leaseMs: 4 * 60 * 1000 });
        };
        const runCycleSafely = () => run5MinCycle().catch(err => logger.error("[JobScheduler] 5-minute cycle error:", { error: err.message }));

        runCycleSafely();
        setInterval(runCycleSafely, 5 * 60 * 1000);

        // Daily IST (Asia/Kolkata) Operational Report — idempotent once per IST calendar day
        const runDailyIstReport = () => runScheduledJob("DAILY_OPERATIONAL_REPORT", generateDailyOperationalReport, {
            leaseMs: 10 * 60 * 1000,
            onlyOncePerISTDay: true
        });
        runDailyIstReport();
        setInterval(runDailyIstReport, 15 * 60 * 1000);

        // Periodic Orphaned Media Cleanup (Every 6 hours)
        runScheduledJob("MEDIA_CLEANUP", () => cleanupOrphanedMedia(60), { leaseMs: 30 * 60 * 1000 });
        setInterval(() => runScheduledJob("MEDIA_CLEANUP", () => cleanupOrphanedMedia(60), { leaseMs: 30 * 60 * 1000 }), 6 * 60 * 60 * 1000);

        // 6-month Complaint Retention Cleanup (Every 24 hours)
        runScheduledJob("COMPLAINT_RETENTION_CLEANUP", cleanupOldComplaints, { leaseMs: 60 * 60 * 1000 });
        setInterval(() => runScheduledJob("COMPLAINT_RETENTION_CLEANUP", cleanupOldComplaints, { leaseMs: 60 * 60 * 1000 }), 24 * 60 * 60 * 1000);
    })
    .catch((err) => logger.error("❌ DB Error:", err));

// ─── Start ────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 5000;
function startServer() {
    server.listen(PORT, () => logger.info(`🚀 Server & Socket.IO running on port ${PORT}`));
}
if (process.env.SOCKET_MONGO_ADAPTER !== "true") startServer();

// ─── Process Lifecycle & Graceful Shutdown ─────────────────────────────────────
const handleShutdown = async (signal) => {
    logger.info(`Received ${signal}. Starting graceful shutdown...`);
    try {
        server.close(async () => {
            logger.info("HTTP server closed to new connections.");
            try {
                const io = getIO();
                if (io) {
                    io.close();
                    logger.info("WebSocket engine cleanly closed.");
                }
                await mongoose.connection.close(false);
                logger.info("MongoDB connection closed.");
                process.exit(0);
            } catch (dbErr) {
                logger.error("Error during graceful resource closure:", dbErr);
                process.exit(1);
            }
        });

        // Force shutdown after 10 seconds if connections refuse to close
        setTimeout(() => {
            logger.error("Graceful shutdown timeout exceeded. Forcing exit.");
            process.exit(1);
        }, 10000).unref();
    } catch (err) {
        logger.error("Error during graceful shutdown:", err);
        process.exit(1);
    }
};

process.on("SIGTERM", () => handleShutdown("SIGTERM"));
process.on("SIGINT", () => handleShutdown("SIGINT"));

process.on("unhandledRejection", (reason, promise) => {
    logger.error("Unhandled Promise Rejection at:", promise, "reason:", reason);
});

process.on("uncaughtException", (err) => {
    logger.error("Uncaught Exception thrown:", err);
});

