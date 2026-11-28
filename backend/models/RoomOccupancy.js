const mongoose = require("mongoose");

const RoomOccupancySchema = new mongoose.Schema({
    roomNumber: {
        type: String,
        required: true,
        unique: true
    },
    occupantCount: {
        type: Number,
        default: 0
    },
    occupants: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: "User"
    }],
    rosterReservations: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: "StudentRoster"
    }],
    isOverCapacity: {
        type: Boolean,
        default: false
    },
    updatedAt: {
        type: Date,
        default: Date.now
    }
});

RoomOccupancySchema.index({ occupantCount: 1 });
RoomOccupancySchema.index({ isOverCapacity: 1 });

const RoomOccupancy = mongoose.models.RoomOccupancy || mongoose.model("RoomOccupancy", RoomOccupancySchema);

module.exports = RoomOccupancy;

