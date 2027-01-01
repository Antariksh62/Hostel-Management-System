import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Lock, ShieldAlert, User, Phone, Mail, Home, Clock, AlertTriangle,
  CheckCircle2, Plus, FileText, Paperclip, Printer, Play, Eye, Download
} from "lucide-react";
import api from "@/services/api";
import { getMediaUrl } from "@/lib/media";
import { toast } from "sonner";

const escapePrintText = (value) => String(value ?? "")
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;");

export default function AntiRaggingDetailModal({ caseId, open, onOpenChange }) {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState("overview"); // "overview" | "timeline" | "evidence" | "actions"
  const [lightboxMedia, setLightboxMedia] = useState(null);

  // Administrative action states
  const [assignOfficerId, setAssignOfficerId] = useState("");
  const [newStatus, setNewStatus] = useState("");
  const [resolutionSummary, setResolutionSummary] = useState("");
  const [newNoteText, setNewNoteText] = useState("");
  const [actionType, setActionType] = useState("STATEMENT_RECORDED");
  const [actionDetails, setActionDetails] = useState("");
  const [evidenceUrl, setEvidenceUrl] = useState("");
  const [evidenceType, setEvidenceType] = useState("image");

  const { data: caseData, isLoading, refetch } = useQuery({
    queryKey: ["anti-ragging-detail", caseId],
    queryFn: () => api.get(`/anti-ragging/cases/${caseId}`).then(r => r.data || null),
    enabled: Boolean(caseId && open)
  });

  const { data: staffList = [] } = useQuery({
    queryKey: ["admin-staff"],
    queryFn: () => api.get("/admin/staff").then(r => r.data?.staff || []),
    enabled: Boolean(open)
  });

  // Assign officer mutation
  const assignOfficerMutation = useMutation({
    mutationFn: (officerId) => api.patch(`/anti-ragging/cases/${caseId}/assign`, { officerId }),
    onSuccess: () => {
      toast.success("Investigation officer assigned");
      refetch();
      queryClient.invalidateQueries({ queryKey: ["admin-anti-ragging"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  // Update status mutation
  const updateStatusMutation = useMutation({
    mutationFn: (data) => api.patch(`/anti-ragging/cases/${caseId}/status`, data),
    onSuccess: () => {
      toast.success("Case status updated");
      refetch();
      queryClient.invalidateQueries({ queryKey: ["admin-anti-ragging"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  // Add note mutation
  const addNoteMutation = useMutation({
    mutationFn: (note) => api.post(`/anti-ragging/cases/${caseId}/notes`, { note }),
    onSuccess: () => {
      toast.success("Investigation note recorded");
      setNewNoteText("");
      refetch();
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  // Record action mutation
  const recordActionMutation = useMutation({
    mutationFn: (data) => api.post(`/anti-ragging/cases/${caseId}/actions`, data),
    onSuccess: () => {
      toast.success("Action taken recorded");
      setActionDetails("");
      refetch();
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  // Add evidence mutation
  const addEvidenceMutation = useMutation({
    mutationFn: (data) => api.post(`/anti-ragging/cases/${caseId}/evidence`, data),
    onSuccess: () => {
      toast.success("Evidence attachment recorded");
      setEvidenceUrl("");
      refetch();
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  // Handle print case report
  const handlePrintReport = async () => {
    try {
      const res = await api.get(`/anti-ragging/cases/${caseId}/export`);
      const report = res.data?.report;
      if (!report) return;

      const printWindow = window.open("", "_blank");
      if (!printWindow) {
        toast.error("Please allow popups to print the case report");
        return;
      }

      printWindow.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
          <title>${escapePrintText(report.referenceId || report.caseNumber)} - Confidential Anti-Ragging Report</title>
          <style>
            body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 40px; color: #1e293b; line-height: 1.5; }
            .header { text-align: center; border-bottom: 2px solid #dc2626; padding-bottom: 20px; margin-bottom: 25px; }
            .logo { font-size: 20px; font-weight: 800; color: #0f172a; }
            .sub { font-size: 14px; font-weight: 700; color: #dc2626; letter-spacing: 1px; margin-top: 5px; }
            .notice { font-size: 11px; background: #fee2e2; color: #991b1b; padding: 8px; border-radius: 6px; margin-top: 10px; font-weight: 600; }
            .section { margin-bottom: 20px; }
            .title { font-size: 13px; font-weight: 800; text-transform: uppercase; color: #475569; border-bottom: 1px solid #e2e8f0; padding-bottom: 5px; margin-bottom: 10px; }
            .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; font-size: 12px; }
            .field-label { font-weight: 600; color: #64748b; }
            .field-val { font-weight: 700; color: #0f172a; }
            .timeline-item { padding: 8px 0; border-bottom: 1px solid #f1f5f9; font-size: 12px; }
            .timestamp { font-size: 11px; color: #94a3b8; font-family: monospace; }
            .footer { margin-top: 40px; padding-top: 20px; border-top: 1px solid #cbd5e1; font-size: 11px; color: #64748b; display: flex; justify-content: space-between; }
          </style>
        </head>
        <body>
          <div class="header">
            <div class="logo">${escapePrintText(report.institution)}</div>
            <div class="sub">${escapePrintText(report.header)}</div>
            <div class="notice">⚠️ ${escapePrintText(report.statutoryNotice)}</div>
          </div>

          <div class="section">
            <div class="title">1. Incident Overview</div>
            <div class="grid">
              <div><span class="field-label">Case Reference:</span> <span class="field-val">${escapePrintText(report.referenceId || report.caseNumber)}</span></div>
              <div><span class="field-label">Current Status:</span> <span class="field-val">${escapePrintText(report.status)}</span></div>
              <div><span class="field-label">Severity Level:</span> <span class="field-val">${escapePrintText(report.severity)}</span></div>
              <div><span class="field-label">Incident Location:</span> <span class="field-val">${escapePrintText(report.location)}</span></div>
              <div><span class="field-label">Date of Incident:</span> <span class="field-val">${escapePrintText(new Date(report.incidentDate).toLocaleString())}</span></div>
              <div><span class="field-label">Date Reported:</span> <span class="field-val">${escapePrintText(new Date(report.reportedDate).toLocaleString())}</span></div>
            </div>
            <div style="margin-top: 10px;">
              <span class="field-label">Incident Description:</span>
              <p style="font-size: 12px; margin-top: 4px; background: #f8fafc; padding: 10px; border-radius: 6px;">${escapePrintText(report.description)}</p>
            </div>
          </div>

          <div class="section">
            <div class="title">2. Complainant / Victim Record</div>
            ${report.victimInfo?.isAnonymous ? `
              <div style="font-size: 12px; font-weight: 700; color: #dc2626;">Anonymous Complainant — Protected under Statutory Whistleblowing Regulations</div>
            ` : `
              <div class="grid">
                <div><span class="field-label">Student Name:</span> <span class="field-val">${escapePrintText(report.victimInfo?.name || "Not provided")}</span></div>
                <div><span class="field-label">PRN / Roll:</span> <span class="field-val">${escapePrintText(report.victimInfo?.prn || "Not provided")}</span></div>
                <div><span class="field-label">Room Number:</span> <span class="field-val">Room ${escapePrintText(report.victimInfo?.roomNumber || "Not provided")}</span></div>
                <div><span class="field-label">Contact:</span> <span class="field-val">${escapePrintText(report.victimInfo?.contactNumber || "Not provided")}</span></div>
              </div>
            `}
          </div>

          <div class="section">
            <div class="title">3. Accused / Persons Involved</div>
            ${(report.accusedInfo || []).length === 0 ? `<div style="font-size: 12px; color: #64748b;">No specific named accused students recorded.</div>` : `
              <div style="font-size: 12px;">
                ${report.accusedInfo.map((a, i) => `<div>#${i + 1} - <strong>${escapePrintText(a.name)}</strong> (PRN: ${escapePrintText(a.prn || "—")} | Room: ${escapePrintText(a.roomNumber || "—")} | Year: ${escapePrintText(a.year || "—")})</div>`).join("")}
              </div>
            `}
          </div>

          <div class="section">
            <div class="title">4. Assigned Investigation Officer</div>
            <div class="grid">
              <div><span class="field-label">Designated Officer:</span> <span class="field-val">${escapePrintText(report.assignedOfficer?.name || "Unassigned")}</span></div>
              <div><span class="field-label">Designation:</span> <span class="field-val">${escapePrintText(report.assignedOfficer?.designation || "Committee Member")}</span></div>
              <div><span class="field-label">Officer Email:</span> <span class="field-val">${escapePrintText(report.assignedOfficer?.email || "—")}</span></div>
            </div>
          </div>

          <div class="section">
            <div class="title">5. Actions Taken & Formal Hearings</div>
            ${(report.actionsTaken || []).length === 0 ? `<div style="font-size: 12px; color: #64748b;">No formal actions recorded yet.</div>` : `
              ${report.actionsTaken.map(a => `
                <div class="timeline-item">
                  <span class="timestamp">${escapePrintText(new Date(a.timestamp).toLocaleString())}</span> —
                  <strong>${escapePrintText(a.actionType)}</strong>: ${escapePrintText(a.details)} (Decided by: ${escapePrintText(a.decidedBy)})
                </div>
              `).join("")}
            `}
          </div>

          <div class="section">
            <div class="title">6. Confidential Investigation Notes</div>
            ${(report.investigationNotes || []).length === 0 ? `<div style="font-size: 12px; color: #64748b;">No investigation notes recorded.</div>` : `
              ${report.investigationNotes.map(n => `
                <div class="timeline-item">
                  <span class="timestamp">${escapePrintText(new Date(n.timestamp).toLocaleString())}</span> —
                  <strong>${escapePrintText(n.author)} (${escapePrintText(n.authorRole)})</strong>: ${escapePrintText(n.note)}
                </div>
              `).join("")}
            `}
          </div>

          <div class="section">
            <div class="title">7. Resolution Status</div>
            <div style="font-size: 12px;">
              <div><span class="field-label">Final Outcome:</span> <span class="field-val">${escapePrintText(report.resolutionSummary || "Under Active Investigation")}</span></div>
              ${report.resolvedAt ? `<div><span class="field-label">Resolved On:</span> <span class="field-val">${escapePrintText(new Date(report.resolvedAt).toLocaleString())}</span></div>` : ""}
            </div>
          </div>

          <div class="footer">
            <div>Report Generated: ${escapePrintText(new Date(report.generatedAt).toLocaleString())}</div>
            <div>Generated by: ${escapePrintText(report.generatedBy?.name)} (${escapePrintText(report.generatedBy?.role)})</div>
            <div>Sign / Seal: _______________________</div>
          </div>
        </body>
        </html>
      `);
      printWindow.document.close();
      printWindow.focus();
      setTimeout(() => printWindow.print(), 300);
    } catch (err) {
      toast.error("Failed to generate printable report: " + err.message);
    }
  };

  if (!open) return null;

  const caseRecord = caseData?.caseRecord;
  const victimProfile = caseData?.victimProfile;
  const victim = caseRecord?.victimInfo || {};
  const accused = caseRecord?.accusedInfo || [];
  const notes = caseRecord?.investigationNotes || [];
  const actions = caseRecord?.actionsTaken || [];
  const media = caseRecord?.evidenceMedia || [];
  const officer = caseRecord?.assignedOfficer;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto p-0">
          {/* Header */}
          <div className="p-6 border-b border-red-200 dark:border-red-950/60 bg-red-50/60 dark:bg-red-950/20">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1.5 flex-1 min-w-[280px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs px-2 py-0.5 rounded bg-red-600 text-white font-bold tracking-wider">
                    {caseRecord?.referenceId || caseRecord?.caseNumber || "ARC"}
                  </span>
                  <Badge variant="destructive" className="font-bold text-xs">
                    {caseRecord?.severity || "SERIOUS"}
                  </Badge>
                  <Badge variant="outline" className="text-xs font-semibold">
                    {caseRecord?.status || "CONFIDENTIAL_REPORTED"}
                  </Badge>
                  <span className="text-[11px] font-semibold text-red-700 dark:text-red-400 flex items-center gap-1">
                    <Lock className="w-3.5 h-3.5" />
                    Statutory Confidential
                  </span>
                </div>
                <DialogTitle className="text-xl font-bold text-slate-900 dark:text-white leading-tight">
                  {isLoading ? "Loading confidential case..." : caseRecord?.title || "Anti-Ragging Incident Case"}
                </DialogTitle>
                <DialogDescription className="text-xs text-slate-600 dark:text-slate-400">
                  Location: <strong>{caseRecord?.location || "Hostel Campus"}</strong> · Incident Date: {caseRecord?.incidentDate ? new Date(caseRecord.incidentDate).toLocaleString() : "—"}
                </DialogDescription>
              </div>

              {/* Sub-nav Tabs */}
              <div className="flex items-center gap-1 bg-red-100/70 dark:bg-slate-800 p-1 rounded-lg text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setActiveTab("overview")}
                  className={`px-3 py-1 rounded-md transition-all cursor-pointer ${activeTab === "overview" ? "bg-white dark:bg-slate-900 shadow-sm font-bold text-slate-900 dark:text-white" : "text-slate-600 dark:text-slate-400 hover:text-slate-900"}`}
                >
                  Case Overview
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("evidence")}
                  className={`px-3 py-1 rounded-md transition-all cursor-pointer ${activeTab === "evidence" ? "bg-white dark:bg-slate-900 shadow-sm font-bold text-slate-900 dark:text-white" : "text-slate-600 dark:text-slate-400 hover:text-slate-900"}`}
                >
                  Evidence ({media.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("timeline")}
                  className={`px-3 py-1 rounded-md transition-all cursor-pointer ${activeTab === "timeline" ? "bg-white dark:bg-slate-900 shadow-sm font-bold text-slate-900 dark:text-white" : "text-slate-600 dark:text-slate-400 hover:text-slate-900"}`}
                >
                  Investigation History ({notes.length + actions.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("actions")}
                  className={`px-3 py-1 rounded-md transition-all cursor-pointer ${activeTab === "actions" ? "bg-white dark:bg-slate-900 shadow-sm font-bold text-slate-900 dark:text-white" : "text-slate-600 dark:text-slate-400 hover:text-slate-900"}`}
                >
                  Actions & Disposal
                </button>
              </div>
            </div>
          </div>

          {/* Body Content */}
          <div className="p-6 space-y-6">
            {isLoading ? (
              <div className="p-12 text-center text-slate-400">Loading confidential vault record...</div>
            ) : !caseRecord ? (
              <div className="p-12 text-center text-slate-400">Case record not found.</div>
            ) : (
              <>
                {/* TAB 1: OVERVIEW */}
                {activeTab === "overview" && (
                  <div className="space-y-6">
                    {/* Incident Statement */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 space-y-2">
                      <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider">Reported Incident Statement</h4>
                      <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                        {caseRecord.description}
                      </p>
                    </div>

                    {/* Complainant / Victim Profile */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                          <User className="w-3.5 h-3.5 text-blue-600" />
                          Complainant / Target Student Record
                        </h4>
                        {victim.isAnonymous && (
                          <Badge variant="destructive" className="text-[10px]">
                            Whistleblower Anonymous Protection Active
                          </Badge>
                        )}
                      </div>

                      {victim.isAnonymous ? (
                        <div className="p-4 rounded-lg bg-red-50 dark:bg-red-950/20 text-xs text-red-800 dark:text-red-300">
                          Student chose anonymous reporting. Identifying personal records are withheld by statutory protocol.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 text-xs">
                          <div>
                            <span className="text-slate-400 block mb-0.5">Full Name</span>
                            <span className="font-bold text-slate-900 dark:text-white">
                              {victimProfile?.fullName || victim.name || "Not provided"}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-400 block mb-0.5">PRN / Student ID</span>
                            <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                              {victimProfile?.prn || victim.prn || "Not provided"}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-400 block mb-0.5">Roll Number</span>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {victimProfile?.rollNumber || "Not provided"}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-400 block mb-0.5">Room & Floor</span>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              Room {victimProfile?.doorNumber || victim.roomNumber || "Not provided"}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-400 block mb-0.5">Branch & Year</span>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {victimProfile?.branch ? `${victimProfile.branch} (${victimProfile.year || "FY"})` : "Not provided"}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-400 block mb-0.5">Contact Number</span>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {victimProfile?.mobileNumber || victim.contactNumber || "Not provided"}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Accused / Involved Students */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
                      <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-red-600" />
                        Accused / Persons of Interest ({accused.length})
                      </h4>
                      {accused.length === 0 ? (
                        <div className="text-xs text-slate-400 italic">No specific named accused students recorded in initial filing.</div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {accused.map((a, i) => (
                            <div key={i} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 text-xs space-y-1">
                              <div className="font-bold text-slate-900 dark:text-white">{a.name}</div>
                              <div className="text-slate-500">
                                PRN: {a.prn || "—"} · Room: {a.roomNumber || "—"} · Year: {a.year || "—"}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Assigned Investigation Officer Card */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                          Assigned Investigation Officer
                        </h4>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setActiveTab("actions")}
                          className="h-7 text-xs cursor-pointer"
                        >
                          {officer ? "Reassign Officer" : "Assign Officer"}
                        </Button>
                      </div>
                      {officer ? (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                          <div>
                            <span className="text-slate-400 block mb-0.5">Officer Name</span>
                            <span className="font-bold text-slate-900 dark:text-white">{officer.name}</span>
                          </div>
                          <div>
                            <span className="text-slate-400 block mb-0.5">Designation</span>
                            <span className="font-semibold">{officer.designation || officer.staffRole || "Squad Officer"}</span>
                          </div>
                          <div>
                            <span className="text-slate-400 block mb-0.5">Contact</span>
                            <span className="font-mono">{officer.email || officer.phoneNumber || "—"}</span>
                          </div>
                        </div>
                      ) : (
                        <div className="text-xs text-amber-600 italic">
                          No investigation officer assigned yet. Action required.
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* TAB 2: EVIDENCE */}
                {activeTab === "evidence" && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <h4 className="text-sm font-bold text-slate-900 dark:text-white">Supporting Evidence & Digital Attachments</h4>
                        <p className="text-xs text-slate-500">Images, videos, and documentation submitted by complainant or squad officers.</p>
                      </div>
                    </div>

                    {media.length === 0 ? (
                      <div className="p-8 text-center text-slate-400 border border-dashed rounded-xl">
                        No digital evidence or files attached to this report.
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        {media.map((item, idx) => {
                          const isVid = item.type === "video" || item.url?.match(/\.(mp4|webm|mov)$/i);
                          const fileUrl = getMediaUrl(item.url);
                          return (
                            <div key={idx} className="group relative rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm">
                              {isVid ? (
                                <div className="relative aspect-video bg-black flex items-center justify-center">
                                  <video src={fileUrl} className="w-full h-full object-cover" />
                                  <div
                                    onClick={() => setLightboxMedia({ url: fileUrl, type: "video" })}
                                    className="absolute inset-0 bg-black/40 flex items-center justify-center cursor-pointer hover:bg-black/20"
                                  >
                                    <Play className="w-8 h-8 text-white fill-white opacity-80 group-hover:opacity-100" />
                                  </div>
                                </div>
                              ) : (
                                <div
                                  onClick={() => setLightboxMedia({ url: fileUrl, type: "image" })}
                                  className="relative aspect-video bg-slate-100 dark:bg-slate-800 overflow-hidden cursor-pointer"
                                >
                                  <img src={fileUrl} alt={`Evidence ${idx + 1}`} loading="lazy" className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                                  <div className="absolute inset-0 bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                    <Eye className="w-6 h-6 text-white" />
                                  </div>
                                </div>
                              )}
                              <div className="p-2 flex items-center justify-between text-[11px] bg-slate-50 dark:bg-slate-800/60">
                                <span className="font-medium text-slate-600 dark:text-slate-300">
                                  {isVid ? "Video" : "Image"} #{idx + 1}
                                </span>
                                <a href={fileUrl} target="_blank" rel="noreferrer" download className="text-red-600 hover:text-red-700">
                                  <Download className="w-3.5 h-3.5" />
                                </a>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Upload new evidence */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 space-y-3">
                      <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase">
                        Attach Additional Evidence Reference
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <Input
                          placeholder="Evidence URL (e.g. /uploads/...)"
                          value={evidenceUrl}
                          onChange={(e) => setEvidenceUrl(e.target.value)}
                          className="sm:col-span-2 h-9 text-xs"
                        />
                        <select
                          value={evidenceType}
                          onChange={(e) => setEvidenceType(e.target.value)}
                          className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-white dark:bg-slate-900"
                        >
                          <option value="image">Image Attachment</option>
                          <option value="video">Video Recording</option>
                          <option value="document">Document / PDF</option>
                        </select>
                      </div>
                      <Button
                        size="sm"
                        onClick={() => addEvidenceMutation.mutate({ url: evidenceUrl, type: evidenceType })}
                        disabled={addEvidenceMutation.isPending || !evidenceUrl.trim()}
                        className="cursor-pointer"
                      >
                        Attach Evidence
                      </Button>
                    </div>
                  </div>
                )}

                {/* TAB 3: INVESTIGATION HISTORY */}
                {activeTab === "timeline" && (
                  <div className="space-y-6">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white">Chronological Case Timeline & Notes</h4>
                      <p className="text-xs text-slate-500">Append-only record of statements recorded, committee hearings, and status transitions.</p>
                    </div>

                    {/* Timeline */}
                    <div className="relative border-l-2 border-red-500/40 ml-4 space-y-5 pl-5 py-2">
                      {/* Initial filing */}
                      <div className="relative">
                        <div className="absolute -left-[27px] top-1 w-3 h-3 rounded-full bg-red-600 ring-4 ring-white dark:ring-slate-900" />
                        <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center justify-between">
                          <span className="font-mono text-red-600 font-bold">CASE_REPORTED</span>
                          <span className="text-[11px] text-slate-400 font-mono">
                            {new Date(caseRecord.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-xs text-slate-700 dark:text-slate-300 mt-1">
                          Confidential report filed: "{caseRecord.title}" with severity {caseRecord.severity}
                        </p>
                      </div>

                      {/* Actions taken */}
                      {actions.map((act, i) => (
                        <div key={`act-${i}`} className="relative">
                          <div className="absolute -left-[27px] top-1 w-3 h-3 rounded-full bg-blue-600 ring-4 ring-white dark:ring-slate-900" />
                          <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center justify-between">
                            <span className="font-mono text-blue-600 font-bold">{act.actionType}</span>
                            <span className="text-[11px] text-slate-400 font-mono">
                              {new Date(act.timestamp).toLocaleString()}
                            </span>
                          </div>
                          <p className="text-xs text-slate-700 dark:text-slate-300 mt-1">{act.details}</p>
                          <div className="text-[10px] text-slate-400 mt-0.5">Decided by: {act.decidedBy}</div>
                        </div>
                      ))}

                      {/* Notes */}
                      {notes.map((n, i) => (
                        <div key={`note-${i}`} className="relative">
                          <div className="absolute -left-[27px] top-1 w-3 h-3 rounded-full bg-purple-600 ring-4 ring-white dark:ring-slate-900" />
                          <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center justify-between">
                            <span className="font-mono text-purple-600 font-bold">INVESTIGATION_NOTE</span>
                            <span className="text-[11px] text-slate-400 font-mono">
                              {new Date(n.timestamp).toLocaleString()}
                            </span>
                          </div>
                          <p className="text-xs text-slate-700 dark:text-slate-300 mt-1 whitespace-pre-wrap">{n.note}</p>
                          <div className="text-[10px] text-slate-400 mt-0.5">Author: {n.author} ({n.authorRole})</div>
                        </div>
                      ))}
                    </div>

                    {/* Add new note */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
                      <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase">
                        Add Confidential Investigation Entry
                      </h4>
                      <Textarea
                        placeholder="Record investigation findings, witness statements, or committee observations..."
                        value={newNoteText}
                        onChange={(e) => setNewNoteText(e.target.value)}
                        className="text-xs"
                        rows={3}
                      />
                      <Button
                        size="sm"
                        onClick={() => addNoteMutation.mutate(newNoteText)}
                        disabled={addNoteMutation.isPending || !newNoteText.trim()}
                        className="cursor-pointer"
                      >
                        Append Investigation Note
                      </Button>
                    </div>
                  </div>
                )}

                {/* TAB 4: ACTIONS & DISPOSAL */}
                {activeTab === "actions" && (
                  <div className="space-y-6">
                    {/* Assign Investigation Officer */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
                      <div>
                        <h4 className="text-sm font-bold text-slate-900 dark:text-white">Designate Investigation Officer</h4>
                        <p className="text-xs text-slate-500">Assign designated Anti-Ragging committee member or senior warden as lead investigator.</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={assignOfficerId}
                          onChange={(e) => setAssignOfficerId(e.target.value)}
                          className="flex-1 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-transparent"
                        >
                          <option value="">Select Lead Officer...</option>
                          {staffList.filter(s => s.isActive && s.antiRaggingCleared).map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name} ({s.designation || s.staffRole}) · {s.department || "General"}
                            </option>
                          ))}
                        </select>
                        <Button
                          size="sm"
                          onClick={() => assignOfficerMutation.mutate(assignOfficerId)}
                          disabled={assignOfficerMutation.isPending || !assignOfficerId}
                          className="cursor-pointer"
                        >
                          Assign Lead Officer
                        </Button>
                      </div>
                    </div>

                    {/* Record Formal Action */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
                      <div>
                        <h4 className="text-sm font-bold text-slate-900 dark:text-white">Record Action Taken / Hearing</h4>
                        <p className="text-xs text-slate-500">Formally document committee hearings, disciplinary sanctions, or parent conferences.</p>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="text-xs font-semibold block mb-1">Action Type</label>
                          <select
                            value={actionType}
                            onChange={(e) => setActionType(e.target.value)}
                            className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-transparent"
                          >
                            <option value="STATEMENT_RECORDED">Statement Recorded</option>
                            <option value="HEARING_SCHEDULED">Committee Hearing Scheduled</option>
                            <option value="HEARING_HELD">Committee Hearing Held</option>
                            <option value="WARNING_LETTER_ISSUED">Formal Warning Letter Issued</option>
                            <option value="HOSTEL_SUSPENSION_ORDERED">Hostel Suspension Ordered</option>
                            <option value="COUNSELING_MANDATED">Psychological Counseling Mandated</option>
                            <option value="POLICE_FIR_RECOMMENDED">Police FIR Recommendation</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-xs font-semibold block mb-1">Details & Decision Notes</label>
                          <Input
                            placeholder="e.g. Formal inquiry held in Principal Office with both parents"
                            value={actionDetails}
                            onChange={(e) => setActionDetails(e.target.value)}
                            className="h-9 text-xs"
                          />
                        </div>
                      </div>
                      <Button
                        size="sm"
                        onClick={() => recordActionMutation.mutate({ actionType, details: actionDetails })}
                        disabled={recordActionMutation.isPending || !actionDetails.trim()}
                        className="cursor-pointer"
                      >
                        Record Formal Action
                      </Button>
                    </div>

                    {/* Update Status / Close Case */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
                      <div>
                        <h4 className="text-sm font-bold text-slate-900 dark:text-white">Update Case Status & Disposal</h4>
                        <p className="text-xs text-slate-500">Advance case stage or close inquiry with mandatory resolution summary.</p>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="text-xs font-semibold block mb-1">Target Status</label>
                          <select
                            value={newStatus || caseRecord.status}
                            onChange={(e) => setNewStatus(e.target.value)}
                            className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-transparent"
                          >
                            <option value="CONFIDENTIAL_REPORTED">CONFIDENTIAL_REPORTED</option>
                            <option value="UNDER_INVESTIGATION">UNDER_INVESTIGATION</option>
                            <option value="HEARING_SCHEDULED">HEARING_SCHEDULED</option>
                            <option value="ACTION_TAKEN">ACTION_TAKEN</option>
                            <option value="CLOSED">CLOSED</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-xs font-semibold block mb-1">Mandatory Resolution / Reason</label>
                          <Input
                            placeholder="Mandatory summary for closing or changing status"
                            value={resolutionSummary}
                            onChange={(e) => setResolutionSummary(e.target.value)}
                            className="h-9 text-xs"
                          />
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => updateStatusMutation.mutate({ status: newStatus || caseRecord.status, resolutionSummary })}
                        disabled={updateStatusMutation.isPending || (!resolutionSummary.trim() && (newStatus === "CLOSED" || newStatus === "ACTION_TAKEN"))}
                        className="cursor-pointer"
                      >
                        Commit Status Update
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          <DialogFooter className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-between">
            <Button
              variant="outline"
              size="sm"
              onClick={handlePrintReport}
              className="text-xs font-semibold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5 mr-1.5" />
              Print / Export Case Report
            </Button>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(lightboxMedia)} onOpenChange={(isOpen) => !isOpen && setLightboxMedia(null)}>
        <DialogContent className="max-w-4xl">
          <DialogTitle className="pr-8">Evidence preview</DialogTitle>
          <DialogDescription className="sr-only">Confidential case attachment</DialogDescription>
          {lightboxMedia?.type === "video" ? (
            <video src={lightboxMedia.url} controls autoPlay className="mx-auto max-w-full max-h-[75vh] rounded-lg" />
          ) : lightboxMedia && (
            <img src={lightboxMedia.url} alt="Full preview" className="mx-auto max-w-full max-h-[75vh] object-contain rounded-lg" />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
