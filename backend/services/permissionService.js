const RolePermission = require("../models/RolePermission");
const PermissionAudit = require("../models/PermissionAudit");
const AuditLog = require("../models/AuditLog");
const { User } = require("../models/User");

// 1. COMPREHENSIVE 15-CATEGORY PERMISSION CATALOG
const PERMISSION_CATALOG = [
    // 1. Dashboard access
    {
        id: "dashboard:main_admin",
        name: "Main Admin Dashboard",
        category: "Dashboard access",
        action: "View",
        description: "Access Central System Administration and Global Operations Console",
        scope: "Global administrative visibility and system control",
        consequences: "Grants access to high-level campus telemetry, server health, and administrative views.",
        isHighPrivilege: true
    },
    {
        id: "dashboard:incharge",
        name: "Hostel Incharge Dashboard",
        category: "Dashboard access",
        action: "View",
        description: "Access Hostel Incharge operational control and administrative oversight",
        scope: "Hostel-wide operational management",
        consequences: "Grants access to hostel metrics, staff workload, and operational summaries.",
        isHighPrivilege: false
    },
    {
        id: "dashboard:head_warden",
        name: "Head Warden Dashboard",
        category: "Dashboard access",
        action: "View",
        description: "Access Head Warden administrative and disciplinary views",
        scope: "Hostel-wide warden administration",
        consequences: "Grants access to block occupancy, attendance, and student disciplinary records.",
        isHighPrivilege: false
    },
    {
        id: "dashboard:warden",
        name: "Warden Dashboard",
        category: "Dashboard access",
        action: "View",
        description: "Access resident complaints, room view, and daily hostel maintenance",
        scope: "Block-level warden operations",
        consequences: "Allows warden to view tickets and monitor floor complaints.",
        isHighPrivilege: false
    },
    {
        id: "dashboard:staff",
        name: "Staff / Technician Dashboard",
        category: "Dashboard access",
        action: "View",
        description: "Access technician dispatch queue, job cards, and resolution forms",
        scope: "Department technician queue",
        consequences: "Permits maintenance staff to view assigned work orders.",
        isHighPrivilege: false
    },
    {
        id: "dashboard:student",
        name: "Student Portal",
        category: "Dashboard access",
        action: "View",
        description: "Access student complaint filing, status tracking, and room information",
        scope: "Individual student profile and room",
        consequences: "Permits student to report maintenance requests and view notifications.",
        isHighPrivilege: false
    },
    {
        id: "dashboard:security",
        name: "Security Desk",
        category: "Dashboard access",
        action: "View",
        description: "Access campus security console, gate logs, and incident logging",
        scope: "Perimeter and campus gate operations",
        consequences: "Allows security officers to record gate entries and safety incidents.",
        isHighPrivilege: false
    },
    {
        id: "dashboard:anti_ragging",
        name: "Anti-Ragging Console",
        category: "Dashboard access",
        action: "View",
        description: "Access strictly confidential anti-ragging squad investigation console",
        scope: "Confidential institutional protection",
        consequences: "Grants view access to sensitive complaints subject to statutory non-disclosure.",
        isHighPrivilege: true
    },
    {
        id: "dashboard:wifi",
        name: "Wi-Fi Cell Dashboard",
        category: "Dashboard access",
        action: "View",
        description: "Access network complaints, access point monitoring, and connectivity status",
        scope: "Campus IT & network infrastructure",
        consequences: "Allows network engineers to monitor network tickets.",
        isHighPrivilege: false
    },

    // 2. User management
    {
        id: "users:view",
        name: "View User Accounts",
        category: "User management",
        action: "View",
        description: "View user profiles, contact information, and directory across roles",
        scope: "Campus-wide user directory",
        consequences: "Permits viewing institutional email, phone, and role data for registered accounts.",
        isHighPrivilege: false
    },
    {
        id: "users:create",
        name: "Create User Accounts",
        category: "User management",
        action: "Create",
        description: "Create and onboard new accounts (students, staff, wardens, security, admins)",
        scope: "Account provisioning",
        consequences: "Enables creating accounts with access to university resources.",
        isHighPrivilege: true
    },
    {
        id: "users:edit",
        name: "Edit User Profiles",
        category: "User management",
        action: "Edit",
        description: "Update user contact information, designations, shifts, and department assignments",
        scope: "User record modifications",
        consequences: "Allows modifying user profile data and contact records.",
        isHighPrivilege: true
    },
    {
        id: "users:deactivate",
        name: "Deactivate User Accounts",
        category: "User management",
        action: "Deactivate",
        description: "Deactivate or restore user accounts and revoke active login sessions",
        scope: "Authentication and session revocation",
        consequences: "Prevents account from logging in and invalidates active refresh tokens immediately.",
        isHighPrivilege: true
    },
    {
        id: "users:reset_password",
        name: "Reset User Passwords",
        category: "User management",
        action: "Configure",
        description: "Directly reset user passwords and invalidate previous session tokens",
        scope: "Security credential override",
        consequences: "Provisions a new password and severs all existing browser sessions.",
        isHighPrivilege: true
    },
    {
        id: "roles:manage",
        name: "Manage Roles & Permissions",
        category: "User management",
        action: "Configure",
        description: "Configure role-based access control matrix and individual user overrides",
        scope: "Institutional RBAC policy",
        consequences: "Supreme administrative privilege: can alter permissions across the entire system.",
        isHighPrivilege: true
    },

    // 3. Student management
    {
        id: "students:view",
        name: "View Student Roster",
        category: "Student management",
        action: "View",
        description: "View student directory, academic year, branch, and parent contacts",
        scope: "Student demographic records",
        consequences: "Allows inspecting student enrollment details.",
        isHighPrivilege: false
    },
    {
        id: "students:create",
        name: "Enroll Students",
        category: "Student management",
        action: "Create",
        description: "Directly enroll new students and allocate institutional PRN credentials",
        scope: "Student admission registration",
        consequences: "Enrolls new students into the hostel system.",
        isHighPrivilege: false
    },
    {
        id: "students:edit",
        name: "Edit Student Records",
        category: "Student management",
        action: "Edit",
        description: "Update student branch, guardian numbers, and academic standing",
        scope: "Student data updates",
        consequences: "Modifies registered emergency and guardian phone numbers.",
        isHighPrivilege: false
    },
    {
        id: "students:admission_manage",
        name: "Manage Admissions & Eligibility",
        category: "Student management",
        action: "Configure",
        description: "Approve, reject, or revoke student admission eligibility on the Student Roster",
        scope: "Hostel admission authorization",
        consequences: "Determines whether students can log into and occupy the hostel.",
        isHighPrivilege: true
    },
    {
        id: "students:export",
        name: "Export Student Data",
        category: "Student management",
        action: "Export",
        description: "Export student roster and demographic summaries to CSV or Excel",
        scope: "Student data reporting",
        consequences: "Enables downloading student PII for institutional reporting.",
        isHighPrivilege: true
    },

    // 4. Room management
    {
        id: "rooms:view",
        name: "View Room Inventory",
        category: "Room management",
        action: "View",
        description: "View the authoritative 77-room hostel inventory, floor maps, and occupancy status",
        scope: "Room inventory status",
        consequences: "Allows inspecting bed occupancy across floors 1 to 5.",
        isHighPrivilege: false
    },
    {
        id: "rooms:allocate",
        name: "Allocate Rooms to Students",
        category: "Room management",
        action: "Assign",
        description: "Assign enrolled students to vacant beds in the 77-room inventory (occupancy < 2)",
        scope: "Bed and room assignment",
        consequences: "Places students into specific rooms and updates occupancy counts.",
        isHighPrivilege: true
    },
    {
        id: "rooms:transfer",
        name: "Transfer Student Rooms",
        category: "Room management",
        action: "Transfer",
        description: "Reallocate students between rooms with historical room movement logging",
        scope: "Room transfer workflow",
        consequences: "Moves student from current room to a target room and records audit entry.",
        isHighPrivilege: true
    },
    {
        id: "rooms:manage_layout",
        name: "Manage Hostel Layout",
        category: "Room management",
        action: "Configure",
        description: "Add, re-configure, block for maintenance, and retire hostel rooms and their bed capacities",
        scope: "Physical hostel layout",
        consequences: "Changes how many students each room can hold and which rooms accept new allocations.",
        isHighPrivilege: true
    },
    {
        id: "rooms:vacate",
        name: "Vacate & Checkout Rooms",
        category: "Room management",
        action: "Resolve",
        description: "Check out students, vacate rooms, and mark beds as available",
        scope: "Room checkout management",
        consequences: "Frees up occupancy in the 77-room inventory.",
        isHighPrivilege: true
    },

    // 5. Department management
    {
        id: "departments:view",
        name: "View Departments",
        category: "Department management",
        action: "View",
        description: "View maintenance departments, SLAs, and active workloads",
        scope: "Department monitoring",
        consequences: "Enables inspecting department statistics and staff counts.",
        isHighPrivilege: false
    },
    {
        id: "departments:create",
        name: "Create Department",
        category: "Department management",
        action: "Create",
        description: "Create new operational maintenance departments and service teams",
        scope: "Operational team creation",
        consequences: "Creates a new routing queue for tickets and staff assignments.",
        isHighPrivilege: true
    },
    {
        id: "departments:edit",
        name: "Edit Department Settings",
        category: "Department management",
        action: "Edit",
        description: "Update department description, working hours, and templates",
        scope: "Department configuration",
        consequences: "Alters department metadata and active operational flags.",
        isHighPrivilege: true
    },
    {
        id: "departments:configure",
        name: "Configure Complaint Categories",
        category: "Department management",
        action: "Configure",
        description: "Add, modify, or remove service issue categories and default priorities",
        scope: "Ticket routing taxonomy",
        consequences: "Defines categories available to students when filing complaints.",
        isHighPrivilege: false
    },

    // 6. Staff management
    {
        id: "staff:view",
        name: "View Staff Roster",
        category: "Staff management",
        action: "View",
        description: "View maintenance technicians, availability status, and department rosters",
        scope: "Technician directory",
        consequences: "Allows seeing technician schedules, phone numbers, and assignments.",
        isHighPrivilege: false
    },
    {
        id: "staff:create",
        name: "Onboard Staff Members",
        category: "Staff management",
        action: "Create",
        description: "Create new technician and supervisor accounts in maintenance departments",
        scope: "Maintenance staff onboarding",
        consequences: "Adds new personnel eligible for complaint dispatches.",
        isHighPrivilege: true
    },
    {
        id: "staff:edit",
        name: "Edit Staff Details",
        category: "Staff management",
        action: "Edit",
        description: "Update technician designation, phone, availability reason, and department",
        scope: "Staff profile modification",
        consequences: "Changes staff contact info and department assignment.",
        isHighPrivilege: false
    },
    {
        id: "staff:deactivate",
        name: "Deactivate Staff Accounts",
        category: "Staff management",
        action: "Deactivate",
        description: "Deactivate maintenance staff and prevent new complaint assignments",
        scope: "Staff lifecycle management",
        consequences: "Removes technician from dispatch eligibility and blocks login.",
        isHighPrivilege: true
    },
    {
        id: "staff:supervisor_toggle",
        name: "Assign Department Supervisor",
        category: "Staff management",
        action: "Configure",
        description: "Promote technician to department supervisor or remove supervisor status",
        scope: "Supervisor authority",
        consequences: "Grants technician authority to assign tickets to peers in their department.",
        isHighPrivilege: true
    },

    // 7. Complaint management
    {
        id: "complaints:view",
        name: "View Complaints",
        category: "Complaint management",
        action: "View",
        description: "View complaint records, descriptions, attachments, and status history",
        scope: "Ticket visibility",
        consequences: "Allows user to inspect maintenance complaints according to their role.",
        isHighPrivilege: false
    },
    {
        id: "complaints:create",
        name: "File Complaints",
        category: "Complaint management",
        action: "Create",
        description: "Submit new maintenance complaints with photos and priority levels",
        scope: "Complaint submission",
        consequences: "Dispatches a new maintenance request into the department queue.",
        isHighPrivilege: false
    },
    {
        id: "complaints:edit",
        name: "Edit Complaints",
        category: "Complaint management",
        action: "Edit",
        description: "Update complaint descriptions, priority, or administrative notes",
        scope: "Complaint modification",
        consequences: "Modifies ticket details and administrative annotations.",
        isHighPrivilege: false
    },
    {
        id: "complaints:resolve",
        name: "Resolve Complaints",
        category: "Complaint management",
        action: "Resolve",
        description: "Mark complaints resolved with resolution notes and completion photos",
        scope: "Work completion sign-off",
        consequences: "Changes complaint status to RESOLVED and calculates SLA duration.",
        isHighPrivilege: false
    },
    {
        id: "complaints:reopen",
        name: "Reopen Complaints",
        category: "Complaint management",
        action: "Resolve",
        description: "Reopen unsatisfied or improperly completed complaints for rework",
        scope: "Complaint dispute handling",
        consequences: "Returns ticket to active queue for further technician attention.",
        isHighPrivilege: false
    },
    {
        id: "complaints:export",
        name: "Export Complaint Data",
        category: "Complaint management",
        action: "Export",
        description: "Export complaint records, SLA compliance, and resolution histories to CSV",
        scope: "Maintenance reporting",
        consequences: "Downloads operational complaint history for administrative analysis.",
        isHighPrivilege: true
    },

    // 8. Staff assignment and reassignment
    {
        id: "complaints:assign",
        name: "Assign Complaints",
        category: "Staff assignment and reassignment",
        action: "Assign",
        description: "Assign pending complaints to specific department technicians",
        scope: "Work order dispatch",
        consequences: "Notifies technician and places ticket in their active job queue.",
        isHighPrivilege: false
    },
    {
        id: "complaints:reassign",
        name: "Reassign Complaints",
        category: "Staff assignment and reassignment",
        action: "Assign",
        description: "Reassign ongoing complaints from one technician to another",
        scope: "Workload redistribution",
        consequences: "Transfers active ticket responsibility to another technician.",
        isHighPrivilege: false
    },
    {
        id: "complaints:transfer_work",
        name: "Bulk Transfer Workload",
        category: "Staff assignment and reassignment",
        action: "Transfer",
        description: "Bulk transfer all active complaints from an absent technician to another",
        scope: "Emergency queue handoff",
        consequences: "Transfers entire in-progress queue between staff members.",
        isHighPrivilege: true
    },

    // 9. Anti-Ragging case management (Confidential)
    {
        id: "antiragging:view",
        name: "View Anti-Ragging Cases",
        category: "Anti-Ragging case management",
        action: "View",
        description: "View confidential anti-ragging incident reports and investigation details",
        scope: "Strictly confidential legal investigation",
        consequences: "HIGH RISK: Exposes confidential student identity and disciplinary reports.",
        isHighPrivilege: true
    },
    {
        id: "antiragging:create",
        name: "Submit Anti-Ragging Report",
        category: "Anti-Ragging case management",
        action: "Create",
        description: "Submit confidential anti-ragging incident complaints or anonymous reports",
        scope: "Confidential case creation",
        consequences: "Immediately alerts anti-ragging committee and locks records in confidential vault.",
        isHighPrivilege: true
    },
    {
        id: "antiragging:investigate",
        name: "Record Investigation Notes",
        category: "Anti-Ragging case management",
        action: "Edit",
        description: "Add confidential investigation findings, witness testimonies, and evidence",
        scope: "Formal disciplinary proceedings",
        consequences: "Records legally binding investigation evidence into the sealed vault.",
        isHighPrivilege: true
    },
    {
        id: "antiragging:resolve",
        name: "Resolve & Close Anti-Ragging Cases",
        category: "Anti-Ragging case management",
        action: "Resolve",
        description: "Formally close anti-ragging complaints with institutional committee verdict",
        scope: "Disciplinary closure",
        consequences: "Closes legal complaint and records final institutional sanction.",
        isHighPrivilege: true
    },

    // 10. Security operations
    {
        id: "security:view",
        name: "View Security Operations",
        category: "Security operations",
        action: "View",
        description: "View security checkpoint logs, gate activity, and perimeter incident reports",
        scope: "Campus safety monitoring",
        consequences: "Enables inspecting campus security patrol logs.",
        isHighPrivilege: false
    },
    {
        id: "security:create_incident",
        name: "Log Security Incidents",
        category: "Security operations",
        action: "Create",
        description: "Record perimeter breaches, suspicious activity, and late student entries",
        scope: "Incident recording",
        consequences: "Creates an official security report with timestamp and gate officer note.",
        isHighPrivilege: false
    },
    {
        id: "security:resolve_incident",
        name: "Resolve Security Incidents",
        category: "Security operations",
        action: "Resolve",
        description: "Close security incidents with resolution notes and verification",
        scope: "Incident resolution",
        consequences: "Marks security threat addressed and archived.",
        isHighPrivilege: false
    },

    // 11. SLA configuration
    {
        id: "sla:view",
        name: "View SLA Thresholds",
        category: "SLA configuration",
        action: "View",
        description: "View department resolution target hours, warning limits, and SLA breaches",
        scope: "Service quality metrics",
        consequences: "Allows inspecting response deadlines for maintenance complaints.",
        isHighPrivilege: false
    },
    {
        id: "sla:configure",
        name: "Configure SLA Rules",
        category: "SLA configuration",
        action: "Configure",
        description: "Adjust department resolution SLA hours, priority weights, and breach thresholds",
        scope: "Institutional SLA policy",
        consequences: "Changes resolution deadlines and automated escalation triggers.",
        isHighPrivilege: true
    },

    // 12. Escalation management
    {
        id: "escalations:view",
        name: "View Escalations",
        category: "Escalation management",
        action: "View",
        description: "View overdue complaints, SLA breach notifications, and supervisor alerts",
        scope: "Overdue complaint monitoring",
        consequences: "Shows all tickets requiring administrative intervention.",
        isHighPrivilege: false
    },
    {
        id: "escalations:trigger",
        name: "Trigger Manual Escalation",
        category: "Escalation management",
        action: "Assign",
        description: "Manually force a complaint to escalate to Warden or Incharge level",
        scope: "Priority escalation",
        consequences: "Elevates complaint priority and alerts hostel management.",
        isHighPrivilege: false
    },
    {
        id: "escalations:override",
        name: "Acknowledge / Override Escalations",
        category: "Escalation management",
        action: "Resolve",
        description: "Acknowledge escalated tickets, grant deadline extensions, or override alarms",
        scope: "Escalation resolution",
        consequences: "Resets or extends SLA clocks on escalated complaints.",
        isHighPrivilege: true
    },

    // 13. Reports and analytics
    {
        id: "reports:view",
        name: "View Analytics & Heatmaps",
        category: "Reports and analytics",
        action: "View",
        description: "View department resolution times, floor heatmaps, and technician KPIs",
        scope: "Operational analytics",
        consequences: "Permits inspecting performance trends across departments.",
        isHighPrivilege: false
    },
    {
        id: "reports:export",
        name: "Export Performance Reports",
        category: "Reports and analytics",
        action: "Export",
        description: "Export monthly KPI reports, vendor performance, and department metrics",
        scope: "Executive reporting",
        consequences: "Generates comprehensive downloadable management summaries.",
        isHighPrivilege: true
    },

    // 14. Audit logs
    {
        id: "audit:view",
        name: "View System Audit Logs",
        category: "Audit logs",
        action: "View",
        description: "View immutable audit logs of administrative actions and user status changes",
        scope: "Institutional audit trail",
        consequences: "Permits inspecting administrative timestamps and actor identities.",
        isHighPrivilege: false
    },
    {
        id: "audit:export",
        name: "Export Audit Logs",
        category: "Audit logs",
        action: "Export",
        description: "Export audit trails for external compliance and institutional verification",
        scope: "Compliance export",
        consequences: "Downloads full system audit records.",
        isHighPrivilege: true
    },

    // 15. System configuration
    {
        id: "system:view_health",
        name: "View System Health & Telemetry",
        category: "System configuration",
        action: "View",
        description: "View database latency, memory consumption, and active Socket.IO connections",
        scope: "Infrastructure diagnostics",
        consequences: "Permits monitoring real-time server and database health.",
        isHighPrivilege: false
    },
    {
        id: "system:manage_outbox",
        name: "Manage Socket Outbox",
        category: "System configuration",
        action: "Configure",
        description: "Drain, replay, or recover offline Socket.IO event outbox records",
        scope: "Real-time communication queue",
        consequences: "Forces re-emission of queued events to campus clients.",
        isHighPrivilege: true
    },
    {
        id: "system:manage_media",
        name: "Clean Orphaned Media",
        category: "System configuration",
        action: "Configure",
        description: "Execute garbage collection on unlinked photo attachments and disk storage",
        scope: "Disk and storage management",
        consequences: "Deletes unreferenced files from server disk storage.",
        isHighPrivilege: true
    },
    {
        id: "system:evict_sessions",
        name: "Evict User Sessions",
        category: "System configuration",
        action: "Deactivate",
        description: "Force disconnect user Socket.IO connections and terminate active tokens",
        scope: "Security session eviction",
        consequences: "Immediately severs client connections across campus devices.",
        isHighPrivilege: true
    }
];

