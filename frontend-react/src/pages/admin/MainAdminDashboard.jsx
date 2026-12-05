/**
 * MainAdminDashboard.jsx
 *
 * Route:    /main-admin-dashboard
 * Role:     MAIN_ADMIN
 *
 * Central Operational Control Center for the Main System Administrator.
 * Aligned with the HOIDSS design language and interaction architecture established
 * by the Hostel Incharge Dashboard.
 *
 * Integrates:
 *   - Shared HOIDSS Shell (HostelSidebar, TopBar with theme, search & notifications)
 *   - Overview: Executive Brief, Quick Action Navigation, Signal Strip, Ownership Band
 *   - 10 Approved Operational Categories (with drill-down CategoryDetailView)
 *   - Authoritative 77-Room Spatial Heatmap, ComplaintsBand & Live Complaint Feed
 *   - Dynamic Department & Staff Lifecycle Management (DepartmentDetailModal)
 *   - Central User & Access Management (UserManagementView)
 *   - Residents Directory, 77-Room Occupancy & Admissions (ResidentManagement, StudentAdmissionModule)
 *   - Staff Oversight & Resolution Analytics (StaffPerformanceAnalytics)
 *   - Campus Security Watch Incident Desk
 *   - Protected Anti-Ragging Confidential Cell (AntiRaggingDetailModal)
 *   - Immutable Administrative & Security Audit Logs (AuditLogsView)
 */

import React, { useState, useEffect, useContext, Suspense } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ShieldAlert, Users, Layers, AlertTriangle, Activity, RefreshCw,
  Plus, ArrowRight, UserCheck, UserX, Clock, Phone, Building2,
  FileText, Search, Filter, CheckCircle2, ChevronRight, Lock, Eye,
  Edit, KeyRound, ShieldCheck, Sparkles, ExternalLink, Wrench, Zap,
  Hammer, Shield, ClipboardList, GraduationCap, Wifi, Loader2
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { AuthContext } from "@/context/AuthContext";
import { useSocket } from "@/context/SocketContext";
import api from "@/services/api";
import { useRoomInventory } from "@/hooks/useRoomInventory";
import { toast } from "sonner";

// Shared HOIDSS Shell & Intelligence components
import { InvestigationProvider } from "@/components/hoidss/context";
import { HostelSidebar, TopBar, MAIN_ADMIN_NAV_ITEMS } from "@/components/hoidss/shell";
import DepartmentComplaintAnalyticsChart from "@/components/admin/DepartmentComplaintAnalyticsChart";
import { SignalStrip } from "@/components/hoidss/signals";
import { HeatmapBand } from "@/components/hoidss/heatmap";
import { ComplaintsBand } from "@/components/hoidss/complaints";
import { OwnershipBand } from "@/components/hoidss/ownership";

// Modals & submodules
import DepartmentDetailModal from "@/components/admin/DepartmentDetailModal";
import DepartmentStatusConfirmDialog from "@/components/admin/DepartmentStatusConfirmDialog";
import AddStaffModal from "@/components/admin/AddStaffModal";
import ComplaintDetailModal from "@/components/admin/ComplaintDetailModal";
import AntiRaggingDetailModal from "@/components/admin/AntiRaggingDetailModal";
import AuditLogsView from "@/components/admin/AuditLogsView";
import SlaBadge from "@/components/admin/SlaBadge";
import UserManagementView from "@/components/admin/UserManagementView";
import CreateUserModal from "@/components/admin/CreateUserModal";
import UserDetailModal from "@/components/admin/UserDetailModal";
import CategoryDetailView from "@/components/admin/CategoryDetailView";

// Lazy-loaded submodules shared with Incharge
const ResidentManagement = React.lazy(() => import("@/pages/residents/ResidentManagement"));
const StaffPerformanceAnalytics = React.lazy(() => import("@/components/analytics/StaffPerformanceAnalytics"));
const StudentAdmissionModule = React.lazy(() => import("@/components/admissions/StudentAdmissionModule"));
const RoomsLayoutManager = React.lazy(() => import("@/components/admin/RoomsLayoutManager"));

const OPERATIONAL_CATEGORY_ICONS = {
  incharge: UserCheck,
  headwarden: ShieldCheck,
  warden: Building2,
  students: Users,
  plumbing: Wrench,
  electrical: Zap,
  workshop: Hammer,
  cleaning: Sparkles,
  wifi: Wifi,
  security: Shield,
  anti_ragging: Lock
};

function formatDeptName(dept) {
  if (!dept) return "General";
  let name = typeof dept === "string" ? dept : dept.name || "";
  if (name && name === name.toUpperCase() && name.length > 3) {
    return name.charAt(0) + name.slice(1).toLowerCase();
  }
  return name;
}

function isSyntheticDept(dept) {
  if (!dept) return false;
  if (dept.isSynthetic === true) return true;
  if (dept.isSystem === true) return false;
  const code = (dept.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "_");
  const name = (dept.name || "").toUpperCase();
  return code.startsWith("QA_") ||
    code.startsWith("DEPT_") ||
    code.startsWith("TEST_") ||
    code.startsWith("HVAC_") ||
    code.startsWith("ELEVATOR_") ||
    code.startsWith("WOOD_") ||
    code.startsWith("LIFT_") ||
    name.startsWith("AUTOMATED QA") ||
    name.includes("QA DEPT") ||
    name.startsWith("SPECIALIZED") ||
    name.startsWith("ELEVATOR &") ||
    name.startsWith("HVAC") ||
    name.startsWith("SPECIAL LIFT") ||
    name.startsWith("CARPENTRY & WOODWORK") ||
    name.includes("HVAC CELL") ||
    name.includes("TEST") ||
    code === "UNCONFIGURED_DEPT";
}

function LoadingFallback({ message = "Loading module..." }) {
  return (
    <div className="flex flex-col items-center justify-center p-16 space-y-3">
      <Loader2 className="size-8 text-primary animate-spin" />
      <p className="text-sm font-medium text-muted-foreground">{message}</p>
    </div>
  );
}

