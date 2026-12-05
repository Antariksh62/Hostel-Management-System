import React, { useEffect, useRef, useState } from "react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import api from "@/services/api";
import { onStepUpRequested } from "@/services/stepUp";

/**
 * Global Main Admin step-up MFA prompt. Opened by the API interceptor whenever the backend
 * answers STEPUP_MFA_REQUIRED; the original request is retried after successful verification.
 */
export default function StepUpDialog() {
  const [open, setOpen] = useState(false);
  const [otp, setOtp] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pendingRef = useRef(null);

  useEffect(() => onStepUpRequested((pending) => {
    pendingRef.current = pending;
    setOtp("");
    setCodeSent(false);
    setError("");
    setOpen(true);
  }), []);

  const settle = (ok) => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    setOpen(false);
    if (!pending) return;
    if (ok) pending.resolve();
    else pending.reject(new Error("Step-up verification cancelled"));
  };

  const sendCode = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await api.post("/auth/admin/stepup/request");
      setCodeSent(true);
      toast.success(res.data?.message || "Verification code sent to your administrator email.");
    } catch (err) {
      setError(err.response?.data?.message || "Failed to send verification code.");
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    setBusy(true);
    setError("");
    try {
      await api.post("/auth/admin/stepup/verify", { otp: otp.trim() });
      toast.success("Identity verified. Continuing with your action.");
      settle(true);
    } catch (err) {
      setError(err.response?.data?.message || "Verification failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(val) => { if (!val) settle(false); }}>
      <DialogContent className="max-w-md bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-blue-600" />
            Verify it's you
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-500">
            This is a sensitive administrative action. Enter the one-time code sent to your registered administrator email; sensitive actions stay unlocked for 10 minutes.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2">
          {!codeSent ? (
            <Button onClick={sendCode} disabled={busy} className="w-full cursor-pointer">
              {busy ? "Sending..." : "Send verification code"}
            </Button>
          ) : (
            <div className="space-y-2">
              <label htmlFor="stepup-otp" className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                6-digit verification code
              </label>
              <Input
                id="stepup-otp"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                onKeyDown={(e) => { if (e.key === "Enter" && otp.length === 6 && !busy) verify(); }}
                autoFocus
              />
              <button type="button" onClick={sendCode} disabled={busy} className="text-[11px] text-blue-600 hover:underline cursor-pointer disabled:opacity-50">
                Resend code
              </button>
            </div>
          )}
          {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => settle(false)} disabled={busy} className="cursor-pointer">Cancel</Button>
          {codeSent && (
            <Button onClick={verify} disabled={busy || otp.length !== 6} className="cursor-pointer">
              {busy ? "Verifying..." : "Verify & continue"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
