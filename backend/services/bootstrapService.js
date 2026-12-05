const bcrypt = require("bcryptjs");
const Department = require("../models/Department");
const { DashboardTemplate, DashboardInstance } = require("../models/DashboardInstance");
const ComplaintCategory = require("../models/ComplaintCategory");
const { User, MainAdmin } = require("../models/User");
const Complaint = require("../models/Complaint");
const { DEFAULT_FLAGS, SYSTEM_DEPARTMENT_FLAGS } = require("../utils/departmentPolicy");

const INITIAL_DEPARTMENTS = [
    {
        name: "Plumbing",
        code: "PLUMBING",
        description: "Hostel plumbing, pipe fittings, water supply lines, and sanitary maintenance.",
        template: "PLUMBER",
        modules: ["assigned_work", "work_history", "spatial_map", "materials"],
        complaintCategories: ["Plumbing", "Tap broken", "Water leakage", "Water not coming"],
        workloadPolicy: { maxActiveJobsPerEmployee: 10, weightPending: 1, weightOverdue: 2, balancingStrategy: "LEAST_ACTIVE_LOAD", autoAssignIndividual: true },
        escalationPolicy: { ackDeadlineMinutes: 120, startDeadlineMinutes: 240, resolveDeadlineMinutes: 1440, reEscalationIntervalMinutes: 360 },
        isSystem: true
    },
    {
        name: "Electrical",
        code: "ELECTRICAL",
        description: "Electrical infrastructure, lighting, fans, power sockets, and board maintenance.",
        template: "ELECTRICIAN",
        modules: ["assigned_work", "work_history", "spatial_map", "materials"],
        complaintCategories: ["Electrical", "Fan not working", "Socket damaged", "Switch broken"],
        workloadPolicy: { maxActiveJobsPerEmployee: 10, weightPending: 1, weightOverdue: 2, balancingStrategy: "LEAST_ACTIVE_LOAD", autoAssignIndividual: true },
        escalationPolicy: { ackDeadlineMinutes: 120, startDeadlineMinutes: 240, resolveDeadlineMinutes: 1440, reEscalationIntervalMinutes: 360 },
        isSystem: true
    },
    {
        name: "Workshop",
        code: "WORKSHOP",
        description: "Carpentry, metalwork, bed frames, study tables, cupboards, door hinges and locks.",
        template: "WORKSHOP",
        modules: ["assigned_work", "work_history", "spatial_map"],
        complaintCategories: ["Workshop", "Furniture", "Study table wobbling", "Bed frame broken", "Door hinge problem"],
        workloadPolicy: { maxActiveJobsPerEmployee: 10, weightPending: 1, weightOverdue: 2, balancingStrategy: "LEAST_ACTIVE_LOAD", autoAssignIndividual: true },
        escalationPolicy: { ackDeadlineMinutes: 180, startDeadlineMinutes: 360, resolveDeadlineMinutes: 2880, reEscalationIntervalMinutes: 720 },
        isSystem: true
    },
    {
        name: "Cleaning",
        code: "CLEANING",
        description: "Unified hostel cleaning, washrooms, corridors, premises, and waste clearance.",
        template: "CLEANING",
        modules: ["assigned_work", "work_history", "spatial_map"],
        complaintCategories: ["Cleaning", "Cleanliness", "Room cleaning", "Washroom cleaning"],
        workloadPolicy: { maxActiveJobsPerEmployee: 15, weightPending: 1, weightOverdue: 2, balancingStrategy: "LEAST_ACTIVE_LOAD", autoAssignIndividual: true },
        escalationPolicy: { ackDeadlineMinutes: 60, startDeadlineMinutes: 120, resolveDeadlineMinutes: 720, reEscalationIntervalMinutes: 240 },
        isSystem: true
    },
    {
        name: "Wi-Fi",
        code: "WIFI",
        description: "Hostel Wi-Fi network, access points, routers, authentication, and bandwidth monitoring.",
        template: "WIFI",
        modules: ["assigned_work", "network_monitor", "router_map", "work_history"],
        complaintCategories: ["Wi-Fi", "Internet", "Wi-Fi not working"],
        workloadPolicy: { maxActiveJobsPerEmployee: 20, weightPending: 1, weightOverdue: 2, balancingStrategy: "LEAST_ACTIVE_LOAD", autoAssignIndividual: true },
        escalationPolicy: { ackDeadlineMinutes: 60, startDeadlineMinutes: 120, resolveDeadlineMinutes: 720, reEscalationIntervalMinutes: 180 },
        isSystem: true
    },
    {
        name: "Security",
        code: "SECURITY",
        description: "Hostel security, entrance checkpoints, safety patrol, and incident management.",
        template: "SECURITY",
        modules: ["incident_reporting", "assigned_incidents", "incident_history"],
        complaintCategories: ["Security", "Security incident"],
        workloadPolicy: { maxActiveJobsPerEmployee: 5, weightPending: 1, weightOverdue: 3, balancingStrategy: "LEAST_ACTIVE_LOAD", autoAssignIndividual: true },
        escalationPolicy: { ackDeadlineMinutes: 30, startDeadlineMinutes: 60, resolveDeadlineMinutes: 360, reEscalationIntervalMinutes: 60 },
        isSystem: true
    },
    {
        name: "Anti-Ragging",
        code: "ANTI_RAGGING",
        description: "Confidential anti-ragging cell, incident investigations, hearings, and compliance tracking.",
        template: "ANTI_RAGGING",
        modules: ["confidential_cases", "investigation_workflow", "case_notes", "actions_taken"],
        complaintCategories: ["Anti-Ragging", "Ragging incident"],
        workloadPolicy: { maxActiveJobsPerEmployee: 5, weightPending: 1, weightOverdue: 3, balancingStrategy: "LEAST_ACTIVE_LOAD", autoAssignIndividual: true },
        escalationPolicy: { ackDeadlineMinutes: 15, startDeadlineMinutes: 30, resolveDeadlineMinutes: 1440, reEscalationIntervalMinutes: 120 },
        isSystem: true
    }
];

