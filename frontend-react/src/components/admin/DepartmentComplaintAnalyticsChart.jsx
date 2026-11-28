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
  TrendingUp,
  Clock,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Sparkles,
  Layers,
  Filter
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import api from "@/services/api";
import { useSocket } from "@/context/SocketContext";
import { useInvestigation } from "@/components/hoidss/context";

const DEPARTMENT_COLORS = {
  ANTI_RAGGING: "#e11d48", // rose-600
  CLEANING: "#06b6d4",     // cyan-500
  ELECTRICAL: "#f59e0b",   // amber-500
  PLUMBING: "#3b82f6",     // blue-500
  SECURITY: "#8b5cf6",     // violet-500
  WIFI: "#10b981",         // emerald-500
  WORKSHOP: "#f97316"      // orange-500
};

export default function DepartmentComplaintAnalyticsChart({ onSelectDepartment }) {
  const queryClient = useQueryClient();
  const { scope, narrow } = useInvestigation();
  const { socket } = useSocket();

  const [mode, setMode] = useState("incoming"); // "incoming" | "open"
  const [selectedRange, setSelectedRange] = useState(scope?.dateRange || "Last 7 days");

  // Sync with global scope dateRange if user changes it in topbar
  useEffect(() => {
    if (scope?.dateRange && scope.dateRange !== selectedRange) {
      setSelectedRange(scope.dateRange);
    }
  }, [scope?.dateRange]);

  // Fetch Analytics Data
  const { data, isLoading, isFetching } = useQuery({
    queryKey: ["admin-department-complaint-analytics", mode, selectedRange],
    queryFn: async () => {
      let rParam = "7d";
      if (selectedRange === "Last 24 hours") rParam = "24h";
      else if (selectedRange === "Last 7 days") rParam = "7d";
      else if (selectedRange === "Last 14 days") rParam = "14d";
      else if (selectedRange === "Last 30 days") rParam = "30d";
      else if (selectedRange === "All time") rParam = "all";

      const res = await api.get(`/admin/analytics/department-complaints?range=${rParam}&mode=${mode}`);
      return res.data;
    },
    staleTime: 15000,
    refetchOnWindowFocus: true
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
    name: d.name.replace(/ Department| Cell| Squad/gi, ""),
    fullName: d.name,
    code: d.code,
    count: d.count,
    pending: d.pendingCount || 0,
    inProgress: d.inProgressCount || 0,
    resolved: d.resolvedCount || 0,
    overdue: d.overdueCount || 0,
    color: DEPARTMENT_COLORS[d.code] || "#6366f1"
  }));

  const totalCount = data?.totalCount || 0;
  const totalOverdue = data?.totalOverdue || 0;
  const totalResolved = data?.totalResolved || 0;

  const handleBarClick = (entry) => {
    if (onSelectDepartment && entry?.code) {
      onSelectDepartment(entry.code, entry.fullName);
    } else if (entry?.fullName) {
      narrow({ category: entry.fullName });
    }
  };

  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-soft transition-all space-y-4">
      {/* Top Header Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-border/70">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-primary/10 text-primary">
            <BarChart3 className="size-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-foreground">
                Live Department-Wise Complaint Analytics
              </h3>
              <Badge variant="outline" className="text-[10px] uppercase font-mono text-primary border-primary/30">
                Real-Time
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Telemetry across legitimate service departments with active SLA tracking
            </p>
          </div>
        </div>

        {/* View Mode Toggle & Range Pill */}
        <div className="flex flex-wrap items-center gap-2">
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
              Incoming Complaints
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
              Currently Open
            </button>
          </div>

          {/* Quick Metrics Badges */}
          <div className="hidden lg:flex items-center gap-2 pl-2 border-l border-border/60 text-xs">
            <div className="px-2.5 py-1 rounded-lg bg-surface border border-border/70 flex items-center gap-1.5 font-mono">
              <span className="text-[11px] text-muted-foreground">Total:</span>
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
        </div>
      </div>

      {/* Recharts Bar Visualization */}
      <div className="h-[230px] w-full pt-1">
        {isLoading ? (
          <div className="h-full flex items-center justify-center text-xs text-muted-foreground">
            <RotateCcw className="size-4 animate-spin mr-2" />
            Loading live complaint telemetry...
          </div>
        ) : chartData.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-muted-foreground">
            No complaints logged for this time window.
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
                      <div className="rounded-xl border border-border bg-popover p-3 shadow-lift text-xs space-y-1.5 min-w-[170px]">
                        <div className="flex items-center justify-between border-b border-border/70 pb-1">
                          <span className="font-bold text-foreground">{d.fullName}</span>
                          <span className="font-mono text-[10px] text-muted-foreground uppercase">{d.code}</span>
                        </div>
                        <div className="flex justify-between items-center text-foreground font-semibold">
                          <span>{mode === "incoming" ? "Total Logged:" : "Open Work orders:"}</span>
                          <span className="font-mono text-sm">{d.count}</span>
                        </div>
                        <div className="pt-1 border-t border-border/50 text-[11px] space-y-0.5 text-muted-foreground">
                          <div className="flex justify-between">
                            <span>Pending Dispatch:</span>
                            <span className="font-mono text-foreground font-medium">{d.pending}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>In Progress:</span>
                            <span className="font-mono text-foreground font-medium">{d.inProgress}</span>
                          </div>
                          <div className="flex justify-between text-rose-600">
                            <span>SLA Overdue:</span>
                            <span className="font-mono font-bold">{d.overdue}</span>
                          </div>
                          {mode === "incoming" && (
                            <div className="flex justify-between text-emerald-600">
                              <span>Resolved:</span>
                              <span className="font-mono font-medium">{d.resolved}</span>
                            </div>
                          )}
                        </div>
                        <p className="text-[10px] text-primary/80 pt-1 text-center font-medium">Click bar to view department</p>
                      </div>
                    );
                  }
                  return null;
                }}
              />
              <Bar
                dataKey="count"
                radius={[6, 6, 0, 0]}
                onClick={handleBarClick}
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

      {/* Legend & Hint */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/60 text-[11px] text-muted-foreground">
        <div className="flex flex-wrap items-center gap-3">
          {chartData.map((d) => (
            <button
              key={d.code}
              type="button"
              onClick={() => handleBarClick(d)}
              className="flex items-center gap-1.5 hover:text-foreground transition-colors cursor-pointer"
            >
              <span className="size-2.5 rounded-full" style={{ backgroundColor: d.color }} />
              <span className="font-medium">{d.name}</span>
              <span className="font-mono text-[10px] text-muted-foreground">({d.count})</span>
            </button>
          ))}
        </div>
        <span className="text-[10px] italic">
          Click any department bar or legend tag to filter
        </span>
      </div>
    </div>
  );
}
