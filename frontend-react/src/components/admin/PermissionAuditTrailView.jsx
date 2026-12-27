import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  History, Search, Filter, ShieldAlert, CheckCircle2, XCircle,
  RefreshCw, ChevronLeft, ChevronRight, User, Shield, Lock, Clock
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import api from "@/services/api";
import { useDebounce } from "@/hooks/useDebounce";

export default function PermissionAuditTrailView() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search.trim(), 300);
  const [targetType, setTargetType] = useState("all");
  const [roleFilter, setRoleFilter] = useState("all");
  const limit = 20;

  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["permission-audit-logs", page, debouncedSearch, targetType, roleFilter],
    queryFn: async () => {
      let url = `/admin/permissions/audit?page=${page}&limit=${limit}`;
      if (debouncedSearch) url += `&search=${encodeURIComponent(debouncedSearch)}`;
      if (targetType !== "all") url += `&targetType=${targetType}`;
      if (roleFilter !== "all") url += `&role=${roleFilter}`;
      const res = await api.get(url);
      return res.data;
    },
    keepPreviousData: true
  });

  const logs = data?.logs || [];
  const total = data?.total || 0;
  const pages = data?.pages || 1;

  return (
    <div className="space-y-4">
      {/* Filters and Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <History className="w-5 h-5 text-indigo-600" />
            Immutable RBAC Permission Audit Trail
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Cryptographically sealed, append-only history of every role-based and individual permission adjustment.
          </p>
        </div>

        <Button
          size="sm"
          variant="outline"
          onClick={() => refetch()}
          disabled={isFetching}
          className="gap-1.5 h-8 text-xs"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? "animate-spin" : ""}`} />
          <span>Refresh Audit Trail</span>
        </Button>
      </div>

      {/* Search and Filters Bar */}
      <div className="flex flex-wrap items-center gap-3 p-3 bg-slate-50 dark:bg-slate-900/60 rounded-lg border border-slate-200 dark:border-slate-800">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-slate-400" />
          <Input
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Search by permission ID, admin name, target, or reason..."
            className="pl-8 h-9 text-xs bg-white dark:bg-slate-800"
          />
        </div>

        <select
          value={targetType}
          onChange={(e) => { setTargetType(e.target.value); setPage(1); }}
          className="h-9 px-3 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md font-medium"
        >
          <option value="all">All Targets (Role & User)</option>
          <option value="ROLE">Role-Level Adjustments</option>
          <option value="USER">Individual User Overrides</option>
        </select>

        <select
          value={roleFilter}
          onChange={(e) => { setRoleFilter(e.target.value); setPage(1); }}
          className="h-9 px-3 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md font-medium"
        >
          <option value="all">All Roles</option>
          <option value="MAIN_ADMIN">Main Admin</option>
          <option value="INCHARGE">Incharge</option>
          <option value="HEADWARDEN">Head Warden</option>
          <option value="WARDEN">Warden</option>
          <option value="STAFF">Staff</option>
          <option value="STUDENT">Student</option>
          <option value="SECURITY">Security</option>
          <option value="ANTI_RAGGING">Anti-Ragging</option>
          <option value="WIFI_INCHARGE">Wi-Fi Incharge</option>
        </select>
      </div>

      {/* Audit Log Table */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 uppercase text-[10px] tracking-wider border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-3 px-4">Timestamp</th>
                <th className="py-3 px-4">Administrator</th>
                <th className="py-3 px-4">Target Scope</th>
                <th className="py-3 px-4">Permission ID</th>
                <th className="py-3 px-4">Previous State</th>
                <th className="py-3 px-4">New State</th>
                <th className="py-3 px-4">Reason / Justification</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-indigo-500" />
                    Loading permission audit trail...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    No permission change records found matching current criteria.
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log._id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <Clock className="w-3 h-3 text-slate-400" />
                        {new Date(log.timestamp).toLocaleString("en-IN", {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                          second: "2-digit"
                        })}
                      </div>
                    </td>

                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        {log.adminName}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        {log.adminEmail}
                      </div>
                    </td>

                    <td className="py-3 px-4">
                      {log.targetType === "ROLE" ? (
                        <div className="flex items-center gap-1.5">
                          <Badge variant="outline" className="text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold">
                            ROLE
                          </Badge>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {log.targetRole}
                          </span>
                        </div>
                      ) : (
                        <div>
                          <div className="flex items-center gap-1.5">
                            <Badge variant="outline" className="text-[10px] bg-blue-50 text-blue-700 border-blue-200 font-bold">
                              USER
                            </Badge>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {log.targetUserName || "User Account"}
                            </span>
                          </div>
                          {log.targetUserEmail && (
                            <div className="text-[10px] text-slate-400 font-mono">
                              {log.targetUserEmail}
                            </div>
                          )}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-4">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-bold text-blue-600 dark:text-blue-400 text-[11px]">
                          {log.permission}
                        </span>
                        {log.isHighPrivilege && (
                          <Badge variant="destructive" className="text-[9px] py-0 px-1 font-bold">
                            HIGH RISK
                          </Badge>
                        )}
                      </div>
                    </td>

                    <td className="py-3 px-4">
                      <Badge variant="secondary" className="text-[10px]">
                        {String(log.previousValue)}
                      </Badge>
                    </td>

                    <td className="py-3 px-4">
                      <Badge
                        variant={log.newValue === true || log.newValue === "GRANTED" ? "default" : "destructive"}
                        className="text-[10px] font-semibold"
                      >
                        {String(log.newValue)}
                      </Badge>
                    </td>

                    <td className="py-3 px-4 max-w-xs truncate text-slate-600 dark:text-slate-400 text-[11px]">
                      {log.reason || "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {pages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-slate-100 dark:border-slate-800">
            <span className="text-[11px] text-slate-500">
              Showing page {page} of {pages} ({total} total audit records)
            </span>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="h-7 w-7 p-0"
              >
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.min(pages, p + 1))}
                disabled={page >= pages}
                className="h-7 w-7 p-0"
              >
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