// All permission IDs list
const ALL_PERMISSION_IDS = PERMISSION_CATALOG.map(p => p.id);

// 2. DEFAULT ROLE PERMISSIONS
const DEFAULT_ROLE_PERMISSIONS = {
    MAIN_ADMIN: [...ALL_PERMISSION_IDS],

    INCHARGE: [
        "dashboard:incharge", "dashboard:warden", "dashboard:staff",
        "users:view",
        "students:view", "students:create", "students:edit", "students:admission_manage", "students:export",
        "rooms:view", "rooms:allocate", "rooms:transfer", "rooms:vacate",
        "departments:view", "departments:edit", "departments:configure",
        "staff:view", "staff:edit", "staff:supervisor_toggle",
        "complaints:view", "complaints:create", "complaints:edit", "complaints:resolve", "complaints:reopen", "complaints:export",
        "complaints:assign", "complaints:reassign", "complaints:transfer_work",
        // NOTE: antiragging:* permissions intentionally EXCLUDED from INCHARGE default.
        // Anti-Ragging is a strictly confidential workflow. INCHARGE must be explicitly
        // granted ANTI_RAGGING via dashboardPermissions to access those records.
        "security:view", "security:create_incident", "security:resolve_incident",
        "sla:view", "sla:configure",
        "escalations:view", "escalations:trigger", "escalations:override",
        "reports:view", "reports:export",
        "audit:view",
        "system:view_health"
    ],

    HEADWARDEN: [
        "dashboard:head_warden", "dashboard:warden", "dashboard:staff",
        "users:view",
        "students:view", "students:edit", "students:admission_manage", "students:export",
        "rooms:view", "rooms:allocate", "rooms:transfer", "rooms:vacate",
        "departments:view",
        "staff:view",
        "complaints:view", "complaints:create", "complaints:edit", "complaints:resolve", "complaints:reopen", "complaints:export",
        "complaints:assign", "complaints:reassign",
        "security:view", "security:create_incident", "security:resolve_incident",
        "sla:view",
        "escalations:view", "escalations:trigger", "escalations:override",
        "reports:view", "reports:export",
        "audit:view",
        "system:view_health"
    ],

    // Notice: WARDEN has NO rooms:allocate, NO rooms:transfer, NO rooms:vacate by default (Requirement 3)
    WARDEN: [
        "dashboard:warden",
        "students:view",
        "rooms:view",
        "departments:view",
        "staff:view",
        "complaints:view", "complaints:create", "complaints:resolve", "complaints:reopen",
        "complaints:assign", "complaints:reassign",
        "security:view", "security:create_incident",
        "sla:view",
        "escalations:view", "escalations:trigger",
        "reports:view"
    ],

    STAFF: [
        "dashboard:staff",
        "staff:view",
        "complaints:view", "complaints:resolve"
    ],

    STUDENT: [
        "dashboard:student",
        "complaints:view", "complaints:create"
    ],

    SECURITY: [
        "dashboard:security",
        "security:view", "security:create_incident", "security:resolve_incident"
    ],

    ANTI_RAGGING: [
        "dashboard:anti_ragging",
        "antiragging:view", "antiragging:create", "antiragging:investigate", "antiragging:resolve"
    ],

    WIFI_INCHARGE: [
        "dashboard:wifi",
        "complaints:view", "complaints:resolve",
        "reports:view"
    ]
};

