import React, { useState, useEffect, useContext } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ShieldAlert,
  Lock,
  EyeOff,
  AlertOctagon,
  FileCheck,
  Plus,
  Loader2,
  FileText,
  Clock,
  UserX,
  CheckCircle2,
  MessageSquare
} from "lucide-react";
import { AppShell, PageHeader } from "@/components/hms/app-shell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthContext } from "@/context/AuthContext";
import { useSocket } from "@/context/socket-context";
import { toast } from "sonner";
import { formatDateTime } from "@/components/hms/status";
import api from "@/services/api";
import { hasAntiRaggingAccess } from "@/lib/clearance";

import { LogOut } from "lucide-react";
import { useNavigate } from "react-router-dom";

export default function AntiRaggingDashboard() {
  const { user, logout } = useContext(AuthContext);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { socket } = useSocket();

  const [statusFilter, setStatusFilter] = useState("ALL");
  const [casePaging, setCasePaging] = useState({ page: 1, traversal: 0 });
  const [isCaseOpen, setIsCaseOpen] = useState(false);
  const [isNoteOpen, setIsNoteOpen] = useState(false);
  const [isActionOpen, setIsActionOpen] = useState(false);
  const [activeCase, setActiveCase] = useState(null);
  const [noteText, setNoteText] = useState("");
  const [actionForm, setActionForm] = useState({ actionType: "WRITTEN_WARNING", details: "" });
  const [busy, setBusy] = useState(false);
  const [reportPage, setReportPage] = useState(1);

  // New case form state
  const [form, setForm] = useState({
    title: "",
    description: "",
    location: "",
    severity: "SERIOUS",
    isAnonymous: true,
  });

  const { data: casesData, isLoading, error, refetch } = useQuery({
    queryKey: ["antiragging-cases", statusFilter, casePaging],
    queryFn: () => api.get("/anti-ragging/cases", {
      params: {
        page: casePaging.page,
        snapshotAt: casePaging.snapshotAt,
        status: statusFilter === "ALL" ? undefined : statusFilter
      }
    }).then((r) => r.data),
    placeholderData: previous => previous?.summary ? { summary: previous.summary } : undefined,
    staleTime: 0,
  });
  const { data: studentReports, isLoading: reportsLoading, isError: reportsError, refetch: refetchReports } = useQuery({
    queryKey: ["antiragging-student-reports", reportPage],
    queryFn: () => api.get("/anti-ragging/reports", { params: { page: reportPage } }).then(r => r.data)
  });

  const cases = casesData?.cases || [];
  const summary = casesData?.summary;
  const startCaseTraversal = () => setCasePaging(paging => ({ page: 1, traversal: paging.traversal + 1 }));

  // Socket updates
  useEffect(() => {
    if (!socket) return;
    const handleUpdate = () => {
      queryClient.invalidateQueries({ queryKey: ["antiragging-cases"] });
      queryClient.invalidateQueries({ queryKey: ["antiragging-student-reports"] });
    };
    socket.on("antiragging:created", handleUpdate);
    socket.on("antiragging:updated", handleUpdate);
    socket.on("complaint:created", handleUpdate);
    return () => {
      socket.off("antiragging:created", handleUpdate);
      socket.off("antiragging:updated", handleUpdate);
      socket.off("complaint:created", handleUpdate);
    };
  }, [socket, queryClient]);

  const openCaseFromReport = async (reportId) => {
    setBusy(true);
    try {
      await api.post(`/anti-ragging/cases/from-complaint/${reportId}`);
      setStatusFilter("ALL");
      startCaseTraversal();
      toast.success("Confidential case opened");
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not open the confidential case.");
    } finally {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["antiragging-cases"] }),
        queryClient.invalidateQueries({ queryKey: ["antiragging-student-reports"] })
      ]);
      setBusy(false);
    }
  };

  const goToCasePage = page => setCasePaging(paging => ({
    ...paging, page, snapshotAt: casesData?.snapshotAt || paging.snapshotAt
  }));

  const handleCreateCase = async (e) => {
    e.preventDefault();
    if (!form.title || !form.location) return;
    setBusy(true);
    try {
      await api.post("/anti-ragging/cases", {
        ...form,
        victimInfo: { isAnonymous: Boolean(form.isAnonymous) },
      });
      setIsCaseOpen(false);
      setStatusFilter("ALL");
      startCaseTraversal();
      setForm({ title: "", description: "", location: "", severity: "SERIOUS", isAnonymous: true });
      toast.success("Confidential anti-ragging case logged successfully");
      queryClient.invalidateQueries({ queryKey: ["antiragging-cases"] });
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to log confidential anti-ragging case");
    } finally {
      setBusy(false);
    }
  };

  const handleStatusUpdate = async (id, status) => {
    try {
      await api.patch(`/anti-ragging/cases/${id}/status`, { status });
      toast.success("Case status updated successfully");
      queryClient.invalidateQueries({ queryKey: ["antiragging-cases"] });
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to update case status");
    }
  };

  const handleAddNote = async (e) => {
    e.preventDefault();
    if (!activeCase || !noteText.trim()) return;
    setBusy(true);
    try {
      await api.post(`/anti-ragging/cases/${activeCase._id}/notes`, { note: noteText.trim() });
      setIsNoteOpen(false);
      setNoteText("");
      toast.success("Confidential squad note added");
      queryClient.invalidateQueries({ queryKey: ["antiragging-cases"] });
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to add confidential note");
    } finally {
      setBusy(false);
    }
  };

  const handleRecordAction = async (e) => {
    e.preventDefault();
    if (!activeCase || !actionForm.details.trim()) return;
    setBusy(true);
    try {
      await api.post(`/anti-ragging/cases/${activeCase._id}/actions`, actionForm);
      setIsActionOpen(false);
      setActionForm({ actionType: "WRITTEN_WARNING", details: "" });
      toast.success("Disciplinary action recorded");
      queryClient.invalidateQueries({ queryKey: ["antiragging-cases"] });
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to record squad action");
    } finally {
      setBusy(false);
    }
  };

  const nav = [
    { to: "/anti-ragging-dashboard", label: "Confidential Cases", icon: ShieldAlert },
  ];

  if (!hasAntiRaggingAccess(user) || error?.response?.status === 403) {
    return (
      <AppShell
        product="Anti-Ragging Squad"
        roleLabel="Confidential Protection Vault"
        userName={user?.fullName || "Staff"}
        userSubtitle={user?.email}
        nav={[]}
      >
        <div className="flex flex-col items-center justify-center p-12 text-center space-y-4 my-auto">
          <div className="w-16 h-16 rounded-full bg-red-100 dark:bg-red-950/50 flex items-center justify-center text-red-600">
            <Lock className="w-8 h-8" />
          </div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">Access Denied: Strictly Confidential Anti-Ragging Vault</h2>
          <p className="text-sm text-slate-500 max-w-md">
            This workspace is restricted to the Hostel In-charge, Main Admin, and staff granted Anti-Ragging access.
          </p>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell
      product="Anti-Ragging Squad"
      roleLabel="Confidential Protection Vault"
      userName={user?.fullName || "Squad Official"}
      userSubtitle={user?.email}
      nav={nav}
      actions={
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5 text-xs"
          onClick={async () => {
            await logout();
            navigate("/");
          }}
        >
          <LogOut className="size-3.5" /> Sign out
        </Button>
      }
    >
      <PageHeader
        title="Anti-Ragging Investigation Vault"
        description="Air-gapped confidential case tracking, victim identity protection, and disciplinary actions."
        action={
          <Button onClick={() => setIsCaseOpen(true)} className="gap-2 bg-red-600 hover:bg-red-700 text-white">
            <Plus className="size-4" /> Open Confidential Case
          </Button>
        }
      />

      {/* Strict Confidentiality Warning Banner */}
      <div className="mt-4 rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-xs font-semibold text-red-900 dark:text-red-300 flex items-start gap-3">
        <Lock className="size-5 shrink-0 text-red-600 mt-0.5" />
        <div>
          <p className="font-bold text-sm">STRICT STATUTORY CONFIDENTIALITY BARRIER</p>
          <p className="mt-0.5 opacity-90">
            Access to this vault is restricted by law to the Anti-Ragging Committee, Main Admin, and Hostel Incharge.
            General wardens, maintenance staff, and students are strictly blocked from viewing these records.
          </p>
        </div>
      </div>

      {/* KPI Stats */}
      <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-semibold uppercase tracking-wider">Active Investigations</span>
            <AlertOctagon className="size-4 text-amber-500" />
          </div>
          <p className="mt-2 text-3xl font-extrabold text-foreground">{summary?.active ?? "—"}</p>
          <span className="text-xs text-muted-foreground">Under active squad review</span>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-semibold uppercase tracking-wider">High Risk Cases</span>
            <ShieldAlert className="size-4 text-red-500" />
          </div>
          <p className="mt-2 text-3xl font-extrabold text-red-600 dark:text-red-400">{summary?.highRisk ?? "—"}</p>
          <span className="text-xs text-muted-foreground">Requires immediate disciplinary hearing</span>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-semibold uppercase tracking-wider">Total Vault Records</span>
            <FileCheck className="size-4 text-emerald-500" />
          </div>
          <p className="mt-2 text-3xl font-extrabold text-foreground">{summary?.total ?? "—"}</p>
          <span className="text-xs text-muted-foreground">Encrypted audit registry</span>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="mt-8 flex flex-wrap items-center gap-2 border-b border-border pb-4">
        <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground mr-2">Case Status:</span>
        {["ALL", "CONFIDENTIAL_REPORTED", "UNDER_INVESTIGATION", "HEARING_SCHEDULED", "ACTION_TAKEN", "CLOSED"].map((s) => (
          <Button
            key={s}
            size="sm"
            variant={statusFilter === s ? "default" : "outline"}
            onClick={() => {
              setStatusFilter(s);
              startCaseTraversal();
            }}
            className="text-xs h-8 px-2.5"
          >
            {s.replace(/_/g, " ")}
          </Button>
        ))}
      </div>

      <section className="mt-8 space-y-3" aria-labelledby="confidential-reports-heading">
        <h2 id="confidential-reports-heading" className="text-lg font-semibold">Confidential student reports</h2>
        {reportsLoading && <p role="status">Loading student reports…</p>}
        {reportsError && (
          <p role="alert">Could not load student reports. <Button variant="outline" onClick={() => refetchReports()}>Retry</Button></p>
        )}
        {studentReports?.reports.length === 0 && <p className="text-sm text-muted-foreground">No student reports awaiting review.</p>}
        {studentReports?.reports.map(report => (
          <article key={report._id} className="space-y-2 rounded-xl border border-border bg-card p-4">
            <h3 className="font-medium">{report.title}</h3>
            <p className="text-sm">{report.description}</p>
            <p className="text-sm text-muted-foreground">
              {report.studentId?.fullName || report.studentId?.name || "Student record unavailable"} · {report.doorNumber}
            </p>
            <Button variant="outline" disabled={busy} onClick={() => openCaseFromReport(report._id)}>Open case from report</Button>
          </article>
        ))}
        {(reportPage > 1 || studentReports?.pages > 1) && (
          <div className="flex items-center gap-3">
            <Button variant="outline" disabled={reportPage <= 1} onClick={() => setReportPage(page => page - 1)}>Previous reports</Button>
            <span className="text-sm">Page {reportPage}</span>
            <Button variant="outline" disabled={reportPage >= (studentReports?.pages || 1)} onClick={() => setReportPage(page => page + 1)}>Next reports</Button>
          </div>
        )}
      </section>

      {/* Cases List */}
      <div className="mt-6 space-y-4">
        {isLoading || (casesData && !casesData.cases) ? (
          <div className="flex justify-center p-12">
            <Loader2 className="size-6 animate-spin text-primary" />
          </div>
        ) : error ? (
          <div role="alert" className="flex flex-wrap items-center gap-3">
            <p>Could not load confidential cases.</p>
            <Button variant="outline" onClick={() => refetch()}>Retry cases</Button>
          </div>
        ) : cases.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-12 text-center text-muted-foreground">
            <EyeOff className="mx-auto size-8 text-muted-foreground mb-2" />
            <p className="font-semibold text-foreground">
              {casePaging.page > 1 ? "No cases on this page" : "No confidential cases match this view"}
            </p>
          </div>
        ) : (
          cases.map((c) => (
            <div
              key={c._id}
              className="rounded-xl border border-red-500/30 bg-card p-5 space-y-3 shadow-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-red-600 bg-red-500/10 px-2 py-0.5 rounded border border-red-500/20">
                      {c.referenceId || c.caseNumber}
                    </span>
                    <span className="min-w-0 break-words font-bold text-base text-foreground">{c.title}</span>
                    <Badge variant="destructive" className="text-[10px] font-extrabold">
                      {c.severity}
                    </Badge>
                    <Badge variant="outline" className="text-[10px]">
                      {c.status.replace(/_/g, " ")}
                    </Badge>
                    {(c.isAnonymous || c.victimInfo?.isAnonymous) && (
                      <Badge variant="secondary" className="text-[10px] gap-1">
                        <EyeOff className="size-2.5" /> Anonymous Complainant
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground flex flex-wrap items-center gap-3">
                    <span>Location: <strong>{c.location}</strong></span>
                    <span>Logged: {formatDateTime(c.createdAt)}</span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-xs h-8 gap-1.5"
                    onClick={() => {
                      setActiveCase(c);
                      setIsNoteOpen(true);
                    }}
                  >
                    <MessageSquare className="size-3.5" /> Note
                  </Button>

                  <Button
                    size="sm"
                    variant="outline"
                    className="text-xs h-8 gap-1.5"
                    onClick={() => {
                      setActiveCase(c);
                      setIsActionOpen(true);
                    }}
                  >
                    <FileCheck className="size-3.5" /> Record Action
                  </Button>

                  {c.status !== "CLOSED" && (
                    <Button
                      size="sm"
                      className="text-xs h-8 bg-emerald-600 hover:bg-emerald-700 text-white"
                      onClick={() => handleStatusUpdate(c._id, "CLOSED")}
                    >
                      Close Case
                    </Button>
                  )}
                </div>
              </div>

              {c.description && (
                <p className="text-sm text-foreground/90 bg-muted/30 p-3 rounded-lg border border-border/40">
                  {c.description}
                </p>
              )}

              {/* Investigation Notes Section */}
              {c.investigationNotes && c.investigationNotes.length > 0 && (
                <div className="pt-2 border-t border-border/40 space-y-1.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Investigation Notes:
                  </span>
                  <div className="space-y-1">
                    {c.investigationNotes.map((n, idx) => (
                      <div key={idx} className="text-xs text-muted-foreground flex items-center gap-2">
                        <span className="font-semibold text-foreground">{n.author || "Officer"}:</span>
                        <span>{n.note}</span>
                        <span className="text-[10px] opacity-70">({formatDateTime(n.timestamp)})</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Actions Taken Section */}
              {c.actionsTaken && c.actionsTaken.length > 0 && (
                <div className="pt-2 border-t border-border/40 space-y-1.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-red-700 dark:text-red-400">
                    Squad Disciplinary Actions:
                  </span>
                  <div className="space-y-1">
                    {c.actionsTaken.map((act, idx) => (
                      <div key={idx} className="text-xs text-muted-foreground flex items-center gap-2">
                        <Badge variant="outline" className="text-[9px] py-0">{act.actionType}</Badge>
                        <span className="text-foreground">{act.details}</span>
                        <span className="text-[10px] opacity-70">({new Date(act.timestamp).toLocaleDateString()})</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={startCaseTraversal}>Refresh cases</Button>
        {(casePaging.page > 1 || casesData?.pages > 1) && (
          <>
            <Button variant="outline" disabled={casePaging.page <= 1} onClick={() => goToCasePage(casePaging.page - 1)}>Previous cases</Button>
            {casesData?.cases && (
              <span className="text-sm" role="status">
                Page {casePaging.page} of {Math.max(casesData.pages, 1)} ({casesData.total} cases)
              </span>
            )}
            <Button variant="outline" disabled={casePaging.page >= (casesData?.pages || 1)} onClick={() => goToCasePage(casePaging.page + 1)}>Next cases</Button>
          </>
        )}
      </div>

      {/* Log Case Dialog */}
      <Dialog open={isCaseOpen} onOpenChange={setIsCaseOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>File Anti-Ragging Investigation Case</DialogTitle>
            <DialogDescription>Record the location, severity and details of the reported incident.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateCase} className="space-y-4 mt-2">
            <div className="space-y-1.5">
              <Label htmlFor="case-title">Case Title / Incident Code</Label>
              <Input
                id="case-title"
                required
                placeholder="e.g. Verbal harassment complaint Floor 2"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="case-loc">Incident location</Label>
              <Input
                id="case-loc"
                required
                placeholder="e.g. Room 204 or Common Dining Area"
                value={form.location}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="case-sev">Severity Assessment</Label>
              <select
                id="case-sev"
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                value={form.severity}
                onChange={(e) => setForm({ ...form, severity: e.target.value })}
              >
                <option value="CRITICAL_EMERGENCY">Critical Emergency (Immediate Suspension & FIR)</option>
                <option value="SEVERE">Severe (Formal Committee Action)</option>
                <option value="SERIOUS">Serious (Inquiry & Counseling)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="case-desc">Confidential Narrative & Statements</Label>
              <textarea
                id="case-desc"
                rows={3}
                required
                className="w-full rounded-md border border-input bg-background p-2 text-sm"
                placeholder="Confidential case details..."
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setIsCaseOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy} className="bg-red-600 hover:bg-red-700 text-white">
                {busy ? <Loader2 className="size-4 animate-spin mr-1" /> : null} File Vault Case
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Add Note Dialog */}
      <Dialog open={isNoteOpen} onOpenChange={setIsNoteOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add Squad Investigation Note</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleAddNote} className="space-y-4 mt-2">
            <div className="space-y-1.5">
              <Label htmlFor="note">Confidential Investigation Note</Label>
              <textarea
                id="note"
                rows={3}
                required
                className="w-full rounded-md border border-input bg-background p-2 text-sm"
                placeholder="Enter confidential finding..."
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setIsNoteOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? <Loader2 className="size-4 animate-spin mr-1" /> : null} Save Note
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Record Action Dialog */}
      <Dialog open={isActionOpen} onOpenChange={setIsActionOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Record Disciplinary Action Taken</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleRecordAction} className="space-y-4 mt-2">
            <div className="space-y-1.5">
              <Label htmlFor="act-type">Action Category</Label>
              <select
                id="act-type"
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                value={actionForm.actionType}
                onChange={(e) => setActionForm({ ...actionForm, actionType: e.target.value })}
              >
                <option value="WRITTEN_WARNING">Written Warning</option>
                <option value="PARENT_NOTIFICATION">Parent Notification</option>
                <option value="SUSPENSION">Hostel / College Suspension</option>
                <option value="EXPULSION">Expulsion</option>
                <option value="POLICE_FIR">Police FIR Filed</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="act-det">Disciplinary Committee Findings & Ruling</Label>
              <textarea
                id="act-det"
                rows={3}
                required
                className="w-full rounded-md border border-input bg-background p-2 text-sm"
                placeholder="Record action details..."
                value={actionForm.details}
                onChange={(e) => setActionForm({ ...actionForm, details: e.target.value })}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setIsActionOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy} className="bg-red-600 hover:bg-red-700 text-white">
                {busy ? <Loader2 className="size-4 animate-spin mr-1" /> : null} Record Ruling
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
