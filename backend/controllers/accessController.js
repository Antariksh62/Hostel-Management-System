const { explainAccess, ACCESS_GATES } = require("../services/accessPolicy");
const clearanceService = require("../services/clearanceService");

const actorOf = (req) => ({ id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email });
const sendError = (res, err, fallback) =>
    res.status(err.statusCode || 500).json({ message: err.message || fallback, ...(err.code ? { code: err.code } : {}) });

// GET /api/admin/access/explain?userId=&capability=
exports.explain = async (req, res) => {
    try {
        const { userId, capability } = req.query;
        if (!userId) return res.status(400).json({ message: "userId is required." });
        const result = await explainAccess(String(userId), capability ? String(capability) : null);
        if (!result) return res.status(404).json({ message: "User not found." });
        res.json({ success: true, ...result });
    } catch (err) {
        sendError(res, err, "Failed to explain access");
    }
};

// GET /api/admin/access/gates
exports.listGates = (_req, res) => {
    res.json({
        success: true,
        gates: Object.entries(ACCESS_GATES).map(([key, g]) => ({
            key,
            label: g.label,
            roles: g.roles || [],
            capabilities: g.capabilities || [],
            clearance: g.clearance || null,
            delegable: Boolean(g.capabilities?.length)
        }))
    });
};

// GET /api/admin/clearances
exports.listClearances = async (_req, res) => {
    try {
        res.json({ success: true, ...(await clearanceService.listClearances()) });
    } catch (err) {
        sendError(res, err, "Failed to load clearance register");
    }
};

// POST /api/admin/clearances { userId, clearance, reason, expiresAt? }
exports.grant = async (req, res) => {
    try {
        const { userId, clearance, reason, expiresAt } = req.body;
        await clearanceService.grantClearance({ actor: actorOf(req), userId, clearance, reason, expiresAt });
        res.status(201).json({ success: true, message: `${String(clearance).toUpperCase()} clearance granted.` });
    } catch (err) {
        sendError(res, err, "Failed to grant clearance");
    }
};

// POST /api/admin/clearances/:userId/:clearance/revoke { reason }
exports.revoke = async (req, res) => {
    try {
        await clearanceService.revokeClearance({ actor: actorOf(req), userId: req.params.userId, clearance: req.params.clearance, reason: req.body?.reason });
        res.json({ success: true, message: "Clearance revoked." });
    } catch (err) {
        sendError(res, err, "Failed to revoke clearance");
    }
};

// POST /api/admin/clearances/:userId/:clearance/recertify { reason }
exports.recertify = async (req, res) => {
    try {
        await clearanceService.recertifyClearance({ actor: actorOf(req), userId: req.params.userId, clearance: req.params.clearance, reason: req.body?.reason });
        res.json({ success: true, message: "Clearance recertified." });
    } catch (err) {
        sendError(res, err, "Failed to recertify clearance");
    }
};