// 3. SERVICE FUNCTIONS

/**
 * Retrieves the configured permissions for a role from the database.
 * Falls back to default permissions if not configured.
 */
async function getRolePermissions(role) {
    if (!role) return [];
    const normalizedRole = String(role).toUpperCase().trim();
    try {
        const record = await RolePermission.findOne({ role: normalizedRole }).lean();
        if (record && Array.isArray(record.permissions)) {
            return record.permissions;
        }
    } catch (_) {}
    return DEFAULT_ROLE_PERMISSIONS[normalizedRole] || [];
}

/**
 * Calculates effective permissions for a user:
 * Effective = (Role Permissions UNION Granted Permissions) EXCEPT Revoked Permissions
 */
async function getEffectivePermissions(user) {
    if (!user) return [];

    let basePerms = [];

    // 1. Primary role
    const primaryRole = String(user.role || "").toUpperCase().trim();
    if (primaryRole) {
        basePerms = await getRolePermissions(primaryRole);
    }

    // 2. Specialized role clearances (e.g. Staff with SECURITY or ANTI_RAGGING clearances)
    if (Array.isArray(user.dashboardPermissions)) {
        if (user.dashboardPermissions.includes("SECURITY")) {
            const secPerms = await getRolePermissions("SECURITY");
            basePerms = [...basePerms, ...secPerms];
        }
        if (user.dashboardPermissions.includes("ANTI_RAGGING")) {
            const arPerms = await getRolePermissions("ANTI_RAGGING");
            basePerms = [...basePerms, ...arPerms];
        }
        if (user.dashboardPermissions.includes("WIFI_INCHARGE")) {
            const wifiPerms = await getRolePermissions("WIFI_INCHARGE");
            basePerms = [...basePerms, ...wifiPerms];
        }
    }

    // Deduplicate and uppercase all permissions uniformly
    const effectiveSet = new Set(basePerms.map(p => String(p).toUpperCase().trim()));

    // 3. User-specific explicit grants
    if (Array.isArray(user.grantedPermissions)) {
        for (const p of user.grantedPermissions) {
            effectiveSet.add(p.toUpperCase().trim());
        }
    }

    // 3b. Active temporary acting delegations (auto-expired if past endsAt)
    const uid = user._id || user.id;
    if (uid) {
        try {
            const ActingDelegation = require("../models/ActingDelegation");
            const now = new Date();
            const activeDelegations = await ActingDelegation.find({
                delegatee: uid,
                status: "ACTIVE",
                startsAt: { $lte: now },
                endsAt: { $gt: now }
            }).select("delegatedPermissions").lean();
            for (const del of activeDelegations) {
                for (const p of (del.delegatedPermissions || [])) {
                    effectiveSet.add(String(p).toUpperCase().trim());
                }
            }
        } catch (_) {}
    }

    // 4. User-specific explicit restrictions (revocations take precedence over role and grants)
    if (Array.isArray(user.revokedPermissions)) {
        for (const p of user.revokedPermissions) {
            effectiveSet.delete(p.toUpperCase().trim());
        }
    }

    // Filter unregistered or obsolete permissions gracefully (Section 1 edge case 9)
    const upperCatalogIds = ALL_PERMISSION_IDS.map(id => id.toUpperCase());
    const effective = Array.from(effectiveSet).filter(p => upperCatalogIds.includes(p));

    // Immutable guardrail: students never hold staff/management capabilities, whatever the matrix says
    if (primaryRole === "STUDENT") {
        const { STUDENT_ALLOWED_CAPABILITIES } = require("./accessPolicy");
        return effective.filter(p => STUDENT_ALLOWED_CAPABILITIES.includes(p));
    }
    return effective;
}

