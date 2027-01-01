const express = require("express");
const mongoose = require("mongoose");
const router = express.Router();
const Room = require("../models/Room");
const { Student } = require("../models/User");
const { authMiddleware, wardenMiddleware, wardenOrStaffMiddleware, wifiInchargeOrWardenMiddleware, requirePermission } = require("../middleware/auth");
const { roomLimiter } = require("../middleware/rateLimiter");
const { validate, schemas } = require("../middleware/validate");
const { isValidRoom, MAX_STUDENTS_PER_ROOM, ROOMS_BY_FLOOR, ALL_ROOMS, getRoomMeta, getConfiguredCapacity } = require("../utils/hostelRooms");
const { getMongoTopologyStatus } = require("../utils/mongoTopology");

// ================= ROOM INVENTORY (single source of truth for every room/floor picker in the UI) =================
router.get("/inventory", authMiddleware, wifiInchargeOrWardenMiddleware, (_req, res) => {
    res.json({
        success: true,
        maxStudentsPerRoom: MAX_STUDENTS_PER_ROOM,
        totalRooms: ALL_ROOMS.length,
        totalBeds: ALL_ROOMS.reduce((sum, r) => sum + getConfiguredCapacity(r), 0),
        floors: Object.entries(ROOMS_BY_FLOOR).map(([floor, rooms]) => ({
            floor: Number(floor),
            first: rooms[0],
            last: rooms[rooms.length - 1],
            rooms
        })),
        rooms: ALL_ROOMS.map((roomNumber) => {
            const meta = getRoomMeta(roomNumber);
            return { roomNumber, floor: meta.floor, block: meta.block, capacity: meta.capacity, roomType: meta.roomType, status: meta.status };
        })
    });
});
const { checkRoomCapacity, assignStudentRoomAtomic } = require("../services/roomOccupancyService");

// ================= CREATE ROOM =================
router.post("/create", authMiddleware, requirePermission("rooms:allocate"), validate(schemas.createRoom), async (req, res) => {
    try {
        const { roomNumber, capacity } = req.body;
        const cleanRoom = String(roomNumber || "").trim();

        if (!cleanRoom || !isValidRoom(cleanRoom)) {
            return res.status(400).json({ message: `Room ${cleanRoom} is not a valid room in the hostel inventory` });
        }

        const existing = await Room.findOne({ roomNumber: cleanRoom });
        if (existing) {
            return res.status(400).json({ message: `Room ${cleanRoom} already exists in registry` });
        }

        // Capacity is owned by the room layout (Main Admin → Rooms & Layout); never above it
        const enforcedCapacity = Math.min(Number(capacity) || getConfiguredCapacity(cleanRoom), getConfiguredCapacity(cleanRoom));

        const room = new Room({
            roomNumber: cleanRoom,
            capacity: enforcedCapacity,
            occupants: []
        });

        await room.save();
        res.status(201).json(room);

    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ================= ALLOCATE ROOM =================
router.post("/", authMiddleware, requirePermission("rooms:allocate"), roomLimiter, validate(schemas.allocateRoom), async (req, res) => {
    try {
        const { name, room } = req.body;
        if (!name || !room) {
            return res.status(400).json({ message: "Student name/identifier and target room are required" });
        }

        const cleanRoom = String(room).trim();
        if (!isValidRoom(cleanRoom)) {
            return res.status(400).json({ message: `Room ${cleanRoom} is not a valid room in the hostel inventory` });
        }

        // Locate student
        const student = await Student.findOne({
            $or: [
                { name: String(name).trim() },
                { fullName: String(name).trim() },
                { prn: String(name).trim() }
            ],
            role: "STUDENT"
        });

        if (!student) {
            return res.status(404).json({ message: `Student '${name}' not found` });
        }

        // Strictly enforce the room's configured capacity via authoritative service
        const capacityCheck = await checkRoomCapacity(cleanRoom, student._id);
        if (!capacityCheck.allowed) {
            return res.status(400).json({
                message: capacityCheck.message,
                currentCount: capacityCheck.currentCount,
                maxCapacity: capacityCheck.maxCapacity ?? getConfiguredCapacity(cleanRoom)
            });
        }

        const adminName = req.user?.name || req.user?.email || "Administrator";

        const applyAllocation = async (session = null) => {
            const allocation = await assignStudentRoomAtomic({
                studentId: student._id,
                newRoom: cleanRoom,
                previousRoom: student.doorNumber || null,
                adminName,
                reason: "Room assignment via /api/rooms",
                updateAdmissionRoster: true,
                session
            });
            const roomQuery = { roomNumber: cleanRoom };
            const syncedRoom = await Room.findOne(roomQuery).session(session);
            if (syncedRoom && !allocation.unchanged) return syncedRoom;

            const currentOccupants = await Student.find({ doorNumber: cleanRoom, role: "STUDENT" }, "fullName name prn").session(session);
            const occupants = currentOccupants.map(s => ({ name: s.fullName || s.name || s.prn }));
            return Room.findOneAndUpdate(roomQuery, {
                $set: { capacity: getConfiguredCapacity(cleanRoom), occupants }
            }, { upsert: true, returnDocument: "after", session });
        };

        const { supportsTransactions } = await getMongoTopologyStatus();
        const legacyRoom = supportsTransactions
            ? await mongoose.connection.transaction(applyAllocation)
            : await applyAllocation();
        res.json(legacyRoom);

    } catch (err) {
        const isClientError = err.message && (
            err.message.includes("capacity") ||
            err.message.includes("valid room") ||
            err.message.includes("required") ||
            err.message.includes("not found")
        );
        res.status(err.statusCode || (isClientError ? 400 : 500)).json({
            message: err.message || "Failed to allocate room",
            error: err.message
        });
    }
});

// ================= GET ALL ROOMS =================
router.get("/", authMiddleware, wardenOrStaffMiddleware, async (req, res) => {
    try {
        const rooms = await Room.find();
        res.json(rooms);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ================= DELETE ROOM =================
router.delete("/:id", authMiddleware, wardenMiddleware, async (req, res) => {
    return res.status(403).json({
        message: "Deleting rooms is disabled. Rooms are retired (never deleted) by the Main Administrator in Rooms & Layout to preserve history."
    });
});

module.exports = router;