export default function MainAdminDashboard() {
  const roomInventory = useRoomInventory();
  const { user, logout } = useContext(AuthContext);
  const queryClient = useQueryClient();
  const { socket } = useSocket();
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = useState(false);

  // Tab navigation state
  const [searchParams, setSearchParams] = useSearchParams();
  const paramTab = searchParams.get("tab") || "overview";
  const [activeTab, setActiveTab] = useState(paramTab);
  const [residentsSubTab, setResidentsSubTab] = useState("directory");
  const [selectedCategoryKey, setSelectedCategoryKey] = useState(null);
  const [showSpatialHeatmap, setShowSpatialHeatmap] = useState(false);

  useEffect(() => {
    if (paramTab && paramTab !== activeTab) {
      setActiveTab(paramTab);
    }
  }, [paramTab]);

  const handleSelectTab = (tab, extraParams = {}) => {
    setSearchParams({ tab, ...extraParams });
    setActiveTab(tab);
    setSelectedCategoryKey(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Filter states
  const [deptFilter, setDeptFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [dateRangeFilter, setDateRangeFilter] = useState("all");
  const [feedPage, setFeedPage] = useState(1);
  const [searchQuery, setSearchQuery] = useState("");

  // Modal states
  const [selectedDeptId, setSelectedDeptId] = useState(null);
  const [showDeptDetailModal, setShowDeptDetailModal] = useState(false);
  const [selectedComplaintId, setSelectedComplaintId] = useState(null);
  const [showComplaintDetailModal, setShowComplaintDetailModal] = useState(false);
  const [selectedCaseId, setSelectedCaseId] = useState(null);
  const [showAntiRaggingDetailModal, setShowAntiRaggingDetailModal] = useState(false);
  const [selectedManageUserId, setSelectedManageUserId] = useState(null);
  const [showUserDetailModal, setShowUserDetailModal] = useState(false);
  const [showCreateUserModal, setShowCreateUserModal] = useState(false);

  const [showCreateDept, setShowCreateDept] = useState(false);
  const [showEditDept, setShowEditDept] = useState(false);
  const [statusConfirmTarget, setStatusConfirmTarget] = useState(null);
  const [showCreateStaff, setShowCreateStaff] = useState(false);
  const [showEditStaff, setShowEditStaff] = useState(false);
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [showCreateCategory, setShowCreateCategory] = useState(false);
  const [showCreateInstance, setShowCreateInstance] = useState(false);
  const [showTransferWork, setShowTransferWork] = useState(false);
  const [transferWorkForm, setTransferWorkForm] = useState({ fromStaffId: "", fromStaffName: "", toStaffId: "", reason: "" });
  const [announcementForm, setAnnouncementForm] = useState({
    title: "",
    body: "",
    targetRole: "ALL",
    priority: "NORMAL",
    isEmergency: false,
  });
  const [delegationForm, setDelegationForm] = useState({
    delegateeId: "",
    responsibility: "ACTING_SUPERVISOR",
    departmentId: "",
    startsAt: "",
    endsAt: "",
    reason: "",
  });
  const [settingsReason, setSettingsReason] = useState("");
  const [settingsDraft, setSettingsDraft] = useState(null);
  const [archiveReason, setArchiveReason] = useState("");
  const [showTimelineModal, setShowTimelineModal] = useState(false);
  const [timelineEvents, setTimelineEvents] = useState([]);
  const [selectedComplaintTitle, setSelectedComplaintTitle] = useState("");

  // Form states
  const DEFAULT_DEPT_FORM = {
    name: "",
    code: "",
    description: "",
    template: "GENERAL_STAFF",
    complaintCategories: "",
    permissions: {
      viewDept: true,
      viewComplaints: true,
      createComplaints: true,
      assignStaff: true,
      manageStaff: true,
      slaConfig: true,
      viewReports: true,
      exportLogs: false
    }
  };
  const [deptForm, setDeptForm] = useState(DEFAULT_DEPT_FORM);
  const [editDeptForm, setEditDeptForm] = useState({ id: "", name: "", description: "", supervisor: "", complaintCategories: "", isActive: true });
  const [staffForm, setStaffForm] = useState({
    name: "",
    email: "",
    password: "",
    employeeId: "",
    phoneNumber: "",
    designation: "Technician",
    staffRole: "Technician",
    departmentId: "",
    isSupervisor: false,
    dashboardPermissions: []
  });
  const [editStaffForm, setEditStaffForm] = useState({
    id: "",
    name: "",
    email: "",
    employeeId: "",
    phoneNumber: "",
    departmentId: "",
    designation: "",
    staffRole: "Technician",
    isSupervisor: false,
    isActive: true
  });
  const [resetPasswordForm, setResetPasswordForm] = useState({ id: "", name: "", newPassword: "" });
  const [categoryForm, setCategoryForm] = useState({ name: "", departmentId: "", description: "", defaultPriority: "Normal", isConfidential: false });
  const [instanceForm, setInstanceForm] = useState({ name: "", departmentId: "", templateId: "GENERAL_STAFF", activeModules: ["assigned_work", "work_history"] });
  const [transferForm, setTransferForm] = useState({ fromStaffId: "", toStaffId: "", reason: "" });

  // 1. Data Queries
  const { data: deptData, isLoading: deptsLoading } = useQuery({
    queryKey: ["admin-departments"],
    queryFn: () => api.get("/admin/departments").then((r) => r.data?.departments || []),
  });

  const { data: categoryData = [] } = useQuery({
    queryKey: ["admin-categories"],
    queryFn: () => api.get("/admin/categories").then((r) => r.data?.categories || []),
  });

  const { data: instanceData = [] } = useQuery({
    queryKey: ["admin-instances"],
    queryFn: () => api.get("/admin/instances").then((r) => r.data?.instances || []),
  });

  const { data: staffList = [], isLoading: staffLoading } = useQuery({
    queryKey: ["admin-staff"],
    queryFn: () => api.get("/admin/staff").then((r) => r.data?.staff || []),
  });

  const { data: monitoringData, isLoading: feedLoading } = useQuery({
    queryKey: ["admin-feed", deptFilter, statusFilter, priorityFilter, dateRangeFilter, searchQuery, feedPage],
    queryFn: () => {
      let url = `/admin/monitoring/feed?page=${feedPage}&limit=25`;
      if (deptFilter !== "all") url += `&department=${deptFilter}`;
      if (statusFilter !== "all") url += `&status=${statusFilter}`;
      if (priorityFilter !== "all") url += `&priority=${priorityFilter}`;
      if (dateRangeFilter !== "all") url += `&range=${dateRangeFilter}`;
      if (searchQuery) url += `&search=${encodeURIComponent(searchQuery)}`;
      return api.get(url).then((r) => r.data);
    },
  });

  const { data: exceptionsData } = useQuery({
    queryKey: ["admin-exceptions"],
    queryFn: () => api.get("/admin/exceptions").then((r) => r.data),
  });

  const { data: overviewData } = useQuery({
    queryKey: ["admin-overview-stats"],
    queryFn: () => api.get("/admin/overview/stats").then((r) => r.data),
  });
  const overview = overviewData?.overview || overviewData?.summary || {};

  const { data: adminAnnouncements = [] } = useQuery({
    queryKey: ["admin-announcements"],
    queryFn: () => api.get("/admin/announcements").then((r) => r.data?.announcements || []),
  });

  const createAnnouncementMutation = useMutation({
    mutationFn: (payload) => api.post("/admin/announcements", payload),
    onSuccess: (_res, vars) => {
      toast.success(vars.isEmergency ? "Emergency broadcast sent" : "Announcement published");
      setAnnouncementForm({ title: "", body: "", targetRole: "ALL", priority: "NORMAL", isEmergency: false });
      queryClient.invalidateQueries({ queryKey: ["admin-announcements"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message),
  });

  const toggleAnnouncementPublishMutation = useMutation({
    mutationFn: ({ id, isPublished }) => api.patch(`/admin/announcements/${id}`, { isPublished }),
    onSuccess: () => {
      toast.success("Announcement status updated");
      queryClient.invalidateQueries({ queryKey: ["admin-announcements"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message),
  });

  const { data: delegationsList = [] } = useQuery({
    queryKey: ["admin-delegations"],
    queryFn: () => api.get("/admin/delegations").then((r) => r.data?.delegations || []),
  });

  const createDelegationMutation = useMutation({
    mutationFn: (payload) => api.post("/admin/delegations", payload),
    onSuccess: () => {
      toast.success("Acting delegation created");
      setDelegationForm({ delegateeId: "", responsibility: "ACTING_SUPERVISOR", departmentId: "", startsAt: "", endsAt: "", reason: "" });
      queryClient.invalidateQueries({ queryKey: ["admin-delegations"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message),
  });

  const revokeDelegationMutation = useMutation({
    mutationFn: ({ id, reason }) => api.post(`/admin/delegations/${id}/revoke`, { reason }),
    onSuccess: () => {
      toast.success("Delegation revoked");
      queryClient.invalidateQueries({ queryKey: ["admin-delegations"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message),
  });

  const updateStaffAvailabilityMutation = useMutation({
    mutationFn: ({ id, availabilityStatus }) => api.patch(`/admin/staff/${id}/availability`, { availabilityStatus }),
    onSuccess: () => {
      toast.success("Staff availability updated");
      queryClient.invalidateQueries({ queryKey: ["admin-staff"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message),
  });

  const { data: institutionalSettings } = useQuery({
    queryKey: ["admin-institutional-settings"],
    queryFn: () => api.get("/admin/settings").then((r) => r.data?.settings || null),
  });

  const updateInstitutionalSettingsMutation = useMutation({
    mutationFn: (payload) => api.patch("/admin/settings", payload),
    onSuccess: () => {
      toast.success("Institutional settings saved");
      setSettingsReason("");
      setSettingsDraft(null);
      queryClient.invalidateQueries({ queryKey: ["admin-institutional-settings"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message),
  });

  const { data: failedNotifications = [] } = useQuery({
    queryKey: ["admin-failed-notifications"],
    queryFn: () => api.get("/admin/notifications/failed").then((r) => r.data?.notifications || []),
  });

  const retryFailedNotificationMutation = useMutation({
    mutationFn: (id) => api.post(`/notifications/${id}/retry`),
    onSuccess: () => {
      toast.success("Notification retry triggered");
      queryClient.invalidateQueries({ queryKey: ["admin-failed-notifications"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message),
  });

  const { data: retentionSummary } = useQuery({
    queryKey: ["admin-retention-summary"],
    queryFn: () => api.get("/admin/retention/summary").then((r) => r.data || null),
  });

  const archiveOldComplaintsMutation = useMutation({
    mutationFn: (payload) => api.post("/admin/retention/archive-complaints", payload),
    onSuccess: (res) => {
      toast.success(`Archived ${res.data?.archivedCount ?? 0} eligible closed complaints`);
      setArchiveReason("");
      queryClient.invalidateQueries({ queryKey: ["admin-retention-summary"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message),
  });

  const ackExceptionMutation = useMutation({
    mutationFn: ({ key, category }) => api.post(`/admin/exceptions/${key}/acknowledge`, { category }),
    onSuccess: () => {
      toast.success("Exception acknowledged");
      queryClient.invalidateQueries({ queryKey: ["admin-exceptions"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message),
  });

  const snoozeExceptionMutation = useMutation({
    mutationFn: ({ key, category, reason, snoozeHours = 4 }) => api.post(`/admin/exceptions/${key}/snooze`, { category, reason, snoozeHours }),
    onSuccess: () => {
      toast.success("Exception snoozed");
      queryClient.invalidateQueries({ queryKey: ["admin-exceptions"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message),
  });

  const { data: scorecardsData } = useQuery({
    queryKey: ["admin-scorecards"],
    queryFn: () => api.get("/admin/scorecards").then((r) => r.data),
  });

  const { data: healthJobsData } = useQuery({
    queryKey: ["admin-health-jobs"],
    queryFn: () => api.get("/admin/system/health-jobs").then((r) => r.data),
  });

  const drainOutboxMutation = useMutation({
    mutationFn: () => api.post("/admin/system/drain-outbox"),
    onSuccess: (res) => {
      toast.success(`Outbox drained: ${res.data?.count ?? 0} event(s) recovered`);
      queryClient.invalidateQueries({ queryKey: ["admin-health-jobs"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message),
  });

  const { data: approvalsList = [] } = useQuery({
    queryKey: ["admin-approvals"],
    queryFn: () => api.get("/admin/approvals").then((r) => r.data?.approvals || []),
  });

  const decideApprovalMutation = useMutation({
    mutationFn: ({ id, decision, reason }) => api.post(`/admin/approvals/${id}/decide`, { decision, reason }),
    onSuccess: (_res, vars) => {
      toast.success(`Approval request ${vars.decision.toLowerCase()}`);
      queryClient.invalidateQueries({ queryKey: ["admin-approvals"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message),
  });

  const { data: securityIncidents = [] } = useQuery({
    queryKey: ["admin-security"],
    queryFn: () => api.get("/security/incidents?limit=20").then((r) => r.data?.incidents || []).catch(() => []),
  });

  const { data: antiRaggingCases = [] } = useQuery({
    queryKey: ["admin-anti-ragging"],
    queryFn: () => api.get("/anti-ragging/cases?limit=20").then((r) => r.data?.cases || []).catch(() => []),
  });

  const { data: opCatsPayload, isLoading: categoriesLoading, refetch: refetchCategories } = useQuery({
    queryKey: ["admin-operational-categories"],
    queryFn: () => api.get("/admin/operational-categories").then((r) => r.data || { categories: [], systemCategories: [] }),
  });
  const operationalCategories = opCatsPayload?.categories || [];
  const systemCategories = opCatsPayload?.systemCategories || [];

  // Socket updates
  useEffect(() => {
    if (!socket) return;
    const refreshAll = () => {
      queryClient.invalidateQueries({ queryKey: ["admin-feed"] });
      queryClient.invalidateQueries({ queryKey: ["admin-departments"] });
      queryClient.invalidateQueries({ queryKey: ["admin-staff"] });
      queryClient.invalidateQueries({ queryKey: ["admin-operational-categories"] });
      queryClient.invalidateQueries({ queryKey: ["category-detail"] });
    };

    socket.on("complaint:created", refreshAll);
    socket.on("complaint:status-updated", refreshAll);
    socket.on("complaint:assigned", refreshAll);

    return () => {
      socket.off("complaint:created", refreshAll);
      socket.off("complaint:status-updated", refreshAll);
      socket.off("complaint:assigned", refreshAll);
    };
  }, [socket, queryClient]);

  // Mutations
  const createDeptMutation = useMutation({
    mutationFn: (data) => api.post("/admin/departments", data),
    onSuccess: () => {
      toast.success("Department created successfully");
      setShowCreateDept(false);
      setDeptForm(DEFAULT_DEPT_FORM);
      queryClient.invalidateQueries({ queryKey: ["admin-departments"] });
      queryClient.invalidateQueries({ queryKey: ["admin-operational-categories"] });
      queryClient.invalidateQueries({ queryKey: ["admin-department-complaint-analytics"] });
      queryClient.invalidateQueries({ queryKey: ["admin-categories"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  const updateDeptMutation = useMutation({
    mutationFn: ({ id, ...data }) => api.patch(`/admin/departments/${id}`, data),
    onSuccess: () => {
      toast.success("Department updated successfully");
      setShowEditDept(false);
      queryClient.invalidateQueries({ queryKey: ["admin-departments"] });
      queryClient.invalidateQueries({ queryKey: ["admin-operational-categories"] });
      queryClient.invalidateQueries({ queryKey: ["admin-department-complaint-analytics"] });
      queryClient.invalidateQueries({ queryKey: ["admin-categories"] });
      queryClient.invalidateQueries({ queryKey: ["category-detail"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  const createStaffMutation = useMutation({
    mutationFn: (data) => api.post("/admin/staff", data),
    onSuccess: () => {
      toast.success("Staff account created successfully");
      setShowCreateStaff(false);
      setStaffForm({
        name: "",
        email: "",
        password: "",
        employeeId: "",
        phoneNumber: "",
        designation: "Technician",
        staffRole: "Technician",
        departmentId: "",
        isSupervisor: false,
        dashboardPermissions: []
      });
      queryClient.invalidateQueries({ queryKey: ["admin-staff"] });
      queryClient.invalidateQueries({ queryKey: ["admin-operational-categories"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  const updateStaffMutation = useMutation({
    mutationFn: async ({ id, originalDepartmentId, ...data }) => {
      if (originalDepartmentId && data.departmentId && String(originalDepartmentId) !== String(data.departmentId)) {
        await api.post(`/admin/staff/${id}/transfer-department`, {
          targetDepartmentId: data.departmentId,
          reassignOutstandingWork: true,
          newDesignation: data.designation,
          reason: "Department transfer via Main Admin Staff Governance"
        });
      }
      const { departmentId: _dept, ...profileData } = data;
      return api.patch(`/admin/staff/${id}`, {
        ...profileData,
        ...(!originalDepartmentId && data.departmentId ? { departmentId: data.departmentId } : {})
      });
    },
    onSuccess: () => {
      toast.success("Staff account updated successfully");
      setShowEditStaff(false);
      queryClient.invalidateQueries({ queryKey: ["admin-staff"] });
      queryClient.invalidateQueries({ queryKey: ["admin-departments"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  const transferWorkMutation = useMutation({
    mutationFn: ({ fromStaffId, toStaffId, reason }) =>
      api.post("/admin/staff/transfer-work", { fromStaffId, toStaffId, reason }),
    onSuccess: (res) => {
      toast.success(`Transferred ${res.data?.transferredCount ?? 0} active job(s) successfully.`);
      setShowTransferWork(false);
      setTransferWorkForm({ fromStaffId: "", fromStaffName: "", toStaffId: "", reason: "" });
      queryClient.invalidateQueries({ queryKey: ["admin-staff"] });
      queryClient.invalidateQueries({ queryKey: ["admin-feed"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  const toggleStaffStatusMutation = useMutation({
    mutationFn: ({ id, activate, reason, handoverMode, reassignToStaffId }) =>
      activate
        ? api.post(`/admin/staff/${id}/restore`)
        : api.post(`/admin/staff/${id}/deactivate`, {
            reason: reason || "Deactivated by Main Admin",
            handoverMode: handoverMode || "QUEUE",
            reassignToStaffId: reassignToStaffId || null,
            reallocateWork: true
          }),
    onSuccess: (_res, vars) => {
      toast.success(vars.activate ? "Staff account reactivated" : "Staff account deactivated & handover completed");
      queryClient.invalidateQueries({ queryKey: ["admin-staff"] });
      queryClient.invalidateQueries({ queryKey: ["admin-exceptions"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  const handleDeactivateStaffWithPreview = async (staffMember) => {
    try {
      const { data } = await api.get(`/admin/staff/${staffMember._id}/dependencies`);
      const openCount = data?.openComplaintsCount ?? 0;
      const supCount = (data?.supervisedDepartments || []).length;
      const reason = window.prompt(
        `Deactivate ${staffMember.name}?\nOpen complaints: ${openCount} (Awaiting Ack: ${data?.awaitingAckCount ?? 0}, In Progress: ${data?.inProgressCount ?? 0})\nSupervised depts: ${supCount}\n\nEnter deactivation reason (required):`
      );
      if (!reason || !reason.trim()) return;
      let handoverMode = "QUEUE";
      let reassignToStaffId = null;
      if (openCount > 0 && (data?.eligibleReplacements || []).length > 0) {
        const rep = data.eligibleReplacements[0];
        const useReassign = window.confirm(
          `Reassign ${openCount} open complaint(s) to ${rep.name}?\nOK = Reassign to ${rep.name}\nCancel = Return to Department Queue`
        );
        if (useReassign) {
          handoverMode = "REASSIGN";
          reassignToStaffId = rep._id;
        }
      }
      toggleStaffStatusMutation.mutate({
        id: staffMember._id,
        activate: false,
        reason: reason.trim(),
        handoverMode,
        reassignToStaffId
      });
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to load staff dependencies");
    }
  };

  const resetPasswordMutation = useMutation({
    mutationFn: ({ id, newPassword }) => api.post(`/admin/staff/${id}/reset-password`, { newPassword }),
    onSuccess: () => {
      toast.success("Password reset successfully");
      setShowResetPassword(false);
      setResetPasswordForm({ id: "", name: "", newPassword: "" });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  const triggerEscalationMutation = useMutation({
    mutationFn: () => api.post("/admin/escalations/trigger"),
    onSuccess: (res) => {
      toast.info(`Escalation check completed: ${res.data?.escalatedCount || 0} complaints alerted.`);
      queryClient.invalidateQueries({ queryKey: ["admin-feed"] });
    }
  });

  const createCategoryMutation = useMutation({
    mutationFn: (data) => api.post("/admin/categories", data),
    onSuccess: () => {
      toast.success("Category created successfully");
      setShowCreateCategory(false);
      setCategoryForm({ name: "", departmentId: "", description: "", defaultPriority: "Normal", isConfidential: false });
      queryClient.invalidateQueries({ queryKey: ["admin-categories"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  const createInstanceMutation = useMutation({
    mutationFn: (data) => api.post("/admin/instances", data),
    onSuccess: () => {
      toast.success("Dashboard instance created successfully");
      setShowCreateInstance(false);
      setInstanceForm({ name: "", departmentId: "", templateId: "GENERAL_STAFF", activeModules: ["assigned_work", "work_history"] });
      queryClient.invalidateQueries({ queryKey: ["admin-instances"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  const handleOpenTimeline = async (complaintId, title) => {
    try {
      setSelectedComplaintTitle(title);
      const res = await api.get(`/staff/complaint/${complaintId}/events`);
      setTimelineEvents(res.data?.events || []);
      setShowTimelineModal(true);
    } catch (err) {
      toast.error("Failed to load event history: " + (err.response?.data?.message || err.message));
    }
  };

  const handleSelectActivity = (filter) => {
    if (filter?.recent24h) {
      handleSelectTab("monitoring", { status: "all", time: "today" });
    } else if (filter?.status === "Resolved" || filter?.thisMonth) {
      handleSelectTab("monitoring", { status: "Resolved", time: "this_month" });
    } else if (filter?.overdue) {
      handleSelectTab("monitoring", { status: "Overdue" });
    } else if (filter?.category) {
      handleSelectTab("monitoring", { category: filter.category });
    } else if (filter?.status) {
      handleSelectTab("monitoring", { status: filter.status });
    } else {
      handleSelectTab("monitoring");
    }
  };

  // Metrics
  const departments = deptData || [];
  const canonicalDepartments = departments.filter(d => !isSyntheticDept(d));
  const activeDepartmentsCount = canonicalDepartments.filter(d => d.isActive !== false).length;
  const complaints = monitoringData?.complaints || [];
  const totalComplaints = monitoringData?.total || 0;
  const pendingCount = complaints.filter(c => c.status === "Pending").length;
  const inProgressCount = complaints.filter(c => c.status === "In Progress").length;
  const activeStaffCount = staffList.filter(s => s.isActive).length;

  const getAdminTabTitle = (tab) => {
    if (selectedCategoryKey) {
      const cat = [...operationalCategories, ...systemCategories].find(c => c.key === selectedCategoryKey);
      return cat ? `${cat.title} Operations & Overview` : "Category Operations";
    }
    switch (tab) {
      case "departments":
        return "Department Catalog & Staff Lifecycle Management";
      case "monitoring":
      case "complaints":
        return "Live Complaints Feed & Spatial Hotspots";
      case "users":
        return "User & Administrative Access Management";
      case "residents":
        return "Residents Directory & Room Occupancy";
      case "staff":
        return "Staff Workload Oversight & Attribution";
      case "security":
        return "Campus Security Incident Desk";
      case "antiragging":
        return "Strictly Confidential Anti-Ragging Vault";
      case "audit":
        return "Administrative & Security Audit Logs";
      case "overview":
      default:
        return "Central Operational Control Center";
    }
  };

  return (
    <InvestigationProvider>
      <div className="flex min-h-screen w-full bg-canvas text-foreground">
        <HostelSidebar
          collapsed={collapsed}
          onToggle={() => setCollapsed((c) => !c)}
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          navItems={MAIN_ADMIN_NAV_ITEMS}
          brandTitle="HMS CENTRAL"
          brandSubtitle="Supreme Administration"
          sectionEyebrow="Administrative Control"
          roleTitle="Main System Administrator"
        />

        <div className="min-w-0 flex-1">
          <TopBar
            activeTab={activeTab}
            onSelectTab={handleSelectTab}
            navItems={MAIN_ADMIN_NAV_ITEMS}
            getTabTitle={getAdminTabTitle}
            brandTitle="HMS CENTRAL"
            brandSubtitle="Supreme Administration"
            sectionEyebrow="Administrative Control"
            roleTitle="Main System Administrator"
            extraActions={
              <Button
                variant="outline"
                size="sm"
                onClick={() => triggerEscalationMutation.mutate()}
                disabled={triggerEscalationMutation.isPending}
                className="hidden md:inline-flex items-center gap-1.5 text-xs rounded-xl h-9 border-border bg-surface hover:bg-muted cursor-pointer shrink-0"
              >
                <Clock className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden xl:inline">Check SLA Escalations</span>
                <span className="xl:hidden">SLA Check</span>
              </Button>
            }
          />

          <main className="mx-auto max-w-[1680px] px-4 pb-28 pt-6 sm:px-8 lg:px-12">
            {/* ═══════════════════════════════════════════════════════════════
                TAB 1: OVERVIEW (CONTROL CENTER)
               ═══════════════════════════════════════════════════════════════ */}
            {activeTab === "overview" && (
              <div className="space-y-12">
                {selectedCategoryKey ? (
                  <CategoryDetailView
                    categoryKey={selectedCategoryKey}
                    onBack={() => setSelectedCategoryKey(null)}
                    onComplaintClick={(complaintId) => {
                      setSelectedComplaintId(complaintId);
                      setShowComplaintDetailModal(true);
                    }}
                    onManageDepartment={(deptId) => {
                      setSelectedDeptId(deptId);
                      setShowDeptDetailModal(true);
                    }}
                    onUserClick={(userId) => {
                      setSelectedManageUserId(userId);
                      setShowUserDetailModal(true);
                    }}
                  />
                ) : (
                  <>
                    {/* 4-Area Operational Control Summary: Exceptions, Health, Pending Decisions, Recent Changes */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                      {/* A. Today's Exceptions */}
                      <div className="rounded-2xl border border-border bg-card p-5 shadow-soft space-y-3">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                            <AlertTriangle className="size-4 text-amber-500" />
                            Today&apos;s Exceptions ({exceptionsData?.counts?.total ?? 0})
                          </h3>
                          <div className="flex flex-wrap gap-1.5 text-[10px] font-semibold">
                            <Badge variant="outline">Unassigned: {exceptionsData?.counts?.unassigned ?? 0}</Badge>
                            <Badge variant="outline">Overdue Ack: {exceptionsData?.counts?.overdueAck ?? 0}</Badge>
                            <Badge variant="critical">SLA Breach: {exceptionsData?.counts?.slaBreach ?? 0}</Badge>
                            <Badge variant="outline">Reopened: {exceptionsData?.counts?.reopened ?? 0}</Badge>
                          </div>
                        </div>
                        {(exceptionsData?.exceptions || []).length === 0 ? (
                          <p className="text-xs text-muted-foreground py-3">No active operational exceptions detected.</p>
                        ) : (
                          <div className="divide-y divide-border max-h-60 overflow-y-auto">
                            {(exceptionsData?.exceptions || []).slice(0, 8).map((ex) => (
                              <div key={ex.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                                <div className="min-w-0">
                                  <div className="font-semibold text-foreground truncate">
                                    <span className="font-mono text-[11px] text-muted-foreground mr-1.5">{ex.complaintRef}</span>
                                    {ex.title}
                                  </div>
                                  <div className="text-[11px] text-muted-foreground">
                                    {ex.department} · {ex.reason} ({Math.round(ex.elapsedMinutes / 60)}h {ex.elapsedMinutes % 60}m)
                                  </div>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  {(ex.complaintId || ex.targetTab) && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="h-7 px-2 text-[11px] rounded-lg cursor-pointer"
                                      onClick={() => {
                                        if (ex.complaintId) {
                                          setSelectedComplaintId(ex.complaintId);
                                          setShowComplaintDetailModal(true);
                                        } else if (ex.targetTab) {
                                          handleSelectTab(ex.targetTab);
                                        }
                                      }}
                                    >
                                      {ex.availableAction}
                                    </Button>
                                  )}
                                  {ex.exceptionStatus !== "ACKNOWLEDGED" && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 px-2 text-[11px] rounded-lg cursor-pointer"
                                      onClick={() => ackExceptionMutation.mutate({ key: ex.id, category: ex.category })}
                                    >
                                      Ack
                                    </Button>
                                  )}
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 px-2 text-[11px] rounded-lg cursor-pointer"
                                    onClick={() => {
                                      const reason = window.prompt("Snooze reason (required):");
                                      if (reason && reason.trim()) {
                                        snoozeExceptionMutation.mutate({ key: ex.id, category: ex.category, reason: reason.trim(), snoozeHours: 4 });
                                      }
                                    }}
                                  >
                                    Snooze
                                  </Button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* B. Operational Health, C. Pending Decisions & D. Recent Changes */}
                      <div className="space-y-4">
                        <div className="rounded-2xl border border-border bg-card p-5 shadow-soft space-y-3">
                          <h3 className="text-sm font-bold text-foreground">Operational Health (Live DB Counts)</h3>
                          <div className="grid grid-cols-3 gap-3 text-center">
                            <div className="p-2.5 rounded-xl bg-muted/40">
                              <div className="text-lg font-bold font-mono text-foreground">{overview.activeComplaints ?? 0}</div>
                              <div className="text-[11px] text-muted-foreground">Active Complaints</div>
                            </div>
                            <div className="p-2.5 rounded-xl bg-muted/40">
                              <div className="text-lg font-bold font-mono text-foreground">{overview.unassignedComplaints ?? 0}</div>
                              <div className="text-[11px] text-muted-foreground">Unassigned</div>
                            </div>
                            <div className="p-2.5 rounded-xl bg-muted/40">
                              <div className="text-lg font-bold font-mono text-red-600">{overview.overdueComplaints ?? 0}</div>
                              <div className="text-[11px] text-muted-foreground">Overdue</div>
                            </div>
                            <div className="p-2.5 rounded-xl bg-muted/40">
                              <div className="text-lg font-bold font-mono text-foreground">{overview.activeAssignments ?? 0}</div>
                              <div className="text-[11px] text-muted-foreground">Active Assignments</div>
                            </div>
                            <div className="p-2.5 rounded-xl bg-muted/40">
                              <div className="text-lg font-bold font-mono text-foreground">{overview.activeStaffCount ?? 0}</div>
                              <div className="text-[11px] text-muted-foreground">Active Staff</div>
                            </div>
                            <div className="p-2.5 rounded-xl bg-muted/40">
                              <div className="text-lg font-bold font-mono text-foreground">
                                {overview.totalOccupiedBeds ?? 0}/{overview.totalCapacity || 154}
                              </div>
                              <div className="text-[11px] text-muted-foreground">Bed Occupancy</div>
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div className="rounded-2xl border border-border bg-card p-4 shadow-soft space-y-2">
                            <h4 className="text-xs font-bold text-foreground uppercase tracking-wider">Pending Decisions</h4>
                            <div className="text-xs text-muted-foreground space-y-1">
                              <div>Depts missing supervisor: <strong className="text-foreground">{exceptionsData?.pendingDecisions?.departmentsWithoutSupervisor?.length ?? 0}</strong></div>
                              <div>Unrouted complaints: <strong className="text-foreground">{exceptionsData?.pendingDecisions?.unroutedCount ?? 0}</strong></div>
                              <div>Unassigned queue: <strong className="text-foreground">{exceptionsData?.pendingDecisions?.unassignedCount ?? 0}</strong></div>
                            </div>
                          </div>
                          <div className="rounded-2xl border border-border bg-card p-4 shadow-soft space-y-2">
                            <h4 className="text-xs font-bold text-foreground uppercase tracking-wider">Recent Audit Changes</h4>
                            <div className="text-[11px] text-muted-foreground space-y-1 max-h-20 overflow-y-auto">
                              {(overviewData?.recentAuditLogs || []).slice(0, 4).map((a) => (
                                <div key={a._id} className="truncate">
                                  <span className="font-semibold text-foreground">{a.action}</span> · {a.performedBy?.name || "System"}
                                </div>
                              ))}
                              {(!overviewData?.recentAuditLogs || overviewData.recentAuditLogs.length === 0) && (
                                <div>No recent audit changes.</div>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Background Jobs & Department Performance Scorecards */}
                    <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
                      <div className="rounded-2xl border border-border bg-card p-5 shadow-soft space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-bold text-foreground">Background Jobs &amp; Queue Health</h3>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[11px] rounded-lg cursor-pointer"
                            disabled={drainOutboxMutation.isPending}
                            onClick={() => drainOutboxMutation.mutate()}
                          >
                            Drain Outbox
                          </Button>
                        </div>
                        <div className="text-xs text-muted-foreground space-y-1">
                          {(healthJobsData?.jobs || []).map((j) => (
                            <div key={j.jobName} className="flex items-center justify-between gap-2">
                              <span className="truncate font-mono text-[11px]">{j.jobName}</span>
                              <Badge variant={j.lastStatus === "SUCCESS" ? "success" : j.lastStatus === "FAILED" ? "critical" : "outline"} className="text-[10px]">
                                {j.lastStatus}
                              </Badge>
                            </div>
                          ))}
                          <div className="pt-1 border-t border-border flex flex-wrap gap-2 text-[11px]">
                            <span>Pending Outbox: <strong>{healthJobsData?.queues?.pendingOutbox ?? 0}</strong></span>
                            <span>Failed Notifs: <strong>{healthJobsData?.queues?.failedNotifications ?? 0}</strong></span>
                          </div>
                          {(healthJobsData?.dataQualityWarnings || []).map((w, idx) => (
                            <div key={idx} className="text-[11px] text-amber-600">{w}</div>
                          ))}
                        </div>
                      </div>

                      <div className="xl:col-span-2 rounded-2xl border border-border bg-card p-5 shadow-soft space-y-3 overflow-x-auto">
                        <div>
                          <h3 className="text-sm font-bold text-foreground">Department Performance Scorecards (Derived Metrics)</h3>
                          <p className="text-[11px] text-muted-foreground">Calculated directly from department SLAs and complaint lifecycle records (excludes Anti-Ragging).</p>
                        </div>
                        <table className="w-full text-xs text-left">
                          <thead>
                            <tr className="border-b border-border text-muted-foreground">
                              <th className="py-1.5 pr-2">Department</th>
                              <th className="py-1.5 pr-2">SLA %</th>
                              <th className="py-1.5 pr-2">Med Ack</th>
                              <th className="py-1.5 pr-2">Med Res</th>
                              <th className="py-1.5 pr-2">Reopen %</th>
                              <th className="py-1.5">Cap Util %</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {(scorecardsData?.scorecards || []).map((sc) => (
                              <tr key={sc.departmentId}>
                                <td className="py-1.5 pr-2 font-medium text-foreground">{sc.departmentName}</td>
                                <td className="py-1.5 pr-2">{sc.slaCompliancePct !== null ? `${sc.slaCompliancePct}%` : "—"}</td>
                                <td className="py-1.5 pr-2">{sc.medianAckMinutes !== null ? `${sc.medianAckMinutes}m` : "—"}</td>
                                <td className="py-1.5 pr-2">{sc.medianResolutionMinutes !== null ? `${sc.medianResolutionMinutes}m` : "—"}</td>
                                <td className="py-1.5 pr-2">{sc.reopeningRatePct}%</td>
                                <td className="py-1.5">{sc.capacityUtilizationPct !== null ? `${sc.capacityUtilizationPct}%` : "—"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Live Department-Wise Date-Filtered Complaint Analytics */}
                    <DepartmentComplaintAnalyticsChart
                      onComplaintClick={(complaintId) => {
                        setSelectedComplaintId(complaintId);
                        setShowComplaintDetailModal(true);
                      }}
                      onManageDepartment={(deptId) => {
                        setSelectedDeptId(deptId);
                        setShowDeptDetailModal(true);
                      }}
                    />

                    {/* Operations Quick Action & Navigation Strip */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-4">
                      <button
                        type="button"
                        onClick={() => handleSelectTab("monitoring")}
                        className="flex flex-col items-start p-4 rounded-2xl border border-border bg-card hover:border-primary/50 hover:shadow-soft transition-all text-left cursor-pointer group"
                      >
                        <div className="flex items-center justify-between w-full mb-3">
                          <span className="p-2 rounded-xl bg-amber-500/10 text-amber-600 group-hover:bg-amber-600 group-hover:text-white transition-colors">
                            <ClipboardList className="size-4.5" />
                          </span>
                          <span className="text-[11px] font-semibold text-muted-foreground group-hover:text-amber-600">Open →</span>
                        </div>
                        <span className="text-xs font-bold text-foreground">Complaints Feed</span>
                        <span className="text-[11px] text-muted-foreground mt-0.5">{totalComplaints} total records</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSelectTab("departments")}
                        className="flex flex-col items-start p-4 rounded-2xl border border-border bg-card hover:border-primary/50 hover:shadow-soft transition-all text-left cursor-pointer group"
                      >
                        <div className="flex items-center justify-between w-full mb-3">
                          <span className="p-2 rounded-xl bg-sky-500/10 text-sky-600 group-hover:bg-sky-600 group-hover:text-white transition-colors">
                            <Building2 className="size-4.5" />
                          </span>
                          <span className="text-[11px] font-semibold text-muted-foreground group-hover:text-sky-600">Manage →</span>
                        </div>
                        <span className="text-xs font-bold text-foreground">Departments</span>
                        <span className="text-[11px] text-muted-foreground mt-0.5">{activeDepartmentsCount} active · {canonicalDepartments.length} total</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSelectTab("users")}
                        className="flex flex-col items-start p-4 rounded-2xl border border-border bg-card hover:border-primary/50 hover:shadow-soft transition-all text-left cursor-pointer group"
                      >
                        <div className="flex items-center justify-between w-full mb-3">
                          <span className="p-2 rounded-xl bg-blue-500/10 text-blue-600 group-hover:bg-blue-600 group-hover:text-white transition-colors">
                            <Users className="size-4.5" />
                          </span>
                          <span className="text-[11px] font-semibold text-muted-foreground group-hover:text-blue-600">Roster →</span>
                        </div>
                        <span className="text-xs font-bold text-foreground">User & Access</span>
                        <span className="text-[11px] text-muted-foreground mt-0.5">Admin & Staff roles</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSelectTab("residents")}
                        className="flex flex-col items-start p-4 rounded-2xl border border-border bg-card hover:border-primary/50 hover:shadow-soft transition-all text-left cursor-pointer group"
                      >
                        <div className="flex items-center justify-between w-full mb-3">
                          <span className="p-2 rounded-xl bg-teal-500/10 text-teal-600 group-hover:bg-teal-600 group-hover:text-white transition-colors">
                            <UserCheck className="size-4.5" />
                          </span>
                          <span className="text-[11px] font-semibold text-muted-foreground group-hover:text-teal-600">Rooms →</span>
                        </div>
                        <span className="text-xs font-bold text-foreground">Residents & Rooms</span>
                        <span className="text-[11px] text-muted-foreground mt-0.5">
                          {roomInventory.isLoaded ? `${roomInventory.totalRooms} rooms · ${roomInventory.totalBeds} beds` : "Room layout"}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSelectTab("staff")}
                        className="flex flex-col items-start p-4 rounded-2xl border border-border bg-card hover:border-primary/50 hover:shadow-soft transition-all text-left cursor-pointer group"
                      >
                        <div className="flex items-center justify-between w-full mb-3">
                          <span className="p-2 rounded-xl bg-emerald-500/10 text-emerald-600 group-hover:bg-emerald-600 group-hover:text-white transition-colors">
                            <Wrench className="size-4.5" />
                          </span>
                          <span className="text-[11px] font-semibold text-muted-foreground group-hover:text-emerald-600">Oversight →</span>
                        </div>
                        <span className="text-xs font-bold text-foreground">Staff Oversight</span>
                        <span className="text-[11px] text-muted-foreground mt-0.5">{activeStaffCount} active employees</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSelectTab("security")}
                        className="flex flex-col items-start p-4 rounded-2xl border border-border bg-card hover:border-primary/50 hover:shadow-soft transition-all text-left cursor-pointer group"
                      >
                        <div className="flex items-center justify-between w-full mb-3">
                          <span className="p-2 rounded-xl bg-indigo-500/10 text-indigo-600 group-hover:bg-indigo-600 group-hover:text-white transition-colors">
                            <Shield className="size-4.5" />
                          </span>
                          <span className="text-[11px] font-semibold text-muted-foreground group-hover:text-indigo-600">Desk →</span>
                        </div>
                        <span className="text-xs font-bold text-foreground">Security Watch</span>
                        <span className="text-[11px] text-muted-foreground mt-0.5">{securityIncidents.length} perimeter alerts</span>
                      </button>
                    </div>

                    {/* Operational Categories & Protected Modules Grid */}
                    <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
                      {/* Operational Categories Grid */}
                      <div className="xl:col-span-2 space-y-4">
                        <div className="flex items-center justify-between pb-3 border-b border-border">
                          <div>
                            <h3 className="text-base font-bold text-foreground flex items-center gap-2">
                              <Building2 className="size-5 text-primary" />
                              Operational Departments Status
                              <Badge variant="outline" className="text-[10px] font-semibold ml-1">
                                {operationalCategories.length} depts
                              </Badge>
                            </h3>
                            <p className="text-xs text-muted-foreground mt-0.5">
                              Central operational overview. Select any category to view focused telemetry, staff capacity, and clickable SLA complaints.
                            </p>
                          </div>
                          <Button size="sm" onClick={() => setShowCreateDept(true)} className="rounded-xl h-8 text-xs cursor-pointer gap-1.5">
                            <Plus className="size-3.5" />
                            New Department
                          </Button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          {operationalCategories.map((cat) => {
                            const IconComp = OPERATIONAL_CATEGORY_ICONS[cat.key] || Building2;
                            return (
                              <div
                                key={cat.key}
                                role="button"
                                tabIndex={0}
                                onClick={() => setSelectedCategoryKey(cat.key)}
                                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setSelectedCategoryKey(cat.key); }}
                                className={`p-5 rounded-2xl border border-border bg-card shadow-soft flex flex-col justify-between cursor-pointer hover:border-primary/40 hover:shadow-lift hover:-translate-y-0.5 transition-all text-left group ${
                                  cat.isActive === false ? "opacity-75" : ""
                                }`}
                              >
                                <div>
                                  <div className="flex items-center justify-between mb-2">
                                    <span className="text-foreground group-hover:text-primary transition-colors flex items-center gap-2.5">
                                      <span className="p-2 rounded-xl bg-primary/10 text-primary border border-primary/15 group-hover:bg-primary/15 group-hover:border-primary/30 transition-all">
                                        <IconComp className="size-4" />
                                      </span>
                                      <span className="font-bold">{cat.title}</span>
                                      <ChevronRight className="size-3.5 opacity-0 group-hover:opacity-100 transition-opacity text-primary" />
                                    </span>
                                    <Badge variant={cat.isActive === false ? "secondary" : "outline"} className="text-[10px] font-medium border-border">
                                      {cat.status}
                                    </Badge>
                                  </div>
                                  <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{cat.description}</p>
                                </div>
                                <div className="mt-4 pt-3 border-t border-border flex items-center justify-between text-xs w-full">
                                  <span className="text-muted-foreground font-medium">
                                    {cat.summary}
                                  </span>
                                  <span className="text-primary font-semibold text-[11px] group-hover:underline flex items-center gap-0.5">
                                    View Details →
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* Administrative Governance & Resident Overview (separate from Operational Departments) */}
                        {systemCategories.length > 0 && (
                          <div className="pt-4 space-y-3">
                            <div className="flex items-center justify-between pb-2 border-b border-border/70">
                              <div>
                                <h4 className="text-sm font-bold text-foreground flex items-center gap-2">
                                  <ShieldCheck className="size-4 text-primary" />
                                  Administrative Governance & Resident Overview
                                </h4>
                                <p className="text-[11px] text-muted-foreground">
                                  System-level administrative roles and resident population (excluded from operational department counts).
                                </p>
                              </div>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                              {systemCategories.map((cat) => {
                                const IconComp = OPERATIONAL_CATEGORY_ICONS[cat.key] || Users;
                                return (
                                  <div
                                    key={cat.key}
                                    role="button"
                                    tabIndex={0}
                                    onClick={() => setSelectedCategoryKey(cat.key)}
                                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setSelectedCategoryKey(cat.key); }}
                                    className="p-5 rounded-2xl border border-border bg-card shadow-soft flex flex-col justify-between cursor-pointer hover:border-primary/40 hover:shadow-lift hover:-translate-y-0.5 transition-all text-left group"
                                  >
                                    <div>
                                      <div className="flex items-center justify-between mb-2">
                                        <span className="text-foreground group-hover:text-primary transition-colors flex items-center gap-2.5">
                                          <span className="p-2 rounded-xl bg-primary/10 text-primary border border-primary/15 group-hover:bg-primary/15 group-hover:border-primary/30 transition-all">
                                            <IconComp className="size-4" />
                                          </span>
                                          <span className="font-bold">{cat.title}</span>
                                          <ChevronRight className="size-3.5 opacity-0 group-hover:opacity-100 transition-opacity text-primary" />
                                        </span>
                                        <Badge variant="outline" className="text-[10px] font-medium border-border">
                                          {cat.status}
                                        </Badge>
                                      </div>
                                      <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{cat.description}</p>
                                    </div>
                                    <div className="mt-4 pt-3 border-t border-border flex items-center justify-between text-xs w-full">
                                      <span className="text-muted-foreground font-medium">
                                        {cat.summary}
                                      </span>
                                      <span className="text-primary font-semibold text-[11px] group-hover:underline flex items-center gap-0.5">
                                        View Details →
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Protected Modules Summary */}
                      <div className="space-y-4">
                        <div className="flex items-center gap-2 pb-3 border-b border-border">
                          <ShieldAlert className="size-5 text-red-500" />
                          <span className="text-sm font-semibold">Protected Modules Summary</span>
                        </div>

                        <div className="space-y-4">
                          <div className="p-5 rounded-2xl border border-red-200 dark:border-red-950/60 bg-red-50/40 dark:bg-red-950/20 shadow-soft space-y-3 flex flex-col justify-between">
                            <div className="space-y-2">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-bold text-red-700 dark:text-red-400 uppercase tracking-wider flex items-center gap-1.5">
                                  <Lock className="size-3.5" />
                                  Anti-Ragging Confidential Cell
                                </span>
                                <Badge variant="destructive" className="text-xs">{antiRaggingCases.length} Cases</Badge>
                              </div>
                              <p className="text-xs text-muted-foreground">
                                Confidential case records with direct investigation logs, hearing proceedings, and administrative sanctions.
                              </p>
                            </div>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setSelectedCategoryKey("anti_ragging")}
                              className="w-full text-xs font-medium cursor-pointer rounded-xl border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-100/50 dark:hover:bg-red-900/40"
                            >
                              Open Anti-Ragging Vault
                            </Button>
                          </div>

                          <div className="p-5 rounded-2xl border border-border bg-card shadow-soft space-y-3 flex flex-col justify-between">
                            <div className="space-y-2">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-bold text-foreground uppercase tracking-wider flex items-center gap-1.5">
                                  <Shield className="size-3.5 text-primary" />
                                  Campus Security Watch
                                </span>
                                <Badge variant="outline" className="text-xs font-semibold">{securityIncidents.length} Alerts</Badge>
                              </div>
                              <p className="text-xs text-muted-foreground">
                                Real-time safety patrols, checkpoint unauthorized access, and perimeter incident logging.
                              </p>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setSelectedCategoryKey("security")}
                                className="flex-1 text-xs font-medium cursor-pointer rounded-xl"
                              >
                                View Security Desk
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => navigate("/wifi-dashboard")}
                                className="flex-1 text-xs font-medium cursor-pointer rounded-xl"
                              >
                                <Wifi className="size-3.5 mr-1.5" />
                                Wi-Fi Queue
                              </Button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* ═══════════════════════════════════════════════════════════════
                TAB 2: COMPLAINTS & LIVE FEED
               ═══════════════════════════════════════════════════════════════ */}
            {(activeTab === "monitoring" || activeTab === "complaints") && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border">
                  <div className="flex items-center gap-2">
                    <ClipboardList className="size-5 text-primary" />
                    <div>
                      <span className="text-sm font-semibold text-foreground">Complaints Feed & Live Activity</span>
                      <p className="text-xs text-muted-foreground">Comprehensive real-time complaint tracking across all operational departments.</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setShowSpatialHeatmap(!showSpatialHeatmap)}
                      className="text-xs h-8 rounded-xl cursor-pointer"
                    >
                      <Layers className="size-3.5 mr-1.5" />
                      {showSpatialHeatmap ? "Hide Spatial Heatmap" : "View Spatial Heatmap"}
                    </Button>
                    <button
                      type="button"
                      onClick={() => handleSelectTab("overview")}
                      className="text-xs text-primary hover:underline font-medium cursor-pointer"
                    >
                      ← Return to Overview
                    </button>
                  </div>
                </div>

                {/* Collapsible Spatial Heatmap across 77 rooms */}
                {showSpatialHeatmap && (
                  <div className="transition-all animate-in fade-in duration-200">
                    <HeatmapBand />
                  </div>
                )}

                {/* Live Complaints Feed Table & Controls */}
                <div className="rounded-2xl border border-border bg-card p-6 shadow-soft space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative w-64">
                        <Search className="size-4 absolute left-3 top-2.5 text-muted-foreground" />
                        <Input
                          placeholder="Search complaint or room..."
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          className="pl-9 h-9 text-xs rounded-xl"
                        />
                      </div>
                      <select
                        value={deptFilter}
                        onChange={(e) => setDeptFilter(e.target.value)}
                        className="h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
                      >
                        <option value="all">All Departments</option>
                        {departments.map((d) => (
                          <option key={d._id} value={d.code}>{d.name}</option>
                        ))}
                      </select>
                      <select
                        value={statusFilter}
                        onChange={(e) => { setStatusFilter(e.target.value); setFeedPage(1); }}
                        className="h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
                      >
                        <option value="all">All Statuses</option>
                        <option value="Pending">Pending</option>
                        <option value="In Progress">In Progress</option>
                        <option value="Resolved">Resolved</option>
                        <option value="Reopened">Reopened</option>
                        <option value="Overdue">Overdue</option>
                      </select>
                      <select
                        value={priorityFilter}
                        onChange={(e) => { setPriorityFilter(e.target.value); setFeedPage(1); }}
                        className="h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
                      >
                        <option value="all">All Priorities</option>
                        <option value="Emergency">Emergency</option>
                        <option value="High">High</option>
                        <option value="Normal">Normal</option>
                        <option value="Low">Low</option>
                      </select>
                      <select
                        value={dateRangeFilter}
                        onChange={(e) => { setDateRangeFilter(e.target.value); setFeedPage(1); }}
                        className="h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
                      >
                        <option value="all">All Dates</option>
                        <option value="7d">Last 7 days</option>
                        <option value="14d">Last 14 days</option>
                        <option value="30d">Last 30 days</option>
                        <option value="90d">Last 90 days</option>
                      </select>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => queryClient.invalidateQueries({ queryKey: ["admin-feed"] })}
                      className="rounded-xl h-8 text-xs cursor-pointer gap-1.5"
                    >
                      <RefreshCw className="size-3.5" />
                      Refresh Feed
                    </Button>
                  </div>

                  <div className="rounded-xl border border-border overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-muted/40 text-muted-foreground uppercase tracking-wider font-semibold border-b border-border">
                          <tr>
                            <th className="p-3">Complaint</th>
                            <th className="p-3">Department</th>
                            <th className="p-3">Room</th>
                            <th className="p-3">Resident</th>
                            <th className="p-3">Assigned Staff</th>
                            <th className="p-3">Status</th>
                            <th className="p-3">SLA / Escalation</th>
                            <th className="p-3 text-right">Timeline</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {complaints.length === 0 ? (
                            <tr>
                              <td colSpan={8} className="p-8 text-center text-muted-foreground">
                                No complaints match the current filter.
                              </td>
                            </tr>
                          ) : (
                            complaints.map((c) => (
                              <tr
                                key={c._id}
                                onClick={() => {
                                  setSelectedComplaintId(c._id);
                                  setShowComplaintDetailModal(true);
                                }}
                                className="hover:bg-muted/50 cursor-pointer transition-colors group"
                              >
                                <td className="p-3 font-medium text-foreground max-w-xs truncate group-hover:text-primary transition-colors">
                                  {c.title}
                                </td>
                                <td className="p-3">
                                  <Badge variant="outline" className="font-mono text-[10px]">
                                    {formatDeptName(c.departmentId?.name || c.category || "General")}
                                  </Badge>
                                </td>
                                <td className="p-3 font-semibold text-foreground">
                                  {c.doorNumber || "General"}
                                </td>
                                <td className="p-3 text-muted-foreground">
                                  {c.studentId?.name || "Student"}
                                </td>
                                <td className="p-3">
                                  {c.assignedTo ? (
                                    <span className="font-medium text-foreground">
                                      {c.assignedTo.name}
                                    </span>
                                  ) : (
                                    <span className="text-amber-600 font-semibold italic">Unassigned Exception</span>
                                  )}
                                </td>
                                <td className="p-3">
                                  <Badge variant={c.status === "Resolved" ? "success" : c.status === "In Progress" ? "warning" : "default"}>
                                    {c.status}
                                  </Badge>
                                </td>
                                <td className="p-3" onClick={(e) => e.stopPropagation()}>
                                  <SlaBadge
                                    level={c.escalationLevel || 0}
                                    status={c.status}
                                    createdAt={c.createdAt}
                                    onClick={() => {
                                      setSelectedComplaintId(c._id);
                                      setShowComplaintDetailModal(true);
                                    }}
                                  />
                                </td>
                                <td className="p-3 text-right space-x-1" onClick={(e) => e.stopPropagation()}>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => {
                                      setSelectedComplaintId(c._id);
                                      setShowComplaintDetailModal(true);
                                    }}
                                    className="text-xs h-7 px-2 rounded-lg cursor-pointer"
                                  >
                                    <Eye className="size-3.5 mr-1" />
                                    Inspect
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => handleOpenTimeline(c._id, c.title)}
                                    className="text-xs text-primary hover:text-primary/80 h-7 px-2 rounded-lg cursor-pointer"
                                  >
                                    <Clock className="size-3.5 mr-1" />
                                    Events
                                  </Button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-2 text-xs text-muted-foreground">
                    <span>
                      Showing page <strong className="text-foreground">{monitoringData?.page || 1}</strong> of{" "}
                      <strong className="text-foreground">{monitoringData?.pages || 1}</strong> ({monitoringData?.total ?? 0} total records)
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={(monitoringData?.page || 1) <= 1}
                        onClick={() => setFeedPage((p) => Math.max(1, p - 1))}
                        className="h-7 px-2.5 text-xs rounded-lg cursor-pointer"
                      >
                        Previous
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={(monitoringData?.page || 1) >= (monitoringData?.pages || 1)}
                        onClick={() => setFeedPage((p) => p + 1)}
                        className="h-7 px-2.5 text-xs rounded-lg cursor-pointer"
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ═══════════════════════════════════════════════════════════════
                TAB 3: DEPARTMENTS MANAGEMENT
               ═══════════════════════════════════════════════════════════════ */}
            {activeTab === "departments" && (
              <div className="space-y-8">
                <div className="flex items-center justify-between pb-3 border-b border-border">
                  <div className="flex items-center gap-2">
                    <Building2 className="size-5 text-primary" />
                    <span className="text-sm font-semibold">Department Catalog & Operational Staff Lifecycle</span>
                    <Badge variant="outline" className="text-[10px] font-semibold">
                      {canonicalDepartments.length} depts · {activeDepartmentsCount} active
                    </Badge>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button size="sm" onClick={() => setShowCreateDept(true)} className="rounded-xl h-8 text-xs cursor-pointer gap-1.5">
                      <Plus className="size-3.5" />
                      Add Department
                    </Button>
                    <button
                      type="button"
                      onClick={() => handleSelectTab("overview")}
                      className="text-xs text-primary hover:underline font-medium cursor-pointer"
                    >
                      ← Return to Overview
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {departments.filter(d => !isSyntheticDept(d)).map((dept) => (
                    <div
                      key={dept._id}
                      className="p-5 rounded-2xl border border-border bg-card space-y-3 flex flex-col justify-between shadow-soft hover:shadow-lift transition-all"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-base font-bold text-foreground flex items-center gap-1.5">
                            {formatDeptName(dept)}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {isSyntheticDept(dept) && (
                              <Badge variant="outline" className="text-[9px] bg-amber-500/10 text-amber-600 border-amber-300">
                                Synthetic
                              </Badge>
                            )}
                            <Badge variant="outline" className="text-[10px] uppercase font-mono">{dept.code}</Badge>
                            <Badge variant={dept.isActive ? "default" : "secondary"}>
                              {dept.isActive ? "Active" : "Inactive"}
                            </Badge>
                          </div>
                        </div>
                        <p className="text-xs text-muted-foreground line-clamp-2">{dept.description || "Operational hostel department."}</p>

                        <div className="bg-muted/30 p-3 rounded-xl text-xs space-y-1.5 border border-border/50">
                          <div className="flex justify-between items-center">
                            <span className="text-muted-foreground font-medium">Supervisor:</span>
                            <span className="font-semibold text-foreground">
                              {dept.supervisor?.name || "None Assigned"}
                            </span>
                          </div>
                          <div className="flex justify-between items-center">
                            <span className="text-muted-foreground font-medium">Active Staff:</span>
                            <span className="font-semibold">{dept.staffMembers?.length || dept.employeeCount || 0} members</span>
                          </div>
                          <div className="pt-1 border-t border-border/60">
                            <span className="text-[11px] text-muted-foreground block mb-1">Handled Categories:</span>
                            <div className="flex flex-wrap gap-1">
                              {(dept.complaintCategories || []).length === 0 ? (
                                <span className="text-[10px] text-muted-foreground italic">None configured</span>
                              ) : (
                                dept.complaintCategories.map((c) => (
                                  <span key={c} className="px-1.5 py-0.5 rounded bg-primary/10 text-primary text-[10px] font-medium">
                                    {c}
                                  </span>
                                ))
                              )}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="pt-3 border-t border-border flex flex-wrap items-center justify-between gap-1.5">
                        <Button
                          size="sm"
                          onClick={() => {
                            setSelectedDeptId(dept._id);
                            setShowDeptDetailModal(true);
                          }}
                          className="h-8 text-xs cursor-pointer rounded-xl flex-1"
                        >
                          <Eye className="size-3.5 mr-1" />
                          View & Staff
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditDeptForm({
                              id: dept._id,
                              name: dept.name,
                              description: dept.description || "",
                              supervisor: dept.supervisor?._id || dept.supervisor || "",
                              complaintCategories: (dept.complaintCategories || []).join(", "),
                              isActive: dept.isActive !== false
                            });
                            setShowEditDept(true);
                          }}
                          className="h-8 text-xs rounded-xl cursor-pointer"
                        >
                          <Edit className="size-3.5 mr-1" />
                          Config
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setStatusConfirmTarget({ department: dept, targetActive: !dept.isActive })}
                          className={`h-8 text-xs rounded-xl cursor-pointer ${dept.isActive ? "text-amber-600 hover:text-amber-700" : "text-emerald-600"}`}
                        >
                          {dept.isActive ? "Deactivate" : "Activate"}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Complaint Categories Catalog */}
                <div className="pt-6 border-t border-border space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-bold text-foreground">Complaint Categories & Routing Rules</h4>
                      <p className="text-xs text-muted-foreground">Student selection categories mapped to operational departments with priority and SLA rules.</p>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => setShowCreateCategory(true)} className="rounded-xl h-8 text-xs cursor-pointer gap-1.5">
                      <Plus className="size-3.5" />
                      Add Category
                    </Button>
                  </div>

                  <div className="rounded-xl border border-border overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-muted/40 text-muted-foreground uppercase tracking-wider font-semibold border-b border-border">
                        <tr>
                          <th className="p-3">Category Name</th>
                          <th className="p-3">Code</th>
                          <th className="p-3">Target Department</th>
                          <th className="p-3">Default Priority</th>
                          <th className="p-3">Confidentiality</th>
                          <th className="p-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {categoryData.filter(cat => {
                          const name = (cat.name || "").toUpperCase();
                          const code = (cat.code || "").toUpperCase();
                          return !name.includes("QA") && !code.includes("QA");
                        }).map((cat) => (
                          <tr key={cat._id} className="hover:bg-muted/40">
                            <td className="p-3 font-semibold text-foreground">{cat.name}</td>
                            <td className="p-3 font-mono text-[11px] text-muted-foreground">{cat.code}</td>
                            <td className="p-3 font-medium text-foreground">
                              {cat.departmentId?.name || "General"}
                            </td>
                            <td className="p-3">
                              <Badge variant={cat.defaultPriority === "Emergency" || cat.defaultPriority === "High" ? "critical" : "secondary"}>
                                {cat.defaultPriority}
                              </Badge>
                            </td>
                            <td className="p-3">
                              {cat.isConfidential ? (
                                <Badge variant="outline" className="border-red-500 text-red-600 bg-red-50 dark:bg-red-950/20 font-bold">
                                  Confidential
                                </Badge>
                              ) : (
                                <span className="text-muted-foreground">Standard</span>
                              )}
                            </td>
                            <td className="p-3">
                              <Badge variant={cat.isActive !== false ? "success" : "secondary"}>
                                {cat.isActive !== false ? "Active" : "Disabled"}
                              </Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Independent Dashboard Instances */}
                <div className="pt-6 border-t border-border space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-bold text-foreground">Dashboard Templates & Operational Instances</h4>
                      <p className="text-xs text-muted-foreground">Configured workspace instances for specialized staff roles without hardcoded employee limits.</p>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => setShowCreateInstance(true)} className="rounded-xl h-8 text-xs cursor-pointer gap-1.5">
                      <Plus className="size-3.5" />
                      Create Instance
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {instanceData.filter(inst => {
                      const name = (inst.name || "").toUpperCase();
                      return !name.includes("QA") && !name.includes("SPECIALIZED") && !name.includes("HVAC CELL");
                    }).map((inst) => (
                      <div key={inst._id} className="p-4 rounded-2xl border border-border bg-card space-y-2 shadow-soft">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-sm text-foreground">{inst.name}</span>
                          <Badge variant="outline" className="text-[10px]">{inst.templateId}</Badge>
                        </div>
                        <div className="text-xs text-muted-foreground">Department: <strong className="text-foreground">{inst.departmentId?.name || "General"}</strong></div>
                        <div className="flex flex-wrap gap-1 pt-1">
                          {(inst.activeModules || []).map((m) => (
                            <span key={m} className="px-2 py-0.5 rounded-md bg-muted text-[10px] font-medium text-muted-foreground">
                              {m}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* ═══════════════════════════════════════════════════════════════
                TAB 4: CENTRAL USER & ACCESS MANAGEMENT
               ═══════════════════════════════════════════════════════════════ */}
            {activeTab === "users" && (
              <div className="space-y-6">
                <div className="flex items-center justify-between pb-3 border-b border-border">
                  <div className="flex items-center gap-2">
                    <Users className="size-5 text-primary" />
                    <span className="text-sm font-semibold">User & Administrative Access Management</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => navigate("/security-dashboard")}
                      className="text-xs text-primary hover:underline font-medium cursor-pointer"
                    >
                      Open Full Security Desk →
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectTab("overview")}
                      className="text-xs text-primary hover:underline font-medium cursor-pointer"
                    >
                      ← Return to Overview
                    </button>
                  </div>
                </div>
                <UserManagementView
                  onUserClick={(id) => {
                    setSelectedManageUserId(id);
                    setShowUserDetailModal(true);
                  }}
                  onAddUserClick={() => setShowCreateUserModal(true)}
                  departments={departments}
                />
              </div>
            )}

            {/* ═══════════════════════════════════════════════════════════════
                TAB 5: RESIDENTS & ROOMS
               ═══════════════════════════════════════════════════════════════ */}
            {activeTab === "residents" && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border">
                  <div className="flex items-center gap-2">
                    <UserCheck className="size-5 text-primary" />
                    <span className="text-sm font-semibold">Residents Directory, Admissions &amp; Room Layout</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="inline-flex rounded-xl border border-border bg-muted/40 p-1">
                      <button
                        type="button"
                        onClick={() => setResidentsSubTab("directory")}
                        className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                          residentsSubTab === "directory" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        Residents &amp; Rooms
                      </button>
                      <button
                        type="button"
                        onClick={() => setResidentsSubTab("admissions")}
                        className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                          residentsSubTab === "admissions" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        Admissions &amp; Import
                      </button>
                      <button
                        type="button"
                        onClick={() => setResidentsSubTab("layout")}
                        className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                          residentsSubTab === "layout" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        Rooms &amp; Layout
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSelectTab("overview")}
                      className="text-xs text-primary hover:underline font-medium cursor-pointer ml-2"
                    >
                      ← Return to Overview
                    </button>
                  </div>
                </div>
                <Suspense fallback={<LoadingFallback message={residentsSubTab === "admissions" ? "Loading Student Admissions..." : "Loading Resident & Room Management..."} />}>
                  {residentsSubTab === "admissions" ? <StudentAdmissionModule /> : residentsSubTab === "layout" ? <RoomsLayoutManager /> : <ResidentManagement />}
                </Suspense>
              </div>
            )}

            {/* ═══════════════════════════════════════════════════════════════
                TAB 6: STAFF OVERSIGHT
               ═══════════════════════════════════════════════════════════════ */}
            {activeTab === "staff" && (
              <div className="space-y-6">
                <div className="flex items-center justify-between pb-3 border-b border-border">
                  <div className="flex items-center gap-2">
                    <Wrench className="size-5 text-primary" />
                    <span className="text-sm font-semibold">Staff Governance, Work Handover &amp; Resolution Attribution</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <Button size="sm" onClick={() => setShowCreateStaff(true)} className="h-8 text-xs rounded-xl cursor-pointer gap-1.5">
                      <Plus className="size-3.5" />
                      Add Staff
                    </Button>
                    <button
                      type="button"
                      onClick={() => handleSelectTab("overview")}
                      className="text-xs text-primary hover:underline font-medium cursor-pointer"
                    >
                      ← Return to Overview
                    </button>
                  </div>
                </div>

                {/* Staff Governance Directory */}
                <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-soft">
                  <div className="px-4 py-3 border-b border-border flex items-center justify-between bg-muted/30">
                    <div>
                      <h4 className="text-sm font-bold text-foreground">Operational Staff Directory ({staffList.length})</h4>
                      <p className="text-xs text-muted-foreground">Edit profiles, transfer departments, reset passwords, hand over active work, or deactivate/reactivate staff.</p>
                    </div>
                  </div>
                  {staffLoading ? (
                    <div className="p-6 text-center text-xs text-muted-foreground">Loading staff directory...</div>
                  ) : staffList.length === 0 ? (
                    <div className="p-6 text-center text-xs text-muted-foreground">No staff accounts found.</div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-muted/40 text-muted-foreground uppercase tracking-wider font-semibold border-b border-border">
                          <tr>
                            <th className="p-3">Staff Member</th>
                            <th className="p-3">Department</th>
                            <th className="p-3">Role / Designation</th>
                            <th className="p-3">Status</th>
                            <th className="p-3 text-right">Governance Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {staffList.map((s) => (
                            <tr key={s._id} className="hover:bg-muted/30">
                              <td className="p-3">
                                <div className="font-semibold text-foreground">{s.name}</div>
                                <div className="text-[11px] text-muted-foreground">{s.email}</div>
                              </td>
                              <td className="p-3 font-medium text-foreground">
                                {s.departmentId?.name || "Unassigned"}
                                {s.isSupervisor && (
                                  <Badge variant="outline" className="ml-1.5 text-[10px] border-primary/40 text-primary">Supervisor</Badge>
                                )}
                              </td>
                              <td className="p-3 text-muted-foreground">{s.designation || s.staffRole || s.role}</td>
                              <td className="p-3">
                                <Badge variant={s.isActive !== false ? "success" : "secondary"}>
                                  {s.isActive !== false ? "Active" : "Inactive"}
                                </Badge>
                                <select
                                  aria-label={`Availability for ${s.name}`}
                                  value={s.availabilityStatus || (s.isAvailable === false ? "OFF_DUTY" : "AVAILABLE")}
                                  onChange={(e) => updateStaffAvailabilityMutation.mutate({ id: s._id, availabilityStatus: e.target.value })}
                                  className="ml-1.5 h-6 rounded border border-border bg-background px-1.5 text-[11px]"
                                >
                                  <option value="AVAILABLE">Available</option>
                                  <option value="BUSY">Busy</option>
                                  <option value="OFF_DUTY">Off Duty</option>
                                  <option value="ON_LEAVE">On Leave</option>
                                  <option value="TEMPORARILY_UNAVAILABLE">Temp Unavailable</option>
                                </select>
                              </td>
                              <td className="p-3 text-right">
                                <div className="inline-flex flex-wrap justify-end gap-1.5">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2 text-[11px] rounded-lg cursor-pointer"
                                    onClick={() => {
                                      setEditStaffForm({
                                        id: s._id,
                                        name: s.name || "",
                                        employeeId: s.employeeId || "",
                                        phoneNumber: s.phoneNumber || "",
                                        designation: s.designation || s.staffRole || "Technician",
                                        departmentId: s.departmentId?._id || s.departmentId || "",
                                        originalDepartmentId: s.departmentId?._id || s.departmentId || "",
                                        isSupervisor: Boolean(s.isSupervisor)
                                      });
                                      setShowEditStaff(true);
                                    }}
                                  >
                                    <Edit className="size-3 mr-1" /> Edit / Transfer
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2 text-[11px] rounded-lg cursor-pointer"
                                    onClick={() => {
                                      setResetPasswordForm({ id: s._id, name: s.name, newPassword: "" });
                                      setShowResetPassword(true);
                                    }}
                                  >
                                    <KeyRound className="size-3 mr-1" /> Reset Password
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2 text-[11px] rounded-lg cursor-pointer"
                                    onClick={() => {
                                      setTransferWorkForm({ fromStaffId: s._id, fromStaffName: s.name, toStaffId: "", reason: "" });
                                      setShowTransferWork(true);
                                    }}
                                  >
                                    Transfer Work
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className={`h-7 px-2 text-[11px] rounded-lg cursor-pointer ${s.isActive !== false ? "text-amber-600" : "text-emerald-600"}`}
                                    onClick={() => (s.isActive !== false ? handleDeactivateStaffWithPreview(s) : toggleStaffStatusMutation.mutate({ id: s._id, activate: true }))}
                                    disabled={toggleStaffStatusMutation.isPending}
                                  >
                                    {s.isActive !== false ? "Deactivate" : "Reactivate"}
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <Suspense fallback={<LoadingFallback message="Loading Staff Oversight..." />}>
                  <StaffPerformanceAnalytics />
                </Suspense>

                {/* Temporary Acting Responsibility Delegations */}
                <div className="rounded-2xl border border-border bg-card p-5 shadow-soft space-y-4">
                  <div>
                    <h4 className="text-sm font-bold text-foreground">Temporary Acting Delegations</h4>
                    <p className="text-xs text-muted-foreground">Appoint time-bound acting supervisors or wardens with automatic expiry and audit logging.</p>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                    <select
                      value={delegationForm.delegateeId}
                      onChange={(e) => setDelegationForm({ ...delegationForm, delegateeId: e.target.value })}
                      className="h-9 rounded-xl border border-border bg-background px-3 text-xs"
                    >
                      <option value="">Select staff/warden...</option>
                      {staffList.filter((s) => s.isActive !== false).map((s) => (
                        <option key={s._id} value={s._id}>{s.name} ({s.role})</option>
                      ))}
                    </select>
                    <select
                      value={delegationForm.responsibility}
                      onChange={(e) => setDelegationForm({ ...delegationForm, responsibility: e.target.value })}
                      className="h-9 rounded-xl border border-border bg-background px-3 text-xs"
                    >
                      <option value="ACTING_SUPERVISOR">Acting Department Supervisor</option>
                      <option value="ACTING_WARDEN">Acting Warden</option>
                      <option value="OPERATIONAL_COVERAGE">Operational Coverage</option>
                    </select>
                    <select
                      value={delegationForm.departmentId}
                      onChange={(e) => setDelegationForm({ ...delegationForm, departmentId: e.target.value })}
                      className="h-9 rounded-xl border border-border bg-background px-3 text-xs"
                    >
                      <option value="">Department (if supervisor)...</option>
                      {departments.map((d) => (
                        <option key={d._id} value={d._id}>{d.name}</option>
                      ))}
                    </select>
                    <input
                      type="datetime-local"
                      value={delegationForm.startsAt}
                      onChange={(e) => setDelegationForm({ ...delegationForm, startsAt: e.target.value })}
                      className="h-9 rounded-xl border border-border bg-background px-3 text-xs"
                    />
                    <input
                      type="datetime-local"
                      value={delegationForm.endsAt}
                      onChange={(e) => setDelegationForm({ ...delegationForm, endsAt: e.target.value })}
                      className="h-9 rounded-xl border border-border bg-background px-3 text-xs"
                    />
                    <input
                      type="text"
                      placeholder="Delegation reason (required)"
                      value={delegationForm.reason}
                      onChange={(e) => setDelegationForm({ ...delegationForm, reason: e.target.value })}
                      className="h-9 rounded-xl border border-border bg-background px-3 text-xs"
                    />
                  </div>
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      disabled={createDelegationMutation.isPending || !delegationForm.delegateeId || !delegationForm.endsAt || !delegationForm.reason.trim()}
                      onClick={() => createDelegationMutation.mutate({
                        ...delegationForm,
                        startsAt: delegationForm.startsAt || new Date().toISOString(),
                      })}
                      className="h-8 text-xs rounded-xl cursor-pointer"
                    >
                      Appoint Acting Delegation
                    </Button>
                  </div>
                  {delegationsList.length > 0 && (
                    <div className="divide-y divide-border border-t border-border pt-2 max-h-48 overflow-y-auto">
                      {delegationsList.slice(0, 8).map((d) => (
                        <div key={d._id} className="py-2 flex items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <div className="font-semibold text-foreground truncate">
                              {d.delegatee?.name || "Staff"} · {d.responsibility} {d.departmentId?.name ? `(${d.departmentId.name})` : ""}
                            </div>
                            <div className="text-[11px] text-muted-foreground truncate">
                              Status: {d.status} · Ends: {new Date(d.endsAt).toLocaleString()} · Reason: {d.reason}
                            </div>
                          </div>
                          {d.status === "ACTIVE" && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-[11px] rounded-lg shrink-0 cursor-pointer"
                              onClick={() => revokeDelegationMutation.mutate({ id: d._id, reason: "Revoked by Main Admin" })}
                            >
                              Revoke
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ═══════════════════════════════════════════════════════════════
                TAB 7: CAMPUS SECURITY DESK
               ═══════════════════════════════════════════════════════════════ */}
            {activeTab === "security" && (
              <div className="space-y-6">
                <div className="flex items-center justify-between pb-3 border-b border-border">
                  <div className="flex items-center gap-2">
                    <Shield className="size-5 text-primary" />
                    <span className="text-sm font-semibold">Campus Security Incident Desk & Perimeter Safety Alerts</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => navigate("/security-dashboard")}
                      className="text-xs text-primary hover:underline font-medium cursor-pointer"
                    >
                      Open Full Security Desk →
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectTab("overview")}
                      className="text-xs text-primary hover:underline font-medium cursor-pointer"
                    >
                      ← Return to Overview
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {securityIncidents.length === 0 ? (
                    <div className="col-span-2 p-12 text-center text-muted-foreground border border-dashed rounded-2xl bg-card">
                      No active security incidents reported.
                    </div>
                  ) : (
                    securityIncidents.map((sec) => (
                      <div key={sec._id} className="p-5 rounded-2xl border border-border bg-card space-y-2 shadow-soft">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-foreground">{sec.title}</span>
                          <Badge variant={sec.severity === "CRITICAL" ? "destructive" : "warning"}>{sec.severity}</Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">{sec.description}</p>
                        <div className="text-xs font-semibold text-foreground">
                          📍 Location: {sec.location}
                        </div>
                        <div className="text-[11px] text-muted-foreground pt-1 border-t border-border">
                          Reported: {new Date(sec.createdAt).toLocaleString()} · Status: <strong>{sec.status}</strong>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* ═══════════════════════════════════════════════════════════════
                TAB 8: ANTI-RAGGING STRICT CONFIDENTIALITY VAULT
               ═══════════════════════════════════════════════════════════════ */}
            {activeTab === "antiragging" && (
              <div className="space-y-6">
                <div className="p-5 rounded-2xl border border-red-200 dark:border-red-950/60 bg-red-50/50 dark:bg-red-950/20 flex items-center justify-between shadow-soft">
                  <div className="space-y-1">
                    <span className="text-sm font-bold text-red-700 dark:text-red-300 flex items-center gap-2">
                      <Lock className="size-4 text-red-600" />
                      Anti-Ragging Strict Confidentiality Vault
                    </span>
                    <p className="text-xs text-muted-foreground">
                      Protected under Central Statutory Regulations. Only Main Admin and designated committee members can view these records.
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => navigate("/security-dashboard")}
                      className="text-xs text-primary hover:underline font-medium cursor-pointer"
                    >
                      Open Full Security Desk →
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectTab("overview")}
                      className="text-xs text-primary hover:underline font-medium cursor-pointer"
                    >
                      ← Return to Overview
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3">
                  {antiRaggingCases.length === 0 ? (
                    <div className="p-12 text-center text-muted-foreground border border-dashed rounded-2xl bg-card">
                      No anti-ragging cases registered in the confidential database.
                    </div>
                  ) : (
                    antiRaggingCases.map((arc) => (
                      <div
                        key={arc._id}
                        onClick={() => {
                          setSelectedCaseId(arc._id);
                          setShowAntiRaggingDetailModal(true);
                        }}
                        className="p-5 rounded-2xl border border-border bg-card space-y-2 cursor-pointer hover:border-red-400 dark:hover:border-red-600 hover:shadow-lift transition-all group"
                      >
                        <div className="flex items-center justify-between">
                          <div className="font-bold text-foreground flex items-center gap-2">
                            <span className="font-mono text-red-600 group-hover:underline">{arc.referenceId || arc.caseNumber}</span>
                            <span>{arc.title}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge variant="destructive">{arc.severity}</Badge>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedCaseId(arc._id);
                                setShowAntiRaggingDetailModal(true);
                              }}
                              className="h-7 text-xs rounded-xl border-red-300 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/20"
                            >
                              <Eye className="size-3.5 mr-1" />
                              Inspect Dossier
                            </Button>
                          </div>
                        </div>
                        <p className="text-xs text-muted-foreground">{arc.description}</p>
                        <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground pt-2 border-t border-border">
                          <span>Status: <strong>{arc.status}</strong></span>
                          <span>Location: <strong>{arc.location}</strong></span>
                          <span>Notes Count: <strong>{arc.investigationNotes?.length || 0}</strong></span>
                          <span>Actions Taken: <strong>{arc.actionsTaken?.length || 0}</strong></span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* ═══════════════════════════════════════════════════════════════
                TAB 9: AUDIT LOGS
               ═══════════════════════════════════════════════════════════════ */}
            {activeTab === "audit" && (
              <div className="space-y-6">
                <div className="flex items-center justify-between pb-3 border-b border-border">
                  <div className="flex items-center gap-2">
                    <FileText className="size-5 text-primary" />
                    <span className="text-sm font-semibold">Administrative & Security Audit Trail</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => navigate("/security-dashboard")}
                      className="text-xs text-primary hover:underline font-medium cursor-pointer"
                    >
                      Open Full Security Desk →
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectTab("overview")}
                      className="text-xs text-primary hover:underline font-medium cursor-pointer"
                    >
                      ← Return to Overview
                    </button>
                  </div>
                </div>
                <div className="rounded-2xl border border-border bg-card p-5 shadow-soft space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-bold text-foreground">Announcements &amp; In-App Emergency Broadcasts</h4>
                      <p className="text-xs text-muted-foreground">Publish targeted hostel announcements or urgent in-app emergency broadcasts with audit tracking.</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                    <Input
                      placeholder="Announcement title"
                      value={announcementForm.title}
                      onChange={(e) => setAnnouncementForm({ ...announcementForm, title: e.target.value })}
                      className="h-9 text-xs"
                    />
                    <Input
                      placeholder="Message body"
                      value={announcementForm.body}
                      onChange={(e) => setAnnouncementForm({ ...announcementForm, body: e.target.value })}
                      className="h-9 text-xs md:col-span-2"
                    />
                    <select
                      value={announcementForm.targetRole}
                      onChange={(e) => setAnnouncementForm({ ...announcementForm, targetRole: e.target.value })}
                      className="h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
                    >
                      <option value="ALL">All Hostel Users</option>
                      <option value="STUDENT">Students Only</option>
                      <option value="STAFF">Staff Only</option>
                      <option value="WARDEN">Wardens Only</option>
                      <option value="HEADWARDEN">Head Warden</option>
                      <option value="INCHARGE">Hostel Incharge</option>
                    </select>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer">
                      <input
                        type="checkbox"
                        checked={announcementForm.isEmergency}
                        onChange={(e) => setAnnouncementForm({ ...announcementForm, isEmergency: e.target.checked })}
                      />
                      Mark as Urgent In-App Emergency Broadcast
                    </label>
                    <Button
                      size="sm"
                      disabled={createAnnouncementMutation.isPending || !announcementForm.title.trim() || !announcementForm.body.trim()}
                      onClick={() => createAnnouncementMutation.mutate(announcementForm)}
                      className="h-8 text-xs rounded-xl cursor-pointer"
                    >
                      {announcementForm.isEmergency ? "Send Emergency Broadcast" : "Publish Announcement"}
                    </Button>
                  </div>
                  {adminAnnouncements.length > 0 && (
                    <div className="divide-y divide-border border-t border-border pt-2 max-h-48 overflow-y-auto">
                      {adminAnnouncements.slice(0, 6).map((a) => (
                        <div key={a._id} className="py-2 flex items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <div className="font-semibold text-foreground truncate">
                              {a.isEmergency && <Badge variant="critical" className="mr-1.5 text-[10px]">EMERGENCY</Badge>}
                              {a.title}
                            </div>
                            <div className="text-[11px] text-muted-foreground truncate">
                              Target: {a.targetRole} · Acknowledged: {a.acknowledgedCount ?? 0}
                            </div>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[11px] rounded-lg shrink-0 cursor-pointer"
                            onClick={() => toggleAnnouncementPublishMutation.mutate({ id: a._id, isPublished: a.isPublished === false })}
                          >
                            {a.isPublished === false ? "Publish" : "Unpublish"}
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Institutional Settings, Failed Notifications & Data Retention */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="rounded-2xl border border-border bg-card p-5 shadow-soft space-y-3">
                    <div>
                      <h4 className="text-sm font-bold text-foreground">Institutional Rules &amp; Settings</h4>
                      <p className="text-xs text-muted-foreground">Authoritative OTP, SLA, outage detection, and archive thresholds (audited).</p>
                    </div>
                    {institutionalSettings && (() => {
                      const s = settingsDraft || institutionalSettings;
                      return (
                        <div className="space-y-2 text-xs">
                          <div className="grid grid-cols-2 gap-2">
                            <label className="space-y-1">
                              <span className="text-muted-foreground">Student Domains (comma)</span>
                              <input
                                type="text"
                                value={Array.isArray(s.allowedStudentDomains) ? s.allowedStudentDomains.join(",") : ""}
                                onChange={(e) => setSettingsDraft({ ...s, allowedStudentDomains: e.target.value.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean) })}
                                className="w-full h-8 rounded-lg border border-border bg-background px-2"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="text-muted-foreground">OTP Expiry (mins)</span>
                              <input
                                type="number"
                                value={s.otpExpiryMinutes ?? 10}
                                onChange={(e) => setSettingsDraft({ ...s, otpExpiryMinutes: Number(e.target.value) })}
                                className="w-full h-8 rounded-lg border border-border bg-background px-2"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="text-muted-foreground">Overdue Ack (mins)</span>
                              <input
                                type="number"
                                value={s.overdueAckMinutes ?? 120}
                                onChange={(e) => setSettingsDraft({ ...s, overdueAckMinutes: Number(e.target.value) })}
                                className="w-full h-8 rounded-lg border border-border bg-background px-2"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="text-muted-foreground">Overdue Resolution (hrs)</span>
                              <input
                                type="number"
                                value={s.overdueResolutionHours ?? 48}
                                onChange={(e) => setSettingsDraft({ ...s, overdueResolutionHours: Number(e.target.value) })}
                                className="w-full h-8 rounded-lg border border-border bg-background px-2"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="text-muted-foreground">Outage Window (mins)</span>
                              <input
                                type="number"
                                value={s.outageWindowMinutes ?? 10}
                                onChange={(e) => setSettingsDraft({ ...s, outageWindowMinutes: Number(e.target.value) })}
                                className="w-full h-8 rounded-lg border border-border bg-background px-2"
                              />
                            </label>
                            <label className="space-y-1">
                              <span className="text-muted-foreground">Outage Rooms Threshold</span>
                              <input
                                type="number"
                                value={s.outageDistinctRoomsThreshold ?? 5}
                                onChange={(e) => setSettingsDraft({ ...s, outageDistinctRoomsThreshold: Number(e.target.value) })}
                                className="w-full h-8 rounded-lg border border-border bg-background px-2"
                              />
                            </label>
                          </div>
                          <div className="flex items-center gap-2 pt-1">
                            <input
                              type="text"
                              placeholder="Reason for settings change (required)"
                              value={settingsReason}
                              onChange={(e) => setSettingsReason(e.target.value)}
                              className="flex-1 h-8 rounded-lg border border-border bg-background px-2"
                            />
                            <Button
                              size="sm"
                              disabled={updateInstitutionalSettingsMutation.isPending || !settingsReason.trim()}
                              onClick={() => updateInstitutionalSettingsMutation.mutate({
                                allowedStudentDomains: s.allowedStudentDomains,
                                otpExpiryMinutes: s.otpExpiryMinutes,
                                overdueAckMinutes: s.overdueAckMinutes,
                                overdueResolutionHours: s.overdueResolutionHours,
                                outageWindowMinutes: s.outageWindowMinutes,
                                outageDistinctRoomsThreshold: s.outageDistinctRoomsThreshold,
                                reason: settingsReason.trim(),
                              })}
                              className="h-8 text-xs rounded-lg cursor-pointer"
                            >
                              Save Settings
                            </Button>
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  <div className="rounded-2xl border border-border bg-card p-5 shadow-soft space-y-4">
                    <div>
                      <h4 className="text-sm font-bold text-foreground">Failed Notifications ({failedNotifications.length})</h4>
                      <p className="text-xs text-muted-foreground">Retry failed socket notifications safely with audit trail.</p>
                    </div>
                    {failedNotifications.length === 0 ? (
                      <div className="text-xs text-muted-foreground">No failed notifications pending retry.</div>
                    ) : (
                      <div className="divide-y divide-border max-h-36 overflow-y-auto">
                        {failedNotifications.slice(0, 5).map((n) => (
                          <div key={n._id} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0 truncate">{n.title}</div>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-[11px] rounded-lg shrink-0 cursor-pointer"
                              onClick={() => retryFailedNotificationMutation.mutate(n._id)}
                            >
                              Retry
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="border-t border-border pt-3 space-y-2">
                      <h4 className="text-sm font-bold text-foreground">Data Protection &amp; Controlled Archival</h4>
                      <div className="text-xs text-muted-foreground">
                        Residents: <strong className="text-foreground">{retentionSummary?.counts?.totalResidents ?? 0}</strong> ·
                        Checked-Out: <strong className="text-foreground">{retentionSummary?.counts?.checkedOutResidents ?? 0}</strong> ·
                        Archivable Closed Complaints: <strong className="text-foreground">{retentionSummary?.counts?.archivableComplaints ?? 0}</strong> ·
                        Auto-Delete: <strong className="text-foreground">Disabled</strong>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          placeholder="Archival reason (required)"
                          value={archiveReason}
                          onChange={(e) => setArchiveReason(e.target.value)}
                          className="flex-1 h-8 rounded-lg border border-border bg-background px-2 text-xs"
                        />
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={archiveOldComplaintsMutation.isPending || !archiveReason.trim()}
                          onClick={() => archiveOldComplaintsMutation.mutate({ reason: archiveReason.trim() })}
                          className="h-8 text-xs rounded-lg cursor-pointer"
                        >
                          Archive Old Closed
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* High-Impact Approvals Queue */}
                <div className="rounded-2xl border border-border bg-card p-5 shadow-soft space-y-3">
                  <div>
                    <h4 className="text-sm font-bold text-foreground">High-Impact Approvals ({approvalsList.filter((a) => a.status === "PENDING").length} Pending)</h4>
                    <p className="text-xs text-muted-foreground">Dual-control approvals for sensitive actions with separation of duties enforced.</p>
                  </div>
                  {approvalsList.length === 0 ? (
                    <div className="text-xs text-muted-foreground">No high-impact approval requests recorded.</div>
                  ) : (
                    <div className="divide-y divide-border max-h-48 overflow-y-auto">
                      {approvalsList.slice(0, 8).map((ap) => (
                        <div key={ap._id} className="py-2 flex items-center justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <div className="font-semibold text-foreground truncate">
                              {ap.actionType} · {ap.targetIdentifier || ap.targetModel} ({ap.status})
                            </div>
                            <div className="text-[11px] text-muted-foreground truncate">
                              By: {ap.requestedBy?.name || "Admin"} · Reason: {ap.reason}
                            </div>
                          </div>
                          {ap.status === "PENDING" && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-[11px] rounded-lg cursor-pointer"
                                onClick={() => {
                                  const reason = window.prompt("Approval reason:");
                                  if (reason && reason.trim()) decideApprovalMutation.mutate({ id: ap._id, decision: "APPROVED", reason: reason.trim() });
                                }}
                              >
                                Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-[11px] text-red-600 rounded-lg cursor-pointer"
                                onClick={() => {
                                  const reason = window.prompt("Rejection reason:");
                                  if (reason && reason.trim()) decideApprovalMutation.mutate({ id: ap._id, decision: "REJECTED", reason: reason.trim() });
                                }}
                              >
                                Reject
                              </Button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <AuditLogsView
                  onTargetClick={(model, id) => {
                    if (model === "Complaint") {
                      setSelectedComplaintId(id);
                      setShowComplaintDetailModal(true);
                    } else if (model === "Department") {
                      setSelectedDeptId(id);
                      setShowDeptDetailModal(true);
                    } else if (model === "AntiRaggingCase") {
                      setSelectedCaseId(id);
                      setShowAntiRaggingDetailModal(true);
                    }
                  }}
                />
              </div>
            )}
          </main>
        </div>

        {/* ═══════════════════════════════════════════════════════════════
            GLOBAL DIALOGS & MODALS
           ═══════════════════════════════════════════════════════════════ */}
        {/* TIMELINE EVENT MODAL */}
        <Dialog open={showTimelineModal} onOpenChange={setShowTimelineModal}>
          <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Clock className="size-5 text-primary" />
                Authoritative Event History: {selectedComplaintTitle}
              </DialogTitle>
              <DialogDescription>
                Server-generated append-only event trail recording every lifecycle stage change and intervention.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 my-2">
              {timelineEvents.length === 0 ? (
                <div className="text-center p-6 text-muted-foreground">No events recorded.</div>
              ) : (
                <div className="relative border-l-2 border-border ml-4 space-y-4 pl-4">
                  {timelineEvents.map((evt, idx) => (
                    <div key={idx} className="relative">
                      <div className="absolute -left-[21px] top-1 size-2.5 rounded-full bg-primary ring-4 ring-background" />
                      <div className="text-xs font-semibold text-foreground flex items-center justify-between">
                        <span>{evt.eventType}</span>
                        <span className="text-[11px] text-muted-foreground font-mono">
                          {new Date(evt.timestamp).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">{evt.note}</p>
                      <span className="text-[10px] text-muted-foreground">
                        Actor: {evt.actor?.name} ({evt.actor?.role})
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <DialogFooter>
              <Button onClick={() => setShowTimelineModal(false)}>Close</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* CREATE DEPARTMENT MODAL */}
        <Dialog open={showCreateDept} onOpenChange={setShowCreateDept}>
          <DialogContent className="max-w-lg max-h-[88vh] overflow-y-auto p-6">
            <DialogHeader className="border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-primary/10 text-primary">
                  <Building2 className="size-4" />
                </div>
                <div>
                  <DialogTitle className="text-base font-bold">Create New Department</DialogTitle>
                  <DialogDescription className="text-xs">
                    Define department identifiers, operational dashboard template, and RBAC permissions.
                  </DialogDescription>
                </div>
              </div>
            </DialogHeader>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!deptForm.name.trim() || deptForm.name.trim().length < 3) {
                  toast.error("Department name must be at least 3 characters.");
                  return;
                }
                if (!deptForm.code.trim() || deptForm.code.trim().length < 3) {
                  toast.error("Department code must be at least 3 characters (e.g. ELEVATORS).");
                  return;
                }
                createDeptMutation.mutate(deptForm);
              }}
              className="space-y-4 py-2"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-foreground">
                    Department Name <span className="text-destructive">*</span>
                  </label>
                  <Input
                    placeholder="e.g. Elevator Maintenance"
                    value={deptForm.name}
                    onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })}
                    className="h-9 text-xs"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-foreground">
                    Uppercase Code <span className="text-destructive">*</span>
                  </label>
                  <Input
                    placeholder="e.g. ELEVATORS"
                    value={deptForm.code}
                    onChange={(e) =>
                      setDeptForm({
                        ...deptForm,
                        code: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "")
                      })
                    }
                    className="h-9 text-xs font-mono uppercase"
                    required
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-foreground">Operational Description</label>
                <Input
                  placeholder="Scope of technical maintenance and service responsibilities"
                  value={deptForm.description}
                  onChange={(e) => setDeptForm({ ...deptForm, description: e.target.value })}
                  className="h-9 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-foreground">Dashboard Template</label>
                  <select
                    value={deptForm.template}
                    onChange={(e) => setDeptForm({ ...deptForm, template: e.target.value })}
                    className="w-full h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
                  >
                    <option value="GENERAL_STAFF">General Staff</option>
                    <option value="PLUMBER">Plumber</option>
                    <option value="ELECTRICIAN">Electrician</option>
                    <option value="WORKSHOP">Workshop</option>
                    <option value="CLEANING">Cleaning</option>
                    <option value="SECURITY">Security</option>
                    <option value="ANTI_RAGGING">Anti-Ragging (Confidential)</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-foreground">Handled Categories</label>
                  <Input
                    placeholder="Comma separated categories"
                    value={deptForm.complaintCategories}
                    onChange={(e) => setDeptForm({ ...deptForm, complaintCategories: e.target.value })}
                    className="h-9 text-xs"
                  />
                </div>
              </div>

              {/* Department-Specific Permissions Configuration Panel (Screenshot 2 requirement) */}
              <div className="pt-2 border-t border-border space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                    <Shield className="size-3.5 text-primary" />
                    <span>Department RBAC Permissions Configuration</span>
                  </div>
                  <span className="text-[10px] text-muted-foreground font-mono">Role Capabilities</span>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Configure default operational grants allocated to staff in this department.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs bg-muted/20 p-3 rounded-xl border border-border/60">
                  <label className="flex items-center gap-2 cursor-pointer hover:text-foreground">
                    <input
                      type="checkbox"
                      checked={deptForm.permissions?.viewDept ?? true}
                      onChange={(e) =>
                        setDeptForm({
                          ...deptForm,
                          permissions: { ...deptForm.permissions, viewDept: e.target.checked }
                        })
                      }
                      className="rounded border-border text-primary focus:ring-primary size-3.5 cursor-pointer"
                    />
                    <span>View Department Console</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer hover:text-foreground">
                    <input
                      type="checkbox"
                      checked={deptForm.permissions?.viewComplaints ?? true}
                      onChange={(e) =>
                        setDeptForm({
                          ...deptForm,
                          permissions: { ...deptForm.permissions, viewComplaints: e.target.checked }
                        })
                      }
                      className="rounded border-border text-primary focus:ring-primary size-3.5 cursor-pointer"
                    />
                    <span>View Department Tickets</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer hover:text-foreground">
                    <input
                      type="checkbox"
                      checked={deptForm.permissions?.createComplaints ?? true}
                      onChange={(e) =>
                        setDeptForm({
                          ...deptForm,
                          permissions: { ...deptForm.permissions, createComplaints: e.target.checked }
                        })
                      }
                      className="rounded border-border text-primary focus:ring-primary size-3.5 cursor-pointer"
                    />
                    <span>File Work Orders</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer hover:text-foreground">
                    <input
                      type="checkbox"
                      checked={deptForm.permissions?.assignStaff ?? true}
                      onChange={(e) =>
                        setDeptForm({
                          ...deptForm,
                          permissions: { ...deptForm.permissions, assignStaff: e.target.checked }
                        })
                      }
                      className="rounded border-border text-primary focus:ring-primary size-3.5 cursor-pointer"
                    />
                    <span>Assign & Reassign Staff</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer hover:text-foreground">
                    <input
                      type="checkbox"
                      checked={deptForm.permissions?.manageStaff ?? true}
                      onChange={(e) =>
                        setDeptForm({
                          ...deptForm,
                          permissions: { ...deptForm.permissions, manageStaff: e.target.checked }
                        })
                      }
                      className="rounded border-border text-primary focus:ring-primary size-3.5 cursor-pointer"
                    />
                    <span>Manage Department Staff</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer hover:text-foreground">
                    <input
                      type="checkbox"
                      checked={deptForm.permissions?.slaConfig ?? true}
                      onChange={(e) =>
                        setDeptForm({
                          ...deptForm,
                          permissions: { ...deptForm.permissions, slaConfig: e.target.checked }
                        })
                      }
                      className="rounded border-border text-primary focus:ring-primary size-3.5 cursor-pointer"
                    />
                    <span>Workload & SLA Config</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer hover:text-foreground">
                    <input
                      type="checkbox"
                      checked={deptForm.permissions?.viewReports ?? true}
                      onChange={(e) =>
                        setDeptForm({
                          ...deptForm,
                          permissions: { ...deptForm.permissions, viewReports: e.target.checked }
                        })
                      }
                      className="rounded border-border text-primary focus:ring-primary size-3.5 cursor-pointer"
                    />
                    <span>View Analytics & Heatmaps</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer hover:text-foreground">
                    <input
                      type="checkbox"
                      checked={deptForm.permissions?.exportLogs ?? false}
                      onChange={(e) =>
                        setDeptForm({
                          ...deptForm,
                          permissions: { ...deptForm.permissions, exportLogs: e.target.checked }
                        })
                      }
                      className="rounded border-border text-primary focus:ring-primary size-3.5 cursor-pointer"
                    />
                    <span>Export Department Logs</span>
                  </label>
                </div>
              </div>

              <DialogFooter className="pt-2 border-t border-border/80">
                <Button variant="outline" type="button" onClick={() => setShowCreateDept(false)} className="rounded-xl h-9 text-xs">
                  Cancel
                </Button>
                <Button type="submit" disabled={createDeptMutation.isPending} className="rounded-xl h-9 text-xs">
                  {createDeptMutation.isPending ? "Creating..." : "Create Department"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* 3-WAY ADD STAFF MODAL */}
        <AddStaffModal
          open={showCreateStaff}
          onOpenChange={setShowCreateStaff}
          departments={canonicalDepartments}
          initialMode="manual"
        />

        {/* DEPARTMENT ACTIVATION / DEACTIVATION CONFIRMATION */}
        <DepartmentStatusConfirmDialog
          open={Boolean(statusConfirmTarget)}
          onOpenChange={(v) => { if (!v) setStatusConfirmTarget(null); }}
          department={statusConfirmTarget?.department}
          targetActive={statusConfirmTarget?.targetActive}
        />

        {/* EDIT DEPARTMENT MODAL */}
        <Dialog open={showEditDept} onOpenChange={setShowEditDept}>
          <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Configure Department</DialogTitle>
              <DialogDescription>Update department details, supervisor, handled categories, and status.</DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2">
              <div>
                <label className="text-xs font-semibold">Department Name</label>
                <Input
                  value={editDeptForm.name}
                  onChange={(e) => setEditDeptForm({ ...editDeptForm, name: e.target.value })}
                />
              </div>
              <div>
                <label className="text-xs font-semibold">Description</label>
                <Input
                  value={editDeptForm.description}
                  onChange={(e) => setEditDeptForm({ ...editDeptForm, description: e.target.value })}
                />
              </div>
              <div>
                <label className="text-xs font-semibold">Department Supervisor</label>
                <select
                  value={editDeptForm.supervisor}
                  onChange={(e) => setEditDeptForm({ ...editDeptForm, supervisor: e.target.value })}
                  className="w-full h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
                >
                  <option value="">None Assigned</option>
                  {staffList.filter(s => s.isActive).map((s) => (
                    <option key={s.id} value={s.id}>{s.name} ({s.department})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold">Handled Complaint Categories (comma separated)</label>
                <Input
                  placeholder="e.g. Water leakage, Tap broken, Clogged drain"
                  value={editDeptForm.complaintCategories}
                  onChange={(e) => setEditDeptForm({ ...editDeptForm, complaintCategories: e.target.value })}
                />
                <span className="text-[10px] text-muted-foreground">Separate multiple categories with commas.</span>
              </div>
              <p className="text-[11px] text-muted-foreground pt-1">
                To activate or deactivate this department, use the Activate/Deactivate button on the department card so dependency checks run first.
              </p>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowEditDept(false)}>Cancel</Button>
              <Button
                onClick={() => {
                  const categoriesArray = editDeptForm.complaintCategories
                    ? editDeptForm.complaintCategories.split(",").map(s => s.trim()).filter(Boolean)
                    : [];
                  updateDeptMutation.mutate({
                    id: editDeptForm.id,
                    name: editDeptForm.name,
                    description: editDeptForm.description,
                    supervisor: editDeptForm.supervisor || null,
                    complaintCategories: categoriesArray
                  });
                }}
                disabled={updateDeptMutation.isPending}
              >
                Save Department
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* EDIT STAFF MODAL */}
        <Dialog open={showEditStaff} onOpenChange={setShowEditStaff}>
          <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Edit Staff Account</DialogTitle>
              <DialogDescription>Modify employee profile, designation, department transfer, or supervisor status.</DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2">
              <div>
                <label className="text-xs font-semibold">Full Name</label>
                <Input
                  value={editStaffForm.name}
                  onChange={(e) => setEditStaffForm({ ...editStaffForm, name: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-semibold">Employee ID</label>
                  <Input
                    value={editStaffForm.employeeId}
                    onChange={(e) => setEditStaffForm({ ...editStaffForm, employeeId: e.target.value })}
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold">Phone Number</label>
                  <Input
                    value={editStaffForm.phoneNumber}
                    onChange={(e) => setEditStaffForm({ ...editStaffForm, phoneNumber: e.target.value })}
                  />
                </div>
              </div>
              <div>
                <label className="text-xs font-semibold">Designation</label>
                <Input
                  value={editStaffForm.designation}
                  onChange={(e) => setEditStaffForm({ ...editStaffForm, designation: e.target.value })}
                />
              </div>
              <div>
                <label className="text-xs font-semibold">Department Assignment (Transfer)</label>
                <select
                  value={editStaffForm.departmentId}
                  onChange={(e) => setEditStaffForm({ ...editStaffForm, departmentId: e.target.value })}
                  className="w-full h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
                >
                  {departments.map((d) => (
                    <option key={d._id} value={d._id}>{d.name} ({d.code})</option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2 pt-2">
                <input
                  type="checkbox"
                  id="editSupervisorCheck"
                  checked={editStaffForm.isSupervisor}
                  onChange={(e) => setEditStaffForm({ ...editStaffForm, isSupervisor: e.target.checked })}
                  className="rounded border-border"
                />
                <label htmlFor="editSupervisorCheck" className="text-xs text-foreground font-medium">
                  Designate as Department Supervisor
                </label>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowEditStaff(false)}>Cancel</Button>
              <Button
                onClick={() => {
                  if (!editStaffForm.name.trim()) {
                    toast.error("Staff full name is required.");
                    return;
                  }
                  updateStaffMutation.mutate(editStaffForm);
                }}
                disabled={updateStaffMutation.isPending}
              >
                Save Changes
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* RESET PASSWORD MODAL */}
        <Dialog open={showResetPassword} onOpenChange={setShowResetPassword}>
          <DialogContent className="max-w-sm max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Reset Employee Password</DialogTitle>
              <DialogDescription>Assign a new password for {resetPasswordForm.name}.</DialogDescription>
            </DialogHeader>
            <div className="py-2 space-y-1.5">
              <label className="text-xs font-semibold">New Password</label>
              <Input
                type="password"
                placeholder="Enter new password (min 6 chars)"
                value={resetPasswordForm.newPassword}
                onChange={(e) => setResetPasswordForm({ ...resetPasswordForm, newPassword: e.target.value })}
              />
              <p className="text-[11px] text-muted-foreground">
                Minimum 6 characters. Active sessions for this employee will be revoked.
              </p>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowResetPassword(false)}>Cancel</Button>
              <Button
                onClick={() => {
                  if (!resetPasswordForm.newPassword || resetPasswordForm.newPassword.length < 6) {
                    toast.error("New password must be at least 6 characters long.");
                    return;
                  }
                  resetPasswordMutation.mutate(resetPasswordForm);
                }}
                disabled={resetPasswordMutation.isPending || resetPasswordForm.newPassword.length < 6}
              >
                Reset Password
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* TRANSFER ACTIVE WORK MODAL */}
        <Dialog open={showTransferWork} onOpenChange={setShowTransferWork}>
          <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Transfer Active Work</DialogTitle>
              <DialogDescription>
                Hand over all open complaints assigned to {transferWorkForm.fromStaffName} to another active staff member.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2">
              <div>
                <label className="text-xs font-semibold">Recipient Staff Member</label>
                <select
                  value={transferWorkForm.toStaffId}
                  onChange={(e) => setTransferWorkForm({ ...transferWorkForm, toStaffId: e.target.value })}
                  className="w-full h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground mt-1"
                >
                  <option value="">Select active staff member...</option>
                  {staffList
                    .filter((s) => s.isActive !== false && String(s._id) !== String(transferWorkForm.fromStaffId))
                    .map((s) => (
                      <option key={s._id} value={s._id}>
                        {s.name} ({s.departmentId?.name || s.role})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold">Mandatory Handover Reason</label>
                <Input
                  placeholder="e.g. Employee on leave / workload balancing"
                  value={transferWorkForm.reason}
                  onChange={(e) => setTransferWorkForm({ ...transferWorkForm, reason: e.target.value })}
                  className="mt-1"
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowTransferWork(false)}>Cancel</Button>
              <Button
                onClick={() => transferWorkMutation.mutate(transferWorkForm)}
                disabled={transferWorkMutation.isPending || !transferWorkForm.toStaffId || !transferWorkForm.reason.trim()}
              >
                Transfer Work
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* CREATE CATEGORY MODAL */}
        <Dialog open={showCreateCategory} onOpenChange={setShowCreateCategory}>
          <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Create Complaint Category</DialogTitle>
              <DialogDescription>Define a new issue category selectable by students with default routing.</DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2">
              <div>
                <label className="text-xs font-semibold">Category Name</label>
                <Input
                  placeholder="e.g. WiFi Signal Drop"
                  value={categoryForm.name}
                  onChange={(e) => setCategoryForm({ ...categoryForm, name: e.target.value })}
                />
              </div>
              <div>
                <label className="text-xs font-semibold">Target Department</label>
                <select
                  value={categoryForm.departmentId}
                  onChange={(e) => setCategoryForm({ ...categoryForm, departmentId: e.target.value })}
                  className="w-full h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
                >
                  <option value="">Select Department</option>
                  {departments.map((d) => (
                    <option key={d._id} value={d._id}>{d.name} ({d.code})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold">Default Priority</label>
                <select
                  value={categoryForm.defaultPriority}
                  onChange={(e) => setCategoryForm({ ...categoryForm, defaultPriority: e.target.value })}
                  className="w-full h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
                >
                  <option value="Low">Low</option>
                  <option value="Normal">Normal</option>
                  <option value="High">High</option>
                  <option value="Emergency">Emergency</option>
                </select>
              </div>
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="confidentialCategoryCheck"
                  checked={categoryForm.isConfidential}
                  onChange={(e) => setCategoryForm({ ...categoryForm, isConfidential: e.target.checked })}
                  className="rounded border-border"
                />
                <label htmlFor="confidentialCategoryCheck" className="text-xs text-foreground font-medium">
                  Confidential Category (Restricted visibility)
                </label>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowCreateCategory(false)}>Cancel</Button>
              <Button
                onClick={() => createCategoryMutation.mutate(categoryForm)}
                disabled={createCategoryMutation.isPending || !categoryForm.name || !categoryForm.departmentId}
              >
                Create Category
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* CREATE INSTANCE MODAL */}
        <Dialog open={showCreateInstance} onOpenChange={setShowCreateInstance}>
          <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Deploy Dashboard Instance</DialogTitle>
              <DialogDescription>Create a dedicated dashboard instance for specialized roles.</DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2">
              <div>
                <label className="text-xs font-semibold">Instance Name</label>
                <Input
                  placeholder="e.g. Lift Engineering Portal"
                  value={instanceForm.name}
                  onChange={(e) => setInstanceForm({ ...instanceForm, name: e.target.value })}
                />
              </div>
              <div>
                <label className="text-xs font-semibold">Associated Department</label>
                <select
                  value={instanceForm.departmentId}
                  onChange={(e) => setInstanceForm({ ...instanceForm, departmentId: e.target.value })}
                  className="w-full h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
                >
                  <option value="">Select Department</option>
                  {departments.map((d) => (
                    <option key={d._id} value={d._id}>{d.name} ({d.code})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold">Role Template</label>
                <select
                  value={instanceForm.templateId}
                  onChange={(e) => setInstanceForm({ ...instanceForm, templateId: e.target.value })}
                  className="w-full h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
                >
                  <option value="GENERAL_STAFF">General Staff</option>
                  <option value="PLUMBER">Plumber</option>
                  <option value="ELECTRICIAN">Electrician</option>
                  <option value="WORKSHOP">Workshop</option>
                  <option value="CLEANING">Cleaning</option>
                  <option value="SECURITY">Security</option>
                </select>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowCreateInstance(false)}>Cancel</Button>
              <Button
                onClick={() => createInstanceMutation.mutate(instanceForm)}
                disabled={createInstanceMutation.isPending || !instanceForm.name || !instanceForm.departmentId}
              >
                Deploy Instance
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* SHARED INSPECTION & ACTION MODALS */}
        {selectedDeptId && (
          <DepartmentDetailModal
            open={showDeptDetailModal}
            onOpenChange={(v) => {
              setShowDeptDetailModal(v);
              if (!v) setSelectedDeptId(null);
            }}
            departmentId={selectedDeptId}
          />
        )}

        {selectedComplaintId && (
          <ComplaintDetailModal
            open={showComplaintDetailModal}
            onOpenChange={(v) => {
              setShowComplaintDetailModal(v);
              if (!v) setSelectedComplaintId(null);
            }}
            complaintId={selectedComplaintId}
          />
        )}

        {selectedCaseId && (
          <AntiRaggingDetailModal
            open={showAntiRaggingDetailModal}
            onOpenChange={(v) => {
              setShowAntiRaggingDetailModal(v);
              if (!v) setSelectedCaseId(null);
            }}
            caseId={selectedCaseId}
          />
        )}

        {selectedManageUserId && (
          <UserDetailModal
            open={showUserDetailModal}
            onOpenChange={(v) => {
              setShowUserDetailModal(v);
              if (!v) setSelectedManageUserId(null);
            }}
            userId={selectedManageUserId}
          />
        )}

        <CreateUserModal
          open={showCreateUserModal}
          onOpenChange={setShowCreateUserModal}
          departments={departments}
        />
      </div>
    </InvestigationProvider>
  );
}