const INITIAL_TEMPLATES = [
    {
        templateId: "PLUMBER",
        name: "Plumbing Technician Dashboard",
        roleCode: "STAFF",
        description: "Operational view for assigned plumbing jobs, before/after photos, and materials used.",
        defaultModules: ["assigned_work", "work_history", "spatial_map"]
    },
    {
        templateId: "ELECTRICIAN",
        name: "Electrician Dashboard",
        roleCode: "STAFF",
        description: "Operational view for assigned electrical complaints, power safety, and work progress.",
        defaultModules: ["assigned_work", "work_history", "spatial_map"]
    },
    {
        templateId: "WORKSHOP",
        name: "Workshop Specialist Dashboard",
        roleCode: "STAFF",
        description: "Operational view for furniture, carpentry, and metal repairs.",
        defaultModules: ["assigned_work", "work_history", "spatial_map"]
    },
    {
        templateId: "CLEANING",
        name: "Cleaning Staff Dashboard",
        roleCode: "STAFF",
        description: "Operational view for assigned cleaning routines and inspections.",
        defaultModules: ["assigned_work", "work_history", "spatial_map"]
    },
    {
        templateId: "WIFI",
        name: "Wi-Fi Specialist Dashboard",
        roleCode: "WIFI_INCHARGE",
        description: "Operational view for Wi-Fi complaint queue, router map, and network diagnostics.",
        defaultModules: ["assigned_work", "network_monitor", "router_map", "work_history"]
    },
    {
        templateId: "SECURITY",
        name: "Security Personnel Dashboard",
        roleCode: "STAFF",
        description: "Operational view for assigned security incidents, location logging, and status tracking.",
        defaultModules: ["incident_reporting", "assigned_incidents", "incident_history"]
    },
    {
        templateId: "ANTI_RAGGING",
        name: "Anti-Ragging Confidential Portal",
        roleCode: "STAFF",
        description: "Strictly confidential portal for Anti-Ragging squad members with full case management.",
        defaultModules: ["confidential_cases", "investigation_workflow", "case_notes", "actions_taken"]
    },
    {
        templateId: "GENERAL_STAFF",
        name: "General Staff Dashboard",
        roleCode: "STAFF",
        description: "Standard operational view for assigned maintenance tasks.",
        defaultModules: ["assigned_work", "work_history"]
    }
];

