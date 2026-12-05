const mongoose = require("mongoose");
const { MAX_STUDENTS_PER_ROOM, MAX_ROOM_CAPACITY } = require("../utils/hostelRooms");

const roomSchema = new mongoose.Schema({
    roomNumber: {
        type: String,
        required: true,
        unique: true
    },
    capacity: {
        type: Number,
        default: MAX_STUDENTS_PER_ROOM,
        max: [MAX_ROOM_CAPACITY, `Maximum allowed capacity is ${MAX_ROOM_CAPACITY}`]
    },
    occupants: [
        {
            name: String
        }
    ]
}, {
    timestamps: true
});

module.exports = mongoose.model("Room", roomSchema);
