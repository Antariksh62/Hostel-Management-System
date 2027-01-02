import React, { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  UserPlus, FileSpreadsheet, Search, Download, Upload, CheckCircle2,
  AlertTriangle, XCircle, Loader2, Users, Building2, Check, Info
} from "lucide-react";
import api from "@/services/api";
import { toast } from "sonner";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const INITIAL_MANUAL_FORM = {
  name: "",
  email: "",
  password: "",
  employeeId: "",
  phoneNumber: "",
  designation: "Technician",
  staffRole: "Technician",
  role: "STAFF",
  shift: "GENERAL",
  departmentId: "",
  isActive: true,
  isSupervisor: false
};

export default function AddStaffModal({
  open,
  onOpenChange,
  departments = [],
  defaultDepartment = null,
  initialMode = "manual", // "manual" | "excel" | "existing"
  onSuccess
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState(initialMode);

  // Filter out any synthetic departments
  const canonicalDepartments = departments.filter(d => !d.isSynthetic);
  const defaultDeptId = defaultDepartment?._id || defaultDepartment?.id || "";

  // ── Option A: Manual Creation State ──
  const [manualForm, setManualForm] = useState({
    ...INITIAL_MANUAL_FORM,
    departmentId: defaultDeptId
  });
  const [manualErrors, setManualErrors] = useState({});

  // ── Option B: Excel Bulk Import State ──
  const [selectedFile, setSelectedFile] = useState(null);
  const [sheetName, setSheetName] = useState("");
  const [customMappings, setCustomMappings] = useState({});
  const [previewData, setPreviewData] = useState(null);
  const [importResult, setImportResult] = useState(null);
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [isDownloadingTemplate, setIsDownloadingTemplate] = useState(false);

  // ── Option C: Existing Staff Search State ──
  const [targetDeptId, setTargetDeptId] = useState(defaultDeptId);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [filterDeptId, setFilterDeptId] = useState("all");
  const [statusFilter, setStatusFilter] = useState("active");
  const [selectedExistingIds, setSelectedExistingIds] = useState([]);

  useEffect(() => {
    if (open) {
      setMode(initialMode || (defaultDeptId ? "existing" : "manual"));
      setManualForm({ ...INITIAL_MANUAL_FORM, departmentId: defaultDeptId });
      setManualErrors({});
      setSelectedFile(null);
      setSheetName("");
      setCustomMappings({});
      setPreviewData(null);
      setImportResult(null);
      setConfirmChecked(false);
      setTargetDeptId(defaultDeptId);
      setSearchQuery("");
      setDebouncedQuery("");
      setFilterDeptId("all");
      setStatusFilter("active");
      setSelectedExistingIds([]);
    }
  }, [open, defaultDeptId, initialMode]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(searchQuery), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const invalidateAllStaffQueries = () => {
    queryClient.invalidateQueries({ queryKey: ["admin-staff"] });
    queryClient.invalidateQueries({ queryKey: ["admin-staff-search"] });
    queryClient.invalidateQueries({ queryKey: ["admin-departments"] });
    queryClient.invalidateQueries({ queryKey: ["admin-operational-categories"] });
    queryClient.invalidateQueries({ queryKey: ["admin-department-detail"] });
    queryClient.invalidateQueries({ queryKey: ["category-detail"] });
  };

  // ── Option A Mutation ──
  const createStaffMutation = useMutation({
    mutationFn: (payload) => api.post("/admin/staff", payload),
    onSuccess: (res) => {
      toast.success(`Staff member '${res.data?.staff?.name || manualForm.name}' created and assigned.`);
      invalidateAllStaffQueries();
      onSuccess?.();
      onOpenChange(false);
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || "Failed to create staff member");
    }
  });

  const validateManualForm = () => {
    const errs = {};
    if (!manualForm.name.trim()) errs.name = "Full name is required.";
    if (!manualForm.email.trim()) errs.email = "Email address is required.";
    else if (!EMAIL_REGEX.test(manualForm.email.trim())) errs.email = "Enter a valid email address.";

    if (!manualForm.password || manualForm.password.length < 6) {
      errs.password = "Initial password must be at least 6 characters.";
    }
    if (!manualForm.departmentId) errs.departmentId = "Primary department is required.";

    if (manualForm.phoneNumber.trim()) {
      const digits = manualForm.phoneNumber.replace(/\D/g, "");
      if (digits.length < 10 || digits.length > 15) {
        errs.phoneNumber = "Phone number must contain 10-15 digits.";
      }
    }

    setManualErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleManualSubmit = (e) => {
    e.preventDefault();
    if (!validateManualForm()) return;
    createStaffMutation.mutate({
      ...manualForm,
      name: manualForm.name.trim(),
      email: manualForm.email.trim().toLowerCase(),
      employeeId: manualForm.employeeId.trim(),
      phoneNumber: manualForm.phoneNumber.trim()
    });
  };

  // ── Option B Handlers ──
  const handleDownloadTemplate = async () => {
    try {
      setIsDownloadingTemplate(true);
      const res = await api.get("/admin/staff/import-template", { responseType: "blob" });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", "hostel_hub_staff_import_template.xlsx");
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      toast.success("Excel template downloaded");
    } catch {
      toast.error("Failed to download template");
    } finally {
      setIsDownloadingTemplate(false);
    }
  };

  const previewImportMutation = useMutation({
    mutationFn: async ({ file, sheet, mappings }) => {
      const fd = new FormData();
      fd.append("file", file);
      if (sheet) fd.append("sheetName", sheet);
      if (defaultDeptId) fd.append("defaultDepartmentId", defaultDeptId);
      if (mappings && Object.keys(mappings).length > 0) {
        fd.append("mappings", JSON.stringify(mappings));
      }
      const res = await api.post("/admin/staff/import-preview", fd, {
        headers: { "Content-Type": "multipart/form-data" }
      });
      return res.data;
    },
    onSuccess: (data) => {
      setPreviewData(data);
      setCustomMappings(data.suggestedMappings || {});
      setSheetName(data.sheetName || "");
      setImportResult(null);
      setConfirmChecked(false);
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || "Failed to validate Excel file");
    }
  });

  const commitImportMutation = useMutation({
    mutationFn: async () => {
      const rowNumbers = (previewData?.rows || []).filter(r => r.status === "VALID").map(r => r.rowNumber);
      const form = new FormData();
      form.append("file", selectedFile);
      form.append("rowNumbers", JSON.stringify(rowNumbers));
      form.append("confirmImport", "true");
      if (previewData.sheetName) form.append("sheetName", previewData.sheetName);
      if (defaultDeptId) form.append("defaultDepartmentId", defaultDeptId);
      form.append("mappings", JSON.stringify(previewData.suggestedMappings || {}));
      const res = await api.post("/admin/staff/import-commit", form, {
        headers: { "Content-Type": "multipart/form-data" }
      });
      return res.data;
    },
    onSuccess: (data) => {
      setImportResult(data);
      invalidateAllStaffQueries();
      toast.success(data.message || `Imported ${data.importedCount} staff records`);
      onSuccess?.();
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || "Bulk import failed");
    }
  });

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ext = file.name.split(".").pop()?.toLowerCase();
    if (!["xlsx", "xls", "csv"].includes(ext)) {
      toast.error("Invalid file type. Please upload .xlsx, .xls, or .csv.");
      return;
    }
    setSelectedFile(file);
    previewImportMutation.mutate({ file, sheet: "", mappings: {} });
  };

  // ── Option C Query & Mutation ──
  const { data: searchResult, isFetching: isSearching } = useQuery({
    queryKey: ["admin-staff-search", debouncedQuery, targetDeptId, filterDeptId, statusFilter],
    queryFn: () => {
      const params = new URLSearchParams();
      if (debouncedQuery.trim()) params.set("q", debouncedQuery.trim());
      if (targetDeptId) params.set("departmentId", targetDeptId);
      if (filterDeptId !== "all") params.set("filterDepartmentId", filterDeptId);
      params.set("status", statusFilter);
      params.set("limit", "25");
      return api.get(`/admin/staff/search?${params.toString()}`).then(r => r.data);
    },
    enabled: Boolean(open && mode === "existing")
  });

  const assignExistingMutation = useMutation({
    mutationFn: () =>
      api.post(`/admin/departments/${targetDeptId}/assign-staff`, {
        staffIds: selectedExistingIds
      }),
    onSuccess: (res) => {
      toast.success(res.data?.message || "Staff assigned to department");
      invalidateAllStaffQueries();
      onSuccess?.();
      onOpenChange(false);
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || "Failed to assign selected staff");
    }
  });

  const toggleExistingSelection = (staff) => {
    if (staff.alreadyAssigned) return;
    setSelectedExistingIds(prev =>
      prev.includes(staff.id) ? prev.filter(id => id !== staff.id) : [...prev, staff.id]
    );
  };

  const validPreviewCount = previewData?.validCount || 0;
  const isBusy =
    createStaffMutation.isPending ||
    previewImportMutation.isPending ||
    commitImportMutation.isPending ||
    assignExistingMutation.isPending;

  return (
    <Dialog open={open} onOpenChange={(v) => !isBusy && onOpenChange(v)}>
      <DialogContent className="max-w-3xl max-h-[90vh] flex flex-col p-0 overflow-hidden">
        <DialogHeader className="px-6 pt-5 pb-3 border-b border-border">
          <DialogTitle className="flex items-center gap-2 text-lg">
            <UserPlus className="size-5 text-primary" />
            Add Staff Member
            {defaultDepartment?.name && (
              <Badge variant="outline" className="ml-1 text-xs font-medium">
                {defaultDepartment.name}
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription>
            Create a new employee account, bulk import from Excel, or assign an existing registered employee.
          </DialogDescription>

          {/* 3-Mode Selector */}
          <div className="grid grid-cols-3 gap-2 pt-3">
            <button
              type="button"
              onClick={() => setMode("manual")}
              className={`flex items-center justify-center gap-2 px-3 py-2 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                mode === "manual"
                  ? "bg-primary text-primary-foreground border-primary shadow-sm"
                  : "bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted/40"
              }`}
            >
              <UserPlus className="size-3.5" />
              Create New Staff
            </button>
            <button
              type="button"
              onClick={() => setMode("excel")}
              className={`flex items-center justify-center gap-2 px-3 py-2 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                mode === "excel"
                  ? "bg-primary text-primary-foreground border-primary shadow-sm"
                  : "bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted/40"
              }`}
            >
              <FileSpreadsheet className="size-3.5" />
              Bulk Import (Excel)
            </button>
            <button
              type="button"
              onClick={() => setMode("existing")}
              className={`flex items-center justify-center gap-2 px-3 py-2 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                mode === "existing"
                  ? "bg-primary text-primary-foreground border-primary shadow-sm"
                  : "bg-card text-muted-foreground border-border hover:text-foreground hover:bg-muted/40"
              }`}
            >
              <Search className="size-3.5" />
              Select Existing
            </button>
          </div>
        </DialogHeader>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-6 py-4">
          {/* ═══════════════ OPTION A: CREATE NEW STAFF MANUALLY ═══════════════ */}
          {mode === "manual" && (
            <form id="manual-staff-form" onSubmit={handleManualSubmit} className="space-y-4">
              <div className="text-[11px] text-muted-foreground flex items-center gap-1.5 bg-muted/30 px-3 py-2 rounded-xl border border-border/60">
                <Info className="size-3.5 text-primary shrink-0" />
                <span>Fields marked with <strong className="text-foreground">*</strong> are mandatory. Credentials are hashed server-side and never displayed.</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-foreground">Full Name *</label>
                  <Input
                    placeholder="e.g. Ramesh Kumar"
                    value={manualForm.name}
                    onChange={(e) => setManualForm({ ...manualForm, name: e.target.value })}
                    className="mt-1"
                  />
                  {manualErrors.name && <p className="text-[11px] text-destructive mt-1">{manualErrors.name}</p>}
                </div>

                <div>
                  <label className="text-xs font-semibold text-foreground">Email Address *</label>
                  <Input
                    type="email"
                    placeholder="ramesh.kumar@hostel.pict.edu"
                    value={manualForm.email}
                    onChange={(e) => setManualForm({ ...manualForm, email: e.target.value })}
                    className="mt-1"
                  />
                  {manualErrors.email && <p className="text-[11px] text-destructive mt-1">{manualErrors.email}</p>}
                </div>

                <div>
                  <label className="text-xs font-semibold text-foreground">Employee ID <span className="text-muted-foreground font-normal">(Optional)</span></label>
                  <Input
                    placeholder="EMP-1042"
                    value={manualForm.employeeId}
                    onChange={(e) => setManualForm({ ...manualForm, employeeId: e.target.value })}
                    className="mt-1"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-foreground">Phone Number <span className="text-muted-foreground font-normal">(Optional)</span></label>
                  <Input
                    placeholder="+91 9876543210"
                    value={manualForm.phoneNumber}
                    onChange={(e) => setManualForm({ ...manualForm, phoneNumber: e.target.value })}
                    className="mt-1"
                  />
                  {manualErrors.phoneNumber && <p className="text-[11px] text-destructive mt-1">{manualErrors.phoneNumber}</p>}
                </div>

                <div>
                  <label className="text-xs font-semibold text-foreground">Primary Department *</label>
                  <select
                    value={manualForm.departmentId}
                    onChange={(e) => setManualForm({ ...manualForm, departmentId: e.target.value })}
                    className="mt-1 w-full h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
                  >
                    <option value="">Select Department...</option>
                    {canonicalDepartments.map((d) => (
                      <option key={d._id} value={d._id}>
                        {d.name} ({d.code}){d.isActive === false ? " [Inactive]" : ""}
                      </option>
                    ))}
                  </select>
                  {manualErrors.departmentId && <p className="text-[11px] text-destructive mt-1">{manualErrors.departmentId}</p>}
                </div>

                <div>
                  <label className="text-xs font-semibold text-foreground">Initial Password *</label>
                  <Input
                    type="password"
                    autoComplete="new-password"
                    placeholder="Minimum 6 characters"
                    value={manualForm.password}
                    onChange={(e) => setManualForm({ ...manualForm, password: e.target.value })}
                    className="mt-1"
                  />
                  {manualErrors.password && <p className="text-[11px] text-destructive mt-1">{manualErrors.password}</p>}
                </div>

                <div>
                  <label className="text-xs font-semibold text-foreground">Designation</label>
                  <Input
                    placeholder="e.g. Senior Electrician"
                    value={manualForm.designation}
                    onChange={(e) => setManualForm({ ...manualForm, designation: e.target.value })}
                    className="mt-1"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-foreground">Staff Role</label>
                  <select
                    value={manualForm.staffRole}
                    onChange={(e) => setManualForm({ ...manualForm, staffRole: e.target.value })}
                    className="mt-1 w-full h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
                  >
                    <option value="Technician">Technician</option>
                    <option value="Attendant">Attendant</option>
                    <option value="Supervisor">Supervisor</option>
                    <option value="Security Officer">Security Officer</option>
                    <option value="Committee Member">Committee Member</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold text-foreground">System Role</label>
                  <select
                    value={manualForm.role}
                    onChange={(e) => setManualForm({ ...manualForm, role: e.target.value })}
                    className="mt-1 w-full h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
                  >
                    <option value="STAFF">Operational Staff (STAFF)</option>
                    <option value="WIFI_INCHARGE">Wi-Fi In-Charge (WIFI_INCHARGE)</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs font-semibold text-foreground">Duty Shift</label>
                    <select
                      value={manualForm.shift}
                      onChange={(e) => setManualForm({ ...manualForm, shift: e.target.value })}
                      className="mt-1 w-full h-9 px-2 rounded-xl border border-border text-xs bg-background text-foreground"
                    >
                      <option value="GENERAL">General</option>
                      <option value="MORNING">Morning</option>
                      <option value="EVENING">Evening</option>
                      <option value="NIGHT">Night</option>
                      <option value="ON_CALL">On Call</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-foreground">Account Status</label>
                    <select
                      value={manualForm.isActive ? "active" : "inactive"}
                      onChange={(e) => setManualForm({ ...manualForm, isActive: e.target.value === "active" })}
                      className="mt-1 w-full h-9 px-2 rounded-xl border border-border text-xs bg-background text-foreground"
                    >
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="manualSupervisorCheck"
                  checked={manualForm.isSupervisor}
                  onChange={(e) => setManualForm({ ...manualForm, isSupervisor: e.target.checked })}
                  className="rounded border-border"
                />
                <label htmlFor="manualSupervisorCheck" className="text-xs text-foreground font-medium">
                  Designate as Department Supervisor (can assign complaints to department colleagues)
                </label>
              </div>
            </form>
          )}

          {/* ═══════════════ OPTION B: BULK IMPORT VIA EXCEL ═══════════════ */}
          {mode === "excel" && (
            <div className="space-y-4">
              {/* Template Download & Schema Guide */}
              <div className="p-3.5 rounded-xl border border-border bg-muted/20 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-bold text-foreground">1. Download Official Excel Template</div>
                  <p className="text-[11px] text-muted-foreground">
                    Required: <strong className="text-foreground">Full Name, Email{!defaultDeptId ? ", Department Code" : ""}</strong>.
                    Optional: Employee ID, Phone Number, Designation, Staff Role, System Role, Shift, Account Status, Is Supervisor, Initial Password.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleDownloadTemplate}
                  disabled={isDownloadingTemplate}
                  className="rounded-xl text-xs gap-1.5 cursor-pointer"
                >
                  {isDownloadingTemplate ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
                  Download Template (.xlsx)
                </Button>
              </div>

              {/* File Upload */}
              <div className="p-4 rounded-xl border border-dashed border-border bg-card flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Upload className="size-5 text-primary shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-foreground">
                      {selectedFile ? selectedFile.name : "2. Upload Staff Workbook (.xlsx, .xls, .csv)"}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {defaultDeptId
                        ? `Rows without a Department Code will default to ${defaultDepartment?.name}.`
                        : "Each row will be validated before any records are created."}
                    </div>
                  </div>
                </div>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-primary text-primary-foreground text-xs font-semibold cursor-pointer hover:opacity-90">
                  <Upload className="size-3.5" />
                  {selectedFile ? "Change File" : "Select File"}
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
              </div>

              {previewImportMutation.isPending && (
                <div className="flex items-center justify-center py-6 gap-2 text-xs text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                  Validating spreadsheet rows and checking duplicates...
                </div>
              )}

              {/* Preview Summary & Column Mapping */}
              {previewData && !previewImportMutation.isPending && (
                <div className="space-y-3">
                  {/* Worksheet & Missing Column Warnings */}
                  {previewData.missingColumns?.length > 0 && (
                    <div className="p-3 rounded-xl border border-destructive/40 bg-destructive/10 text-xs text-destructive flex items-start gap-2">
                      <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                      <div>
                        <strong>Missing required columns:</strong> {previewData.missingColumns.join(", ")}.
                        Map them below or use the official template.
                      </div>
                    </div>
                  )}

                  {/* Column Mapping Bar */}
                  {previewData.detectedHeaders?.length > 0 && (
                    <details className="rounded-xl border border-border bg-muted/20 p-3 text-xs">
                      <summary className="font-semibold cursor-pointer text-foreground">
                        Column Mapping ({Object.keys(customMappings).length} mapped)
                      </summary>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-3">
                        {["name", "email", "departmentCode", "employeeId", "phoneNumber", "designation"].map((field) => (
                          <div key={field}>
                            <label className="text-[10px] font-semibold uppercase text-muted-foreground">{field}</label>
                            <select
                              value={customMappings[field] || ""}
                              onChange={(e) => {
                                const next = { ...customMappings, [field]: e.target.value };
                                setCustomMappings(next);
                                if (selectedFile) {
                                  previewImportMutation.mutate({ file: selectedFile, sheet: sheetName, mappings: next });
                                }
                              }}
                              className="mt-0.5 w-full h-8 px-2 rounded-lg border border-border text-[11px] bg-background"
                            >
                              <option value="">-- Unmapped --</option>
                              {previewData.detectedHeaders.map(h => (
                                <option key={h} value={h}>{h}</option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}

                  {/* Summary Pills */}
                  <div className="grid grid-cols-4 gap-2 text-center">
                    <div className="p-2.5 rounded-xl border border-border bg-card">
                      <div className="text-[10px] text-muted-foreground font-medium">Total Rows</div>
                      <div className="text-base font-bold text-foreground">{previewData.totalRows}</div>
                    </div>
                    <div className="p-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10">
                      <div className="text-[10px] text-emerald-700 dark:text-emerald-300 font-medium">Valid</div>
                      <div className="text-base font-bold text-emerald-700 dark:text-emerald-300">{previewData.validCount}</div>
                    </div>
                    <div className="p-2.5 rounded-xl border border-destructive/30 bg-destructive/10">
                      <div className="text-[10px] text-destructive font-medium">Invalid</div>
                      <div className="text-base font-bold text-destructive">{previewData.invalidCount}</div>
                    </div>
                    <div className="p-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10">
                      <div className="text-[10px] text-amber-700 dark:text-amber-300 font-medium">Duplicates</div>
                      <div className="text-base font-bold text-amber-700 dark:text-amber-300">{previewData.duplicateCount}</div>
                    </div>
                  </div>

                  {/* Preview Table */}
                  <div className="rounded-xl border border-border overflow-hidden max-h-56 overflow-y-auto">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-muted/50 text-muted-foreground uppercase font-semibold sticky top-0">
                        <tr>
                          <th className="p-2">Row</th>
                          <th className="p-2">Status</th>
                          <th className="p-2">Name & Email</th>
                          <th className="p-2">Emp ID</th>
                          <th className="p-2">Dept</th>
                          <th className="p-2">Validation</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {(previewData.rows || []).map((r) => (
                          <tr key={r.rowNumber} className={r.status !== "VALID" ? "bg-destructive/5" : ""}>
                            <td className="p-2 font-mono">{r.rowNumber}</td>
                            <td className="p-2">
                              {r.status === "VALID" && (
                                <Badge variant="default" className="bg-emerald-600 text-[10px]">Valid</Badge>
                              )}
                              {r.status === "DUPLICATE" && (
                                <Badge variant="outline" className="text-amber-600 border-amber-400 text-[10px]">Duplicate</Badge>
                              )}
                              {r.status === "INVALID" && (
                                <Badge variant="destructive" className="text-[10px]">Invalid</Badge>
                              )}
                            </td>
                            <td className="p-2">
                              <div className="font-semibold text-foreground">{r.data.name || "—"}</div>
                              <div className="text-muted-foreground">{r.data.email || "—"}</div>
                            </td>
                            <td className="p-2 font-mono">{r.data.employeeId || "—"}</td>
                            <td className="p-2">{r.data.departmentCode || r.data.departmentName || "—"}</td>
                            <td className="p-2">
                              {r.errors?.length > 0 ? (
                                <span className="text-destructive">{r.errors.join(" ")}</span>
                              ) : (
                                <span className="text-emerald-600 flex items-center gap-1">
                                  <CheckCircle2 className="size-3" /> Ready
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Explicit Confirmation Checkbox */}
                  {validPreviewCount > 0 && !importResult && (
                    <label className="flex items-start gap-2 p-3 rounded-xl border border-border bg-muted/20 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={confirmChecked}
                        onChange={(e) => setConfirmChecked(e.target.checked)}
                        className="mt-0.5 rounded border-border"
                      />
                      <span>
                        I confirm importing <strong>{validPreviewCount}</strong> valid staff record{validPreviewCount === 1 ? "" : "s"}.
                        Invalid and duplicate rows ({(previewData.invalidCount || 0) + (previewData.duplicateCount || 0)}) will be skipped without modifying existing records.
                      </span>
                    </label>
                  )}

                  {/* Import Result Summary */}
                  {importResult && (
                    <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs space-y-1">
                      <div className="font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                        <CheckCircle2 className="size-4" />
                        Import Complete: {importResult.importedCount} imported, {importResult.failedCount} failed
                      </div>
                      {importResult.failed?.length > 0 && (
                        <ul className="text-destructive space-y-0.5 pt-1">
                          {importResult.failed.map((f, idx) => (
                            <li key={idx}>Row {f.rowNumber} ({f.email || f.name}): {f.error}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ═══════════════ OPTION C: SELECT EXISTING STAFF ═══════════════ */}
          {mode === "existing" && (
            <div className="space-y-3">
              {/* Target Department Selector (if not locked or changeable) */}
              {!defaultDeptId && (
                <div>
                  <label className="text-xs font-semibold text-foreground">Assign To Department *</label>
                  <select
                    value={targetDeptId}
                    onChange={(e) => {
                      setTargetDeptId(e.target.value);
                      setSelectedExistingIds([]);
                    }}
                    className="mt-1 w-full h-9 px-3 rounded-xl border border-border text-xs bg-background text-foreground"
                  >
                    <option value="">Select Target Department...</option>
                    {canonicalDepartments.map((d) => (
                      <option key={d._id} value={d._id}>{d.name} ({d.code})</option>
                    ))}
                  </select>
                </div>
              )}

              {/* Search & Filters */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <div className="sm:col-span-6 relative">
                  <Search className="size-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                  <Input
                    placeholder="Search by name, employee ID, email, or phone..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-8 h-9 text-xs"
                  />
                </div>
                <div className="sm:col-span-3">
                  <select
                    value={filterDeptId}
                    onChange={(e) => setFilterDeptId(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-xl border border-border text-xs bg-background text-foreground"
                  >
                    <option value="all">All Current Depts</option>
                    {canonicalDepartments.map((d) => (
                      <option key={d._id} value={d._id}>{d.name}</option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-3">
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-xl border border-border text-xs bg-background text-foreground"
                  >
                    <option value="active">Active Only</option>
                    <option value="inactive">Inactive Only</option>
                    <option value="all">All Statuses</option>
                  </select>
                </div>
              </div>

              {/* Search Results */}
              <div className="rounded-xl border border-border divide-y divide-border max-h-64 overflow-y-auto">
                {isSearching ? (
                  <div className="p-6 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
                    <Loader2 className="size-4 animate-spin" /> Searching staff directory...
                  </div>
                ) : !(searchResult?.staff?.length) ? (
                  <div className="p-6 text-center text-xs text-muted-foreground">
                    No matching staff members found. Try a different search or create a new staff member.
                  </div>
                ) : (
                  searchResult.staff.map((s) => {
                    const isSelected = selectedExistingIds.includes(s.id);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        disabled={s.alreadyAssigned}
                        onClick={() => toggleExistingSelection(s)}
                        className={`w-full p-3 text-left flex items-center justify-between gap-3 transition-colors ${
                          s.alreadyAssigned
                            ? "opacity-60 bg-muted/30 cursor-not-allowed"
                            : isSelected
                              ? "bg-primary/10 hover:bg-primary/15 cursor-pointer"
                              : "hover:bg-muted/40 cursor-pointer"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-bold text-foreground">{s.name}</span>
                            {s.employeeId && (
                              <Badge variant="outline" className="text-[10px] font-mono">{s.employeeId}</Badge>
                            )}
                            {!s.isActive && (
                              <Badge variant="secondary" className="text-[10px]">Inactive</Badge>
                            )}
                            {s.alreadyAssigned && (
                              <Badge variant="outline" className="text-[10px] text-emerald-600 border-emerald-400">
                                Already in Department
                              </Badge>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground truncate mt-0.5">
                            {s.email}{s.phoneNumber ? ` · ${s.phoneNumber}` : ""} · {s.designation} · Current: {s.department} ({s.activeWorkload} active jobs)
                          </div>
                        </div>
                        <div className="shrink-0">
                          {s.alreadyAssigned ? (
                            <CheckCircle2 className="size-4 text-emerald-600" />
                          ) : (
                            <div className={`size-4 rounded border flex items-center justify-center ${
                              isSelected ? "bg-primary border-primary text-primary-foreground" : "border-border"
                            }`}>
                              {isSelected && <Check className="size-3" />}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {searchResult?.total > 25 && (
                <p className="text-[11px] text-muted-foreground text-right">
                  Showing top 25 of {searchResult.total} matching employees. Refine your search to narrow results.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <DialogFooter className="px-6 py-3.5 border-t border-border bg-muted/20">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isBusy}>
            {importResult ? "Close" : "Cancel"}
          </Button>

          {mode === "manual" && (
            <Button
              type="submit"
              form="manual-staff-form"
              disabled={createStaffMutation.isPending}
            >
              {createStaffMutation.isPending ? "Creating..." : "Create Staff Member"}
            </Button>
          )}

          {mode === "excel" && !importResult && (
            <Button
              type="button"
              onClick={() => commitImportMutation.mutate()}
              disabled={!previewData || validPreviewCount === 0 || !confirmChecked || commitImportMutation.isPending}
            >
              {commitImportMutation.isPending
                ? "Importing..."
                : `Import ${validPreviewCount} Valid Record${validPreviewCount === 1 ? "" : "s"}`}
            </Button>
          )}

          {mode === "existing" && (
            <Button
              type="button"
              onClick={() => assignExistingMutation.mutate()}
              disabled={!targetDeptId || selectedExistingIds.length === 0 || assignExistingMutation.isPending}
            >
              {assignExistingMutation.isPending
                ? "Assigning..."
                : `Assign Selected (${selectedExistingIds.length})`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
