import {
  AlertCircle,
  CheckCircle2,
  CircleDot,
  Clock,
  RefreshCw,
  ShieldCheck,
  UserRoundCheck,
  Wrench
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

export type ComplaintStatus =
  | "Pending"
  | "Assigned"
  | "Acknowledged"
  | "In Progress"
  | "Awaiting Confirmation"
  | "Resolved"
  | "Closed"
  | "Reopened"
  | "submitted"
  | "assigned"
  | "acknowledged"
  | "in_progress"
  | "awaiting_confirmation"
  | "resolved"
  | "closed"
  | "reopened";

export const STATUS_LABEL: Record<string, string> = {
  Pending: "Pending",
  Assigned: "Assigned",
  Acknowledged: "Acknowledged",
  "In Progress": "In Progress",
  "Awaiting Confirmation": "Awaiting Confirmation",
  Resolved: "Resolved",
  Closed: "Closed",
  Reopened: "Reopened",
  submitted: "Pending",
  assigned: "Assigned",
  acknowledged: "Acknowledged",
  in_progress: "In Progress",
  awaiting_confirmation: "Awaiting Confirmation",
  resolved: "Resolved",
  closed: "Closed",
  reopened: "Reopened",
};

export function normalizeStatus(
  status: string | undefined,
  complaint?: {
    status?: string;
    lifecycleState?: string;
    assignedTo?: any;
    acceptedAt?: any;
    workStartedAt?: any;
    resolvedAt?: any;
    feedback?: { submittedAt?: any };
    studentConfirmation?: { confirmedAt?: any };
    administrativeClosure?: { closedAt?: any };
    isClosed?: boolean;
    isArchived?: boolean;
  }
): "Pending" | "Assigned" | "Acknowledged" | "In Progress" | "Awaiting Confirmation" | "Resolved" | "Closed" | "Reopened" {
  if (complaint) {
    if (
      complaint.administrativeClosure?.closedAt ||
      complaint.isClosed ||
      complaint.isArchived ||
      complaint.lifecycleState === "CONFIRMED" ||
      complaint.lifecycleState === "ADMINISTRATIVELY_CLOSED"
    ) {
      return "Closed";
    }
    const raw = (complaint.status || "").toLowerCase();
    const lState = (complaint.lifecycleState || "").toUpperCase();

    if (lState === "AWAITING_STUDENT_CONFIRMATION" || lState === "AWAITING_CONFIRMATION") {
      return "Awaiting Confirmation";
    }
    if (raw === "resolved") {
      if (complaint.studentConfirmation?.confirmedAt || complaint.feedback?.submittedAt) {
        return "Closed";
      }
      return "Awaiting Confirmation";
    }
    if (raw === "in progress" || raw === "in_progress" || lState === "IN_PROGRESS" || lState === "ACKNOWLEDGED") {
      if ((complaint.acceptedAt && !complaint.workStartedAt) || lState === "ACKNOWLEDGED") {
        return "Acknowledged";
      }
      return "In Progress";
    }
    if (raw === "reopened" || lState === "REOPENED") return "Reopened";
    if (complaint.assignedTo || lState === "ASSIGNED") return "Assigned";
    return "Pending";
  }

  if (!status) return "Pending";
  const s = status.toLowerCase().trim();
  if (s === "closed") return "Closed";
  if (s === "awaiting confirmation" || s === "awaiting_confirmation") return "Awaiting Confirmation";
  if (s === "resolved") return "Resolved";
  if (s === "acknowledged") return "Acknowledged";
  if (s === "in progress" || s === "in_progress") return "In Progress";
  if (s === "assigned") return "Assigned";
  if (s === "reopened") return "Reopened";
  return "Pending";
}

const STATUS_STYLE: Record<string, string> = {
  Pending: "bg-blue-50 text-blue-700 ring-blue-500/25 dark:bg-blue-950/40 dark:text-blue-300 dark:ring-blue-500/30",
  Assigned: "bg-indigo-50 text-indigo-700 ring-indigo-500/25 dark:bg-indigo-950/40 dark:text-indigo-300 dark:ring-indigo-500/30",
  Acknowledged: "bg-sky-50 text-sky-700 ring-sky-500/25 dark:bg-sky-950/40 dark:text-sky-300 dark:ring-sky-500/30",
  "In Progress": "bg-amber-50 text-amber-700 ring-amber-500/30 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-500/30",
  "Awaiting Confirmation": "bg-orange-50 text-orange-700 ring-orange-500/30 dark:bg-orange-950/40 dark:text-orange-300 dark:ring-orange-500/30",
  Resolved: "bg-emerald-50 text-emerald-700 ring-emerald-500/25 dark:bg-emerald-950/40 dark:text-emerald-300 dark:ring-emerald-500/30",
  Closed: "bg-slate-100 text-slate-700 ring-slate-500/25 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-500/30",
  Reopened: "bg-rose-50 text-rose-700 ring-rose-500/30 dark:bg-rose-950/40 dark:text-rose-300 dark:ring-rose-500/30",
};

export function StatusBadge({
  status,
  complaint,
  withIcon = false,
  className,
}: {
  status?: string;
  complaint?: any;
  withIcon?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const norm = normalizeStatus(status, complaint);
  const Icon =
    norm === "Pending"
      ? Clock
      : norm === "Assigned"
        ? UserRoundCheck
        : norm === "Acknowledged"
          ? CheckCircle2
          : norm === "In Progress"
            ? Wrench
            : norm === "Awaiting Confirmation"
              ? AlertCircle
              : norm === "Resolved"
                ? CheckCircle2
                : norm === "Closed"
                  ? ShieldCheck
                  : RefreshCw;

  const translatedLabel = t(`status.${norm}`, STATUS_LABEL[norm] || norm);

  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset shadow-xs",
        STATUS_STYLE[norm] || STATUS_STYLE.Pending,
        className
      )}
    >
      {withIcon ? <Icon className="mr-1 size-3 shrink-0" aria-hidden /> : null}
      {translatedLabel}
    </span>
  );
}

export function OverdueBadge({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full bg-[var(--hms-critical-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--hms-critical-foreground)] ring-1 ring-inset ring-[var(--hms-critical)]/25",
        className
      )}
    >
      {t("dashboard.needs_attention", "Overdue")}
    </span>
  );
}

import i18n from "@/i18n";

export function relativeTime(iso: string | Date | undefined) {
  if (!iso) return "—";
  const diff = Date.now() - new Date(iso).getTime();
  if (isNaN(diff)) return "—";
  const mins = Math.round(diff / 60000);
  if (mins < 1) return i18n.t("common.just_now", "just now");
  if (mins < 60) return i18n.t("common.minutes_ago", { count: mins, defaultValue: `${mins} min ago` });
  const hours = Math.round(mins / 60);
  if (hours < 24) return i18n.t("common.hours_ago", { count: hours, defaultValue: `${hours} hr ago` });
  const days = Math.round(hours / 24);
  if (days === 1) return i18n.t("common.yesterday", "yesterday");
  return i18n.t("common.days_ago", { count: days, defaultValue: `${days} days ago` });
}

export function formatDateTime(iso: string | Date | undefined, locale = "en-IN", timeZone = "Asia/Kolkata") {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleString(locale, {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

export function formatDate(iso: string | Date | undefined, locale = "en-IN", timeZone = "Asia/Kolkata") {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(locale, {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
