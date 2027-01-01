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
  Clock, User, Phone, Mail, Home, BookOpen, AlertTriangle, CheckCircle2,
  Building2, ArrowRight, UserCheck, Paperclip, MessageSquare, ExternalLink,
  ShieldAlert, RefreshCw, X, Download, Play, Eye
} from "lucide-react";
import api from "@/services/api";
import { toast } from "sonner";
import SlaBadge from "./SlaBadge";
import { getEscalationInfo } from "./escalationInfo";

export default function ComplaintDetailModal({ complaintId, open, onOpenChange, onDepartmentClick }) {
  const queryClient = useQueryClient();
  const [renderTimestamp] = useState(Date.now);
  const [activeTab, setActiveTab] = useState("overview"); // "overview" | "timeline" | "resident" | "actions"
  const [lightboxMedia, setLightboxMedia] = useState(null);

  // Administrative action states
  const [reassignStaffId, setReassignStaffId] = useState("");
  const [reassignReason, setReassignReason] = useState("");
  const [changeDeptId, setChangeDeptId] = useState("");
  const [changeDeptReason, setChangeDeptReason] = useState("");
  const [adminNoteText, setAdminNoteText] = useState("");

  const { data: complaintData, isLoading, refetch } = useQuery({
    queryKey: ["complaint-detail", complaintId],
    queryFn: () => api.get(`/complaints/${complaintId}`).then(r => r.data?.complaint || null),
    enabled: Boolean(complaintId && open)
  });

  const { data: staffList = [] } = useQuery({
    queryKey: ["admin-staff"],
    queryFn: () => api.get("/admin/staff").then(r => r.data?.staff || []),
    enabled: Boolean(open)
  });

  const { data: deptList = [] } = useQuery({
    queryKey: ["admin-departments"],
    queryFn: () => api.get("/admin/departments").then(r => r.data?.departments || []),
    enabled: Boolean(open)
  });

  // Reassign mutation
  const reassignMutation = useMutation({
    mutationFn: (data) => api.post(`/complaints/${complaintId}/reassign`, data),
    onSuccess: () => {
      toast.success("Complaint reassigned successfully");
      setReassignStaffId("");
      setReassignReason("");
      refetch();
      queryClient.invalidateQueries({ queryKey: ["admin-feed"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  // Change department mutation
  const changeDeptMutation = useMutation({
    mutationFn: (data) => api.post(`/complaints/${complaintId}/change-department`, data),
    onSuccess: () => {
      toast.success("Department updated and complaint routed");
      setChangeDeptId("");
      setChangeDeptReason("");
      refetch();
      queryClient.invalidateQueries({ queryKey: ["admin-feed"] });
      queryClient.invalidateQueries({ queryKey: ["admin-departments"] });
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  // Add admin note mutation
  const addNoteMutation = useMutation({
    mutationFn: (note) => api.post(`/complaints/${complaintId}/admin-note`, { note }),
    onSuccess: () => {
      toast.success("Administrative note recorded");
      setAdminNoteText("");
      refetch();
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  if (!open) return null;

  const complaint = complaintData;
  const student = complaint?.studentId || {};
  const assigned = complaint?.assignedTo || null;
  const dept = complaint?.departmentId || null;
  const events = complaint?.events || [];
  const statusHistory = complaint?.statusHistory || [];
  const mediaItems = complaint?.media || [];
  if (complaint?.image && !mediaItems.some(m => m.url === complaint.image)) {
    mediaItems.unshift({ url: complaint.image, type: "image" });
  }

  // Calculate elapsed time
  const createdAtDate = complaint?.createdAt ? new Date(complaint.createdAt) : null;
  const elapsedHours = createdAtDate ? Math.round((renderTimestamp - createdAtDate.getTime()) / (1000 * 60 * 60)) : 0;
  const escalationInfo = getEscalationInfo(complaint?.escalationLevel, complaint?.status, complaint?.createdAt);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto p-0">
          {/* Header */}
          <div className="p-6 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1.5 flex-1 min-w-[280px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 font-semibold">
                    Room {complaint?.doorNumber || student?.doorNumber || "General"}
                  </span>
                  <Badge variant={complaint?.status === "Resolved" ? "success" : complaint?.status === "In Progress" ? "warning" : "default"}>
                    {complaint?.status || "Pending"}
                  </Badge>
                  <SlaBadge
                    level={complaint?.escalationLevel}
                    status={complaint?.status}
                    createdAt={complaint?.createdAt}
                    onClick={() => setActiveTab("timeline")}
                  />
                  {complaint?.isConfidential && (
                    <Badge variant="destructive" className="font-bold text-[10px]">
                      Confidential
                    </Badge>
                  )}
                </div>
                <DialogTitle className="text-lg font-bold text-slate-900 dark:text-white leading-tight">
                  {isLoading ? "Loading complaint..." : complaint?.title || "Complaint Detail"}
                </DialogTitle>
                <DialogDescription className="text-xs text-slate-500">
                  Category: <strong>{complaint?.category || "General"}</strong> · Priority: <strong>{complaint?.priority === "Medium" ? "Normal" : (complaint?.priority || "Normal")}</strong> · Submitted {createdAtDate ? createdAtDate.toLocaleString() : "—"}
                </DialogDescription>
              </div>

              {/* Sub-navigation Tabs */}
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
                  onClick={() => setActiveTab("resident")}
                  className={`px-3 py-1 rounded-md transition-all cursor-pointer ${activeTab === "resident" ? "bg-white dark:bg-slate-900 shadow-sm font-bold text-slate-900 dark:text-white" : "text-slate-600 dark:text-slate-400 hover:text-slate-900"}`}
                >
                  Resident Profile
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("timeline")}
                  className={`px-3 py-1 rounded-md transition-all cursor-pointer ${activeTab === "timeline" ? "bg-white dark:bg-slate-900 shadow-sm font-bold text-slate-900 dark:text-white" : "text-slate-600 dark:text-slate-400 hover:text-slate-900"}`}
                >
                  Timeline ({events.length || statusHistory.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("actions")}
                  className={`px-3 py-1 rounded-md transition-all cursor-pointer ${activeTab === "actions" ? "bg-white dark:bg-slate-900 shadow-sm font-bold text-slate-900 dark:text-white" : "text-slate-600 dark:text-slate-400 hover:text-slate-900"}`}
                >
                  Admin Actions
                </button>
              </div>
            </div>
          </div>

          {/* Body Content */}
          <div className="p-6 space-y-6">
            {isLoading ? (
              <div className="p-12 text-center text-slate-400">Loading comprehensive complaint details...</div>
            ) : !complaint ? (
              <div className="p-12 text-center text-slate-400">Complaint record not found.</div>
            ) : (
              <>
                {/* TAB 1: OVERVIEW */}
                {activeTab === "overview" && (
                  <div className="space-y-6">
                    {/* Primary metadata grid */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {/* Department card */}
                      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
                        <div className="flex items-center justify-between text-xs text-slate-500 font-semibold uppercase">
                          <span>Department</span>
                          <Building2 className="w-4 h-4 text-blue-600" />
                        </div>
                        <div className="font-bold text-sm text-slate-900 dark:text-white">
                          {dept?.name || complaint.category || "Unassigned"}
                        </div>
                        <div className="text-xs text-slate-500 font-mono">
                          Code: {dept?.code || "GENERAL"}
                        </div>
                        {onDepartmentClick && dept?._id && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              onOpenChange(false);
                              onDepartmentClick(dept._id);
                            }}
                            className="p-0 h-6 text-xs text-blue-600 hover:text-blue-700 cursor-pointer"
                          >
                            Open Department Detail →
                          </Button>
                        )}
                      </div>

                      {/* Assigned Staff card */}
                      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
                        <div className="flex items-center justify-between text-xs text-slate-500 font-semibold uppercase">
                          <span>Assigned Staff</span>
                          <UserCheck className="w-4 h-4 text-emerald-600" />
                        </div>
                        {assigned ? (
                          <>
                            <div className="font-bold text-sm text-slate-900 dark:text-white">
                              {assigned.name}
                            </div>
                            <div className="text-xs text-slate-500">
                              {assigned.designation || assigned.staffRole || "Staff"} · {assigned.phoneNumber || "No phone"}
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono truncate">
                              {assigned.email}
                            </div>
                          </>
                        ) : (
                          <div className="text-xs text-amber-600 font-semibold italic py-2">
                            Awaiting staff assignment
                          </div>
                        )}
                      </div>

                      {/* SLA & Time Elapsed card */}
                      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
                        <div className="flex items-center justify-between text-xs text-slate-500 font-semibold uppercase">
                          <span>SLA & Response Time</span>
                          <Clock className="w-4 h-4 text-amber-600" />
                        </div>
                        <div className="font-bold text-sm text-slate-900 dark:text-white">
                          {elapsedHours} hours elapsed
                        </div>
                        <div className="text-xs text-slate-600 dark:text-slate-400">
                          {escalationInfo.description}
                        </div>
                      </div>
                    </div>

                    {/* Complaint Description */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/20 space-y-2">
                      <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider">Complaint Statement</h4>
                      <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                        {complaint.description || "No detailed description provided."}
                      </p>
                    </div>

                    {/* Media Attachments Gallery */}
                    <div className="space-y-3">
                      <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                        <Paperclip className="w-3.5 h-3.5" />
                        Supporting Attachments & Evidence ({mediaItems.length})
                      </h4>
                      {mediaItems.length === 0 ? (
                        <div className="p-6 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-400">
                          No images or video recordings uploaded for this complaint.
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                          {mediaItems.map((item, idx) => {
                            const isVid = item.type === "video" || item.url?.match(/\.(mp4|webm|mov)$/i);
                            const fileUrl = item.url.startsWith("http") ? item.url : `http://127.0.0.1:5000${item.url.startsWith("/") ? "" : "/"}${item.url}`;
                            return (
                              <div
                                key={idx}
                                className="group relative rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm"
                              >
                                {isVid ? (
                                  <div className="relative aspect-video bg-black flex items-center justify-center">
                                    <video src={fileUrl} className="w-full h-full object-cover" />
                                    <div
                                      onClick={() => setLightboxMedia({ url: fileUrl, type: "video" })}
                                      className="absolute inset-0 bg-black/40 flex items-center justify-center cursor-pointer hover:bg-black/20 transition-all"
                                    >
                                      <Play className="w-8 h-8 text-white fill-white opacity-80 group-hover:opacity-100" />
                                    </div>
                                  </div>
                                ) : (
                                  <div
                                    onClick={() => setLightboxMedia({ url: fileUrl, type: "image" })}
                                    className="relative aspect-video bg-slate-100 dark:bg-slate-800 overflow-hidden cursor-pointer"
                                  >
                                    <img
                                      src={fileUrl}
                                      alt={`Attachment ${idx + 1}`}
                                      loading="lazy"
                                      className="w-full h-full object-cover transition-transform group-hover:scale-105"
                                    />
                                    <div className="absolute inset-0 bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                      <Eye className="w-6 h-6 text-white" />
                                    </div>
                                  </div>
                                )}
                                <div className="p-2 flex items-center justify-between text-[11px] bg-slate-50 dark:bg-slate-800/60">
                                  <span className="font-medium text-slate-600 dark:text-slate-300">
                                    {isVid ? "Video" : "Image"} #{idx + 1}
                                  </span>
                                  <a
                                    href={fileUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    download
                                    className="text-blue-600 hover:text-blue-700 flex items-center gap-0.5"
                                  >
                                    <Download className="w-3 h-3" />
                                  </a>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Resolution & Student Feedback if present */}
                    {(complaint.resolutionNote || complaint.feedback?.text) && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {complaint.resolutionNote && (
                          <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-950/40 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-1">
                            <h4 className="text-xs font-bold text-emerald-800 dark:text-emerald-300 uppercase">
                              Resolution Report
                            </h4>
                            <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                              {complaint.resolutionNote}
                            </p>
                            {complaint.resolvedAt && (
                              <div className="text-[10px] text-slate-500 pt-1">
                                Resolved on: {new Date(complaint.resolvedAt).toLocaleString()}
                              </div>
                            )}
                          </div>
                        )}

                        {complaint.feedback?.text && (
                          <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-950/40 bg-blue-50/50 dark:bg-blue-950/20 space-y-1">
                            <h4 className="text-xs font-bold text-blue-800 dark:text-blue-300 uppercase">
                              Student Feedback
                            </h4>
                            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                              <span>Satisfaction:</span>
                              <Badge variant={complaint.feedback.isSatisfied ? "success" : "destructive"}>
                                {complaint.feedback.isSatisfied ? "Satisfied" : "Unsatisfied"}
                              </Badge>
                            </div>
                            <p className="text-xs text-slate-700 dark:text-slate-300">
                              "{complaint.feedback.text}"
                            </p>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Forensic Record Identification */}
                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span>Internal Record ID: <span className="font-mono text-slate-600 dark:text-slate-300 select-all">{complaint._id}</span></span>
                      <span>Department: <strong className="text-slate-600 dark:text-slate-300">{complaint.category || "General"}</strong></span>
                    </div>
                  </div>
                )}

                {/* TAB 2: RESIDENT PROFILE */}
                {activeTab === "resident" && (
                  <div className="space-y-6">
                    <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
                      <div className="flex items-center gap-3">
                        <div className="w-12 h-12 rounded-full bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 flex items-center justify-center font-bold text-lg">
                          {(student.fullName || student.name || "S").charAt(0).toUpperCase()}
                        </div>
                        <div>
                          <h3 className="text-base font-bold text-slate-900 dark:text-white">
                            {student.fullName || student.name || "Student Resident"}
                          </h3>
                          <div className="text-xs text-slate-500 font-mono">
                            PRN: {student.prn || "Not specified"} · Roll No: {student.rollNumber || "Not recorded"}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800 text-xs">
                        <div>
                          <span className="text-slate-500 block mb-0.5">Assigned Room</span>
                          <span className="font-bold text-slate-800 dark:text-slate-200 text-sm">
                            Room {student.doorNumber || complaint.doorNumber || "General"}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block mb-0.5">Branch & Academic Year</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {student.branch || "Engineering"} ({student.year || "FY"} - Div {student.classDiv || "1"})
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block mb-0.5">Joining Year</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {student.joiningYear || "—"}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block mb-0.5">Registered Email</span>
                          <span className="font-mono text-slate-800 dark:text-slate-200">
                            {student.email || "—"}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block mb-0.5">Mobile Contact</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {student.mobileNumber || "—"}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block mb-0.5">Hostel Verification</span>
                          <Badge variant={student.isVerified ? "success" : "secondary"}>
                            {student.isVerified ? "Verified Resident" : "Pending Verification"}
                          </Badge>
                        </div>
                      </div>

                      {/* Guardian & Emergency Contacts */}
                      {(student.guardianName || student.emergencyName || student.guardianPhone || student.emergencyPhone) && (
                        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
                          <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                            Emergency & Guardian Records
                          </h4>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                            {student.guardianName && (
                              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 space-y-1">
                                <span className="text-slate-500 font-medium">Guardian Contact</span>
                                <div className="font-bold text-slate-800 dark:text-slate-200">
                                  {student.guardianName} ({student.guardianRelationship || "Parent"})
                                </div>
                                <div className="text-slate-600 dark:text-slate-400 font-mono">
                                  📞 {student.guardianPhone || "Not provided"}
                                </div>
                              </div>
                            )}
                            {student.emergencyName && (
                              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40 space-y-1">
                                <span className="text-slate-500 font-medium">Emergency Contact</span>
                                <div className="font-bold text-slate-800 dark:text-slate-200">
                                  {student.emergencyName} ({student.emergencyRelationship || "Contact"})
                                </div>
                                <div className="text-slate-600 dark:text-slate-400 font-mono">
                                  📞 {student.emergencyPhone || "Not provided"}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* TAB 3: TIMELINE */}
                {activeTab === "timeline" && (
                  <div className="space-y-4">
                    <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                      Authoritative Event & Lifecycle Trail
                    </h4>
                    {events.length === 0 && statusHistory.length === 0 ? (
                      <div className="p-8 text-center text-slate-400 border border-dashed rounded-xl">
                        No events recorded for this complaint.
                      </div>
                    ) : (
                      <div className="relative border-l-2 border-blue-500/40 dark:border-blue-500/30 ml-4 space-y-6 pl-5 py-2">
                        {(events.length > 0 ? events : statusHistory).map((evt, idx) => (
                          <div key={idx} className="relative group">
                            <div className="absolute -left-[27px] top-1 w-3 h-3 rounded-full bg-blue-600 ring-4 ring-white dark:ring-slate-900" />
                            <div className="text-xs font-semibold text-slate-900 dark:text-white flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono text-blue-600 dark:text-blue-400 font-bold">
                                {evt.eventType || evt.status || "STATUS_CHANGE"}
                              </span>
                              <span className="text-[11px] text-slate-400 font-mono">
                                {new Date(evt.timestamp).toLocaleString()}
                              </span>
                            </div>
                            <p className="text-xs text-slate-700 dark:text-slate-300 mt-1 leading-relaxed">
                              {evt.note || "Stage change processed"}
                            </p>
                            <div className="text-[10px] text-slate-400 mt-1">
                              Action by: <strong className="text-slate-600 dark:text-slate-300">{evt.actor?.name || evt.actor || "System"}</strong>
                              {evt.actor?.role && ` (${evt.actor.role})`}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 4: ADMINISTRATIVE ACTIONS */}
                {activeTab === "actions" && (
                  <div className="space-y-6">
                    {/* Reassign Staff */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <h4 className="text-sm font-bold text-slate-900 dark:text-white">Reassign Staff Member</h4>
                          <p className="text-xs text-slate-500">Transfer this task to another maintenance employee with workload balancing.</p>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="text-xs font-semibold block mb-1">Select Employee</label>
                          <select
                            value={reassignStaffId}
                            onChange={(e) => setReassignStaffId(e.target.value)}
                            className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-transparent"
                          >
                            <option value="">Select Staff</option>
                            {staffList.filter(s => s.isActive).map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name} ({s.department || "General"}) · {s.activeWorkload || 0} active jobs
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="text-xs font-semibold block mb-1">Mandatory Reassignment Reason</label>
                          <Input
                            placeholder="e.g. Electrician specialized for circuit breaker repair"
                            value={reassignReason}
                            onChange={(e) => setReassignReason(e.target.value)}
                            className="h-9 text-xs"
                          />
                        </div>
                      </div>
                      <Button
                        size="sm"
                        onClick={() => reassignMutation.mutate({ newStaffId: reassignStaffId, reason: reassignReason })}
                        disabled={reassignMutation.isPending || !reassignStaffId || !reassignReason.trim()}
                        className="cursor-pointer"
                      >
                        Confirm Reassignment
                      </Button>
                    </div>

                    {/* Change Department */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
                      <div>
                        <h4 className="text-sm font-bold text-slate-900 dark:text-white">Change Department Routing</h4>
                        <p className="text-xs text-slate-500">Re-route miscategorized complaint to another operational department.</p>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="text-xs font-semibold block mb-1">Target Department</label>
                          <select
                            value={changeDeptId}
                            onChange={(e) => setChangeDeptId(e.target.value)}
                            className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-transparent"
                          >
                            <option value="">Select Department</option>
                            {deptList.filter(d => d.isActive).map((d) => (
                              <option key={d._id} value={d._id}>{d.name} ({d.code})</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="text-xs font-semibold block mb-1">Routing Reason</label>
                          <Input
                            placeholder="e.g. Issue involves electrical wiring, not plumbing"
                            value={changeDeptReason}
                            onChange={(e) => setChangeDeptReason(e.target.value)}
                            className="h-9 text-xs"
                          />
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => changeDeptMutation.mutate({ departmentId: changeDeptId, reason: changeDeptReason })}
                        disabled={changeDeptMutation.isPending || !changeDeptId}
                        className="cursor-pointer"
                      >
                        Re-route to Department
                      </Button>
                    </div>

                    {/* Add Administrative Note */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
                      <div>
                        <h4 className="text-sm font-bold text-slate-900 dark:text-white">Add Administrative Inspection Note</h4>
                        <p className="text-xs text-slate-500">Append supervisory instruction or inspection record to this complaint.</p>
                      </div>
                      <Textarea
                        placeholder="Type supervisory note here..."
                        value={adminNoteText}
                        onChange={(e) => setAdminNoteText(e.target.value)}
                        className="text-xs"
                        rows={3}
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => addNoteMutation.mutate(adminNoteText)}
                        disabled={addNoteMutation.isPending || !adminNoteText.trim()}
                        className="cursor-pointer"
                      >
                        Save Note to Trail
                      </Button>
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
      </Dialog>

      {/* Lightbox Modal for Full-Size Media */}
      {lightboxMedia && (
        <div
          onClick={() => setLightboxMedia(null)}
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4 cursor-pointer"
        >
          <div className="relative max-w-4xl max-h-[90vh] flex flex-col items-center">
            <button
              onClick={() => setLightboxMedia(null)}
              className="absolute -top-10 right-0 text-white hover:text-slate-300 cursor-pointer p-1"
            >
              <X className="w-6 h-6" />
            </button>
            {lightboxMedia.type === "video" ? (
              <video src={lightboxMedia.url} controls autoPlay className="max-w-full max-h-[80vh] rounded-lg" />
            ) : (
              <img src={lightboxMedia.url} alt="Full preview" className="max-w-full max-h-[80vh] object-contain rounded-lg" />
            )}
          </div>
        </div>
      )}
    </>
  );
}