function assertStudentCapability(role, cleanPerm) {
    const { STUDENT_ALLOWED_CAPABILITIES } = require("./accessPolicy");
    if (role === "STUDENT" && !STUDENT_ALLOWED_CAPABILITIES.includes(cleanPerm)) {
        throw new Error(`Guardrail: students can never be granted '${cleanPerm}'. Allowed student capabilities: ${STUDENT_ALLOWED_CAPABILITIES.join(", ")}.`);
    }
}

/**
 * Returns all active system and custom roles configured in the system.
 */
async function getAllConfiguredRoles() {
    const systemRoles = [
        "MAIN_ADMIN", "INCHARGE", "HEADWARDEN", "WARDEN", "STAFF",
        "STUDENT", "SECURITY", "ANTI_RAGGING", "WIFI_INCHARGE"
    ];

    const customRecords = await RolePermission.find({ isSystem: { $ne: true }, role: { $nin: systemRoles } }).lean();
    const customRoles = customRecords.map(r => r.role);

    const { getOrRegisterRoleModel } = require("../models/User");
    if (typeof getOrRegisterRoleModel === "function") {
        for (const cr of customRoles) {
            getOrRegisterRoleModel(cr);
        }
    }

    return {
        systemRoles,
        customRoles,
        allRoles: [...systemRoles, ...customRoles],
        customRoleRecords: customRecords
    };
}

