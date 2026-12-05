import React, { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { BedDouble, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import api from "@/services/api";

const STATUS_STYLE = {
  ACTIVE: "bg-emerald-50 text-emerald-700 border-emerald-200",
  MAINTENANCE_BLOCKED: "bg-amber-50 text-amber-700 border-amber-200"
};

const errMessage = (err) => err.response?.data?.message || err.message;

/**
 * Main Admin hostel layout manager: rooms, bed capacities, room types, maintenance blocks and retirement.
 * All rules (capacity limits, never below occupancy, retire only when empty) are enforced server-side.
 */
export default function RoomsLayoutManager() {
  const queryClient = useQueryClient();
  const [addForm, setAddForm] = useState({ roomNumber: "", floor: "", capacity: 2, roomType: "DOUBLE", block: "" });
  const [dialog, setDialog] = useState(null); // { kind: "edit" | "block" | "retire", room }
  const [form, setForm] = useState({});
  const [floorFilter, setFloorFilter] = useState("all");

  const { data, isLoading } = useQuery({
    queryKey: ["admin-topology-rooms"],
    queryFn: () => api.get("/admin/topology/rooms").then((r) => r.data)
  });

  const rooms = (data?.rooms || []).filter((r) => r.status !== "RETIRED");
  const retiredCount = (data?.rooms || []).length - rooms.length;
  const floors = useMemo(() => [...new Set(rooms.map((r) => r.floor))].sort((a, b) => a - b), [rooms]);
  const shown = floorFilter === "all" ? rooms : rooms.filter((r) => String(r.floor) === floorFilter);
  const totals = rooms.reduce((acc, r) => ({ beds: acc.beds + r.capacity, occupied: acc.occupied + Math.min(r.occupantCount, r.capacity), blocked: acc.blocked + (r.status === "MAINTENANCE_BLOCKED" ? 1 : 0) }), { beds: 0, occupied: 0, blocked: 0 });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["admin-topology-rooms"] });
    queryClient.invalidateQueries({ queryKey: ["room-inventory"] });
  };

  const addMutation = useMutation({
    mutationFn: () => api.post("/admin/topology/rooms", { ...addForm, floor: Number(addForm.floor), capacity: Number(addForm.capacity) }),
    onSuccess: (res) => {
      toast.success(`Room ${res.data.room.roomNumber} added`);
      setAddForm({ roomNumber: "", floor: "", capacity: 2, roomType: "DOUBLE", block: "" });
      refresh();
    },
    onError: (err) => toast.error(errMessage(err))
  });

  const actionMutation = useMutation({
    mutationFn: ({ kind, room }) => {
      const base = `/admin/topology/rooms/${encodeURIComponent(room.roomNumber)}`;
      if (kind === "edit") return api.patch(base, { capacity: Number(form.capacity), roomType: form.roomType, block: form.block, notes: form.notes, reason: form.reason });
      if (kind === "block") return api.post(`${base}/block`, { reason: form.reason, blockedUntil: form.blockedUntil ? new Date(`${form.blockedUntil}T23:59:59+05:30`).toISOString() : null });
      if (kind === "unblock") return api.post(`${base}/unblock`, { reason: "Maintenance completed" });
      return api.post(`${base}/retire`, { reason: form.reason });
    },
    onSuccess: (res, vars) => {
      const extra = vars.kind === "block" && res.data.occupantsRemaining ? ` (${res.data.occupantsRemaining} existing occupant(s) stay; no new allocations)` : "";
      toast.success(`Room ${vars.room.roomNumber} updated${extra}`);
      setDialog(null);
      refresh();
    },
    onError: (err) => toast.error(errMessage(err))
  });

  const openDialog = (kind, room) => {
    setForm(kind === "edit" ? { capacity: room.capacity, roomType: room.roomType, block: room.block || "", notes: room.notes || "", reason: "" } : { reason: "", blockedUntil: "" });
    setDialog({ kind, room });
  };

  const canSubmitDialog = dialog && (dialog.kind === "edit" || String(form.reason || "").trim());

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
        <div className="p-3 rounded-xl border border-border"><p className="text-muted-foreground">Rooms in service</p><p className="text-lg font-bold">{rooms.length}</p></div>
        <div className="p-3 rounded-xl border border-border"><p className="text-muted-foreground">Total beds</p><p className="text-lg font-bold">{totals.beds}</p></div>
        <div className="p-3 rounded-xl border border-border"><p className="text-muted-foreground">Beds occupied / reserved</p><p className="text-lg font-bold">{totals.occupied}</p></div>
        <div className="p-3 rounded-xl border border-border"><p className="text-muted-foreground">Blocked for maintenance</p><p className="text-lg font-bold">{totals.blocked}</p>{retiredCount > 0 && <p className="text-muted-foreground">{retiredCount} retired</p>}</div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-6 gap-3 p-4 rounded-xl border border-border bg-card items-end">
        <div><label className="text-xs font-semibold block mb-1">Room number</label><Input value={addForm.roomNumber} onChange={(e) => setAddForm({ ...addForm, roomNumber: e.target.value.toUpperCase() })} placeholder="e.g. 510" className="h-9 text-xs" /></div>
        <div><label className="text-xs font-semibold block mb-1">Floor</label><Input type="number" min={0} max={50} value={addForm.floor} onChange={(e) => setAddForm({ ...addForm, floor: e.target.value })} className="h-9 text-xs" /></div>
        <div><label className="text-xs font-semibold block mb-1">Beds</label><Input type="number" min={1} max={data?.maxRoomCapacity || 6} value={addForm.capacity} onChange={(e) => setAddForm({ ...addForm, capacity: e.target.value })} className="h-9 text-xs" /></div>
        <div>
          <label className="text-xs font-semibold block mb-1">Room type</label>
          <select value={addForm.roomType} onChange={(e) => setAddForm({ ...addForm, roomType: e.target.value })} className="w-full h-9 px-2 rounded-lg border border-border text-xs bg-background">
            {(data?.roomTypes || []).map((t) => <option key={t} value={t}>{t.replace("_", " ")}</option>)}
          </select>
        </div>
        <div><label className="text-xs font-semibold block mb-1">Block / wing (optional)</label><Input value={addForm.block} onChange={(e) => setAddForm({ ...addForm, block: e.target.value })} className="h-9 text-xs" /></div>
        <Button className="cursor-pointer" disabled={!addForm.roomNumber.trim() || addForm.floor === "" || addMutation.isPending} onClick={() => addMutation.mutate()}>
          <Plus className="w-4 h-4 mr-1" />{addMutation.isPending ? "Adding…" : "Add room"}
        </Button>
      </div>

      <div className="flex items-center gap-2 text-xs">
        <span className="font-semibold">Floor:</span>
        <select value={floorFilter} onChange={(e) => setFloorFilter(e.target.value)} className="h-8 px-2 rounded-lg border border-border bg-background">
          <option value="all">All floors</option>
          {floors.map((f) => <option key={f} value={String(f)}>Floor {f}</option>)}
        </select>
      </div>

      <div className="rounded-xl border border-border overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-muted/50 text-left">
            <tr><th className="p-2">Room</th><th className="p-2">Floor</th><th className="p-2">Type</th><th className="p-2">Occupancy</th><th className="p-2">Status</th><th className="p-2 text-right">Actions</th></tr>
          </thead>
          <tbody>
            {isLoading && <tr><td colSpan={6} className="p-4 text-center text-muted-foreground"><Loader2 className="w-4 h-4 inline animate-spin" /> Loading rooms…</td></tr>}
            {shown.map((r) => (
              <tr key={r.roomNumber} className="border-t border-border">
                <td className="p-2 font-semibold"><BedDouble className="w-3.5 h-3.5 inline mr-1 text-muted-foreground" />{r.roomNumber}{r.block ? <span className="text-muted-foreground"> · {r.block}</span> : null}</td>
                <td className="p-2">{r.floor}</td>
                <td className="p-2">{r.roomType.replace("_", " ")}</td>
                <td className="p-2"><span className={r.occupantCount > r.capacity ? "text-red-600 font-semibold" : ""}>{r.occupantCount} / {r.capacity}</span></td>
                <td className="p-2">
                  <Badge variant="outline" className={STATUS_STYLE[r.status]}>{r.status === "ACTIVE" ? "Active" : "Maintenance"}</Badge>
                  {r.status === "MAINTENANCE_BLOCKED" && <div className="text-muted-foreground mt-0.5">{r.blockReason}{r.blockedUntil ? ` · until ${new Date(r.blockedUntil).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}` : ""}</div>}
                </td>
                <td className="p-2 text-right space-x-1 whitespace-nowrap">
                  <Button size="sm" variant="outline" className="h-7 text-[11px] cursor-pointer" onClick={() => openDialog("edit", r)}>Edit</Button>
                  {r.status === "ACTIVE"
                    ? <Button size="sm" variant="outline" className="h-7 text-[11px] cursor-pointer" onClick={() => openDialog("block", r)}>Block</Button>
                    : <Button size="sm" variant="outline" className="h-7 text-[11px] cursor-pointer" disabled={actionMutation.isPending} onClick={() => actionMutation.mutate({ kind: "unblock", room: r })}>Unblock</Button>}
                  <Button size="sm" variant="destructive" className="h-7 text-[11px] cursor-pointer" disabled={r.occupantCount > 0} title={r.occupantCount > 0 ? "Move occupants before retiring" : undefined} onClick={() => openDialog("retire", r)}>Retire</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Dialog open={Boolean(dialog)} onOpenChange={(open) => { if (!open) setDialog(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {dialog?.kind === "edit" ? `Edit Room ${dialog?.room.roomNumber}` : dialog?.kind === "block" ? `Block Room ${dialog?.room.roomNumber} for maintenance` : `Retire Room ${dialog?.room.roomNumber}`}
            </DialogTitle>
            <DialogDescription>
              {dialog?.kind === "edit" && `Beds can't go below the ${dialog?.room.occupantCount} currently occupied or reserved.`}
              {dialog?.kind === "block" && "Existing occupants stay; the room accepts no new allocations until unblocked."}
              {dialog?.kind === "retire" && "The room is removed from service and history is preserved. Requires step-up verification."}
            </DialogDescription>
          </DialogHeader>
          {dialog?.kind === "edit" ? (
            <div className="grid grid-cols-2 gap-3">
              <div><label className="text-xs font-semibold block mb-1">Beds</label><Input type="number" min={Math.max(1, dialog.room.occupantCount)} max={data?.maxRoomCapacity || 6} value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} className="h-9 text-xs" /></div>
              <div>
                <label className="text-xs font-semibold block mb-1">Room type</label>
                <select value={form.roomType} onChange={(e) => setForm({ ...form, roomType: e.target.value })} className="w-full h-9 px-2 rounded-lg border border-border text-xs bg-background">
                  {(data?.roomTypes || []).map((t) => <option key={t} value={t}>{t.replace("_", " ")}</option>)}
                </select>
              </div>
              <div><label className="text-xs font-semibold block mb-1">Block / wing</label><Input value={form.block} onChange={(e) => setForm({ ...form, block: e.target.value })} className="h-9 text-xs" /></div>
              <div><label className="text-xs font-semibold block mb-1">Notes</label><Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="h-9 text-xs" /></div>
              <div className="col-span-2"><label className="text-xs font-semibold block mb-1">Reason (audited)</label><Input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className="h-9 text-xs" /></div>
            </div>
          ) : (
            <div className="space-y-3">
              <div><label className="text-xs font-semibold block mb-1">Reason (required, audited)</label><Input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className="h-9 text-xs" autoFocus /></div>
              {dialog?.kind === "block" && (
                <div><label className="text-xs font-semibold block mb-1">Expected back in service (optional, IST)</label><Input type="date" value={form.blockedUntil} onChange={(e) => setForm({ ...form, blockedUntil: e.target.value })} className="h-9 text-xs" /></div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" className="cursor-pointer" onClick={() => setDialog(null)}>Cancel</Button>
            <Button className="cursor-pointer" variant={dialog?.kind === "retire" ? "destructive" : "default"} disabled={!canSubmitDialog || actionMutation.isPending}
              onClick={() => actionMutation.mutate(dialog)}>
              {actionMutation.isPending ? "Saving…" : dialog?.kind === "edit" ? "Save" : dialog?.kind === "block" ? "Block room" : "Retire room"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
