import React from "react";
import { Badge } from "@/components/ui/badge";
import { getEscalationInfo } from "./escalationInfo";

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