async function bootstrapDepartmentsAndTemplates() {
    try {
        console.log("[BOOTSTRAP] Initializing Departments, Templates, and Categories...");

        // 1. Templates (seed-only: insert if missing, never overwrite admin customizations)
        for (const tmpl of INITIAL_TEMPLATES) {
            await DashboardTemplate.updateOne(
                { templateId: tmpl.templateId },
                { $setOnInsert: tmpl },
                { upsert: true }
            );
        }

        // 2. Departments (seed-only: preserve all admin-configured policies, categories, modules, and active state)
        const deptMap = {};
        for (const deptData of INITIAL_DEPARTMENTS) {
            await Department.updateOne(
                { code: deptData.code },
                { $setOnInsert: { ...deptData, flags: { ...DEFAULT_FLAGS, ...(SYSTEM_DEPARTMENT_FLAGS[deptData.code] || {}) } } },
                { upsert: true }
            );
            const dept = await Department.findOne({ code: deptData.code });
            deptMap[deptData.code] = dept;

            // Ensure at least one default DashboardInstance exists (seed-only)
            const defaultInstanceId = `${deptData.code}_INSTANCE_1`;
            await DashboardInstance.updateOne(
                { instanceId: defaultInstanceId },
                {
                    $setOnInsert: {
                        instanceId: defaultInstanceId,
                        name: `${deptData.name} Primary Workspace`,
                        departmentId: dept._id,
                        templateId: deptData.template,
                        activeModules: deptData.modules,
                        isActive: true
                    }
                },
                { upsert: true }
            );

            // 3. Categories for this department (seed-only: never overwrite isActive or steal ownership)
            for (const catName of deptData.complaintCategories) {
                const catCode = catName.toUpperCase().replace(/\s+/g, "_").replace(/[^A-Z0-9_]/g, "");
                const isConfidential = deptData.code === "ANTI_RAGGING";
                const existingCat = await ComplaintCategory.findOne({
                    $or: [{ code: catCode }, { name: catName }]
                }).lean();
                if (!existingCat) {
                    await ComplaintCategory.create({
                        name: catName,
                        code: catCode,
                        departmentId: dept._id,
                        description: `${catName} routed to ${deptData.name} Department`,
                        defaultPriority: isConfidential ? "Emergency" : (catName.includes("Water not") ? "High" : "Normal"),
                        isConfidential,
                        isActive: true
                    });
                }
            }
        }

        // 3b. Idempotent migrations: behaviour flags for departments created before flags existed,
        //     and legacy "Medium" category priority -> canonical "Normal"
        const unflagged = await Department.find({ flags: { $exists: false } }, "code").lean();
        for (const d of unflagged) {
            await Department.updateOne(
                { _id: d._id, flags: { $exists: false } },
                { $set: { flags: { ...DEFAULT_FLAGS, ...(SYSTEM_DEPARTMENT_FLAGS[d.code] || {}) } } }
            );
        }
        // Native update: the schema enum rejects "Medium", so a model query never matches the leftover rows.
        await ComplaintCategory.collection.updateMany({ defaultPriority: "Medium" }, { $set: { defaultPriority: "Normal" } });

        // 4. Initial MAIN_ADMIN bootstrap (controlled provisioning only — never silently promote existing accounts or use default passwords)
        const existingMainAdminCount = await User.countDocuments({ role: "MAIN_ADMIN", isActive: true });
        if (existingMainAdminCount === 0) {
            const mainAdminEmail = process.env.MAIN_ADMIN_EMAIL?.trim().toLowerCase();
            const mainAdminPassword = process.env.MAIN_ADMIN_PASSWORD;
            if (mainAdminEmail && mainAdminPassword && mainAdminPassword.length >= 8) {
                const existingAccount = await User.findOne({ email: mainAdminEmail });
                if (existingAccount) {
                    console.warn(`[BOOTSTRAP] ⚠️ Cannot bootstrap MAIN_ADMIN: an account with email ${mainAdminEmail} already exists with role ${existingAccount.role}. Silent privilege promotion is disabled.`);
                } else {
                    const salt = await bcrypt.genSalt(10);
                    const hashedPassword = await bcrypt.hash(mainAdminPassword, salt);
                    await MainAdmin.create({
                        name: "Main System Administrator",
                        email: mainAdminEmail,
                        password: hashedPassword,
                        role: "MAIN_ADMIN",
                        title: "Supreme System Administrator",
                        officeLocation: "Directorate Central Office",
                        isActive: true,
                        isAvailable: true,
                        dashboardPermissions: ["MAIN_ADMIN", "PLUMBING", "ELECTRICAL", "WORKSHOP", "CLEANING", "WIFI", "SECURITY", "ANTI_RAGGING"],
                        exportPermissions: true
                    });
                    console.log(`[BOOTSTRAP] ✅ Initial MAIN_ADMIN provisioned for configured MAIN_ADMIN_EMAIL.`);
                }
            } else {
                console.warn("[BOOTSTRAP] ⚠️ No active MAIN_ADMIN exists. Set MAIN_ADMIN_EMAIL and a strong MAIN_ADMIN_PASSWORD (>=8 chars) to provision the initial administrator.");
            }
        }

        // 5. Unlinked complaints (departmentId: null) are NOT auto-routed to Plumbing or guessed from text;
        // they remain safely in the administrative review queue.

        // 6. Demo staff accounts with well-known passwords: explicit local opt-in only, never in production
        const seedDemoStaff = process.env.NODE_ENV !== "production" && process.env.SEED_DEMO_STAFF === "true";
        if (!seedDemoStaff) {
            console.log("[BOOTSTRAP] ✅ System departments, categories and templates successfully synchronized (demo staff seeding disabled).");
            return;
        }
        const staffSeeds = [
            {
                name: "Santosh Plumber",
                email: "tech.plumber.537540@pict.edu",
                role: "STAFF",
                staffRole: "Plumber",
                deptCode: "PLUMBING",
                perms: ["PLUMBING"]
            },
            {
                name: "Rajesh Electrician",
                email: "electrician@pict.edu",
                role: "STAFF",
                staffRole: "Electrician",
                deptCode: "ELECTRICAL",
                perms: ["ELECTRICAL"]
            },
            {
                name: "Mohan Carpenter",
                email: "workshop.staff@pict.edu",
                role: "STAFF",
                staffRole: "Workshop Technician",
                deptCode: "WORKSHOP",
                perms: ["WORKSHOP"]
            },
            {
                name: "Sunita Housekeeper",
                email: "housekeeping.staff@pict.edu",
                role: "STAFF",
                staffRole: "Housekeeping Assistant",
                deptCode: "CLEANING",
                perms: ["CLEANING"]
            },
            {
                name: "Havaldar Raghunath",
                email: "security.guard.537540@pict.edu",
                role: "STAFF",
                staffRole: "Security Officer",
                deptCode: "SECURITY",
                perms: ["SECURITY"]
            },
            {
                name: "Prof. Kulkarni (Anti-Ragging IO)",
                email: "antiragging.prof.537540@pict.edu",
                role: "STAFF",
                staffRole: "Committee Member",
                deptCode: "ANTI_RAGGING",
                perms: ["ANTI_RAGGING"]
            },
            {
                name: "Wi-Fi In-Charge",
                email: "wifi@pict.edu",
                role: "WIFI_INCHARGE",
                staffRole: "Network Specialist",
                deptCode: "WIFI",
                perms: ["WIFI"]
            }
        ];

        const defaultStaffPassword = await bcrypt.hash("StaffPass123!", 10);
        for (const s of staffSeeds) {
            const dept = deptMap[s.deptCode] || await Department.findOne({ code: s.deptCode });
            const deptId = dept ? dept._id : null;
            let existing = await User.findOne({ email: s.email });
            if (!existing) {
                const pwd = s.email === "wifi@pict.edu"
                    ? await bcrypt.hash("Admin@123", 10)
                    : (s.email.includes("security") ? await bcrypt.hash("SecurityPass123!", 10) : (s.email.includes("antiragging") ? await bcrypt.hash("AntiRaggingPass123!", 10) : defaultStaffPassword));
                await User.create({
                    name: s.name,
                    email: s.email,
                    password: pwd,
                    role: s.role,
                    staffRole: s.staffRole,
                    departmentId: deptId,
                    authorizedDepartments: deptId ? [deptId] : [],
                    dashboardPermissions: s.perms,
                    isActive: true,
                    isAvailable: true
                });
                console.log(`[BOOTSTRAP] ✅ Seeded active staff: ${s.email} for ${s.deptCode}`);
            }
        }

        console.log("[BOOTSTRAP] ✅ System departments, categories and templates successfully synchronized.");
    } catch (err) {
        console.error("[BOOTSTRAP] ❌ Error initializing system:", err);
    }
}

module.exports = {
    bootstrapDepartmentsAndTemplates,
    INITIAL_DEPARTMENTS,
    INITIAL_TEMPLATES
};
