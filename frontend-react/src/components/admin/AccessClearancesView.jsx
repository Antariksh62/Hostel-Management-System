import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { CheckCircle2, XCircle, Search, ShieldCheck, Loader2, KeyRound } from "lucide-react";
import { toast } from "sonner";
import api from "@/services/api";
import { useDebounce } from "@/hooks/useDebounce";

const STATUS_STYLE = {
  ACTIVE: "bg-emerald-50 text-emerald-700 border-emerald-200",
  EXPIRING_SOON: "bg-amber-50 text-amber-700 border-amber-200",
  RECERT_DUE: "bg-orange-50 text-orange-700 border-orange-200",
  UNTRACKED: "bg-red-50 text-red-700 border-red-200"
};

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }) : "—");

/** Debounced user search against /admin/users; returns the selected user via onSelect. */
function UserPicker({ label, selected, onSelect }) {
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebounce(query.trim(), 300);
  const { data, isFetching } = useQuery({
    queryKey: ["access-user-search", debouncedQuery],
    queryFn: () => api.get(`/admin/users?page=1&limit=8&category=all&search=${encodeURIComponent(debouncedQuery)}`).then((r) => r.data?.users || []),
    enabled: debouncedQuery.length >= 2
  });
  return (
    <div className="space-y-1">
      <label className="text-xs font-semibold block">{label}</label>
      {selected ? (
        <div className="flex items-center justify-between h-9 px-3 rounded-lg border border-border text-xs">
          <span className="truncate">{selected.name} · {selected.email} · <strong>{selected.role}</strong></span>
          <button type="button" className="text-primary hover:underline cursor-pointer" onClick={() => onSelect(null)}>Change</button>
        </div>
      ) : (
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name or email (min 2 chars)" className="h-9 text-xs pl-8" />
          {query.trim().length >= 2 && (
            <div className="absolute z-20 mt-1 w-full rounded-lg border border-border bg-background shadow-lg max-h-56 overflow-auto">
              {isFetching && <p className="p-2 text-xs text-muted-foreground">Searching…</p>}
              {!isFetching && (data || []).length === 0 && <p className="p-2 text-xs text-muted-foreground">No matching users</p>}
              {(data || []).map((u) => (
                <button key={u.id || u._id} type="button" className="w-full text-left px-3 py-2 text-xs hover:bg-muted cursor-pointer"
                  onClick={() => { onSelect({ id: u.id || u._id, name: u.name, email: u.email, role: u.role }); setQuery(""); }}>
                  {u.name} · {u.email} · <strong>{u.role}</strong>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function AccessClearancesView() {
  const queryClient = useQueryClient();
  const [grantUser, setGrantUser] = useState(null);
  const [grantForm, setGrantForm] = useState({ clearance: "SECURITY", reason: "", expiresAt: "" });
  const [rowAction, setRowAction] = useState(null); // { row, kind: "revoke" | "recertify" }
  const [actionReason, setActionReason] = useState("");
  const [explainUser, setExplainUser] = useState(null);
  const [capability, setCapability] = useState("");
  const [explainRequest, setExplainRequest] = useState(null);

  const { data: register, isLoading } = useQuery({
    queryKey: ["admin-clearances"],
    queryFn: () => api.get("/admin/clearances").then((r) => r.data)
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["admin-clearances"] });
    queryClient.invalidateQueries({ queryKey: ["access-explain"] });
  };

  const grantMutation = useMutation({
    mutationFn: () => api.post("/admin/clearances", {
      userId: grantUser.id,
      clearance: grantForm.clearance,
      reason: grantForm.reason.trim(),
      expiresAt: grantForm.expiresAt ? new Date(`${grantForm.expiresAt}T23:59:59+05:30`).toISOString() : null
    }),
    onSuccess: (res) => {
      toast.success(res.data?.message || "Clearance granted");
      setGrantUser(null);
      setGrantForm({ clearance: "SECURITY", reason: "", expiresAt: "" });
      refresh();
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  const rowMutation = useMutation({
    mutationFn: ({ row, kind }) => api.post(`/admin/clearances/${row.userId}/${row.clearance}/${kind}`, { reason: actionReason.trim() }),
    onSuccess: (res) => {
      toast.success(res.data?.message || "Updated");
      setRowAction(null);
      setActionReason("");
      refresh();
    },
    onError: (err) => toast.error(err.response?.data?.message || err.message)
  });

  const { data: explanation, isFetching: explaining, error: explainError } = useQuery({
    queryKey: ["access-explain", explainRequest],
    queryFn: () => api.get(`/admin/access/explain?userId=${explainRequest.userId}${explainRequest.capability ? `&capability=${encodeURIComponent(explainRequest.capability)}` : ""}`).then((r) => r.data),
    enabled: Boolean(explainRequest)
  });

  const rows = register?.rows || [];

  return (
    <div className="space-y-8">
      {/* ── Clearance Register ───────────────────────────────────────────── */}
      <section className="space-y-4">
        <div>
          <h3 className="text-sm font-bold flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-primary" /> Clearance Register</h3>
          <p className="text-xs text-muted-foreground">
            Security and Anti-Ragging clearances with reason, optional expiry, and recertification every {register?.recertIntervalDays ?? 90} days.
            Main Admins have automatic Anti-Ragging access and do not need a grant.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 p-4 rounded-xl border border-border bg-card">
          <div className="md:col-span-2">
            <UserPicker label="Grant clearance to" selected={grantUser} onSelect={setGrantUser} />
          </div>
          <div>
            <label className="text-xs font-semibold block mb-1">Clearance</label>
            <select value={grantForm.clearance} onChange={(e) => setGrantForm({ ...grantForm, clearance: e.target.value })}
              className="w-full h-9 px-3 rounded-lg border border-border text-xs bg-background">
              <option value="SECURITY">Security desk</option>
              <option value="ANTI_RAGGING">Anti-Ragging (confidential)</option>
            </select>
          </div>
          <div>
            <label className="text-xs font-semibold block mb-1">Expires on (optional, IST)</label>
            <Input type="date" value={grantForm.expiresAt} onChange={(e) => setGrantForm({ ...grantForm, expiresAt: e.target.value })} className="h-9 text-xs" />
          </div>
          <div className="md:col-span-3">
            <label className="text-xs font-semibold block mb-1">Reason (required, audited)</label>
            <Input value={grantForm.reason} onChange={(e) => setGrantForm({ ...grantForm, reason: e.target.value })} placeholder="e.g. Appointed to Anti-Ragging squad for AY 2026-27" className="h-9 text-xs" />
          </div>
          <div className="flex items-end">
            <Button className="w-full cursor-pointer" disabled={!grantUser || !grantForm.reason.trim() || grantMutation.isPending} onClick={() => grantMutation.mutate()}>
              {grantMutation.isPending ? "Granting…" : "Grant clearance"}
            </Button>
          </div>
        </div>

        <div className="rounded-xl border border-border overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-muted/50 text-left">
              <tr>
                <th className="p-2">Holder</th><th className="p-2">Clearance</th><th className="p-2">Status</th>
                <th className="p-2">Granted</th><th className="p-2">Expires</th><th className="p-2">Recert due</th><th className="p-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <tr><td colSpan={7} className="p-4 text-center text-muted-foreground"><Loader2 className="w-4 h-4 inline animate-spin" /> Loading…</td></tr>}
              {!isLoading && rows.length === 0 && <tr><td colSpan={7} className="p-4 text-center text-muted-foreground">No clearance holders yet.</td></tr>}
              {rows.map((r) => (
                <tr key={`${r.userId}-${r.clearance}`} className="border-t border-border">
                  <td className="p-2"><div className="font-semibold">{r.name}</div><div className="text-muted-foreground">{r.email} · {r.role}</div></td>
                  <td className="p-2"><Badge variant="outline">{r.clearance === "ANTI_RAGGING" ? "Anti-Ragging" : "Security"}</Badge></td>
                  <td className="p-2"><Badge variant="outline" className={STATUS_STYLE[r.status]}>{r.status.replace("_", " ")}</Badge></td>
                  <td className="p-2">{fmtDate(r.grantedAt)}{r.grantedBy ? ` · ${r.grantedBy}` : ""}{r.reason && <div className="text-muted-foreground truncate max-w-[220px]" title={r.reason}>{r.reason}</div>}</td>
                  <td className="p-2">{fmtDate(r.expiresAt)}</td>
                  <td className="p-2">{fmtDate(r.recertDueAt)}</td>
                  <td className="p-2 text-right space-x-2 whitespace-nowrap">
                    <Button size="sm" variant="outline" className="h-7 text-[11px] cursor-pointer" onClick={() => setRowAction({ row: r, kind: "recertify" })}>Recertify</Button>
                    <Button size="sm" variant="destructive" className="h-7 text-[11px] cursor-pointer" onClick={() => setRowAction({ row: r, kind: "revoke" })}>Revoke</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* ── Explain Access ───────────────────────────────────────────────── */}
      <section className="space-y-4">
        <div>
          <h3 className="text-sm font-bold flex items-center gap-2"><KeyRound className="w-4 h-4 text-primary" /> Explain Access</h3>
          <p className="text-xs text-muted-foreground">Why can (or can't) a user reach each part of the system? Uses the same rules the API enforces.</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 p-4 rounded-xl border border-border bg-card">
          <div className="md:col-span-2"><UserPicker label="User" selected={explainUser} onSelect={setExplainUser} /></div>
          <div>
            <label className="text-xs font-semibold block mb-1">Capability (optional)</label>
            <Input value={capability} onChange={(e) => setCapability(e.target.value)} placeholder="e.g. rooms:transfer" className="h-9 text-xs" />
          </div>
          <div className="flex items-end">
            <Button className="w-full cursor-pointer" disabled={!explainUser || explaining}
              onClick={() => setExplainRequest({ userId: explainUser.id, capability: capability.trim() })}>
              {explaining ? "Explaining…" : "Explain access"}
            </Button>
          </div>
        </div>

        {explainError && <p className="text-xs text-red-600">{explainError.response?.data?.message || explainError.message}</p>}
        {explanation && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-lg border border-border">
                <p className="font-semibold mb-1">Identity</p>
                <p>{explanation.user.name} · {explanation.user.role}{explanation.user.isSystemRole ? "" : " (custom role)"}</p>
                <p className="text-muted-foreground">{explanation.user.isActive ? "Active" : "Deactivated"}{explanation.user.isSupervisor ? " · Department supervisor" : ""}</p>
              </div>
              <div className="p-3 rounded-lg border border-border">
                <p className="font-semibold mb-1">Permissions</p>
                <p>Role matrix: {explanation.permissions.rolePermissions.length} ({explanation.permissions.roleSource === "CONFIGURED" ? "customized" : "system default"})</p>
                <p>Effective: {explanation.permissions.effective.length}</p>
                <p>Granted: {explanation.permissions.granted.join(", ") || "—"}</p>
                <p>Revoked: {explanation.permissions.revoked.join(", ") || "—"}</p>
                <p>Clearances: {explanation.permissions.clearances.join(", ") || "—"}</p>
              </div>
              <div className="p-3 rounded-lg border border-border">
                <p className="font-semibold mb-1">Scope</p>
                <p>Level: {explanation.scope.level}</p>
                <p>Departments: {explanation.scope.departments.length || "—"}</p>
                <p>Floors/blocks: {explanation.scope.unrestricted ? "Unrestricted" : [...explanation.scope.floors, ...explanation.scope.blocks].join(", ")}</p>
                <p>Active delegations: {explanation.permissions.delegations.length}</p>
              </div>
            </div>

            {explanation.capabilityCheck && (
              <div className={`p-3 rounded-lg border text-xs ${explanation.capabilityCheck.allowed ? "border-emerald-200 bg-emerald-50/50" : "border-red-200 bg-red-50/50"}`}>
                <p className="font-semibold">{explanation.capabilityCheck.capability}: {explanation.capabilityCheck.allowed ? "ALLOWED" : "DENIED"}</p>
                <ul className="list-disc ml-5 mt-1">{explanation.capabilityCheck.trail.map((t, i) => <li key={i}>{t}</li>)}</ul>
              </div>
            )}

            <div className="rounded-xl border border-border overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 text-left"><tr><th className="p-2">Area</th><th className="p-2">Decision</th><th className="p-2">Why</th></tr></thead>
                <tbody>
                  {explanation.gates.map((g) => (
                    <tr key={g.key} className="border-t border-border">
                      <td className="p-2"><div className="font-semibold">{g.label}</div><div className="text-muted-foreground">{g.delegable ? "Delegable via capability" : "Non-delegable"}</div></td>
                      <td className="p-2">
                        {g.allowed
                          ? <span className="inline-flex items-center gap-1 text-emerald-700"><CheckCircle2 className="w-3.5 h-3.5" /> Allowed ({g.via})</span>
                          : <span className="inline-flex items-center gap-1 text-red-700"><XCircle className="w-3.5 h-3.5" /> Denied</span>}
                      </td>
                      <td className="p-2">{g.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      <Dialog open={Boolean(rowAction)} onOpenChange={(open) => { if (!open) { setRowAction(null); setActionReason(""); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{rowAction?.kind === "revoke" ? "Revoke clearance" : "Recertify clearance"}</DialogTitle>
            <DialogDescription>
              {rowAction?.row.name} · {rowAction?.row.clearance === "ANTI_RAGGING" ? "Anti-Ragging" : "Security"}.
              {rowAction?.kind === "revoke" ? " Access ends immediately and active sessions are disconnected." : " Confirms the holder still needs this clearance."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <label htmlFor="clearance-reason" className="text-xs font-semibold">Reason (required, audited)</label>
            <Input id="clearance-reason" value={actionReason} onChange={(e) => setActionReason(e.target.value)} className="h-9 text-xs" autoFocus />
          </div>
          <DialogFooter>
            <Button variant="outline" className="cursor-pointer" onClick={() => setRowAction(null)}>Cancel</Button>
            <Button variant={rowAction?.kind === "revoke" ? "destructive" : "default"} className="cursor-pointer"
              disabled={!actionReason.trim() || rowMutation.isPending} onClick={() => rowMutation.mutate(rowAction)}>
              {rowMutation.isPending ? "Saving…" : rowAction?.kind === "revoke" ? "Revoke" : "Recertify"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
