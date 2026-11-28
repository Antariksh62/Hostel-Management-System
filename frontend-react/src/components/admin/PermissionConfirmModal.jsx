import React, { useState } from "react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  ShieldAlert, AlertTriangle, CheckCircle2, XCircle, ArrowRight,
  Shield, KeyRound, Info, Lock
} from "lucide-react";

export default function PermissionConfirmModal({
  open,
  onOpenChange,
  targetType = "ROLE", // "ROLE" or "USER"
  targetName = "",
  targetRole = "",
  permission = null,
  previousValue = false,
  newValue = true,
  onConfirm,
  loading = false
}) {
  const [reason, setReason] = useState("");
  const [confirmText, setConfirmText] = useState("");

  if (!permission) return null;

  const isHighPrivilege = Boolean(permission.isHighPrivilege);
  const requiresTypedConfirm = isHighPrivilege;
  const isConfirmDisabled = loading || (requiresTypedConfirm && confirmText.trim().toUpperCase() !== "CONFIRM");

  const handleConfirm = () => {
    onConfirm({
      reason: reason.trim() || `Administrative permission update for ${targetName || targetRole}`
    });
    setReason("");
    setConfirmText("");
  };

  const handleCancel = () => {
    setReason("");
    setConfirmText("");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={(val) => { if (!val) handleCancel(); else onOpenChange(val); }}>
      <DialogContent className="max-w-lg bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800">
        <DialogHeader>
          <div className="flex items-center gap-2 mb-1">
            {isHighPrivilege ? (
              <Badge variant="destructive" className="flex items-center gap-1 font-bold text-[10px] uppercase">
                <ShieldAlert className="w-3 h-3" />
                High-Privilege Permission
              </Badge>
            ) : (
              <Badge variant="outline" className="text-blue-600 border-blue-200 bg-blue-50 text-[10px] font-semibold">
                <Shield className="w-3 h-3 mr-1" />
                RBAC Access Control
              </Badge>
            )}
            <Badge variant="secondary" className="text-[10px]">
              {permission.category}
            </Badge>
          </div>

          <DialogTitle className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            Confirm Permission Modification
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-500">
            Mandatory administrative authorization check prior to altering system access.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2 text-xs">
          {/* Target and Permission Summary */}
          <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg border border-slate-200 dark:border-slate-700 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-slate-500 font-medium">Target {targetType === "ROLE" ? "Role" : "User"}:</span>
              <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1">
                {targetType === "ROLE" ? (
                  <Badge variant="outline" className="bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-semibold">
                    {targetName || targetRole}
                  </Badge>
                ) : (
                  <span>{targetName} ({targetRole})</span>
                )}
              </span>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-slate-500 font-medium">Permission:</span>
              <span className="font-mono font-bold text-blue-600 dark:text-blue-400">
                {permission.id}
              </span>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-slate-500 font-medium">Action Type:</span>
              <Badge variant="secondary" className="text-[10px] uppercase font-bold">
                {permission.action || "Access"}
              </Badge>
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between">
              <span className="text-slate-500 font-medium">State Transition:</span>
              <div className="flex items-center gap-2 font-bold">
                <span className={`px-2 py-0.5 rounded text-[11px] ${
                  previousValue
                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                    : "bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300"
                }`}>
                  {previousValue ? "Granted (Active)" : "Disabled"}
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                <span className={`px-2 py-0.5 rounded text-[11px] ${
                  newValue
                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                    : "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300"
                }`}>
                  {newValue ? "Grant Access" : "Revoke Access"}
                </span>
              </div>
            </div>
          </div>

          {/* Scope & Practical Consequences */}
          <div className="space-y-2">
            <div>
              <span className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                <Info className="w-3.5 h-3.5 text-blue-500" />
                Scope of Permission:
              </span>
              <p className="text-slate-600 dark:text-slate-400 mt-0.5 pl-4 leading-relaxed">
                {permission.scope || permission.description}
              </p>
            </div>

            <div>
              <span className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                Practical Operational Consequences:
              </span>
              <p className="text-slate-600 dark:text-slate-400 mt-0.5 pl-4 leading-relaxed">
                {permission.consequences || (newValue ? "Grants authority to execute this operation." : "Restricts user from performing this operation.")}
              </p>
            </div>
          </div>

          {/* High Privilege Warning & Typed Confirmation */}
          {isHighPrivilege && (
            <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg space-y-2 text-red-800 dark:text-red-300">
              <div className="flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
                <div>
                  <p className="font-bold text-[11px]">Elevated Security Authorization Required</p>
                  <p className="text-[10px] mt-0.5 text-red-700 dark:text-red-400">
                    Modifying this permission directly impacts campus safety, confidential student records, or system configuration.
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-red-900 dark:text-red-200 mb-1">
                  Type <span className="underline font-mono">CONFIRM</span> to authenticate this change:
                </label>
                <Input
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  placeholder="CONFIRM"
                  className="h-8 text-xs bg-white dark:bg-slate-900 border-red-300 dark:border-red-800 font-mono"
                />
              </div>
            </div>
          )}

          {/* Reason Input */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Audit Reason / Justification:
            </label>
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g., Authorized department workload expansion"
              className="h-8 text-xs"
            />
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-0 pt-2 border-t border-slate-100 dark:border-slate-800">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleCancel}
            disabled={loading}
          >
            Cancel
          </Button>

          <Button
            type="button"
            size="sm"
            variant={newValue ? "default" : "destructive"}
            onClick={handleConfirm}
            disabled={isConfirmDisabled}
            className="gap-1.5"
          >
            {loading ? (
              <span>Saving...</span>
            ) : (
              <>
                <KeyRound className="w-3.5 h-3.5" />
                <span>{newValue ? "Authorize Permission" : "Revoke Permission"}</span>
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
