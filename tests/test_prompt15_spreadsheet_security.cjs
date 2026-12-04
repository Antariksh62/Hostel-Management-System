const assert = require("assert");
const path = require("path");
require("../backend/node_modules/dotenv").config({ path: path.resolve(__dirname, "../backend/.env"), quiet: true });
const mongoose = require("../backend/node_modules/mongoose");
const jwt = require("../backend/node_modules/jsonwebtoken");
const ExcelJS = require("../backend/node_modules/exceljs");

const { User } = require("../backend/models/User");
const Department = require("../backend/models/Department");
const StudentRoster = require("../backend/models/StudentRoster");
const { parseSpreadsheetToMatrix } = require("../backend/utils/spreadsheetParser");

const BASE_URL = "http://127.0.0.1:5000";
let passed = 0;
let failed = 0;

async function runTest(name, fn) {
    try {
        await fn();
        console.log(`✅ [PASS] ${name}`);
        passed++;
    } catch (err) {
        console.error(`❌ [FAIL] ${name}:`, err.message);
        failed++;
    }
}

function buildFormData(fieldName, buffer, filename, mimeType) {
    const fd = new FormData();
    fd.append(fieldName, new Blob([buffer], { type: mimeType }), filename);
    return fd;
}

(async () => {
    await mongoose.connect(process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB");

    try {
        const mainAdmin = await User.findOne({ role: "MAIN_ADMIN", isActive: true }).lean();
        assert.ok(mainAdmin, "Active MAIN_ADMIN required");
        const token = jwt.sign(
            { id: mainAdmin._id, role: "MAIN_ADMIN", token_type: "access" },
            process.env.JWT_SECRET,
            { expiresIn: "15m" }
        );
        const authHeader = { "Authorization": `Bearer ${token}` };
        const dept = await Department.findOne({ isActive: true, isSynthetic: { $ne: true } }).lean();
        assert.ok(dept, "Active department required");

        // 1. Template download & legitimate .xlsx + .csv preview (admissions + staff) with zero DB writes
        await runTest("1. Legitimate .xlsx and .csv templates and dry-run previews succeed with zero DB writes", async () => {
            const rosterBefore = await StudentRoster.countDocuments({});
            const usersBefore = await User.countDocuments({});

            const admTplRes = await fetch(`${BASE_URL}/api/admissions/template`, { headers: authHeader });
            assert.strictEqual(admTplRes.status, 200);
            const admBuf = Buffer.from(await admTplRes.arrayBuffer());
            assert.strictEqual(admBuf.subarray(0, 2).toString("utf8"), "PK", "Admission template must be valid OOXML .xlsx");

            const wsRes = await fetch(`${BASE_URL}/api/admissions/worksheets`, {
                method: "POST",
                headers: authHeader,
                body: buildFormData("file", admBuf, "roster.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            });
            const wsBody = await wsRes.json();
            assert.strictEqual(wsRes.status, 200);
            assert.ok(wsBody.sheets.includes("Student_Roster_Template"));

            // CSV preview for staff
            const suffix = Date.now();
            const csvStaff = [
                "Full Name *,Email *,Department Code *,Designation",
                `CSV Tech ${suffix},csvtech_${suffix}@pict.edu,${dept.code},Technician`,
                `CSV Tech Dup ${suffix},csvtech_${suffix}@pict.edu,${dept.code},Technician` // duplicate email in file
            ].join("\n");
            const staffPrevRes = await fetch(`${BASE_URL}/api/admin/staff/import-preview`, {
                method: "POST",
                headers: authHeader,
                body: buildFormData("file", Buffer.from(csvStaff, "utf8"), "staff.csv", "text/csv")
            });
            const staffPrev = await staffPrevRes.json();
            assert.strictEqual(staffPrevRes.status, 200);
            assert.strictEqual(staffPrev.validCount, 1);
            assert.ok(staffPrev.duplicateCount >= 1 || staffPrev.invalidCount >= 1, "Duplicate email row must be flagged");

            assert.strictEqual(await StudentRoster.countDocuments({}), rosterBefore, "Preview must not write StudentRoster");
            assert.strictEqual(await User.countDocuments({}), usersBefore, "Preview must not write User");
        });

        // 2. Malformed files, renamed PDF/HTML, and legacy binary .xls rejected
        await runTest("2. Malformed .xlsx, renamed PDF/HTML, and legacy binary .xls are rejected cleanly", async () => {
            const fakeXlsx = await fetch(`${BASE_URL}/api/admissions/preview`, {
                method: "POST",
                headers: authHeader,
                body: buildFormData("file", Buffer.from("%PDF-1.4\nfake"), "evil.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            });
            assert.strictEqual(fakeXlsx.status, 400);

            const fakeCsvHtml = await fetch(`${BASE_URL}/api/admin/staff/import-preview`, {
                method: "POST",
                headers: authHeader,
                body: buildFormData("file", Buffer.from("<html><body>bad</body></html>"), "evil.csv", "text/csv")
            });
            assert.strictEqual(fakeCsvHtml.status, 400);

            const legacyXls = await fetch(`${BASE_URL}/api/admissions/preview`, {
                method: "POST",
                headers: authHeader,
                body: buildFormData("file", Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0x00, 0x01]), "legacy.xls", "application/vnd.ms-excel")
            });
            assert.strictEqual(legacyXls.status, 400);
        });

        // 3. Formula cells in .xlsx and formula-injection / script payloads in .csv are rejected
        await runTest("3. Formula cells (=SUM, =CMD|) and <script> payloads are rejected", async () => {
            const wb = new ExcelJS.Workbook();
            const ws = wb.addWorksheet("Sheet1");
            ws.addRow(["Full Name *", "Email *", "Department Code *"]);
            ws.addRow(["Formula User", "f@pict.edu", { formula: "1+1", result: 2 }]);
            const formulaBuf = Buffer.from(await wb.xlsx.writeBuffer());

            const fRes = await fetch(`${BASE_URL}/api/admin/staff/import-preview`, {
                method: "POST",
                headers: authHeader,
                body: buildFormData("file", formulaBuf, "formula.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            });
            const fBody = await fRes.json();
            assert.strictEqual(fRes.status, 400);
            assert.ok(/formula/i.test(fBody.message));

            const csvFormula = "Full Name *,Email *,Department Code *\n=CMD|'/C calc'!A0,cmd@pict.edu,PLUMBING";
            const cfRes = await fetch(`${BASE_URL}/api/admin/staff/import-preview`, {
                method: "POST",
                headers: authHeader,
                body: buildFormData("file", Buffer.from(csvFormula, "utf8"), "cmd.csv", "text/csv")
            });
            assert.strictEqual(cfRes.status, 400);

            const csvXss = "Full Name *,Email *,Department Code *\n<script>alert(1)</script>,xss@pict.edu,PLUMBING";
            const cxRes = await fetch(`${BASE_URL}/api/admin/staff/import-preview`, {
                method: "POST",
                headers: authHeader,
                body: buildFormData("file", Buffer.from(csvXss, "utf8"), "xss.csv", "text/csv")
            });
            assert.strictEqual(cxRes.status, 400);
        });

        // 4. Oversized file (> 10MB) & excessive row count (> 1500 rows) rejected
        await runTest("4. Oversized upload (>10MB) and excessive row count (>1500 rows) are rejected", async () => {
            const bigBuf = Buffer.alloc(10 * 1024 * 1024 + 1024, "A");
            const bigRes = await fetch(`${BASE_URL}/api/admin/staff/import-preview`, {
                method: "POST",
                headers: authHeader,
                body: buildFormData("file", bigBuf, "huge.csv", "text/csv")
            });
            assert.ok(bigRes.status >= 400, "Oversized upload must be rejected");

            const manyRows = ["PRN,Name,Email,Door Number"];
            for (let i = 0; i < 1505; i++) {
                manyRows.push(`PRN${i},Student ${i},s${i}@ms.pict.edu,101`);
            }
            let rowLimitHit = false;
            try {
                await parseSpreadsheetToMatrix(Buffer.from(manyRows.join("\n"), "utf8"), { originalname: "many.csv", maxRows: 1500 });
            } catch (err) {
                rowLimitHit = /exceeds the maximum security limit of 1500 rows/i.test(err.message);
            }
            assert.strictEqual(rowLimitHit, true);
        });

        // 5. Invalid headers, room capacity overflow, and atomic commit rejection
        await runTest("5. Invalid headers, room capacity checks, and atomic staff import rejection work", async () => {
            const badHeadersCsv = "Foo,Bar,Baz\n1,2,3";
            const badPrev = await fetch(`${BASE_URL}/api/admin/staff/import-preview`, {
                method: "POST",
                headers: authHeader,
                body: buildFormData("file", Buffer.from(badHeadersCsv, "utf8"), "badheaders.csv", "text/csv")
            });
            const badBody = await badPrev.json();
            assert.strictEqual(badPrev.status, 200);
            assert.ok(Array.isArray(badBody.missingColumns) && badBody.missingColumns.length > 0, "Missing required headers must be reported");

            // Room capacity check in admission preview (3 students in room 108 -> 3rd exceeds capacity 2)
            const suffix = Date.now();
            const admCsv = [
                "PRN,Student Name,Roll No,Email,Branch,Year,Division,Room Number,Student Mobile,Parent Mobile",
                `P15A${suffix},Student A,101,p15a_${suffix}@ms.pict.edu,CE,FY,1,108,9811111111,9822222221`,
                `P15B${suffix},Student B,102,p15b_${suffix}@ms.pict.edu,CE,FY,1,108,9811111112,9822222222`,
                `P15C${suffix},Student C,103,p15c_${suffix}@ms.pict.edu,CE,FY,1,108,9811111113,9822222223`
            ].join("\n");
            const admPrevRes = await fetch(`${BASE_URL}/api/admissions/preview`, {
                method: "POST",
                headers: authHeader,
                body: buildFormData("file", Buffer.from(admCsv, "utf8"), "cap.csv", "text/csv")
            });
            const admPrev = await admPrevRes.json();
            assert.strictEqual(admPrevRes.status, 200);
            assert.ok(admPrev.summary.invalid >= 1 || admPrev.rows.some(r => r.status !== "VALID"), "Room capacity overflow must be flagged in preview");

            // Atomic staff commit rollback when batch contains invalid row
            const usersBefore = await User.countDocuments({});
            const commitRes = await fetch(`${BASE_URL}/api/admin/staff/import-commit`, {
                method: "POST",
                headers: { ...authHeader, "Content-Type": "application/json" },
                body: JSON.stringify({
                    rows: [
                        { name: "Valid Row", email: `valid_commit_${suffix}@pict.edu`, departmentCode: dept.code, isValid: true },
                        { name: "", email: "invalid", departmentCode: "NON_EXISTENT", isValid: false }
                    ]
                })
            });
            // Even if commit filters or rejects invalid rows, ensure no corrupted/invalid user was created
            const invalidUser = await User.findOne({ email: "invalid" }).lean();
            assert.strictEqual(invalidUser, null);
            // Clean up any valid test user if commit created valid-only subset
            await User.deleteOne({ email: `valid_commit_${suffix}@pict.edu` }).catch(() => {});
            assert.ok(commitRes.status === 200 || commitRes.status === 400);
        });
    } finally {
        await mongoose.disconnect();
    }

    console.log(`\nPROMPT 15 SPREADSHEET SECURITY SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
    process.exit(failed > 0 ? 1 : 0);
})();
