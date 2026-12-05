/**
 * Hostel room inventory: synchronous, in-process view of the HostelRoom collection.
 *
 * Main Admin manages the physical layout (rooms, capacities, room types, maintenance blocks,
 * retirement) via services/topologyService.js, which persists to MongoDB and calls loadRoomCache().
 * Until the database has been read, the cache holds the original PICT Boys' Hostel seed layout:
 *   Floors 1–4: x01–x17 (17 rooms each), Floor 5: 501–509 (9 rooms) — 77 rooms, 2 beds each.
 *
 * ALL_ROOMS / ROOMS_BY_FLOOR are mutated in place so modules holding references always see the live layout.
 */

// Default beds for a new room (and legacy displays); per-room capacity lives on each room.
const MAX_STUDENTS_PER_ROOM = 2;
// Code-owned upper bound for any single room's capacity.
const MAX_ROOM_CAPACITY = 6;

const ROOM_TYPES = ["STANDARD", "SINGLE", "DOUBLE", "TRIPLE", "GUEST", "QUARANTINE", "WARDEN_QUARTERS"];
const ROOM_STATUSES = ["ACTIVE", "MAINTENANCE_BLOCKED", "RETIRED"];

const SEED_ROOMS_BY_FLOOR = {
    1: Array.from({ length: 17 }, (_, i) => String(101 + i)),
    2: Array.from({ length: 17 }, (_, i) => String(201 + i)),
    3: Array.from({ length: 17 }, (_, i) => String(301 + i)),
    4: Array.from({ length: 17 }, (_, i) => String(401 + i)),
    5: Array.from({ length: 9 }, (_, i) => String(501 + i))
};

const SEED_ROOMS = Object.entries(SEED_ROOMS_BY_FLOOR).flatMap(([floor, rooms]) =>
    rooms.map((roomNumber) => ({ roomNumber, floor: Number(floor), block: "", capacity: MAX_STUDENTS_PER_ROOM, roomType: "DOUBLE", status: "ACTIVE" }))
);

const ALL_ROOMS = [];
const ROOMS_BY_FLOOR = {};
const ROOM_META = new Map();

/** Rebuilds the in-memory inventory in place from room records (retired rooms are excluded). */
function setRoomCache(records) {
    const live = records
        .filter((r) => r.status !== "RETIRED")
        .sort((a, b) => a.floor - b.floor || String(a.roomNumber).localeCompare(String(b.roomNumber), undefined, { numeric: true }));
    ROOM_META.clear();
    ALL_ROOMS.length = 0;
    for (const key of Object.keys(ROOMS_BY_FLOOR)) delete ROOMS_BY_FLOOR[key];
    for (const r of live) {
        const roomNumber = String(r.roomNumber);
        ROOM_META.set(roomNumber, {
            roomNumber,
            floor: Number(r.floor),
            block: r.block || "",
            capacity: Number(r.capacity),
            roomType: r.roomType || "STANDARD",
            status: r.status || "ACTIVE",
            blockReason: r.blockReason || "",
            blockedUntil: r.blockedUntil || null
        });
        ALL_ROOMS.push(roomNumber);
        (ROOMS_BY_FLOOR[r.floor] = ROOMS_BY_FLOOR[r.floor] || []).push(roomNumber);
    }
}
setRoomCache(SEED_ROOMS);

/** Reloads the inventory from MongoDB (call after any layout change and at startup). */
async function loadRoomCache() {
    const HostelRoom = require("../models/HostelRoom");
    const records = await HostelRoom.find({}).lean();
    if (records.length) setRoomCache(records);
    return ALL_ROOMS.length;
}

/** A known, non-retired room (valid identifier for existing occupants). */
function isValidRoom(roomNumber) {
    if (!roomNumber) return false;
    return ROOM_META.has(String(roomNumber).trim());
}

function getRoomMeta(roomNumber) {
    return ROOM_META.get(String(roomNumber ?? "").trim()) || null;
}

/** Beds that can accept NEW occupants: configured capacity for ACTIVE rooms, 0 for blocked/unknown rooms. */
function getRoomCapacity(roomNumber) {
    const meta = getRoomMeta(roomNumber);
    return meta && meta.status === "ACTIVE" ? meta.capacity : 0;
}

/** Configured capacity regardless of status (for over-capacity reporting). */
function getConfiguredCapacity(roomNumber) {
    return getRoomMeta(roomNumber)?.capacity ?? MAX_STUDENTS_PER_ROOM;
}

function getFloorFromRoom(roomNumber) {
    return getRoomMeta(roomNumber)?.floor ?? null;
}

function getAllRooms() {
    return ALL_ROOMS.slice();
}

function getRoomsByFloor(floor) {
    return (ROOMS_BY_FLOOR[floor] || []).slice();
}

module.exports = {
    MAX_STUDENTS_PER_ROOM,
    MAX_ROOM_CAPACITY,
    ROOM_TYPES,
    ROOM_STATUSES,
    SEED_ROOMS,
    ROOMS_BY_FLOOR,
    ALL_ROOMS,
    loadRoomCache,
    setRoomCache,
    isValidRoom,
    getRoomMeta,
    getRoomCapacity,
    getConfiguredCapacity,
    getFloorFromRoom,
    getAllRooms,
    getRoomsByFloor
};
