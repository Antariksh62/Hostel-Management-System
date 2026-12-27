import React, { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Building2, Users, Layers, Clock, AlertTriangle, CheckCircle2,
  Plus, Edit, UserX, UserCheck, ShieldCheck, RefreshCw, X, ChevronRight
} from "lucide-react";
import api from "@/services/api";
import { toast } from "sonner";
import SlaBadge from "./SlaBadge";
import DepartmentStatusConfirmDialog from "./DepartmentStatusConfirmDialog";
import AddStaffModal from "./AddStaffModal";

// Mirrors backend/utils/departmentPolicy.js DEFAULT_FLAGS
const DEFAULT_DEPT_FLAGS = {
  confidential: false,
  securityDesk: false,
  networkService: false,
  requiresRoom: true,
  allowsNonResidents: false,
  anonymousAllowed: false
};

const DEPT_FLAG_FIELDS = [
  { key: "confidential", label: "Confidential (Anti-Ragging isolation)", hint: "Only Anti-Ragging-cleared users can see these complaints" },
  { key: "securityDesk", label: "Security desk department", hint: "Routes to SECURITY-cleared staff" },
  { key: "networkService", label: "Network service (Wi-Fi queue)", hint: "Wi-Fi In-Charge can receive assignments" },
  { key: "requiresRoom", label: "Requires a registered room", hint: "Students must have a room to file" },
  { key: "allowsNonResidents", label: "Accepts non-resident students", hint: "Non-resident PICT students may file" },
  { key: "anonymousAllowed", label: "Anonymous reporting allowed", hint: "Reporter identity may be withheld" }
];

const DASHBOARD_MODULE_OPTIONS = [
  { key: "assigned_work", label: "Work Queue (Tickets)", hint: "Active assigned & department complaints" },
  { key: "heatmap", label: "Room Heat Map", hint: "Floor-by-floor spatial view" },
  { key: "work_history", label: "Work History", hint: "Completed & resolved tickets log" },
  { key: "staff_roster", label: "Team Roster", hint: "Colleague availability & supervisor assignment" },
  { key: "analytics", label: "Performance Analytics", hint: "Resolution speed & workload summary" }
];

const DEPT_PERMISSION_OPTIONS = [
  { key: "viewDept", label: "View Department Console" },
  { key: "viewComplaints", label: "View Department Tickets" },
  { key: "createComplaints", label: "File Work Orders" },
  { key: "assignStaff", label: "Assign & Reassign Staff" },
  { key: "manageStaff", label: "Manage Department Staff" },
  { key: "slaConfig", label: "Workload & SLA Config" },
  { key: "viewReports", label: "View Analytics & Heatmaps" },
  { key: "exportLogs", label: "Export Department Logs" }
];

const DEFAULT_DEPT_PERMISSIONS = {
  viewDept: true,
  viewComplaints: true,
  createComplaints: true,
  assignStaff: true,
  manageStaff: true,
  slaConfig: true,
  viewReports: true,
  exportLogs: false
};

function PolicyNumberField({ label, value, min, max, step = 1, hint, onChange, disabled }) {
  return (
    <div>
      <label className="text-xs font-semibold block mb-1">{label}</label>
      <Input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value ?? ""}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
        className="h-9 text-xs"
      />
      {hint && <p className="text-[10px] text-slate-500 mt-0.5">{hint}</p>}
    </div>
  );
}

function PolicyToggle({ id, label, hint, checked, onChange, disabled }) {
  return (
    <div className="flex items-start gap-2 p-2 rounded-lg border border-slate-200/60 dark:border-slate-800">
      <input type="checkbox" id={id} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 cursor-pointer" />
      <label htmlFor={id} className="text-xs cursor-pointer">
        <span className="font-semibold">{label}</span>
        {hint && <span className="block text-[10px] text-slate-500">{hint}</span>}
      </label>
    </div>
  );
}

