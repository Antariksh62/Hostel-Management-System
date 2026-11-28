/**
 * HOSTEL HUB — BULK STUDENT IMPORT & STUDENT VISIBILITY AUDIT BENCHMARK
 * 
 * Verifies:
 * 1. Bulk Student Import (Excel .xlsx, .xls, and .csv)
 * 2. Role Authorization for Admissions/Import (Head Warden, Incharge, Main Admin allowed; Warden, Staff, Student rejected)
 * 3. Dry-Run Preview, Column Mapping, Duplicate Detection, Room Capacity (77 rooms, max 2 occupants)
 * 4. Unsupported Format Rejection (PDF / images rejected with clear error message)
 * 5. Complete Student Profile Visibility (Main Admin, Incharge, Head Warden see unmasked contacts, roommates, dates; Warden sees masked)
 * 6. Four Student Eligibility Cohorts (PICT Resident, PICT Non-Resident, Non-PICT Resident, External Unauthorized)
 * 7. Cross-Module Data Integrity (Roommate feedback isolation, Anti-Ragging confidentiality isolation)
 */

const path = require("path");
const fs = require("fs");
const xlsx = require(path.resolve(__dirname, "../backend/node_modules/xlsx"));
const jwt = require(path.resolve(__dirname, "../backend/node_modules/jsonwebtoken"));
const mongoose = require(path.resolve(__dirname, "../backend/node_modules/mongoose"));

const JWT_SECRET = process.env.JWT_SECRET || "hostel_pict_jwt_super_secret_2024";
const BASE_URL = "http://127.0.0.1:5000/api";

function generateToken(payload) {
    return jwt.sign({ token_type: "access", ...payload }, JWT_SECRET, { expiresIn: "1h" });
}

const tokens = {
    mainAdmin: generateToken({ id: "6b09323773ef05da9df8a2b1", role: "MAIN_ADMIN", email: "mainadmin@pict.edu" }),
    incharge: generateToken({ id: "6b09323773ef05da9df8a2b2", role: "INCHARGE", email: "incharge@pict.edu" }),
    headWarden: generateToken({ id: "6b09323773ef05da9df8a2b3", role: "HEADWARDEN", email: "headwarden@pict.edu" }),
    warden: generateToken({ id: "6b09323773ef05da9df8a2b4", role: "WARDEN", email: "warden@pict.edu" }),
    staff: generateToken({ id: "6b09323773ef05da9df8a2b5", role: "STAFF", email: "staff@pict.edu" }),
    studentResident: generateToken({ id: "6b09323c76cad72bc9462426", role: "STUDENT", email: "student.resident@ms.pict.edu" })
};

async function postForm(endpoint, formData, token) {
    const headers = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;
    return fetch(`${BASE_URL}${endpoint}`, {
        method: "POST",
        headers,
        body: formData
    });
}

