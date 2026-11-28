const mongoose = require("mongoose");

const RolePermissionSchema = new mongoose.Schema({
    role: {
        type: String,
        required: true,
        unique: true,
        uppercase: true,
        trim: true
    },
    displayName: {
        type: String,
        default: ""
    },
    description: {
        type: String,
        default: ""
    },
    isSystem: {
        type: Boolean,
        default: false
    },
    scope: {
        type: String,
        enum: ["INSTITUTION", "HOSTEL", "DEPARTMENT", "OWN"],
        default: "INSTITUTION"
    },
    permissions: [{
        type: String,
        uppercase: true,
        trim: true
    }],
    updatedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User"
    },
    updatedAt: {
        type: Date,
        default: Date.now
    }
}, { timestamps: true });

module.exports = mongoose.model("RolePermission", RolePermissionSchema);
