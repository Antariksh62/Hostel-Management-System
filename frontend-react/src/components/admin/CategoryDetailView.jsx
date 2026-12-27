import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft, Wrench, Zap, Hammer, Sparkles, Shield, Lock, Users,
  UserCheck, ShieldCheck, Building2, Search, RefreshCw, AlertTriangle,
  Clock, CheckCircle2, ChevronRight, Filter, Eye, Phone, Mail, Plus,
  X, ExternalLink, Calendar, UserX, Loader2
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import api from "@/services/api";
import { useDebounce } from "@/hooks/useDebounce";
import SlaBadge from "./SlaBadge";

const CATEGORY_ICONS = {
  incharge: UserCheck,
  headwarden: ShieldCheck,
  warden: Building2,
  students: Users,
  plumbing: Wrench,
  electrical: Zap,
  workshop: Hammer,
  cleaning: Sparkles,
  security: Shield,
  anti_ragging: Lock
};

const CATEGORY_COLORS = {
  incharge: "text-blue-600 bg-blue-500/10 border-blue-500/20",
  headwarden: "text-indigo-600 bg-indigo-500/10 border-indigo-500/20",
  warden: "text-sky-600 bg-sky-500/10 border-sky-500/20",
  students: "text-teal-600 bg-teal-500/10 border-teal-500/20",
  plumbing: "text-cyan-600 bg-cyan-500/10 border-cyan-500/20",
  electrical: "text-amber-600 bg-amber-500/10 border-amber-500/20",
  workshop: "text-orange-600 bg-orange-500/10 border-orange-500/20",
  cleaning: "text-emerald-600 bg-emerald-500/10 border-emerald-500/20",
  security: "text-blue-700 bg-blue-500/10 border-blue-500/20",
  anti_ragging: "text-red-600 bg-red-500/10 border-red-500/20"
};

