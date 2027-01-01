/**
 * Physical layout & capacity manager (Main Admin): add/edit/block/unblock/retire rooms.
 * Guardrails (code-owned): capacity 1..MAX_ROOM_CAPACITY and never below live occupancy,
 * rooms are retired (never deleted) and only when empty, every change is audited.
 */
const HostelRoom = require("../models/HostelRoom");
const RoomOccupancy = require("../models/RoomOccupancy");
const Room = require("../models/Room");
const StudentRoster = require("../models/StudentRoster");
const AuditLog = require("../models/AuditLog");
const { Student } = require("../models/User");
const { SEED_ROOMS, MAX_ROOM_CAPACITY, ROOM_TYPES, loadRoomCache } = require("../utils/hostelRooms");
const logger = require("../utils/logger");

function statusError(message, statusCode = 400, code) {
    const err = new Error(message);
    err.statusCode = statusCode;
    if (code) err.code = code;
    return err;
}

const cleanRoomNumber = (r) => String(r || "").trim().toUpperCase();

/** Idempotently seeds the original layout (never overwrites admin edits) and loads the cache. */
async function initTopology() {
    await HostelRoom.bulkWrite(SEED_ROOMS.map((r) => ({
        updateOne: { filter: { roomNumber: r.roomNumber }, update: { $setOnInsert: r }, upsert: true }
    })));
    const count = await loadRoomCache();
    logger.info(`[TOPOLOGY] Room inventory loaded: ${count} active/blocked rooms.`);
    return count;
}

/** Live occupancy: registered active students + approved roster reservations awaiting registration. */
async function getLiveOccupancy(roomNumber) {
    const [students, reservations, occDoc] = await Promise.all([
        Student.countDocuments({ role: "STUDENT", isActive: { $ne: false }, doorNumber: roomNumber }),
        StudentRoster.countDocuments({ doorNumber: roomNumber, admissionStatus: "APPROVED", registrationStatus: { $ne: "REGISTERED" } }),
        RoomOccupancy.findOne({ roomNumber }, "occupantCount").lean()
    ]);
    return Math.max(students + reservations, occDoc?.occupantCount || 0);
}

async function audit(actor, action, room, details = {}) {
    await AuditLog.create({
        action,
        performedBy: { id: actor.id || actor._id, name: actor.name || "Main Admin", role: actor.role, email: actor.email || "" },
        target: { id: room._id, model: "HostelRoom", identifier: room.roomNumber },
        details
    });
}

async function afterChange(room) {
    await loadRoomCache();
    await RoomOccupancy.updateOne(
        { roomNumber: room.roomNumber },
        { $setOnInsert: { roomNumber: room.roomNumber, occupantCount: 0, occupants: [], rosterReservations: [], isOverCapacity: false } },
        { upsert: true }
    );
    await Room.updateOne({ roomNumber: room.roomNumber }, { $set: { roomNumber: room.roomNumber, capacity: room.capacity } }, { upsert: true });
}

function validateCapacity(capacity) {
    const n = Number(capacity);
    if (!Number.isInteger(n) || n < 1 || n > MAX_ROOM_CAPACITY) {
        throw statusError(`Capacity must be a whole number between 1 and ${MAX_ROOM_CAPACITY}.`, 400, "INVALID_CAPACITY");
    }
    return n;
}

function validateRoomType(roomType) {
    if (roomType !== undefined && !ROOM_TYPES.includes(roomType)) {
        throw statusError(`roomType must be one of: ${ROOM_TYPES.join(", ")}.`, 400, "INVALID_ROOM_TYPE");
    }
}

async function listRooms() {
    const [rooms, occDocs] = await Promise.all([
        HostelRoom.find({}).sort({ floor: 1, roomNumber: 1 }).lean(),
        RoomOccupancy.find({}, "roomNumber occupantCount").lean()
    ]);
    const occ = new Map(occDocs.map((o) => [o.roomNumber, o.occupantCount || 0]));
    return rooms.map((r) => ({ ...r, occupantCount: occ.get(r.roomNumber) || 0 }));
}

async function listOverCapacityRooms() {
    const rooms = await listRooms();
    return rooms.filter(room => room.status !== "RETIRED" && room.occupantCount > room.capacity);
}

async function addRoom({ actor, roomNumber, floor, capacity, roomType = "STANDARD", block = "", notes = "" }) {
    const number = cleanRoomNumber(roomNumber);
    if (!/^[A-Z0-9-]{1,12}$/.test(number)) throw statusError("Room number must be 1–12 letters, digits or hyphens.", 400, "INVALID_ROOM_NUMBER");
    const floorNum = Number(floor);
    if (!Number.isInteger(floorNum) || floorNum < 0 || floorNum > 50) throw statusError("Floor must be a whole number between 0 and 50.", 400, "INVALID_FLOOR");
    const cap = validateCapacity(capacity);
    validateRoomType(roomType);

    const existing = await HostelRoom.findOne({ roomNumber: number });
    if (existing && existing.status !== "RETIRED") throw statusError(`Room ${number} already exists.`, 409, "ROOM_EXISTS");

    let room;
    if (existing) {
        Object.assign(existing, { floor: floorNum, capacity: cap, roomType, block, notes, status: "ACTIVE", retiredAt: null, retireReason: "", updatedBy: actor.id });
        room = await existing.save();
    } else {
        room = await HostelRoom.create({ roomNumber: number, floor: floorNum, capacity: cap, roomType, block, notes, status: "ACTIVE", updatedBy: actor.id });
    }
    await afterChange(room);
    await audit(actor, existing ? "ROOM_REACTIVATED" : "ROOM_CREATED", room, { floor: floorNum, capacity: cap, roomType, block });
    return room;
}

