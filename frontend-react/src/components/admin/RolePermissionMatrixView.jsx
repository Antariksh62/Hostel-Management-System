import React, { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Shield, Search, Filter, RotateCcw, ShieldAlert, Check, X,
  CheckCircle2, XCircle, ChevronDown, ChevronRight, Info,
  AlertTriangle, Lock, Users, Building, GraduationCap, Wrench, Plus, Trash2
} from "lucide-react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import api from "@/services/api";
import { toast } from "sonner";
import PermissionConfirmModal from "./PermissionConfirmModal";

const CATEGORIES = [
  "All Categories",
  "Dashboard access",
  "User management",
  "Student management",
  "Room management",
  "Department management",
  "Staff management",
  "Complaint management",
  "Staff assignment and reassignment",
  "Anti-Ragging case management",
  "Security operations",
  "SLA configuration",
  "Escalation management",
  "Reports and analytics",
  "Audit logs",
  "System configuration"
];

const ACTIONS = [
  "All Actions",
  "View",
  "Create",
  "Edit",
  "Assign",
  "Resolve",
  "Transfer",
  "Deactivate",
  "Configure",
  "Export"
];

const ROLE_DISPLAY_NAMES = {
  MAIN_ADMIN: { label: "Main Admin", short: "Admin", badge: "destructive" },
  INCHARGE: { label: "Hostel Incharge", short: "Incharge", badge: "default" },
  HEADWARDEN: { label: "Head Warden", short: "Head Warden", badge: "secondary" },
  WARDEN: { label: "Warden", short: "Warden", badge: "outline" },
  STAFF: { label: "Maintenance Staff", short: "Staff", badge: "outline" },
  STUDENT: { label: "Student", short: "Student", badge: "outline" },
  SECURITY: { label: "Security Desk", short: "Security", badge: "secondary" },
  ANTI_RAGGING: { label: "Anti-Ragging Squad", short: "Anti-Ragging", badge: "destructive" },
  WIFI_INCHARGE: { label: "Wi-Fi Incharge", short: "Wi-Fi", badge: "outline" }
};

