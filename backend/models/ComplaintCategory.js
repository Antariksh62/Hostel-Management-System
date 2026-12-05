const mongoose = require("mongoose");

const ComplaintCategorySchema = new mongoose.Schema({
    name: {
        type: String,
        required: true,
        unique: true,
        trim: true
    },
    code: {
        type: String,
        required: true,
        unique: true,
        uppercase: true,
        trim: true
    },
    departmentId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Department",
        required: true
    },
    description: {
        type: String,
        default: ""
    },
    defaultPriority: {
        type: String,
        enum: ["Low", "Normal", "High", "Emergency"],
        default: "Normal",
        set: (v) => (v === "Medium" ? "Normal" : v)
    },
    isConfidential: {
        type: Boolean,
        default: false // e.g. for Anti-Ragging categories
    },
    isActive: {
        type: Boolean,
        default: true
    },
    routingKeywords: [{
        type: String,
        trim: true,
        lowercase: true
    }],
    intakeSchema: [{
        key: { type: String, required: true, trim: true },
        label: { type: String, required: true, trim: true },
        type: { type: String, enum: ["text", "number", "select"], default: "text" },
        required: { type: Boolean, default: false },
        options: [{ type: String, trim: true }]
    }],
    workflow: {
        requireAfterPhoto: { type: Boolean, default: false },
        requireStudentConfirmation: { type: Boolean, default: true },
        autoCloseDays: { type: Number, default: null },
        reopenLimit: { type: Number, default: null },
        subStatuses: [{ type: String, trim: true }]
    }
}, { timestamps: true });

ComplaintCategorySchema.pre("validate", function () {
    if (this.defaultPriority === "Medium") this.defaultPriority = "Normal";
});

ComplaintCategorySchema.index({ departmentId: 1, isActive: 1 });

module.exports = mongoose.model("ComplaintCategory", ComplaintCategorySchema);
