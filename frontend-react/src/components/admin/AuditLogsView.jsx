import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Search, Filter, ChevronLeft, ChevronRight, RefreshCw,
  Code, Eye, EyeOff, ShieldAlert, CheckCircle2, User, Building2, Clock,
  Copy, Check, FileText, Shield, ArrowRight, CornerDownRight
} from "lucide-react";
import api from "@/services/api";
import { useDebounce } from "@/hooks/useDebounce";
import { toast } from "sonner";

function redactSensitiveDetails(details) {
  if (!details || typeof details !== "object") return details;
  const redacted = Array.isArray(details) ? [] : {};
  for (const [k, v] of Object.entries(details)) {
    const lowerKey = k.toLowerCase();
    if (
      lowerKey.includes("password") ||
      lowerKey.includes("token") ||
      lowerKey.includes("secret") ||
      lowerKey.includes("hash")
    ) {
      redacted[k] = "[REDACTED]";
    } else if (v && typeof v === "object") {
      redacted[k] = redactSensitiveDetails(v);
    } else {
      redacted[k] = v;
    }
  }
  return redacted;
}

const ACTION_LABELS = {
  COMPLAINT_CREATED: { label: "Complaint Submitted", color: "bg-blue-50 text-blue-700 border-blue-200" },
  COMPLAINT_ASSIGNED: { label: "Complaint Assigned", color: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  COMPLAINT_REASSIGNED: { label: "Complaint Reassigned", color: "bg-purple-50 text-purple-700 border-purple-200" },
  COMPLAINT_ESCALATED: { label: "Complaint Escalated", color: "bg-amber-50 text-amber-800 border-amber-300 font-bold" },
  COMPLAINT_RESOLVED: { label: "Complaint Resolved", color: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  COMPLAINT_REOPENED: { label: "Complaint Reopened", color: "bg-rose-50 text-rose-700 border-rose-200" },
  COMPLAINT_DEPARTMENT_CHANGED: { label: "Department Re-routed", color: "bg-cyan-50 text-cyan-700 border-cyan-200" },
  COMPLAINT_ADMIN_NOTE_ADDED: { label: "Admin Note Recorded", color: "bg-slate-100 text-slate-700 border-slate-200" },
  CONFIDENTIAL_COMPLAINT_ACCESSED: { label: "Confidential Complaint Accessed", color: "bg-red-50 text-red-700 border-red-200" },
  STAFF_CREATED: { label: "Staff Account Created", color: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  STAFF_UPDATED: { label: "Staff Details Updated", color: "bg-slate-100 text-slate-700 border-slate-200" },
  STAFF_DEACTIVATED: { label: "Staff Account Deactivated", color: "bg-red-50 text-red-700 border-red-200" },
  STAFF_RESTORED: { label: "Staff Account Restored", color: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  STAFF_ASSIGNED_TO_DEPARTMENT: { label: "Staff Assigned to Dept", color: "bg-blue-50 text-blue-700 border-blue-200" },
  STAFF_REMOVED_FROM_DEPARTMENT: { label: "Staff Removed from Dept", color: "bg-slate-100 text-slate-700 border-slate-200" },
  PERMISSIONS_UPDATED: { label: "Permissions Updated", color: "bg-purple-50 text-purple-700 border-purple-200" },
  PASSWORD_RESET: { label: "Staff Password Reset", color: "bg-amber-50 text-amber-700 border-amber-200" },
  DEPARTMENT_CREATED: { label: "Department Created", color: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  DEPARTMENT_UPDATED: { label: "Department Updated", color: "bg-blue-50 text-blue-700 border-blue-200" },
  DEPARTMENT_SUPERVISOR_CHANGED: { label: "Supervisor Assigned", color: "bg-purple-50 text-purple-700 border-purple-200" },
  ANTI_RAGGING_CASE_ACCESSED: { label: "Anti-Ragging Vault Accessed", color: "bg-red-50 text-red-700 border-red-200 font-bold" },
  ANTI_RAGGING_STATUS_UPDATED: { label: "Anti-Ragging Status Updated", color: "bg-orange-50 text-orange-800 border-orange-200" },
  ANTI_RAGGING_OFFICER_ASSIGNED: { label: "Anti-Ragging Officer Assigned", color: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  ANTI_RAGGING_EVIDENCE_UPLOADED: { label: "Evidence Uploaded", color: "bg-blue-50 text-blue-700 border-blue-200" },
  ANTI_RAGGING_REPORT_EXPORTED: { label: "Case Report Exported", color: "bg-purple-50 text-purple-700 border-purple-200" }
};

export function formatActionLabel(action) {
  if (ACTION_LABELS[action]) return ACTION_LABELS[action];
  return {
    label: action ? action.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) : "Audit Event",
    color: "bg-slate-100 text-slate-700 border-slate-200"
  };
}

export function formatDetailsDescription(log) {
  const { action, details = {} } = log;
  if (!details || Object.keys(details).length === 0) {
    return "Administrative operation recorded.";
  }

  if (action === "COMPLAINT_ESCALATED") {
    const lvl = details.escalationLevel || details.newLevel || 1;
    const trigger = details.triggerType ? details.triggerType.replace(/_/g, " ").toLowerCase() : "SLA response deadline crossed";
    return `Escalated to Level ${lvl} because complaint exceeded assigned threshold (${trigger}).`;
  }

  if (action === "COMPLAINT_ASSIGNED") {
    return `Assigned to ${details.assignedStaffName || details.staffName || "Staff Member"} for resolution.`;
  }

  if (action === "COMPLAINT_REASSIGNED") {
    return `Reassigned from ${details.previousStaffName || "previous staff"} to ${details.newStaffName || "new staff"}. Reason: ${details.reason || "Workload redistribution"}.`;
  }

  if (action === "COMPLAINT_DEPARTMENT_CHANGED") {
    return `Re-routed to ${details.newDepartmentName || "Department"}. Reason: ${details.reason || "Re-categorized"}.`;
  }

  if (action === "COMPLAINT_RESOLVED") {
    return `Marked resolved. ${details.resolutionNote ? `Note: "${details.resolutionNote}"` : ""}`;
  }

  if (action === "COMPLAINT_REOPENED") {
    return `Reopened by resident. Reason: "${details.reason || "Work incomplete"}".`;
  }

  if (action === "STAFF_CREATED") {
    return `Created account with role "${details.designation || details.staffRole || "Technician"}".`;
  }

  if (action === "STAFF_DEACTIVATED") {
    return `Deactivated account. Reason: "${details.reason || "Administrative action"}".`;
  }

  if (action === "STAFF_ASSIGNED_TO_DEPARTMENT") {
    return `Allocated ${details.assignedCount || 1} staff member(s) to department.`;
  }

  if (action === "PERMISSIONS_UPDATED") {
    const perms = details.newPermissions || [];
    return `Configured dashboard access: ${perms.length > 0 ? perms.join(", ") : "Standard access only"}.`;
  }

  if (action === "ANTI_RAGGING_STATUS_UPDATED") {
    return `Confidential case advanced to "${details.newStatus}".`;
  }

  if (action === "ANTI_RAGGING_OFFICER_ASSIGNED") {
    return `Designated ${details.assignedOfficer} as lead investigator.`;
  }

  if (action === "ANTI_RAGGING_EVIDENCE_UPLOADED") {
    return `Attached ${details.evidenceType || "media"} evidence to case vault.`;
  }

  if (action === "CONFIDENTIAL_COMPLAINT_ACCESSED" || action === "ANTI_RAGGING_CASE_ACCESSED") {
    return "Confidential record accessed and reviewed under authorized credentials.";
  }

  // Fallback: summarize top key-value pairs cleanly
  const entries = Object.entries(details)
    .filter(([k, v]) => v !== undefined && v !== null && typeof v !== "object")
    .map(([k, v]) => `${k}: ${v}`);
  if (entries.length > 0) {
    return entries.slice(0, 3).join(" · ");
  }
  return "Operational details logged.";
}

export default function AuditLogsView({ onTargetClick }) {
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search.trim(), 300);
  const [actionFilter, setActionFilter] = useState("all");
  const [roleFilter, setRoleFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [selectedLog, setSelectedLog] = useState(null);
  const [showRawJson, setShowRawJson] = useState(false);
  const [copied, setCopied] = useState(false);

  const { data: logsData, isLoading, refetch } = useQuery({
    queryKey: ["admin-audit-logs", debouncedSearch, actionFilter, roleFilter, page],
    queryFn: () => {
      let url = `/admin/audit-logs?page=${page}&limit=50`;
      if (debouncedSearch) url += `&search=${encodeURIComponent(debouncedSearch)}`;
      if (actionFilter !== "all") url += `&action=${actionFilter}`;
      if (roleFilter !== "all") url += `&actorRole=${roleFilter}`;
      return api.get(url).then(r => r.data);
    }
  });

  const logs = logsData?.logs || [];
  const total = logsData?.total || 0;
  const pages = logsData?.pages || 1;

  const handleCopyJson = (obj) => {
    navigator.clipboard.writeText(JSON.stringify(obj, null, 2));
    setCopied(true);
    toast.success("Audit JSON payload copied to clipboard");
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-4">
      {/* Search and Filters Bar */}
      <div className="p-4 rounded-2xl border border-border bg-card shadow-soft flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[280px]">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-muted-foreground" />
            <Input
              placeholder="Search Audit ID, Complaint ID, Student, Staff, Dept, Actor..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="pl-9 h-9 text-xs rounded-xl border-border bg-background"
            />
          </div>

          <select
            value={actionFilter}
            onChange={(e) => {
              setActionFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
          >
            <option value="all">All Action Types</option>
            <option value="COMPLAINT_CREATED">Complaint Submitted</option>
            <option value="COMPLAINT_ASSIGNED">Complaint Assigned</option>
            <option value="COMPLAINT_REASSIGNED">Complaint Reassigned</option>
            <option value="COMPLAINT_ESCALATED">Complaint Escalated</option>
            <option value="COMPLAINT_RESOLVED">Complaint Resolved</option>
            <option value="COMPLAINT_REOPENED">Complaint Reopened</option>
            <option value="STAFF_CREATED">Staff Created</option>
            <option value="STAFF_DEACTIVATED">Staff Deactivated</option>
            <option value="PERMISSIONS_UPDATED">Permissions Updated</option>
            <option value="DEPARTMENT_CREATED">Department Created</option>
            <option value="DEPARTMENT_UPDATED">Department Updated</option>
            <option value="ANTI_RAGGING_STATUS_UPDATED">Anti-Ragging Status</option>
          </select>

          <select
            value={roleFilter}
            onChange={(e) => {
              setRoleFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
          >
            <option value="all">All Roles</option>
            <option value="MAIN_ADMIN">Main Admin</option>
            <option value="INCHARGE">Incharge</option>
            <option value="WARDEN">Warden</option>
            <option value="HEADWARDEN">Head Warden</option>
            <option value="STAFF">Staff</option>
            <option value="STUDENT">Student</option>
            <option value="SECURITY">Security</option>
            <option value="ANTI_RAGGING">Anti-Ragging</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => refetch()} className="h-9 text-xs rounded-xl border-border cursor-pointer gap-1.5">
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh Trail</span>
          </Button>
        </div>
      </div>

      {/* Table */}
      <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-soft">
        <div className="p-4 border-b border-border flex items-center justify-between">
          <div>
            <h4 className="text-sm font-bold text-foreground">
              System-Wide Administrative Audit Trail
            </h4>
            <p className="text-xs text-muted-foreground mt-0.5">
              Immutable server-recorded log of every state change, staff allocation, and sensitive access event. Total entries: {total}
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted/40 text-muted-foreground uppercase tracking-wider font-semibold border-b border-border text-[10px]">
              <tr>
                <th className="p-3 w-40">Timestamp</th>
                <th className="p-3 w-48">Action</th>
                <th className="p-3 w-48">Performed By</th>
                <th className="p-3 w-48">Target Entity</th>
                <th className="p-3">Event Summary</th>
                <th className="p-3 text-right w-24">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-muted-foreground">Loading audit trail...</td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-muted-foreground">No audit events match the selected filters.</td>
                </tr>
              ) : (
                logs.map((log) => {
                  const actionMeta = formatActionLabel(log.action);
                  const isTargetClickable = log.target?.id && (log.target?.model === "Complaint" || log.target?.model === "Department" || log.target?.model === "AntiRaggingCase");

                  return (
                    <tr key={log._id} className="hover:bg-muted/50 transition-colors">
                      <td className="p-3 text-muted-foreground font-mono text-[11px] whitespace-nowrap">
                        {new Date(log.timestamp).toLocaleString()}
                      </td>
                      <td className="p-3">
                        <span className={`inline-block px-2 py-0.5 rounded-lg border text-[11px] font-medium whitespace-nowrap ${actionMeta.color}`}>
                          {actionMeta.label}
                        </span>
                      </td>
                      <td className="p-3">
                        <div className="font-semibold text-foreground">
                          {log.performedBy?.name || "System"}
                        </div>
                        <div className="text-[10px] text-muted-foreground font-mono">
                          {log.performedBy?.role} {log.performedBy?.email ? `· ${log.performedBy.email}` : ""}
                        </div>
                      </td>
                      <td className="p-3">
                        {isTargetClickable ? (
                          <button
                            type="button"
                            onClick={() => onTargetClick && onTargetClick(log.target.model, log.target.id)}
                            className="font-semibold text-primary hover:underline text-left cursor-pointer truncate max-w-[180px] block"
                            title={`Click to open ${log.target.model}`}
                          >
                            {log.target?.identifier || `${log.target?.model || "Internal"} Record`}
                          </button>
                        ) : (
                          <span className="font-medium text-foreground truncate max-w-[180px] block">
                            {log.target?.identifier || log.target?.model || "—"}
                          </span>
                        )}
                        <span className="text-[10px] text-muted-foreground font-mono">{log.target?.model}</span>
                      </td>
                      <td className="p-3 text-foreground">
                        {formatDetailsDescription(log)}
                      </td>
                      <td className="p-3 text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setSelectedLog(log);
                            setShowRawJson(false);
                            setCopied(false);
                          }}
                          className="h-7 px-2.5 text-xs rounded-xl cursor-pointer hover:bg-primary/10 hover:text-primary transition-colors gap-1 border-border/80 font-medium"
                          title="View structured audit dossier"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Details</span>
                        </Button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination controls */}
        {pages > 1 && (
          <div className="p-3.5 border-t border-border flex items-center justify-between text-xs text-muted-foreground bg-muted/10">
            <div>Page {page} of {pages} ({total} events)</div>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="h-8 px-2.5 rounded-xl border-border cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5 mr-1" />
                Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPage(p => Math.min(pages, p + 1))}
                disabled={page >= pages}
                className="h-8 px-2.5 rounded-xl border-border cursor-pointer"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5 ml-1" />
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Structured "View Details" Modal (Screenshot 5 requirement) */}
      <Dialog open={Boolean(selectedLog)} onOpenChange={(open) => !open && setSelectedLog(null)}>
        <DialogContent className="max-w-2xl max-h-[88vh] flex flex-col p-6">
          <DialogHeader className="border-b border-border pb-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <FileText className="size-5 text-primary" />
                <div>
                  <DialogTitle className="text-base font-bold text-foreground">
                    Audit Event Dossier
                  </DialogTitle>
                  <p className="text-[11px] text-muted-foreground">
                    {selectedLog?.timestamp ? new Date(selectedLog.timestamp).toLocaleString() : ""} · Security Audit Dossier
                  </p>
                </div>
              </div>
              {selectedLog && (
                <span className={`inline-block px-2.5 py-1 rounded-xl border text-xs font-semibold whitespace-nowrap ${formatActionLabel(selectedLog.action).color}`}>
                  {formatActionLabel(selectedLog.action).label}
                </span>
              )}
            </div>
          </DialogHeader>

          {selectedLog && (
            <div className="flex-1 overflow-y-auto space-y-4 py-2">
              {/* Event Description Card */}
              <div className="p-3.5 rounded-xl border border-border bg-muted/20 space-y-1">
                <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                  Event Narrative
                </div>
                <p className="text-xs text-foreground font-medium leading-relaxed">
                  {formatDetailsDescription(selectedLog)}
                </p>
              </div>

              {/* Actor & Target 2-Column Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                {/* Actor Details */}
                <div className="p-3.5 rounded-xl border border-border bg-card space-y-2">
                  <div className="flex items-center gap-1.5 text-muted-foreground font-semibold text-[11px]">
                    <User className="size-3.5 text-primary" />
                    <span>Actor (Performed By)</span>
                  </div>
                  <div className="space-y-1">
                    <p className="font-bold text-foreground text-sm">
                      {selectedLog.performedBy?.name || "System Automated Process"}
                    </p>
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge variant="outline" className="text-[10px] font-mono">
                        {selectedLog.performedBy?.role || "SYSTEM"}
                      </Badge>
                      <span className="text-[11px] text-muted-foreground truncate">
                        {selectedLog.performedBy?.email || "internal@pict.edu"}
                      </span>
                    </div>
                    <p className="text-[10px] text-muted-foreground font-mono pt-1">
                      Origin IP: {selectedLog.ipAddress || "::1 (Local)"}
                    </p>
                  </div>
                </div>

                {/* Target Entity Details */}
                <div className="p-3.5 rounded-xl border border-border bg-card space-y-2">
                  <div className="flex items-center gap-1.5 text-muted-foreground font-semibold text-[11px]">
                    <Building2 className="size-3.5 text-primary" />
                    <span>Target Entity</span>
                  </div>
                  <div className="space-y-1">
                    <p className="font-bold text-foreground text-sm truncate" title={selectedLog.target?.identifier}>
                      {selectedLog.target?.identifier || selectedLog.target?.model || "System Instance"}
                    </p>
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge variant="secondary" className="text-[10px] font-mono">
                        {selectedLog.target?.model || "Internal"}
                      </Badge>
                      <span className="text-[10px] text-muted-foreground font-mono">
                        Target ID: <span className="select-all">{selectedLog.target?.id ? String(selectedLog.target.id) : "N/A"}</span>
                      </span>
                    </div>
                    <p className="text-[10px] text-muted-foreground pt-1 flex items-center gap-1 font-mono">
                      <Clock className="size-3" />
                      {new Date(selectedLog.timestamp).toLocaleString()}
                    </p>
                  </div>
                </div>
              </div>

              {/* Key-Value Operational Changes & Details */}
              {selectedLog.details && Object.keys(selectedLog.details).length > 0 && (
                <div className="p-3.5 rounded-xl border border-border bg-card space-y-2">
                  <div className="text-[11px] font-semibold text-foreground flex items-center gap-1.5">
                    <Shield className="size-3.5 text-primary" />
                    <span>Operational Attributes & State Changes</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-1">
                    {Object.entries(redactSensitiveDetails(selectedLog.details))
                      .filter(([_, v]) => v !== undefined && v !== null && typeof v !== "object")
                      .map(([key, val]) => (
                        <div key={key} className="flex justify-between items-center p-2 rounded-lg bg-muted/30 border border-border/50">
                          <span className="text-muted-foreground font-mono text-[11px]">
                            {key.replace(/([A-Z])/g, " $1").replace(/^./, str => str.toUpperCase())}:
                          </span>
                          <span className="font-semibold text-foreground font-mono text-[11px] truncate max-w-[150px]" title={String(val)}>
                            {String(val)}
                          </span>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {/* Collapsible Technical Metadata & JSON Payload */}
              <div className="border border-border/80 rounded-xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowRawJson(v => !v)}
                  className="w-full px-3.5 py-2.5 bg-muted/30 hover:bg-muted/50 text-xs font-semibold text-foreground flex items-center justify-between cursor-pointer transition-colors"
                >
                  <span className="flex items-center gap-1.5">
                    <Code className="size-3.5 text-muted-foreground" />
                    Technical Audit Payload (JSON)
                  </span>
                  <span className="text-[10px] text-muted-foreground font-mono">
                    {showRawJson ? "Click to collapse" : "Click to view raw payload"}
                  </span>
                </button>

                {showRawJson && (
                  <div className="p-3 bg-slate-950 text-slate-100 border-t border-border space-y-2">
                    <div className="flex items-center justify-between text-[10px] text-slate-400">
                      <span>Server Recorded Payload</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleCopyJson(redactSensitiveDetails(selectedLog))}
                        className="h-6 px-2 text-[10px] text-slate-200 hover:text-white hover:bg-slate-800 cursor-pointer gap-1"
                      >
                        {copied ? <Check className="size-3 text-emerald-400" /> : <Copy className="size-3" />}
                        <span>{copied ? "Copied" : "Copy JSON"}</span>
                      </Button>
                    </div>
                    <pre className="text-[10px] font-mono overflow-x-auto leading-relaxed max-h-56 p-2 rounded bg-slate-900 border border-slate-800">
                      {JSON.stringify(redactSensitiveDetails(selectedLog), null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="pt-3 border-t border-border flex items-center justify-between text-[11px] text-muted-foreground">
            <span>Internal Record ID: <span className="font-mono text-foreground select-all">{selectedLog?._id}</span></span>
            <Button variant="outline" onClick={() => setSelectedLog(null)} className="h-8 text-xs rounded-xl">
              Close Dossier
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
