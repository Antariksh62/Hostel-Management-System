import React, { useContext, useEffect, useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ArrowRight, ClipboardList, Plus, Loader2 } from "lucide-react";

import { PageHeader, EmptyState } from "@/components/hms/app-shell";
import { ComplaintCard } from "@/components/hms/complaint-card";
import { StatCard } from "@/components/hms/stat-card";
import { Button } from "@/components/ui/button";
import QuickServiceReporter from "@/components/hms/QuickServiceReporter";
import { AuthContext } from "@/context/AuthContext";
import { useSocket } from "@/context/socket-context";
import api from "@/services/api";

export default function StudentHome() {
  const { t } = useTranslation();
  const { user } = useContext(AuthContext);
  const { socket } = useSocket();

  const [complaints, setComplaints] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchMyComplaints = useCallback(async () => {
    try {
      const res = await api.get("/complaints/my-complaints");
      setComplaints(res.data || []);
    } catch (err) {
      console.error("Failed to fetch student complaints:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMyComplaints();
  }, [fetchMyComplaints]);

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

    const handleStatusUpdated = (payload) => {
      const targetId = String(payload?.complaintId || payload?.complaint?._id || payload?.complaint?.id || "");
      const updatedComplaint = payload?.complaint;

      setComplaints((prev) =>
        prev.map((c) => {
          const currentId = String(c._id || c.id || "");
          if (currentId === targetId) {
            return updatedComplaint ? { ...c, ...updatedComplaint } : { ...c, status: payload.status || c.status };
          }
          return c;
        })
      );
    };

    const handleAssigned = (payload) => {
      const targetId = String(payload?.complaintId || payload?.complaint?._id || payload?.complaint?.id || "");
      const updatedComplaint = payload?.complaint;

      setComplaints((prev) =>
        prev.map((c) => {
          const currentId = String(c._id || c.id || "");
          if (currentId === targetId) {
            return updatedComplaint
              ? { ...c, ...updatedComplaint }
              : { ...c, status: payload.status || "In Progress", assignedTo: payload.assignedTo || c.assignedTo };
          }
          return c;
        })
      );
    };

    const handleDeleted = (payload) => {
      const targetId = String(payload?.complaintId || "");
      setComplaints((prev) => prev.filter((c) => String(c._id || c.id) !== targetId));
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

  const isResolved = (complaint) => complaint.securityDeskIntake
    ? ["RESOLVED", "CLOSED"].includes(complaint.securityIncident?.status)
    : complaint.status?.toLowerCase() === "resolved";
  const open = complaints.filter((complaint) => !isResolved(complaint));
  const resolved = complaints.filter(isResolved);
  const awaitingResponse = complaints.filter((c) => c.lifecycleState === "AWAITING_STUDENT_CONFIRMATION");

  const firstName = (user?.fullName || user?.name || "").split(" ")[0] || "there";
  const isResident = user?.isHostelResident !== false;

  return (
    <>
      <PageHeader
        title={`Hello, ${firstName}`}
        description={
          isResident
            ? "Here's what's happening with your maintenance requests."
            : "PICT Institutional Anti-Ragging & Campus Safety Reporting Portal."
        }
        action={
          <Button asChild className="min-h-11">
            <Link to="/student-dashboard/complaints">
              <Plus className="mr-1 size-4" aria-hidden />
              {isResident ? "Report a problem" : "Report Confidential Incident"}
            </Link>
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatCard
          label={isResident ? t("dashboard.open_complaints", "Open requests") : "Active Reports"}
          value={open.length}
          tone={open.length > 0 ? "warning" : "neutral"}
          hint={isResident ? "Need attention" : "Under review"}
        />
        <StatCard
          label={t("dashboard.resolved", "Resolved")}
          value={resolved.length}
          tone="success"
          hint="Completed"
        />
        <StatCard
          label={isResident ? t("nav.my_room", "Your room") : "Student Status"}
          value={isResident ? (user?.doorNumber || "—") : "Off-Campus"}
          hint={isResident ? "Current allotment" : "Institutional (PICT)"}
        />
      </div>

      {awaitingResponse.length > 0 && (
        <section aria-labelledby="repair-response-heading" className="mt-6 rounded-xl border border-border bg-card p-4">
          <h2 id="repair-response-heading" className="font-semibold">Repairs awaiting your response</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Review your completed repairs and let the team know if the problem is fixed.
          </p>
          <Link className="mt-2 inline-block text-sm font-medium text-primary hover:underline" to="/student-dashboard/complaints">
            Review repairs ({awaitingResponse.length})
          </Link>
        </section>
      )}

      {isResident ? (
        <div className="mt-6">
          <QuickServiceReporter
            onComplaintSubmitted={(created) => {
              if (created) {
                setComplaints((prev) => [created, ...prev.filter((c) => String(c._id || c.id) !== String(created._id || created.id))]);
              }
            }}
          />
        </div>
      ) : (
        <div className="mt-6 rounded-xl border border-blue-200 bg-blue-50/70 p-4 text-sm text-blue-900 dark:border-blue-900/40 dark:bg-blue-950/30 dark:text-blue-200">
          <h3 className="font-semibold text-base mb-1">Confidential Anti-Ragging Protection</h3>
          <p className="text-xs text-blue-800/80 dark:text-blue-300">
            As an enrolled PICT student, you are fully entitled to institutional safety protections regardless of hostel residency. All anti-ragging incident reports are encrypted, strictly segregated from ordinary hostel operations, and routed directly to authorized Anti-Ragging Committee officers.
          </p>
        </div>
      )}

      <div className="mt-8 mb-3 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">{t("dashboard.needs_attention", "Active requests")}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            The latest status of problems you reported.
          </p>
        </div>
        <Link
          to="/student-dashboard/complaints"
          className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-primary hover:underline"
        >
          {t("common.view", "View all")} <ArrowRight className="size-4" aria-hidden />
        </Link>
      </div>

      {loading ? (
        <div className="flex justify-center py-12 text-muted-foreground">
          <Loader2 className="size-6 animate-spin" />
        </div>
      ) : open.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="Nothing open"
          description="When you report a problem it will appear here with live updates."
          action={
            <Button asChild variant="outline">
              <Link to="/student-dashboard/complaints">File a complaint</Link>
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {open.map((c) => (
            <ComplaintCard key={c._id || c.id} complaint={c} />
          ))}
        </div>
      )}
    </>
  );
}
