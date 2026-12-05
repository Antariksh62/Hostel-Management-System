const mongoose = require("mongoose");
const { MAX_ROOM_CAPACITY, ROOM_TYPES, ROOM_STATUSES } = require("../utils/hostelRooms");

/** Physical hostel layout managed by Main Admin (see services/topologyService.js). */
const HostelRoomSchema = new mongoose.Schema({
    roomNumber: { type: String, required: true, unique: true, trim: true, uppercase: true },
    building: { type: String, default: "MAIN", trim: true },
    block: { type: String, default: "", trim: true },
    floor: { type: Number, required: true, min: 0, max: 50 },
    capacity: { type: Number, required: true, min: 1, max: MAX_ROOM_CAPACITY },
    roomType: { type: String, enum: ROOM_TYPES, default: "STANDARD" },
    status: { type: String, enum: ROOM_STATUSES, default: "ACTIVE", index: true },
    blockReason: { type: String, default: "", trim: true, maxlength: 300 },
    blockedUntil: { type: Date, default: null },
    retiredAt: { type: Date, default: null },
    retireReason: { type: String, default: "", trim: true },
    notes: { type: String, default: "", trim: true, maxlength: 500 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }
}, { timestamps: true });

HostelRoomSchema.index({ floor: 1, roomNumber: 1 });

module.exports = mongoose.model("HostelRoom", HostelRoomSchema);
