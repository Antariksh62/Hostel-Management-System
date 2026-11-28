import React, { useContext, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  BarChart3,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  ExternalLink,
  Eye,
  Filter,
  History,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  User,
  UserCheck,
  Users,
  Wrench,
  X
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { AuthContext } from "@/context/AuthContext";
import api from "@/services/api";

const CATEGORIES_GENERAL = ["Electrical", "Plumbing", "Furniture", "Cleanliness", "Other"];

export default function StaffPerformanceAnalytics() {
  const { user } = useContext(AuthContext);
  const isWarden = user?.role === "WARDEN";

  // Filter state
  const [selectedCategory, setSelectedCategory] = useState("ALL");
  const [selectedFloor, setSelectedFloor] = useState("ALL");
  const [selectedStatus, setSelectedStatus] = useState("ALL");
  const [selectedOutcome, setSelectedOutcome] = useState("ALL");
  const [searchStaff, setSearchStaff] = useState("");
  const [dateRange, setDateRange] = useState("ALL"); // ALL | 7D | 30D | CUSTOM
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");

  // Drilldown state
  const [selectedStaff, setSelectedStaff] = useState(null);
  const [selectedComplaintId, setSelectedComplaintId] = useState(null);

  // Sorting state (Screenshot 4 requirement)
  const [sortField, setSortField] = useState("assignedCount");
  const [sortDirection, setSortDirection] = useState("desc");

  // Metric Drilldown state for interactive KPI cards and headers (Screenshot 4)
  const [metricModal, setMetricModal] = useState(null); // { open, metricKey, title, description, count, outcomeFilter, statusFilter }
  const [metricSearch, setMetricSearch] = useState("");
  const [metricCategory, setMetricCategory] = useState("ALL");
  const [metricPage, setMetricPage] = useState(1);

  // Compute date params
  const dateParams = useMemo(() => {
    const p = {};
    const now = new Date();
    if (dateRange === "7D") {
      const d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      p.startDate = d.toISOString();
    } else if (dateRange === "30D") {
      const d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      p.startDate = d.toISOString();
    } else if (dateRange === "CUSTOM") {
      if (customStart) p.startDate = new Date(customStart).toISOString();
      if (customEnd) p.endDate = new Date(customEnd).toISOString();
    }
    return p;
  }, [dateRange, customStart, customEnd]);

  // Query overview KPI metrics
  const { data: overviewData, isLoading: isOverviewLoading, refetch: refetchOverview } = useQuery({
    queryKey: ["staff-analytics-overview", selectedCategory, selectedFloor, selectedStatus, selectedOutcome, dateParams],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedCategory !== "ALL") params.append("category", selectedCategory);
      if (selectedFloor !== "ALL") params.append("floor", selectedFloor);
      if (selectedStatus !== "ALL") params.append("status", selectedStatus);
      if (selectedOutcome !== "ALL") params.append("outcome", selectedOutcome);
      if (dateParams.startDate) params.append("startDate", dateParams.startDate);
      if (dateParams.endDate) params.append("endDate", dateParams.endDate);
      return api.get(`/staff-analytics/overview?${params.toString()}`).then((r) => r.data);
    },
  });

  // Query staff breakdown table
  const { data: staffTableData, isLoading: isTableLoading, refetch: refetchTable } = useQuery({
    queryKey: ["staff-analytics-table", selectedCategory, selectedFloor, selectedStatus, dateParams],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedCategory !== "ALL") params.append("category", selectedCategory);
      if (selectedFloor !== "ALL") params.append("floor", selectedFloor);
      if (selectedStatus !== "ALL") params.append("status", selectedStatus);
      if (dateParams.startDate) params.append("startDate", dateParams.startDate);
      if (dateParams.endDate) params.append("endDate", dateParams.endDate);
      return api.get(`/staff-analytics/staff-table?${params.toString()}`).then((r) => r.data);
    },
  });

  // Query drilldown complaints when a staff member is selected
  const { data: drilldownData, isLoading: isDrilldownLoading } = useQuery({
    queryKey: ["staff-drilldown", selectedStaff?.staffId, selectedCategory, selectedFloor, dateParams],
    queryFn: () => {
      const params = new URLSearchParams();
      if (selectedCategory !== "ALL") params.append("category", selectedCategory);
      if (selectedFloor !== "ALL") params.append("floor", selectedFloor);
      if (dateParams.startDate) params.append("startDate", dateParams.startDate);
      if (dateParams.endDate) params.append("endDate", dateParams.endDate);
      return api.get(`/staff-analytics/staff/${selectedStaff.staffId}/complaints?${params.toString()}`).then((r) => r.data);
    },
    enabled: Boolean(selectedStaff),
  });

  // Query single complaint timeline
  const { data: timelineData, isLoading: isTimelineLoading } = useQuery({
    queryKey: ["complaint-timeline", selectedComplaintId],
    queryFn: () => api.get(`/staff-analytics/complaint/${selectedComplaintId}/timeline`).then((r) => r.data),
    enabled: Boolean(selectedComplaintId),
  });

  // Query complaints for whole-hostel metric drilldown (Screenshot 4)
  const { data: metricComplaintsData = [], isLoading: isMetricComplaintsLoading } = useQuery({
    queryKey: [
      "metric-complaints-drilldown",
      metricModal?.metricKey,
      metricModal?.outcomeFilter,
      metricModal?.statusFilter,
      dateParams
    ],
    queryFn: () => {
      const params = new URLSearchParams();
      if (metricModal?.outcomeFilter && metricModal.outcomeFilter !== "ALL") {
        params.append("outcome", metricModal.outcomeFilter);
      }
      if (metricModal?.statusFilter && metricModal.statusFilter !== "ALL") {
        params.append("status", metricModal.statusFilter);
      }
      if (dateParams.startDate) params.append("startDate", dateParams.startDate);
      if (dateParams.endDate) params.append("endDate", dateParams.endDate);
      return api
        .get(`/staff-analytics/staff/ALL/complaints?${params.toString()}`)
        .then((r) => r.data?.complaints || [])
        .catch(() => []);
    },
    enabled: Boolean(metricModal?.open)
  });

  const overview = overviewData?.overview || {};
  const staffList = staffTableData?.staff || [];

  // Filter staff table by name/role search
  const filteredStaff = useMemo(() => {
    if (!searchStaff.trim()) return staffList;
    const q = searchStaff.toLowerCase();
    return staffList.filter(
      (s) => s.name?.toLowerCase().includes(q) || s.staffRole?.toLowerCase().includes(q) || s.email?.toLowerCase().includes(q)
    );
  }, [staffList, searchStaff]);

  // Sort staff table by active column
  const sortedStaff = useMemo(() => {
    return [...filteredStaff].sort((a, b) => {
      let valA = a[sortField];
      let valB = b[sortField];
      if (typeof valA === "string") {
        return sortDirection === "asc"
          ? (valA || "").localeCompare(valB || "")
          : (valB || "").localeCompare(valA || "");
      }
      valA = Number(valA) || 0;
      valB = Number(valB) || 0;
      return sortDirection === "asc" ? valA - valB : valB - valA;
    });
  }, [filteredStaff, sortField, sortDirection]);

  const handleSort = (field) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDirection("desc");
    }
  };

  const handleOpenMetricDrilldown = (metricKey, title, description, count, outcomeFilter = "ALL", statusFilter = "ALL") => {
    setMetricModal({
      open: true,
      metricKey,
      title,
      description,
      count,
      outcomeFilter,
      statusFilter
    });
    setMetricSearch("");
    setMetricCategory("ALL");
    setMetricPage(1);
  };

  return (
    <div className="space-y-6">
      {/* 1. Header with Refresh & Context */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-border bg-card p-5 shadow-xs">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
              <BarChart3 className="size-5 text-primary" />
              Staff Performance & Resolution Analytics
            </h2>
            <Badge variant="outline" className="text-[10px] font-mono border-primary/30 text-primary">
              Persisted Lifecycle Audit
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Tracks first-attempt resolution outcomes, student confirmations, reopens, and workload attribution.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-center">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              refetchOverview();
              refetchTable();
            }}
            className="flex items-center gap-1.5 text-xs cursor-pointer"
          >
            <RefreshCw className="size-3.5" />
            Refresh
          </Button>
        </div>
      </div>

      {/* 2. Filter Bar */}
      <div className="rounded-xl border border-border bg-card p-4 space-y-3 shadow-xs">
        <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
          <Filter className="size-3.5 text-primary" />
          <span>Operational Filters</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {/* Date Range */}
          <div>
            <label className="text-[11px] text-muted-foreground font-medium block mb-1">Time Horizon</label>
            <select
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value)}
              className="w-full text-xs rounded-md border border-border bg-background px-2.5 py-1.5 text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="ALL">All Time</option>
              <option value="7D">Past 7 Days</option>
              <option value="30D">Past 30 Days</option>
              <option value="CUSTOM">Custom Range</option>
            </select>
          </div>

          {/* Category Filter (Wi-Fi strictly excluded for Warden) */}
          <div>
            <label className="text-[11px] text-muted-foreground font-medium block mb-1">Category</label>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="w-full text-xs rounded-md border border-border bg-background px-2.5 py-1.5 text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="ALL">All Categories</option>
              {CATEGORIES_GENERAL.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>

          {/* Floor Filter */}
          <div>
            <label className="text-[11px] text-muted-foreground font-medium block mb-1">Floor</label>
            <select
              value={selectedFloor}
              onChange={(e) => setSelectedFloor(e.target.value)}
              className="w-full text-xs rounded-md border border-border bg-background px-2.5 py-1.5 text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="ALL">All Floors</option>
              <option value="1">Floor 1 (101–117)</option>
              <option value="2">Floor 2 (201–217)</option>
              <option value="3">Floor 3 (301–317)</option>
              <option value="4">Floor 4 (401–417)</option>
              <option value="5">Floor 5 (501–509)</option>
            </select>
          </div>

          {/* Outcome Filter */}
          <div>
            <label className="text-[11px] text-muted-foreground font-medium block mb-1">First-Attempt Outcome</label>
            <select
              value={selectedOutcome}
              onChange={(e) => setSelectedOutcome(e.target.value)}
              className="w-full text-xs rounded-md border border-border bg-background px-2.5 py-1.5 text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="ALL">All Outcomes</option>
              <option value="FIRST_ATTEMPT_SUCCESS">First-Attempt Success</option>
              <option value="NOT_SOLVED_FIRST_TRY">Not Solved on First Try</option>
              <option value="AWAITING_CONFIRMATION">Awaiting Confirmation</option>
              <option value="PENDING">Pending First Attempt</option>
              <option value="UNKNOWN">Historical / Unknown (Legacy)</option>
            </select>
          </div>

          {/* Status Filter */}
          <div>
            <label className="text-[11px] text-muted-foreground font-medium block mb-1">Current Status</label>
            <select
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              className="w-full text-xs rounded-md border border-border bg-background px-2.5 py-1.5 text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="ALL">All Statuses</option>
              <option value="Pending">Pending</option>
              <option value="In Progress">In Progress</option>
              <option value="Resolved">Resolved</option>
              <option value="Reopened">Reopened</option>
            </select>
          </div>

          {/* Search Staff */}
          <div>
            <label className="text-[11px] text-muted-foreground font-medium block mb-1">Search Staff</label>
            <div className="relative">
              <Search className="size-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
              <input
                type="text"
                placeholder="Name or role..."
                value={searchStaff}
                onChange={(e) => setSearchStaff(e.target.value)}
                className="w-full text-xs rounded-md border border-border bg-background pl-8 pr-2.5 py-1.5 text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
          </div>
        </div>

        {dateRange === "CUSTOM" && (
          <div className="flex items-center gap-3 pt-2 border-t border-border/60">
            <span className="text-xs text-muted-foreground">From:</span>
            <input
              type="date"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              className="text-xs rounded-md border border-border bg-background px-2 py-1 text-foreground"
            />
            <span className="text-xs text-muted-foreground">To:</span>
            <input
              type="date"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              className="text-xs rounded-md border border-border bg-background px-2 py-1 text-foreground"
            />
          </div>
        )}
      </div>

      {/* 3. Summary KPI Cards */}
      {isOverviewLoading ? (
        <div className="flex justify-center py-12 text-muted-foreground">
          <Loader2 className="size-6 animate-spin" />
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3 sm:gap-4">
          {/* Card 1: Unique Complaints Handled */}
          <button
            type="button"
            onClick={() => {
              handleSort("assignedCount");
              handleOpenMetricDrilldown("individual_complaints", "Individual Complaints Handled", "All maintenance work orders distributed across campus staff.", overview.uniqueIndividualComplaintsHandled ?? overview.totalHandled ?? 0);
            }}
            className="rounded-xl border border-border bg-card p-3.5 shadow-xs text-left hover:border-primary/50 hover:shadow-soft transition-all cursor-pointer group"
          >
            <span className="text-xs text-muted-foreground font-medium group-hover:text-primary transition-colors flex items-center justify-between">
              Complaints
              <ExternalLink className="size-3 opacity-0 group-hover:opacity-100 transition-opacity" />
            </span>
            <p className="text-2xl font-bold text-foreground mt-1 font-mono">{overview.uniqueIndividualComplaintsHandled ?? overview.totalHandled ?? 0}</p>
            <p className="text-[10px] text-muted-foreground mt-0.5 truncate">{overview.uniqueRoomIssuesHandled || 0} room-level issues</p>
          </button>

          {/* Card 2: Unique Room-Level Issues Handled */}
          <button
            type="button"
            onClick={() => {
              handleSort("assignedCount");
              handleOpenMetricDrilldown("room_issues", "Room-Level Issues", "Clustered room issues requiring maintenance resolution.", overview.uniqueRoomIssuesHandled ?? 0);
            }}
            className="rounded-xl border border-border bg-card p-3.5 shadow-xs text-left hover:border-primary/50 hover:shadow-soft transition-all cursor-pointer group"
          >
            <span className="text-xs text-muted-foreground font-medium group-hover:text-primary transition-colors flex items-center justify-between">
              Room Issues
              <ExternalLink className="size-3 opacity-0 group-hover:opacity-100 transition-opacity" />
            </span>
            <p className="text-2xl font-bold text-foreground mt-1 font-mono">{overview.uniqueRoomIssuesHandled ?? 0}</p>
            <p className="text-[10px] text-muted-foreground mt-0.5 truncate">{overview.roomIssuesResolvedCount || 0} resolved</p>
          </button>

          {/* Card 3: First-Attempt Success */}
          <button
            type="button"
            onClick={() => {
              handleSort("firstAttemptSuccessCount");
              handleOpenMetricDrilldown("1st_try_success", "First-Attempt Success Complaints", "Complaints successfully resolved on the first intervention attempt without subsequent reopens.", overview.firstAttemptSuccessCount || 0, "FIRST_ATTEMPT_SUCCESS");
            }}
            className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-3.5 shadow-xs text-left hover:border-emerald-500 hover:shadow-soft transition-all cursor-pointer group"
          >
            <span className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold flex items-center justify-between gap-1">
              <span className="flex items-center gap-1">
                <CheckCircle2 className="size-3.5" />
                1st Try Success
              </span>
              <ExternalLink className="size-3 opacity-0 group-hover:opacity-100 transition-opacity" />
            </span>
            <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1 font-mono">
              {overview.firstAttemptSuccessCount || 0}
            </p>
            <p className="text-[10px] text-emerald-600/80 dark:text-emerald-400/80 mt-0.5 truncate">
              {overview.firstAttemptSuccessRate || 0}% decided rate
            </p>
          </button>

          {/* Card 4: Not Solved on First Try */}
          <button
            type="button"
            onClick={() => {
              handleSort("notSolvedFirstTryCount");
              handleOpenMetricDrilldown("not_solved_1st_try", "Not Solved on First Try", "Complaints requiring repeat visits or reassignment after the initial attempt.", overview.notSolvedFirstTryCount || 0, "NOT_SOLVED_FIRST_TRY");
            }}
            className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3.5 shadow-xs text-left hover:border-amber-500 hover:shadow-soft transition-all cursor-pointer group"
          >
            <span className="text-xs text-amber-700 dark:text-amber-400 font-semibold flex items-center justify-between gap-1">
              <span className="flex items-center gap-1">
                <RotateCcw className="size-3.5" />
                Not Solved 1st
              </span>
              <ExternalLink className="size-3 opacity-0 group-hover:opacity-100 transition-opacity" />
            </span>
            <p className="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1 font-mono">
              {overview.notSolvedFirstTryCount || 0}
            </p>
            <p className="text-[10px] text-amber-600/80 dark:text-amber-400/80 mt-0.5 truncate">
              Repeat work needed
            </p>
          </button>

          {/* Card 5: Subsequent Attempts */}
          <button
            type="button"
            onClick={() => {
              handleSort("notSolvedFirstTryCount");
              handleOpenMetricDrilldown("subsequent_attempts", "Subsequent Resolution Attempts", "Interventions performed beyond the initial repair attempt.", overview.subsequentResolutionAttempts || 0);
            }}
            className="rounded-xl border border-border bg-card p-3.5 shadow-xs text-left hover:border-primary/50 hover:shadow-soft transition-all cursor-pointer group"
          >
            <span className="text-xs text-muted-foreground font-medium flex items-center justify-between gap-1 group-hover:text-primary transition-colors">
              <span className="flex items-center gap-1">
                <Layers className="size-3.5" />
                Attempts
              </span>
              <ExternalLink className="size-3 opacity-0 group-hover:opacity-100 transition-opacity" />
            </span>
            <p className="text-2xl font-bold text-foreground mt-1 font-mono">{overview.subsequentResolutionAttempts || 0}</p>
            <p className="text-[10px] text-muted-foreground mt-0.5 truncate">Beyond initial try</p>
          </button>

          {/* Card 6: Reopened Issues */}
          <button
            type="button"
            onClick={() => {
              handleSort("reopenedCount");
              handleOpenMetricDrilldown("reopened_issues", "Reopened Issues & Complaints", "Resolved complaints subsequently reopened by resident students.", overview.reopenedIssuesCount ?? overview.reopenedComplaintsCount ?? 0, "ALL", "Reopened");
            }}
            className="rounded-xl border border-rose-500/40 bg-rose-500/5 p-3.5 shadow-xs text-left hover:border-rose-500 hover:shadow-soft transition-all cursor-pointer group"
          >
            <span className="text-xs text-rose-700 dark:text-rose-400 font-semibold flex items-center justify-between gap-1">
              <span className="flex items-center gap-1">
                <AlertCircle className="size-3.5" />
                Reopened
              </span>
              <ExternalLink className="size-3 opacity-0 group-hover:opacity-100 transition-opacity" />
            </span>
            <p className="text-2xl font-bold text-rose-600 dark:text-rose-400 mt-1 font-mono">
              {overview.reopenedIssuesCount ?? overview.reopenedComplaintsCount ?? 0}
            </p>
            <p className="text-[10px] text-rose-600/80 dark:text-rose-400/80 mt-0.5 truncate">
              {overview.reopenedComplaintsCount || 0} complaint reopens
            </p>
          </button>

          {/* Card 7: Awaiting Confirmation */}
          <button
            type="button"
            onClick={() => {
              handleOpenMetricDrilldown("awaiting_confirm", "Awaiting Resident Confirmation", "Complaints marked resolved awaiting student confirmation or verification.", overview.awaitingConfirmationCount || 0, "AWAITING_CONFIRMATION");
            }}
            className="rounded-xl border border-border bg-card p-3.5 shadow-xs text-left hover:border-primary/50 hover:shadow-soft transition-all cursor-pointer group"
          >
            <span className="text-xs text-muted-foreground font-medium flex items-center justify-between gap-1 group-hover:text-primary transition-colors">
              <span className="flex items-center gap-1">
                <Clock className="size-3.5" />
                Awaiting
              </span>
              <ExternalLink className="size-3 opacity-0 group-hover:opacity-100 transition-opacity" />
            </span>
            <p className="text-2xl font-bold text-foreground mt-1 font-mono">{overview.awaitingConfirmationCount || 0}</p>
            <p className="text-[10px] text-muted-foreground mt-0.5 truncate">Pending student reply</p>
          </button>

          {/* Card 8: Unknown / Legacy */}
          <button
            type="button"
            onClick={() => {
              handleOpenMetricDrilldown("legacy", "Historical / Legacy Records", "Complaints recorded prior to lifecycle outcome tracking.", overview.unknownLegacyCount || 0, "UNKNOWN");
            }}
            className="rounded-xl border border-border bg-card p-3.5 shadow-xs text-left hover:border-primary/50 hover:shadow-soft transition-all cursor-pointer group"
          >
            <span className="text-xs text-muted-foreground font-medium flex items-center justify-between group-hover:text-primary transition-colors">
              Legacy Log
              <ExternalLink className="size-3 opacity-0 group-hover:opacity-100 transition-opacity" />
            </span>
            <p className="text-2xl font-bold text-foreground mt-1 font-mono">{overview.unknownLegacyCount || 0}</p>
            <p className="text-[10px] text-muted-foreground mt-0.5 truncate">Pre-status logging</p>
          </button>
        </div>
      )}

      {/* 4. Staff Performance Table */}
      <div className="rounded-xl border border-border bg-card shadow-xs overflow-hidden">
        <div className="bg-muted/40 px-5 py-3.5 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <UserCheck className="size-4 text-primary" />
              Staff Resolution Effectiveness
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Click any staff row to inspect their detailed complaint resolution history.
            </p>
          </div>
          <span className="text-xs text-muted-foreground font-mono">
            {filteredStaff.length} staff member{filteredStaff.length === 1 ? "" : "s"}
          </span>
        </div>

        {isTableLoading ? (
          <div className="flex justify-center py-16 text-muted-foreground">
            <Loader2 className="size-6 animate-spin" />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead className="bg-muted/30 border-b border-border text-muted-foreground uppercase text-[10px] font-semibold tracking-wider select-none">
                <tr>
                  <th
                    onClick={() => handleSort("name")}
                    className="px-4 py-3 cursor-pointer hover:text-foreground transition-colors"
                  >
                    <div className="flex items-center gap-1">
                      <span>Staff Member</span>
                      {sortField === "name" ? (
                        sortDirection === "asc" ? <ChevronUp className="size-3 text-primary" /> : <ChevronDown className="size-3 text-primary" />
                      ) : (
                        <ArrowUpDown className="size-3 opacity-30" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort("assignedCount")}
                    className="px-4 py-3 text-right cursor-pointer hover:text-foreground transition-colors"
                  >
                    <div className="flex items-center justify-end gap-1">
                      <span>Assigned</span>
                      {sortField === "assignedCount" ? (
                        sortDirection === "asc" ? <ChevronUp className="size-3 text-primary" /> : <ChevronDown className="size-3 text-primary" />
                      ) : (
                        <ArrowUpDown className="size-3 opacity-30" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort("resolvedCount")}
                    className="px-4 py-3 text-right cursor-pointer hover:text-foreground transition-colors"
                  >
                    <div className="flex items-center justify-end gap-1">
                      <span>Resolved</span>
                      {sortField === "resolvedCount" ? (
                        sortDirection === "asc" ? <ChevronUp className="size-3 text-primary" /> : <ChevronDown className="size-3 text-primary" />
                      ) : (
                        <ArrowUpDown className="size-3 opacity-30" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort("firstAttemptSuccessCount")}
                    className="px-4 py-3 text-right text-emerald-600 dark:text-emerald-400 cursor-pointer hover:text-emerald-700 transition-colors"
                  >
                    <div className="flex items-center justify-end gap-1">
                      <span>1st-Attempt Success</span>
                      {sortField === "firstAttemptSuccessCount" ? (
                        sortDirection === "asc" ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />
                      ) : (
                        <ArrowUpDown className="size-3 opacity-40" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort("notSolvedFirstTryCount")}
                    className="px-4 py-3 text-right text-amber-600 dark:text-amber-400 cursor-pointer hover:text-amber-700 transition-colors"
                  >
                    <div className="flex items-center justify-end gap-1">
                      <span>Not Solved 1st Try</span>
                      {sortField === "notSolvedFirstTryCount" ? (
                        sortDirection === "asc" ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />
                      ) : (
                        <ArrowUpDown className="size-3 opacity-40" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort("reopenedCount")}
                    className="px-4 py-3 text-right text-rose-600 dark:text-rose-400 cursor-pointer hover:text-rose-700 transition-colors"
                  >
                    <div className="flex items-center justify-end gap-1">
                      <span>Reopened</span>
                      {sortField === "reopenedCount" ? (
                        sortDirection === "asc" ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />
                      ) : (
                        <ArrowUpDown className="size-3 opacity-40" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort("pendingCount")}
                    className="px-4 py-3 text-right cursor-pointer hover:text-foreground transition-colors"
                  >
                    <div className="flex items-center justify-end gap-1">
                      <span>Pending</span>
                      {sortField === "pendingCount" ? (
                        sortDirection === "asc" ? <ChevronUp className="size-3 text-primary" /> : <ChevronDown className="size-3 text-primary" />
                      ) : (
                        <ArrowUpDown className="size-3 opacity-30" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort("avgResolutionDurationHours")}
                    className="px-4 py-3 text-right cursor-pointer hover:text-foreground transition-colors"
                  >
                    <div className="flex items-center justify-end gap-1">
                      <span>Avg Duration</span>
                      {sortField === "avgResolutionDurationHours" ? (
                        sortDirection === "asc" ? <ChevronUp className="size-3 text-primary" /> : <ChevronDown className="size-3 text-primary" />
                      ) : (
                        <ArrowUpDown className="size-3 opacity-30" />
                      )}
                    </div>
                  </th>
                  <th className="px-4 py-3 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {sortedStaff.map((staff) => (
                  <tr
                    key={staff.staffId}
                    onClick={() => setSelectedStaff(staff)}
                    className="hover:bg-muted/20 cursor-pointer transition-colors"
                  >
                    <td className="px-4 py-3 font-medium text-foreground">
                      <div className="flex items-center gap-2">
                        <div className="flex size-7 items-center justify-center rounded-full bg-primary/10 text-primary text-[11px] font-bold">
                          {staff.name?.charAt(0) || "S"}
                        </div>
                        <div>
                          <p className="font-semibold text-foreground text-xs">{staff.name}</p>
                          <p className="text-[10px] text-muted-foreground font-normal">{staff.staffRole}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-foreground">{staff.assignedCount}</td>
                    <td className="px-4 py-3 text-right font-mono text-foreground">{staff.resolvedCount}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                      {staff.firstAttemptSuccessCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-amber-600 dark:text-amber-400">
                      {staff.notSolvedFirstTryCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-rose-600 dark:text-rose-400">
                      {staff.reopenedCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-muted-foreground">{staff.pendingCount}</td>
                    <td className="px-4 py-3 text-right font-mono text-muted-foreground">
                      {staff.avgResolutionDurationHours > 0 ? `${staff.avgResolutionDurationHours}h` : "—"}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 text-xs text-primary hover:text-primary cursor-pointer px-2"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedStaff(staff);
                        }}
                      >
                        Inspect →
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 5. Staff Drill-Down Modal Drawer */}
      <Dialog open={Boolean(selectedStaff)} onOpenChange={(open) => !open && setSelectedStaff(null)}>
        <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col p-6">
          <DialogHeader className="border-b border-border pb-3">
            <DialogTitle className="flex items-center justify-between text-base">
              <div className="flex items-center gap-2">
                <User className="size-4 text-primary" />
                <span>{selectedStaff?.name} — Resolution History</span>
              </div>
              <Badge variant="outline" className="text-xs">
                {selectedStaff?.staffRole}
              </Badge>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Complete historical record of assigned complaints, resolution attempts, and student feedback.
            </DialogDescription>
          </DialogHeader>

          {isDrilldownLoading ? (
            <div className="flex justify-center py-16 text-muted-foreground">
              <Loader2 className="size-6 animate-spin" />
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto space-y-4 py-2 pr-1">
              {/* Staff metrics summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs border border-border/80 rounded-lg p-3 bg-muted/20">
                <div>
                  <span className="text-[10px] text-muted-foreground">Total Handled</span>
                  <p className="font-bold text-foreground text-base mt-0.5">{drilldownData?.count || 0}</p>
                </div>
                <div>
                  <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold">1st Try Success</span>
                  <p className="font-bold text-emerald-600 dark:text-emerald-400 text-base mt-0.5">
                    {drilldownData?.complaints?.filter((c) => c.firstAttemptOutcome === "FIRST_ATTEMPT_SUCCESS").length || 0}
                  </p>
                </div>
                <div>
                  <span className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold">Not Solved 1st Try</span>
                  <p className="font-bold text-amber-600 dark:text-amber-400 text-base mt-0.5">
                    {drilldownData?.complaints?.filter((c) => c.firstAttemptOutcome === "NOT_SOLVED_FIRST_TRY").length || 0}
                  </p>
                </div>
                <div>
                  <span className="text-[10px] text-rose-600 dark:text-rose-400 font-semibold">Reopened</span>
                  <p className="font-bold text-rose-600 dark:text-rose-400 text-base mt-0.5">
                    {drilldownData?.complaints?.filter((c) => c.isReopened).length || 0}
                  </p>
                </div>
              </div>

              {/* Complaints list */}
              <div className="space-y-2.5">
                {(drilldownData?.complaints || []).map((c) => (
                  <div
                    key={c.complaintId}
                    className="rounded-lg border border-border bg-card p-3.5 space-y-2 hover:border-primary/40 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="font-bold text-xs text-foreground">{c.title}</h4>
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground">
                            Room {c.doorNumber}
                          </span>
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {c.category}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted-foreground mt-0.5 line-clamp-1">{c.description}</p>
                      </div>

                      <div className="shrink-0 text-right">
                        {c.firstAttemptOutcome === "FIRST_ATTEMPT_SUCCESS" ? (
                          <Badge className="bg-emerald-500/15 text-emerald-600 border border-emerald-500/30 text-[10px]">
                            1st Try Success
                          </Badge>
                        ) : c.firstAttemptOutcome === "NOT_SOLVED_FIRST_TRY" ? (
                          <Badge className="bg-amber-500/15 text-amber-600 border border-amber-500/30 text-[10px]">
                            Not Solved 1st Try
                          </Badge>
                        ) : c.firstAttemptOutcome === "AWAITING_CONFIRMATION" ? (
                          <Badge variant="outline" className="text-[10px] text-muted-foreground">
                            Awaiting Feedback
                          </Badge>
                        ) : (
                          <Badge variant="secondary" className="text-[10px]">
                            Pending
                          </Badge>
                        )}
                      </div>
                    </div>

                    {/* Timeline summary row */}
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-1.5 border-t border-border/60">
                      <span>
                        Created: {new Date(c.createdAt).toLocaleDateString()} · Attempts: {c.totalAttempts}
                        {c.durationMs ? ` · Duration: ${Math.round(c.durationMs / (1000 * 60 * 60))}h` : ""}
                      </span>

                      <button
                        type="button"
                        onClick={() => setSelectedComplaintId(c.complaintId)}
                        className="text-primary hover:underline text-xs flex items-center gap-1 font-medium cursor-pointer"
                      >
                        <History className="size-3" />
                        <span>View Timeline</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* 6. Chronological Resolution Timeline Modal */}
      <Dialog open={Boolean(selectedComplaintId)} onOpenChange={(open) => !open && setSelectedComplaintId(null)}>
        <DialogContent className="max-w-full sm:max-w-xl p-4 sm:p-6">
          <DialogHeader className="border-b border-border pb-3">
            <DialogTitle className="flex items-center gap-2 text-base">
              <History className="size-4 text-primary" />
              <span>Complaint Resolution Lifecycle</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Chronological status history events and resolution attempts.
            </DialogDescription>
          </DialogHeader>

          {isTimelineLoading ? (
            <div className="flex justify-center py-12 text-muted-foreground">
              <Loader2 className="size-6 animate-spin" />
            </div>
          ) : (
            <div className="space-y-4 py-2">
              <div className="rounded-lg bg-muted/20 border border-border p-3 space-y-1">
                <p className="font-bold text-sm text-foreground">{timelineData?.complaint?.title}</p>
                <p className="text-xs text-muted-foreground">
                  Room {timelineData?.complaint?.doorNumber} · Category: {timelineData?.complaint?.category}
                </p>
              </div>

              {/* Status events stream */}
              <div className="space-y-3 pl-2 border-l-2 border-border ml-2">
                {(timelineData?.complaint?.statusHistory || []).map((ev, i) => (
                  <div key={i} className="relative pl-4 space-y-0.5">
                    <div className="absolute -left-[21px] top-1 size-2.5 rounded-full bg-primary border-2 border-background" />
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-foreground">{ev.status}</span>
                      <span className="text-[10px] text-muted-foreground font-mono">
                        {new Date(ev.timestamp).toLocaleString()}
                      </span>
                    </div>
                    {ev.note && <p className="text-[11px] text-muted-foreground">{ev.note}</p>}
                    {ev.actor && <p className="text-[10px] text-muted-foreground/80 italic">Actor: {ev.actor}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* 7. Metric Investigation Drilldown Modal (Screenshot 4 requirement) */}
      <Dialog open={Boolean(metricModal?.open)} onOpenChange={(open) => !open && setMetricModal(null)}>
        <DialogContent className="max-w-4xl max-h-[88vh] flex flex-col p-6">
          <DialogHeader className="border-b border-border pb-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BarChart3 className="size-5 text-primary" />
                <DialogTitle className="text-base font-bold">
                  {metricModal?.title || "Performance Metric Investigation"}
                </DialogTitle>
              </div>
              <Badge variant="outline" className="text-xs font-mono font-semibold">
                {metricComplaintsData.length} Tickets
              </Badge>
            </div>
            <DialogDescription className="text-xs text-muted-foreground mt-1">
              {metricModal?.description}
            </DialogDescription>
          </DialogHeader>

          {/* Drilldown Search and Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 py-2 border-b border-border/60">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="size-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
              <Input
                placeholder="Search ticket title, room, student, or staff..."
                value={metricSearch}
                onChange={(e) => {
                  setMetricSearch(e.target.value);
                  setMetricPage(1);
                }}
                className="pl-8 h-8 text-xs rounded-xl"
              />
            </div>

            <div className="flex items-center gap-2">
              <select
                value={metricCategory}
                onChange={(e) => {
                  setMetricCategory(e.target.value);
                  setMetricPage(1);
                }}
                className="h-8 px-2.5 text-xs rounded-xl border border-border bg-background text-foreground"
              >
                <option value="ALL">All Categories</option>
                {CATEGORIES_GENERAL.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Ticket Listing Content */}
          <div className="flex-1 overflow-y-auto py-2 space-y-2">
            {isMetricComplaintsLoading ? (
              <div className="flex justify-center py-16 text-muted-foreground">
                <Loader2 className="size-6 animate-spin" />
              </div>
            ) : (() => {
              const filtered = metricComplaintsData.filter((c) => {
                if (metricCategory !== "ALL" && c.category !== metricCategory) return false;
                if (metricSearch.trim()) {
                  const q = metricSearch.toLowerCase().trim();
                  const matchTitle = (c.title || "").toLowerCase().includes(q);
                  const matchRoom = String(c.doorNumber || "").toLowerCase().includes(q);
                  const matchStaff = (c.assignedTo?.name || "").toLowerCase().includes(q);
                  const matchStudent = (c.studentId?.name || "").toLowerCase().includes(q);
                  if (!matchTitle && !matchRoom && !matchStaff && !matchStudent) return false;
                }
                return true;
              });

              if (filtered.length === 0) {
                return (
                  <div className="text-center py-12 text-muted-foreground text-xs">
                    No complaint records found matching this metric filter.
                  </div>
                );
              }

              const pageSize = 10;
              const totalPages = Math.ceil(filtered.length / pageSize);
              const paged = filtered.slice((metricPage - 1) * pageSize, metricPage * pageSize);

              return (
                <div className="space-y-2">
                  <div className="rounded-xl border border-border/80 overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-muted/40 border-b border-border text-[10px] uppercase font-semibold text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2.5">Room</th>
                          <th className="px-3 py-2.5">Complaint Title</th>
                          <th className="px-3 py-2.5">Category</th>
                          <th className="px-3 py-2.5">Assigned Staff</th>
                          <th className="px-3 py-2.5 text-center">Status</th>
                          <th className="px-3 py-2.5 text-center">1st Outcome</th>
                          <th className="px-3 py-2.5 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {paged.map((c) => (
                          <tr key={c.complaintId} className="hover:bg-muted/30 transition-colors">
                            <td className="px-3 py-2 font-mono font-bold text-foreground whitespace-nowrap">
                              {c.doorNumber || "—"}
                            </td>
                            <td className="px-3 py-2 font-medium text-foreground max-w-[220px] truncate" title={c.title}>
                              {c.title}
                            </td>
                            <td className="px-3 py-2">
                              <Badge variant="outline" className="text-[10px] font-normal py-0">
                                {c.category || "General"}
                              </Badge>
                            </td>
                            <td className="px-3 py-2 text-muted-foreground">
                              {c.assignedTo?.name || "Unassigned"}
                            </td>
                            <td className="px-3 py-2 text-center">
                              <Badge
                                variant={
                                  c.status === "Resolved"
                                    ? "default"
                                    : c.status === "Reopened"
                                    ? "destructive"
                                    : "secondary"
                                }
                                className="text-[10px] py-0"
                              >
                                {c.status}
                              </Badge>
                            </td>
                            <td className="px-3 py-2 text-center">
                              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                                c.firstAttemptOutcome === "FIRST_ATTEMPT_SUCCESS"
                                  ? "bg-emerald-500/10 text-emerald-600 border border-emerald-500/30"
                                  : c.firstAttemptOutcome === "NOT_SOLVED_FIRST_TRY"
                                  ? "bg-amber-500/10 text-amber-600 border border-amber-500/30"
                                  : c.isReopened
                                  ? "bg-rose-500/10 text-rose-600 border border-rose-500/30"
                                  : "bg-muted text-muted-foreground"
                              }`}>
                                {c.firstAttemptOutcome === "FIRST_ATTEMPT_SUCCESS"
                                  ? "1st Try Success"
                                  : c.firstAttemptOutcome === "NOT_SOLVED_FIRST_TRY"
                                  ? "Repeat Visit"
                                  : c.firstAttemptOutcome || "Standard"}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setSelectedComplaintId(c.complaintId)}
                                className="h-6 px-2 text-[11px] text-primary hover:text-primary cursor-pointer"
                              >
                                Inspect →
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Modal Pagination */}
                  {totalPages > 1 && (
                    <div className="flex items-center justify-between text-xs text-muted-foreground pt-1 px-1">
                      <span>Showing page {metricPage} of {totalPages} ({filtered.length} total)</span>
                      <div className="flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={metricPage <= 1}
                          onClick={() => setMetricPage((p) => Math.max(1, p - 1))}
                          className="h-7 px-2 text-xs"
                        >
                          <ChevronLeft className="size-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={metricPage >= totalPages}
                          onClick={() => setMetricPage((p) => Math.min(totalPages, p + 1))}
                          className="h-7 px-2 text-xs"
                        >
                          <ChevronRight className="size-3.5" />
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          <div className="pt-3 border-t border-border flex justify-end">
            <Button variant="outline" onClick={() => setMetricModal(null)} className="h-8 text-xs rounded-xl">
              Close
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

