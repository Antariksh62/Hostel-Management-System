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
            "MANUAL_TRIAGE",
            "SHIFT_AWARE",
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

const EscalationChainLevelSchema = new mongoose.Schema({
    order: { type: Number, default: 1 },
    afterMinutes: { type: Number, required: true, min: 5 },
    condition: { type: String, enum: ["UNACKNOWLEDGED", "UNSTARTED", "UNRESOLVED", "REOPENED"], required: true },
    actions: [{ type: String, enum: ["NOTIFY", "REASSIGN", "RAISE_PRIORITY"] }],
    notifyRoles: [{ type: String, trim: true, uppercase: true }]
}, { _id: false });

const RoutingRuleSchema = new mongoose.Schema({
    floors: [{ type: String, trim: true }],
    category: { type: String, default: "", trim: true },
    assignTo: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }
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

// Behaviour flags (see utils/departmentPolicy.js). No top-level default: absent flags resolve to system defaults.
const DepartmentFlagsSchema = new mongoose.Schema({
    confidential: { type: Boolean, default: false },
    securityDesk: { type: Boolean, default: false },
    networkService: { type: Boolean, default: false },
    requiresRoom: { type: Boolean, default: true },
    allowsNonResidents: { type: Boolean, default: false },
    anonymousAllowed: { type: Boolean, default: false }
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
    permissions: {
        viewDept: { type: Boolean, default: true },
        viewComplaints: { type: Boolean, default: true },
        createComplaints: { type: Boolean, default: true },
        assignStaff: { type: Boolean, default: true },
        manageStaff: { type: Boolean, default: true },
        slaConfig: { type: Boolean, default: true },
        viewReports: { type: Boolean, default: true },
        exportLogs: { type: Boolean, default: false }
    },
    accessRoles: [{
        type: String,
        trim: true,
        uppercase: true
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
    // When non-empty, replaces the default threshold checks with ordered levels
    escalationChain: { type: [EscalationChainLevelSchema], default: undefined },
    routingRules: { type: [RoutingRuleSchema], default: undefined },
    businessHoursSla: { type: Boolean, default: false },
    flags: {
        type: DepartmentFlagsSchema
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
