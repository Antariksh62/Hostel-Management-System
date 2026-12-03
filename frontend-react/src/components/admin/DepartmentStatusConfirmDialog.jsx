import React from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle, CheckCircle2, Users, ClipboardList, Clock,
  Layers, ShieldAlert, Loader2, Power
} from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import api from "@/services/api";
import { toast } from "sonner";

export default function DepartmentStatusConfirmDialog({
  open,
  onOpenChange,
  department,
  targetActive,
  onConfirmed
}) {
  const queryClient = useQueryClient();
  const deptId = department?._id || department?.id;
  const isDeactivating = targetActive === false;

  const { data: deps, isLoading, isError } = useQuery({
    queryKey: ["admin-department-dependencies", deptId],
    queryFn: () => api.get(`/admin/departments/${deptId}/dependencies`).then((r) => r.data?.dependencies),
    enabled: Boolean(open && deptId),
    staleTime: 0
  });

  const toggleMutation = useMutation({
    mutationFn: () =>
      api.post(`/admin/departments/${deptId}/toggle-status`, {
        isActive: targetActive,
        confirmStatusChange: true
      }),
    onSuccess: (res) => {
      toast.success(
        res.data?.message ||
          `Department ${isDeactivating ? "deactivated" : "activated"} successfully`
      );
      queryClient.invalidateQueries({ queryKey: ["admin-departments"] });
      queryClient.invalidateQueries({ queryKey: ["admin-operational-categories"] });
      queryClient.invalidateQueries({ queryKey: ["admin-department-complaint-analytics"] });
      queryClient.invalidateQueries({ queryKey: ["admin-categories"] });
      queryClient.invalidateQueries({ queryKey: ["admin-department-detail", deptId] });
      queryClient.invalidateQueries({ queryKey: ["category-detail"] });
      onOpenChange(false);
      onConfirmed?.(res.data?.department);
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || "Failed to update department status");
    }
  });

  const deptName = deps?.department?.name || department?.name || "Department";
  const deptCode = deps?.department?.code || department?.code || "";
  const currentActive = deps?.department?.isActive ?? (department?.isActive !== false);

  return (
    <Dialog open={open} onOpenChange={(v) => !toggleMutation.isPending && onOpenChange(v)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isDeactivating ? (
              <AlertTriangle className="size-5 text-amber-600 shrink-0" />
            ) : (
              <CheckCircle2 className="size-5 text-emerald-600 shrink-0" />
            )}
            <span>{isDeactivating ? "Deactivate this department?" : "Activate this department?"}</span>
          </DialogTitle>
          <DialogDescription>
            Review department status and operational dependencies before confirming this change.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {/* Department Identity & Current Status */}
          <div className="flex items-center justify-between p-3 rounded-xl border border-border bg-muted/30">
            <div>
              <div className="text-sm font-bold text-foreground">{deptName}</div>
              {deptCode && (
                <div className="text-[11px] font-mono text-muted-foreground">{deptCode}</div>
              )}
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-muted-foreground">Current status:</span>
              <Badge variant={currentActive ? "default" : "secondary"}>
                {currentActive ? "Active" : "Inactive"}
              </Badge>
            </div>
          </div>

          {/* Operational Impact Explanation */}
          <div className={`p-3 rounded-xl border text-xs space-y-1 ${
            isDeactivating
              ? "bg-amber-500/10 border-amber-500/30 text-amber-900 dark:text-amber-200"
              : "bg-emerald-500/10 border-emerald-500/30 text-emerald-900 dark:text-emerald-200"
          }`}>
            <div className="font-semibold flex items-center gap-1.5">
              <Power className="size-3.5" />
              {isDeactivating ? "What deactivation means operationally" : "What activation means operationally"}
            </div>
            {isDeactivating ? (
              <p className="leading-relaxed opacity-90">
                New complaints will stop routing to this department and its complaint categories will be disabled.
                Existing staff memberships, open and historical complaints, and audit logs will remain intact — nothing is deleted or auto-reassigned.
              </p>
            ) : (
              <p className="leading-relaxed opacity-90">
                This department will be restored to active service. Its complaint categories and staff routing workflows will be re-enabled immediately.
              </p>
            )}
          </div>

          {/* Dependency Inspection */}
          {isLoading ? (
            <div className="flex items-center justify-center py-6 gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Inspecting department staff, complaints, and workflow dependencies...
            </div>
          ) : isError ? (
            <div className="p-3 rounded-xl border border-destructive/30 bg-destructive/10 text-xs text-destructive">
              Unable to load live dependency counts. You may cancel and retry.
            </div>
          ) : deps ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2.5 rounded-xl border border-border bg-card text-center">
                  <div className="flex items-center justify-center gap-1 text-[10px] text-muted-foreground font-medium">
                    <Users className="size-3" /> Staff
                  </div>
                  <div className="text-base font-bold text-foreground mt-0.5">{deps.assignedStaffCount}</div>
                </div>
                <div className="p-2.5 rounded-xl border border-border bg-card text-center">
                  <div className="flex items-center justify-center gap-1 text-[10px] text-muted-foreground font-medium">
                    <ClipboardList className="size-3" /> Active
                  </div>
                  <div className="text-base font-bold text-foreground mt-0.5">{deps.activeComplaintsCount}</div>
                </div>
                <div className="p-2.5 rounded-xl border border-border bg-card text-center">
                  <div className="flex items-center justify-center gap-1 text-[10px] text-muted-foreground font-medium">
                    <ShieldAlert className="size-3" /> Unassigned
                  </div>
                  <div className="text-base font-bold text-foreground mt-0.5">{deps.unassignedComplaintsCount}</div>
                </div>
                <div className="p-2.5 rounded-xl border border-border bg-card text-center">
                  <div className="flex items-center justify-center gap-1 text-[10px] text-muted-foreground font-medium">
                    <Clock className="size-3" /> Pending
                  </div>
                  <div className="text-base font-bold text-foreground mt-0.5">{deps.pendingAssignmentsCount}</div>
                </div>
              </div>

              <div className="p-2.5 rounded-xl border border-border bg-muted/20 text-[11px] text-muted-foreground flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <Layers className="size-3.5 text-primary" />
                  <span>
                    Categories: <strong className="text-foreground">{deps.activeCategoriesCount}</strong> ·
                    Historical records: <strong className="text-foreground">{deps.totalHistoricalComplaints}</strong>
                  </span>
                </span>
                <span>
                  Supervisor: <strong className="text-foreground">{deps.department?.supervisor || "None"}</strong>
                </span>
              </div>

              {isDeactivating && deps.warnings?.length > 0 && (
                <ul className="space-y-1.5 text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 rounded-xl p-3">
                  {deps.warnings.map((w, idx) => (
                    <li key={idx} className="flex items-start gap-1.5">
                      <span className="mt-0.5 font-bold">•</span>
                      <span>{w}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={toggleMutation.isPending}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant={isDeactivating ? "destructive" : "default"}
            onClick={() => toggleMutation.mutate()}
            disabled={isLoading || isError || toggleMutation.isPending}
            className={!isDeactivating ? "bg-emerald-600 hover:bg-emerald-700 text-white" : ""}
          >
            {toggleMutation.isPending
              ? (isDeactivating ? "Deactivating..." : "Activating...")
              : (isDeactivating ? "Deactivate Department" : "Activate Department")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