export default function DepartmentDetailModal({ departmentId, open, onOpenChange, onComplaintClick, onStaffClick, readOnly = false, initialTab = "overview" }) {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState(initialTab); // "overview" | "staff" | "complaints" | "settings" | "history"
  const [complaintStatusFilter, setComplaintStatusFilter] = useState("all");
  const [showAssignStaff, setShowAssignStaff] = useState(false);
  const [selectedStaffToAssign, setSelectedStaffToAssign] = useState("");
  const [statusConfirmTargetActive, setStatusConfirmTargetActive] = useState(null);
  const [holidayDraft, setHolidayDraft] = useState(null);
  const [intakeCategoryId, setIntakeCategoryId] = useState("");
  const [intakeFieldLabel, setIntakeFieldLabel] = useState("");
  const [intakeReopenLimit, setIntakeReopenLimit] = useState("");
  const [intakeAutoCloseDays, setIntakeAutoCloseDays] = useState("");
  const [intakeAfterPhoto, setIntakeAfterPhoto] = useState(false);
  const [transferTarget, setTransferTarget] = useState(null); // staff member being transferred
  const [transferForm, setTransferForm] = useState({
    targetDepartmentId: "",
    reassignOutstandingWork: true,
    reassignToStaffId: "",
    newDesignation: "",
    reason: "Departmental Reallocation"
  });

  const [editForm, setEditForm] = useState({
    name: "",
    description: "",
    supervisor: "",
    complaintCategories: "",
    balancingStrategy: "LOWEST_WORKLOAD",
    maxActiveJobsPerEmployee: 10,
    weightPending: 1,
    weightOverdue: 2,
    autoAssignIndividual: true,
    autoReassignOnAckTimeout: false,
    unresolvedThresholdHours: 48,
    ackDeadlineMinutes: 120,
    startDeadlineMinutes: 240,
    resolveDeadlineMinutes: 2880,
    reEscalationIntervalMinutes: 360,
    priorityThresholdsHours: { emergency: 2, high: 12, normal: 48, low: 72 },
    businessHoursSla: false,
    useEscalationChain: false,
    chainAfterMinutes: 60,
    chainCondition: "UNACKNOWLEDGED",
    chainReassign: false,
    chainRaise: false,
    chainNotify: "WARDEN, HEADWARDEN",
    flags: { ...DEFAULT_DEPT_FLAGS },
    modules: ["assigned_work", "work_history"],
    permissions: { ...DEFAULT_DEPT_PERMISSIONS },
    accessRoles: ["STAFF"],
    isActive: true,
    notificationRecipients: [],
    notificationConfig: {
      notifySupervisor: true,
      notifyIncharge: true,
      notifyAssignedStaff: true,
      notifyCustomRecipients: true,
      events: {
        onNewComplaint: true,
        onAssignment: true,
        onUnassigned: true,
        onAckDelay: true,
        onStartDelay: true,
        onEscalation: true,
        onReassignment: true,
        onResolution: true
      }
    }
  });

  const { data: deptData, isLoading, refetch } = useQuery({
    queryKey: ["department-detail", departmentId],
    queryFn: () => api.get(`/admin/departments/${departmentId}`).then(r => r.data?.department || null),
    enabled: Boolean(departmentId && open)
  });

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab || "overview");
    }
  }, [open, departmentId, initialTab]);

  useEffect(() => {
    if (!deptData) return;
    const notifCfg = deptData.notificationConfig || {};
    const eventsCfg = notifCfg.events || {};
    const wl = deptData.workloadPolicy || {};
    const esc = deptData.escalationPolicy || {};
    setEditForm({
      name: deptData.name || "",
      description: deptData.description || "",
      supervisor: deptData.supervisor?._id || "",
      complaintCategories: (deptData.complaintCategories || []).join(", "),
      balancingStrategy: wl.balancingStrategy || "LOWEST_WORKLOAD",
      maxActiveJobsPerEmployee: wl.maxActiveJobsPerEmployee ?? 10,
      weightPending: wl.weightPending ?? 1,
      weightOverdue: wl.weightOverdue ?? 2,
      autoAssignIndividual: wl.autoAssignIndividual !== false,
      autoReassignOnAckTimeout: Boolean(wl.autoReassignOnAckTimeout),
      unresolvedThresholdHours: esc.unresolvedThresholdHours ?? 48,
      ackDeadlineMinutes: esc.ackDeadlineMinutes ?? 120,
      startDeadlineMinutes: esc.startDeadlineMinutes ?? 240,
      resolveDeadlineMinutes: esc.resolveDeadlineMinutes ?? 2880,
      reEscalationIntervalMinutes: esc.reEscalationIntervalMinutes ?? 360,
      priorityThresholdsHours: { emergency: 2, high: 12, normal: 48, low: 72, ...(esc.priorityThresholdsHours || {}) },
      businessHoursSla: Boolean(deptData.businessHoursSla),
      useEscalationChain: Array.isArray(deptData.escalationChain) && deptData.escalationChain.length > 0,
      chainAfterMinutes: deptData.escalationChain?.[0]?.afterMinutes ?? 60,
      chainCondition: deptData.escalationChain?.[0]?.condition || "UNACKNOWLEDGED",
      chainReassign: (deptData.escalationChain?.[0]?.actions || []).includes("REASSIGN"),
      chainRaise: (deptData.escalationChain?.[0]?.actions || []).includes("RAISE_PRIORITY"),
      chainNotify: (deptData.escalationChain?.[0]?.notifyRoles || ["WARDEN", "HEADWARDEN"]).join(", "),
      flags: { ...DEFAULT_DEPT_FLAGS, ...(deptData.flags || {}) },
      modules: Array.isArray(deptData.modules) && deptData.modules.length ? deptData.modules : ["assigned_work", "work_history"],
      permissions: { ...DEFAULT_DEPT_PERMISSIONS, ...(deptData.permissions || {}) },
      accessRoles: Array.isArray(deptData.accessRoles) && deptData.accessRoles.length ? deptData.accessRoles : ["STAFF"],
      isActive: deptData.isActive !== false,
      notificationRecipients: (deptData.notificationRecipients || []).map(r => r?._id || r),
      notificationConfig: {
        notifySupervisor: notifCfg.notifySupervisor !== false,
        notifyIncharge: notifCfg.notifyIncharge !== false,
        notifyAssignedStaff: notifCfg.notifyAssignedStaff !== false,
        notifyCustomRecipients: notifCfg.notifyCustomRecipients !== false,
        events: {
          onNewComplaint: eventsCfg.onNewComplaint !== false,
          onAssignment: eventsCfg.onAssignment !== false,
          onUnassigned: eventsCfg.onUnassigned !== false,
          onAckDelay: eventsCfg.onAckDelay !== false,
          onStartDelay: eventsCfg.onStartDelay !== false,
          onEscalation: eventsCfg.onEscalation !== false,
          onReassignment: eventsCfg.onReassignment !== false,
          onResolution: eventsCfg.onResolution !== false
        }
      }
    });
  }, [deptData]);

  const { data: allStaff = [] } = useQuery({
    queryKey: ["admin-staff"],
    queryFn: () => api.get("/admin/staff").then(r => r.data?.staff || []),
    enabled: Boolean(open)
  });

  const { data: settingsDoc } = useQuery({
    queryKey: ["institutional-settings"],
    queryFn: () => api.get("/admin/settings").then(r => r.data?.settings || null),
    enabled: Boolean(open)
  });

  const { data: roleMatrixData } = useQuery({
    queryKey: ["rbac-permission-matrix"],
    queryFn: () => api.get("/admin/permissions/matrix").then(r => r.data || null),
    enabled: Boolean(open)
  });

  const saveCalendarMutation = useMutation({
    mutationFn: (holidays) => api.patch("/admin/settings", {
      operationalCalendar: { holidays },
      reason: "Updated hostel holiday calendar"
    }),
    onSuccess: () => {
      toast.success("Hostel calendar saved");
      setHolidayDraft(null);
      queryClient.invalidateQueries({ queryKey: ["institutional-settings"] });
    },
    onError: (err) => toast.error(err?.response?.data?.message || "Could not save the calendar")
  });

  const { data: intakeCategories = [] } = useQuery({
    queryKey: ["complaint-categories"],
    queryFn: () => api.get("/complaints/categories").then(r => r.data?.categories || []),
    enabled: Boolean(open)
  });

  const saveIntakeMutation = useMutation({
    mutationFn: () => api.patch(`/admin/categories/${intakeCategoryId}`, {
      intakeSchema: intakeFieldLabel.trim()
        ? [{ key: "detail", label: intakeFieldLabel.trim(), type: "text", required: true }]
        : [],
      workflow: {
        requireAfterPhoto: intakeAfterPhoto,
        reopenLimit: intakeReopenLimit === "" ? null : Number(intakeReopenLimit),
        autoCloseDays: intakeAutoCloseDays === "" ? null : Number(intakeAutoCloseDays)
      },
      reason: "Updated category intake"
    }),
    onSuccess: () => {
      toast.success("Category intake saved");
      queryClient.invalidateQueries({ queryKey: ["complaint-categories"] });
    },
    onError: (err) => toast.error(err?.response?.data?.message || "Could not save category intake")
  });

  const { data: allDepts = [] } = useQuery({
    queryKey: ["admin-departments"],
    queryFn: () => api.get("/admin/departments").then(r => r.data?.departments || []),
    enabled: Boolean(open)
  });

  // Assign staff mutation
  const assignStaffMutation = useMutation({
    mutationFn: (staffId) => api.post(`/admin/departments/${departmentId}/assign-staff`, { staffId }),
    onSuccess: () => {
      toast.success("Staff assigned to department");
      setShowAssignStaff(false);
      setSelectedStaffToAssign("");
      refetch();
      queryClient.invalidateQueries({ queryKey: ["admin-departments"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  // Transfer staff mutation
  const transferStaffMutation = useMutation({
    mutationFn: ({ staffId, payload }) => api.post(`/admin/staff/${staffId}/transfer-department`, payload),
    onSuccess: (res) => {
      toast.success(res.data?.message || "Staff transferred successfully");
      setTransferTarget(null);
      refetch();
      queryClient.invalidateQueries({ queryKey: ["admin-staff"] });
      queryClient.invalidateQueries({ queryKey: ["admin-departments"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  // Remove staff mutation
  const removeStaffMutation = useMutation({
    mutationFn: (staffId) => api.post(`/admin/departments/${departmentId}/remove-staff`, { staffId }),
    onSuccess: () => {
      toast.success("Staff removed from department");
      refetch();
      queryClient.invalidateQueries({ queryKey: ["admin-departments"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  // Set supervisor mutation
  const setSupervisorMutation = useMutation({
    mutationFn: (supervisorId) => api.post(`/admin/departments/${departmentId}/supervisor`, { supervisorId }),
    onSuccess: () => {
      toast.success("Supervisor updated");
      refetch();
      queryClient.invalidateQueries({ queryKey: ["admin-departments"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  // Update department settings mutation
  const updateDeptMutation = useMutation({
    mutationFn: (data) => api.patch(`/admin/departments/${departmentId}`, data),
    onSuccess: () => {
      toast.success("Department configuration saved");
      refetch();
      queryClient.invalidateQueries({ queryKey: ["admin-departments"] });
      queryClient.invalidateQueries({ queryKey: ["admin-overview-stats"] });
      queryClient.invalidateQueries({ queryKey: ["admin-operational-categories"] });
      queryClient.invalidateQueries({ queryKey: ["category-detail"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  if (!open) return null;

  const dept = deptData;
  const metrics = dept?.metrics || {};
  const staffMembers = dept?.staff || [];
  const complaints = dept?.complaints || [];

  // Candidates who can be assigned to this department
  const assignableStaff = allStaff.filter(s =>
    s.isActive && !staffMembers.some(sm => String(sm.id) === String(s.id))
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto p-0">
        {/* Header */}
        <div className="p-6 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1.5 flex-1 min-w-[280px]">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="font-mono text-xs uppercase font-bold">
                  {dept?.code || "DEPT"}
                </Badge>
                <Badge variant={dept?.isActive ? "success" : "secondary"}>
                  {dept?.isActive ? "Active Department" : "Deactivated"}
                </Badge>
                <Badge variant="outline" className="text-xs">
                  Template: {dept?.template || "GENERAL_STAFF"}
                </Badge>
              </div>
              <DialogTitle className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Building2 className="w-5 h-5 text-blue-600" />
                {isLoading ? "Loading department..." : dept?.name || "Department Details"}
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                {dept?.description || "Operational maintenance department."}
              </DialogDescription>
            </div>

            {/* Navigation Tabs */}
            <div className="flex items-center gap-1 bg-slate-200/60 dark:bg-slate-800 p-1 rounded-lg text-xs font-medium">
              <button
                type="button"
                onClick={() => setActiveTab("overview")}
                className={`px-3 py-1 rounded-md transition-all cursor-pointer ${activeTab === "overview" ? "bg-white dark:bg-slate-900 shadow-sm font-bold text-slate-900 dark:text-white" : "text-slate-600 dark:text-slate-400 hover:text-slate-900"}`}
              >
                Overview
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("staff")}
                className={`px-3 py-1 rounded-md transition-all cursor-pointer ${activeTab === "staff" ? "bg-white dark:bg-slate-900 shadow-sm font-bold text-slate-900 dark:text-white" : "text-slate-600 dark:text-slate-400 hover:text-slate-900"}`}
              >
                Assigned Staff ({staffMembers.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("complaints")}
                className={`px-3 py-1 rounded-md transition-all cursor-pointer ${activeTab === "complaints" ? "bg-white dark:bg-slate-900 shadow-sm font-bold text-slate-900 dark:text-white" : "text-slate-600 dark:text-slate-400 hover:text-slate-900"}`}
              >
                Complaints ({complaints.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  const notifCfg = dept?.notificationConfig || {};
                  const eventsCfg = notifCfg.events || {};
                  const wl = dept?.workloadPolicy || {};
                  const esc = dept?.escalationPolicy || {};
                  setEditForm({
                    name: dept?.name || "",
                    description: dept?.description || "",
                    supervisor: dept?.supervisor?._id || "",
                    complaintCategories: (dept?.complaintCategories || []).join(", "),
                    balancingStrategy: wl.balancingStrategy || "LOWEST_WORKLOAD",
                    maxActiveJobsPerEmployee: wl.maxActiveJobsPerEmployee ?? 10,
                    weightPending: wl.weightPending ?? 1,
                    weightOverdue: wl.weightOverdue ?? 2,
                    autoAssignIndividual: wl.autoAssignIndividual !== false,
                    autoReassignOnAckTimeout: Boolean(wl.autoReassignOnAckTimeout),
                    unresolvedThresholdHours: esc.unresolvedThresholdHours ?? 48,
                    ackDeadlineMinutes: esc.ackDeadlineMinutes ?? 120,
                    startDeadlineMinutes: esc.startDeadlineMinutes ?? 240,
                    resolveDeadlineMinutes: esc.resolveDeadlineMinutes ?? 2880,
                    reEscalationIntervalMinutes: esc.reEscalationIntervalMinutes ?? 360,
                    priorityThresholdsHours: { emergency: 2, high: 12, normal: 48, low: 72, ...(esc.priorityThresholdsHours || {}) },
                    businessHoursSla: Boolean(dept?.businessHoursSla),
                    useEscalationChain: Array.isArray(dept?.escalationChain) && dept.escalationChain.length > 0,
                    chainAfterMinutes: dept?.escalationChain?.[0]?.afterMinutes ?? 60,
                    chainCondition: dept?.escalationChain?.[0]?.condition || "UNACKNOWLEDGED",
                    chainReassign: (dept?.escalationChain?.[0]?.actions || []).includes("REASSIGN"),
                    chainRaise: (dept?.escalationChain?.[0]?.actions || []).includes("RAISE_PRIORITY"),
                    chainNotify: (dept?.escalationChain?.[0]?.notifyRoles || ["WARDEN", "HEADWARDEN"]).join(", "),
                    flags: { ...DEFAULT_DEPT_FLAGS, ...(dept?.flags || {}) },
                    modules: Array.isArray(dept?.modules) && dept.modules.length ? dept.modules : ["assigned_work", "work_history"],
                    permissions: { ...DEFAULT_DEPT_PERMISSIONS, ...(dept?.permissions || {}) },
                    accessRoles: Array.isArray(dept?.accessRoles) && dept.accessRoles.length ? dept.accessRoles : ["STAFF"],
                    isActive: dept?.isActive !== false,
                    notificationRecipients: (dept?.notificationRecipients || []).map(r => r?._id || r),
                    notificationConfig: {
                      notifySupervisor: notifCfg.notifySupervisor !== false,
                      notifyIncharge: notifCfg.notifyIncharge !== false,
                      notifyAssignedStaff: notifCfg.notifyAssignedStaff !== false,
                      notifyCustomRecipients: notifCfg.notifyCustomRecipients !== false,
                      events: {
                        onNewComplaint: eventsCfg.onNewComplaint !== false,
                        onAssignment: eventsCfg.onAssignment !== false,
                        onUnassigned: eventsCfg.onUnassigned !== false,
                        onAckDelay: eventsCfg.onAckDelay !== false,
                        onStartDelay: eventsCfg.onStartDelay !== false,
                        onEscalation: eventsCfg.onEscalation !== false,
                        onReassignment: eventsCfg.onReassignment !== false,
                        onResolution: eventsCfg.onResolution !== false
                      }
                    }
                  });
                  setActiveTab("settings");
                }}
                className={`px-3 py-1 rounded-md transition-all cursor-pointer ${activeTab === "settings" ? "bg-white dark:bg-slate-900 shadow-sm font-bold text-slate-900 dark:text-white" : "text-slate-600 dark:text-slate-400 hover:text-slate-900"}`}
              >
                Settings & SLA
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("history")}
                className={`px-3 py-1 rounded-md transition-all cursor-pointer ${activeTab === "history" ? "bg-white dark:bg-slate-900 shadow-sm font-bold text-slate-900 dark:text-white" : "text-slate-600 dark:text-slate-400 hover:text-slate-900"}`}
              >
                Assignment History ({(dept?.assignmentHistory || []).length})
              </button>
            </div>
          </div>
        </div>

        {/* Content Body */}
        <div className="p-6 space-y-6">
          {isLoading ? (
            <div className="p-12 text-center text-slate-400">Loading department telemetry and records...</div>
          ) : !dept ? (
            <div className="p-12 text-center text-slate-400">Department not found.</div>
          ) : (
            <>
              {/* TAB 1: OVERVIEW */}
              {activeTab === "overview" && (
                <div className="space-y-6">
                  {/* KPI Metric Grid (Interactive click-to-filter) */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
                    <div
                      onClick={() => { setComplaintStatusFilter("all"); setActiveTab("complaints"); }}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 cursor-pointer hover:border-slate-400 hover:shadow-xs transition-all"
                    >
                      <div className="flex items-center justify-between text-[11px] text-slate-500 font-medium">
                        <span>Total Assigned</span>
                        <span className="text-[10px] text-blue-600 font-semibold">View</span>
                      </div>
                      <span className="text-xl font-bold text-slate-900 dark:text-white mt-1 block">{metrics.totalAssigned || 0}</span>
                    </div>
                    <div
                      onClick={() => { setComplaintStatusFilter("Pending"); setActiveTab("complaints"); }}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 cursor-pointer hover:border-amber-400 hover:shadow-xs transition-all"
                    >
                      <div className="flex items-center justify-between text-[11px] text-slate-500 font-medium">
                        <span>Pending</span>
                        <span className="text-[10px] text-amber-600 font-semibold">Filter</span>
                      </div>
                      <span className="text-xl font-bold text-amber-600 mt-1 block">{metrics.pending || 0}</span>
                    </div>
                    <div
                      onClick={() => { setComplaintStatusFilter("In Progress"); setActiveTab("complaints"); }}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 cursor-pointer hover:border-blue-400 hover:shadow-xs transition-all"
                    >
                      <div className="flex items-center justify-between text-[11px] text-slate-500 font-medium">
                        <span>In Progress</span>
                        <span className="text-[10px] text-blue-600 font-semibold">Filter</span>
                      </div>
                      <span className="text-xl font-bold text-blue-600 mt-1 block">{metrics.inProgress || 0}</span>
                    </div>
                    <div
                      onClick={() => { setComplaintStatusFilter("Resolved"); setActiveTab("complaints"); }}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 cursor-pointer hover:border-emerald-400 hover:shadow-xs transition-all"
                    >
                      <div className="flex items-center justify-between text-[11px] text-slate-500 font-medium">
                        <span>Resolved</span>
                        <span className="text-[10px] text-emerald-600 font-semibold">Filter</span>
                      </div>
                      <span className="text-xl font-bold text-emerald-600 mt-1 block">{metrics.resolved || 0}</span>
                    </div>
                    <div
                      onClick={() => { setComplaintStatusFilter("Reopened"); setActiveTab("complaints"); }}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 cursor-pointer hover:border-purple-400 hover:shadow-xs transition-all"
                    >
                      <div className="flex items-center justify-between text-[11px] text-slate-500 font-medium">
                        <span>Reopened</span>
                        <span className="text-[10px] text-purple-600 font-semibold">Filter</span>
                      </div>
                      <span className="text-xl font-bold text-purple-600 mt-1 block">{metrics.reopened || 0}</span>
                    </div>
                    <div
                      onClick={() => { setComplaintStatusFilter("Overdue"); setActiveTab("complaints"); }}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 cursor-pointer hover:border-red-400 hover:shadow-xs transition-all"
                    >
                      <div className="flex items-center justify-between text-[11px] text-slate-500 font-medium">
                        <span>SLA Overdue</span>
                        <span className="text-[10px] text-red-600 font-semibold">Filter</span>
                      </div>
                      <span className={`text-xl font-bold mt-1 block ${(metrics.overdue || 0) > 0 ? "text-red-600" : "text-slate-400"}`}>
                        {metrics.overdue || 0}
                      </span>
                    </div>
                  </div>

                  {/* Summary & SLA Performance */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Supervisor Card */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
                      <div className="flex items-center justify-between text-xs text-slate-500 font-semibold uppercase">
                        <span>Department Supervisor</span>
                        <ShieldCheck className="w-4 h-4 text-purple-600" />
                      </div>
                      {dept.supervisor ? (
                        <>
                          <div className="font-bold text-sm text-slate-900 dark:text-white">
                            {dept.supervisor.name}
                          </div>
                          <div className="text-xs text-slate-500">
                            {dept.supervisor.designation || dept.supervisor.staffRole || "Supervisor"} · {dept.supervisor.phoneNumber || "No phone recorded"}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono">
                            {dept.supervisor.email}
                          </div>
                        </>
                      ) : (
                        <div className="text-xs text-amber-600 italic py-2">
                          No supervisor designated. Tasks assigned directly by management.
                        </div>
                      )}
                    </div>

                    {/* SLA Performance Card */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
                      <div className="flex items-center justify-between text-xs text-slate-500 font-semibold uppercase">
                        <span>SLA Compliance Performance</span>
                        <Clock className="w-4 h-4 text-blue-600" />
                      </div>
                      <div className="flex items-baseline gap-2">
                        <span className="text-2xl font-bold text-slate-900 dark:text-white">
                          {metrics.slaComplianceRate || 100}%
                        </span>
                        <span className="text-xs text-slate-500">within configured response SLA</span>
                      </div>
                      <div className="text-xs text-slate-500">
                        Average resolution time: <strong>{metrics.avgResolutionHours} hours</strong>
                      </div>
                    </div>
                  </div>

                  {/* Handled Categories */}
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/20 space-y-2">
                    <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider">Configured Problem Categories</h4>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {(dept.complaintCategories || []).length === 0 ? (
                        <span className="text-xs text-slate-400 italic">No specific categories mapped.</span>
                      ) : (
                        dept.complaintCategories.map((cat) => (
                          <span key={cat} className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 font-medium text-xs">
                            {cat}
                          </span>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Quick staff snapshot */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                        Assigned Maintenance Personnel ({staffMembers.length})
                      </h4>
                      <Button size="sm" variant="ghost" onClick={() => setActiveTab("staff")} className="text-xs text-blue-600 h-7 p-0 cursor-pointer">
                        Manage Staff →
                      </Button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                      {staffMembers.slice(0, 6).map((s) => (
                        <div key={s.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-slate-900 dark:text-white truncate">{s.name}</span>
                            {s.isSupervisor && (
                              <Badge variant="outline" className="text-[9px] bg-purple-50 text-purple-700 border-purple-200">
                                Sup
                              </Badge>
                            )}
                          </div>
                          <div className="text-slate-500">{s.designation} · {s.phoneNumber || "No phone"}</div>
                          <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 pt-1">
                            {s.activeWorkload || 0} active tasks ({s.resolvedCount || 0} resolved)
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: ASSIGNED STAFF */}
              {activeTab === "staff" && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white">Department Staff Roster</h4>
                      <p className="text-xs text-slate-500">Personnel allocated to {dept.name} with real-time active workload and performance metrics.</p>
                    </div>
                    <Button size="sm" onClick={() => setShowAssignStaff(true)} className="cursor-pointer">
                      <Plus className="w-4 h-4 mr-1.5" />
                      Add Staff Member
                    </Button>
                  </div>

                  {/* Add Staff Member 3-Way Modal */}
                  <AddStaffModal
                    open={showAssignStaff}
                    onOpenChange={setShowAssignStaff}
                    departments={allDepts}
                    defaultDepartment={dept}
                    initialMode="manual"
                    onSuccess={() => refetch()}
                  />

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="p-3">Staff Member</th>
                          <th className="p-3">Contact</th>
                          <th className="p-3">Designation</th>
                          <th className="p-3 text-center">Active Jobs</th>
                          <th className="p-3 text-center">Resolved</th>
                          <th className="p-3 text-center">Overdue</th>
                          <th className="p-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {staffMembers.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="p-8 text-center text-slate-400">
                              No staff assigned to this department yet.
                            </td>
                          </tr>
                        ) : (
                          staffMembers.map((s) => (
                            <tr key={s.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                              <td className="p-3 font-medium text-slate-900 dark:text-white">
                                <div className="flex items-center gap-1.5">
                                  <span>{s.name}</span>
                                  {s.isSupervisor && (
                                    <Badge variant="outline" className="text-[9px] bg-purple-50 text-purple-700 border-purple-200">
                                      Supervisor
                                    </Badge>
                                  )}
                                </div>
                                <div className="text-[10px] text-slate-400 font-mono">{s.email}</div>
                              </td>
                              <td className="p-3">
                                <div>{s.phoneNumber || s.phone || "—"}</div>
                                <div className="font-mono text-[10px] text-slate-400">{s.employeeId && !s.employeeId.startsWith("staff_") ? `ID: ${s.employeeId}` : ""}</div>
                              </td>
                              <td className="p-3 text-slate-600 dark:text-slate-400">{s.designation}</td>
                              <td className="p-3 text-center font-bold text-slate-900 dark:text-white">
                                {s.activeWorkload || 0}
                              </td>
                              <td className="p-3 text-center font-semibold text-emerald-600">
                                {s.resolvedCount || 0}
                              </td>
                              <td className="p-3 text-center">
                                {(s.overdueCount || 0) > 0 ? (
                                  <Badge variant="destructive" className="text-[10px]">
                                    {s.overdueCount}
                                  </Badge>
                                ) : (
                                  <span className="text-slate-400">0</span>
                                )}
                              </td>
                              <td className="p-3 text-right space-x-1 whitespace-nowrap">
                                {!s.isSupervisor && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => setSupervisorMutation.mutate(s.id)}
                                    className="h-7 text-[11px] px-2 cursor-pointer"
                                  >
                                    Make Supervisor
                                  </Button>
                                )}
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    setTransferTarget(s);
                                    setTransferForm({
                                      targetDepartmentId: "",
                                      reassignOutstandingWork: true,
                                      reassignToStaffId: "",
                                      newDesignation: s.designation || "",
                                      reason: "Departmental Reallocation"
                                    });
                                  }}
                                  className="h-7 text-[11px] px-2 text-blue-600 border-blue-200 hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                                >
                                  Transfer
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => removeStaffMutation.mutate(s.id)}
                                  className="h-7 text-[11px] px-2 text-red-600 hover:text-red-700 cursor-pointer"
                                >
                                  Remove
                                </Button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Inline Transfer Staff Dialog */}
                  {transferTarget && (
                    <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/30 space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <h5 className="text-xs font-bold text-blue-950 dark:text-blue-200">
                            Transfer Employee: {transferTarget.name}
                          </h5>
                          <p className="text-[11px] text-blue-700/80 dark:text-blue-400">
                            Reallocate from {dept.name} to another department with safe complaint reassignment.
                          </p>
                        </div>
                        <button type="button" onClick={() => setTransferTarget(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <div>
                          <label className="text-[11px] font-semibold block mb-1">Target Department *</label>
                          <select
                            value={transferForm.targetDepartmentId}
                            onChange={(e) => setTransferForm({ ...transferForm, targetDepartmentId: e.target.value })}
                            className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-white dark:bg-slate-900"
                          >
                            <option value="">Select Destination Department...</option>
                            {allDepts.filter(d => String(d._id) !== String(dept._id) && d.isActive).map(d => (
                              <option key={d._id} value={d._id}>{d.name} ({d.code})</option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="text-[11px] font-semibold block mb-1">New Designation (optional)</label>
                          <Input
                            value={transferForm.newDesignation}
                            onChange={(e) => setTransferForm({ ...transferForm, newDesignation: e.target.value })}
                            placeholder="e.g. Senior Technician"
                            className="h-8 text-xs bg-white dark:bg-slate-900"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="text-[11px] font-semibold block mb-1">Transfer Reason / Operational Justification *</label>
                          <Input
                            value={transferForm.reason}
                            onChange={(e) => setTransferForm({ ...transferForm, reason: e.target.value })}
                            placeholder="e.g. Workload balancing, departmental transfer, specialist reallocation"
                            className="h-8 text-xs bg-white dark:bg-slate-900"
                          />
                        </div>

                        <div className="sm:col-span-2 flex items-center gap-2 pt-1">
                          <input
                            type="checkbox"
                            id="reassignWorkCheck"
                            checked={transferForm.reassignOutstandingWork}
                            onChange={(e) => setTransferForm({ ...transferForm, reassignOutstandingWork: e.target.checked })}
                            className="rounded border-slate-300"
                          />
                          <label htmlFor="reassignWorkCheck" className="text-xs text-slate-700 dark:text-slate-300 font-medium">
                            Safely reassign open complaints ({transferTarget.activeWorkload || 0} active jobs) to {dept.name} department queue / colleagues
                          </label>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2 pt-2 border-t border-blue-200/60 dark:border-blue-900/40">
                        <Button size="sm" variant="ghost" onClick={() => setTransferTarget(null)} className="h-8 text-xs cursor-pointer">
                          Cancel
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => {
                            if (!transferForm.targetDepartmentId) {
                              toast.error("Please select a target department.");
                              return;
                            }
                            transferStaffMutation.mutate({
                              staffId: transferTarget.id,
                              payload: transferForm
                            });
                          }}
                          disabled={transferStaffMutation.isPending || !transferForm.targetDepartmentId}
                          className="h-8 text-xs cursor-pointer"
                        >
                          {transferStaffMutation.isPending ? "Transferring..." : "Confirm Department Transfer"}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: COMPLAINTS */}
              {activeTab === "complaints" && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white">Department Complaints List</h4>
                      <p className="text-xs text-slate-500">All registered tasks routed to {dept.name}. Click any complaint to open full detail view.</p>
                    </div>
                    <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg text-xs">
                      {["all", "Pending", "In Progress", "Resolved", "Overdue"].map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setComplaintStatusFilter(st)}
                          className={`px-2.5 py-1 rounded-md font-semibold transition-all cursor-pointer ${
                            complaintStatusFilter === st
                              ? "bg-white dark:bg-slate-900 text-blue-600 shadow-xs"
                              : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
                          }`}
                        >
                          {st === "all" ? "All" : st}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="p-3">Complaint</th>
                          <th className="p-3">Room</th>
                          <th className="p-3">Resident</th>
                          <th className="p-3">Assigned Staff</th>
                          <th className="p-3">Status</th>
                          <th className="p-3">SLA / Escalation</th>
                          <th className="p-3 text-right">Submitted</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {(complaints || []).filter((c) => {
                          if (complaintStatusFilter === "all") return true;
                          if (complaintStatusFilter === "Pending") return c.status !== "Resolved" && c.status !== "In Progress" && c.status !== "Reopened";
                          if (complaintStatusFilter === "In Progress") return c.status === "In Progress";
                          if (complaintStatusFilter === "Resolved") return c.status === "Resolved";
                          if (complaintStatusFilter === "Overdue") return (c.escalationLevel || 0) > 0 || (Date.now() - new Date(c.createdAt)) / 3600000 > 48;
                          return true;
                        }).length === 0 ? (
                          <tr>
                            <td colSpan={7} className="p-8 text-center text-slate-400">
                              No complaints found under filter: {complaintStatusFilter}.
                            </td>
                          </tr>
                        ) : (
                          (complaints || []).filter((c) => {
                            if (complaintStatusFilter === "all") return true;
                            if (complaintStatusFilter === "Pending") return c.status !== "Resolved" && c.status !== "In Progress" && c.status !== "Reopened";
                            if (complaintStatusFilter === "In Progress") return c.status === "In Progress";
                            if (complaintStatusFilter === "Resolved") return c.status === "Resolved";
                            if (complaintStatusFilter === "Overdue") return (c.escalationLevel || 0) > 0 || (Date.now() - new Date(c.createdAt)) / 3600000 > 48;
                            return true;
                          }).map((c) => (
                            <tr
                              key={c._id}
                              onClick={() => onComplaintClick && onComplaintClick(c._id)}
                              className="hover:bg-blue-50/40 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                            >
                              <td className="p-3 font-semibold text-slate-900 dark:text-white max-w-xs truncate">
                                {c.title}
                              </td>
                              <td className="p-3 font-semibold">
                                Room {c.doorNumber || c.studentId?.doorNumber || "General"}
                              </td>
                              <td className="p-3 text-slate-600 dark:text-slate-400">
                                {c.studentId?.name || "Student"}
                              </td>
                              <td className="p-3">
                                {c.assignedTo ? (
                                  <span className="font-medium text-slate-800 dark:text-slate-200">{c.assignedTo.name}</span>
                                ) : (
                                  <span className="text-amber-600 font-semibold italic">Unassigned</span>
                                )}
                              </td>
                              <td className="p-3">
                                <Badge variant={c.status === "Resolved" ? "success" : c.status === "In Progress" ? "warning" : "default"}>
                                  {c.status}
                                </Badge>
                              </td>
                              <td className="p-3">
                                <SlaBadge level={c.escalationLevel} status={c.status} createdAt={c.createdAt} />
                              </td>
                              <td className="p-3 text-right text-slate-400 font-mono text-[11px]">
                                {new Date(c.createdAt).toLocaleDateString()}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* TAB 4: SETTINGS & SLA */}
              {activeTab === "settings" && (
                <div className="space-y-4">
                  <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">Configure Department & Operational Policies</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-xs font-semibold block mb-1">Department Name</label>
                        <Input
                          value={editForm.name}
                          onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                          className="h-9 text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-xs font-semibold block mb-1">Department Supervisor</label>
                        <select
                          value={editForm.supervisor}
                          onChange={(e) => setEditForm({ ...editForm, supervisor: e.target.value })}
                          className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-transparent"
                        >
                          <option value="">None Designated</option>
                          {staffMembers.filter(s => s.isActive).map((s) => (
                            <option key={s.id} value={s.id}>{s.name} ({s.designation})</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="text-xs font-semibold block mb-1">Department Description</label>
                      <Input
                        value={editForm.description}
                        onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                        className="h-9 text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold block mb-1">Mapped Complaint Categories (comma separated)</label>
                      <Input
                        value={editForm.complaintCategories}
                        onChange={(e) => setEditForm({ ...editForm, complaintCategories: e.target.value })}
                        className="h-9 text-xs"
                      />
                    </div>

                    {/* Workload & Assignment Rules */}
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
                      <h5 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">Assignment Rules & Workload Policy</h5>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="text-xs font-semibold block mb-1">Balancing Strategy</label>
                          <select
                            value={editForm.balancingStrategy}
                            onChange={(e) => setEditForm({ ...editForm, balancingStrategy: e.target.value })}
                            className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-transparent"
                          >
                            <option value="LOWEST_WORKLOAD">LOWEST_WORKLOAD (Default)</option>
                            <option value="LEAST_ACTIVE_LOAD">LEAST_ACTIVE_LOAD</option>
                            <option value="ROUND_ROBIN">ROUND_ROBIN</option>
                            <option value="PRIORITY_AWARE">PRIORITY_AWARE</option>
                            <option value="SKILL_WEIGHTED">SKILL_WEIGHTED</option>
                            <option value="MANUAL_FALLBACK">MANUAL_FALLBACK (Department Queue)</option>
                            <option value="MANUAL_TRIAGE">MANUAL_TRIAGE (Supervisor picks)</option>
                            <option value="SHIFT_AWARE">SHIFT_AWARE (On-shift staff)</option>
                          </select>
                        </div>
                        <label className="flex items-center gap-2 text-xs font-semibold sm:col-span-2">
                          <input type="checkbox" checked={Boolean(editForm.businessHoursSla)} disabled={readOnly}
                            onChange={(e) => setEditForm({ ...editForm, businessHoursSla: e.target.checked })} />
                          Count SLA only during hostel working hours and outside holidays
                        </label>
                        <label className="flex items-center gap-2 text-xs font-semibold sm:col-span-2">
                          <input type="checkbox" checked={Boolean(editForm.useEscalationChain)} disabled={readOnly}
                            onChange={(e) => setEditForm({ ...editForm, useEscalationChain: e.target.checked })} />
                          Use a custom escalation chain (replaces the default thresholds for this department)
                        </label>
                        {editForm.useEscalationChain && (
                          <>
                            <PolicyNumberField label="Chain: escalate after (minutes)" min={5} max={10080} value={editForm.chainAfterMinutes}
                              disabled={readOnly} onChange={(v) => setEditForm({ ...editForm, chainAfterMinutes: v })} />
                            <div>
                              <label className="text-xs font-semibold block mb-1">Chain condition</label>
                              <select value={editForm.chainCondition} disabled={readOnly}
                                onChange={(e) => setEditForm({ ...editForm, chainCondition: e.target.value })}
                                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-transparent">
                                <option value="UNACKNOWLEDGED">UNACKNOWLEDGED</option>
                                <option value="UNSTARTED">UNSTARTED</option>
                                <option value="UNRESOLVED">UNRESOLVED</option>
                                <option value="REOPENED">REOPENED</option>
                              </select>
                            </div>
                            <label className="flex items-center gap-2 text-xs font-semibold">
                              <input type="checkbox" checked={Boolean(editForm.chainReassign)} disabled={readOnly}
                                onChange={(e) => setEditForm({ ...editForm, chainReassign: e.target.checked })} />
                              Reassign when this level fires
                            </label>
                            <label className="flex items-center gap-2 text-xs font-semibold">
                              <input type="checkbox" checked={Boolean(editForm.chainRaise)} disabled={readOnly}
                                onChange={(e) => setEditForm({ ...editForm, chainRaise: e.target.checked })} />
                              Raise priority when this level fires
                            </label>
                            <div className="sm:col-span-2">
                              <label className="text-xs font-semibold block mb-1">Notify roles (comma separated)</label>
                              <Input value={editForm.chainNotify} disabled={readOnly}
                                onChange={(e) => setEditForm({ ...editForm, chainNotify: e.target.value })}
                                className="h-9 text-xs" />
                            </div>
                          </>
                        )}
                        <div className="sm:col-span-2 space-y-2 rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                          <label className="text-xs font-semibold block">Hostel holidays (YYYY-MM-DD, comma separated). Applies to every department.</label>
                          <Input
                            value={holidayDraft ?? (settingsDoc?.operationalCalendar?.holidays || []).join(", ")}
                            disabled={readOnly}
                            onChange={(e) => setHolidayDraft(e.target.value)}
                            className="h-9 text-xs"
                            placeholder="2026-01-26, 2026-08-15"
                          />
                          {!readOnly && (
                            <Button type="button" size="sm" variant="outline" className="cursor-pointer"
                              disabled={saveCalendarMutation.isPending}
                              onClick={() => {
                                const holidays = (holidayDraft ?? (settingsDoc?.operationalCalendar?.holidays || []).join(", "))
                                  .split(",").map(s => s.trim()).filter(Boolean);
                                saveCalendarMutation.mutate(holidays);
                              }}>
                              {saveCalendarMutation.isPending ? "Saving calendar..." : "Save hostel calendar"}
                            </Button>
                          )}
                        </div>
                        <div className="sm:col-span-2 space-y-2 rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                          <label className="text-xs font-semibold block">Category intake</label>
                          <select value={intakeCategoryId} disabled={readOnly} onChange={(e) => setIntakeCategoryId(e.target.value)}
                            className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-transparent">
                            <option value="">Select a category</option>
                            {intakeCategories.filter((c) => String(c.departmentId) === String(departmentId)).map((c) => (
                              <option key={c.id} value={c.id}>{c.name}</option>
                            ))}
                          </select>
                          <Input value={intakeFieldLabel} disabled={readOnly} placeholder="Required extra question, e.g. Leak location"
                            onChange={(e) => setIntakeFieldLabel(e.target.value)} className="h-9 text-xs" />
                          <div className="grid grid-cols-2 gap-2">
                            <Input value={intakeReopenLimit} disabled={readOnly} placeholder="Reopen limit (0-10)"
                              onChange={(e) => setIntakeReopenLimit(e.target.value)} className="h-9 text-xs" />
                            <Input value={intakeAutoCloseDays} disabled={readOnly} placeholder="Auto-close days (1-90)"
                              onChange={(e) => setIntakeAutoCloseDays(e.target.value)} className="h-9 text-xs" />
                          </div>
                          <label className="flex items-center gap-2 text-xs font-semibold">
                            <input type="checkbox" checked={intakeAfterPhoto} disabled={readOnly} onChange={(e) => setIntakeAfterPhoto(e.target.checked)} />
                            Require an after photo before resolve
                          </label>
                          {!readOnly && (
                            <Button type="button" size="sm" variant="outline" className="cursor-pointer" disabled={!intakeCategoryId || saveIntakeMutation.isPending}
                              onClick={() => saveIntakeMutation.mutate()}>
                              {saveIntakeMutation.isPending ? "Saving intake..." : "Save category intake"}
                            </Button>
                          )}
                        </div>
                        <PolicyNumberField label="Max Active Jobs / Employee" min={1} max={100} value={editForm.maxActiveJobsPerEmployee}
                          disabled={readOnly} onChange={(v) => setEditForm({ ...editForm, maxActiveJobsPerEmployee: v })} />
                        <PolicyNumberField label="Workload Weight: Pending Job" min={0} max={10} step={0.5} value={editForm.weightPending}
                          disabled={readOnly} hint="Score added per pending job when balancing" onChange={(v) => setEditForm({ ...editForm, weightPending: v })} />
                        <PolicyNumberField label="Workload Weight: Overdue Job" min={0} max={10} step={0.5} value={editForm.weightOverdue}
                          disabled={readOnly} hint="Score added per overdue job when balancing" onChange={(v) => setEditForm({ ...editForm, weightOverdue: v })} />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <PolicyToggle id="autoAssignIndividual" label="Auto-assign to an individual employee" checked={editForm.autoAssignIndividual}
                          disabled={readOnly} hint="Off = complaints wait in the department queue for manual assignment"
                          onChange={(v) => setEditForm({ ...editForm, autoAssignIndividual: v })} />
                        <PolicyToggle id="autoReassignOnAckTimeout" label="Auto-reassign when acknowledgement deadline passes" checked={editForm.autoReassignOnAckTimeout}
                          disabled={readOnly} onChange={(v) => setEditForm({ ...editForm, autoReassignOnAckTimeout: v })} />
                      </div>
                    </div>

                    {/* Escalation Policies */}
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
                      <h5 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">Time-Based Escalation Policies</h5>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <PolicyNumberField label="Unresolved Escalation Threshold (Hours)" min={1} max={720} value={editForm.unresolvedThresholdHours}
                          disabled={readOnly} onChange={(v) => setEditForm({ ...editForm, unresolvedThresholdHours: v })} />
                        <PolicyNumberField label="Acknowledgment Deadline (Minutes)" min={5} max={1440} value={editForm.ackDeadlineMinutes}
                          disabled={readOnly} onChange={(v) => setEditForm({ ...editForm, ackDeadlineMinutes: v })} />
                        <PolicyNumberField label="Start-Work Deadline after Acceptance (Minutes)" min={5} max={2880} value={editForm.startDeadlineMinutes}
                          disabled={readOnly} onChange={(v) => setEditForm({ ...editForm, startDeadlineMinutes: v })} />
                        <PolicyNumberField label="In-Progress Resolution Deadline (Minutes)" min={15} max={43200} value={editForm.resolveDeadlineMinutes}
                          disabled={readOnly} onChange={(v) => setEditForm({ ...editForm, resolveDeadlineMinutes: v })} />
                        <PolicyNumberField label="Re-Escalation Interval (Minutes)" min={15} max={2880} value={editForm.reEscalationIntervalMinutes}
                          disabled={readOnly} hint="Minimum gap before the same complaint escalates again" onChange={(v) => setEditForm({ ...editForm, reEscalationIntervalMinutes: v })} />
                      </div>
                      <div>
                        <p className="text-xs font-semibold mb-1">Resolution SLA by Priority (Hours) — must satisfy Emergency ≤ High ≤ Normal ≤ Low</p>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          {["emergency", "high", "normal", "low"].map((tier) => (
                            <PolicyNumberField key={tier} label={tier.charAt(0).toUpperCase() + tier.slice(1)} min={0.5} max={720} step={0.5}
                              value={editForm.priorityThresholdsHours?.[tier]} disabled={readOnly}
                              onChange={(v) => setEditForm({ ...editForm, priorityThresholdsHours: { ...editForm.priorityThresholdsHours, [tier]: v } })} />
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Dashboard Modules, Permissions & Role Access */}
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-4">
                      <div>
                        <h5 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">Dashboard Modules & Role Access</h5>
                        <p className="text-[11px] text-slate-500">Choose which sections are enabled on this department dashboard and which roles can access it.</p>
                      </div>

                      <div className="space-y-1.5">
                        <span className="text-xs font-semibold block">Enabled Dashboard Sections</span>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {DASHBOARD_MODULE_OPTIONS.map((mod) => {
                            const checked = (editForm.modules || []).includes(mod.key);
                            return (
                              <PolicyToggle
                                key={mod.key}
                                id={`dept-mod-${mod.key}`}
                                label={mod.label}
                                hint={mod.hint}
                                checked={checked}
                                disabled={readOnly}
                                onChange={(v) => {
                                  const curr = editForm.modules || [];
                                  const next = v ? Array.from(new Set([...curr, mod.key])) : curr.filter(k => k !== mod.key);
                                  setEditForm({ ...editForm, modules: next });
                                }}
                              />
                            );
                          })}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <span className="text-xs font-semibold block">Department RBAC Permissions</span>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-800">
                          {DEPT_PERMISSION_OPTIONS.map((perm) => (
                            <label key={perm.key} className="flex items-center gap-2 text-xs cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(editForm.permissions?.[perm.key])}
                                disabled={readOnly}
                                onChange={(e) => setEditForm({
                                  ...editForm,
                                  permissions: { ...editForm.permissions, [perm.key]: e.target.checked }
                                })}
                                className="rounded border-slate-300"
                              />
                              <span>{perm.label}</span>
                            </label>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <span className="text-xs font-semibold block">Roles Allowed to Access This Dashboard</span>
                        <div className="flex flex-wrap gap-2">
                          {(roleMatrixData?.roles || ["STAFF", "WARDEN", "HEADWARDEN", "INCHARGE", "WIFI_INCHARGE", "SECURITY"])
                            .filter((r) => !["STUDENT", "MAIN_ADMIN", "ANTI_RAGGING"].includes(r))
                            .map((r) => {
                              const customRec = (roleMatrixData?.customRoleRecords || []).find(c => c.role === r);
                              const label = customRec ? `${customRec.displayName || r} (Custom)` : r;
                              const checked = (editForm.accessRoles || []).includes(r);
                              return (
                                <label key={r} className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 cursor-pointer ${
                                  checked ? "border-blue-500 bg-blue-50/70 dark:bg-blue-950/30 font-semibold text-blue-700 dark:text-blue-300" : "border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400"
                                }`}>
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={readOnly}
                                    onChange={(e) => {
                                      const curr = editForm.accessRoles || [];
                                      const next = e.target.checked ? Array.from(new Set([...curr, r])) : curr.filter(x => x !== r);
                                      setEditForm({ ...editForm, accessRoles: next });
                                    }}
                                  />
                                  <span>{label}</span>
                                </label>
                              );
                            })}
                        </div>
                      </div>
                    </div>

                    {/* Behaviour Flags */}
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
                      <h5 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">Department Behaviour</h5>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {DEPT_FLAG_FIELDS.map((f) => {
                          const lockedConfidential = f.key === "confidential" && (dept?.code === "ANTI_RAGGING" || dept?.flags?.confidential === true);
                          return (
                            <PolicyToggle key={f.key} id={`flag-${f.key}`} label={f.label} hint={lockedConfidential ? "Irreversible: confidentiality cannot be turned off" : f.hint}
                              checked={Boolean(editForm.flags?.[f.key])} disabled={readOnly || lockedConfidential}
                              onChange={(v) => setEditForm({ ...editForm, flags: { ...editForm.flags, [f.key]: v } })} />
                          );
                        })}
                      </div>
                    </div>

                    {/* Notification Recipients & Operational Event Triggers */}
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <h5 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                            Notification Recipients & Event Channels
                          </h5>
                          <p className="text-[11px] text-slate-500">
                            Configure which department stakeholders and automated triggers receive real-time notifications.
                          </p>
                        </div>
                      </div>

                      {/* Stakeholder delivery checkboxes */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-800">
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            id="notifSupervisor"
                            checked={editForm.notificationConfig?.notifySupervisor}
                            disabled={readOnly}
                            onChange={(e) => setEditForm({
                              ...editForm,
                              notificationConfig: {
                                ...editForm.notificationConfig,
                                notifySupervisor: e.target.checked
                              }
                            })}
                            className="rounded border-slate-300"
                          />
                          <label htmlFor="notifSupervisor" className="text-xs text-slate-700 dark:text-slate-300 font-medium">
                            Notify Department Supervisor
                          </label>
                        </div>

                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            id="notifIncharge"
                            checked={editForm.notificationConfig?.notifyIncharge}
                            disabled={readOnly}
                            onChange={(e) => setEditForm({
                              ...editForm,
                              notificationConfig: {
                                ...editForm.notificationConfig,
                                notifyIncharge: e.target.checked
                              }
                            })}
                            className="rounded border-slate-300"
                          />
                          <label htmlFor="notifIncharge" className="text-xs text-slate-700 dark:text-slate-300 font-medium">
                            Notify Hostel Incharge (Operations)
                          </label>
                        </div>

                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            id="notifAssignedStaff"
                            checked={editForm.notificationConfig?.notifyAssignedStaff}
                            disabled={readOnly}
                            onChange={(e) => setEditForm({
                              ...editForm,
                              notificationConfig: {
                                ...editForm.notificationConfig,
                                notifyAssignedStaff: e.target.checked
                              }
                            })}
                            className="rounded border-slate-300"
                          />
                          <label htmlFor="notifAssignedStaff" className="text-xs text-slate-700 dark:text-slate-300 font-medium">
                            Notify Assigned Staff Directly
                          </label>
                        </div>

                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            id="notifCustomRecipients"
                            checked={editForm.notificationConfig?.notifyCustomRecipients}
                            disabled={readOnly}
                            onChange={(e) => setEditForm({
                              ...editForm,
                              notificationConfig: {
                                ...editForm.notificationConfig,
                                notifyCustomRecipients: e.target.checked
                              }
                            })}
                            className="rounded border-slate-300"
                          />
                          <label htmlFor="notifCustomRecipients" className="text-xs text-slate-700 dark:text-slate-300 font-medium">
                            Notify Custom Department Recipients
                          </label>
                        </div>
                      </div>

                      {/* Custom Recipients Selection */}
                      <div className="space-y-2">
                        <label className="text-xs font-semibold block text-slate-700 dark:text-slate-300">
                          Custom Department Recipients ({editForm.notificationRecipients?.length || 0} selected)
                        </label>
                        <div className="flex flex-wrap gap-1.5 p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 min-h-[38px]">
                          {editForm.notificationRecipients?.length === 0 ? (
                            <span className="text-xs text-slate-400 italic">No custom recipients selected. Only supervisor/incharge will be alerted.</span>
                          ) : (
                            editForm.notificationRecipients.map((uid) => {
                              const found = (allStaff || []).find(s => String(s.id || s._id) === String(uid)) ||
                                (staffMembers || []).find(s => String(s.id || s._id) === String(uid)) ||
                                (dept?.notificationRecipients || []).find(r => String(r._id || r) === String(uid));
                              const label = found?.name ? `${found.name} (${found.designation || found.staffRole || 'Staff'})` : "Staff Recipient";
                              return (
                                <Badge key={uid} variant="secondary" className="flex items-center gap-1 text-xs">
                                  <span>{label}</span>
                                  {!readOnly && (
                                    <button
                                      type="button"
                                      onClick={() => setEditForm({
                                        ...editForm,
                                        notificationRecipients: editForm.notificationRecipients.filter(id => String(id) !== String(uid))
                                      })}
                                      className="text-slate-400 hover:text-slate-700 ml-0.5 cursor-pointer"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  )}
                                </Badge>
                              );
                            })
                          )}
                        </div>

                        {!readOnly && (
                          <div className="flex items-center gap-2">
                            <select
                              id="selectNotificationRecipient"
                              value=""
                              onChange={(e) => {
                                const newId = e.target.value;
                                if (newId && !editForm.notificationRecipients.includes(newId)) {
                                  setEditForm({
                                    ...editForm,
                                    notificationRecipients: [...editForm.notificationRecipients, newId]
                                  });
                                }
                              }}
                              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-transparent flex-1"
                            >
                              <option value="">+ Add staff member to department notifications...</option>
                              {allStaff.filter(s => s.isActive && !editForm.notificationRecipients.includes(s.id || s._id)).map(s => (
                                <option key={s.id || s._id} value={s.id || s._id}>
                                  {s.name} ({s.staffRole || s.designation || s.role}) — {s.email}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>

                      {/* Event Notification Channels Grid */}
                      <div className="space-y-2 pt-1">
                        <label className="text-xs font-semibold block text-slate-700 dark:text-slate-300">
                          Operational Event Triggers
                        </label>
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2 text-xs">
                          {[
                            { key: "onNewComplaint", label: "New Complaint", desc: "Incoming submission" },
                            { key: "onAssignment", label: "Assignment", desc: "Ticket allocated" },
                            { key: "onUnassigned", label: "Unassigned Queue", desc: "Capacity / no staff alert" },
                            { key: "onAckDelay", label: "Ack Delay", desc: "Acknowledgment timeout" },
                            { key: "onStartDelay", label: "Work-Start Delay", desc: "Commencement timeout" },
                            { key: "onEscalation", label: "SLA Escalation", desc: "Threshold breach" },
                            { key: "onReassignment", label: "Reassignment", desc: "Staff transfer / reallocation" },
                            { key: "onResolution", label: "Resolution", desc: "Work completed" }
                          ].map(ev => (
                            <label
                              key={ev.key}
                              className={`flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer transition-colors ${editForm.notificationConfig?.events?.[ev.key]
                                ? "bg-blue-50/50 dark:bg-blue-950/20 border-blue-200 dark:border-blue-900/50"
                                : "bg-slate-50/50 dark:bg-slate-800/20 border-slate-200/60 dark:border-slate-800 text-slate-400"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={editForm.notificationConfig?.events?.[ev.key] !== false}
                                disabled={readOnly}
                                onChange={(e) => setEditForm({
                                  ...editForm,
                                  notificationConfig: {
                                    ...editForm.notificationConfig,
                                    events: {
                                      ...editForm.notificationConfig?.events,
                                      [ev.key]: e.target.checked
                                    }
                                  }
                                })}
                                className="mt-0.5 rounded border-slate-300"
                              />
                              <div>
                                <div className="font-semibold text-slate-800 dark:text-slate-200">{ev.label}</div>
                                <div className="text-[10px] text-slate-500">{ev.desc}</div>
                              </div>
                            </label>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                      <div className="text-xs">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">Department Operational Status: </span>
                        <Badge variant={dept?.isActive !== false ? "default" : "secondary"} className="ml-1">
                          {dept?.isActive !== false ? "Active" : "Inactive"}
                        </Badge>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Historical complaints, staff records, and audit logs remain intact when deactivated.
                        </p>
                      </div>
                      {!readOnly && (
                        <Button
                          type="button"
                          size="sm"
                          variant={dept?.isActive !== false ? "outline" : "default"}
                          onClick={() => setStatusConfirmTargetActive(!(dept?.isActive !== false))}
                          className={`cursor-pointer ${dept?.isActive !== false ? "text-amber-600 border-amber-300 hover:bg-amber-50" : "bg-emerald-600 hover:bg-emerald-700 text-white"}`}
                        >
                          {dept?.isActive !== false ? "Deactivate Department" : "Activate Department"}
                        </Button>
                      )}
                    </div>

                    {!readOnly && (
                      <div className="pt-2">
                        <Button
                          size="sm"
                          onClick={() => {
                            const categoriesArray = editForm.complaintCategories
                              ? editForm.complaintCategories.split(",").map(s => s.trim()).filter(Boolean)
                              : [];
                            updateDeptMutation.mutate({
                              name: editForm.name,
                              description: editForm.description,
                              supervisor: editForm.supervisor || null,
                              complaintCategories: categoriesArray,
                              workloadPolicy: {
                                balancingStrategy: editForm.balancingStrategy,
                                maxActiveJobsPerEmployee: editForm.maxActiveJobsPerEmployee,
                                weightPending: editForm.weightPending,
                                weightOverdue: editForm.weightOverdue,
                                autoAssignIndividual: editForm.autoAssignIndividual,
                                autoReassignOnAckTimeout: editForm.autoReassignOnAckTimeout
                              },
                              escalationPolicy: {
                                unresolvedThresholdHours: editForm.unresolvedThresholdHours,
                                ackDeadlineMinutes: editForm.ackDeadlineMinutes,
                                startDeadlineMinutes: editForm.startDeadlineMinutes,
                                resolveDeadlineMinutes: editForm.resolveDeadlineMinutes,
                                reEscalationIntervalMinutes: editForm.reEscalationIntervalMinutes,
                                priorityThresholdsHours: editForm.priorityThresholdsHours
                              },
                              flags: editForm.flags,
                              modules: editForm.modules,
                              permissions: editForm.permissions,
                              accessRoles: editForm.accessRoles,
                              businessHoursSla: Boolean(editForm.businessHoursSla),
                              escalationChain: editForm.useEscalationChain ? [{
                                order: 1,
                                afterMinutes: Number(editForm.chainAfterMinutes) || 60,
                                condition: editForm.chainCondition,
                                actions: ["NOTIFY", ...(editForm.chainReassign ? ["REASSIGN"] : []), ...(editForm.chainRaise ? ["RAISE_PRIORITY"] : [])],
                                notifyRoles: String(editForm.chainNotify || "").split(",").map(s => s.trim().toUpperCase()).filter(Boolean)
                              }] : [],
                              notificationRecipients: editForm.notificationRecipients,
                              notificationConfig: editForm.notificationConfig,
                              isActive: editForm.isActive
                            });
                          }}
                          disabled={updateDeptMutation.isPending}
                          className="cursor-pointer"
                        >
                          {updateDeptMutation.isPending ? "Saving..." : "Save Department Configuration"}
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 5: ASSIGNMENT & REALLOCATION HISTORY */}
              {activeTab === "history" && (
                <div className="space-y-4">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">Department Assignment & Staffing History</h4>
                    <p className="text-xs text-slate-500">Chronological audit trail of ticket assignments, reassignments, work transfers, and staffing events for {dept.name}.</p>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/50 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="p-3">Time</th>
                          <th className="p-3">Event Action</th>
                          <th className="p-3">Ticket / Subject</th>
                          <th className="p-3">Actor / Reassigned By</th>
                          <th className="p-3">Assignment Note</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {(dept.assignmentHistory || []).length === 0 ? (
                          <tr>
                            <td colSpan={5} className="p-8 text-center text-slate-400">
                              No assignment or staffing events recorded yet.
                            </td>
                          </tr>
                        ) : (
                          (dept.assignmentHistory || []).map((ev) => (
                            <tr key={ev.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                              <td className="p-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                                {new Date(ev.timestamp).toLocaleString()}
                              </td>
                              <td className="p-3">
                                <Badge
                                  variant="outline"
                                  className={`text-[10px] font-semibold ${
                                    ev.action === "ASSIGNED" ? "bg-blue-50 text-blue-700 border-blue-200" :
                                    ev.action === "REASSIGNED" ? "bg-amber-50 text-amber-700 border-amber-200" :
                                    ev.action === "STAFF_DEPARTMENT_TRANSFERRED" ? "bg-purple-50 text-purple-700 border-purple-200" :
                                    ev.action === "CLAIMED" ? "bg-emerald-50 text-emerald-700 border-emerald-200" :
                                    "bg-slate-50 text-slate-700 border-slate-200"
                                  }`}
                                >
                                  {ev.action}
                                </Badge>
                              </td>
                              <td className="p-3 font-semibold text-slate-800 dark:text-slate-200">
                                {ev.complaintTitle} {ev.doorNumber ? `(Room ${ev.doorNumber})` : ""}
                              </td>
                              <td className="p-3 text-slate-600 dark:text-slate-400">
                                {ev.actor}
                              </td>
                              <td className="p-3 text-slate-500">
                                {ev.note || (ev.assignedStaff ? `Assigned to ${ev.assignedStaff}` : "Operational update")}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <DialogFooter className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>

      <DepartmentStatusConfirmDialog
        open={statusConfirmTargetActive !== null}
        onOpenChange={(v) => { if (!v) setStatusConfirmTargetActive(null); }}
        department={dept}
        targetActive={statusConfirmTargetActive}
        onConfirmed={(updated) => {
          if (updated) setEditForm(prev => ({ ...prev, isActive: updated.isActive !== false }));
        }}
      />
    </Dialog>
  );
}
