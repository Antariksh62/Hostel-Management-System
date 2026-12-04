const mongoose = require("mongoose");

const WorkloadPolicySchema = new mongoose.Schema({
    maxActiveJobsPerEmployee: { type: Number, default: 10 },
    weightPending: { type: Number, default: 1 },
    weightOverdue: { type: Number, default: 2 },
    balancingStrategy: {
        type: String,
        enum: [
            "LEAST_ACTIVE_LOAD",
            "LOWEST_WORKLOAD",
            "ROUND_ROBIN",
            "PRIORITY_AWARE",
            "MANUAL_FALLBACK",
            "SKILL_WEIGHTED"
        ],
        default: "LOWEST_WORKLOAD"
    },
    autoAssignIndividual: { type: Boolean, default: true },
    ackDeadlineMinutes: { type: Number, default: 60 },
    autoReassignOnAckTimeout: { type: Boolean, default: false },
    slaMinutes: {
        emergency: { type: Number, default: 120 }, // 2 hours
        high: { type: Number, default: 360 },      // 6 hours
        normal: { type: Number, default: 1440 },   // 24 hours
        low: { type: Number, default: 2880 }       // 48 hours
    }
}, { _id: false });

const PriorityEscalationThresholdsSchema = new mongoose.Schema({
    emergency: { type: Number, default: 2 },   // 2 hours for urgent safety/emergency
    high: { type: Number, default: 12 },       // 12 hours for high priority
    normal: { type: Number, default: 48 },     // 48 hours (2 days) default standard threshold
    low: { type: Number, default: 72 }         // 72 hours (3 days) default low threshold
}, { _id: false });

const EscalationPolicySchema = new mongoose.Schema({
    unresolvedThresholdHours: { type: Number, default: 48 }, // 48-72 hours default standard threshold
    priorityThresholdsHours: {
        type: PriorityEscalationThresholdsSchema,
        default: () => ({ emergency: 2, high: 12, normal: 48, low: 72 })
    },
    ackDeadlineMinutes: { type: Number, default: 120 },       // 2 hours to acknowledge assignment
    startDeadlineMinutes: { type: Number, default: 240 },     // 4 hours to start work
    resolveDeadlineMinutes: { type: Number, default: 2880 },  // 48 hours to resolve
    reEscalationIntervalMinutes: { type: Number, default: 360 } // Repeat escalation every 6 hours
}, { _id: false });

const NotificationConfigSchema = new mongoose.Schema({
    notifySupervisor: {
        type: Boolean,
        default: true
    },
    notifyIncharge: {
        type: Boolean,
        default: true
    },
    notifyAssignedStaff: {
        type: Boolean,
        default: true
    },
    notifyCustomRecipients: {
        type: Boolean,
        default: true
    },
    events: {
        onNewComplaint: { type: Boolean, default: true },
        onAssignment: { type: Boolean, default: true },
        onUnassigned: { type: Boolean, default: true },
        onAckDelay: { type: Boolean, default: true },
        onStartDelay: { type: Boolean, default: true },
        onEscalation: { type: Boolean, default: true },
        onReassignment: { type: Boolean, default: true },
        onResolution: { type: Boolean, default: true }
    }
}, { _id: false });

const DepartmentSchema = new mongoose.Schema({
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
    description: {
        type: String,
        default: ""
    },
    template: {
        type: String,
        enum: [
            "PLUMBER", "ELECTRICIAN", "WORKSHOP", "CLEANING",
            "WIFI", "SECURITY", "ANTI_RAGGING", "GENERAL_STAFF"
        ],
        default: "GENERAL_STAFF"
    },
    modules: [{
        type: String,
        trim: true
    }],
    complaintCategories: [{
        type: String,
        trim: true
    }],
    supervisor: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    },
    notificationRecipients: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: "User"
    }],
    notificationConfig: {
        type: NotificationConfigSchema,
        default: () => ({})
    },
    workloadPolicy: {
        type: WorkloadPolicySchema,
        default: () => ({})
    },
    escalationPolicy: {
        type: EscalationPolicySchema,
        default: () => ({})
    },
    isActive: {
        type: Boolean,
        default: true
    },
    lifecycleStatus: {
        type: String,
        enum: ["DRAFT", "ACTIVE", "RETIRED"],
        default: "ACTIVE",
        index: true
    },
    retiredAt: {
        type: Date,
        default: null
    },
    retirementReason: {
        type: String,
        default: ""
    },
    retiredBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    },
    isSystem: {
        type: Boolean,
        default: false // Set to true for initial 7 core departments
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    }
}, { timestamps: true });

DepartmentSchema.index({ isActive: 1 });
DepartmentSchema.index({ complaintCategories: 1, isActive: 1 });

module.exports = mongoose.model("Department", DepartmentSchema);