/**
 * Creates a new custom role with granular permissions and operational scope.
 */
async function createCustomRole(adminUser, { role, displayName, description, permissions = [], scope = "INSTITUTION" }, ipAddress = "") {
    if (!role || !role.trim()) {
        throw new Error("Custom role code is required");
    }
    const cleanRole = role.trim().toUpperCase().replace(/[^A-Z0-9_]/g, "_");
    if (cleanRole.length < 3) {
        throw new Error("Custom role code must be at least 3 characters");
    }

    const systemRoles = [
        "MAIN_ADMIN", "INCHARGE", "HEADWARDEN", "WARDEN", "STAFF",
        "STUDENT", "SECURITY", "ANTI_RAGGING", "WIFI_INCHARGE"
    ];

    if (systemRoles.includes(cleanRole)) {
        throw new Error(`Cannot create role with reserved system name '${cleanRole}'.`);
    }

    const existing = await RolePermission.findOne({ role: cleanRole });
    if (existing) {
        throw new Error(`Role '${cleanRole}' already exists.`);
    }

    const upperCatalogIds = ALL_PERMISSION_IDS.map(id => id.toUpperCase());
    const validPerms = (permissions || [])
        .map(p => p.toUpperCase().trim())
        .filter(p => upperCatalogIds.includes(p));

    const newRoleDoc = await RolePermission.create({
        role: cleanRole,
        displayName: (displayName || cleanRole).trim(),
        description: description || "Custom institutional role",
        isSystem: false,
        scope: ["INSTITUTION", "HOSTEL", "DEPARTMENT", "OWN"].includes(scope) ? scope : "INSTITUTION",
        permissions: validPerms,
        updatedBy: adminUser._id || adminUser.id,
        updatedAt: new Date()
    });

    const { getOrRegisterRoleModel } = require("../models/User");
    if (typeof getOrRegisterRoleModel === "function") {
        getOrRegisterRoleModel(cleanRole);
    }

    await PermissionAudit.create({
        adminId: adminUser._id || adminUser.id,
        adminName: adminUser.name || "Administrator",
        adminEmail: adminUser.email || "admin@pict.edu",
        targetType: "ROLE",
        targetRole: cleanRole,
        permission: "ROLE_CREATED",
        previousValue: "NONE",
        newValue: validPerms.length,
        reason: `Created custom role '${newRoleDoc.displayName}'`,
        isHighPrivilege: true,
        ipAddress: ipAddress || ""
    });

    return newRoleDoc;
}

