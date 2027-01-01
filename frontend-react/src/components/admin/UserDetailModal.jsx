import React, { useState, useCallback, useEffect, useContext } from "react";
import { AuthContext } from "@/context/AuthContext";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  User, Shield, GraduationCap, Wrench, Lock, Building,
  KeyRound, AlertTriangle, CheckCircle2, Phone, Mail, Clock,
  FileText, History, Edit, RefreshCw, XCircle, Check, Search, Filter, ShieldAlert
} from "lucide-react";
import api from "@/services/api";
import { toast } from "sonner";
import PermissionConfirmModal from "./PermissionConfirmModal";
import { useRoomInventory } from "@/hooks/useRoomInventory";

export default function UserDetailModal({ open, onOpenChange, userId, onUserUpdated, departments = [] }) {
  const { user: currentUser } = useContext(AuthContext);
  const roomInventory = useRoomInventory();
  const [activeTab, setActiveTab] = useState("profile");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [userDossier, setUserDossier] = useState(null);

  // Edit form state
  const [editForm, setEditForm] = useState({
    name: "",
    email: "",
    phoneNumber: "",
    role: "",
    departmentId: "",
    dashboardPermissions: [],
    assignedFloorsText: "",
    assignedBlocksText: "",
    designation: "",
    staffRole: "",
    employeeId: "",
    isSupervisor: false,
    officeLocation: "",
    shift: "",
    doorNumber: "",
    rollNumber: "",
    year: "FY",
    branch: "CE",
    guardianName: "",
    guardianPhone: "",
    emergencyName: "",
    emergencyPhone: ""
  });
  const [availableRoles, setAvailableRoles] = useState([]);

  // Action states
  const [showResetPw, setShowResetPw] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [showDeactivateConfirm, setShowDeactivateConfirm] = useState(false);
  const [deactivateReason, setDeactivateReason] = useState("");

  // RBAC Permission Overrides states
  const [userPermsData, setUserPermsData] = useState(null);
  const [loadingPerms, setLoadingPerms] = useState(false);
  const [permSearch, setPermSearch] = useState("");
  const [permCatFilter, setPermCatFilter] = useState("all");
  const [userConfirmOpen, setUserConfirmOpen] = useState(false);
  const [pendingUserPermChange, setPendingUserPermChange] = useState(null);

  const operationalDepts = departments.filter(d => !d.isSynthetic);

  const fetchUserPermissions = useCallback(async () => {
    if (!userId || !open) return;
    setLoadingPerms(true);
    try {
      const res = await api.get(`/admin/permissions/user/${userId}`);
      setUserPermsData(res.data);
    } catch (err) {
      toast.error("Failed to load user permissions: " + (err.response?.data?.message || err.message));
    } finally {
      setLoadingPerms(false);
    }
  }, [userId, open]);

  const handleUserOverrideClick = (perm, action) => {
    // Determine previous and target state
    const currentGranted = userPermsData?.grantedPermissions || [];
    const currentRevoked = userPermsData?.revokedPermissions || [];
    const isGranted = currentGranted.includes(perm.id.toUpperCase());
    const isRevoked = currentRevoked.includes(perm.id.toUpperCase());

    const prevValue = isGranted ? "Explicitly Granted" : (isRevoked ? "Explicitly Restricted" : "Inherited from Role");
    const nextValue = action === "grant" ? true : (action === "revoke" ? false : "Reset to Role Default");

    setPendingUserPermChange({
      targetType: "USER",
      targetName: userDossier?.name || userDossier?.fullName || "User",
      targetRole: userDossier?.role || "USER",
      permission: perm,
      action,
      previousValue: prevValue,
      newValue: nextValue
    });
    setUserConfirmOpen(true);
  };

  const confirmUserOverride = async ({ reason }) => {
    if (!pendingUserPermChange) return;
    setSaving(true);
    try {
      const res = await api.post(`/admin/permissions/user/${userId}/override`, {
        permission: pendingUserPermChange.permission.id,
        action: pendingUserPermChange.action,
        reason
      });
      toast.success(res.data?.message || "User permission override saved.");
      setUserConfirmOpen(false);
      setPendingUserPermChange(null);
      await fetchUserPermissions();
      await fetchDossier();
      if (onUserUpdated) onUserUpdated();
    } catch (err) {
      toast.error(err.response?.data?.message || err.message || "Failed to update permission");
    } finally {
      setSaving(false);
    }
  };

  const fetchDossier = useCallback(async () => {
    if (!userId || !open) return;
    setLoading(true);
    try {
      const res = await api.get(`/admin/users/${userId}`);
      const u = res.data?.user || null;
      setUserDossier(u);
      if (u) {
        setEditForm({
          name: u.name || u.fullName || "",
          email: u.email || "",
          phoneNumber: u.phoneNumber || u.mobileNumber || "",
          role: u.role || "",
          departmentId: u.departmentId?._id || u.departmentId || "",
          dashboardPermissions: u.dashboardPermissions || [],
          assignedFloorsText: Array.isArray(u.assignedFloors) ? u.assignedFloors.join(", ") : "",
          assignedBlocksText: Array.isArray(u.assignedBlocks) ? u.assignedBlocks.join(", ") : "",
          designation: u.designation || "",
          staffRole: u.staffRole || "Technician",
          employeeId: u.employeeId || "",
          isSupervisor: Boolean(u.isSupervisor),
          officeLocation: u.officeLocation || "",
          shift: u.shift || "Day",
          doorNumber: u.doorNumber || "",
          rollNumber: u.rollNumber || "",
          year: u.year || "FY",
          branch: u.branch || "CE",
          guardianName: u.guardianName || "",
          guardianPhone: u.guardianPhone || "",
          emergencyName: u.emergencyName || "",
          emergencyPhone: u.emergencyPhone || ""
        });
      }
    } catch (err) {
      toast.error("Failed to load user profile: " + (err.response?.data?.message || err.message));
    } finally {
      setLoading(false);
    }
  }, [userId, open]);

  useEffect(() => {
    fetchDossier();
    fetchUserPermissions();
    if (open) {
      api.get("/admin/permissions/matrix")
        .then((res) => {
          const recs = res.data?.customRoleRecords || [];
          const sys = (res.data?.systemRoles || []).filter((r) => r !== "STUDENT");
          setAvailableRoles([
            ...sys.map((r) => ({ role: r, label: r, isCustom: false })),
            ...recs.map((c) => ({ role: c.role, label: `${c.displayName || c.role} (Custom)`, isCustom: true }))
          ]);
        })
        .catch(() => {});
    }
  }, [fetchDossier, fetchUserPermissions, open]);

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (editForm.doorNumber && roomInventory.isLoaded && !roomInventory.isValidRoom(editForm.doorNumber)) {
      return toast.error(`Room ${editForm.doorNumber} is not one of the ${roomInventory.totalRooms} hostel rooms.`);
    }

    setSaving(true);
    try {
      const { assignedFloorsText, assignedBlocksText, ...restForm } = editForm;
      const payload = {
        ...restForm,
        ...(userDossier?.role !== "STUDENT" ? {
          assignedFloors: assignedFloorsText ? assignedFloorsText.split(",").map(s => s.trim()).filter(Boolean) : [],
          assignedBlocks: assignedBlocksText ? assignedBlocksText.split(",").map(s => s.trim()).filter(Boolean) : []
        } : {})
      };
      const res = await api.patch(`/admin/users/${userId}`, payload);
      toast.success(res.data?.message || "User profile updated successfully!");
      fetchDossier();
      fetchUserPermissions();
      if (onUserUpdated) onUserUpdated();
    } catch (err) {
      toast.error(err.response?.data?.message || err.message || "Failed to update profile.");
    } finally {
      setSaving(false);
    }
  };

  const handleStatusToggle = async () => {
    if (!userDossier) return;
    const nextStatus = !userDossier.isActive;
    setSaving(true);
    try {
      const res = await api.patch(`/admin/users/${userId}/status`, {
        isActive: nextStatus,
        reason: deactivateReason || (nextStatus ? "Reactivated by Main Admin" : "Administrative deactivation")
      });
      toast.success(res.data?.message || "Account status updated.");
      setShowDeactivateConfirm(false);
      setDeactivateReason("");
      fetchDossier();
      if (onUserUpdated) onUserUpdated();
    } catch (err) {
      toast.error(err.response?.data?.message || err.message || "Failed to update account status.");
    } finally {
      setSaving(false);
    }
  };

  const handleResetPassword = async () => {
    if (!newPassword || newPassword.length < 6) {
      return toast.error("New password must be at least 6 characters long.");
    }
    setSaving(true);
    try {
      const res = await api.post(`/admin/users/${userId}/reset-password`, { newPassword });
      toast.success(res.data?.message || "Password reset successfully!");
      setShowResetPw(false);
      setNewPassword("");
    } catch (err) {
      toast.error(err.response?.data?.message || err.message || "Failed to reset password.");
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  const u = userDossier;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 flex items-center justify-center font-bold text-base border border-blue-200 dark:border-blue-800">
                {(u?.name || u?.fullName || "U").charAt(0).toUpperCase()}
              </div>
              <div>
                <DialogTitle className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <span>{u?.name || u?.fullName || "User Profile"}</span>
                  <Badge variant={u?.isActive ? "success" : "secondary"} className="text-[10px]">
                    {u?.isActive ? "Active Account" : "Deactivated"}
                  </Badge>
                </DialogTitle>
                <DialogDescription className="text-xs text-slate-500 font-mono">
                  {u?.email} · Role: <strong>{u?.role}</strong> {u?.employeeId && !u.employeeId.startsWith("staff_") ? `· Emp ID: ${u.employeeId}` : u?.prn ? `· PRN: ${u.prn}` : ""}
                </DialogDescription>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setShowResetPw(true)}
                disabled={u?.role === "MAIN_ADMIN" && String(u?._id) !== String(currentUser?.id || currentUser?._id)}
                title={u?.role === "MAIN_ADMIN" && String(u?._id) !== String(currentUser?.id || currentUser?._id)
                  ? "Security Protection: Other Main Administrators must use self-service OTP reset."
                  : "Reset account password"}
                className="h-8 text-xs cursor-pointer text-amber-600 hover:text-amber-700 disabled:opacity-50"
              >
                <KeyRound className="w-3.5 h-3.5 mr-1" />
                Reset Password
              </Button>
              <Button
                size="sm"
                variant={u?.isActive ? "ghost" : "outline"}
                onClick={() => setShowDeactivateConfirm(true)}
                className={`h-8 text-xs cursor-pointer ${
                  u?.isActive ? "text-red-600 hover:text-red-700 hover:bg-red-50" : "text-emerald-600 border-emerald-300"
                }`}
              >
                {u?.isActive ? <XCircle className="w-3.5 h-3.5 mr-1" /> : <CheckCircle2 className="w-3.5 h-3.5 mr-1" />}
                {u?.isActive ? "Deactivate" : "Reactivate"}
              </Button>
            </div>
          </div>
        </DialogHeader>

        {loading ? (
          <div className="py-12 text-center text-slate-400 text-xs">Loading complete user profile...</div>
        ) : !u ? (
          <div className="py-8 text-center text-slate-400 text-xs">User record could not be loaded.</div>
        ) : (
          <div className="space-y-4 pt-2">
            {/* Quick KPI Bar */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
                <span className="text-[10px] text-slate-400 uppercase font-semibold block">Department</span>
                <span className="font-bold text-slate-800 dark:text-slate-200 truncate block">
                  {u.departmentId?.name || "General / Unassigned"}
                </span>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
                <span className="text-[10px] text-slate-400 uppercase font-semibold block">Phone / Mobile</span>
                <span className="font-mono text-slate-800 dark:text-slate-200 block truncate">
                  {u.phoneNumber || u.mobileNumber || "Not recorded"}
                </span>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
                <span className="text-[10px] text-slate-400 uppercase font-semibold block">Joined Date</span>
                <span className="font-mono text-slate-700 dark:text-slate-300 block">
                  {u.createdAt ? new Date(u.createdAt).toLocaleDateString() : "—"}
                </span>
              </div>
              <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
                <span className="text-[10px] text-slate-400 uppercase font-semibold block">Operational Load</span>
                <span className="font-semibold text-blue-600 block">
                  {u.complaints?.length || 0} associated complaints
                </span>
              </div>
            </div>

            <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
              <TabsList className="bg-slate-100 dark:bg-slate-800 p-1 rounded-xl flex gap-1 h-auto flex-wrap">
                <TabsTrigger value="profile" className="rounded-lg text-xs font-semibold cursor-pointer">
                  Account Details
                </TabsTrigger>
                <TabsTrigger value="edit" className="rounded-lg text-xs font-semibold cursor-pointer">
                  Edit Dossier
                </TabsTrigger>
                <TabsTrigger value="permissions" className="rounded-lg text-xs font-semibold cursor-pointer flex items-center gap-1">
                  <Shield className="w-3.5 h-3.5 text-blue-600" />
                  Effective Permissions & Overrides
                </TabsTrigger>
                <TabsTrigger value="activity" className="rounded-lg text-xs font-semibold cursor-pointer">
                  Complaints & Activity ({u.complaints?.length || 0})
                </TabsTrigger>
                <TabsTrigger value="audit" className="rounded-lg text-xs font-semibold cursor-pointer">
                  Audit History ({u.auditLogs?.length || 0})
                </TabsTrigger>
              </TabsList>

              {/* TAB 1: PROFILE OVERVIEW */}
              <TabsContent value="profile" className="space-y-4 mt-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-900 space-y-4">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-blue-600" />
                    Complete Identification Dossier
                  </h4>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <span className="text-slate-400 block text-[11px]">Internal Record ID</span>
                      <span className="font-mono text-slate-700 dark:text-slate-300 select-all">{u._id}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[11px]">Primary Role</span>
                      <span className="font-bold text-slate-900 dark:text-white">{u.role}</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block text-[11px]">Email</span>
                      <span className="font-mono text-slate-800 dark:text-slate-200">{u.email}</span>
                    </div>

                    {/* Student Attributes */}
                    {u.role === "STUDENT" && (
                      <>
                        <div>
                          <span className="text-slate-400 block text-[11px]">PRN</span>
                          <span className="font-mono font-bold text-blue-600">{u.prn || "—"}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[11px]">Roll Number</span>
                          <span className="font-mono">{u.rollNumber || "—"}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[11px]">Hostel Room</span>
                          <span className="font-mono font-bold text-emerald-600">Room {u.doorNumber || "Unallocated"}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[11px]">Academic Year / Branch</span>
                          <span>{u.year || "FY"} · {u.branch || "CE"} ({u.classDiv || "Div 1"})</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[11px]">Parent / Guardian</span>
                          <span>{u.guardianName || "Not listed"} ({u.guardianPhone || "—"})</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[11px]">Emergency Contact</span>
                          <span>{u.emergencyName || "Not listed"} ({u.emergencyPhone || "—"})</span>
                        </div>
                      </>
                    )}

                    {/* Staff Attributes */}
                    {["STAFF", "WIFI_INCHARGE"].includes(u.role) && (
                      <>
                        <div>
                          <span className="text-slate-400 block text-[11px]">Employee ID</span>
                          <span className="font-mono font-bold text-amber-600">{u.employeeId || "—"}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[11px]">Designation</span>
                          <span className="font-semibold">{u.designation || "Technician"}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[11px]">Supervisor Status</span>
                          <span className="font-medium">{u.isSupervisor ? "Yes (Department Supervisor)" : "Technician Member"}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[11px]">Dashboard Clearances</span>
                          <div className="flex flex-wrap gap-1 mt-0.5">
                            {(u.dashboardPermissions || []).map(p => (
                              <Badge key={p} variant="outline" className="text-[9px] font-mono">{p}</Badge>
                            ))}
                          </div>
                        </div>
                      </>
                    )}

                    {/* Warden / Incharge */}
                    {["WARDEN", "HEADWARDEN", "INCHARGE"].includes(u.role) && (
                      <>
                        <div>
                          <span className="text-slate-400 block text-[11px]">Office Location</span>
                          <span>{u.officeLocation || "Hostel Administrative Block"}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block text-[11px]">Shift Assignment</span>
                          <span>{u.shift || "Full-Time"}</span>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </TabsContent>

              {/* TAB 2: EDIT & PERMISSIONS */}
              <TabsContent value="edit" className="space-y-4 mt-3">
                <form onSubmit={handleSaveEdit} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-900 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="font-semibold text-slate-700 dark:text-slate-300">Full Name</label>
                      <Input
                        value={editForm.name}
                        onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                        className="h-8 text-xs mt-1"
                      />
                    </div>
                    <div>
                      <label className="font-semibold text-slate-700 dark:text-slate-300">Email Address</label>
                      <Input
                        value={editForm.email}
                        onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                        className="h-8 text-xs mt-1"
                      />
                    </div>
                    <div>
                      <label className="font-semibold text-slate-700 dark:text-slate-300">Contact Phone</label>
                      <Input
                        value={editForm.phoneNumber}
                        onChange={(e) => setEditForm({ ...editForm, phoneNumber: e.target.value })}
                        className="h-8 text-xs mt-1"
                      />
                    </div>
                    <div>
                      <label className="font-semibold text-slate-700 dark:text-slate-300">Department Assignment</label>
                      <select
                        value={editForm.departmentId}
                        onChange={(e) => setEditForm({ ...editForm, departmentId: e.target.value })}
                        className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-transparent mt-1"
                      >
                        <option value="">None Assigned / General</option>
                        {operationalDepts.map(d => (
                          <option key={d._id} value={d._id}>{d.name} ({d.code})</option>
                        ))}
                      </select>
                    </div>

                    {/* Student specific edit fields */}
                    {u.role === "STUDENT" && (
                      <>
                        <div>
                          <label className="font-semibold text-slate-700 dark:text-slate-300">Hostel Room (Door Number)</label>
                          <Input
                            value={editForm.doorNumber}
                            onChange={(e) => setEditForm({ ...editForm, doorNumber: e.target.value.trim() })}
                            className="h-8 text-xs mt-1 font-mono font-bold"
                          />
                          <span className="text-[10px] text-slate-400">
                            Validated against the {roomInventory.totalRooms || ""}-room inventory{roomInventory.rangeLabel ? ` (${roomInventory.rangeLabel})` : ""}.
                          </span>
                        </div>
                        <div>
                          <label className="font-semibold text-slate-700 dark:text-slate-300">Roll Number</label>
                          <Input
                            value={editForm.rollNumber}
                            onChange={(e) => setEditForm({ ...editForm, rollNumber: e.target.value })}
                            className="h-8 text-xs mt-1"
                          />
                        </div>
                      </>
                    )}

                    {/* Role & Scope for Non-Student Accounts */}
                    {u.role !== "STUDENT" && (
                      <>
                        <div>
                          <label className="font-semibold text-slate-700 dark:text-slate-300">Assigned Role</label>
                          <select
                            value={editForm.role}
                            disabled={String(u._id) === String(currentUser?.id || currentUser?._id)}
                            onChange={(e) => setEditForm({ ...editForm, role: e.target.value })}
                            className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-transparent mt-1 disabled:opacity-60"
                          >
                            {availableRoles.length > 0 ? (
                              availableRoles.map((r) => (
                                <option key={r.role} value={r.role}>{r.label}</option>
                              ))
                            ) : (
                              <option value={editForm.role}>{editForm.role}</option>
                            )}
                          </select>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="font-semibold text-slate-700 dark:text-slate-300">Assigned Floors</label>
                            <Input
                              placeholder="e.g. 1, 2 (blank = all)"
                              value={editForm.assignedFloorsText}
                              onChange={(e) => setEditForm({ ...editForm, assignedFloorsText: e.target.value })}
                              className="h-8 text-xs mt-1"
                            />
                          </div>
                          <div>
                            <label className="font-semibold text-slate-700 dark:text-slate-300">Assigned Blocks</label>
                            <Input
                              placeholder="e.g. A, B (blank = all)"
                              value={editForm.assignedBlocksText}
                              onChange={(e) => setEditForm({ ...editForm, assignedBlocksText: e.target.value })}
                              className="h-8 text-xs mt-1"
                            />
                          </div>
                        </div>
                      </>
                    )}

                    {/* Staff specific edit fields */}
                    {["STAFF", "WIFI_INCHARGE"].includes(u.role) && (
                      <>
                        <div>
                          <label className="font-semibold text-slate-700 dark:text-slate-300">Designation</label>
                          <Input
                            value={editForm.designation}
                            onChange={(e) => setEditForm({ ...editForm, designation: e.target.value })}
                            className="h-8 text-xs mt-1"
                          />
                        </div>
                        <div>
                          <label className="font-semibold text-slate-700 dark:text-slate-300">Employee ID</label>
                          <Input
                            value={editForm.employeeId}
                            onChange={(e) => setEditForm({ ...editForm, employeeId: e.target.value })}
                            className="h-8 text-xs mt-1"
                          />
                        </div>
                      </>
                    )}
                  </div>

                  {/* Dashboard Permissions Checklist */}
                  {(["STAFF", "WIFI_INCHARGE"].includes(u.role) || (u.role !== "STUDENT" && u.role !== "MAIN_ADMIN" && availableRoles.some(r => r.role === u.role && r.isCustom))) && (
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                      <label className="font-semibold text-xs text-slate-700 dark:text-slate-300">
                        Operational Dashboard Clearances:
                      </label>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {(operationalDepts.length > 0
                          ? operationalDepts.map(d => ({
                              code: d.code,
                              label: d.code === "ANTI_RAGGING" ? `${d.name} (Confidential)` : d.name
                            }))
                          : [
                              { code: "PLUMBING", label: "Plumbing Desk" },
                              { code: "ELECTRICAL", label: "Electrical Desk" },
                              { code: "WORKSHOP", label: "Workshop & Carpentry" },
                              { code: "CLEANING", label: "Cleaning & Waste" },
                              { code: "WIFI", label: "Wi-Fi Operations" },
                              { code: "SECURITY", label: "Security Watch Desk" },
                              { code: "ANTI_RAGGING", label: "Anti-Ragging Squad (Confidential)" }
                            ]
                        ).map(p => {
                          const isChecked = editForm.dashboardPermissions.includes(p.code);
                          return (
                            <label
                              key={p.code}
                              className={`p-2 rounded-lg border text-xs flex items-center gap-2 cursor-pointer ${
                                isChecked ? "border-blue-500 bg-blue-50/60 dark:bg-blue-950/20" : "border-slate-200 dark:border-slate-800"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setEditForm({ ...editForm, dashboardPermissions: [...editForm.dashboardPermissions, p.code] });
                                  } else {
                                    setEditForm({ ...editForm, dashboardPermissions: editForm.dashboardPermissions.filter(c => c !== p.code) });
                                  }
                                }}
                                className="rounded border-slate-300"
                              />
                              <span className="font-medium text-slate-800 dark:text-slate-200">{p.label}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="flex justify-end pt-2">
                    <Button type="submit" disabled={saving} className="bg-blue-600 hover:bg-blue-700 text-white text-xs cursor-pointer">
                      {saving ? "Saving Changes..." : "Save User Profile"}
                    </Button>
                  </div>
                </form>
              </TabsContent>

              {/* TAB 3: COMPLAINTS & ACTIVITY */}
              <TabsContent value="activity" className="space-y-3 mt-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900">
                  <div className="p-3 border-b border-slate-200 dark:border-slate-800 font-semibold text-xs text-slate-700 dark:text-slate-300">
                    Associated Complaints & Assignments ({u.complaints?.length || 0})
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {(u.complaints || []).length === 0 ? (
                      <div className="p-6 text-center text-slate-400">No operational complaints linked to this user.</div>
                    ) : (
                      u.complaints.map(c => (
                        <div key={c._id} className="p-3 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-white">{c.title}</div>
                            <div className="text-[11px] text-slate-400">
                              Dept: {c.departmentId?.name || "General"} · Room: {c.doorNumber || "General"} · {new Date(c.createdAt).toLocaleDateString()}
                            </div>
                          </div>
                          <Badge variant={c.status === "Resolved" ? "success" : c.status === "In Progress" ? "warning" : "default"}>
                            {c.status}
                          </Badge>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </TabsContent>

              {/* TAB 4: AUDIT HISTORY */}
              <TabsContent value="audit" className="space-y-3 mt-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900">
                  <div className="p-3 border-b border-slate-200 dark:border-slate-800 font-semibold text-xs text-slate-700 dark:text-slate-300">
                    Administrative Audit Trail for this Account
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {(u.auditLogs || []).length === 0 ? (
                      <div className="p-6 text-center text-slate-400">No specific audit entries recorded.</div>
                    ) : (
                      u.auditLogs.map(a => (
                        <div key={a._id} className="p-3 space-y-1">
                          <div className="flex items-center justify-between text-slate-900 dark:text-white font-semibold">
                            <span>{a.action}</span>
                            <span className="text-[11px] text-slate-400 font-mono">{new Date(a.timestamp).toLocaleString()}</span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            By: {a.performedBy?.name} ({a.performedBy?.role})
                          </div>
                          {a.details && (
                            <pre className="text-[10px] bg-slate-50 dark:bg-slate-800 p-1.5 rounded font-mono text-slate-600 dark:text-slate-400 max-w-full overflow-x-auto">
                              {JSON.stringify(a.details)}
                            </pre>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </TabsContent>

              {/* TAB 5: EFFECTIVE PERMISSIONS & INDIVIDUAL OVERRIDES */}
              <TabsContent value="permissions" className="space-y-4 mt-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-900 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                        <Shield className="w-3.5 h-3.5 text-blue-600" />
                        Effective User Permission Architecture
                      </h4>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Combined resolution: (Role Baseline ∪ Individual Grants) ∖ Individual Restrictions
                      </p>
                    </div>

                    <Button
                      size="sm"
                      variant="outline"
                      onClick={fetchUserPermissions}
                      disabled={loadingPerms}
                      className="h-7 text-xs gap-1"
                    >
                      <RefreshCw className={`w-3 h-3 ${loadingPerms ? "animate-spin" : ""}`} />
                      <span>Refresh</span>
                    </Button>
                  </div>

                  {/* Summary Metric Counters */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
                      <span className="text-[10px] text-slate-400 block font-semibold uppercase">Role Inherited</span>
                      <span className="text-base font-bold text-slate-800 dark:text-slate-200">
                        {userPermsData?.rolePermissions?.length || 0}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30">
                      <span className="text-[10px] text-emerald-600 dark:text-emerald-400 block font-semibold uppercase">Individual Grants</span>
                      <span className="text-base font-bold text-emerald-700 dark:text-emerald-300">
                        +{userPermsData?.grantedPermissions?.length || 0}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30">
                      <span className="text-[10px] text-red-600 dark:text-red-400 block font-semibold uppercase">Explicit Restrictions</span>
                      <span className="text-base font-bold text-red-700 dark:text-red-300">
                        -{userPermsData?.revokedPermissions?.length || 0}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50 dark:bg-blue-950/30">
                      <span className="text-[10px] text-blue-600 dark:text-blue-400 block font-semibold uppercase">Net Effective</span>
                      <span className="text-base font-bold text-blue-700 dark:text-blue-300">
                        {userPermsData?.effectivePermissions?.length || 0} active
                      </span>
                    </div>
                  </div>

                  {/* Search and Category Filter */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <div className="relative flex-1 min-w-[160px]">
                      <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-slate-400" />
                      <Input
                        value={permSearch}
                        onChange={(e) => setPermSearch(e.target.value)}
                        placeholder="Search permissions by name, id..."
                        className="pl-8 h-8 text-xs bg-slate-50 dark:bg-slate-800"
                      />
                    </div>

                    <select
                      value={permCatFilter}
                      onChange={(e) => setPermCatFilter(e.target.value)}
                      className="h-8 px-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md font-medium"
                    >
                      <option value="all">All Categories</option>
                      {Array.from(new Set((userPermsData?.catalog || []).map(p => p.category))).map(cat => (
                        <option key={cat} value={cat}>{cat}</option>
                      ))}
                    </select>
                  </div>

                  {/* Permissions Breakdown Table */}
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
                    <div className="overflow-x-auto max-h-[360px] overflow-y-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead className="bg-slate-50 dark:bg-slate-800/80 text-[10px] text-slate-500 uppercase tracking-wider sticky top-0 z-10 border-b border-slate-200 dark:border-slate-700">
                          <tr>
                            <th className="py-2.5 px-3">Permission</th>
                            <th className="py-2.5 px-2 text-center">Role Baseline</th>
                            <th className="py-2.5 px-2 text-center">User Override</th>
                            <th className="py-2.5 px-2 text-center">Effective Status</th>
                            <th className="py-2.5 px-3 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {loadingPerms ? (
                            <tr>
                              <td colSpan={5} className="py-8 text-center text-slate-400">
                                <RefreshCw className="w-4 h-4 animate-spin mx-auto mb-1 text-blue-500" />
                                Loading user permission hierarchy...
                              </td>
                            </tr>
                          ) : (
                            (userPermsData?.catalog || [])
                              .filter((p) => {
                                if (permCatFilter !== "all" && p.category !== permCatFilter) return false;
                                if (permSearch.trim()) {
                                  const q = permSearch.toLowerCase().trim();
                                  return p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q);
                                }
                                return true;
                              })
                              .map((perm) => {
                                const cleanId = perm.id.toUpperCase();
                                const inRole = (userPermsData?.rolePermissions || []).includes(cleanId);
                                const isGranted = (userPermsData?.grantedPermissions || []).includes(cleanId);
                                const isRevoked = (userPermsData?.revokedPermissions || []).includes(cleanId);
                                const isEffective = (userPermsData?.effectivePermissions || []).includes(cleanId);

                                return (
                                  <tr key={perm.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                                    <td className="py-2.5 px-3">
                                      <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                                        <span>{perm.name}</span>
                                        {perm.isHighPrivilege && (
                                          <Badge variant="destructive" className="text-[9px] py-0 px-1 font-bold">
                                            HIGH RISK
                                          </Badge>
                                        )}
                                      </div>
                                      <div className="text-[10px] font-mono text-blue-600 dark:text-blue-400">
                                        {perm.id}
                                      </div>
                                    </td>

                                    <td className="py-2.5 px-2 text-center">
                                      <Badge
                                        variant="outline"
                                        className={`text-[10px] ${
                                          inRole
                                            ? "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold"
                                            : "text-slate-400 border-dashed"
                                        }`}
                                      >
                                        {inRole ? "Inherited" : "None"}
                                      </Badge>
                                    </td>

                                    <td className="py-2.5 px-2 text-center">
                                      {isGranted ? (
                                        <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border-emerald-300 text-[10px] font-bold">
                                          Explicit Grant (+)
                                        </Badge>
                                      ) : isRevoked ? (
                                        <Badge variant="destructive" className="text-[10px] font-bold">
                                          Restricted (-)
                                        </Badge>
                                      ) : (
                                        <span className="text-slate-400 text-[11px]">—</span>
                                      )}
                                    </td>

                                    <td className="py-2.5 px-2 text-center">
                                      <Badge
                                        variant={isEffective ? "default" : "secondary"}
                                        className={`text-[10px] font-bold ${
                                          isEffective
                                            ? "bg-emerald-600 text-white"
                                            : "bg-slate-200 dark:bg-slate-800 text-slate-500"
                                        }`}
                                      >
                                        {isEffective ? "ACTIVE" : "DISABLED"}
                                      </Badge>
                                    </td>

                                    <td className="py-2.5 px-3 text-right">
                                      <div className="flex items-center justify-end gap-1">
                                        {isGranted || isRevoked ? (
                                          <Button
                                            size="sm"
                                            variant="ghost"
                                            onClick={() => handleUserOverrideClick(perm, "reset")}
                                            className="h-6 px-1.5 text-[10px] text-slate-500 hover:text-slate-800"
                                          >
                                            Reset Default
                                          </Button>
                                        ) : null}

                                        {!isGranted && (
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            onClick={() => handleUserOverrideClick(perm, "grant")}
                                            className="h-6 px-2 text-[10px] text-emerald-700 border-emerald-300 hover:bg-emerald-50"
                                          >
                                            Grant (+)
                                          </Button>
                                        )}

                                        {!isRevoked && (
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            onClick={() => handleUserOverrideClick(perm, "revoke")}
                                            className="h-6 px-2 text-[10px] text-red-700 border-red-300 hover:bg-red-50"
                                          >
                                            Restrict (-)
                                          </Button>
                                        )}
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </TabsContent>
            </Tabs>
          </div>
        )}

        {/* RESET PASSWORD SUB-MODAL */}
        <Dialog open={showResetPw} onOpenChange={setShowResetPw}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-sm font-bold">
                <KeyRound className="w-4 h-4 text-amber-600" />
                Reset Password for {u?.name}
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                Issue a new password. The user will be required to log in with this credential.
              </DialogDescription>
            </DialogHeader>
            <div className="py-2 space-y-2">
              <label className="text-xs font-semibold">New Password (Min 6 chars)</label>
              <Input
                type="password"
                placeholder="Enter new password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="h-9 text-xs"
              />
            </div>
            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => setShowResetPw(false)}>Cancel</Button>
              <Button size="sm" onClick={handleResetPassword} disabled={saving} className="bg-amber-600 hover:bg-amber-700 text-white">
                {saving ? "Resetting..." : "Confirm Password Reset"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* DEACTIVATE CONFIRMATION SUB-MODAL */}
        <Dialog open={showDeactivateConfirm} onOpenChange={setShowDeactivateConfirm}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-sm font-bold text-red-600">
                <AlertTriangle className="w-4 h-4 text-red-600" />
                {u?.isActive ? `Deactivate Account: ${u?.name}` : `Reactivate Account: ${u?.name}`}
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                {u?.isActive
                  ? "Deactivating this account immediately revokes login access and active sessions. Historical complaints, investigations, and audit logs are safely preserved."
                  : "Reactivating this account restores login privileges and operational queue eligibility."}
              </DialogDescription>
            </DialogHeader>
            <div className="py-2 space-y-2">
              <label className="text-xs font-semibold">Administrative Reason / Note *</label>
              <Input
                placeholder="e.g. Employee resignation, Graduated, or Suspension"
                value={deactivateReason}
                onChange={(e) => setDeactivateReason(e.target.value)}
                className="h-9 text-xs"
              />
            </div>
            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => setShowDeactivateConfirm(false)}>Cancel</Button>
              <Button
                size="sm"
                variant={u?.isActive ? "destructive" : "default"}
                onClick={handleStatusToggle}
                disabled={saving}
              >
                {saving ? "Updating..." : u?.isActive ? "Confirm Deactivation" : "Confirm Reactivation"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* INDIVIDUAL USER PERMISSION OVERRIDE CONFIRMATION MODAL */}
        {pendingUserPermChange && (
          <PermissionConfirmModal
            open={userConfirmOpen}
            onOpenChange={(op) => {
              setUserConfirmOpen(op);
              if (!op) setPendingUserPermChange(null);
            }}
            targetType="USER"
            targetName={pendingUserPermChange.targetName}
            targetRole={pendingUserPermChange.targetRole}
            permission={pendingUserPermChange.permission}
            previousValue={pendingUserPermChange.previousValue}
            newValue={pendingUserPermChange.newValue}
            loading={saving}
            onConfirm={confirmUserOverride}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
