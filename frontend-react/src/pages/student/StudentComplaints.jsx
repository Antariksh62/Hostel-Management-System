import React, { useContext, useEffect, useState, useCallback } from "react";
import { ClipboardList, Plus, Loader2, CheckCircle2, AlertCircle, Shield } from "lucide-react";
import { toast } from "sonner";

import { EmptyState, ErrorState, PageHeader } from "@/components/hms/app-shell";
import { ComplaintCard, securityReportStatus } from "@/components/hms/complaint-card";
import { MediaGallery } from "@/components/hms/media-gallery";
import { MediaUploader } from "@/components/hms/media-uploader";
import { ComplaintHeader, ComplaintMeta, DetailSection, ResolutionSummary } from "@/components/hms/complaint-detail";
import { ComplaintTimeline } from "@/components/hms/complaint-timeline";
import { formatDateTime } from "@/components/hms/status";
import { Button } from "@/components/ui/button";
import QuickServiceReporter from "@/components/hms/QuickServiceReporter";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { AuthContext } from "@/context/AuthContext";
import { useSocket } from "@/context/socket-context";
import api from "@/services/api";

const DEFAULT_DEPARTMENTS = [
  { label: "Plumbing (Plumbers — Taps, Water, Leakages)", value: "Plumbing", name: "Plumbing", code: "PLUMBING" },
  { label: "Electrical (Electricians — Lights, Fans, Sockets)", value: "Electrical", name: "Electrical", code: "ELECTRICAL" },
  { label: "Workshop / Furniture (Carpenters — Desks, Chairs, Beds, Doors)", value: "Workshop", name: "Workshop", code: "WORKSHOP" },
  { label: "Housekeeping & Cleaning (Cleaning Staff — Corridors, Washrooms)", value: "Cleaning", name: "Cleaning", code: "CLEANING" },
  { label: "Wi-Fi & Internet (Network Specialists)", value: "Wi-Fi", name: "Wi-Fi", code: "WIFI" },
  { label: "Campus Security & Safety (Security Officers)", value: "Security", name: "Security", code: "SECURITY" },
  { label: "Anti-Ragging (Strictly Confidential Committee)", value: "Anti-Ragging", name: "Anti-Ragging", code: "ANTI_RAGGING" },
];

const generateSubmissionKey = () => (
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `sub-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`
);

const ANTI_RAGGING_CONFIRM_PHRASE = "I CONFIRM THIS IS AN ANTI-RAGGING COMPLAINT";

const complaintId = (complaint) => String(complaint?._id || complaint?.id || "");
const complaintVersion = (complaint) => complaint?.version ?? complaint?.__v;

function isOlderVersion(incomingVersion, current) {
  const currentVersion = complaintVersion(current);
  return incomingVersion != null && currentVersion != null && Number(incomingVersion) < Number(currentVersion);
}

