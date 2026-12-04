import React, { useState, useContext, useRef, useEffect } from "react";
import { useTranslation } from "react-i18next";
import LanguageSwitcher from "@/components/common/LanguageSwitcher";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Building2, Loader2, Mail } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ThemeButton } from "@/components/hms/app-shell";
import { AuthContext } from "@/context/AuthContext";
import api from "@/services/api";

const STUDENT_EMAIL_DOMAIN = "@ms.pict.edu";

export default function Login() {
  const { login, studentLogin } = useContext(AuthContext);
  const navigate = useNavigate();
  const { t } = useTranslation();

  const [role, setRole] = useState("student");
  const [step, setStep] = useState("identity"); // "identity" | "otp" | "register" | "password"
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [resendTimer, setResendTimer] = useState(0);

  // Student auth state
  const [studentToken, setStudentToken] = useState("");
  const [form, setForm] = useState({
    fullName: "",
    prn: "",
    branch: "",
    joiningYear: "",
    rollNumber: "",
    classDiv: "",
    year: "FY",
    doorNumber: "",
  });

  const timerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  const startResendCountdown = (seconds = 60) => {
    if (timerRef.current) clearInterval(timerRef.current);
    setResendTimer(seconds);
    timerRef.current = setInterval(() => {
      setResendTimer((prev) => {
        if (prev <= 1) {
          clearInterval(timerRef.current);
          timerRef.current = null;
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  function switchRole(next) {
    setRole(next);
    setStep("identity");
    setError(null);
    setNotice(null);
    setOtp("");
    setPassword("");
  }

  function quickFill(roleKey, testEmail, testPassword) {
    setRole(roleKey);
    setEmail(testEmail);
    setPassword(testPassword);
    setStep("password");
    setError(null);
    setNotice(null);
  }

  // Handle identity submission (email)
  async function handleIdentity(e) {
    e.preventDefault();
    setError(null);

    if (role === "student") {
      const cleanEmail = email.trim().toLowerCase();
      if (!cleanEmail || !cleanEmail.includes("@")) {
        setError("Please enter a valid institutional or registered resident email address.");
        return;
      }

      setBusy(true);
      try {
        const res = await api.post("/auth/student/send-otp", { email: cleanEmail });
        if (res.data?.devOtp) {
          setOtp(res.data.devOtp);
          setNotice(`Verification code sent. Dev OTP: ${res.data.devOtp}`);
        } else {
          setNotice("A 6-digit verification code was sent to your college email.");
        }
        setStep("otp");
        startResendCountdown(res.data?.resendAfter || 60);
      } catch (err) {
        setError(err.response?.data?.message || "Failed to send OTP. Please try again.");
        if (err.response?.data?.resendAfter) {
          startResendCountdown(err.response.data.resendAfter);
        }
      } finally {
        setBusy(false);
      }
      return;
    }

    // Staff or Warden goes to password step
    setStep("password");
  }

  // Handle student OTP verification
  async function handleOtp(e) {
    e.preventDefault();
    setError(null);
    setBusy(true);

    try {
      const res = await api.post("/auth/student/verify-otp", {
        email: email.trim().toLowerCase(),
        otp: otp.trim(),
      });

      const { token, user: userData, prnInfo } = res.data;
      const isComplete = Boolean(userData?.profileComplete ?? res.data?.isProfileComplete);

      if (isComplete) {
        studentLogin(token, userData);
        navigate("/student-dashboard");
      } else {
        // Need profile completion
        setStudentToken(token);
        const autoPrn = prnInfo || {
          prn: userData?.prn || "",
          branch: userData?.branch || "",
          joiningYear: userData?.joiningYear ? String(userData.joiningYear) : "",
        };
        setForm((prev) => ({
          ...prev,
          prn: autoPrn.prn || prev.prn || "",
          branch: autoPrn.branch || prev.branch || "",
          joiningYear: autoPrn.joiningYear ? String(autoPrn.joiningYear) : prev.joiningYear,
        }));
        setNotice("First time here — please complete your hostel profile.");
        setStep("register");
      }
    } catch (err) {
      setError(err.response?.data?.message || "Incorrect verification code. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  // Handle resend OTP
  async function handleResendOtp() {
    if (resendTimer > 0) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.post("/auth/student/send-otp", {
        email: email.trim().toLowerCase(),
      });
      setNotice("A new 6-digit code has been sent.");
      startResendCountdown(res.data?.resendAfter || 60);
    } catch (err) {
      setError(err.response?.data?.message || "Failed to resend code.");
    } finally {
      setBusy(false);
    }
  }

  // Handle student profile completion
  async function handleRegister(e) {
    e.preventDefault();
    setError(null);

    const missing = ["fullName", "rollNumber", "doorNumber", "mobileNumber"].some(
      (k) => !form[k] || !String(form[k]).trim()
    );
    if (missing) {
      setError("Please fill in all required profile fields including mobile number.");
      return;
    }

    const mobileRegex = /^[6-9]\d{9}$/;
    if (!mobileRegex.test(String(form.mobileNumber || "").trim())) {
      setError("Please enter a valid 10-digit Indian mobile number (begins with 6-9).");
      return;
    }

    setBusy(true);
    try {
      const res = await api.post(
        "/auth/student/complete-profile",
        {
          token: studentToken,
          fullName: form.fullName.trim(),
          rollNumber: form.rollNumber.trim(),
          branch: form.branch || "CE",
          classDiv: form.classDiv || "1",
          year: form.year || "FY",
          doorNumber: form.doorNumber.trim(),
          mobileNumber: form.mobileNumber.trim(),
          acceptedTC: true,
        },
        {
          headers: {
            Authorization: `Bearer ${studentToken}`,
          },
        }
      );

      const { token, user: userData } = res.data;
      studentLogin(token || studentToken, userData);
      navigate("/student-dashboard");
    } catch (err) {
      setError(err.response?.data?.message || "Failed to complete profile.");
    } finally {
      setBusy(false);
    }
  }

  // Handle staff / warden password sign in
  async function handlePassword(e) {
    e.preventDefault();
    setError(null);
    setBusy(true);

    try {
      const res = await login(email.trim(), password);
      const loggedUser = res?.user || JSON.parse(sessionStorage.getItem("user"));

      if (loggedUser?.role === "MAIN_ADMIN") {
        navigate("/main-admin-dashboard");
      } else if (loggedUser?.dashboardPermissions?.includes("SECURITY")) {
        navigate("/security-dashboard");
      } else if (loggedUser?.dashboardPermissions?.includes("ANTI_RAGGING")) {
        navigate("/anti-ragging-dashboard");
      } else if (loggedUser?.role === "HEADWARDEN") {
        navigate("/headwarden-dashboard");
      } else if (loggedUser?.role === "WARDEN") {
        navigate("/admin-dashboard");
      } else if (loggedUser?.role === "STAFF") {
        navigate("/staff-dashboard");
      } else if (loggedUser?.role === "INCHARGE") {
        navigate("/incharge-dashboard");
      } else if (loggedUser?.role === "WIFI_INCHARGE") {
        navigate("/wifi-dashboard");
      } else {
        navigate("/student-dashboard");
      }
    } catch (err) {
      if (!err.response) {
        setError("Network error: Unable to connect to backend server on port 5000.");
      } else {
        setError(err.response?.data?.message || "Incorrect email or password.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="hms-root flex min-h-screen flex-col bg-background text-foreground">
      <header className="flex items-center justify-between px-4 py-4 sm:px-6">
        <div className="flex items-center gap-2">
          <Building2 className="size-5 text-primary" aria-hidden />
          <span className="text-sm font-semibold tracking-tight">Hostel Management System</span>
        </div>
        <div className="flex items-center gap-2">
          <LanguageSwitcher />
          <ThemeButton />
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 pb-16 sm:px-6">
        <div className="w-full max-w-md">
          <h1 className="text-2xl font-bold tracking-tight">{t("common.sign_in", "Sign in")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("auth.student_otp_note", "Choose your role to access your hostel services.")}
          </p>

          <Tabs value={role} onValueChange={switchRole} className="mt-6">
            <TabsList className="grid w-full grid-cols-5 h-11 p-1 bg-muted/70 rounded-xl gap-1 border border-border/40">
              <TabsTrigger
                value="student"
                onClick={() => switchRole("student")}
                className="rounded-lg text-xs font-semibold px-1.5 py-1.5 transition-all truncate data-[state=active]:bg-background data-[state=active]:text-primary data-[state=active]:shadow-xs"
              >
                {t("auth.student_tab", "Student")}
              </TabsTrigger>
              <TabsTrigger
                value="admin"
                onClick={() => switchRole("admin")}
                className="rounded-lg text-xs font-semibold px-1.5 py-1.5 transition-all truncate data-[state=active]:bg-background data-[state=active]:text-primary data-[state=active]:shadow-xs"
              >
                {t("auth.admin_tab", "Admin")}
              </TabsTrigger>
              <TabsTrigger
                value="staff"
                onClick={() => switchRole("staff")}
                className="rounded-lg text-xs font-semibold px-1.5 py-1.5 transition-all truncate data-[state=active]:bg-background data-[state=active]:text-primary data-[state=active]:shadow-xs"
              >
                {t("auth.staff_tab", "Staff")}
              </TabsTrigger>
              <TabsTrigger
                value="warden"
                onClick={() => switchRole("warden")}
                className="rounded-lg text-xs font-semibold px-1.5 py-1.5 transition-all truncate data-[state=active]:bg-background data-[state=active]:text-primary data-[state=active]:shadow-xs"
              >
                {t("auth.warden_tab", "Warden")}
              </TabsTrigger>
              <TabsTrigger
                value="incharge"
                onClick={() => switchRole("incharge")}
                className="rounded-lg text-xs font-semibold px-1.5 py-1.5 transition-all truncate data-[state=active]:bg-background data-[state=active]:text-primary data-[state=active]:shadow-xs"
              >
                {t("auth.incharge_tab", "Incharge")}
              </TabsTrigger>
            </TabsList>
          </Tabs>

          <div className="mt-5 rounded-xl border border-border bg-card p-5 shadow-xs">
            {step === "identity" ? (
              <form onSubmit={handleIdentity} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="email">{role === "student" ? t("auth.email_label", "College email") : t("auth.admin_email_label", "Work email")}</Label>
                  <Input
                    id="email"
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    required
                    maxLength={120}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={
                      role === "student"
                        ? `you${STUDENT_EMAIL_DOMAIN}`
                        : role === "admin"
                        ? "admin@pict.edu"
                        : role === "incharge"
                        ? "incharge@pict.edu"
                        : role === "warden"
                        ? "warden@pict.edu"
                        : "staff@pict.edu"
                    }
                    className="h-11"
                  />
                  {role === "student" ? (
                    <p className="text-xs text-muted-foreground">
                      PICT students ({STUDENT_EMAIL_DOMAIN}) and registered hostel resident emails.
                    </p>
                  ) : null}
                </div>

                {error ? <p className="text-sm text-[var(--hms-critical-foreground)]">{error}</p> : null}

                <Button type="submit" className="h-11 w-full" disabled={busy}>
                  {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                  {role === "student" ? t("auth.send_otp_btn", "Send OTP") : t("common.proceed", "Continue")}
                </Button>
              </form>
            ) : null}

            {step === "otp" ? (
              <form onSubmit={handleOtp} className="space-y-4">
                <BackLink onClick={() => setStep("identity")} />
                <div className="space-y-2">
                  <Label htmlFor="otp">{t("auth.otp_label", "Enter 6-Digit OTP")}</Label>
                  <InputOTP id="otp" maxLength={6} value={otp} onChange={setOtp} containerClassName="justify-between">
                    <InputOTPGroup className="gap-2">
                      {[0, 1, 2, 3, 4, 5].map((i) => (
                        <InputOTPSlot key={i} index={i} className="size-11 rounded-md border" />
                      ))}
                    </InputOTPGroup>
                  </InputOTP>
                  {notice ? <p className="text-xs text-muted-foreground">{notice}</p> : null}
                </div>

                {error ? <p className="text-sm text-[var(--hms-critical-foreground)]">{error}</p> : null}

                <Button type="submit" className="h-11 w-full" disabled={busy || otp.length !== 6}>
                  {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                  {t("auth.verify_otp_btn", "Verify OTP & Continue")}
                </Button>

                <Button
                  type="button"
                  variant="ghost"
                  className="h-11 w-full"
                  disabled={busy || resendTimer > 0}
                  onClick={handleResendOtp}
                >
                  {resendTimer > 0 ? `Resend code in ${resendTimer}s` : "Resend code"}
                </Button>
              </form>
            ) : null}

            {step === "register" ? (
              <form onSubmit={handleRegister} className="space-y-4">
                <BackLink onClick={() => setStep("otp")} />
                <p className="text-sm text-muted-foreground">{notice}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field
                    label="Full name"
                    value={form.fullName}
                    onChange={(v) => setForm({ ...form, fullName: v })}
                    className="sm:col-span-2"
                  />
                  <Field
                    label="PRN"
                    value={form.prn}
                    onChange={(v) => setForm({ ...form, prn: v })}
                  />
                  <Field
                    label="Branch"
                    value={form.branch}
                    onChange={(v) => setForm({ ...form, branch: v })}
                  />
                  <Field
                    label="Roll number"
                    value={form.rollNumber}
                    onChange={(v) => setForm({ ...form, rollNumber: v })}
                  />
                  <Field
                    label="Class & Division"
                    value={form.classDiv}
                    onChange={(v) => setForm({ ...form, classDiv: v })}
                    placeholder="e.g. SE-1"
                  />
                  <Field
                    label="Year"
                    value={form.year}
                    onChange={(v) => setForm({ ...form, year: v })}
                    placeholder="FY / SY / TY"
                  />
                  <Field
                    label="Room number"
                    value={form.doorNumber}
                    onChange={(v) => setForm({ ...form, doorNumber: v })}
                    placeholder="e.g. 101"
                  />
                  <Field
                    label="Mobile number"
                    value={form.mobileNumber || ""}
                    onChange={(v) => setForm({ ...form, mobileNumber: v })}
                    placeholder="10-digit mobile (e.g. 9876543210)"
                  />
                </div>

                {error ? <p className="text-sm text-[var(--hms-critical-foreground)]">{error}</p> : null}

                <Button type="submit" className="h-11 w-full" disabled={busy}>
                  {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                  Complete Profile & Enter
                </Button>
              </form>
            ) : null}

            {step === "password" ? (
              <form onSubmit={handlePassword} className="space-y-4">
                <BackLink onClick={() => setStep("identity")} />
                <div className="space-y-2">
                  <Label htmlFor="password">{t("auth.password_label", "Password")}</Label>
                  <Input
                    id="password"
                    type="password"
                    autoComplete="current-password"
                    required
                    maxLength={72}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="h-11"
                  />
                </div>

                {error ? <p className="text-sm text-[var(--hms-critical-foreground)]">{error}</p> : null}

                <Button type="submit" className="h-11 w-full" disabled={busy}>
                  {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                  {t("common.sign_in", "Sign in")}
                </Button>
              </form>
            ) : null}
          </div>

          <div className="mt-4 p-4 rounded-xl border border-dashed border-border/80 bg-muted/30 text-xs">
            <p className="font-semibold text-muted-foreground mb-2">Quick Sign-in Credentials (Click to Autofill):</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => quickFill("admin", "admin@pict.edu", "Admin@123")}
                className="px-2.5 py-1 rounded-md bg-background border border-border hover:bg-muted font-medium text-foreground cursor-pointer transition-colors"
              >
                Admin (admin@pict.edu / Admin@123)
              </button>
              <button
                type="button"
                onClick={() => quickFill("incharge", "incharge@pict.edu", "Admin@123")}
                className="px-2.5 py-1 rounded-md bg-background border border-border hover:bg-muted font-medium text-foreground cursor-pointer transition-colors"
              >
                Incharge (incharge@pict.edu / Admin@123)
              </button>
              <button
                type="button"
                onClick={() => quickFill("warden", "warden@pict.edu", "Admin@123")}
                className="px-2.5 py-1 rounded-md bg-background border border-border hover:bg-muted font-medium text-foreground cursor-pointer transition-colors"
              >
                Warden (warden@pict.edu / Admin@123)
              </button>
              <button
                type="button"
                onClick={() => quickFill("staff", "staff@pict.edu", "Admin@123")}
                className="px-2.5 py-1 rounded-md bg-background border border-border hover:bg-muted font-medium text-foreground cursor-pointer transition-colors"
              >
                Staff (staff@pict.edu / Admin@123)
              </button>
            </div>
            <p className="text-[11px] text-muted-foreground mt-2">
              Default Password (Admin / Incharge / Warden / Staff): <code className="bg-muted px-1 py-0.5 rounded">Admin@123</code> · Student: Passwordless OTP via <code className="bg-muted px-1 py-0.5 rounded">@ms.pict.edu</code>
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}

function BackLink({ onClick }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground cursor-pointer"
    >
      <ArrowLeft className="size-4" aria-hidden />
      {t("common.back", "Back")}
    </button>
  );
}

function Field({ label, value, onChange, placeholder, className }) {
  const id = label.toLowerCase().replace(/[^a-z0-9]/g, "-");
  return (
    <div className={`space-y-1.5 ${className ?? ""}`}>
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Input
        id={id}
        value={value}
        maxLength={60}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="h-11"
      />
    </div>
  );
}