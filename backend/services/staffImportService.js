const xlsx = require("xlsx");
const crypto = require("crypto");
const { User } = require("../models/User");
const Department = require("../models/Department");
const AuditLog = require("../models/AuditLog");
const staffLifecycleService = require("./staffLifecycleService");

const TEMPLATE_COLUMNS = [
    { key: "name", header: "Full Name *", required: true, description: "Employee full name (Required)" },
    { key: "email", header: "Email *", required: true, description: "Unique institutional/login email address (Required)" },
    { key: "employeeId", header: "Employee ID", required: false, description: "Unique employee identifier e.g. EMP-1042 (Optional)" },
    { key: "phoneNumber", header: "Phone Number", required: false, description: "10-15 digit contact number (Optional)" },
    { key: "departmentCode", header: "Department Code *", required: true, description: "Canonical department code e.g. PLUMBING, ELECTRICAL, WIFI, CLEANING, WORKSHOP, SECURITY, ANTI_RAGGING (Required unless importing into a selected department)" },
    { key: "designation", header: "Designation", required: false, description: "Job title e.g. Senior Electrician (Optional, defaults to Technician)" },
    { key: "staffRole", header: "Staff Role", required: false, description: "Technician, Attendant, Supervisor, Security Officer, Committee Member (Optional)" },
    { key: "role", header: "System Role", required: false, description: "STAFF or WIFI_INCHARGE (Optional, defaults to STAFF)" },
    { key: "shift", header: "Shift", required: false, description: "MORNING, EVENING, NIGHT, GENERAL, ON_CALL (Optional, defaults to GENERAL)" },
    { key: "isActive", header: "Account Status", required: false, description: "Active or Inactive (Optional, defaults to Active)" },
    { key: "isSupervisor", header: "Is Supervisor", required: false, description: "Yes or No (Optional, defaults to No)" },
    { key: "password", header: "Initial Password", required: false, description: "Optional initial password (min 6 chars). Leave blank to auto-provision a secure temporary credential." }
];

const HEADER_ALIASES = {
    name: ["full name", "full name *", "fullname", "name", "employee name", "staff name"],
    email: ["email", "email *", "email address", "login email", "mail"],
    employeeId: ["employee id", "emp id", "employeeid", "emp_id", "staff id", "id"],
    phoneNumber: ["phone number", "phone", "mobile", "mobile number", "contact", "phonenumber"],
    departmentCode: ["department code", "department code *", "department", "dept", "dept code", "departmentcode", "department name"],
    designation: ["designation", "title", "job title", "position"],
    staffRole: ["staff role", "staffrole", "operational role"],
    role: ["system role", "role", "account role"],
    shift: ["shift", "duty shift", "work shift"],
    isActive: ["account status", "status", "active", "isactive", "is active"],
    isSupervisor: ["is supervisor", "supervisor", "issupervisor"],
    password: ["initial password", "password", "temp password"]
};