/**
 * Safely deletes a custom role, strictly preventing deletion while users are assigned to it.
 */
async function deleteCustomRole(adminUser, role, ipAddress = "") {
    const cleanRole = String(role).toUpperCase().trim();
    const systemRoles = [
        "MAIN_ADMIN", "INCHARGE", "HEADWARDEN", "WARDEN", "STAFF",
        "STUDENT", "SECURITY", "ANTI_RAGGING", "WIFI_INCHARGE"
    ];

    if (systemRoles.includes(cleanRole)) {
        throw new Error(`Cannot delete built-in system role '${cleanRole}'.`);
    }

    const record = await RolePermission.findOne({ role: cleanRole });
    if (!record) {
        throw new Error(`Custom role '${cleanRole}' not found.`);
    }
    if (record.isSystem) {
        throw new Error(`Cannot delete protected system role '${cleanRole}'.`);
    }

    // Strict safety check: Cannot delete role while active users are assigned to it (Section 1 edge case 4)
    const activeUsersCount = await User.countDocuments({ role: cleanRole, isActive: true });
    if (activeUsersCount > 0) {
        throw new Error(`Cannot delete custom role '${cleanRole}' while ${activeUsersCount} active user(s) are still assigned to it. Reassign users first.`);
    }

    await RolePermission.deleteOne({ role: cleanRole });

    await PermissionAudit.create({
        adminId: adminUser._id || adminUser.id,
        adminName: adminUser.name || "Administrator",
        adminEmail: adminUser.email || "admin@pict.edu",
        targetType: "ROLE",
        targetRole: cleanRole,
        permission: "ROLE_DELETED",
        previousValue: record.permissions?.length || 0,
        newValue: "DELETED",
        reason: `Deleted custom role '${cleanRole}'`,
        isHighPrivilege: true,
        ipAddress: ipAddress || ""
    });

    return { deleted: true, role: cleanRole };
}

