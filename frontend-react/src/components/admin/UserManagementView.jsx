import React, { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Users, Search, Filter, Plus, Shield, GraduationCap, Wrench,
  Lock, Building, KeyRound, AlertTriangle, CheckCircle2, XCircle,
  Eye, Edit, RefreshCw, ChevronLeft, ChevronRight, UserCheck, UserX,
  History, Grid, Loader2
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import api from "@/services/api";
import { useDebounce } from "@/hooks/useDebounce";
import RolePermissionMatrixView from "./RolePermissionMatrixView";
import PermissionAuditTrailView from "./PermissionAuditTrailView";
import AccessClearancesView from "./AccessClearancesView";

function formatDeptName(name) {
  if (!name) return "General";
  if (name === name.toUpperCase() && name.length > 3) {
    return name.charAt(0) + name.slice(1).toLowerCase();
  }
  return name;
}

export default function UserManagementView({ onUserClick, onAddUserClick, departments = [] }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const subviewFromUrl = searchParams.get("subview");
  const [activeSubView, setActiveSubView] = useState(() => subviewFromUrl || "directory"); // "directory" | "rbac" | "audit"

  useEffect(() => {
    if (subviewFromUrl && subviewFromUrl !== activeSubView) {
      setActiveSubView(subviewFromUrl);
    }
  }, [subviewFromUrl]);
  const [activeCategory, setActiveCategory] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedSearch = useDebounce(searchQuery.trim(), 300);
  const [deptFilter, setDeptFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);
  const limit = 20;

  const operationalDepts = departments.filter(d => !d.isSynthetic);

  // Fetch users with filters
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ["admin-all-users", activeCategory, debouncedSearch, deptFilter, statusFilter, page],
    queryFn: async () => {
      let url = `/admin/users?page=${page}&limit=${limit}&category=${activeCategory}`;
      if (debouncedSearch) url += `&search=${encodeURIComponent(debouncedSearch)}`;
      if (deptFilter !== "all") url += `&department=${deptFilter}`;
      if (statusFilter !== "all") url += `&status=${statusFilter}`;
      const res = await api.get(url);
      return res.data;
    },
    keepPreviousData: true
  });

  const users = data?.users || [];
  const counts = data?.counts || {};
  const total = data?.total || 0;
  const pages = data?.pages || 1;

  const categoryTabs = [
    { id: "all", label: "All Users", count: counts.all ?? 0, icon: Users },
    { id: "students", label: "Students", count: counts.students ?? 0, icon: GraduationCap },
    { id: "employees", label: "Maintenance Staff", count: counts.employees ?? 0, icon: Wrench },
    { id: "security", label: "Security Personnel", count: counts.security ?? 0, icon: Shield },
    { id: "wardens", label: "Wardens", count: counts.wardens ?? 0, icon: Building },
    { id: "incharge", label: "Incharge / Head Warden", count: counts.incharge ?? 0, icon: Users },
    { id: "antiragging", label: "Anti-Ragging Squad", count: counts.antiragging ?? 0, icon: Lock },
    { id: "custom", label: "Custom Roles", count: counts.custom ?? 0, icon: Shield },
    { id: "inactive", label: "Inactive Accounts", count: counts.inactive ?? 0, icon: XCircle },
  ];

  const getUserTypeBadge = (user) => {
    switch (user.userType) {
      case "Student":
        return <Badge variant="outline" className="text-[10px] bg-blue-500/10 text-blue-600 border-blue-500/20">Student</Badge>;
      case "Security Personnel":
        return <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-600 border-emerald-500/20 font-semibold">Security</Badge>;
      case "Anti-Ragging Committee":
        return <Badge variant="outline" className="text-[10px] bg-red-500/10 text-red-600 border-red-500/20 font-bold">Anti-Ragging</Badge>;
      case "Hostel Warden":
      case "Head Warden":
        return <Badge variant="outline" className="text-[10px] bg-purple-500/10 text-purple-600 border-purple-500/20">Warden</Badge>;
      case "Hostel In-Charge":
        return <Badge variant="outline" className="text-[10px] bg-indigo-500/10 text-indigo-600 border-indigo-500/20 font-bold">In-Charge</Badge>;
      case "Main Administrator":
        return <Badge variant="destructive" className="text-[10px] font-bold">Super Admin</Badge>;
      case "Maintenance Staff":
        return <Badge variant="secondary" className="text-[10px]">Staff</Badge>;
      default:
        return <Badge variant="outline" className="text-[10px] bg-teal-500/10 text-teal-700 border-teal-500/20 font-semibold">{user.userType || user.role}</Badge>;
    }
  };

  return (
    <div className="space-y-4">
      {/* Header and Add Action */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-5 bg-card rounded-2xl border border-border shadow-soft">
        <div>
          <h3 className="text-base font-bold text-foreground flex items-center gap-2">
            <Users className="w-5 h-5 text-primary" />
            Central User & Access Management
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Full administrative authority across all campus roles: create accounts, configure credentials, assign departments, and adjust live permissions.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            size="sm"
            variant="outline"
            onClick={() => refetch()}
            disabled={isFetching}
            className="cursor-pointer h-9 text-xs rounded-xl border-border"
          >
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button
            size="sm"
            onClick={onAddUserClick}
            className="cursor-pointer bg-primary hover:bg-primary/90 text-primary-foreground h-9 text-xs rounded-xl shadow-soft"
          >
            <Plus className="w-4 h-4 mr-1.5" />
            Add New User
          </Button>
        </div>
      </div>

      {/* Sub-Navigation Navigation Bar */}
      <div className="flex border-b border-border gap-6 px-1">
        <button
          type="button"
          onClick={() => setActiveSubView("directory")}
          className={`pb-3 text-xs font-bold flex items-center gap-2 border-b-2 transition-all cursor-pointer ${
            activeSubView === "directory"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          <Users className="w-4 h-4" />
          <span>User Accounts & Directory</span>
          <Badge variant="secondary" className="text-[10px] py-0 px-1.5 h-4">
            {counts.all ?? 0}
          </Badge>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubView("rbac")}
          className={`pb-3 text-xs font-bold flex items-center gap-2 border-b-2 transition-all cursor-pointer ${
            activeSubView === "rbac"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          <Shield className="w-4 h-4" />
          <span>Roles & Permissions</span>
          <Badge variant="outline" className="text-[10px] py-0 px-1.5 h-4 border-primary/20 bg-primary/10 text-primary font-semibold">
            RBAC
          </Badge>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubView("audit")}
          className={`pb-3 text-xs font-bold flex items-center gap-2 border-b-2 transition-all cursor-pointer ${
            activeSubView === "audit"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          <History className="w-4 h-4" />
          <span>Permission Change History</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubView("access")}
          className={`pb-3 text-xs font-bold flex items-center gap-2 border-b-2 transition-all cursor-pointer ${
            activeSubView === "access"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          <Lock className="w-4 h-4" />
          <span>Access & Clearances</span>
        </button>
      </div>

      {activeSubView === "rbac" ? (
        <RolePermissionMatrixView />
      ) : activeSubView === "audit" ? (
        <PermissionAuditTrailView />
      ) : activeSubView === "access" ? (
        <AccessClearancesView />
      ) : (
        <>
          {/* Category Tabs */}
          <div className="flex flex-wrap gap-1.5 p-1.5 bg-muted/50 rounded-2xl border border-border">
            {categoryTabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeCategory === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => {
                    setActiveCategory(tab.id);
                    setPage(1);
                  }}
                  className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                    isActive
                      ? "bg-card text-primary shadow-soft"
                      : "text-muted-foreground hover:text-foreground hover:bg-card/50"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                  <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                    isActive ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"
                  }`}>
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Filters Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-card rounded-2xl border border-border shadow-soft">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-72">
                <Search className="w-4 h-4 absolute left-3 top-2.5 text-muted-foreground" />
                <Input
                  placeholder="Search by name, email, phone, ID, or room..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                  className="pl-9 h-9 text-xs rounded-xl border-border bg-background"
                />
              </div>

              <select
                value={deptFilter}
                onChange={(e) => {
                  setDeptFilter(e.target.value);
                  setPage(1);
                }}
                className="h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
              >
                <option value="all">All Departments</option>
                {operationalDepts.map(d => (
                  <option key={d._id} value={d._id}>{formatDeptName(d.name)}</option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
              >
                <option value="all">All Account Statuses</option>
                <option value="active">Active Only</option>
                <option value="inactive">Deactivated Only</option>
              </select>
            </div>

            <div className="text-xs text-muted-foreground font-medium">
              Showing <strong>{users.length}</strong> of <strong>{total}</strong> users
            </div>
          </div>

          {/* Users Directory Table */}
          <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-soft">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/40 text-muted-foreground uppercase tracking-wider font-semibold border-b border-border">
                  <tr>
                    <th className="p-3">User Member</th>
                    <th className="p-3">Designation / PRN</th>
                    <th className="p-3">User Type</th>
                    <th className="p-3">Department</th>
                    <th className="p-3">Contact Phone</th>
                    <th className="p-3">Account Status</th>
                    <th className="p-3">Created Date</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {isLoading ? (
                    <tr>
                      <td colSpan={8} className="p-12 text-center text-muted-foreground">
                        <div className="flex flex-col items-center justify-center space-y-2">
                          <Loader2 className="size-6 text-primary animate-spin" />
                          <span className="text-xs">Loading users directory…</span>
                        </div>
                      </td>
                    </tr>
                  ) : isError ? (
                    <tr>
                      <td colSpan={8} className="p-12 text-center">
                        <p className="text-sm font-semibold text-destructive">Failed to load users</p>
                        <p className="text-xs text-muted-foreground mt-1">{error?.response?.data?.message || "Please try again."}</p>
                        <Button size="sm" variant="outline" onClick={() => refetch()} className="mt-3">
                          Try again
                        </Button>
                      </td>
                    </tr>
                  ) : users.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-12 text-center text-muted-foreground">
                        No users match the current filter criteria.
                      </td>
                    </tr>
                  ) : (
                    users.map((u) => (
                      <tr
                        key={u.id}
                        onClick={() => onUserClick(u.id)}
                        className="hover:bg-muted/50 cursor-pointer transition-colors group"
                      >
                        <td className="p-3 font-medium text-foreground">
                          <div className="flex items-center gap-2.5">
                            <div className="w-7 h-7 rounded-xl bg-primary/10 text-primary font-bold flex items-center justify-center text-xs shrink-0">
                              {(u.name || "U").charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <div className="font-semibold group-hover:text-primary transition-colors truncate">
                                {u.name}
                              </div>
                              <div className="text-[11px] text-muted-foreground font-mono truncate">
                                {u.email}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="p-3 text-[11px] text-muted-foreground font-medium">
                          {u.identifier}
                        </td>
                        <td className="p-3">
                          {getUserTypeBadge(u)}
                        </td>
                        <td className="p-3 font-medium text-foreground">
                          {formatDeptName(u.departmentName)}
                        </td>
                        <td className="p-3 font-mono text-[11px] text-muted-foreground">
                          {u.contactNumber}
                        </td>
                        <td className="p-3">
                          <Badge variant={u.isActive ? "success" : "secondary"}>
                            {u.isActive ? "Active" : "Deactivated"}
                          </Badge>
                        </td>
                        <td className="p-3 text-muted-foreground font-mono text-[11px]">
                          {u.createdAt ? new Date(u.createdAt).toLocaleDateString() : "—"}
                        </td>
                        <td className="p-3 text-right" onClick={(e) => e.stopPropagation()}>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => onUserClick(u.id)}
                            className="h-7 text-xs px-2.5 rounded-lg cursor-pointer hover:bg-primary/10 hover:text-primary border-border"
                          >
                            <Eye className="w-3.5 h-3.5 mr-1" />
                            Inspect Profile
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Bar */}
            {pages > 1 && (
              <div className="p-3.5 border-t border-border flex items-center justify-between text-xs text-muted-foreground bg-muted/10">
                <div>
                  Page <strong>{page}</strong> of <strong>{pages}</strong> ({total} total)
                </div>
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
        </>
      )}
    </div>
  );
}
