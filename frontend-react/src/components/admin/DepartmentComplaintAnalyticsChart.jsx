import React, { useState, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell
} from "recharts";
import {
  BarChart3,
  RotateCcw,
  ArrowLeft,
  Calendar,
  AlertTriangle,
  CheckCircle2,
  Clock,
  ChevronLeft,
  ChevronRight,
  X,
  Building2,
  ExternalLink
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import api from "@/services/api";
import { useSocket } from "@/context/socket-context";
import { useInvestigation } from "@/components/hoidss/context";
import SlaBadge from "./SlaBadge";

const DEPARTMENT_COLORS = {
  ANTI_RAGGING: "#e11d48", // rose-600
  CLEANING: "#06b6d4",     // cyan-500
  ELECTRICAL: "#f59e0b",   // amber-500
  PLUMBING: "#3b82f6",     // blue-500
  SECURITY: "#8b5cf6",     // violet-500
  WIFI: "#10b981",         // emerald-500
  WORKSHOP: "#f97316",     // orange-500
  ELE: "#6366f1"           // indigo-500
};

function mapDateRangeToParam(label) {
  const norm = String(label || "Last 14 days").toLowerCase();
  if (norm.includes("24 hour")) return "24h";
  if (norm.includes("7 day")) return "7d";
  if (norm.includes("14 day")) return "14d";
  if (norm.includes("30 day")) return "30d";
  if (norm.includes("90 day")) return "90d";
  if (norm.includes("all time")) return "all";
  return "14d";
}

export default function DepartmentComplaintAnalyticsChart({ onComplaintClick, onManageDepartment }) {
  const queryClient = useQueryClient();
  const { scope } = useInvestigation();
  const { socket } = useSocket();

  const [mode, setMode] = useState("incoming"); // "incoming" | "open"
  const [selectedDeptId, setSelectedDeptId] = useState("");

  const selectedRange = scope?.dateRange || "Last 14 days";
  const rParam = mapDateRangeToParam(selectedRange);

  const pageKey = JSON.stringify([selectedRange, mode, selectedDeptId]);
  const [pagination, setPagination] = useState({ key: pageKey, page: 1, snapshotAt: null });
  if (pagination.key !== pageKey) {
    setPagination({ key: pageKey, page: 1, snapshotAt: null });
  }
  const page = pagination.key === pageKey ? pagination.page : 1;
  const snapshotAt = pagination.key === pageKey ? pagination.snapshotAt : null;

  const { data, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: ["admin-department-complaint-analytics", mode, rParam, selectedDeptId, page, snapshotAt],
    queryFn: async () => {
      const params = new URLSearchParams({
        range: rParam,
        mode,
        page: String(page),
        limit: "8"
      });
      if (selectedDeptId) params.set("departmentId", selectedDeptId);
      if (snapshotAt) params.set("snapshotAt", snapshotAt);
      const res = await api.get(`/admin/analytics/department-complaints?${params.toString()}`);
      return res.data;
    },
    staleTime: 0,
    refetchOnWindowFocus: true
  });
  const goToPage = (nextPage) => setPagination({
    key: pageKey,
    page: nextPage,
    snapshotAt: snapshotAt || data?.drilldown?.snapshotAt || null
  });

  // Real-time Socket.IO subscriptions for live updates
  useEffect(() => {
    if (!socket) return;
    const handleComplaintUpdate = () => {
      queryClient.invalidateQueries({ queryKey: ["admin-department-complaint-analytics"] });
    };

    socket.on("complaint_created", handleComplaintUpdate);
    socket.on("complaint_status_changed", handleComplaintUpdate);
    socket.on("complaint_resolved", handleComplaintUpdate);
    socket.on("complaint_escalated", handleComplaintUpdate);
    socket.on("complaint:created", handleComplaintUpdate);
    socket.on("complaint:status-updated", handleComplaintUpdate);

    return () => {
      socket.off("complaint_created", handleComplaintUpdate);
      socket.off("complaint_status_changed", handleComplaintUpdate);
      socket.off("complaint_resolved", handleComplaintUpdate);
      socket.off("complaint_escalated", handleComplaintUpdate);
      socket.off("complaint:created", handleComplaintUpdate);
      socket.off("complaint:status-updated", handleComplaintUpdate);
    };
  }, [socket, queryClient]);

  const rawDepts = data?.departments || [];
  const chartData = rawDepts.map((d) => ({
    id: d.id,
    name: d.name.replace(/ Department| Cell| Squad/gi, ""),
    fullName: d.name,
    code: d.code,
    isActive: d.isActive !== false,
    count: d.count,
    pending: d.pendingCount || 0,
    inProgress: d.inProgressCount || 0,
    reopened: d.reopenedCount || 0,
    resolved: d.resolvedCount || 0,
    overdue: d.overdueCount || 0,
    resolutionRate: d.resolutionRate || 0,
    avgResolutionHours: d.avgResolutionHours,
    color: DEPARTMENT_COLORS[d.code] || "#6366f1"
  }));

  const drilldown = data?.drilldown || null;
  const selectedDeptSummary = drilldown?.department || null;

  const statusChartData = selectedDeptSummary
    ? [
        { label: "Pending", value: selectedDeptSummary.pendingCount, color: "#f59e0b" },
        { label: "In Progress", value: selectedDeptSummary.inProgressCount, color: "#3b82f6" },
        { label: "Reopened", value: selectedDeptSummary.reopenedCount, color: "#f97316" },
        { label: "Resolved", value: selectedDeptSummary.resolvedCount, color: "#10b981" },
        { label: "Overdue", value: selectedDeptSummary.overdueCount, color: "#e11d48" }
      ]
    : [];

  const totalCount = data?.totalCount || 0;
  const totalOverdue = data?.totalOverdue || 0;
  const totalResolved = data?.totalResolved || 0;

  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-soft transition-all space-y-4">
      {/* Top Header Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-border/70">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-primary/10 text-primary border border-primary/15">
            <BarChart3 className="size-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-foreground">
                {selectedDeptSummary
                  ? `${selectedDeptSummary.name} — Department Analytics`
                  : "Department-Wise Complaint Analytics"}
              </h3>
              <Badge variant="outline" className="text-[10px] font-medium text-primary border-primary/30 gap-1">
                <Calendar className="size-3" />
                {selectedRange}
              </Badge>
              {isFetching && !isLoading && (
                <span className="text-[10px] text-muted-foreground flex items-center gap-1">
                  <RotateCcw className="size-3 animate-spin" /> Updating…
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              {selectedDeptSummary
                ? `Focused status breakdown and complaints for ${selectedDeptSummary.name} (${selectedRange})`
                : `Complaints grouped by canonical operational department for ${selectedRange}`}
            </p>
          </div>
        </div>

        {/* Controls: Department Selector, Mode Switcher, Clear */}
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter analytics by department"
            value={selectedDeptId}
            onChange={(e) => setSelectedDeptId(e.target.value)}
            className="h-8 px-2.5 rounded-xl border border-border text-xs bg-background text-foreground"
          >
            <option value="">All Operational Departments</option>
            {rawDepts.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.count})
              </option>
            ))}
          </select>

          {selectedDeptId && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setSelectedDeptId("")}
              className="h-8 text-xs rounded-xl gap-1 cursor-pointer"
            >
              <X className="size-3.5" />
              Clear Filter
            </Button>
          )}

          {/* Mode Switcher */}
          <div className="inline-flex rounded-xl bg-muted/60 p-0.5 border border-border/60 text-xs font-medium">
            <button
              type="button"
              onClick={() => setMode("incoming")}
              className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                mode === "incoming"
                  ? "bg-card text-foreground font-semibold shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Incoming
            </button>
            <button
              type="button"
              onClick={() => setMode("open")}
              className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                mode === "open"
                  ? "bg-card text-foreground font-semibold shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Open Only
            </button>
          </div>
        </div>
      </div>

      {/* Loading / Error States */}
      {isLoading ? (
        <div className="h-[250px] flex items-center justify-center text-xs text-muted-foreground">
          <RotateCcw className="size-4 animate-spin mr-2" />
          Loading date-filtered department analytics ({selectedRange})...
        </div>
      ) : isError ? (
        <div className="p-6 rounded-xl border border-destructive/30 bg-destructive/10 text-center space-y-2">
          <p className="text-xs font-semibold text-destructive">
            {error?.response?.data?.message || "Failed to load department analytics."}
          </p>
          <Button size="sm" variant="outline" onClick={() => refetch()} className="text-xs">
            Retry
          </Button>
        </div>
      ) : selectedDeptSummary && drilldown ? (
        /* ═══════════════ FOCUSED DEPARTMENT DRILL-DOWN VIEW ═══════════════ */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setSelectedDeptId("")}
              className="h-8 text-xs gap-1.5 text-primary hover:text-primary cursor-pointer px-2"
            >
              <ArrowLeft className="size-3.5" />
              Back to All Departments
            </Button>
            {onManageDepartment && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onManageDepartment(selectedDeptSummary.id)}
                className="h-8 text-xs gap-1.5 rounded-xl cursor-pointer"
              >
                <Building2 className="size-3.5" />
                Manage Department
              </Button>
            )}
          </div>

          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
            <div className="p-3 rounded-xl border border-border bg-muted/20 text-center">
              <div className="text-[10px] text-muted-foreground font-medium">Total</div>
              <div className="text-lg font-bold font-mono text-foreground">{selectedDeptSummary.count}</div>
            </div>
            <div className="p-3 rounded-xl border border-amber-500/25 bg-amber-500/5 text-center">
              <div className="text-[10px] text-amber-700 dark:text-amber-300 font-medium">Pending</div>
              <div className="text-lg font-bold font-mono text-amber-700 dark:text-amber-300">{selectedDeptSummary.pendingCount}</div>
            </div>
            <div className="p-3 rounded-xl border border-blue-500/25 bg-blue-500/5 text-center">
              <div className="text-[10px] text-blue-700 dark:text-blue-300 font-medium">In Progress</div>
              <div className="text-lg font-bold font-mono text-blue-700 dark:text-blue-300">{selectedDeptSummary.inProgressCount}</div>
            </div>
            <div className="p-3 rounded-xl border border-orange-500/25 bg-orange-500/5 text-center">
              <div className="text-[10px] text-orange-700 dark:text-orange-300 font-medium">Reopened</div>
              <div className="text-lg font-bold font-mono text-orange-700 dark:text-orange-300">{selectedDeptSummary.reopenedCount}</div>
            </div>
            <div className="p-3 rounded-xl border border-emerald-500/25 bg-emerald-500/5 text-center">
              <div className="text-[10px] text-emerald-700 dark:text-emerald-300 font-medium">Resolved</div>
              <div className="text-lg font-bold font-mono text-emerald-700 dark:text-emerald-300">{selectedDeptSummary.resolvedCount}</div>
            </div>
            <div className="p-3 rounded-xl border border-rose-500/25 bg-rose-500/5 text-center">
              <div className="text-[10px] text-rose-700 dark:text-rose-300 font-medium">Overdue</div>
              <div className="text-lg font-bold font-mono text-rose-700 dark:text-rose-300">{selectedDeptSummary.overdueCount}</div>
            </div>
            <div className="p-3 rounded-xl border border-border bg-muted/20 text-center">
              <div className="text-[10px] text-muted-foreground font-medium">Resolution</div>
              <div className="text-sm font-bold font-mono text-foreground mt-0.5">
                {selectedDeptSummary.resolutionRate}%
                {selectedDeptSummary.avgResolutionHours != null && (
                  <span className="block text-[10px] font-normal text-muted-foreground">
                    ~{selectedDeptSummary.avgResolutionHours}h avg
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Status Breakdown Chart + Paginated Complaint List */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="p-3 rounded-xl border border-border bg-muted/10">
              <div className="text-xs font-semibold text-foreground mb-2">Status Breakdown</div>
              <div className="h-[190px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={statusChartData} margin={{ top: 8, right: 8, left: -24, bottom: 0 }} barSize={26}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" opacity={0.4} />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} />
                    <Tooltip
                      formatter={(val) => [val, "Complaints"]}
                      contentStyle={{ fontSize: "11px", borderRadius: "10px" }}
                    />
                    <Bar dataKey="value" radius={[6, 6, 0, 0]}>
                      {statusChartData.map((entry, idx) => (
                        <Cell key={idx} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-2 rounded-xl border border-border overflow-hidden flex flex-col justify-between">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-muted/50 text-muted-foreground uppercase text-[10px] font-semibold border-b border-border">
                    <tr>
                      <th className="p-2.5">ID & Complaint</th>
                      <th className="p-2.5">Room</th>
                      <th className="p-2.5">Assigned</th>
                      <th className="p-2.5">Status</th>
                      <th className="p-2.5">Created</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {drilldown.complaints.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="p-6 text-center text-muted-foreground">
                          No complaints in {selectedDeptSummary.name} for {selectedRange}.
                        </td>
                      </tr>
                    ) : (
                      drilldown.complaints.map((c) => (
                        <tr
                          key={c.id}
                          onClick={() => onComplaintClick?.(c.id)}
                          className="hover:bg-muted/30 cursor-pointer transition-colors"
                        >
                          <td className="p-2.5">
                            <div className="font-semibold text-foreground flex items-center gap-1.5">
                              <span className="font-mono text-[10px] text-primary">{c.complaintId}</span>
                              <span className="truncate max-w-[200px]">{c.title}</span>
                              {c.isOverdue && (
                                <Badge variant="destructive" className="text-[9px] px-1 py-0">Overdue</Badge>
                              )}
                            </div>
                            <div className="text-[10px] text-muted-foreground">{c.studentName}</div>
                          </td>
                          <td className="p-2.5 font-mono text-[11px]">{c.doorNumber}</td>
                          <td className="p-2.5 text-[11px]">{c.assignedTo}</td>
                          <td className="p-2.5">
                            <Badge variant="outline" className="text-[10px]">{c.status}</Badge>
                          </td>
                          <td className="p-2.5 text-[10px] text-muted-foreground font-mono">
                            {new Date(c.createdAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {drilldown.totalPages > 1 && (
                <div className="flex items-center justify-between px-3 py-2 border-t border-border bg-muted/20 text-[11px]">
                  <span className="text-muted-foreground">
                    Page {drilldown.page} of {drilldown.totalPages} ({drilldown.totalComplaints} complaints)
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label="Previous complaint page"
                      disabled={page <= 1 || isFetching}
                      onClick={() => goToPage(Math.max(1, page - 1))}
                      className="h-7 px-2 text-xs"
                    >
                      <ChevronLeft className="size-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label="Next complaint page"
                      disabled={page >= drilldown.totalPages || isFetching}
                      onClick={() => goToPage(page + 1)}
                      className="h-7 px-2 text-xs"
                    >
                      <ChevronRight className="size-3.5" />
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* ═══════════════ ALL-DEPARTMENTS OVERVIEW ═══════════════ */
        <div className="space-y-4">
          {/* Aggregate Summary Pills */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="px-2.5 py-1 rounded-lg bg-muted/40 border border-border/70 flex items-center gap-1.5 font-mono">
              <span className="text-[11px] text-muted-foreground">Total ({selectedRange}):</span>
              <span className="font-bold text-foreground">{totalCount}</span>
            </div>
            <div className="px-2.5 py-1 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-600 flex items-center gap-1.5 font-mono">
              <span className="text-[11px]">Overdue:</span>
              <span className="font-bold">{totalOverdue}</span>
            </div>
            {mode === "incoming" && (
              <div className="px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 flex items-center gap-1.5 font-mono">
                <span className="text-[11px]">Resolved:</span>
                <span className="font-bold">{totalResolved}</span>
              </div>
            )}
          </div>

          {/* Recharts Bar Visualization */}
          <div className="h-[220px] w-full pt-1">
            {totalCount === 0 && chartData.every(d => d.count === 0) ? (
              <div className="h-full flex flex-col items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-xl">
                <CheckCircle2 className="size-6 text-emerald-500/70 mb-1.5" />
                <span>No complaints recorded across operational departments for {selectedRange}.</span>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={chartData}
                  margin={{ top: 10, right: 15, left: -20, bottom: 0 }}
                  barSize={32}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" opacity={0.5} />
                  <XAxis
                    dataKey="name"
                    axisLine={{ stroke: "hsl(var(--border))" }}
                    tickLine={false}
                    tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11, fontWeight: 500 }}
                  />
                  <YAxis
                    allowDecimals={false}
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (active && payload && payload.length) {
                        const d = payload[0].payload;
                        return (
                          <div className="rounded-xl border border-border bg-popover p-3 shadow-lift text-xs space-y-1.5 min-w-[180px]">
                            <div className="flex items-center justify-between border-b border-border/70 pb-1">
                              <span className="font-bold text-foreground">{d.fullName}</span>
                              <span className="font-mono text-[10px] text-muted-foreground uppercase">{d.code}</span>
                            </div>
                            <div className="flex justify-between items-center text-foreground font-semibold">
                              <span>Total ({selectedRange}):</span>
                              <span className="font-mono text-sm">{d.count}</span>
                            </div>
                            <div className="pt-1 border-t border-border/50 text-[11px] space-y-0.5 text-muted-foreground">
                              <div className="flex justify-between"><span>Pending:</span><span className="font-mono text-foreground">{d.pending}</span></div>
                              <div className="flex justify-between"><span>In Progress:</span><span className="font-mono text-foreground">{d.inProgress}</span></div>
                              <div className="flex justify-between"><span>Reopened:</span><span className="font-mono text-foreground">{d.reopened}</span></div>
                              <div className="flex justify-between text-rose-600"><span>Overdue:</span><span className="font-mono font-bold">{d.overdue}</span></div>
                              {mode === "incoming" && (
                                <div className="flex justify-between text-emerald-600"><span>Resolved:</span><span className="font-mono">{d.resolved}</span></div>
                              )}
                            </div>
                            <p className="text-[10px] text-primary/80 pt-1 text-center font-medium">Click bar to drill down</p>
                          </div>
                        );
                      }
                      return null;
                    }}
                  />
                  <Bar
                    dataKey="count"
                    radius={[6, 6, 0, 0]}
                    onClick={(entry) => entry?.id && setSelectedDeptId(entry.id)}
                    className="cursor-pointer transition-all hover:opacity-85"
                  >
                    {chartData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          {/* Clickable Department Breakdown Table */}
          <div className="rounded-xl border border-border overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-muted/40 text-muted-foreground uppercase text-[10px] font-semibold border-b border-border">
                <tr>
                  <th className="p-2.5">Department</th>
                  <th className="p-2.5 text-center">Total</th>
                  <th className="p-2.5 text-center">Pending</th>
                  <th className="p-2.5 text-center">In Progress</th>
                  <th className="p-2.5 text-center">Reopened</th>
                  <th className="p-2.5 text-center">Resolved</th>
                  <th className="p-2.5 text-center">Overdue</th>
                  <th className="p-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {chartData.map((d) => (
                  <tr
                    key={d.id}
                    onClick={() => setSelectedDeptId(d.id)}
                    className="hover:bg-muted/30 cursor-pointer transition-colors"
                  >
                    <td className="p-2.5 font-semibold text-foreground flex items-center gap-2">
                      <span className="size-2.5 rounded-full shrink-0" style={{ backgroundColor: d.color }} />
                      <span>{d.fullName}</span>
                      {!d.isActive && <Badge variant="secondary" className="text-[9px]">Inactive</Badge>}
                    </td>
                    <td className="p-2.5 text-center font-mono font-bold">{d.count}</td>
                    <td className="p-2.5 text-center font-mono text-amber-600">{d.pending}</td>
                    <td className="p-2.5 text-center font-mono text-blue-600">{d.inProgress}</td>
                    <td className="p-2.5 text-center font-mono text-orange-600">{d.reopened}</td>
                    <td className="p-2.5 text-center font-mono text-emerald-600">{d.resolved}</td>
                    <td className="p-2.5 text-center font-mono text-rose-600 font-semibold">{d.overdue}</td>
                    <td className="p-2.5 text-right text-primary font-semibold text-[11px]">
                      Drill Down →
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
