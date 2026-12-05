const topology = require("../services/topologyService");
const { MAX_ROOM_CAPACITY, ROOM_TYPES } = require("../utils/hostelRooms");

const actorOf = (req) => ({ id: req.user.id, name: req.user.name || "Main Admin", role: req.user.role, email: req.user.email });
const handle = (fn) => async (req, res) => {
    try {
        await fn(req, res);
    } catch (err) {
        res.status(err.statusCode || 500).json({ message: err.message || "Layout operation failed", ...(err.code ? { code: err.code } : {}) });
    }
};

exports.list = handle(async (_req, res) => {
    res.json({ success: true, maxRoomCapacity: MAX_ROOM_CAPACITY, roomTypes: ROOM_TYPES, rooms: await topology.listRooms() });
});

exports.add = handle(async (req, res) => {
    const room = await topology.addRoom({ actor: actorOf(req), ...req.body });
    res.status(201).json({ success: true, room });
});

exports.update = handle(async (req, res) => {
    const { capacity, roomType, block, notes, reason } = req.body;
    const room = await topology.updateRoom({ actor: actorOf(req), roomNumber: req.params.roomNumber, capacity, roomType, block, notes, reason });
    res.json({ success: true, room });
});

exports.block = handle(async (req, res) => {
    const result = await topology.blockRoom({ actor: actorOf(req), roomNumber: req.params.roomNumber, reason: req.body?.reason, blockedUntil: req.body?.blockedUntil });
    res.json({ success: true, ...result });
});

exports.unblock = handle(async (req, res) => {
    const room = await topology.unblockRoom({ actor: actorOf(req), roomNumber: req.params.roomNumber, reason: req.body?.reason || "Maintenance completed" });
    res.json({ success: true, room });
});

exports.retire = handle(async (req, res) => {
    const room = await topology.retireRoom({ actor: actorOf(req), roomNumber: req.params.roomNumber, reason: req.body?.reason });
    res.json({ success: true, room });
});
