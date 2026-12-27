import React, { useState, useEffect } from "react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  UserPlus, Shield, GraduationCap, Wrench, Lock, Building,
  KeyRound, AlertTriangle, CheckCircle2, Phone, Mail, User, Info, ShieldCheck, Wifi
} from "lucide-react";
import api from "@/services/api";
import { toast } from "sonner";
import { useRoomInventory } from "@/hooks/useRoomInventory";

export default function CreateUserModal({ open, onOpenChange, onUserCreated, departments = [] }) {
  const roomInventory = useRoomInventory();
  const [userType, setUserType] = useState("STUDENT");
  const [busy, setBusy] = useState(false);
  const [customRoles, setCustomRoles] = useState([]);

  useEffect(() => {
    if (!open) return;
    api.get("/admin/permissions/matrix")
      .then((res) => setCustomRoles(res.data?.customRoleRecords || []))
      .catch(() => {});
  }, [open]);

  // Form fields
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");

  // Student fields
  const [prn, setPrn] = useState("");
  const [rollNumber, setRollNumber] = useState("");
  const [doorNumber, setDoorNumber] = useState("");
  const [year, setYear] = useState("FY");
  const [branch, setBranch] = useState("CE");
  const [classDiv, setClassDiv] = useState("FY-1");
  const [guardianName, setGuardianName] = useState("");
  const [guardianPhone, setGuardianPhone] = useState("");
  const [emergencyName, setEmergencyName] = useState("");
  const [emergencyPhone, setEmergencyPhone] = useState("");

  // Employee & Staff fields
  const [departmentId, setDepartmentId] = useState("");
  const [designation, setDesignation] = useState("");
  const [staffRole, setStaffRole] = useState("Technician");
  const [employeeId, setEmployeeId] = useState("");
  const [isSupervisor, setIsSupervisor] = useState(false);
  const [dashboardPermissions, setDashboardPermissions] = useState([]);
  const [shift, setShift] = useState("Day");
  const [officeLocation, setOfficeLocation] = useState("");
  const [committeePosition, setCommitteePosition] = useState("Committee Member");
  const [assignedFloorsText, setAssignedFloorsText] = useState("");
  const [assignedBlocksText, setAssignedBlocksText] = useState("");

  const resetForm = () => {
    setName("");
    setEmail("");
    setPassword("");
    setConfirmPassword("");
    setPhoneNumber("");
    setPrn("");
    setRollNumber("");
    setDoorNumber("");
    setYear("FY");
    setBranch("CE");
    setClassDiv("FY-1");
    setGuardianName("");
    setGuardianPhone("");
    setEmergencyName("");
    setEmergencyPhone("");
    setDepartmentId("");
    setDesignation("");
    setStaffRole("Technician");
    setEmployeeId("");
    setIsSupervisor(false);
    setDashboardPermissions([]);
    setShift("Day");
    setOfficeLocation("");
    setCommitteePosition("Committee Member");
    setAssignedFloorsText("");
    setAssignedBlocksText("");
  };

  // Operational departments only (exclude QA test departments)
  const operationalDepts = departments.filter(d => !d.isSynthetic);

  // Validation
  const isValidEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim());
  const isRoomValid = doorNumber.trim() && roomInventory.isLoaded ? roomInventory.isValidRoom(doorNumber) : true;

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!name.trim()) return toast.error("Full name is required.");
    if (!email.trim() || !isValidEmail(email)) return toast.error("A valid email address is required.");

    if (userType !== "STUDENT" && (!password || password.length < 6)) {
      return toast.error("Password must be at least 6 characters long.");
    }
    if (password && password !== confirmPassword) {
      return toast.error("Passwords do not match.");
    }

    if (userType === "STUDENT") {
      if (!prn.trim()) return toast.error("Student PRN is required.");
      if (!doorNumber.trim()) return toast.error("Room number is required for student allocation.");
      if (!roomInventory.isLoaded) return toast.error("Room inventory is still loading. Please try again in a moment.");
      if (!roomInventory.isValidRoom(doorNumber)) {
        return toast.error(`Invalid Room: Room ${doorNumber} is not in the ${roomInventory.totalRooms}-room hostel inventory.`);
      }
    }

    if (userType === "STAFF" && !departmentId) {
      return toast.error("Please select an operational department for the staff account.");
    }

    setBusy(true);
    try {
      const payload = {
        userType,
        name: name.trim(),
        email: email.trim().toLowerCase(),
        password: password || undefined,
        phoneNumber: phoneNumber.trim(),
        // Student
        prn: prn.trim().toUpperCase(),
        rollNumber: rollNumber.trim() || prn.trim().toUpperCase(),
        doorNumber: doorNumber.trim(),
        year,
        branch,
        classDiv,
        guardianName,
        guardianPhone,
        emergencyName,
        emergencyPhone,
        // Staff / Admin
        departmentId: departmentId || undefined,
        designation: designation.trim(),
        staffRole: staffRole.trim(),
        employeeId: employeeId.trim(),
        isSupervisor,
        dashboardPermissions,
        shift,
        officeLocation: officeLocation.trim(),
        committeePosition: committeePosition.trim(),
        assignedFloors: assignedFloorsText ? assignedFloorsText.split(",").map(s => s.trim()).filter(Boolean) : undefined,
        assignedBlocks: assignedBlocksText ? assignedBlocksText.split(",").map(s => s.trim()).filter(Boolean) : undefined
      };

      const res = await api.post("/admin/users", payload);
      toast.success(res.data?.message || `Successfully created ${userType} account!`);
      resetForm();
      onOpenChange(false);
      if (onUserCreated) onUserCreated();
    } catch (err) {
      toast.error(err.response?.data?.message || err.message || "Failed to create user account.");
    } finally {
      setBusy(false);
    }
  };

  const userTypeBadges = [
    { type: "STUDENT", label: "Student Resident", icon: GraduationCap, color: "border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/40" },
    { type: "STAFF", label: "Maintenance Staff", icon: Wrench, color: "border-amber-500 bg-amber-50 text-amber-700 dark:bg-amber-950/40" },
    { type: "WIFI_INCHARGE", label: "Wi-Fi In-Charge", icon: Wifi, color: "border-cyan-500 bg-cyan-50 text-cyan-700 dark:bg-cyan-950/40" },
    { type: "SECURITY", label: "Security Personnel", icon: Shield, color: "border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40" },
    { type: "WARDEN", label: "Hostel Warden", icon: Building, color: "border-purple-500 bg-purple-50 text-purple-700 dark:bg-purple-950/40" },
    { type: "HEADWARDEN", label: "Head Warden", icon: ShieldCheck, color: "border-violet-500 bg-violet-50 text-violet-700 dark:bg-violet-950/40" },
    { type: "INCHARGE", label: "Hostel In-Charge", icon: User, color: "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40" },
    { type: "ANTI_RAGGING", label: "Anti-Ragging Squad", icon: Lock, color: "border-red-500 bg-red-50 text-red-700 dark:bg-red-950/40" },
    { type: "MAIN_ADMIN", label: "System Administrator", icon: Shield, color: "border-slate-800 bg-slate-100 text-slate-800 dark:bg-slate-800" },
    ...customRoles.map((cr) => ({
      type: cr.role,
      label: cr.displayName || cr.role,
      icon: ShieldCheck,
      color: "border-teal-500 bg-teal-50 text-teal-700 dark:bg-teal-950/40",
      isCustom: true,
      scope: cr.scope
    }))
  ];
  const isCustomUserType = customRoles.some((cr) => cr.role === userType);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
            <UserPlus className="w-5 h-5 text-blue-600" />
            Add New User Account (Super Admin Authority)
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-500">
            Create and onboard students, technicians, security personnel, wardens, or committee members directly with live credentials and verified permissions.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 py-2">
          {/* User Type Selector */}
          <div>
            <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-2">
              1. Select User Type & Administrative Classification *
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {userTypeBadges.map((item) => {
                const Icon = item.icon;
                const isSelected = userType === item.type;
                return (
                  <button
                    key={item.type}
                    type="button"
                    onClick={() => {
                      setUserType(item.type);
                      if (item.type === "SECURITY") setDesignation("Security Officer");
                      else if (item.type === "ANTI_RAGGING") setDesignation("Anti-Ragging Committee Member");
                      else if (item.type === "STAFF") setDesignation("Technician");
                    }}
                    className={`p-2.5 rounded-xl border text-left flex flex-col justify-between transition-all cursor-pointer ${
                      isSelected
                        ? "border-blue-600 bg-blue-50/70 dark:bg-blue-950/30 ring-2 ring-blue-500/20"
                        : "border-slate-200 dark:border-slate-800 hover:border-slate-300 bg-white dark:bg-slate-900"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <Icon className={`w-4 h-4 ${isSelected ? "text-blue-600" : "text-slate-400"}`} />
                      {isSelected && <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" />}
                    </div>
                    <span className="text-xs font-semibold text-slate-900 dark:text-white leading-tight">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Section 2: Personal Information */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-blue-600" />
              2. Personal & Contact Profile
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Full Legal Name *</label>
                <Input
                  placeholder="e.g. Ramesh Chandra Sharma"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="h-9 text-xs mt-1"
                  required
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Login Email Address *</label>
                <Input
                  type="email"
                  placeholder={userType === "STUDENT" ? "student.name@pict.edu" : "name@hostel.pict.edu"}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="h-9 text-xs mt-1"
                  required
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Contact Phone Number</label>
                <Input
                  placeholder="+91 9876543210"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  className="h-9 text-xs mt-1"
                />
                <span className="text-[10px] text-slate-400">Stored as contact info. Login is authenticated via email.</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {userType === "STUDENT" ? "Initial Password (Optional)" : "Account Password *"}
                  </label>
                  <Input
                    type="password"
                    placeholder="Min 6 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="h-9 text-xs mt-1"
                    required={userType !== "STUDENT"}
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Confirm Password</label>
                  <Input
                    type="password"
                    placeholder="Repeat password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="h-9 text-xs mt-1"
                    required={Boolean(password)}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Section 3: Dynamic Role-Specific Fields */}
          {/* STUDENT FORM */}
          {userType === "STUDENT" && (
            <div className="p-3.5 rounded-xl bg-blue-50/50 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-800 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-blue-900 dark:text-blue-300 flex items-center gap-1.5">
                  <GraduationCap className="w-3.5 h-3.5 text-blue-600" />
                  3. Academic & Hostel Room Allocation
                </h4>
                <Badge variant="outline" className="text-[10px] bg-blue-100 text-blue-700 border-blue-300">
                  {roomInventory.isLoaded ? `${roomInventory.totalRooms}-Room Inventory Guard` : "Room Inventory Guard"}
                </Badge>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-semibold">PRN (Permanent Reg No) *</label>
                  <Input
                    placeholder="e.g. 72401234A"
                    value={prn}
                    onChange={(e) => setPrn(e.target.value.toUpperCase())}
                    className="h-9 text-xs mt-1 uppercase font-mono"
                    required
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold">Roll Number</label>
                  <Input
                    placeholder="e.g. 21145"
                    value={rollNumber}
                    onChange={(e) => setRollNumber(e.target.value)}
                    className="h-9 text-xs mt-1"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold">Hostel Room Number *</label>
                  <Input
                    placeholder="e.g. 204"
                    value={doorNumber}
                    onChange={(e) => setDoorNumber(e.target.value.trim())}
                    className={`h-9 text-xs mt-1 font-mono font-bold ${
                      doorNumber && !isRoomValid ? "border-red-500 text-red-600" : ""
                    }`}
                    required
                  />
                  {doorNumber && !isRoomValid && (
                    <span className="text-[10px] text-red-600 block mt-0.5 font-medium">
                      Invalid room. Must be in {roomInventory.floors.map((f) => `${f.first}–${f.last}`).join(", ")}.
                    </span>
                  )}
                </div>
                <div>
                  <label className="text-xs font-semibold">Academic Year</label>
                  <select
                    value={year}
                    onChange={(e) => setYear(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-white dark:bg-slate-900 mt-1"
                  >
                    <option value="FY">First Year (FY)</option>
                    <option value="SY">Second Year (SY)</option>
                    <option value="TY">Third Year (TY)</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold">Branch</label>
                  <select
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-white dark:bg-slate-900 mt-1"
                  >
                    <option value="CE">Computer Engineering (CE)</option>
                    <option value="IT">Information Technology (IT)</option>
                    <option value="ENTC">Electronics & Telecomm (ENTC)</option>
                    <option value="AIDS">AI & Data Science (AIDS)</option>
                    <option value="ECE">Electronics Engineering (ECE)</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold">Class / Division</label>
                  <Input
                    placeholder="e.g. SY-1"
                    value={classDiv}
                    onChange={(e) => setClassDiv(e.target.value)}
                    className="h-9 text-xs mt-1"
                  />
                </div>
              </div>

              {/* Emergency Contacts */}
              <div className="pt-2 border-t border-blue-200/60 dark:border-blue-900/40 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Parent / Guardian Name</label>
                  <Input
                    placeholder="Parent's Name"
                    value={guardianName}
                    onChange={(e) => setGuardianName(e.target.value)}
                    className="h-8 text-xs mt-0.5"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Parent Phone Number</label>
                  <Input
                    placeholder="+91 9876543210"
                    value={guardianPhone}
                    onChange={(e) => setGuardianPhone(e.target.value)}
                    className="h-8 text-xs mt-0.5"
                  />
                </div>
              </div>
            </div>
          )}

          {/* STAFF & EMPLOYEE FORM */}
          {userType === "STAFF" && (
            <div className="p-3.5 rounded-xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-amber-900 dark:text-amber-300 flex items-center gap-1.5">
                <Wrench className="w-3.5 h-3.5 text-amber-600" />
                3. Maintenance Staff Operational Assignment
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold">Primary Department *</label>
                  <select
                    value={departmentId}
                    onChange={(e) => setDepartmentId(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-white dark:bg-slate-900 mt-1"
                    required
                  >
                    <option value="">Select Operational Department</option>
                    {operationalDepts.map(d => (
                      <option key={d._id} value={d._id}>{d.name} ({d.code})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold">Employee ID</label>
                  <Input
                    placeholder="EMP-1042"
                    value={employeeId}
                    onChange={(e) => setEmployeeId(e.target.value)}
                    className="h-9 text-xs mt-1"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold">Designation</label>
                  <Input
                    placeholder="e.g. Senior Electrician"
                    value={designation}
                    onChange={(e) => setDesignation(e.target.value)}
                    className="h-9 text-xs mt-1"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold">Staff Role</label>
                  <select
                    value={staffRole}
                    onChange={(e) => setStaffRole(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-white dark:bg-slate-900 mt-1"
                  >
                    <option value="Technician">Technician</option>
                    <option value="Attendant">Attendant</option>
                    <option value="Supervisor">Supervisor</option>
                    <option value="Senior Staff">Senior Staff</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="supervisorToggle"
                  checked={isSupervisor}
                  onChange={(e) => setIsSupervisor(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <label htmlFor="supervisorToggle" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Designate as Department Supervisor (Can assign complaints to peers)
                </label>
              </div>
            </div>
          )}

          {/* SECURITY FORM */}
          {userType === "SECURITY" && (
            <div className="p-3.5 rounded-xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-900 dark:text-emerald-300 flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-emerald-600" />
                3. Campus Security Desk Assignment
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-semibold">Employee ID</label>
                  <Input
                    placeholder="SEC-204"
                    value={employeeId}
                    onChange={(e) => setEmployeeId(e.target.value)}
                    className="h-9 text-xs mt-1"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold">Duty Shift</label>
                  <select
                    value={shift}
                    onChange={(e) => setShift(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-white dark:bg-slate-900 mt-1"
                  >
                    <option value="Day">Day Shift (08:00 - 16:00)</option>
                    <option value="Evening">Evening Shift (16:00 - 00:00)</option>
                    <option value="Night">Night Patrol (00:00 - 08:00)</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold">Assigned Post / Location</label>
                  <Input
                    placeholder="Main Gate Checkpoint"
                    value={officeLocation}
                    onChange={(e) => setOfficeLocation(e.target.value)}
                    className="h-9 text-xs mt-1"
                  />
                </div>
              </div>
              <div className="text-[11px] text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5 shrink-0" />
                <span>Account will be automatically granted authorized Security Dashboard clearance.</span>
              </div>
            </div>
          )}

          {/* ANTI-RAGGING FORM */}
          {userType === "ANTI_RAGGING" && (
            <div className="p-3.5 rounded-xl bg-red-50/50 dark:bg-red-950/20 border border-red-200 dark:border-red-800 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-red-900 dark:text-red-300 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-red-600" />
                  3. Anti-Ragging Committee Clearance
                </h4>
                <Badge variant="destructive" className="text-[10px]">
                  Confidential Vault Access
                </Badge>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold">Committee Position / Role *</label>
                  <select
                    value={committeePosition}
                    onChange={(e) => setCommitteePosition(e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-white dark:bg-slate-900 mt-1"
                  >
                    <option value="Committee Member">Committee Member</option>
                    <option value="Investigating Officer">Investigating Officer (IO)</option>
                    <option value="Faculty Representative">Faculty Representative</option>
                    <option value="Hostel In-Charge Delegate">Hostel In-Charge Delegate</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold">Member ID</label>
                  <Input
                    placeholder="ARC-102"
                    value={employeeId}
                    onChange={(e) => setEmployeeId(e.target.value)}
                    className="h-9 text-xs mt-1"
                  />
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-red-100/60 dark:bg-red-950/40 text-[11px] text-red-800 dark:text-red-300 space-y-1">
                <div className="font-semibold flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Statutory Confidentiality Disclosure
                </div>
                <p>
                  This account is granted explicit authorization to inspect sensitive victim reports, accused profiles, and evidence files. All operations will be strictly recorded in the administrative audit log.
                </p>
              </div>
            </div>
          )}

          {/* WARDEN / HEADWARDEN / INCHARGE / WIFI / CUSTOM ROLE FORM */}
          {(["WARDEN", "HEADWARDEN", "INCHARGE", "MAIN_ADMIN", "WIFI_INCHARGE"].includes(userType) || isCustomUserType) && (
            <div className="p-3.5 rounded-xl bg-purple-50/50 dark:bg-purple-950/20 border border-purple-200 dark:border-purple-800 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-purple-900 dark:text-purple-300 flex items-center gap-1.5">
                <Building className="w-3.5 h-3.5 text-purple-600" />
                3. {isCustomUserType ? "Custom Role Assignment & Scope" : "Administrative Office & Scope"}
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {userType !== "MAIN_ADMIN" && (
                  <div>
                    <label className="text-xs font-semibold">Primary Department (Optional)</label>
                    <select
                      value={departmentId}
                      onChange={(e) => setDepartmentId(e.target.value)}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-white dark:bg-slate-900 mt-1"
                    >
                      <option value="">All / No Specific Department</option>
                      {operationalDepts.map(d => (
                        <option key={d._id} value={d._id}>{d.name} ({d.code})</option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="text-xs font-semibold">Office Location</label>
                  <Input
                    placeholder="e.g. Ground Floor Warden Office"
                    value={officeLocation}
                    onChange={(e) => setOfficeLocation(e.target.value)}
                    className="h-9 text-xs mt-1"
                  />
                </div>
                {(userType === "WARDEN" || userType === "WIFI_INCHARGE") && (
                  <div>
                    <label className="text-xs font-semibold">Duty Shift</label>
                    <select
                      value={shift}
                      onChange={(e) => setShift(e.target.value)}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs bg-white dark:bg-slate-900 mt-1"
                    >
                      <option value="Day">Day Shift</option>
                      <option value="Night">Night Shift</option>
                      <option value="Full Time">Full-Time Resident</option>
                    </select>
                  </div>
                )}
                {(["WARDEN", "HEADWARDEN", "INCHARGE"].includes(userType) || isCustomUserType) && (
                  <>
                    <div>
                      <label className="text-xs font-semibold">Assigned Floors (Optional)</label>
                      <Input
                        placeholder="e.g. 1, 2 (blank = all floors)"
                        value={assignedFloorsText}
                        onChange={(e) => setAssignedFloorsText(e.target.value)}
                        className="h-9 text-xs mt-1"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold">Assigned Blocks (Optional)</label>
                      <Input
                        placeholder="e.g. A, B (blank = all blocks)"
                        value={assignedBlocksText}
                        onChange={(e) => setAssignedBlocksText(e.target.value)}
                        className="h-9 text-xs mt-1"
                      />
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          <DialogFooter className="pt-2 border-t border-slate-100 dark:border-slate-800 gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={busy}
              className="cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={busy || (userType === "STUDENT" && !isRoomValid)}
              className="cursor-pointer bg-blue-600 hover:bg-blue-700 text-white"
            >
              {busy ? "Creating Account..." : `Confirm & Create ${userType} Account`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
