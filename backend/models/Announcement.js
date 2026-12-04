const mongoose = require("mongoose");

const AnnouncementSchema = new mongoose.Schema({
    title:       { type: String, required: true, trim: true },
    body:        { type: String, required: true, trim: true },
    targetRole:  {
        type: String,
        enum: ["ALL", "STUDENT", "STAFF", "WARDEN", "HEADWARDEN", "INCHARGE", "WIFI_INCHARGE", "MAIN_ADMIN"],
        default: "ALL"
    },
    targetDepartmentIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Department" }],
    targetFloors: [{ type: String, trim: true }],
    targetBlocks: [{ type: String, trim: true }],
    targetRoomRange: {
        from: { type: String, default: "" },
        to: { type: String, default: "" }
    },
    priority:    { type: String, enum: ["LOW", "NORMAL", "HIGH", "URGENT"], default: "NORMAL" },
    isEmergency: { type: Boolean, default: false },
    isPublished: { type: Boolean, default: true },
    startsAt:    { type: Date, default: null },
    expiresAt:   { type: Date, default: null },
    createdBy:   { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    updatedBy:   { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    pinned:      { type: Boolean, default: false },
    acknowledgedBy: [{
        userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        acknowledgedAt: { type: Date, default: Date.now }
    }]
}, { timestamps: true });

AnnouncementSchema.index({ isPublished: 1, targetRole: 1, createdAt: -1 });

module.exports = mongoose.model("Announcement", AnnouncementSchema);
