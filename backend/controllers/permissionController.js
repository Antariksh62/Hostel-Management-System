const {
    PERMISSION_CATALOG,
    DEFAULT_ROLE_PERMISSIONS,
    getRolePermissions,
    getEffectivePermissions,
    setRolePermission,
    restoreRoleDefaults,
    setUserPermissionOverride,
    getAllConfiguredRoles,
    createCustomRole,
    deleteCustomRole
} = require("../services/permissionService");
const PermissionAudit = require("../models/PermissionAudit");
const { User } = require("../models/User");
const { escapeRegex } = require("../utils/sanitize");

/**
 * GET /api/admin/permissions/matrix
 * Returns the permission catalog, supported roles, and currently configured permissions for each role.
 */
exports.getPermissionMatrix = async (req, res) => {
    try {
        const { allRoles, systemRoles, customRoles, customRoleRecords } = await getAllConfiguredRoles();
        const rolePermissions = {};
        for (const role of allRoles) {
            const raw = await getRolePermissions(role);
            rolePermissions[role] = (raw || []).map(p => String(p).toUpperCase().trim());
        }

        res.json({
            success: true,
            catalog: PERMISSION_CATALOG,
            roles: allRoles,
            systemRoles,
            customRoles,
            customRoleRecords,
            rolePermissions,
            defaultRolePermissions: DEFAULT_ROLE_PERMISSIONS
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

/**
 * POST /api/admin/permissions/role/toggle
 * Grants or revokes a permission from an entire role with mandatory confirmation audit.
 */
exports.toggleRolePermission = async (req, res) => {
    try {
        const { role, permission, enabled, reason } = req.body;
        if (!role || !permission || enabled === undefined) {
            return res.status(400).json({ success: false, message: "Role, permission, and enabled status are required." });
        }

        const cleanRole = String(role).toUpperCase().trim();
        const { allRoles } = await getAllConfiguredRoles();
        if (!allRoles.includes(cleanRole)) {
            return res.status(400).json({ success: false, message: `Unsupported role '${role}'.` });
        }

        const newPerms = await setRolePermission(
            req.user,
            cleanRole,
            permission,
            Boolean(enabled),
            reason,
            req.ip
        );

        res.json({
            success: true,
            role: cleanRole,
            permission,
            enabled: Boolean(enabled),
            permissions: newPerms,
            message: `Successfully ${enabled ? "granted" : "revoked"} permission '${permission}' for role ${cleanRole}.`
        });
    } catch (err) {
        res.status(400).json({ success: false, message: err.message });
    }
};

/**
 * POST /api/admin/permissions/role/restore-defaults
 * Restores a role's permissions back to approved default baseline.
 */
exports.restoreRoleDefaults = async (req, res) => {
    try {
        const { role, reason } = req.body;
        if (!role) {
            return res.status(400).json({ success: false, message: "Target role is required." });
        }

        const cleanRole = String(role).toUpperCase().trim();
        const { allRoles } = await getAllConfiguredRoles();
        if (!allRoles.includes(cleanRole)) {
            return res.status(400).json({ success: false, message: `Unsupported role '${role}'.` });
        }

        const defaults = await restoreRoleDefaults(req.user, cleanRole, reason, req.ip);

        res.json({
            success: true,
            role: cleanRole,
            permissions: defaults,
            message: `Successfully restored standard default permissions for role ${cleanRole}.`
        });
    } catch (err) {
        res.status(400).json({ success: false, message: err.message });
    }
};

/**
 * POST /api/admin/permissions/roles/custom
 * Creates a new custom institutional role with fine-grained permissions and scope.
 */
exports.createCustomRole = async (req, res) => {
    try {
        const { role, displayName, description, permissions, scope } = req.body;
        const newRole = await createCustomRole(
            req.user,
            { role, displayName, description, permissions, scope },
            req.ip
        );
        res.status(201).json({
            success: true,
            role: newRole,
            message: `Custom role '${newRole.displayName}' created successfully.`
        });
    } catch (err) {
        res.status(400).json({ success: false, message: err.message });
    }
};

/**
 * DELETE /api/admin/permissions/roles/custom/:role
 * Safely removes a custom role, preventing deletion if active users are still assigned.
 */
exports.deleteCustomRole = async (req, res) => {
    try {
        const { role } = req.params;
        const result = await deleteCustomRole(req.user, role, req.ip);
        res.json({
            success: true,
            ...result,
            message: `Custom role '${role}' deleted successfully.`
        });
    } catch (err) {
        res.status(400).json({ success: false, message: err.message });
    }
};

/**
 * GET /api/admin/permissions/user/:id
 * Fetches effective permissions, individual grants, and restrictions for a specific user.
 */
exports.getUserPermissions = async (req, res) => {
    try {
        const user = await User.findById(req.params.id)
            .select("name fullName email role doorNumber departmentId isSupervisor dashboardPermissions grantedPermissions revokedPermissions isActive")
            .populate("departmentId", "name code")
            .lean();

        if (!user) {
            return res.status(404).json({ success: false, message: "User account not found." });
        }

        const rolePerms = await getRolePermissions(user.role);
        const effectivePerms = await getEffectivePermissions(user);

        res.json({
            success: true,
            user: {
                _id: user._id,
                name: user.name || user.fullName || "User",
                email: user.email,
                role: user.role,
                department: user.departmentId ? user.departmentId.name : null,
                isSupervisor: Boolean(user.isSupervisor),
                dashboardPermissions: user.dashboardPermissions || [],
                isActive: user.isActive
            },
            rolePermissions: rolePerms,
            grantedPermissions: user.grantedPermissions || [],
            revokedPermissions: user.revokedPermissions || [],
            effectivePermissions: effectivePerms,
            catalog: PERMISSION_CATALOG
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

/**
 * POST /api/admin/permissions/user/:id/override
 * Sets an individual user override: 'grant', 'revoke' (restrict), or 'reset' (inherit role default).
 */
exports.toggleUserPermissionOverride = async (req, res) => {
    try {
        const { permission, action, reason } = req.body;
        if (!permission || !action) {
            return res.status(400).json({ success: false, message: "Permission identifier and action ('grant' | 'revoke' | 'reset') are required." });
        }

        const result = await setUserPermissionOverride(
            req.user,
            req.params.id,
            permission,
            action,
            reason,
            req.ip
        );

        res.json({
            success: true,
            ...result,
            message: `Permission '${permission}' successfully updated to '${action}' on user account.`
        });
    } catch (err) {
        res.status(400).json({ success: false, message: err.message });
    }
};

/**
 * GET /api/admin/permissions/audit
 * Fetches the immutable audit trail of role and individual permission modifications.
 */
exports.getPermissionAuditLogs = async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 25));
        const skip = (page - 1) * limit;

        const query = {};
        if (req.query.targetType) {
            query.targetType = String(req.query.targetType).toUpperCase().trim();
        }
        if (req.query.role) {
            query.targetRole = String(req.query.role).toUpperCase().trim();
        }
        if (req.query.search) {
            const regex = new RegExp(escapeRegex(req.query.search.trim()), "i");
            query.$or = [
                { permission: regex },
                { adminName: regex },
                { targetUserName: regex },
                { reason: regex }
            ];
        }

        const [logs, total] = await Promise.all([
            PermissionAudit.find(query).sort({ timestamp: -1 }).skip(skip).limit(limit).lean(),
            PermissionAudit.countDocuments(query)
        ]);

        res.json({
            success: true,
            logs,
            total,
            page,
            pages: Math.ceil(total / limit) || 1
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};