export default function CategoryDetailView({
  categoryKey,
  onBack,
  onComplaintClick,
  onManageDepartment,
  onUserClick
}) {
  const [complaintStatusFilter, setComplaintStatusFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedSearch = useDebounce(searchQuery.trim(), 300);

  const IconComponent = CATEGORY_ICONS[categoryKey] || Building2;
  const colorTheme = CATEGORY_COLORS[categoryKey] || "text-primary bg-primary/10 border-primary/20";

  // Fetch category detail from backend
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["category-detail", categoryKey, complaintStatusFilter, debouncedSearch],
    queryFn: () => {
      let url = `/admin/operational-categories/${categoryKey}?status=${complaintStatusFilter}`;
      if (debouncedSearch) url += `&search=${encodeURIComponent(debouncedSearch)}`;
      return api.get(url).then((r) => r.data?.category || null);
    },
    enabled: Boolean(categoryKey)
  });

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center p-16 space-y-3">
        <Loader2 className="size-8 text-primary animate-spin" />
        <p className="text-sm font-medium text-muted-foreground">Loading category operational data and records…</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-2xl border border-dashed border-border bg-card p-12 text-center space-y-3">
        <Building2 className="size-10 text-muted-foreground/40 mx-auto" />
        <p className="text-sm font-semibold text-muted-foreground">Category record not found or inaccessible.</p>
        <Button variant="outline" size="sm" onClick={onBack} className="rounded-xl text-xs cursor-pointer">
          <ArrowLeft className="w-3.5 h-3.5 mr-1.5" /> Back to Control Center
        </Button>
      </div>
    );
  }

  const isMaintenanceDept = data.type === "MAINTENANCE_DEPT";
  const isAdminRole = data.type === "ADMIN_ROLE";
  const isStudents = data.type === "POPULATION";
  const isSecurity = data.type === "SECURITY_TEAM";
  const isAntiRagging = data.type === "CONFIDENTIAL_MODULE";

  const workloadSLA = data.workloadSLA || { pending: 0, inProgress: 0, resolved: 0, overdue: 0, totalAssigned: 0 };
  const complaints = data.complaints || [];
  const staffCapacity = data.staffCapacity || [];

  const filteredAccounts = (data.accounts || []).filter(acc => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return acc.name?.toLowerCase().includes(q) || acc.email?.toLowerCase().includes(q) || acc.designation?.toLowerCase().includes(q);
  });

  const filteredStudents = (data.students || []).filter(st => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return st.name?.toLowerCase().includes(q) || st.email?.toLowerCase().includes(q) || st.prn?.toLowerCase().includes(q) || String(st.doorNumber || "").toLowerCase().includes(q);
  });

  const filteredSecurityStaff = (data.staff || []).filter(s => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return s.name?.toLowerCase().includes(q) || s.email?.toLowerCase().includes(q) || s.designation?.toLowerCase().includes(q);
  });

  const filteredSecurityIncidents = (data.incidents || []).filter(inc => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return inc.title?.toLowerCase().includes(q) || inc.incidentNumber?.toLowerCase().includes(q) || inc.location?.toLowerCase().includes(q);
  });

  const filteredSquad = (data.squad || []).filter(sq => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return sq.name?.toLowerCase().includes(q) || sq.email?.toLowerCase().includes(q) || sq.designation?.toLowerCase().includes(q);
  });

  const filteredCases = (data.cases || []).filter(cs => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return cs.title?.toLowerCase().includes(q) || cs.referenceId?.toLowerCase().includes(q) || cs.caseNumber?.toLowerCase().includes(q) || cs.assignedOfficer?.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-6">
      {/* Top Navigation & Breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-border">
        <div className="flex items-center gap-3 min-w-0">
          <Button
            variant="outline"
            size="sm"
            onClick={onBack}
            className="cursor-pointer rounded-xl h-9 text-xs border-border bg-card hover:bg-muted shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5 mr-1.5" />
            Back to Control Center
          </Button>
          <div className="flex items-center gap-3 min-w-0">
            <div className={`p-2.5 rounded-2xl border shrink-0 ${colorTheme}`}>
              <IconComponent className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-foreground truncate">
                  {data.title}
                </h2>
                <Badge variant="outline" className="text-[10px] font-semibold uppercase border-border shrink-0">
                  {isMaintenanceDept ? "Maintenance Dept" : isAdminRole ? "Administrative Role" : isStudents ? "Population" : isSecurity ? "Security Unit" : "Confidential Cell"}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5 truncate">{data.subtitle}</p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isMaintenanceDept && data.department?.id && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onManageDepartment && onManageDepartment(data.department.id, "settings")}
              className="cursor-pointer rounded-xl h-8 text-xs border-border"
            >
              <Building2 className="w-3.5 h-3.5 mr-1.5" />
              Configure Access & SLA
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => refetch()}
            className="cursor-pointer rounded-xl h-8 text-xs text-muted-foreground hover:text-foreground"
          >
            <RefreshCw className="w-3.5 h-3.5 mr-1" />
            Refresh
          </Button>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* SECTION 1: MAINTENANCE DEPARTMENT (Plumber, Electrician, Workshop, Cleaning) */}
      {/* ========================================================================= */}
      {isMaintenanceDept && (
        <div className="space-y-6">
          {/* Dashboard Modules & Role Access Summary */}
          <div className="p-4 rounded-2xl border border-border bg-card shadow-soft flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-muted-foreground">Enabled Modules:</span>
              {(data.department?.modules || ["assigned_work", "work_history"]).map((m) => (
                <Badge key={m} variant="secondary" className="text-[10px] font-mono">{m}</Badge>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-muted-foreground">Allowed Roles:</span>
              {(data.department?.accessRoles || ["STAFF"]).map((r) => (
                <Badge key={r} variant="outline" className="text-[10px] font-semibold">{r}</Badge>
              ))}
            </div>
          </div>

          {/* Actionable Insights ("What Needs Attention & How") */}
          {Array.isArray(data.insights) && data.insights.length > 0 && (
            <div className="rounded-2xl border border-amber-300/70 dark:border-amber-900 bg-amber-50/40 dark:bg-amber-950/20 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                <span>Action Required ({data.insights.length})</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {data.insights.map((ins) => (
                  <div key={ins.code} className="p-3 rounded-xl border border-border bg-card flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className={`font-bold ${ins.severity === "critical" ? "text-red-600" : "text-amber-700 dark:text-amber-300"}`}>
                        {ins.title}
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-0.5">{ins.detail}</p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-[11px] rounded-lg shrink-0 cursor-pointer"
                      onClick={() => {
                        if (ins.actionType === "FILTER_OVERDUE") setComplaintStatusFilter("Overdue");
                        else if (ins.actionType === "FILTER_PENDING") setComplaintStatusFilter("Pending");
                        else if (ins.actionType === "SETTINGS" && onManageDepartment && data.department?.id) {
                          onManageDepartment(data.department.id, "settings");
                        }
                      }}
                    >
                      {ins.actionType === "FILTER_OVERDUE" ? "View Overdue" : ins.actionType === "FILTER_PENDING" ? "Assign Queue" : "Configure"}
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Department Workload & SLA Breakdown (Interactive click-to-filter counts) */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                  <Clock className="w-4 h-4 text-primary" />
                  Department Workload & SLA Breakdown
                </h3>
                <p className="text-xs text-muted-foreground">
                  Live tally of complaints for {data.title}. Select any card below to filter and inspect specific complaints.
                </p>
              </div>
              {complaintStatusFilter !== "all" && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setComplaintStatusFilter("all")}
                  className="text-xs text-primary hover:text-primary/80 h-7 rounded-lg cursor-pointer"
                >
                  <X className="w-3 h-3 mr-1" /> Clear Filter (Showing {complaintStatusFilter})
                </Button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {/* Pending */}
              <button
                type="button"
                onClick={() => setComplaintStatusFilter(complaintStatusFilter === "Pending" ? "all" : "Pending")}
                className={`p-4 rounded-2xl border text-left transition-all cursor-pointer ${complaintStatusFilter === "Pending"
                  ? "border-amber-500 bg-amber-500/10 ring-2 ring-amber-500/20 shadow-soft"
                  : "border-border bg-card hover:border-amber-400/50 hover:shadow-soft"
                  }`}
              >
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-medium">Pending</span>
                  <span className="text-[10px] text-amber-600 font-semibold">Filter</span>
                </div>
                <div className="text-2xl font-bold text-amber-600 mt-1">{workloadSLA.pending}</div>
                <span className="text-[11px] text-muted-foreground block mt-0.5 truncate">Awaiting assignment</span>
              </button>

              {/* In Progress */}
              <button
                type="button"
                onClick={() => setComplaintStatusFilter(complaintStatusFilter === "In Progress" ? "all" : "In Progress")}
                className={`p-4 rounded-2xl border text-left transition-all cursor-pointer ${complaintStatusFilter === "In Progress"
                  ? "border-primary bg-primary/10 ring-2 ring-primary/20 shadow-soft"
                  : "border-border bg-card hover:border-primary/50 hover:shadow-soft"
                  }`}
              >
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-medium">In Progress</span>
                  <span className="text-[10px] text-primary font-semibold">Filter</span>
                </div>
                <div className="text-2xl font-bold text-primary mt-1">{workloadSLA.inProgress}</div>
                <span className="text-[11px] text-muted-foreground block mt-0.5 truncate">Active investigation</span>
              </button>

              {/* Resolved */}
              <button
                type="button"
                onClick={() => setComplaintStatusFilter(complaintStatusFilter === "Resolved" ? "all" : "Resolved")}
                className={`p-4 rounded-2xl border text-left transition-all cursor-pointer ${complaintStatusFilter === "Resolved"
                  ? "border-emerald-500 bg-emerald-500/10 ring-2 ring-emerald-500/20 shadow-soft"
                  : "border-border bg-card hover:border-emerald-400/50 hover:shadow-soft"
                  }`}
              >
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-medium">Resolved</span>
                  <span className="text-[10px] text-emerald-600 font-semibold">Filter</span>
                </div>
                <div className="text-2xl font-bold text-emerald-600 mt-1">{workloadSLA.resolved}</div>
                <span className="text-[11px] text-muted-foreground block mt-0.5 truncate">Confirmed closed</span>
              </button>

              {/* Overdue */}
              <button
                type="button"
                onClick={() => setComplaintStatusFilter(complaintStatusFilter === "Overdue" ? "all" : "Overdue")}
                className={`p-4 rounded-2xl border text-left transition-all cursor-pointer ${complaintStatusFilter === "Overdue"
                  ? "border-red-500 bg-red-500/10 ring-2 ring-red-500/20 shadow-soft"
                  : "border-border bg-card hover:border-red-400/50 hover:shadow-soft"
                  }`}
              >
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-medium">Overdue</span>
                  <span className="text-[10px] text-red-600 font-semibold">Filter</span>
                </div>
                <div className={`text-2xl font-bold ${workloadSLA.overdue > 0 ? "text-red-600" : "text-muted-foreground"} mt-1`}>
                  {workloadSLA.overdue}
                </div>
                <span className="text-[11px] text-muted-foreground block mt-0.5 truncate">SLA breach / escalation</span>
              </button>

              {/* Total Assigned */}
              <button
                type="button"
                onClick={() => setComplaintStatusFilter("all")}
                className={`p-4 rounded-2xl border text-left transition-all cursor-pointer ${complaintStatusFilter === "all"
                  ? "border-foreground/30 bg-muted ring-2 ring-muted shadow-soft"
                  : "border-border bg-card hover:border-border-strong hover:shadow-soft"
                  }`}
              >
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-medium">Total</span>
                  <span className="text-[10px] text-muted-foreground font-semibold">All</span>
                </div>
                <div className="text-2xl font-bold text-foreground mt-1">{workloadSLA.totalAssigned}</div>
                <span className="text-[11px] text-muted-foreground block mt-0.5 truncate">All department records</span>
              </button>
            </div>
          </div>

          {/* Interactive Complaints Table (Filtered by clicked status) */}
          <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-soft">
            <div className="p-4 border-b border-border flex flex-wrap items-center justify-between gap-3 bg-muted/20">
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-bold text-foreground">
                  {complaintStatusFilter === "all" ? "All Complaints" : `${complaintStatusFilter} Complaints`} ({complaints.length})
                </h4>
                {complaintStatusFilter !== "all" && (
                  <Badge variant="outline" className="text-xs font-semibold border-border">
                    Filtered: {complaintStatusFilter}
                  </Badge>
                )}
              </div>
              <div className="relative w-64">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-muted-foreground" />
                <Input
                  placeholder="Search subject or room..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-8 h-8 text-xs rounded-xl border-border bg-background"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/40 text-muted-foreground uppercase tracking-wider font-semibold border-b border-border">
                  <tr>
                    <th className="p-3">Subject / Issue</th>
                    <th className="p-3">Resident</th>
                    <th className="p-3">Room</th>
                    <th className="p-3">Priority</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Assigned Staff</th>
                    <th className="p-3">Submitted</th>
                    <th className="p-3 text-right">SLA / Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {complaints.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-muted-foreground">
                        No complaints found under {complaintStatusFilter === "all" ? "this department" : `status "${complaintStatusFilter}"`}.
                      </td>
                    </tr>
                  ) : (
                    complaints.map((c) => (
                      <tr
                        key={c.id}
                        onClick={() => onComplaintClick && onComplaintClick(c.id)}
                        className="hover:bg-muted/50 cursor-pointer transition-colors group"
                      >
                        <td className="p-3">
                          <div className="font-semibold text-foreground group-hover:text-primary transition-colors max-w-xs truncate">
                            {c.title}
                          </div>
                          <div className="text-[10px] text-muted-foreground truncate">
                            {c.category}
                          </div>
                        </td>
                        <td className="p-3 text-muted-foreground">
                          <div className="font-medium text-foreground">{c.studentName}</div>
                          {c.studentPrn !== "N/A" && (
                            <div className="text-[10px] text-muted-foreground font-mono">{c.studentPrn}</div>
                          )}
                        </td>
                        <td className="p-3 font-medium text-foreground">Room {c.doorNumber}</td>
                        <td className="p-3">
                          <Badge
                            variant={
                              c.priority === "Urgent" ? "destructive" :
                                c.priority === "High" ? "warning" : "secondary"
                            }
                            className="text-[10px]"
                          >
                            {c.priority}
                          </Badge>
                        </td>
                        <td className="p-3">
                          <Badge
                            variant={
                              c.status === "Resolved" ? "success" :
                                c.status === "In Progress" ? "warning" : "default"
                            }
                            className="text-[10px]"
                          >
                            {c.status}
                          </Badge>
                        </td>
                        <td className="p-3">
                          {c.assignedEmployee !== "Unassigned" ? (
                            <span className="font-medium text-foreground">
                              {c.assignedEmployee}
                            </span>
                          ) : (
                            <span className="text-amber-600 font-semibold italic text-[11px]">
                              Unassigned
                            </span>
                          )}
                        </td>
                        <td className="p-3 text-muted-foreground font-mono text-[11px]">
                          {c.createdAt ? new Date(c.createdAt).toLocaleDateString() : "N/A"}
                        </td>
                        <td className="p-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <SlaBadge level={c.escalationLevel} status={c.status} createdAt={c.createdAt} />
                            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground group-hover:text-primary transition-colors" />
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Staff Capacity & Workload Balance Table (Specific to this department) */}
          <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-soft">
            <div className="p-4 border-b border-border flex items-center justify-between">
              <div>
                <h4 className="text-sm font-bold text-foreground flex items-center gap-2">
                  <Users className="w-4 h-4 text-emerald-600" />
                  Staff Capacity & Workload Balance — {data.title}
                </h4>
                <p className="text-xs text-muted-foreground">
                  Technicians allocated specifically to {data.title} with live assigned workload and availability status.
                </p>
              </div>
              <Badge variant="outline" className="text-xs font-semibold border-border">
                {staffCapacity.filter(s => s.isActive).length} Active Technicians
              </Badge>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/40 text-muted-foreground uppercase tracking-wider font-semibold border-b border-border">
                  <tr>
                    <th className="p-3">Staff Member</th>
                    <th className="p-3">Designation</th>
                    <th className="p-3 text-center">Active Workload</th>
                    <th className="p-3 text-center">Completed Work</th>
                    <th className="p-3 text-center">Availability</th>
                    <th className="p-3 text-right">Account Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {staffCapacity.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-muted-foreground">
                        No technicians currently allocated to this department.
                      </td>
                    </tr>
                  ) : (
                    staffCapacity.map((s) => (
                      <tr
                        key={s.id}
                        onClick={() => onUserClick && onUserClick(s.id)}
                        className="hover:bg-muted/50 cursor-pointer transition-colors"
                      >
                        <td className="p-3 font-medium text-foreground">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold">{s.name}</span>
                            {s.isSupervisor && (
                              <Badge variant="outline" className="text-[9px] bg-purple-500/10 text-purple-600 border-purple-300">
                                Supervisor
                              </Badge>
                            )}
                          </div>
                          <div className="text-[10px] text-muted-foreground font-mono">{s.email}</div>
                        </td>
                        <td className="p-3 text-muted-foreground">{s.designation}</td>
                        <td className="p-3 text-center">
                          <Badge variant={s.activeWorkload > 3 ? "critical" : s.activeWorkload > 0 ? "warning" : "secondary"}>
                            {s.activeWorkload} active jobs
                          </Badge>
                        </td>
                        <td className="p-3 text-center font-semibold text-emerald-600">
                          {s.completedWork} completed
                        </td>
                        <td className="p-3 text-center">
                          <span className={s.isAvailable ? "text-emerald-600 font-semibold" : "text-amber-600 font-semibold"}>
                            {s.isAvailable ? "Available" : "Unavailable"}
                          </span>
                        </td>
                        <td className="p-3 text-right">
                          <Badge variant={s.isActive ? "success" : "secondary"}>
                            {s.isActive ? "Active" : "Deactivated"}
                          </Badge>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* SECTION 2: ADMINISTRATIVE ROLE (Hostel Incharge, Head Warden, Warden) */}
      {/* ========================================================================= */}
      {isAdminRole && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-5 rounded-2xl border border-border bg-card shadow-soft">
              <span className="text-xs text-muted-foreground font-medium block">Active Accounts</span>
              <span className="text-3xl font-bold text-foreground mt-1 block">
                {data.metrics?.activeAccounts || 0}
              </span>
              <span className="text-xs text-emerald-600 font-medium mt-1 block">
                Operational status: Active & Authorized
              </span>
            </div>
            <div className="p-5 rounded-2xl border border-border bg-card shadow-soft">
              <span className="text-xs text-muted-foreground font-medium block">Total Registered Accounts</span>
              <span className="text-3xl font-bold text-foreground mt-1 block">
                {data.metrics?.totalAccounts || 0}
              </span>
              <span className="text-xs text-muted-foreground mt-1 block">
                Including active and provisioned accounts
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-soft">
            <div className="p-4 border-b border-border flex flex-wrap items-center justify-between gap-3 bg-muted/20">
              <div>
                <h4 className="text-sm font-bold text-foreground">
                  {data.title} Account Roster ({filteredAccounts.length})
                </h4>
                <p className="text-xs text-muted-foreground">
                  Administrators with {data.title} credentials and operational privileges.
                </p>
              </div>
              <div className="relative w-64">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-muted-foreground" />
                <Input
                  placeholder="Search name, email, role..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-8 h-8 text-xs rounded-xl border-border bg-background"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/40 text-muted-foreground uppercase tracking-wider font-semibold border-b border-border">
                  <tr>
                    <th className="p-3">Name</th>
                    <th className="p-3">Email Address</th>
                    <th className="p-3">Phone</th>
                    <th className="p-3">Designation</th>
                    <th className="p-3">Status</th>
                    <th className="p-3 text-right">Created Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredAccounts.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-muted-foreground">
                        No accounts registered or matching search.
                      </td>
                    </tr>
                  ) : (
                    filteredAccounts.map((acc) => (
                      <tr
                        key={acc.id}
                        onClick={() => onUserClick && onUserClick(acc.id)}
                        className="hover:bg-muted/50 cursor-pointer transition-colors"
                      >
                        <td className="p-3 font-bold text-foreground flex items-center gap-2">
                          <IconComponent className="w-4 h-4 text-primary" />
                          <span>{acc.name}</span>
                        </td>
                        <td className="p-3 font-mono text-muted-foreground">{acc.email}</td>
                        <td className="p-3 text-muted-foreground">{acc.phoneNumber}</td>
                        <td className="p-3 font-medium text-foreground">{acc.designation}</td>
                        <td className="p-3">
                          <Badge variant={acc.isActive ? "success" : "secondary"}>
                            {acc.isActive ? "Active" : "Deactivated"}
                          </Badge>
                        </td>
                        <td className="p-3 text-right text-muted-foreground font-mono text-[11px]">
                          {acc.createdAt ? new Date(acc.createdAt).toLocaleDateString() : "N/A"}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* SECTION 3: STUDENTS POPULATION */}
      {/* ========================================================================= */}
      {isStudents && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-5 rounded-2xl border border-border bg-card shadow-soft">
              <span className="text-xs text-muted-foreground font-medium block">Total Students</span>
              <span className="text-2xl font-bold text-foreground mt-1 block">
                {data.metrics?.totalStudents || 0}
              </span>
              <span className="text-[11px] text-muted-foreground">Institutional accounts</span>
            </div>
            <div className="p-5 rounded-2xl border border-border bg-card shadow-soft">
              <span className="text-xs text-muted-foreground font-medium block">Approved Residents</span>
              <span className="text-2xl font-bold text-emerald-600 mt-1 block">
                {data.metrics?.activeResidents || 0}
              </span>
              <span className="text-[11px] text-muted-foreground">Verified on hostel roster</span>
            </div>
            <div className="p-5 rounded-2xl border border-border bg-card shadow-soft">
              <span className="text-xs text-muted-foreground font-medium block">Occupied Rooms</span>
              <span className="text-2xl font-bold text-primary mt-1 block">
                {data.metrics?.occupiedRooms || 0} / 77
              </span>
              <span className="text-[11px] text-muted-foreground">Total room capacity</span>
            </div>
            <div className="p-5 rounded-2xl border border-border bg-card shadow-soft">
              <span className="text-xs text-muted-foreground font-medium block">Bed Capacity</span>
              <span className="text-2xl font-bold text-indigo-600 mt-1 block">
                154 Beds
              </span>
              <span className="text-[11px] text-muted-foreground">Per-room capacity set in Rooms &amp; Layout</span>
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-soft">
            <div className="p-4 border-b border-border flex flex-wrap items-center justify-between gap-3 bg-muted/20">
              <div>
                <h4 className="text-sm font-bold text-foreground">
                  Student Residents List (Sample Roster) ({filteredStudents.length})
                </h4>
                <p className="text-xs text-muted-foreground">
                  Registered students, PRN allocations, and room assignments.
                </p>
              </div>
              <div className="relative w-64">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-muted-foreground" />
                <Input
                  placeholder="Search student, PRN, room..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-8 h-8 text-xs rounded-xl border-border bg-background"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/40 text-muted-foreground uppercase tracking-wider font-semibold border-b border-border">
                  <tr>
                    <th className="p-3">Student Name</th>
                    <th className="p-3">Email Address</th>
                    <th className="p-3">PRN</th>
                    <th className="p-3">Room</th>
                    <th className="p-3">Branch & Year</th>
                    <th className="p-3 text-right">Mobile</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredStudents.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-muted-foreground">
                        No student resident records found or matching search.
                      </td>
                    </tr>
                  ) : (
                    filteredStudents.map((st) => (
                      <tr
                        key={st.id}
                        onClick={() => onUserClick && onUserClick(st.id)}
                        className="hover:bg-muted/50 cursor-pointer transition-colors"
                      >
                        <td className="p-3 font-bold text-foreground">{st.name}</td>
                        <td className="p-3 font-mono text-muted-foreground">{st.email}</td>
                        <td className="p-3 font-mono font-semibold text-primary">{st.prn}</td>
                        <td className="p-3 font-medium text-foreground">Room {st.doorNumber}</td>
                        <td className="p-3 text-muted-foreground">{st.branch} · {st.year}</td>
                        <td className="p-3 text-right text-muted-foreground font-mono text-[11px]">{st.mobileNumber}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* SECTION 4: SECURITY */}
      {/* ========================================================================= */}
      {isSecurity && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-5 rounded-2xl border border-border bg-card shadow-soft">
              <span className="text-xs text-muted-foreground font-medium block">Active Security Personnel</span>
              <span className="text-2xl font-bold text-foreground mt-1 block">
                {data.metrics?.activeStaff || 0}
              </span>
              <span className="text-[11px] text-emerald-600">On active duty</span>
            </div>
            <div className="p-5 rounded-2xl border border-border bg-card shadow-soft">
              <span className="text-xs text-muted-foreground font-medium block">Open Security Alerts</span>
              <span className={`text-2xl font-bold ${(data.metrics?.securityAlerts || 0) > 0 ? "text-amber-600" : "text-muted-foreground"} mt-1 block`}>
                {data.metrics?.securityAlerts || 0}
              </span>
              <span className="text-[11px] text-muted-foreground">Checkpoint / unauthorized access</span>
            </div>
            <div className="p-5 rounded-2xl border border-border bg-card shadow-soft">
              <span className="text-xs text-muted-foreground font-medium block">Total Incident Records</span>
              <span className="text-2xl font-bold text-primary mt-1 block">
                {data.metrics?.totalIncidents || 0}
              </span>
              <span className="text-[11px] text-muted-foreground">Historical security logs</span>
            </div>
          </div>

          {/* Security Incidents Table */}
          <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-soft">
            <div className="p-4 border-b border-border flex flex-wrap items-center justify-between gap-3 bg-muted/20">
              <div>
                <h4 className="text-sm font-bold text-foreground">
                  Campus Security Alerts & Incidents ({filteredSecurityIncidents.length})
                </h4>
                <p className="text-xs text-muted-foreground">Real-time gate and perimeter alerts.</p>
              </div>
              <div className="relative w-64">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-muted-foreground" />
                <Input
                  placeholder="Search incident, location..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-8 h-8 text-xs rounded-xl border-border bg-background"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/40 text-muted-foreground uppercase tracking-wider font-semibold border-b border-border">
                  <tr>
                    <th className="p-3">Incident Number</th>
                    <th className="p-3">Title / Description</th>
                    <th className="p-3">Location</th>
                    <th className="p-3">Severity</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Assigned Officer</th>
                    <th className="p-3 text-right">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredSecurityIncidents.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-muted-foreground">
                        No security incidents reported or matching search.
                      </td>
                    </tr>
                  ) : (
                    filteredSecurityIncidents.map((inc) => (
                      <tr key={inc.id} className="hover:bg-muted/50 transition-colors">
                        <td className="p-3 font-mono font-bold text-primary">{inc.incidentNumber}</td>
                        <td className="p-3 font-medium text-foreground">{inc.title}</td>
                        <td className="p-3 text-muted-foreground">{inc.location}</td>
                        <td className="p-3">
                          <Badge variant={inc.severity === "HIGH" ? "destructive" : "warning"} className="text-[10px]">
                            {inc.severity}
                          </Badge>
                        </td>
                        <td className="p-3">
                          <Badge variant="outline" className="text-[10px] border-border">{inc.status}</Badge>
                        </td>
                        <td className="p-3 text-foreground">{inc.assignedTo}</td>
                        <td className="p-3 text-right text-muted-foreground font-mono text-[11px]">
                          {inc.createdAt ? new Date(inc.createdAt).toLocaleDateString() : "N/A"}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Security Personnel Roster Table */}
          <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-soft">
            <div className="p-4 border-b border-border flex flex-wrap items-center justify-between gap-3 bg-muted/20">
              <div>
                <h4 className="text-sm font-bold text-foreground flex items-center gap-2">
                  <Shield className="w-4 h-4 text-blue-600" />
                  Security Personnel Roster ({filteredSecurityStaff.length})
                </h4>
                <p className="text-xs text-muted-foreground">Active security officers, campus guards, and checkpoint gatekeepers.</p>
              </div>
              <Badge variant="outline" className="text-xs font-semibold border-border">
                {filteredSecurityStaff.filter(s => s.isActive).length} Active Officers
              </Badge>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/40 text-muted-foreground uppercase tracking-wider font-semibold border-b border-border">
                  <tr>
                    <th className="p-3">Officer Name</th>
                    <th className="p-3">Email Address</th>
                    <th className="p-3">Phone</th>
                    <th className="p-3">Designation</th>
                    <th className="p-3 text-center">Duty Availability</th>
                    <th className="p-3 text-right">Account Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredSecurityStaff.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-muted-foreground">
                        No security personnel found matching search filter.
                      </td>
                    </tr>
                  ) : (
                    filteredSecurityStaff.map((s) => (
                      <tr
                        key={s.id}
                        onClick={() => onUserClick && onUserClick(s.id)}
                        className="hover:bg-muted/50 cursor-pointer transition-colors"
                      >
                        <td className="p-3 font-bold text-foreground flex items-center gap-2">
                          <Shield className="w-3.5 h-3.5 text-blue-600" />
                          <span>{s.name}</span>
                        </td>
                        <td className="p-3 font-mono text-muted-foreground">{s.email}</td>
                        <td className="p-3 text-muted-foreground">{s.phoneNumber}</td>
                        <td className="p-3 font-medium text-foreground">{s.designation}</td>
                        <td className="p-3 text-center">
                          <span className={s.isAvailable ? "text-emerald-600 font-semibold" : "text-amber-600 font-semibold"}>
                            {s.isAvailable ? "On Duty / Available" : "Off Duty"}
                          </span>
                        </td>
                        <td className="p-3 text-right">
                          <Badge variant={s.isActive ? "success" : "secondary"}>
                            {s.isActive ? "Active" : "Deactivated"}
                          </Badge>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* SECTION 5: ANTI-RAGGING (Strictly Confidential Clearance) */}
      {/* ========================================================================= */}
      {isAntiRagging && (
        <div className="space-y-6">
          <div className="p-5 rounded-2xl border border-red-200 dark:border-red-950/60 bg-red-50/50 dark:bg-red-950/20 flex flex-wrap items-center justify-between gap-3 shadow-soft">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-sm font-bold text-red-800 dark:text-red-300">
                  Strictly Confidential Anti-Ragging Cell
                </h4>
                <p className="text-xs text-muted-foreground">
                  Main System Administrator clearance verified. All case records, evidence attachments and investigation proceedings are strictly audit-logged.
                </p>
              </div>
            </div>
            <Badge variant="destructive" className="text-xs font-bold">
              {data.metrics?.caseCount || 0} Protected Cases
            </Badge>
          </div>

          <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-soft">
            <div className="p-4 border-b border-border flex flex-wrap items-center justify-between gap-3 bg-muted/20">
              <div>
                <h4 className="text-sm font-bold text-foreground">
                  Confidential Anti-Ragging Case Registry ({filteredCases.length})
                </h4>
                <p className="text-xs text-muted-foreground">
                  Confidential incident hearings and administrative records.
                </p>
              </div>
              <div className="relative w-64">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-muted-foreground" />
                <Input
                  placeholder="Search case, officer, title..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-8 h-8 text-xs rounded-xl border-border bg-background"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/40 text-muted-foreground uppercase tracking-wider font-semibold border-b border-border">
                  <tr>
                    <th className="p-3">Case Number</th>
                    <th className="p-3">Investigation Heading</th>
                    <th className="p-3">Severity</th>
                    <th className="p-3">Case Status</th>
                    <th className="p-3">Assigned Officer</th>
                    <th className="p-3 text-right">Registered</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredCases.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-muted-foreground">
                        No confidential anti-ragging cases registered or matching search.
                      </td>
                    </tr>
                  ) : (
                    filteredCases.map((cs) => (
                      <tr key={cs.id} className="hover:bg-red-500/5 transition-colors">
                        <td className="p-3 font-mono font-bold text-red-600">{cs.referenceId || cs.caseNumber}</td>
                        <td className="p-3 font-semibold text-foreground">{cs.title}</td>
                        <td className="p-3">
                          <Badge variant="destructive" className="text-[10px]">{cs.severity}</Badge>
                        </td>
                        <td className="p-3">
                          <Badge variant="outline" className="text-[10px] font-semibold border-border">{cs.status}</Badge>
                        </td>
                        <td className="p-3 text-foreground">{cs.assignedOfficer}</td>
                        <td className="p-3 text-right text-muted-foreground font-mono text-[11px]">
                          {cs.createdAt ? new Date(cs.createdAt).toLocaleDateString() : "N/A"}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Anti-Ragging Committee Roster */}
          <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-soft">
            <div className="p-4 border-b border-border flex flex-wrap items-center justify-between gap-3 bg-muted/20">
              <div>
                <h4 className="text-sm font-bold text-foreground flex items-center gap-2">
                  <Lock className="w-4 h-4 text-red-600" />
                  Anti-Ragging Investigation Squad & Committee ({filteredSquad.length})
                </h4>
                <p className="text-xs text-muted-foreground">Authorized committee heads, faculty investigating officers, and squad personnel.</p>
              </div>
              <Badge variant="outline" className="text-xs font-semibold border-border">
                {filteredSquad.filter(s => s.isActive).length} Active Squad Members
              </Badge>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/40 text-muted-foreground uppercase tracking-wider font-semibold border-b border-border">
                  <tr>
                    <th className="p-3">Committee Member</th>
                    <th className="p-3">Official Email</th>
                    <th className="p-3">Contact Phone</th>
                    <th className="p-3">Role / Designation</th>
                    <th className="p-3 text-right">Clearance Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredSquad.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-muted-foreground">
                        No anti-ragging squad members found matching search filter.
                      </td>
                    </tr>
                  ) : (
                    filteredSquad.map((s) => (
                      <tr
                        key={s.id}
                        onClick={() => onUserClick && onUserClick(s.id)}
                        className="hover:bg-red-500/5 cursor-pointer transition-colors"
                      >
                        <td className="p-3 font-bold text-foreground flex items-center gap-2">
                          <Lock className="w-3.5 h-3.5 text-red-600" />
                          <span>{s.name}</span>
                        </td>
                        <td className="p-3 font-mono text-muted-foreground">{s.email}</td>
                        <td className="p-3 text-muted-foreground">{s.phoneNumber || "Confidential"}</td>
                        <td className="p-3 font-medium text-foreground">{s.designation}</td>
                        <td className="p-3 text-right">
                          <Badge variant={s.isActive ? "success" : "secondary"}>
                            {s.isActive ? "Authorized & Active" : "Revoked"}
                          </Badge>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