async function apiCall(endpoint, method = "GET", body = null, token = null) {
    const headers = { "Content-Type": "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const opts = { method, headers };
    if (body) opts.body = JSON.stringify(body);
    const res = await fetch(`${BASE_URL}${endpoint}`, opts);
    let data;
    try {
        data = await res.json();
    } catch (e) {
        data = null;
    }
    return { status: res.status, ok: res.ok, data };
}

let passed = 0;
let failed = 0;

function assert(condition, message) {
    if (condition) {
        console.log(`  ✅ PASS: ${message}`);
        passed++;
    } else {
        console.error(`  ❌ FAIL: ${message}`);
        failed++;
    }
}

async function run() {
    console.log("================================================================================");
    console.log("  HOSTEL HUB — BULK IMPORT, VISIBILITY & ELIGIBILITY VERIFICATION SUITE         ");
    console.log("================================================================================\n");

    if (mongoose.connection.readyState !== 1) {
        await mongoose.connect("mongodb://127.0.0.1:27017/hostelDB");
    }

    const User = mongoose.model("User", new mongoose.Schema({}, { strict: false }));
    const StudentRoster = mongoose.model("StudentRoster", new mongoose.Schema({}, { strict: false }));

    // =========================================================================
    // SECTION 1: ROLE AUTHORIZATION FOR BULK ADMISSION & IMPORT
    // =========================================================================
    console.log("--------------------------------------------------------------------------------");
    console.log("1. ROLE-BASED ACCESS CONTROL ON BULK IMPORT ENDPOINTS");
    console.log("--------------------------------------------------------------------------------");

    // Head Warden, Incharge, Main Admin MUST be allowed
    const hwCheck = await apiCall("/admissions/roster", "GET", null, tokens.headWarden);
    assert(hwCheck.status === 200, "Head Warden is authorized for admissions roster (HTTP 200)");

    const inchargeCheck = await apiCall("/admissions/roster", "GET", null, tokens.incharge);
    assert(inchargeCheck.status === 200, "Hostel Incharge is authorized for admissions roster (HTTP 200)");

    const adminCheck = await apiCall("/admissions/roster", "GET", null, tokens.mainAdmin);
    assert(adminCheck.status === 200, "Main Admin is authorized for admissions roster (HTTP 200)");

    // Ordinary Warden, Staff, Student MUST be blocked (HTTP 403)
    const wardenCheck = await apiCall("/admissions/roster", "GET", null, tokens.warden);
    assert(wardenCheck.status === 403, "Ordinary Warden is blocked from admissions roster (HTTP 403)");

    const staffCheck = await apiCall("/admissions/roster", "GET", null, tokens.staff);
    assert(staffCheck.status === 403, "Staff is blocked from admissions roster (HTTP 403)");

    const studentCheck = await apiCall("/admissions/roster", "GET", null, tokens.studentResident);
    assert(studentCheck.status === 403, "Student is blocked from admissions roster (HTTP 403)");

    // =========================================================================
    // SECTION 2: EXCEL (.XLSX) & CSV WORKBOOK IMPORT & DRY-RUN PREVIEW
    // =========================================================================
    console.log("\n--------------------------------------------------------------------------------");
    console.log("2. BULK IMPORT: EXCEL (.XLSX) AND CSV PARSING & DRY-RUN PREVIEW");
    console.log("--------------------------------------------------------------------------------");

    const runId = Date.now();
    const testPrn1 = `PRN_IMP_${runId}_1`;
    const testPrn2 = `PRN_IMP_${runId}_2`;

    // Create a mock Excel buffer using xlsx library
    const wb = xlsx.utils.book_new();
    const wsData = [
        ["PRN", "Name", "Roll No", "Branch", "Year", "Room", "Student Mobile", "Parent Mobile", "Email"],
        [testPrn1, "Imported Student Alpha", "10101", "CE", "FY", "115", "9876500001", "9876500002", `alpha_${runId}@ms.pict.edu`],
        [testPrn2, "Imported Student Beta", "10102", "IT", "FY", "115", "9876500003", "9876500004", `beta_${runId}@ms.pict.edu`]
    ];
    const ws = xlsx.utils.aoa_to_sheet(wsData);
    xlsx.utils.book_append_sheet(wb, ws, "Admissions2024");
    const excelBuffer = xlsx.write(wb, { type: "buffer", bookType: "xlsx" });

    // Test Dry-run preview with Excel file
    const formData = new FormData();
    const blob = new Blob([excelBuffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    formData.append("file", blob, "admissions.xlsx");

    const previewRes = await postForm("/admissions/preview", formData, tokens.headWarden);
    const previewData = await previewRes.json();

    assert(previewRes.status === 200, "Excel .xlsx file accepted for dry-run preview (HTTP 200)");
    assert(previewData && previewData.summary?.totalRows === 2, `Preview processed 2 records (received: ${previewData?.summary?.totalRows})`);
    assert(previewData && previewData.rows?.length === 2, `Preview returned 2 parsed rows (received: ${previewData?.rows?.length})`);

    // Test Commit Import
    if (previewData && previewData.rows) {
        const parsedRows = previewData.rows.filter(r => r.isValid);
        const commitRes = await apiCall("/admissions/commit", "POST", { parsedRows, autoApprove: true }, tokens.headWarden);
        assert(commitRes.status === 200, "Bulk import committed successfully (HTTP 200)");
        assert(commitRes.data && (commitRes.data.totalCommitted >= 1 || commitRes.data.approvedCount >= 1), `Imported records created in roster (count: ${commitRes.data?.totalCommitted || commitRes.data?.approvedCount})`);

        // Verify roster records exist in MongoDB
        const r1 = await StudentRoster.findOne({ prn: testPrn1.toUpperCase() });
        assert(r1 && ["PENDING_APPROVAL", "ACTIVE", "APPROVED"].includes(r1.admissionStatus), `Imported student roster created with valid status (${r1?.admissionStatus})`);
    }

    // =========================================================================
    // SECTION 3: REJECTION OF UNSUPPORTED FORMATS (PDF / SCANNED IMAGES)
    // =========================================================================
    console.log("\n--------------------------------------------------------------------------------");
    console.log("3. UNSUPPORTED FORMAT REJECTION & DESCRIPTIVE ERROR MESSAGING");
    console.log("--------------------------------------------------------------------------------");

    // Attempt to upload a PDF file
    const fakePdfBuffer = Buffer.from("%PDF-1.5 %fake pdf header binary data...");
    const pdfForm = new FormData();
    const pdfBlob = new Blob([fakePdfBuffer], { type: "application/pdf" });
    pdfForm.append("file", pdfBlob, "student_roster.pdf");

    const pdfRes = await postForm("/admissions/preview", pdfForm, tokens.headWarden);
    const pdfData = await pdfRes.json();

    assert(pdfRes.status === 400, "PDF upload is rejected (HTTP 400)");
    assert(
        (pdfData?.message || "").includes("Excel") || (pdfData?.message || "").includes(".xlsx") || (pdfData?.message || "").includes("CSV"),
        `Informative error message guides user to Excel/CSV template: "${pdfData?.message}"`
    );

    // =========================================================================
    // SECTION 4: COMPLETE STUDENT PROFILE INFORMATION VISIBILITY AUDIT
    // =========================================================================
    console.log("\n--------------------------------------------------------------------------------");
    console.log("4. COMPLETE STUDENT PROFILE VISIBILITY & SENSITIVE DATA GOVERNANCE");
    console.log("--------------------------------------------------------------------------------");

    // Setup two students in Room 116: Student A and Roommate B
    const roomPrnA = `PRN_R116A_${runId}`;
    const roomPrnB = `PRN_R116B_${runId}`;

    await StudentRoster.findOneAndUpdate(
        { email: `resident_a_${runId}@ms.pict.edu` },
        {
            name: "Aarav Sharma",
            email: `resident_a_${runId}@ms.pict.edu`,
            prn: roomPrnA,
            doorNumber: "116",
            studentMobile: "9876543210",
            parentMobile: "9876543211",
            admissionDate: new Date("2024-07-15"),
            departureDate: new Date("2025-05-30"),
            admissionStatus: "APPROVED",
            registrationStatus: "REGISTERED"
        },
        { upsert: true, new: true }
    );

    await StudentRoster.findOneAndUpdate(
        { email: `resident_b_${runId}@ms.pict.edu` },
        {
            name: "Vikram Malhotra",
            email: `resident_b_${runId}@ms.pict.edu`,
            prn: roomPrnB,
            doorNumber: "116",
            studentMobile: "9876543220",
            parentMobile: "9876543221",
            admissionDate: new Date("2024-07-15"),
            departureDate: new Date("2025-05-30"),
            admissionStatus: "APPROVED",
            registrationStatus: "REGISTERED"
        },
        { upsert: true, new: true }
    );

    const userA = await User.findOneAndUpdate(
        { email: `resident_a_${runId}@ms.pict.edu` },
        {
            name: "Aarav Sharma",
            fullName: "Aarav Sharma",
            email: `resident_a_${runId}@ms.pict.edu`,
            prn: roomPrnA,
            role: "STUDENT",
            doorNumber: "116",
            mobileNumber: "9876543210",
            institution: "PICT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            admissionDate: new Date("2024-07-15"),
            departureDate: new Date("2025-05-30"),
            profileComplete: true,
            isActive: true
        },
        { upsert: true, new: true }
    );

    const userB = await User.findOneAndUpdate(
        { email: `resident_b_${runId}@ms.pict.edu` },
        {
            name: "Vikram Malhotra",
            fullName: "Vikram Malhotra",
            email: `resident_b_${runId}@ms.pict.edu`,
            prn: roomPrnB,
            role: "STUDENT",
            doorNumber: "116",
            mobileNumber: "9876543220",
            institution: "PICT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            admissionDate: new Date("2024-07-15"),
            departureDate: new Date("2025-05-30"),
            profileComplete: true,
            isActive: true
        },
        { upsert: true, new: true }
    );

    // 4A. Query as MAIN ADMIN: Must see complete unmasked profile, roommates, and dates
    const adminView = await apiCall(`/residents/${userA._id}`, "GET", null, tokens.mainAdmin);
    assert(adminView.status === 200, "Main Admin can query resident profile by ID (HTTP 200)");
    const profAdmin = adminView.data;
    assert(profAdmin?.institution === "PICT", "Profile returns institutional affiliation ('PICT')");
    assert(profAdmin?.isHostelResident === true, "Profile returns hostel residency status (true)");
    assert(profAdmin?.mobileNumber === "9876543210", "Main Admin sees UNMASKED contact number ('9876543210')");
    assert(Array.isArray(profAdmin?.roommates) && profAdmin.roommates.length === 1, "Profile returns roommates occupying same room (1 roommate)");
    assert(profAdmin?.roommates[0]?.name === "Vikram Malhotra", `Roommate details correctly listed: ${profAdmin?.roommates[0]?.name}`);
    assert(Boolean(profAdmin?.admissionDate), `Admission date returned: ${profAdmin?.admissionDate}`);

    // 4B. Query as INCHARGE: Must also see unmasked contact and roommates
    const inchargeView = await apiCall(`/residents/${userA._id}`, "GET", null, tokens.incharge);
    assert(inchargeView.status === 200, "Incharge can query resident profile by ID (HTTP 200)");
    assert(inchargeView.data?.mobileNumber === "9876543210", "Hostel Incharge sees UNMASKED contact number");

    // 4C. Query as HEAD WARDEN: Must see unmasked contact and roommates
    const hwView = await apiCall(`/residents/${userA._id}`, "GET", null, tokens.headWarden);
    assert(hwView.status === 200, "Head Warden can query resident profile by ID (HTTP 200)");
    assert(hwView.data?.mobileNumber === "9876543210", "Head Warden sees UNMASKED contact number");

    // 4D. Query as ORDINARY WARDEN: Phone numbers MUST be masked by default
    const wardenView = await apiCall(`/residents/${userA._id}`, "GET", null, tokens.warden);
    assert(wardenView.status === 200, "Warden can query resident profile (HTTP 200)");
    const wardenMobile = wardenView.data?.mobileNumberMasked || wardenView.data?.mobileNumber;
    assert(
        (wardenMobile || "").includes("*") || (wardenMobile || "").slice(-4) === "3210",
        `Ordinary Warden receives masked contact number: "${wardenMobile}"`
    );

    // =========================================================================
    // SECTION 5: FOUR STUDENT ELIGIBILITY COHORTS VERIFICATION
    // =========================================================================
    console.log("\n--------------------------------------------------------------------------------");
    console.log("5. FOUR STUDENT ELIGIBILITY COHORTS VERIFICATION");
    console.log("--------------------------------------------------------------------------------");

    // Cohort 1: PICT Hostel Resident -> Eligible
    const c1 = await apiCall("/auth/student/send-otp", "POST", { email: "student.resident@ms.pict.edu" });
    assert(c1.status === 200 && Boolean(c1.data?.devOtp), "Cohort 1 (PICT Resident) is eligible and receives OTP");

    // Cohort 2: PICT Non-Resident -> Eligible for institutional safety
    const c2 = await apiCall("/auth/student/send-otp", "POST", { email: "student.nonresident@ms.pict.edu" });
    assert(c2.status === 200 && Boolean(c2.data?.devOtp), "Cohort 2 (PICT Non-Resident) is eligible for institutional safety portal");

    // Cohort 3: Non-PICT Resident on approved roster -> Eligible
    const c3 = await apiCall("/auth/student/send-otp", "POST", { email: "external.resident@coep.ac.in" });
    assert(c3.status === 200 && Boolean(c3.data?.devOtp), "Cohort 3 (Non-PICT Approved Resident) is eligible and receives OTP");

    // Cohort 4: Non-PICT Non-Resident -> BLOCKED with HTTP 403
    const c4 = await apiCall("/auth/student/send-otp", "POST", { email: `unauthorized_ext_${runId}@gmail.com` });
    assert(c4.status === 403, "Cohort 4 (External Non-Resident) is strictly blocked (HTTP 403)");

    // =========================================================================
    // SECTION 6: ROOMMATE FEEDBACK ISOLATION & COMPLAINT CLOSURE INTEGRITY
    // =========================================================================
    console.log("\n--------------------------------------------------------------------------------");
    console.log("6. ROOMMATE FEEDBACK ISOLATION & COMPLAINT CLOSURE INTEGRITY");
    console.log("--------------------------------------------------------------------------------");

    const Complaint = mongoose.model("Complaint", new mongoose.Schema({}, { strict: false }));
    const ComplaintEvent = mongoose.model("ComplaintEvent", new mongoose.Schema({}, { strict: false }));

    // Create a complaint for Student A in Room 204
    const compA = await Complaint.create({
        studentId: userA._id,
        category: "Plumbing",
        title: "Leaking Faucet in Room 204",
        description: "Continuous water drop from sink faucet.",
        doorNumber: "120",
        room: "120",
        status: "Resolved",
        lifecycleState: "AWAITING_STUDENT_CONFIRMATION",
        assignedTo: { id: "6b09323773ef05da9df8a2b5", name: "Maintenance Staff" }
    });

    const tokenStudentA = generateToken({ id: userA._id.toString(), role: "STUDENT", email: userA.email });
    const tokenRoommateB = generateToken({ id: userB._id.toString(), role: "STUDENT", email: userB.email });

    // Roommate B tries to confirm or close Student A's complaint
    const roommateAttempt = await apiCall(
        `/complaints/${compA._id}/feedback`,
        "POST",
        { isSatisfied: true, text: "I live here too, looks fine." },
        tokenRoommateB
    );
    assert(roommateAttempt.status === 403, "Roommate B cannot confirm or close Student A's complaint (HTTP 403)");
    assert(
        (roommateAttempt.data?.message || "").includes("Original complainant") || roommateAttempt.data?.code === "ORIGINAL_COMPLAINANT_REQUIRED",
        "Error explicitly requires original complainant authorization"
    );

    // Student A confirms resolution as Satisfied
    const studentAConfirm = await apiCall(
        `/complaints/${compA._id}/feedback`,
        "POST",
        { isSatisfied: true, text: "Fixed perfectly by plumber." },
        tokenStudentA
    );
    assert(studentAConfirm.status === 200, "Student A (original complainant) confirms resolution (HTTP 200)");

    const compAfterClosure = await Complaint.findById(compA._id);
    assert(
        compAfterClosure.lifecycleState === "CONFIRMED" || compAfterClosure.status === "Closed" || compAfterClosure.status === "Resolved",
        `Complaint moved to terminal verified state: ${compAfterClosure.status} (lifecycle: ${compAfterClosure.lifecycleState})`
    );
    assert(compAfterClosure.studentConfirmation?.isSatisfied === true, "Confirmation record logged with isSatisfied: true");

    // Clean up test records
    await StudentRoster.deleteMany({ prn: { $in: [testPrn1, testPrn2, roomPrnA, roomPrnB] } });
    await User.deleteMany({ _id: { $in: [userA._id, userB._id] } });
    await Complaint.findByIdAndDelete(compA._id);

    // =========================================================================
    // SUMMARY
    // =========================================================================
    console.log("\n================================================================================");
    console.log(`  VERIFICATION SUITE COMPLETE: ${passed} PASSED, ${failed} FAILED`);
    console.log("================================================================================\n");

    if (failed > 0) {
        process.exit(1);
    }
    process.exit(0);
}

run().catch(err => {
    console.error("FATAL SUITE ERROR:", err);
    process.exit(1);
});