export default function StudentComplaints() {
  const { user } = useContext(AuthContext);
  const { socket, isConnected } = useSocket();

  const [complaints, setComplaints] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(null);
  const [openNew, setOpenNew] = useState(false);
  const [selected, setSelected] = useState(null);

  const isResident = user?.isHostelResident !== false;

  // New Complaint Form & Idempotency Key
  const [configuredDepartments, setConfiguredDepartments] = useState([]);
  const [department, setDepartment] = useState(isResident ? "Plumbing" : "Anti-Ragging");
  const [intakeCategoryId, setIntakeCategoryId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [attachments, setAttachments] = useState([]);
  const [intakeCategories, setIntakeCategories] = useState([]);
  const [customFields, setCustomFields] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [submissionKey, setSubmissionKey] = useState(generateSubmissionKey);
  const [showAntiRaggingConfirm, setShowAntiRaggingConfirm] = useState(false);
  const [antiRaggingConfirmInput, setAntiRaggingConfirmInput] = useState("");

  const isAntiRaggingSelected = (() => {
    const deptList = configuredDepartments.length > 0 ? configuredDepartments : DEFAULT_DEPARTMENTS;
    const deptObj = deptList.find(d => d.value === department || d.name === department || d.code === department);
    const norm = String(department || "").trim().toLowerCase();
    return deptObj?.code === "ANTI_RAGGING" || norm === "anti-ragging" || norm === "anti ragging" || norm === "ragging";
  })();

  const isAntiRaggingPhraseValid = antiRaggingConfirmInput.trim() === ANTI_RAGGING_CONFIRM_PHRASE;

  const handleDepartmentChange = (nextDept) => {
    setDepartment(nextDept);
    setIntakeCategoryId("");
    const deptList = configuredDepartments.length > 0 ? configuredDepartments : DEFAULT_DEPARTMENTS;
    const deptObj = deptList.find(d => d.value === nextDept || d.name === nextDept || d.code === nextDept);
    const norm = String(nextDept || "").trim().toLowerCase();
    const nextIsAntiRagging = deptObj?.code === "ANTI_RAGGING" || norm === "anti-ragging" || norm === "anti ragging" || norm === "ragging";
    if (!nextIsAntiRagging) {
      setShowAntiRaggingConfirm(false);
      setAntiRaggingConfirmInput("");
    }
    setCustomFields({});
  };

  const categoryChoices = isResident && !isAntiRaggingSelected && department !== "Security"
    ? intakeCategories.filter((c) => c.departmentName === department && !c.isConfidential && c.name !== department)
    : [];
  const activeIntake = categoryChoices.find((c) => c.id === intakeCategoryId) ||
    intakeCategories.find((c) => c.name === department);

  // Feedback State for selected complaint
  const [feedbackSatisfied, setFeedbackSatisfied] = useState(null);
  const [feedbackText, setFeedbackText] = useState("");
  const [feedbackFiles, setFeedbackFiles] = useState([]);
  const [feedbackSubmitting, setFeedbackSubmitting] = useState(false);

  const fetchMyComplaints = useCallback(async () => {
    try {
      setFetchError(null);
      const res = await api.get("/complaints/my-complaints");
      const latest = res.data || [];
      setComplaints(previous => {
        const displayed = new Map(previous.map(complaint => [complaintId(complaint), complaint]));
        return latest.map(complaint => {
          const current = displayed.get(complaintId(complaint));
          return isOlderVersion(complaintVersion(complaint), current) ? current : complaint;
        });
      });
      setSelected(current => {
        if (!current) return current;
        const refreshed = latest.find(complaint => complaintId(complaint) === complaintId(current));
        return refreshed && !isOlderVersion(complaintVersion(refreshed), current) ? refreshed : current;
      });
    } catch (err) {
      console.error("Failed to fetch complaints:", err);
      setFetchError(err.response?.data?.message || "Could not load your complaints. Please try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMyComplaints();
    api.get("/complaints/departments")
      .then((res) => {
        if (res.data?.departments && res.data.departments.length > 0) {
          setConfiguredDepartments(
            res.data.departments.map((d) => ({
              id: d._id || d.id,
              name: d.name,
              code: d.code,
              label: `${d.name}${d.description ? ` (${d.description})` : ''}`,
              value: d.name
            }))
          );
        }
      })
      .catch(() => { });
    api.get("/complaints/categories")
      .then((res) => setIntakeCategories(res.data?.categories || []))
      .catch(() => { });
  }, [fetchMyComplaints]);

  useEffect(() => {
    if (isConnected) fetchMyComplaints();
  }, [isConnected, fetchMyComplaints]);

  // Real-time socket updates
  useEffect(() => {
    if (!socket) return;
    const myId = String(user?.id || user?._id || "");

    const handleCreated = (payload) => {
      const newComplaint = payload?.complaint || payload;
      if (!newComplaint) return;
      const sId = String(newComplaint.studentId?._id || newComplaint.studentId || "");
      if (sId === myId) {
        setComplaints((prev) => {
          const exists = prev.some((c) => String(c._id || c.id) === String(newComplaint._id || newComplaint.id));
          return exists ? prev : [newComplaint, ...prev];
        });
      }
    };

    const applyComplaintUpdate = (payload, fallback) => {
      const updatedComplaint = payload?.complaint;
      const targetId = String(payload?.complaintId || complaintId(updatedComplaint));
      const incomingVersion = payload?.version ?? complaintVersion(updatedComplaint);

      const merge = (current) => {
        if (!current || complaintId(current) !== targetId || isOlderVersion(incomingVersion, current)) {
          return current;
        }
        return {
          ...current,
          ...(updatedComplaint || fallback(current)),
          ...(incomingVersion != null ? { version: incomingVersion } : {})
        };
      };

      setComplaints((previous) => previous.map(merge));
      setSelected(merge);
    };

    const handleStatusUpdated = (payload) => applyComplaintUpdate(payload, (current) => ({
      status: payload?.status || current.status
    }));

    const handleAssigned = (payload) => applyComplaintUpdate(payload, (current) => ({
      status: payload?.status || "In Progress",
      assignedTo: payload?.assignedTo || current.assignedTo
    }));

    const handleDeleted = (payload) => {
      const targetId = String(payload?.complaintId || "");
      setComplaints((prev) => prev.filter((c) => String(c._id || c.id) !== targetId));
      setSelected((prev) => (prev && String(prev._id || prev.id) === targetId ? null : prev));
    };

    socket.on("complaint:created", handleCreated);
    socket.on("complaint:status-updated", handleStatusUpdated);
    socket.on("complaint:assigned", handleAssigned);
    socket.on("complaint:deleted", handleDeleted);
    socket.on("security:report-updated", fetchMyComplaints);

    return () => {
      socket.off("complaint:created", handleCreated);
      socket.off("complaint:status-updated", handleStatusUpdated);
      socket.off("complaint:assigned", handleAssigned);
      socket.off("complaint:deleted", handleDeleted);
      socket.off("security:report-updated", fetchMyComplaints);
    };
  }, [socket, user, fetchMyComplaints]);

  // Submit New Complaint (core submission after any required confirmation)
  async function executeSubmitComplaint() {
    if (submitting) return; // Prevent accidental double submissions
    setSubmitting(true);
    try {
      const deptList = configuredDepartments.length > 0 ? configuredDepartments : DEFAULT_DEPARTMENTS;
      const deptObj = deptList.find(d => d.value === department || d.name === department || d.code === department);

      const fd = new FormData();
      fd.append("title", title.trim());
      fd.append("description", description.trim());
      if (deptObj) {
        if (deptObj.id) fd.append("departmentId", deptObj.id);
        if (deptObj.code) fd.append("departmentCode", deptObj.code);
        fd.append("departmentName", deptObj.name || department);
        fd.append("department", deptObj.name || department);
      } else {
        fd.append("department", department);
      }
      fd.append("category", activeIntake?.name || deptObj?.name || department);
      if (Object.keys(customFields).length) fd.append("customFields", JSON.stringify(customFields));
      fd.append("idempotencyKey", submissionKey);
      if (user?.doorNumber) {
        fd.append("doorNumber", user.doorNumber);
      }

      // Attach real files
      attachments.forEach((att) => {
        if (att.file) {
          if (att.type === "video") {
            fd.append("video", att.file);
          } else {
            fd.append("images", att.file);
          }
        }
      });

      const res = await api.post("/complaints", fd, {
        headers: {
          "Content-Type": "multipart/form-data",
          "X-Idempotency-Key": submissionKey
        },
      });

      if (res.data?.isDuplicate) {
        toast.info(res.data?.message || "Complaint already recorded.");
      } else {
        toast.success("Complaint submitted successfully!");
      }

      setTitle("");
      setDescription("");
      setAttachments([]);
      setShowAntiRaggingConfirm(false);
      setAntiRaggingConfirmInput("");
      setOpenNew(false);
      // Generate a fresh unique submission key for the next complaint
      setSubmissionKey(generateSubmissionKey());

      const createdComplaint = res.data?.complaint || res.data;
      if (createdComplaint && createdComplaint._id) {
        setComplaints((prev) => {
          const exists = prev.some((c) => c._id === createdComplaint._id);
          return exists ? prev : [createdComplaint, ...prev];
        });
      } else {
        fetchMyComplaints();
      }
    } catch (err) {
      // Intentionally keep submissionKey, form data, and attachments unchanged so retrying works safely
      setShowAntiRaggingConfirm(false);
      setOpenNew(true);
      if (!err.response) {
        toast.warning("Network issue. Server outcome unknown — please check your complaints list or retry.");
      } else {
        toast.error(err.response?.data?.message || "Failed to submit complaint.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitComplaint(e) {
    e.preventDefault();
    if (submitting) return;
    if (!title.trim() || !description.trim()) {
      toast.error("Please enter a title and description.");
      return;
    }

    if (isAntiRaggingSelected) {
      setAntiRaggingConfirmInput("");
      setOpenNew(false);
      setShowAntiRaggingConfirm(true);
      return;
    }

    await executeSubmitComplaint();
  }

  // Submit Feedback
  async function handleSubmitFeedback(e) {
    e.preventDefault();
    if (!selected) return;

    if (feedbackSatisfied === false) {
      if (!feedbackText.trim()) {
        toast.error("Please provide an explanation of why the issue is not resolved.");
        return;
      }
      if (!feedbackFiles || feedbackFiles.length === 0) {
        toast.error("At least 1 image or video is required as evidence if not satisfied.");
        return;
      }
    }

    setFeedbackSubmitting(true);
    try {
      const fd = new FormData();
      fd.append("isSatisfied", feedbackSatisfied);
      if (feedbackText.trim()) {
        fd.append("text", feedbackText.trim());
      }

      feedbackFiles.forEach((att) => {
        const rawFile = att.file || att;
        if (rawFile instanceof File || rawFile instanceof Blob) {
          if (att.type === "video" || (rawFile.type && rawFile.type.startsWith("video/"))) {
            fd.append("video", rawFile);
          } else {
            fd.append("images", rawFile);
          }
        }
      });

      await api.post(`/complaints/${selected._id || selected.id}/feedback`, fd);

      toast.success(
        feedbackSatisfied
          ? "Thank you for your feedback!"
          : "Complaint reopened for further maintenance."
      );

      setFeedbackSatisfied(null);
      setFeedbackText("");
      setFeedbackFiles([]);
      setSelected(null);
      fetchMyComplaints();
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to submit feedback.");
    } finally {
      setFeedbackSubmitting(false);
    }
  }

  return (
    <>
      <PageHeader
        title="My complaints"
        description="Every request you have raised, newest first."
        action={
          <Button className="min-h-11" onClick={() => setOpenNew(true)}>
            <Plus className="mr-1 size-4" aria-hidden />
            New complaint
          </Button>
        }
      />

      <div className="mb-6">
        <QuickServiceReporter
          onComplaintSubmitted={(created) => {
            if (created) {
              setComplaints((prev) => [created, ...prev.filter((c) => String(c._id || c.id) !== String(created._id || created.id))]);
            }
          }}
        />
      </div>

      {loading ? (
        <div className="flex justify-center py-16 text-muted-foreground">
          <Loader2 className="size-6 animate-spin" />
        </div>
      ) : fetchError && complaints.length === 0 ? (
        <ErrorState
          title="Could not load complaints"
          description={fetchError}
          onRetry={() => {
            setLoading(true);
            fetchMyComplaints();
          }}
        />
      ) : complaints.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="No complaints yet"
          description="Report a maintenance problem and track its progress here."
          action={<Button onClick={() => setOpenNew(true)}>Report a problem</Button>}
        />
      ) : (
        <div className="space-y-3">
          {complaints.map((c) => (
            <ComplaintCard
              key={c._id || c.id}
              complaint={c}
              onClick={() => {
                setSelected(c);
                setFeedbackSatisfied(null);
                setFeedbackText("");
                setFeedbackFiles([]);
              }}
            />
          ))}
        </div>
      )}

      {/* New Complaint Dialog */}
      <Dialog open={openNew} onOpenChange={setOpenNew}>
        <DialogContent className="w-[calc(100vw-1.5rem)] sm:w-[92vw] sm:max-w-[680px] max-h-[90dvh] overflow-y-auto overflow-x-hidden p-4 sm:p-6 box-border">
          <DialogHeader className="pr-6 text-left">
            <DialogTitle>{isResident ? "Report a problem" : "Submit Confidential Incident Report"}</DialogTitle>
            <DialogDescription className="break-words">
              {isResident
                ? `Let the maintenance team or Anti-Ragging committee know what needs attention in room ${user?.doorNumber || "your room"}.`
                : "Submit a confidential incident report directly to the institutional Anti-Ragging Committee."}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmitComplaint} className="space-y-4 min-w-0 w-full">
            {department === "Anti-Ragging" && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-900/50 dark:bg-amber-950/40 p-3 text-xs text-amber-900 dark:text-amber-200 break-words">
                <p className="font-semibold mb-1">🛡️ Strictly Confidential Anti-Ragging Case</p>
                <p>This report bypasses general hostel wardens and maintenance employees. It is routed directly and exclusively to the authorized PICT Anti-Ragging Committee and Central Executive Authority.</p>
              </div>
            )}

            <div className="space-y-1.5 min-w-0 w-full">
              <Label htmlFor="dept" className="font-semibold text-foreground">Responsible Department <span className="text-destructive">*</span></Label>
              <Select value={department} onValueChange={handleDepartmentChange}>
                <SelectTrigger id="dept" className="h-11 w-full min-w-0 font-medium text-left">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-w-[calc(100vw-2rem)]">
                  {(isResident
                    ? (configuredDepartments.length > 0 ? configuredDepartments : DEFAULT_DEPARTMENTS)
                    : [
                        { label: "Anti-Ragging (Strictly Confidential Committee)", value: "Anti-Ragging", code: "ANTI_RAGGING" },
                        { label: "Campus Security & Safety (Security Officers)", value: "Security", code: "SECURITY" },
                      ]
                  ).map((d) => (
                    <SelectItem key={d.code || d.value} value={d.value} className="whitespace-normal break-words">
                      {d.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground italic break-words whitespace-normal leading-relaxed">
                {isResident
                  ? "* The student's department selection is the definitive routing decision. Your complaint will be routed immediately to this department and auto-assigned to an active technician."
                  : "* Non-resident institutional reporting is restricted to safety and confidential anti-ragging incident routes."}
              </p>
            </div>

            {categoryChoices.length > 0 && (
              <div className="space-y-1.5">
                <Label htmlFor="complaint-category">Category</Label>
                <Select value={intakeCategoryId || "department-default"} onValueChange={(value) => {
                  setIntakeCategoryId(value === "department-default" ? "" : value);
                  setCustomFields({});
                }}>
                  <SelectTrigger id="complaint-category" className="h-11 w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="department-default">General report</SelectItem>
                    {categoryChoices.map((entry) => <SelectItem key={entry.id} value={entry.id}>{entry.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-1.5 min-w-0 w-full">
              <Label htmlFor="title">Summary</Label>
              <Input
                id="title"
                required
                maxLength={100}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Bathroom tap leaking constantly"
                className="h-11 w-full min-w-0 box-border"
              />
            </div>

            <div className="space-y-1.5 min-w-0 w-full">
              <Label htmlFor="desc">Details</Label>
              <Textarea
                id="desc"
                required
                rows={3}
                maxLength={600}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe where the problem is and how long it's been happening..."
                className="w-full min-w-0 box-border resize-y"
              />
            </div>

            {(activeIntake?.intakeSchema || []).map((field) => (
              <div key={field.key} className="space-y-1.5 min-w-0 w-full">
                <Label htmlFor={`intake-${field.key}`}>{field.label}{field.required ? " *" : ""}</Label>
                {field.type === "select" ? (
                  <Select value={customFields[field.key] || ""} onValueChange={(value) => setCustomFields((prev) => ({ ...prev, [field.key]: value }))}>
                    <SelectTrigger id={`intake-${field.key}`} className="h-11 w-full"><SelectValue placeholder="Select" /></SelectTrigger>
                    <SelectContent>
                      {(field.options || []).map((option) => <SelectItem key={option} value={option}>{option}</SelectItem>)}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    id={`intake-${field.key}`}
                    type={field.type === "number" ? "number" : "text"}
                    required={Boolean(field.required)}
                    value={customFields[field.key] || ""}
                    onChange={(e) => setCustomFields((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  />
                )}
              </div>
            ))}
            {activeIntake?.workflow?.requireAfterPhoto && (
              <p className="text-xs text-muted-foreground">Staff must attach an after photo before this complaint can be marked resolved.</p>
            )}

            <div className="space-y-1.5 min-w-0 w-full">
              <Label>Photos or video (optional)</Label>
              <MediaUploader attachments={attachments} onChange={setAttachments} />
            </div>

            <DialogFooter className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 w-full">
              <Button type="button" variant="outline" onClick={() => setOpenNew(false)} className="w-full sm:w-auto">
                Cancel
              </Button>
              <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
                {submitting ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
                Submit complaint
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Anti-Ragging Explicit Type-to-Confirm Dialog */}
      <Dialog
        open={showAntiRaggingConfirm}
        onOpenChange={(open) => {
          if (submitting) return;
          setShowAntiRaggingConfirm(open);
          if (!open) {
            setAntiRaggingConfirmInput("");
            setOpenNew(true);
          }
        }}
      >
        <DialogContent className="w-[calc(100vw-1.5rem)] sm:w-[92vw] sm:max-w-[540px] max-h-[90dvh] overflow-y-auto overflow-x-hidden p-4 sm:p-6 box-border">
          <DialogHeader className="pr-6 text-left">
            <DialogTitle className="flex items-center gap-2 text-base sm:text-lg">
              <Shield className="size-5 text-amber-600 shrink-0" />
              <span>Confirm Anti-Ragging Report</span>
            </DialogTitle>
            <DialogDescription className="break-words text-left">
              You have selected <strong>Anti-Ragging</strong> as the responsible department.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 min-w-0 w-full text-sm">
            <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed break-words">
              Anti-Ragging reports are handled through a confidential reporting and investigation process.
              Please confirm that you intend to submit this report under the Anti-Ragging category.
            </p>

            <div className="space-y-2 min-w-0 w-full">
              <p className="text-xs font-medium text-foreground">To continue, type:</p>
              <div className="rounded-lg border border-border bg-muted/50 px-3 py-2.5 font-mono text-xs sm:text-sm font-semibold text-foreground select-all break-words">
                {ANTI_RAGGING_CONFIRM_PHRASE}
              </div>
            </div>

            <div className="space-y-1.5 min-w-0 w-full">
              <Label htmlFor="anti-ragging-confirm-input" className="text-xs font-semibold">
                Confirmation phrase <span className="text-destructive">*</span>
              </Label>
              <Input
                id="anti-ragging-confirm-input"
                type="text"
                autoComplete="off"
                value={antiRaggingConfirmInput}
                onChange={(e) => setAntiRaggingConfirmInput(e.target.value)}
                placeholder="Type the confirmation phrase exactly..."
                disabled={submitting}
                className="h-11 w-full min-w-0 box-border font-mono text-xs sm:text-sm"
              />
              {antiRaggingConfirmInput.length > 0 && !isAntiRaggingPhraseValid && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">
                  Please match the confirmation phrase above exactly.
                </p>
              )}
            </div>
          </div>

          <DialogFooter className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 w-full">
            <Button
              type="button"
              variant="outline"
              disabled={submitting}
              onClick={() => {
                setShowAntiRaggingConfirm(false);
                setAntiRaggingConfirmInput("");
                setOpenNew(true);
              }}
              className="w-full sm:w-auto"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={submitting || !isAntiRaggingPhraseValid}
              onClick={executeSubmitComplaint}
              className="w-full sm:w-auto"
            >
              {submitting ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
              Confirm and Submit
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Complaint Detail Dialog */}
      <Dialog open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          {selected && (
            <div className="space-y-6">
              <DialogHeader>
                <ComplaintHeader complaint={selected} showStatus={!selected.securityDeskIntake} />
              </DialogHeader>

              <ComplaintMeta
                items={[
                  { label: "Room", value: `Room ${selected.doorNumber || selected.room || user?.doorNumber || "—"}` },
                  { label: "Category", value: selected.category },
                  { label: "Reported", value: formatDateTime(selected.createdAt) },
                  { label: "Assigned to", value: selected.assignedTo?.name || "Unassigned" },
                ]}
              />

              <DetailSection title="Description">
                <p className="text-sm leading-relaxed text-foreground">{selected.description}</p>
              </DetailSection>

              {(selected.media?.length > 0 || selected.attachments?.length > 0 || selected.image) && (
                <DetailSection title="Evidence">
                  <MediaGallery
                    media={selected.media}
                    image={selected.image}
                    attachments={selected.attachments}
                  />
                </DetailSection>
              )}

              {selected.securityDeskIntake ? (
                <DetailSection title="Security report status">
                  <p>{securityReportStatus(selected)}</p>
                  {selected.securityIncident?.resolutionSummary && <p>{selected.securityIncident.resolutionSummary}</p>}
                </DetailSection>
              ) : (
                <DetailSection title="Timeline">
                  <ComplaintTimeline complaint={selected} variant="student" />
                </DetailSection>
              )}

              {!selected.securityDeskIntake && <ResolutionSummary complaint={selected} />}
              {!selected.securityDeskIntake && selected.afterPhotos?.length > 0 && (
                <DetailSection title="Photos after repair">
                  <MediaGallery media={selected.afterPhotos.map((url) => ({ url, type: "image" }))} />
                </DetailSection>
              )}

              {/* Feedback Section if Resolved */}
              {!selected.securityDeskIntake && (selected.status === "Resolved" || selected.status === "resolved") && (
                <DetailSection title="Resolution Feedback">
                  {selected.roommateConfirmation?.message ? (
                    <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/10 p-3.5 text-sm">
                      <div className="flex items-center gap-2 font-medium text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="size-4" />
                        <span>Room Confirmed Working</span>
                      </div>
                      <p className="mt-1.5 text-xs text-muted-foreground">
                        {selected.roommateConfirmation.message}
                      </p>
                    </div>
                  ) : selected.lifecycleState !== "AWAITING_STUDENT_CONFIRMATION" && selected.feedback?.isSatisfied != null ? (
                    <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
                      <div className="flex items-center gap-2 font-medium">
                        {selected.feedback.isSatisfied ? (
                          <>
                            <CheckCircle2 className="size-4 text-[var(--hms-success)]" />
                            <span>Marked satisfied by you</span>
                          </>
                        ) : (
                          <>
                            <AlertCircle className="size-4 text-amber-500" />
                            <span>Marked unsatisfied by you</span>
                          </>
                        )}
                      </div>
                      {selected.feedback.text && (
                        <p className="mt-1.5 text-xs text-muted-foreground">{selected.feedback.text}</p>
                      )}
                      {selected.feedback.media?.length > 0 && (
                        <div className="mt-3">
                          <MediaGallery media={selected.feedback.media} />
                        </div>
                      )}
                    </div>
                  ) : (
                    <form onSubmit={handleSubmitFeedback} className="space-y-3 rounded-lg border border-border bg-card p-4">
                      <p className="text-sm font-medium">Was your issue resolved to your satisfaction?</p>
                      <div className="flex gap-3">
                        <Button
                          type="button"
                          variant={feedbackSatisfied === true ? "default" : "outline"}
                          className="flex-1"
                          onClick={() => setFeedbackSatisfied(true)}
                        >
                          Yes, satisfied
                        </Button>
                        <Button
                          type="button"
                          variant={feedbackSatisfied === false ? "destructive" : "outline"}
                          className="flex-1"
                          onClick={() => setFeedbackSatisfied(false)}
                        >
                          No, still needs work
                        </Button>
                      </div>

                      {feedbackSatisfied === false && (
                        <div className="space-y-3 pt-2">
                          <div className="space-y-1.5">
                            <Label htmlFor="fb-reason" className="text-xs font-semibold">
                              What went wrong? <span className="text-destructive">*</span>
                            </Label>
                            <Textarea
                              id="fb-reason"
                              rows={2}
                              required
                              placeholder="Explain why the work is incomplete or what remains broken..."
                              value={feedbackText}
                              onChange={(e) => setFeedbackText(e.target.value)}
                            />
                          </div>

                          <div className="space-y-1.5">
                            <Label className="text-xs font-semibold">
                              Evidence photo / video <span className="text-destructive">*</span>
                            </Label>
                            <p className="text-xs text-muted-foreground">
                              Attach at least 1 image or video showing the unresolved issue (compulsory).
                            </p>
                            <MediaUploader attachments={feedbackFiles} onChange={setFeedbackFiles} />
                          </div>
                        </div>
                      )}

                      {feedbackSatisfied !== null && (
                        <Button type="submit" disabled={feedbackSubmitting} className="w-full">
                          {feedbackSubmitting ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
                          Submit feedback
                        </Button>
                      )}
                    </form>
                  )}
                </DetailSection>
              )}

              <DialogFooter>
                <Button variant="outline" onClick={() => setSelected(null)}>
                  Close
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