/**
 * Checks whether a given user possesses a specific permission.
 */
async function hasPermission(user, permissionId) {
    if (!user || !permissionId) return false;
    const cleanPerm = String(permissionId).toUpperCase().trim();

    // Last admin protection / Supreme admin default
    if (user.role === "MAIN_ADMIN") {
        if (Array.isArray(user.revokedPermissions) && user.revokedPermissions.includes(cleanPerm)) {
            return false;
        }
        return true;
    }

    const effective = await getEffectivePermissions(user);
    return effective.includes(cleanPerm);
}

/**
 * Updates role permissions in the database and records an immutable audit log.
 */
async function setRolePermission(adminUser, role, permissionId, enabled, reason, ipAddress = "") {
    const cleanRole = String(role).toUpperCase().trim();
    const cleanPerm = String(permissionId).toUpperCase().trim();

    // Validate permission existence
    const permMeta = PERMISSION_CATALOG.find(p => p.id.toUpperCase() === cleanPerm);
    if (!permMeta) {
        throw new Error(`Invalid permission identifier '${permissionId}'`);
    }

    // Safety guard: Protect MAIN_ADMIN role from stripping roles:manage
    if (cleanRole === "MAIN_ADMIN" && cleanPerm === "ROLES:MANAGE" && enabled === false) {
        throw new Error("Cannot revoke 'roles:manage' from the MAIN_ADMIN role (system integrity protection).");
    }
    if (enabled) assertStudentCapability(cleanRole, cleanPerm);

    // Get current permissions and normalize to uppercase
    const currentPerms = await getRolePermissions(cleanRole);
    const upperCurrent = (currentPerms || []).map(p => String(p).toUpperCase().trim());
    const hasPermAlready = upperCurrent.includes(cleanPerm);

    if (hasPermAlready === enabled) {
        return upperCurrent; // No change
    }

    let newPerms = [];
    if (enabled) {
        newPerms = Array.from(new Set([...upperCurrent, cleanPerm]));
    } else {
        newPerms = upperCurrent.filter(p => p !== cleanPerm);
    }

    // Persist RolePermission
    await RolePermission.findOneAndUpdate(
        { role: cleanRole },
        {
            role: cleanRole,
            permissions: newPerms,
            updatedBy: adminUser._id || adminUser.id,
            updatedAt: new Date()
        },
        { upsert: true, new: true }
    );

    // Record immutable PermissionAudit
    await PermissionAudit.create({
        adminId: adminUser._id || adminUser.id,
        adminName: adminUser.name || "Administrator",
        adminEmail: adminUser.email || "admin@pict.edu",
        targetType: "ROLE",
        targetRole: cleanRole,
        permission: cleanPerm,
        previousValue: hasPermAlready,
        newValue: enabled,
        reason: reason || `Updated role permission for ${cleanRole}`,
        isHighPrivilege: Boolean(permMeta.isHighPrivilege),
        ipAddress: ipAddress || ""
    });

    // Also record general AuditLog entry
    await AuditLog.create({
        action: "PERMISSION_ROLE_UPDATE",
        performedBy: {
            id: adminUser._id || adminUser.id,
            name: adminUser.name || "Administrator",
            role: adminUser.role,
            email: adminUser.email
        },
        target: {
            model: "RolePermission",
            identifier: cleanRole
        },
        details: {
            role: cleanRole,
            permission: cleanPerm,
            enabled,
            reason
        },
        ipAddress: ipAddress || ""
    });

    return newPerms;
}