export default function RolePermissionMatrixView() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All Categories");
  const [selectedAction, setSelectedAction] = useState("All Actions");
  const [collapsedCategories, setCollapsedCategories] = useState({});

  // Confirm Modal state
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [pendingChange, setPendingChange] = useState(null);

  // Restore defaults state
  const [showRestoreModal, setShowRestoreModal] = useState(false);
  const [restoreRole, setRestoreRole] = useState("WARDEN");
  const [restoreReason, setRestoreReason] = useState("");

  // Create & Delete Custom Role state
  const [showCreateRoleModal, setShowCreateRoleModal] = useState(false);
  const [newRoleForm, setNewRoleForm] = useState({
    displayName: "",
    description: "",
    scope: "DEPARTMENT",
    cloneFromRole: "STAFF"
  });
  const [deleteRoleTarget, setDeleteRoleTarget] = useState(null);

  // Fetch Matrix Data
  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["rbac-permission-matrix"],
    queryFn: async () => {
      const res = await api.get("/admin/permissions/matrix");
      return res.data;
    }
  });

  const catalog = useMemo(() => data?.catalog || [], [data?.catalog]);
  const roles = data?.roles || [];
  const systemRoles = data?.systemRoles || [];
  const customRoleRecords = useMemo(() => data?.customRoleRecords || [], [data?.customRoleRecords]);
  const rolePermissions = data?.rolePermissions || {};

  const roleMetaMap = useMemo(() => {
    const map = { ...ROLE_DISPLAY_NAMES };
    for (const rec of customRoleRecords) {
      map[rec.role] = {
        label: rec.displayName || rec.role,
        short: rec.displayName || rec.role,
        badge: "outline",
        scope: rec.scope || "INSTITUTION",
        isCustom: true
      };
    }
    return map;
  }, [customRoleRecords]);

  // Toggle Mutation
  const toggleMutation = useMutation({
    mutationFn: ({ role, permission, enabled, reason }) =>
      api.post("/admin/permissions/role/toggle", { role, permission, enabled, reason }),
    onSuccess: (res) => {
      toast.success(res.data?.message || "Role permission updated successfully.");
      queryClient.invalidateQueries({ queryKey: ["rbac-permission-matrix"] });
      queryClient.invalidateQueries({ queryKey: ["permission-audit-logs"] });
      setConfirmModalOpen(false);
      setPendingChange(null);
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || err.message || "Failed to update permission");
    }
  });

  // Restore Defaults Mutation
  const restoreMutation = useMutation({
    mutationFn: ({ role, reason }) =>
      api.post("/admin/permissions/role/restore-defaults", { role, reason }),
    onSuccess: (res) => {
      toast.success(res.data?.message || "Default permissions restored successfully.");
      queryClient.invalidateQueries({ queryKey: ["rbac-permission-matrix"] });
      queryClient.invalidateQueries({ queryKey: ["permission-audit-logs"] });
      setShowRestoreModal(false);
      setRestoreReason("");
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || err.message || "Failed to restore defaults");
    }
  });

  // Create Custom Role Mutation
  const createRoleMutation = useMutation({
    mutationFn: (payload) => api.post("/admin/permissions/roles/custom", payload),
    onSuccess: (res) => {
      toast.success(res.data?.message || "Custom role created.");
      queryClient.invalidateQueries({ queryKey: ["rbac-permission-matrix"] });
      queryClient.invalidateQueries({ queryKey: ["permission-audit-logs"] });
      setShowCreateRoleModal(false);
      setNewRoleForm({ displayName: "", description: "", scope: "DEPARTMENT", cloneFromRole: "STAFF" });
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || err.message || "Failed to create custom role");
    }
  });

  // Delete Custom Role Mutation
  const deleteRoleMutation = useMutation({
    mutationFn: (roleCode) => api.delete(`/admin/permissions/roles/custom/${encodeURIComponent(roleCode)}`),
    onSuccess: (res) => {
      toast.success(res.data?.message || "Custom role deleted.");
      queryClient.invalidateQueries({ queryKey: ["rbac-permission-matrix"] });
      queryClient.invalidateQueries({ queryKey: ["permission-audit-logs"] });
      setDeleteRoleTarget(null);
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || err.message || "Failed to delete custom role");
    }
  });

  // Filtered and Grouped Catalog
  const filteredCatalog = useMemo(() => {
    return catalog.filter((perm) => {
      if (selectedCategory !== "All Categories" && perm.category !== selectedCategory) {
        return false;
      }
      if (selectedAction !== "All Actions" && perm.action !== selectedAction) {
        return false;
      }
      if (search.trim()) {
        const query = search.toLowerCase().trim();
        const matchesName = perm.name.toLowerCase().includes(query);
        const matchesId = perm.id.toLowerCase().includes(query);
        const matchesDesc = (perm.description || "").toLowerCase().includes(query);
        const matchesCat = (perm.category || "").toLowerCase().includes(query);
        if (!matchesName && !matchesId && !matchesDesc && !matchesCat) return false;
      }
      return true;
    });
  }, [catalog, selectedCategory, selectedAction, search]);

  const groupedCatalog = useMemo(() => {
    const groups = {};
    for (const perm of filteredCatalog) {
      if (!groups[perm.category]) groups[perm.category] = [];
      groups[perm.category].push(perm);
    }
    return groups;
  }, [filteredCatalog]);

  const toggleCategoryCollapse = (cat) => {
    setCollapsedCategories((prev) => ({ ...prev, [cat]: !prev[cat] }));
  };

  const handleCellClick = (role, perm) => {
    const currentList = rolePermissions[role] || [];
    const isCurrentlyGranted = currentList.some(
      (p) => String(p).toUpperCase().trim() === String(perm.id).toUpperCase().trim()
    );
    const targetNewValue = !isCurrentlyGranted;

    // Safety checks
    if (role === "MAIN_ADMIN" && perm.id.toUpperCase() === "ROLES:MANAGE" && isCurrentlyGranted) {
      toast.error("Security Protection: Cannot revoke 'roles:manage' from the Main Admin role.");
      return;
    }

    setPendingChange({
      targetType: "ROLE",
      targetRole: role,
      targetName: roleMetaMap[role]?.label || role,
      permission: perm,
      previousValue: isCurrentlyGranted,
      newValue: targetNewValue
    });
    setConfirmModalOpen(true);
  };

  return (
    <div className="space-y-4">
      {/* Top Banner & Quick Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Shield className="w-5 h-5 text-blue-600" />
            Centralized Role-Based Access Control (RBAC) Matrix
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage permissions for built-in and custom hostel roles with mandatory audit verification.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            onClick={() => setShowCreateRoleModal(true)}
            className="gap-1.5 h-8 text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create Custom Role</span>
          </Button>

          <Button
            size="sm"
            variant="outline"
            onClick={() => setShowRestoreModal(true)}
            className="gap-1.5 h-8 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
            <span>Restore Role Defaults</span>
          </Button>

          <Button
            size="sm"
            variant="outline"
            onClick={() => refetch()}
            disabled={isFetching}
            className="h-8 text-xs cursor-pointer"
          >
            <span>{isFetching ? "Syncing..." : "Refresh Matrix"}</span>
          </Button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-wrap items-center gap-3 p-3 bg-slate-50 dark:bg-slate-900/60 rounded-lg border border-slate-200 dark:border-slate-800">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-slate-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search permissions by name, code, or description..."
            className="pl-8 h-9 text-xs bg-white dark:bg-slate-800"
          />
        </div>

        <select
          value={selectedCategory}
          onChange={(e) => setSelectedCategory(e.target.value)}
          className="h-9 px-3 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md font-medium"
        >
          {CATEGORIES.map((cat) => (
            <option key={cat} value={cat}>{cat}</option>
          ))}
        </select>

        <select
          value={selectedAction}
          onChange={(e) => setSelectedAction(e.target.value)}
          className="h-9 px-3 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md font-medium"
        >
          {ACTIONS.map((act) => (
            <option key={act} value={act}>{act}</option>
          ))}
        </select>

        <div className="text-[11px] text-slate-500 font-medium pl-1">
          Showing <span className="font-bold text-slate-800 dark:text-slate-200">{filteredCatalog.length}</span> permissions
        </div>
      </div>

      {/* The Matrix Table */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-100 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 uppercase tracking-wider sticky top-0 z-10">
                <th className="py-3 px-4 min-w-[320px] max-w-[360px] font-bold">
                  Permission Name & Scope
                </th>
                {roles.map((r) => {
                  const meta = roleMetaMap[r] || { short: r, badge: "outline" };
                  const isCustom = !systemRoles.includes(r);
                  return (
                    <th key={r} className="py-3 px-2 text-center min-w-[110px] font-bold whitespace-nowrap">
                      <div className="flex flex-col items-center gap-0.5">
                        <div className="flex items-center gap-1">
                          <span className="text-slate-900 dark:text-white font-semibold text-xs">
                            {meta.short}
                          </span>
                          {isCustom && (
                            <button
                              type="button"
                              onClick={() => setDeleteRoleTarget({ role: r, label: meta.label })}
                              title={`Delete custom role ${meta.label}`}
                              className="p-0.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                        <span className="text-[9px] text-slate-400 font-mono">
                          {isCustom ? `CUSTOM · ${meta.scope}` : r}
                        </span>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {isLoading ? (
                <tr>
                  <td colSpan={roles.length + 1} className="py-12 text-center text-slate-400">
                    <Shield className="w-6 h-6 animate-pulse mx-auto mb-2 text-blue-500" />
                    Loading Role-Based Access Control matrix...
                  </td>
                </tr>
              ) : Object.keys(groupedCatalog).length === 0 ? (
                <tr>
                  <td colSpan={roles.length + 1} className="py-12 text-center text-slate-400">
                    No permissions match the current search filters.
                  </td>
                </tr>
              ) : (
                Object.entries(groupedCatalog).map(([category, perms]) => {
                  const isCollapsed = Boolean(collapsedCategories[category]);

                  return (
                    <React.Fragment key={category}>
                      {/* Category Header Row */}
                      <tr
                        onClick={() => toggleCategoryCollapse(category)}
                        className="bg-slate-50 dark:bg-slate-800/40 hover:bg-slate-100 dark:hover:bg-slate-800/60 cursor-pointer select-none transition-colors border-y border-slate-200 dark:border-slate-700"
                      >
                        <td
                          colSpan={roles.length + 1}
                          className="py-2.5 px-4 font-bold text-slate-800 dark:text-slate-200"
                        >
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              {isCollapsed ? (
                                <ChevronRight className="w-4 h-4 text-slate-400" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-slate-400" />
                              )}
                              <span className="text-xs uppercase tracking-wider text-slate-700 dark:text-slate-300">
                                {category}
                              </span>
                              <Badge variant="secondary" className="text-[10px] py-0 px-1.5 h-4 font-semibold">
                                {perms.length} {perms.length === 1 ? "rule" : "rules"}
                              </Badge>
                            </div>

                            <span className="text-[10px] text-slate-400 font-normal">
                              {isCollapsed ? "Click to expand" : "Click to collapse"}
                            </span>
                          </div>
                        </td>
                      </tr>

                      {/* Permission Rows under this Category */}
                      {!isCollapsed &&
                        perms.map((perm) => {
                          return (
                            <tr
                              key={perm.id}
                              className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors"
                            >
                              {/* Left Column: Permission Dossier */}
                              <td className="py-2.5 px-4 border-r border-slate-100 dark:border-slate-800">
                                <div className="space-y-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-semibold text-slate-900 dark:text-white text-xs">
                                      {perm.name}
                                    </span>

                                    {perm.action && (
                                      <Badge variant="outline" className="text-[9px] py-0 px-1 font-mono uppercase text-slate-600">
                                        {perm.action}
                                      </Badge>
                                    )}

                                    {perm.isHighPrivilege && (
                                      <Badge variant="destructive" className="text-[9px] py-0 px-1 font-bold flex items-center gap-0.5">
                                        <ShieldAlert className="w-2.5 h-2.5" />
                                        HIGH RISK
                                      </Badge>
                                    )}
                                  </div>

                                  <div className="text-[10px] font-mono text-blue-600 dark:text-blue-400">
                                    {perm.id}
                                  </div>

                                  <p className="text-[11px] text-slate-500 line-clamp-2 leading-relaxed">
                                    {perm.description}
                                  </p>
                                </div>
                              </td>

                              {/* Role Columns: Checkbox Toggles */}
                              {roles.map((role) => {
                                const currentPerms = rolePermissions[role] || [];
                                const isGranted = currentPerms.some(
                                  (p) => String(p).toUpperCase().trim() === String(perm.id).toUpperCase().trim()
                                );
                                const isMainAdminLocked = role === "MAIN_ADMIN" && perm.id.toUpperCase() === "ROLES:MANAGE";

                                return (
                                  <td
                                    key={role}
                                    className="py-2.5 px-2 text-center border-r border-slate-100 dark:border-slate-800 last:border-r-0"
                                  >
                                    <button
                                      type="button"
                                      disabled={isMainAdminLocked}
                                      onClick={() => handleCellClick(role, perm)}
                                      title={
                                        isMainAdminLocked
                                          ? "Locked: Cannot revoke roles:manage from Main Admin"
                                          : `Click to ${isGranted ? "revoke" : "grant"} ${perm.id} for ${role}`
                                      }
                                      className={`inline-flex items-center justify-center w-7 h-7 rounded-md transition-all ${
                                        isMainAdminLocked
                                          ? "bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed"
                                          : isGranted
                                          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 hover:ring-2 hover:ring-emerald-400 font-bold"
                                          : "bg-slate-100 text-slate-300 dark:bg-slate-800/80 dark:text-slate-600 hover:bg-slate-200 dark:hover:bg-slate-800 hover:text-slate-500"
                                      }`}
                                    >
                                      {isGranted ? (
                                        <Check className="w-4 h-4 stroke-[2.5]" />
                                      ) : (
                                        <X className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Confirmation Modal */}
      {pendingChange && (
        <PermissionConfirmModal
          open={confirmModalOpen}
          onOpenChange={(open) => {
            setConfirmModalOpen(open);
            if (!open) setPendingChange(null);
          }}
          targetType={pendingChange.targetType}
          targetName={pendingChange.targetName}
          targetRole={pendingChange.targetRole}
          permission={pendingChange.permission}
          previousValue={pendingChange.previousValue}
          newValue={pendingChange.newValue}
          loading={toggleMutation.isPending}
          onConfirm={({ reason }) => {
            toggleMutation.mutate({
              role: pendingChange.targetRole,
              permission: pendingChange.permission.id,
              enabled: pendingChange.newValue,
              reason
            });
          }}
        />
      )}

      {/* Restore Role Defaults Dialog */}
      {showRestoreModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl max-w-md w-full p-5 border border-slate-200 dark:border-slate-800 shadow-xl space-y-4">
            <div>
              <h4 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-amber-600" />
                Restore Approved Role Defaults
              </h4>
              <p className="text-xs text-slate-500 mt-1">
                This operation resets all customized permissions for the selected built-in role back to the institutional specification.
              </p>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Select Role to Restore:
                </label>
                <select
                  value={restoreRole}
                  onChange={(e) => setRestoreRole(e.target.value)}
                  className="w-full h-9 px-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md font-medium text-xs"
                >
                  {(systemRoles.length ? systemRoles : roles).map((r) => (
                    <option key={r} value={r}>
                      {roleMetaMap[r]?.label || r} ({r})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Audit Justification:
                </label>
                <Input
                  value={restoreReason}
                  onChange={(e) => setRestoreReason(e.target.value)}
                  placeholder="e.g., Re-aligning Warden permissions with hostel policy"
                  className="h-8 text-xs"
                />
              </div>

              <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-lg text-amber-800 dark:text-amber-300 text-[11px]">
                <p className="font-semibold flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Consequence Warning
                </p>
                <p className="mt-0.5">
                  Restoring defaults will immediately update effective capabilities for all users possessing this role across campus.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <Button
                variant="outline"
                size="sm"
                onClick={() => { setShowRestoreModal(false); setRestoreReason(""); }}
                disabled={restoreMutation.isPending}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                variant="default"
                onClick={() => {
                  restoreMutation.mutate({
                    role: restoreRole,
                    reason: restoreReason.trim() || `Restored system approved defaults for ${restoreRole}`
                  });
                }}
                disabled={restoreMutation.isPending}
                className="gap-1.5"
              >
                {restoreMutation.isPending ? "Restoring..." : "Restore Defaults"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Create Custom Role Modal */}
      <Dialog open={showCreateRoleModal} onOpenChange={setShowCreateRoleModal}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-bold">
              <Plus className="w-4 h-4 text-primary" />
              Create Custom Role
            </DialogTitle>
            <DialogDescription className="text-xs">
              Define a new role name and scope, then customize individual checkboxes directly in the matrix.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div>
              <label className="block font-semibold mb-1">Role Name *</label>
              <Input
                placeholder="e.g. Assistant Warden"
                value={newRoleForm.displayName}
                onChange={(e) => setNewRoleForm({ ...newRoleForm, displayName: e.target.value })}
                className="h-9 text-xs"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Description</label>
              <Input
                placeholder="Responsibilities for this role"
                value={newRoleForm.description}
                onChange={(e) => setNewRoleForm({ ...newRoleForm, description: e.target.value })}
                className="h-9 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Access Scope</label>
                <select
                  value={newRoleForm.scope}
                  onChange={(e) => setNewRoleForm({ ...newRoleForm, scope: e.target.value })}
                  className="w-full h-9 px-2.5 rounded-lg border border-border bg-background text-xs"
                >
                  <option value="DEPARTMENT">Assigned Department</option>
                  <option value="HOSTEL">Hostel-Wide</option>
                  <option value="INSTITUTION">Institution-Wide</option>
                  <option value="OWN">Own Items Only</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Starter Permissions From</label>
                <select
                  value={newRoleForm.cloneFromRole}
                  onChange={(e) => setNewRoleForm({ ...newRoleForm, cloneFromRole: e.target.value })}
                  className="w-full h-9 px-2.5 rounded-lg border border-border bg-background text-xs"
                >
                  <option value="">Start Empty</option>
                  <option value="STAFF">Maintenance Staff</option>
                  <option value="WARDEN">Hostel Warden</option>
                  <option value="HEADWARDEN">Head Warden</option>
                  <option value="WIFI_INCHARGE">Wi-Fi In-Charge</option>
                </select>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setShowCreateRoleModal(false)} disabled={createRoleMutation.isPending}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={createRoleMutation.isPending || newRoleForm.displayName.trim().length < 3}
              onClick={() => {
                const cleanCode = newRoleForm.displayName.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "");
                const starterPerms = newRoleForm.cloneFromRole ? (rolePermissions[newRoleForm.cloneFromRole] || []) : [];
                createRoleMutation.mutate({
                  role: cleanCode,
                  displayName: newRoleForm.displayName.trim(),
                  description: newRoleForm.description.trim() || `${newRoleForm.displayName.trim()} custom role`,
                  scope: newRoleForm.scope,
                  permissions: starterPerms
                });
              }}
            >
              {createRoleMutation.isPending ? "Creating..." : "Create Role"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Custom Role Confirmation Dialog */}
      <Dialog open={Boolean(deleteRoleTarget)} onOpenChange={(open) => { if (!open) setDeleteRoleTarget(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-sm font-bold text-red-600 flex items-center gap-2">
              <Trash2 className="w-4 h-4" />
              Delete Custom Role: {deleteRoleTarget?.label}
            </DialogTitle>
            <DialogDescription className="text-xs">
              This removes the custom role from the permission matrix. Deletion is blocked if active users are still assigned to it.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDeleteRoleTarget(null)} disabled={deleteRoleMutation.isPending}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={deleteRoleMutation.isPending}
              onClick={() => deleteRoleMutation.mutate(deleteRoleTarget.role)}
            >
              {deleteRoleMutation.isPending ? "Deleting..." : "Delete Role"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