async function updateRoom({ actor, roomNumber, capacity, roomType, block, notes, reason }) {
    const room = await HostelRoom.findOne({ roomNumber: cleanRoomNumber(roomNumber) });
    if (!room || room.status === "RETIRED") throw statusError("Room not found.", 404);
    validateRoomType(roomType);

    const before = { capacity: room.capacity, roomType: room.roomType, block: room.block, notes: room.notes };
    if (capacity !== undefined) {
        const cap = validateCapacity(capacity);
        const occupied = await getLiveOccupancy(room.roomNumber);
        if (cap < occupied) {
            throw statusError(`Cannot reduce Room ${room.roomNumber} to ${cap} bed(s): ${occupied} bed(s) are currently occupied or reserved.`, 409, "CAPACITY_BELOW_OCCUPANCY");
        }
        room.capacity = cap;
    }
    if (roomType !== undefined) room.roomType = roomType;
    if (block !== undefined) room.block = String(block).trim();
    if (notes !== undefined) room.notes = String(notes).trim();
    room.updatedBy = actor.id;
    await room.save();
    await afterChange(room);
    await audit(actor, "ROOM_UPDATED", room, {
        reason: reason || "Room configuration updated",
        before,
        after: { capacity: room.capacity, roomType: room.roomType, block: room.block, notes: room.notes }
    });
    return room;
}

async function blockRoom({ actor, roomNumber, reason, blockedUntil = null }) {
    if (!reason || !String(reason).trim()) throw statusError("A maintenance reason is required.", 400);
    const until = blockedUntil ? new Date(blockedUntil) : null;
    if (until && (Number.isNaN(until.getTime()) || until <= new Date())) throw statusError("Expected return date must be in the future.", 400);
    const room = await HostelRoom.findOne({ roomNumber: cleanRoomNumber(roomNumber) });
    if (!room || room.status === "RETIRED") throw statusError("Room not found.", 404);

    room.status = "MAINTENANCE_BLOCKED";
    room.blockReason = String(reason).trim();
    room.blockedUntil = until;
    room.updatedBy = actor.id;
    await room.save();
    await afterChange(room);
    const occupied = await getLiveOccupancy(room.roomNumber);
    await audit(actor, "ROOM_BLOCKED", room, { reason: room.blockReason, blockedUntil: until, occupantsRemaining: occupied });
    return { room, occupantsRemaining: occupied };
}

async function unblockRoom({ actor, roomNumber, reason = "Maintenance completed", automatic = false }) {
    const room = await HostelRoom.findOne({ roomNumber: cleanRoomNumber(roomNumber) });
    if (!room || room.status !== "MAINTENANCE_BLOCKED") throw statusError("Room is not blocked.", 400);
    room.status = "ACTIVE";
    room.blockReason = "";
    room.blockedUntil = null;
    await room.save();
    await afterChange(room);
    await audit(actor || { id: room.updatedBy || room._id, name: "System Scheduler", role: "SYSTEM" }, automatic ? "ROOM_UNBLOCKED_AUTO" : "ROOM_UNBLOCKED", room, { reason });
    return room;
}

async function retireRoom({ actor, roomNumber, reason }) {
    if (!reason || !String(reason).trim()) throw statusError("A retirement reason is required.", 400);
    const room = await HostelRoom.findOne({ roomNumber: cleanRoomNumber(roomNumber) });
    if (!room || room.status === "RETIRED") throw statusError("Room not found.", 404);
    const occupied = await getLiveOccupancy(room.roomNumber);
    if (occupied > 0) throw statusError(`Room ${room.roomNumber} still has ${occupied} occupant(s) or reservation(s). Move them before retiring the room.`, 409, "ROOM_NOT_EMPTY");

    room.status = "RETIRED";
    room.retiredAt = new Date();
    room.retireReason = String(reason).trim();
    room.updatedBy = actor.id;
    await room.save();
    await loadRoomCache();
    await audit(actor, "ROOM_RETIRED", room, { reason: room.retireReason });
    return room;
}

/** Scheduler: re-activates rooms whose expected maintenance end date has passed and refreshes the cache. */
async function releaseExpiredBlocks(now = new Date()) {
    const due = await HostelRoom.find({ status: "MAINTENANCE_BLOCKED", blockedUntil: { $ne: null, $lte: now } }, "roomNumber");
    for (const r of due) {
        await unblockRoom({ actor: null, roomNumber: r.roomNumber, reason: "Expected maintenance end date reached", automatic: true });
    }
    await loadRoomCache();
    return { released: due.length };
}

module.exports = {
    initTopology,
    getLiveOccupancy,
    listRooms,
    listOverCapacityRooms,
    addRoom,
    updateRoom,
    blockRoom,
    unblockRoom,
    retireRoom,
    releaseExpiredBlocks
};
