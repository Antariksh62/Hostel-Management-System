/**
 * HOSTEL HUB — STUDENT ELIGIBILITY, CROSS-MODULE SCENARIOS & ANTI-RAGGING AUDIT
 * Tests:
 * 1. Case 1: PICT Hostel Resident
 * 2. Case 2: PICT Non-Hostel Student
 * 3. Case 3: External Hostel Resident (Non-PICT)
 * 4. Case 4: Unauthorized Non-Resident External
 * 5. Anti-Ragging Confidentiality Barrier (Ordinary Warden & Staff blocked; Committee allowed)
 * 6. Student-to-Warden-to-Staff Lifecycle (Plumbing maintenance workflow)
 * 7. Room Allocation Authority (Ordinary Warden blocked; Head Warden / Incharge allowed)
 */

const mongoose = require("../backend/node_modules/mongoose");
const path = require("path");

const API_BASE = "http://localhost:5000/api";

async function run() {
    console.log("================================================================================");
    console.log("   HOSTEL HUB — STUDENT ELIGIBILITY & PRODUCT REQUIREMENTS TEST SUITE           ");
    console.log("================================================================================\n");

    await mongoose.connect("mongodb://127.0.0.1:27017/hostelDB");
    const { User, Student } = require("../backend/models/User");
    const StudentRoster = require("../backend/models/StudentRoster");
    const Complaint = require("../backend/models/Complaint");
    const OTP = require("../backend/models/OTP");

    const results = {};
    function record(name, pass, details = "") {
        results[name] = pass ? "PASS" : "FAIL";
        console.log(`[${pass ? "PASS" : "FAIL"}] ${name} ${details ? `(${details})` : ""}`);
    }

    try {
        // ─────────────────────────────────────────────────────────────────────────────
        // 1. SETUP TEST ACCOUNTS
        // ─────────────────────────────────────────────────────────────────────────────
        console.log("Setting up test accounts in database...");

        // Account 1: PICT Hostel Resident (Case 1)
        const email1 = "student.resident@ms.pict.edu";
        await StudentRoster.findOneAndUpdate(
            { email: email1 },
            {
                prn: "RESIDENT_001",
                email: email1,
                name: "Aarav Sharma",
                rollNumber: "101",
                branch: "CE",
                year: "FY",
                doorNumber: "204",
                studentMobile: "9876543210",
                parentMobile: "9876543211",
                institution: "PICT",
                isHostelResident: true,
                admissionStatus: "APPROVED",
                registrationStatus: "REGISTERED"
            },
            { upsert: true }
        );

        // Account 2: PICT Non-Hostel Student (Case 2)
        const email2 = "student.nonresident@ms.pict.edu";
        // Remove from roster if existed previously
        await StudentRoster.deleteOne({ email: email2 });
        // Ensure student user exists with isHostelResident = false
        await User.deleteOne({ email: email2 });

        // Account 3: External Hostel Resident (Non-PICT) (Case 3)
        const email3 = "external.resident@coep.ac.in";
        await StudentRoster.findOneAndUpdate(
            { email: email3 },
            {
                prn: "EXT_COEP_77",
                email: email3,
                name: "Rohan Kulkarni",
                rollNumber: "COEP-88",
                branch: "General",
                year: "FY",
                doorNumber: "205",
                studentMobile: "9822001122",
                parentMobile: "9822001133",
                institution: "COEP Tech University",
                isHostelResident: true,
                admissionStatus: "APPROVED",
                registrationStatus: "REGISTERED"
            },
            { upsert: true }
        );

        // Account 4: External Unauthorized Non-Resident (Case 4)
        const email4 = "random.person@gmail.com";
        await StudentRoster.deleteOne({ email: email4 });
        await User.deleteOne({ email: email4 });

        // Helper to log in student via OTP endpoint
        async function loginStudent(email) {
            const sendRes = await fetch(`${API_BASE}/auth/student/send-otp`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email })
            });
            const sendData = await sendRes.json();
            if (!sendRes.ok) return { ok: false, status: sendRes.status, data: sendData };

            const devOtp = sendData.devOtp;
            const verifyRes = await fetch(`${API_BASE}/auth/student/verify-otp`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email, otp: devOtp })
            });
            const verifyData = await verifyRes.json();
            return { ok: verifyRes.ok, status: verifyRes.status, token: verifyData.token, user: verifyData.user, data: verifyData };
        }

        // ─────────────────────────────────────────────────────────────────────────────
        // 2. TEST CASE 1: PICT HOSTEL RESIDENT
        // ─────────────────────────────────────────────────────────────────────────────
        console.log("\n--- Testing Case 1: PICT Hostel Resident ---");
        const res1 = await loginStudent(email1);
        record("Case 1 Login Success", res1.ok && res1.user?.isHostelResident === true, `isHostelResident: ${res1.user?.isHostelResident}`);
        record("Case 1 Room Assignment", res1.user?.doorNumber === "204", `doorNumber: ${res1.user?.doorNumber}`);
        record("Case 1 Institution Recorded", res1.user?.institution === "PICT", `institution: ${res1.user?.institution}`);

        // Resident files maintenance complaint
        const compRes1 = await fetch(`${API_BASE}/complaints`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${res1.token}`
            },
            body: JSON.stringify({
                title: "Bathroom Tap Leaking Faucet",
                description: "Continuous leak in room 204 washroom",
                category: "Plumbing"
            })
        });
        const compData1 = await compRes1.json();
        record("Case 1 Maintenance Complaint Submission", compRes1.status === 200 || compRes1.status === 201, `Status: ${compRes1.status}`);

        // ─────────────────────────────────────────────────────────────────────────────
        // 3. TEST CASE 2: PICT NON-HOSTEL RESIDENT (DAY SCHOLAR)
        // ─────────────────────────────────────────────────────────────────────────────
        console.log("\n--- Testing Case 2: PICT Non-Hostel Student ---");
        const res2 = await loginStudent(email2);
        record("Case 2 Login Success (No Hostel Roster)", res2.ok, `Allowed into institutional portal: ${res2.ok}`);
        record("Case 2 Hostel Residency Flag False", res2.user?.isHostelResident === false, `isHostelResident: ${res2.user?.isHostelResident}`);
        record("Case 2 No Room Assigned", !res2.user?.doorNumber, `doorNumber: ${res2.user?.doorNumber}`);

        // Non-resident attempts to submit ordinary maintenance complaint -> MUST FAIL with 403 HOSTEL_RESIDENCY_REQUIRED
        const compRes2Fail = await fetch(`${API_BASE}/complaints`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${res2.token}`
            },
            body: JSON.stringify({
                title: "Off-Campus Room Air Conditioner Broken",
                description: "Cannot file hostel maintenance",
                category: "Electrical"
            })
        });
        const compData2Fail = await compRes2Fail.json();
        record("Case 2 Maintenance Complaint Blocked", compRes2Fail.status === 403 && compData2Fail.code === "HOSTEL_RESIDENCY_REQUIRED", `Blocked with HTTP ${compRes2Fail.status} (${compData2Fail.code})`);

        // Non-resident submits institutional Anti-Ragging report -> MUST SUCCEED
        const compRes2AR = await fetch(`${API_BASE}/complaints`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${res2.token}`
            },
            body: JSON.stringify({
                title: "Library Corridor Harassment Incident",
                description: "Senior students verbally intimidating first years near reference section.",
                category: "Anti-Ragging"
            })
        });
        const compData2AR = await compRes2AR.json();
        record("Case 2 Institutional Anti-Ragging Submission Permitted", (compRes2AR.status === 200 || compRes2AR.status === 201) && compData2AR.complaint?.isAntiRagging === true, `HTTP ${compRes2AR.status}, isAntiRagging: ${compData2AR.complaint?.isAntiRagging}`);

        // ─────────────────────────────────────────────────────────────────────────────
        // 4. TEST CASE 3: NON-PICT EXTERNAL HOSTEL RESIDENT
        // ─────────────────────────────────────────────────────────────────────────────
        console.log("\n--- Testing Case 3: External Hostel Resident (Non-PICT) ---");
        const res3 = await loginStudent(email3);
        record("Case 3 External Resident Login Success", res3.ok && res3.user?.isHostelResident === true, `isHostelResident: ${res3.user?.isHostelResident}`);
        record("Case 3 External Institution Recorded", res3.user?.institution === "COEP Tech University", `institution: ${res3.user?.institution}`);
        record("Case 3 Room 205 Assigned", res3.user?.doorNumber === "205", `doorNumber: ${res3.user?.doorNumber}`);

        // External resident submits hostel maintenance complaint
        const compRes3 = await fetch(`${API_BASE}/complaints`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${res3.token}`
            },
            body: JSON.stringify({
                title: "Study Table Light Replacement",
                description: "Desk lamp bulb fused in room 205",
                category: "Electrical"
            })
        });
        const compData3 = await compRes3.json();
        record("Case 3 External Resident Maintenance Submission", compRes3.status === 200 || compRes3.status === 201, `Status: ${compRes3.status}`);

        // ─────────────────────────────────────────────────────────────────────────────
        // 5. TEST CASE 4: UNAUTHORIZED EXTERNAL NON-RESIDENT
        // ─────────────────────────────────────────────────────────────────────────────
        console.log("\n--- Testing Case 4: Unauthorized Non-Resident External ---");
        const res4 = await loginStudent(email4);
        record("Case 4 Unauthorized External Blocked", !res4.ok && res4.status === 403, `Status: ${res4.status} (Access restricted)`);

        // ─────────────────────────────────────────────────────────────────────────────
        // 6. ANTI-RAGGING STRICT CONFIDENTIALITY AUDIT
        // ─────────────────────────────────────────────────────────────────────────────
        console.log("\n--- Testing Anti-Ragging Confidentiality Barrier ---");
        const arComplaintId = compData2AR.complaint?._id;

        // Login as Ordinary Warden
        const wardenLogin = await fetch(`${API_BASE}/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: "warden@pict.edu", password: "Admin@123" })
        });
        const wardenData = await wardenLogin.json();
        const wardenToken = wardenData.token;

        // Login as Maintenance Staff
        const staffLogin = await fetch(`${API_BASE}/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: "staff@pict.edu", password: "Admin@123" })
        });
        const staffData = await staffLogin.json();
        const staffToken = staffData.token;

        // Login as Anti-Ragging Specialist
        const arLogin = await fetch(`${API_BASE}/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: "antiragging.prof.537540@pict.edu", password: "AntiRaggingPass123!" })
        });
        const arData = await arLogin.json();
        const arToken = arData.token;

        // Ordinary Warden attempts to fetch the Anti-Ragging complaint
        const wardenARFetch = await fetch(`${API_BASE}/complaints/${arComplaintId}`, {
            headers: { "Authorization": `Bearer ${wardenToken}` }
        });
        record("Ordinary Warden Blocked from Anti-Ragging Case", wardenARFetch.status === 403, `HTTP ${wardenARFetch.status}`);

        // Maintenance Staff attempts to fetch the Anti-Ragging complaint
        const staffARFetch = await fetch(`${API_BASE}/complaints/${arComplaintId}`, {
            headers: { "Authorization": `Bearer ${staffToken}` }
        });
        record("Maintenance Staff Blocked from Anti-Ragging Case", staffARFetch.status === 403, `HTTP ${staffARFetch.status}`);

        // Anti-Ragging Committee Member fetches the complaint
        const arMemberFetch = await fetch(`${API_BASE}/complaints/${arComplaintId}`, {
            headers: { "Authorization": `Bearer ${arToken}` }
        });
        const arMemberData = await arMemberFetch.json();
        record("Anti-Ragging Committee Member Permitted Access", arMemberFetch.status === 200 && arMemberData.complaint?.isAntiRagging === true, `HTTP ${arMemberFetch.status}`);

        // Student Owner fetches their own Anti-Ragging complaint
        const studentOwnerFetch = await fetch(`${API_BASE}/complaints/${arComplaintId}`, {
            headers: { "Authorization": `Bearer ${res2.token}` }
        });
        record("Student Complainant Can Access Own Report", studentOwnerFetch.status === 200, `HTTP ${studentOwnerFetch.status}`);

        // ─────────────────────────────────────────────────────────────────────────────
        // 7. STUDENT-TO-WARDEN-TO-STAFF WORKFLOW (Plumbing Complaint)
        // ─────────────────────────────────────────────────────────────────────────────
        console.log("\n--- Testing End-to-End Complaint Lifecycle ---");
        const residentCompId = compData1.complaint?._id;

        // Warden reviews complaint
        const wardenViewComp = await fetch(`${API_BASE}/complaints/${residentCompId}`, {
            headers: { "Authorization": `Bearer ${wardenToken}` }
        });
        record("Warden Reviews Plumbing Complaint", wardenViewComp.status === 200, `HTTP ${wardenViewComp.status}`);

        // Staff user ID
        const staffUser = await User.findOne({ email: "staff@pict.edu" });

        // Warden assigns to Staff
        const assignRes = await fetch(`${API_BASE}/complaints/${residentCompId}/assign`, {
            method: "PATCH",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${wardenToken}`
            },
            body: JSON.stringify({ staffId: staffUser._id.toString() })
        });
        record("Warden Assigns Complaint to Staff", assignRes.status === 200, `HTTP ${assignRes.status}`);

        // Staff updates status to In Progress
        const startRes = await fetch(`${API_BASE}/complaints/${residentCompId}/status`, {
            method: "PATCH",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${staffToken}`
            },
            body: JSON.stringify({ status: "In Progress" })
        });
        record("Staff Starts Work (In Progress)", startRes.status === 200, `HTTP ${startRes.status}`);

        // Staff updates status to Resolved
        const resolveRes = await fetch(`${API_BASE}/complaints/${residentCompId}/status`, {
            method: "PATCH",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${staffToken}`
            },
            body: JSON.stringify({ status: "Resolved", resolutionNote: "Faucet washer replaced and tested." })
        });
        record("Staff Resolves Complaint", resolveRes.status === 200, `HTTP ${resolveRes.status}`);

        // Student submits satisfaction feedback
        const feedbackRes = await fetch(`${API_BASE}/complaints/${residentCompId}/feedback`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${res1.token}`
            },
            body: JSON.stringify({ isSatisfied: true, text: "Excellent prompt service! Tap is working perfectly." })
        });
        record("Student Submits Resolution Feedback", feedbackRes.status === 200, `HTTP ${feedbackRes.status}`);

        // Verify final state in DB
        const finalComp = await Complaint.findById(residentCompId);
        record("Lifecycle State 'Resolved' & Feedback Saved", finalComp.status === "Resolved" && finalComp.feedback?.isSatisfied === true, `status: ${finalComp.status}, isSatisfied: ${finalComp.feedback?.isSatisfied}`);

        // ─────────────────────────────────────────────────────────────────────────────
        // 8. ROOM ALLOCATION AUTHORITY AUDIT
        // ─────────────────────────────────────────────────────────────────────────────
        console.log("\n--- Testing Room Allocation Authority Boundaries ---");

        // Ordinary Warden attempts room allocation (must be blocked with 403 PERMISSION_DENIED)
        const wardenAllocRes = await fetch(`${API_BASE}/rooms`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${wardenToken}`
            },
            body: JSON.stringify({ name: "Aarav Sharma", room: "205" })
        });
        record("Ordinary Warden Blocked from Room Allocation", wardenAllocRes.status === 403, `HTTP ${wardenAllocRes.status} (Access denied)`);

        // Head Warden attempts room allocation (permitted)
        const hwLogin = await fetch(`${API_BASE}/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: "headwarden@pict.edu", password: "Admin@123" })
        });
        const hwData = await hwLogin.json();
        const hwToken = hwData.token;

        const hwAllocRes = await fetch(`${API_BASE}/rooms`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${hwToken}`
            },
            body: JSON.stringify({ name: "Aarav Sharma", room: "204" })
        });
        const hwAllocData = await hwAllocRes.json();
        // Permitted authority means NOT blocked with 403 PERMISSION_DENIED
        record("Head Warden Permitted Room Allocation", hwAllocRes.status !== 403, `HTTP ${hwAllocRes.status} (${hwAllocData.message})`);

        console.log("\n================================================================================");
        console.log("   TEST SUMMARY RESULTS:");
        console.log(`   Total Tests: ${Object.keys(results).length}`);
        console.log(`   Passed: ${Object.values(results).filter(v => v === "PASS").length}`);
        console.log(`   Failed: ${Object.values(results).filter(v => v === "FAIL").length}`);
        console.log("================================================================================");

    } finally {
        await mongoose.disconnect();
        process.exit(0);
    }
}

run().catch(err => {
    console.error("FATAL SUITE ERROR:", err);
    process.exit(1);
});