/**
 * Restores a role's permissions to the system approved defaults.
 */
async function restoreRoleDefaults(adminUser, role, reason, ipAddress = "") {
    const cleanRole = String(role).toUpperCase().trim();
    const defaults = DEFAULT_ROLE_PERMISSIONS[cleanRole];
    if (!defaults) {
        throw new Error(`Unknown role '${role}'`);
    }

    const previousPerms = await getRolePermissions(cleanRole);

    await RolePermission.findOneAndUpdate(
        { role: cleanRole },
        {
            role: cleanRole,
            permissions: defaults,
            updatedBy: adminUser._id || adminUser.id,
            updatedAt: new Date()
        },
        { upsert: true, new: true }
    );

    // Record audit
    await PermissionAudit.create({
        adminId: adminUser._id || adminUser.id,
        adminName: adminUser.name || "Administrator",
        adminEmail: adminUser.email || "admin@pict.edu",
        targetType: "ROLE",
        targetRole: cleanRole,
        permission: "ALL_DEFAULTS_RESTORED",
        previousValue: previousPerms.length,
        newValue: defaults.length,
        reason: reason || `Restored default permissions for ${cleanRole}`,
        isHighPrivilege: true,
        ipAddress: ipAddress || ""
    });

    return defaults;
}

/**
 * Updates individual user permission overrides (grants or restrictions).
 */
async function setUserPermissionOverride(adminUser, targetUserId, permissionId, action, reason, ipAddress = "") {
    const cleanPerm = String(permissionId).toUpperCase().trim();
    const cleanAction = String(action).toLowerCase().trim(); // 'grant' | 'revoke' | 'reset'

    const permMeta = PERMISSION_CATALOG.find(p => p.id.toUpperCase() === cleanPerm);
    if (!permMeta) {
        throw new Error(`Invalid permission identifier '${permissionId}'`);
    }

    const targetUser = await User.findById(targetUserId);
    if (!targetUser) {
        throw new Error("Target user account not found");
    }
    if (cleanAction === "grant") assertStudentCapability(targetUser.role, cleanPerm);

    // Safety checks for Main Admin accounts
    if (targetUser.role === "MAIN_ADMIN" && cleanAction === "revoke") {
        if (String(adminUser._id || adminUser.id) === String(targetUser._id || targetUser.id)) {
            throw new Error("Self-restriction prevented: You cannot revoke critical permissions from your own administrator account.");
        }
        if (cleanPerm === "ROLES:MANAGE" || cleanPerm === "USERS:VIEW") {
            const activeAdminCount = await User.countDocuments({ role: "MAIN_ADMIN", isActive: true });
            if (activeAdminCount <= 1) {
                throw new Error("Last Administrator Protected: Cannot revoke management permissions from the sole active Main Admin.");
            }
        }
    }

    const currentGranted = targetUser.grantedPermissions || [];
    const currentRevoked = targetUser.revokedPermissions || [];
    const previousState = currentRevoked.includes(cleanPerm) ? "RESTRICTED" : (currentGranted.includes(cleanPerm) ? "GRANTED" : "INHERITED");

    let newGranted = currentGranted.filter(p => p !== cleanPerm);
    let newRevoked = currentRevoked.filter(p => p !== cleanPerm);

    if (cleanAction === "grant") {
        newGranted.push(cleanPerm);
    } else if (cleanAction === "revoke") {
        newRevoked.push(cleanPerm);
    } // 'reset' leaves both empty so user inherits role default

    targetUser.grantedPermissions = Array.from(new Set(newGranted));
    targetUser.revokedPermissions = Array.from(new Set(newRevoked));
    targetUser.refreshTokenHash = null; // Invalidate refresh token to force clean re-auth propagation
    await targetUser.save();

    try {
        const { disconnectUserSockets } = require("../socket");
        disconnectUserSockets(targetUser._id);
    } catch (_) {}

    const newState = cleanAction === "revoke" ? "RESTRICTED" : (cleanAction === "grant" ? "GRANTED" : "INHERITED");

    // Record immutable PermissionAudit
    await PermissionAudit.create({
        adminId: adminUser._id || adminUser.id,
        adminName: adminUser.name || "Administrator",
        adminEmail: adminUser.email || "admin@pict.edu",
        targetType: "USER",
        targetUserId: targetUser._id,
        targetUserName: targetUser.name || targetUser.fullName || targetUser.email,
        targetUserEmail: targetUser.email,
        permission: cleanPerm,
        previousValue: previousState,
        newValue: newState,
        reason: reason || `Updated individual permission override to ${newState}`,
        isHighPrivilege: Boolean(permMeta.isHighPrivilege),
        ipAddress: ipAddress || ""
    });

    const effective = await getEffectivePermissions(targetUser);

    return {
        userId: targetUser._id,
        grantedPermissions: targetUser.grantedPermissions,
        revokedPermissions: targetUser.revokedPermissions,
        effectivePermissions: effective
    };
}

module.exports = {
    PERMISSION_CATALOG,
    DEFAULT_ROLE_PERMISSIONS,
    ALL_PERMISSION_IDS,
    getRolePermissions,
    getEffectivePermissions,
    hasPermission,
    setRolePermission,
    restoreRoleDefaults,
    setUserPermissionOverride,
    getAllConfiguredRoles,
    createCustomRole,
    deleteCustomRole
};
