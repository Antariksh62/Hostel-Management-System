import React, { useContext, useEffect } from "react";
import { Outlet, useNavigate } from "react-router-dom";
import { ClipboardList, DoorOpen, Home, User } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AppShell } from "@/components/hms/app-shell";
import { Button } from "@/components/ui/button";
import { AuthContext } from "@/context/AuthContext";

export default function StudentLayout() {
  const { user, logout } = useContext(AuthContext);
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();

  // Students are strictly English-only
  useEffect(() => {
    if (i18n.language !== "en") {
      i18n.changeLanguage("en");
    }
  }, [i18n]);

  const isResident = user?.isHostelResident !== false;
  const roomText = isResident
    ? (user?.doorNumber ? `${t("common.room", "Room")} ${user.doorNumber}` : t("common.residents", "Hostel Resident"))
    : "PICT Non-Resident Student";

  const navItems = [
    { to: "/student-dashboard", label: isResident ? t("nav.home", "Home") : "Safety Portal", icon: Home },
    { to: "/student-dashboard/complaints", label: isResident ? t("nav.complaints", "Complaints") : "Incident Reports", icon: ClipboardList },
    ...(isResident ? [{ to: "/student-dashboard/room", label: t("nav.my_room", "My room"), icon: DoorOpen }] : []),
    { to: "/student-dashboard/profile", label: t("nav.profile", "Profile"), icon: User },
  ];

  return (
    <AppShell
      product={isResident ? t("common.app_title", "Hostel Management") : "PICT Safety & Anti-Ragging"}
      roleLabel={isResident ? t("auth.student_tab", "Student") : "Day Scholar"}
      userName={user?.fullName || user?.name || "Student"}
      userSubtitle={roomText}
      nav={navItems}
      actions={
        <Button
          variant="ghost"
          className="min-h-10 text-sm font-medium cursor-pointer"
          onClick={() => {
            logout();
            navigate("/");
          }}
        >
          {t("common.sign_out", "Sign out")}
        </Button>
      }
    >
      <Outlet />
    </AppShell>
  );
}
