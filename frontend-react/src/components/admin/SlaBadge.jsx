import React from "react";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, Clock, CheckCircle2, ShieldAlert } from "lucide-react";

export function getEscalationInfo(level, status, createdAt) {
  if (status === "Resolved") {
    return {
      label: "Resolved",
      variant: "success",
      badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300",
      description: "Complaint has been successfully resolved and verified.",
      icon: CheckCircle2,
      severity: "low"
    };
  }

  const lvl = Number(level) || 0;
  if (lvl === 0) {
    const ageHours = createdAt ? (Date.now() - new Date(createdAt).getTime()) / (1000 * 60 * 60) : 0;
    if (ageHours > 24) {
      return {
        label: "Approaching SLA",
        variant: "warning",
        badgeClass: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300",
        description: `Active for ${Math.round(ageHours)} hours. Approaching resolution deadline.`,
        icon: Clock,
        severity: "medium"
      };
    }
    return {
      label: "Within SLA",
      variant: "secondary",
      badgeClass: "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300",
      description: "Operating within normal response window. No escalation triggered.",
      icon: Clock,
      severity: "normal"
    };
  }

  if (lvl === 1) {
    return {
      label: "Level 1 Escalated",
      variant: "warning",
      badgeClass: "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-200 font-semibold",
      description: "Level 1: Unacknowledged beyond initial SLA threshold. Department supervisor notified for assignment verification.",
      icon: AlertTriangle,
      severity: "elevated"
    };
  }

  if (lvl === 2) {
    return {
      label: "Level 2 Escalated",
      variant: "destructive",
      badgeClass: "bg-orange-100 text-orange-900 border-orange-300 dark:bg-orange-950/60 dark:text-orange-200 font-bold",
      description: "Level 2: Extended delay or work unstarted after acceptance. Head Warden notified for operational intervention.",
      icon: AlertTriangle,
      severity: "high"
    };
  }

  return {
    label: `Level ${lvl} Critical`,
    variant: "destructive",
    badgeClass: "bg-red-100 text-red-900 border-red-300 dark:bg-red-950/80 dark:text-red-200 font-black animate-pulse",
    description: `Level ${lvl} Critical: Severe prolonged SLA breach. In-Charge and Main Administration alerted for immediate reassignment.`,
    icon: ShieldAlert,
    severity: "critical"
  };
}

export default function SlaBadge({ level, status, createdAt, onClick }) {
  const info = getEscalationInfo(level, status, createdAt);
  const Icon = info.icon;

  return (
    <div
      title={info.description}
      onClick={onClick}
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] cursor-pointer transition-all hover:scale-105 select-none ${info.badgeClass}`}
    >
      <Icon className="w-3 h-3 flex-shrink-0" />
      <span>{info.label}</span>
    </div>
  );
}