const VALID_SHIFTS = new Set(["MORNING", "EVENING", "NIGHT", "GENERAL", "ON_CALL"]);
const VALID_ROLES = new Set(["STAFF", "WIFI_INCHARGE"]);
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeHeader(h) {
    return String(h || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function autoDetectMappings(headers) {
    const mappings = {};
    for (const field of Object.keys(HEADER_ALIASES)) {
        const aliases = HEADER_ALIASES[field];
        const match = headers.find(h => aliases.includes(normalizeHeader(h)));
        if (match) {
            mappings[field] = match;
        }
    }
    return mappings;
}

function parseBooleanish(val, defaultVal) {
    if (val === undefined || val === null || String(val).trim() === "") return defaultVal;
    const s = String(val).trim().toLowerCase();
    if (["true", "yes", "y", "1", "active", "enabled"].includes(s)) return true;
    if (["false", "no", "n", "0", "inactive", "disabled"].includes(s)) return false;
    return null;
}

function generateStaffTemplateBuffer(canonicalDepartments = []) {
    const wb = xlsx.utils.book_new();

    const headers = TEMPLATE_COLUMNS.map(c => c.header);
    const sampleDeptCode = canonicalDepartments[0]?.code || "PLUMBING";
    const exampleRow = [
        "Ramesh Kumar",
        "ramesh.kumar@hostel.pict.edu",
        "EMP-2001",
        "9876543210",
        sampleDeptCode,
        "Senior Technician",
        "Technician",
        "STAFF",
        "GENERAL",
        "Active",
        "No",
        ""
    ];

    const wsData = xlsx.utils.aoa_to_sheet([headers, exampleRow]);
    wsData["!cols"] = headers.map((h) => ({ wch: Math.max(h.length + 4, 20) }));
    xlsx.utils.book_append_sheet(wb, wsData, "Staff_Import_Template");

    const instructionsRows = [
        ["Field", "Column Header", "Required", "Accepted Values / Notes"],
        ...TEMPLATE_COLUMNS.map(c => [c.key, c.header, c.required ? "Yes" : "No", c.description]),
        [],
        ["Available Operational Departments", "Code", "Status", ""],
        ...canonicalDepartments.map(d => [d.name, d.code, d.isActive !== false ? "Active" : "Inactive", ""])
    ];
    const wsInfo = xlsx.utils.aoa_to_sheet(instructionsRows);
    wsInfo["!cols"] = [{ wch: 28 }, { wch: 24 }, { wch: 12 }, { wch: 65 }];
    xlsx.utils.book_append_sheet(wb, wsInfo, "Instructions");

    return xlsx.write(wb, { type: "buffer", bookType: "xlsx" });
}

async function validateAndNormalizeRows({ rawRows, mappings, defaultDepartmentId, canonicalDepartments, actor }) {
    const deptByCode = new Map();
    const deptByName = new Map();
    const deptById = new Map();

    for (const d of canonicalDepartments) {
        deptById.set(String(d._id), d);
        if (d.code) deptByCode.set(String(d.code).toUpperCase().trim(), d);
        if (d.name) deptByName.set(String(d.name).toLowerCase().trim(), d);
    }

    const defaultDept = defaultDepartmentId ? deptById.get(String(defaultDepartmentId)) : null;

    // Fetch existing users once for fast duplicate checking
    const existingUsers = await User.find({}, "email employeeId name").lean();
    const existingEmails = new Set(existingUsers.map(u => String(u.email || "").toLowerCase().trim()).filter(Boolean));
    const existingEmpIds = new Set(existingUsers.map(u => String(u.employeeId || "").trim()).filter(Boolean));

    const seenFileEmails = new Set();
    const seenFileEmpIds = new Set();

    const evaluatedRows = [];
    let validCount = 0;
    let invalidCount = 0;
    let duplicateCount = 0;

    for (let i = 0; i < rawRows.length; i++) {
        const raw = rawRows[i];
        const rowNumber = i + 2; // +1 for 0-index, +1 for header row

        const getVal = (field) => {
            const col = mappings[field];
            if (!col) return "";
            const v = raw[col];
            return v === undefined || v === null ? "" : String(v).trim();
        };

        const name = getVal("name");
        const email = getVal("email").toLowerCase();
        const employeeId = getVal("employeeId");
        const phoneNumber = getVal("phoneNumber");
        const deptInput = getVal("departmentCode");
        const designation = getVal("designation") || "Technician";
        const staffRole = getVal("staffRole") || designation || "Technician";
        const roleRaw = (getVal("role") || "STAFF").toUpperCase();
        const shiftRaw = (getVal("shift") || "GENERAL").toUpperCase();
        const isActiveParsed = parseBooleanish(getVal("isActive"), true);
        const isSupervisorParsed = parseBooleanish(getVal("isSupervisor"), false);
        const password = getVal("password");

        const errors = [];
        let isDuplicate = false;

        if (!name) errors.push("Full Name is required.");
        if (!email) {
            errors.push("Email is required.");
        } else if (!EMAIL_REGEX.test(email)) {
            errors.push(`Invalid email format '${email}'.`);
        }

        if (phoneNumber) {
            const digits = phoneNumber.replace(/\D/g, "");
            if (digits.length < 10 || digits.length > 15) {
                errors.push("Phone number must contain 10-15 digits.");
            }
        }

        if (!VALID_ROLES.has(roleRaw)) {
            errors.push(`Invalid system role '${roleRaw}'. Allowed: STAFF, WIFI_INCHARGE.`);
        }

        if (!VALID_SHIFTS.has(shiftRaw)) {
            errors.push(`Invalid shift '${shiftRaw}'. Allowed: MORNING, EVENING, NIGHT, GENERAL, ON_CALL.`);
        }

        if (isActiveParsed === null) {
            errors.push("Invalid Account Status. Use Active or Inactive.");
        }

        if (isSupervisorParsed === null) {
            errors.push("Invalid Is Supervisor value. Use Yes or No.");
        }

        if (password && password.length < 6) {
            errors.push("Initial password must be at least 6 characters if provided.");
        }

        // Resolve department
        let resolvedDept = null;
        if (deptInput) {
            resolvedDept =
                deptByCode.get(deptInput.toUpperCase()) ||
                deptByName.get(deptInput.toLowerCase()) ||
                deptById.get(deptInput) ||
                null;
            if (!resolvedDept) {
                errors.push(`Department '${deptInput}' not found or is not an operational department.`);
            }
        } else if (defaultDept) {
            resolvedDept = defaultDept;
        } else {
            errors.push("Department Code is required.");
        }

        // Role boundaries for INCHARGE
        if (actor?.role === "INCHARGE") {
            if (roleRaw !== "STAFF") {
                errors.push("Hostel In-Charge can only import STAFF role accounts.");
            }
            if (resolvedDept?.code === "ANTI_RAGGING") {
                errors.push("Hostel In-Charge cannot import staff into Anti-Ragging.");
            }
        }

        // Duplicate checks
        if (email) {
            if (existingEmails.has(email)) {
                isDuplicate = true;
                errors.push(`Duplicate: an account with email '${email}' already exists.`);
            } else if (seenFileEmails.has(email)) {
                isDuplicate = true;
                errors.push(`Duplicate: email '${email}' appears multiple times in this file.`);
            }
            seenFileEmails.add(email);
        }

        if (employeeId) {
            if (existingEmpIds.has(employeeId)) {
                isDuplicate = true;
                errors.push(`Duplicate: Employee ID '${employeeId}' already exists.`);
            } else if (seenFileEmpIds.has(employeeId)) {
                isDuplicate = true;
                errors.push(`Duplicate: Employee ID '${employeeId}' appears multiple times in this file.`);
            }
            seenFileEmpIds.add(employeeId);
        }

        let status = "VALID";
        if (errors.length > 0) {
            status = isDuplicate ? "DUPLICATE" : "INVALID";
            if (isDuplicate) duplicateCount++;
            else invalidCount++;
        } else {
            validCount++;
        }

        evaluatedRows.push({
            rowNumber,
            status,
            isDuplicate,
            errors,
            data: {
                name,
                email,
                employeeId,
                phoneNumber,
                departmentId: resolvedDept ? String(resolvedDept._id) : "",
                departmentCode: resolvedDept ? resolvedDept.code : deptInput,
                departmentName: resolvedDept ? resolvedDept.name : deptInput,
                designation,
                staffRole,
                role: roleRaw,
                shift: shiftRaw,
                isActive: isActiveParsed !== null ? isActiveParsed : true,
                isSupervisor: isSupervisorParsed !== null ? isSupervisorParsed : false,
                hasCustomPassword: Boolean(password)
                // Note: never send raw password back in preview response unless needed for commit;
                // commit will re-parse or use a secure token/temp password if omitted.
            },
            // Internal only for server-side commit if passed through; stripped before HTTP response
            _password: password || ""
        });
    }

    return {
        totalRows: evaluatedRows.length,
        validCount,
        invalidCount,
        duplicateCount,
        rows: evaluatedRows
    };
}

async function previewStaffImport({ buffer, sheetName, customMappings, defaultDepartmentId, canonicalDepartments, actor }) {
    const wb = xlsx.read(buffer, { type: "buffer" });
    if (!wb.SheetNames || wb.SheetNames.length === 0) {
        throw new Error("Uploaded workbook contains no worksheets.");
    }

    const targetSheet = sheetName && wb.SheetNames.includes(sheetName) ? sheetName : wb.SheetNames[0];
    const ws = wb.Sheets[targetSheet];
    const rawRows = xlsx.utils.sheet_to_json(ws, { defval: "" });

    if (!rawRows || rawRows.length === 0) {
        throw new Error("The selected worksheet contains no data rows.");
    }

    const detectedHeaders = Object.keys(rawRows[0] || {});
    const suggestedMappings = autoDetectMappings(detectedHeaders);
    const activeMappings = customMappings && typeof customMappings === "object"
        ? { ...suggestedMappings, ...customMappings }
        : suggestedMappings;

    // Check required columns are mapped (departmentCode is optional if defaultDepartmentId is provided)
    const missingColumns = [];
    if (!activeMappings.name) missingColumns.push("Full Name");
    if (!activeMappings.email) missingColumns.push("Email");
    if (!activeMappings.departmentCode && !defaultDepartmentId) missingColumns.push("Department Code");

    const evaluated = await validateAndNormalizeRows({
        rawRows,
        mappings: activeMappings,
        defaultDepartmentId,
        canonicalDepartments,
        actor
    });

    // Strip _password from preview response
    const safeRows = evaluated.rows.map(({ _password, ...rest }) => rest);

    return {
        sheetName: targetSheet,
        sheetNames: wb.SheetNames,
        detectedHeaders,
        suggestedMappings: activeMappings,
        missingColumns,
        templateColumns: TEMPLATE_COLUMNS,
        totalRows: evaluated.totalRows,
        validCount: evaluated.validCount,
        invalidCount: evaluated.invalidCount,
        duplicateCount: evaluated.duplicateCount,
        rows: safeRows
    };
}

async function commitStaffImport({ rows, defaultDepartmentId, canonicalDepartments, actor }) {
    if (!Array.isArray(rows) || rows.length === 0) {
        throw new Error("No staff rows provided for import.");
    }

    const deptById = new Map(canonicalDepartments.map(d => [String(d._id), d]));
    const deptByCode = new Map(canonicalDepartments.map(d => [String(d.code).toUpperCase().trim(), d]));

    const imported = [];
    const failed = [];

    for (let i = 0; i < rows.length; i++) {
        const item = rows[i];
        const rowData = item?.data || item;
        const rowNumber = item?.rowNumber || i + 1;

        try {
            const name = String(rowData.name || "").trim();
            const email = String(rowData.email || "").trim().toLowerCase();
            const employeeId = String(rowData.employeeId || "").trim();
            const phoneNumber = String(rowData.phoneNumber || "").trim();

            let dept = null;
            if (rowData.departmentId) dept = deptById.get(String(rowData.departmentId));
            if (!dept && rowData.departmentCode) dept = deptByCode.get(String(rowData.departmentCode).toUpperCase().trim());
            if (!dept && defaultDepartmentId) dept = deptById.get(String(defaultDepartmentId));

            if (!dept) {
                throw new Error("Valid operational department is required.");
            }

            const tempPassword = rowData.password && String(rowData.password).length >= 6
                ? String(rowData.password)
                : crypto.randomBytes(12).toString("base64url");

            const created = await staffLifecycleService.createStaffAccount({
                name,
                email,
                password: tempPassword,
                role: rowData.role || "STAFF",
                staffRole: rowData.staffRole || rowData.designation || "Technician",
                designation: rowData.designation || rowData.staffRole || "Technician",
                employeeId,
                phoneNumber,
                departmentId: String(dept._id),
                isSupervisor: Boolean(rowData.isSupervisor),
                isActive: rowData.isActive !== false,
                shift: rowData.shift || "GENERAL",
                actor
            });

            imported.push({
                rowNumber,
                id: created.id,
                name: created.name,
                email: created.email,
                employeeId: created.employeeId,
                departmentName: dept.name
            });
        } catch (err) {
            failed.push({
                rowNumber,
                name: rowData?.name || "",
                email: rowData?.email || "",
                error: err.message
            });
        }
    }

    await AuditLog.create({
        action: "STAFF_BULK_IMPORTED",
        performedBy: { id: actor.id, name: actor.name, role: actor.role, email: actor.email },
        target: { id: null, model: "User", identifier: `Bulk Import (${imported.length} imported, ${failed.length} failed)` },
        details: {
            importedCount: imported.length,
            failedCount: failed.length,
            defaultDepartmentId: defaultDepartmentId || null
        }
    });

    return {
        importedCount: imported.length,
        failedCount: failed.length,
        imported,
        failed
    };
}

module.exports = {
    TEMPLATE_COLUMNS,
    generateStaffTemplateBuffer,
    previewStaffImport,
    commitStaffImport
};
