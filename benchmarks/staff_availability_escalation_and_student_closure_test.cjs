const path = require("path");
const backendDir = path.resolve(__dirname, "../backend");
const mongoose = require(path.join(backendDir, "node_modules/mongoose"));
const bcrypt = require(path.join(backendDir, "node_modules/bcryptjs"));

const BASE_URL = "http://127.0.0.1:5000/api";
const MONGO_URI = "mongodb://127.0.0.1:27017/hostelDB";

// Direct model imports
const Department = require(path.join(backendDir, "models/Department"));
const { User, Student } = require(path.join(backendDir, "models/User"));
const StudentRoster = require(path.join(backendDir, "models/StudentRoster"));
const Complaint = require(path.join(backendDir, "models/Complaint"));
const ComplaintEvent = require(path.join(backendDir, "models/ComplaintEvent"));
const EscalationEvent = require(path.join(backendDir, "models/EscalationEvent"));
const AuditLog = require(path.join(backendDir, "models/AuditLog"));

// HTTP Request Helper
async function request(method, url, body = null, headers = {}) {
    const opts = {
        method,
        headers: {
            "Content-Type": "application/json",
            ...headers
        }
    };
    if (body) {
        opts.body = JSON.stringify(body);
    }
    const res = await fetch(url, opts);
    let data;
    try {
        data = await res.json();
    } catch (_) {
        data = null;
    }
    if (!res.ok) {
        const err = new Error(data?.message || `HTTP ${res.status}: ${res.statusText}`);
        err.status = res.status;
        err.response = { status: res.status, data };
        throw err;
    }
    return { status: res.status, data };
}

const api = {
    get: (p, cfg = {}) => request("GET", `${BASE_URL}${p}`, null, cfg.headers),
    post: (p, body, cfg = {}) => request("POST", `${BASE_URL}${p}`, body, cfg.headers),
    patch: (p, body, cfg = {}) => request("PATCH", `${BASE_URL}${p}`, body, cfg.headers),
    put: (p, body, cfg = {}) => request("PUT", `${BASE_URL}${p}`, body, cfg.headers),
    delete: (p, cfg = {}) => request("DELETE", `${BASE_URL}${p}`, null, cfg.headers)
};

async function main() {
    console.log("================================================================================");
    console.log("  HOSTEL HUB: STAFF AVAILABILITY, TIME-BASED ESCALATION & STUDENT CLOSURE TEST");
    console.log("================================================================================");

    await mongoose.connect(MONGO_URI);
    console.log("Connected directly to MongoDB for assertions.\n");

    async function login(email, password = "Password123!") {
        const res = await api.post("/auth/login", { email, password });
        return { token: res.data.token, user: res.data.user };
    }

    const hash123 = await bcrypt.hash("Password123!", 10);
    const runId = Math.floor(Math.random() * 90000) + 10000;

    console.log("Step 0: Initializing and syncing test personas...");

    // 1. Student A (Room 204) - Original Complainant
    let studentA = await User.findOne({ email: "student.room204a@ms.pict.edu" });
    if (!studentA) {
        studentA = await User.create({
            name: "Rohit Deshmukh",
            fullName: "Rohit Deshmukh (Room 204-A)",
            email: "student.room204a@ms.pict.edu",
            password: hash123,
            role: "STUDENT",
            prn: `PRN204A_${runId}`,
            rollNumber: `204A_${runId}`,
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            doorNumber: "204",
            mobileNumber: "9822001100"
        });
    }

    // 2. Student B (Room 204) - Roommate of Student A
    let studentB = await User.findOne({ email: "student.room204b@ms.pict.edu" });
    if (!studentB) {
        studentB = await User.create({
            name: "Tanmay Kulkarni",
            fullName: "Tanmay Kulkarni (Room 204-B)",
            email: "student.room204b@ms.pict.edu",
            password: hash123,
            role: "STUDENT",
            prn: `PRN204B_${runId}`,
            rollNumber: `204B_${runId}`,
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            doorNumber: "204",
            mobileNumber: "9822001101"
        });
    }

    // 3. Student C (Room 305) - Unrelated Resident
    let studentC = await User.findOne({ email: "student.room305c@ms.pict.edu" });
    if (!studentC) {
        studentC = await User.create({
            name: "Nikhil Patil",
            fullName: "Nikhil Patil (Room 305)",
            email: "student.room305c@ms.pict.edu",
            password: hash123,
            role: "STUDENT",
            prn: `PRN305C_${runId}`,
            rollNumber: `305C_${runId}`,
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            doorNumber: "305",
            mobileNumber: "9822001102"
        });
    }

    // Sync active hostel eligibility on StudentRoster
    await StudentRoster.findOneAndUpdate(
        { email: studentA.email },
        { email: studentA.email, name: studentA.name, roomNumber: "204", prn: `PRN_A_${runId}`, admissionStatus: "ACTIVE" },
        { upsert: true }
    );
    await StudentRoster.findOneAndUpdate(
        { email: studentB.email },
        { email: studentB.email, name: studentB.name, roomNumber: "204", prn: `PRN_B_${runId}`, admissionStatus: "ACTIVE" },
        { upsert: true }
    );
    await StudentRoster.findOneAndUpdate(
        { email: studentC.email },
        { email: studentC.email, name: studentC.name, roomNumber: "305", prn: `PRN_C_${runId}`, admissionStatus: "ACTIVE" },
        { upsert: true }
    );

    // 4. Technician (Electrical)
    let electricalDept = await Department.findOne({ code: "ELECTRICAL" });
    if (!electricalDept) {
        electricalDept = await Department.create({
            name: "Electrical Department",
            code: "ELECTRICAL",
            template: "ELECTRICIAN",
            isActive: true,
            escalationPolicy: {
                unresolvedThresholdHours: 48,
                priorityThresholdsHours: { emergency: 2, high: 12, normal: 48, low: 72 },
                ackDeadlineMinutes: 120,
                startDeadlineMinutes: 240,
                resolveDeadlineMinutes: 2880,
                reEscalationIntervalMinutes: 360
            }
        });
    } else {
        electricalDept.escalationPolicy = {
            unresolvedThresholdHours: 48,
            priorityThresholdsHours: { emergency: 2, high: 12, normal: 48, low: 72 },
            ackDeadlineMinutes: 120,
            startDeadlineMinutes: 240,
            resolveDeadlineMinutes: 2880,
            reEscalationIntervalMinutes: 360
        };
        await electricalDept.save();
    }

    let electrician = await User.findOne({ email: "electrician.lead@ms.pict.edu" });
    if (!electrician) {
        electrician = await User.create({
            name: "Ganesh Electrician",
            email: "electrician.lead@ms.pict.edu",
            password: hash123,
            role: "STAFF",
            staffRole: "Electrician",
            departmentId: electricalDept._id,
            authorizedDepartments: [electricalDept._id],
            isActive: true,
            isAvailable: true,
            availabilityStatus: "AVAILABLE",
            maxConcurrentJobs: 10
        });
    }

    // 5. Main Admin & Incharge
    let mainAdmin = await User.findOne({ role: "MAIN_ADMIN" });
    if (!mainAdmin) {
        mainAdmin = await User.create({
            name: "Super Admin",
            email: "mainadmin@ms.pict.edu",
            password: hash123,
            role: "MAIN_ADMIN",
            isActive: true
        });
    }

    let incharge = await User.findOne({ role: "INCHARGE" });
    if (!incharge) {
        incharge = await User.create({
            name: "Hostel Incharge",
            email: "incharge@ms.pict.edu",
            password: hash123,
            role: "INCHARGE",
            isActive: true
        });
    }

    // Login tokens
    const studentAAuth = await login("student.room204a@ms.pict.edu");
    const studentBAuth = await login("student.room204b@ms.pict.edu");
    const studentCAuth = await login("student.room305c@ms.pict.edu");
    const techAuth = await login("electrician.lead@ms.pict.edu");
    const adminAuth = await login(mainAdmin.email);
    const inchargeAuth = await login(incharge.email);

    console.log("All test personas authenticated successfully.\n");

    let passedTests = 0;
    const totalTests = 11;

    // Helper: trigger escalations via API
    async function triggerEscalations() {
        return api.post("/admin/escalations/trigger", {}, {
            headers: { Authorization: `Bearer ${adminAuth.token}` }
        });
    }

    // =========================================================================
    // TEST 1: Complaint Escalates After Configured Threshold (48 Hours)
    // =========================================================================
    console.log("--- TEST 1: Complaint Escalates After Configured Threshold (48h) ---");
    try {
        const fiftyHoursAgo = new Date(Date.now() - 50 * 3600 * 1000);
        const overdueComp = await Complaint.create({
            title: `Tube Light Flickering Badly ${runId}`,
            description: "Main room tube light flickering constantly for 2 days",
            category: "Electrical",
            departmentId: electricalDept._id,
            studentId: studentA._id,
            doorNumber: "204",
            priority: "Normal",
            status: "In Progress",
            lifecycleState: "IN_PROGRESS",
            workStartedAt: fiftyHoursAgo,
            createdAt: fiftyHoursAgo,
            updatedAt: fiftyHoursAgo,
            escalationLevel: 0
        });

        // Trigger escalation engine
        const evalRes = await triggerEscalations();
        const refreshed = await Complaint.findById(overdueComp._id);

        if (
            refreshed.escalationLevel >= 1 &&
            refreshed.status === "In Progress" && // Must NOT be closed or resolved
            refreshed.escalationHistory.length >= 1 &&
            refreshed.escalationHistory[0].triggerType === "UNRESOLVED_THRESHOLD"
        ) {
            console.log(`[PASS] Complaint escalated after exceeding 48h threshold. Level: ${refreshed.escalationLevel}, Status: ${refreshed.status} (Remained active, not auto-closed).`);
            console.log(`       Reason recorded: "${refreshed.escalationHistory[0].reason}"`);
            passedTests++;
        } else {
            throw new Error(`Escalation failed: level=${refreshed.escalationLevel}, historyCount=${refreshed.escalationHistory.length}`);
        }
    } catch (err) {
        console.error("[FAIL] Test 1 failed:", err.message);
    }

    // =========================================================================
    // TEST 2: Complaint Does NOT Escalate Prematurely (Before 48 Hours)
    // =========================================================================
    console.log("\n--- TEST 2: Complaint Does NOT Escalate Prematurely ---");
    try {
        const tenHoursAgo = new Date(Date.now() - 10 * 3600 * 1000);
        const freshComp = await Complaint.create({
            title: `Study Lamp Socket Loose ${runId}`,
            description: "Socket loose on table",
            category: "Electrical",
            departmentId: electricalDept._id,
            studentId: studentA._id,
            doorNumber: "204",
            priority: "Normal",
            assignedTo: electrician._id,
            assignedAt: tenHoursAgo,
            acceptedAt: tenHoursAgo,
            workStartedAt: tenHoursAgo,
            status: "In Progress",
            lifecycleState: "IN_PROGRESS",
            createdAt: tenHoursAgo,
            updatedAt: tenHoursAgo,
            escalationLevel: 0
        });

        // Trigger escalation engine
        await triggerEscalations();
        const refreshedFresh = await Complaint.findById(freshComp._id);

        if (refreshedFresh.escalationLevel === 0 && (!refreshedFresh.escalationHistory || refreshedFresh.escalationHistory.length === 0)) {
            console.log(`[PASS] Complaint aged 10h did not escalate prematurely (Threshold: 48h). Level remains 0.`);
            passedTests++;
        } else {
            throw new Error(`Premature escalation occurred: level=${refreshedFresh.escalationLevel}`);
        }
    } catch (err) {
        console.error("[FAIL] Test 2 failed:", err.message);
    }

    // =========================================================================
    // TEST 3: Duplicate Scheduler Runs Do NOT Create Duplicate Escalations
    // =========================================================================
    console.log("\n--- TEST 3: Scheduler Idempotency & Duplicate Escalation Protection ---");
    try {
        // Find the complaint escalated in Test 1
        const comp1 = await Complaint.findOne({ title: `Tube Light Flickering Badly ${runId}` });
        const levelBefore = comp1.escalationLevel;
        const eventsCountBefore = await EscalationEvent.countDocuments({ complaintId: comp1._id });

        // Run escalation evaluation again immediately (simulating immediate retry / duplicate tick)
        await triggerEscalations();
        await triggerEscalations();

        const comp1After = await Complaint.findById(comp1._id);
        const eventsCountAfter = await EscalationEvent.countDocuments({ complaintId: comp1._id });

        if (comp1After.escalationLevel === levelBefore && eventsCountAfter === eventsCountBefore) {
            console.log(`[PASS] Re-running scheduler produced zero duplicate escalations. Level: ${comp1After.escalationLevel}, Events: ${eventsCountAfter}`);
            passedTests++;
        } else {
            throw new Error(`Duplicate escalation created: levelBefore=${levelBefore}, levelAfter=${comp1After.escalationLevel}, eventsBefore=${eventsCountBefore}, eventsAfter=${eventsCountAfter}`);
        }
    } catch (err) {
        console.error("[FAIL] Test 3 failed:", err.message);
    }

    // =========================================================================
    // TEST 4: Urgent / Emergency Safety Complaints Follow Separate Emergency Policy
    // =========================================================================
    console.log("\n--- TEST 4: Urgent Safety Complaints Follow Emergency Policy ---");
    try {
        // 3 hours old (greater than 2-hour emergency threshold, but far below 48 hours!)
        const threeHoursAgo = new Date(Date.now() - 3 * 3600 * 1000);
        const emergencyComp = await Complaint.create({
            title: `Sparks Flying from Main Switchboard ${runId}`,
            description: "High voltage electrical sparking in corridor near room 204",
            category: "Electrical",
            departmentId: electricalDept._id,
            studentId: studentA._id,
            doorNumber: "204",
            priority: "Emergency",
            status: "Pending",
            lifecycleState: "ASSIGNED",
            createdAt: threeHoursAgo,
            updatedAt: threeHoursAgo,
            escalationLevel: 0
        });

        await triggerEscalations();
        const refreshedEmergency = await Complaint.findById(emergencyComp._id);

        if (
            refreshedEmergency.escalationLevel >= 1 &&
            refreshedEmergency.escalationHistory.length >= 1 &&
            refreshedEmergency.escalationHistory[0].triggerType === "EMERGENCY_UNRESOLVED"
        ) {
            console.log(`[PASS] Emergency complaint escalated after 3h without waiting 48h! Trigger: ${refreshedEmergency.escalationHistory[0].triggerType}`);
            console.log(`       Reason: "${refreshedEmergency.escalationHistory[0].reason}"`);
            passedTests++;
        } else {
            throw new Error(`Emergency escalation failed: level=${refreshedEmergency.escalationLevel}`);
        }
    } catch (err) {
        console.error("[FAIL] Test 4 failed:", err.message);
    }

    // =========================================================================
    // TEST 5: Employee Resolution Moves Complaint to Awaiting Confirmation (Not Closed)
    // =========================================================================
    console.log("\n--- TEST 5: Employee Resolution Moves to Awaiting Confirmation ---");
    try {
        const job = await Complaint.create({
            title: `Exhaust Fan Capacitor Replacement ${runId}`,
            description: "Exhaust fan humming and not spinning",
            category: "Electrical",
            departmentId: electricalDept._id,
            studentId: studentA._id,
            doorNumber: "204",
            assignedTo: electrician._id,
            status: "In Progress",
            lifecycleState: "IN_PROGRESS",
            workStartedAt: new Date()
        });

        // Technician completes work
        await api.post(`/department-staff/complaint/${job._id}/complete-work`, {
            resolutionNotes: "Replaced 2.5uF start capacitor and oiled motor bearings. Fan operating at full speed.",
            materialsUsed: "1x 2.5uF Capacitor"
        }, { headers: { Authorization: `Bearer ${techAuth.token}` } });

        const refreshedJob = await Complaint.findById(job._id);

        if (
            refreshedJob.status === "Resolved" &&
            refreshedJob.lifecycleState === "AWAITING_STUDENT_CONFIRMATION" &&
            refreshedJob.lifecycleState !== "CLOSED" &&
            refreshedJob.lifecycleState !== "CONFIRMED"
        ) {
            console.log(`[PASS] Marking work complete moved ticket to status="Resolved" and lifecycleState="AWAITING_STUDENT_CONFIRMATION".`);
            passedTests++;
        } else {
            throw new Error(`Invalid lifecycleState on complete-work: status=${refreshedJob.status}, lifecycleState=${refreshedJob.lifecycleState}`);
        }
    } catch (err) {
        console.error("[FAIL] Test 5 failed:", err.message);
    }

    // =========================================================================
    // TEST 6: Student Satisfaction Closes Complaint & Records Confirmation
    // =========================================================================
    console.log("\n--- TEST 6: Student Satisfaction Closes Complaint & Records Confirmation ---");
    try {
        const compForConfirm = await Complaint.findOne({ title: `Exhaust Fan Capacitor Replacement ${runId}` });

        // Original complainant (Student A) submits positive feedback
        const confirmRes = await api.post(`/complaints/${compForConfirm._id}/feedback`, {
            isSatisfied: true,
            text: "Verified exhaust fan is running perfectly and silently now. Thank you!"
        }, { headers: { Authorization: `Bearer ${studentAAuth.token}` } });

        const confirmedDoc = await Complaint.findById(compForConfirm._id);

        if (
            confirmedDoc.lifecycleState === "CONFIRMED" &&
            confirmedDoc.studentConfirmation &&
            confirmedDoc.studentConfirmation.isSatisfied === true &&
            String(confirmedDoc.studentConfirmation.confirmedBy) === String(studentA._id) &&
            confirmedDoc.roomConfirmedWorking === true
        ) {
            console.log(`[PASS] Student satisfaction confirmed! lifecycleState="CONFIRMED", confirmedBy=${confirmedDoc.studentConfirmation.confirmedByName}.`);
            passedTests++;
        } else {
            throw new Error(`Satisfaction confirmation failed: lifecycleState=${confirmedDoc.lifecycleState}, studentConfirmation=${JSON.stringify(confirmedDoc.studentConfirmation)}`);
        }
    } catch (err) {
        console.error("[FAIL] Test 6 failed:", err.message);
    }

    // =========================================================================
    // TEST 7: Student Dissatisfaction Reopens Ticket & Preserves History
    // =========================================================================
    console.log("\n--- TEST 7: Student Dissatisfaction Reopens Ticket & Preserves History ---");
    try {
        const job2 = await Complaint.create({
            title: `Ceiling Fan Speed Regulator Issue ${runId}`,
            description: "Regulator knob stuck on speed 5",
            category: "Electrical",
            departmentId: electricalDept._id,
            studentId: studentA._id,
            doorNumber: "204",
            assignedTo: electrician._id,
            status: "In Progress",
            lifecycleState: "IN_PROGRESS",
            workStartedAt: new Date(),
            workNotes: [{
                note: "Opened switchboard, adjusted contacts",
                addedBy: electrician._id,
                addedByName: electrician.name,
                addedAt: new Date()
            }]
        });

        // Technician marks resolved
        await api.post(`/department-staff/complaint/${job2._id}/complete-work`, {
            resolutionNotes: "Adjusted regulator internal contacts."
        }, { headers: { Authorization: `Bearer ${techAuth.token}` } });

        // Student A inspects and is NOT satisfied (knob still binds on step 2)
        await api.post(`/complaints/${job2._id}/feedback`, {
            isSatisfied: false,
            text: "Knob still slips and fan shuts off completely on step 2. Needs replacement regulator unit."
        }, { headers: { Authorization: `Bearer ${studentAAuth.token}` } });

        const reopenedDoc = await Complaint.findById(job2._id);

        if (
            reopenedDoc.status === "Reopened" &&
            reopenedDoc.lifecycleState === "REOPENED" &&
            reopenedDoc.studentConfirmation &&
            reopenedDoc.studentConfirmation.isSatisfied === false &&
            reopenedDoc.workNotes.length >= 1 && // Preserved previous technician notes
            reopenedDoc.statusHistory.some(s => s.status === "Reopened")
        ) {
            console.log(`[PASS] Student dissatisfaction returned ticket to status="Reopened" and lifecycleState="REOPENED".`);
            console.log(`       Preserved workNotes (${reopenedDoc.workNotes.length}), preserved previous technician notes & history.`);
            passedTests++;
        } else {
            throw new Error(`Dissatisfaction reopen failed: status=${reopenedDoc.status}, state=${reopenedDoc.lifecycleState}`);
        }
    } catch (err) {
        console.error("[FAIL] Test 7 failed:", err.message);
    }

    // =========================================================================
    // TEST 8: Two Residents per Room - Roommate Cannot Confirm Student A's Complaint
    // =========================================================================
    console.log("\n--- TEST 8: Roommate Isolation - Only Original Complainant Can Confirm ---");
    try {
        const sharedRoomComp = await Complaint.create({
            title: `Window Latch Loose in Room 204 ${runId}`,
            description: "Window latch rattling in high wind",
            category: "Electrical",
            departmentId: electricalDept._id,
            studentId: studentA._id, // Submitted by Student A
            doorNumber: "204",
            assignedTo: electrician._id,
            status: "Resolved",
            lifecycleState: "AWAITING_STUDENT_CONFIRMATION"
        });

        // Student B (roommate in room 204) attempts to confirm Student A's complaint
        let roommateBlocked = false;
        try {
            await api.post(`/complaints/${sharedRoomComp._id}/feedback`, {
                isSatisfied: true,
                text: "Roommate confirming it looks okay to me"
            }, { headers: { Authorization: `Bearer ${studentBAuth.token}` } });
        } catch (err) {
            if (err.status === 403 && err.response?.data?.code === "ORIGINAL_COMPLAINANT_REQUIRED") {
                roommateBlocked = true;
            }
        }

        if (roommateBlocked) {
            console.log(`[PASS] Roommate Student B was strictly blocked with 403 (ORIGINAL_COMPLAINANT_REQUIRED).`);
            passedTests++;
        } else {
            throw new Error("Roommate was able to submit confirmation for original complainant's complaint!");
        }
    } catch (err) {
        console.error("[FAIL] Test 8 failed:", err.message);
    }

    // =========================================================================
    // TEST 9: Roommate Does Not Block or Leave Complaint Pending
    // =========================================================================
    console.log("\n--- TEST 9: Original Complainant Closes Ticket Without Roommate Participation ---");
    try {
        const sharedRoomComp = await Complaint.findOne({ title: `Window Latch Loose in Room 204 ${runId}` });

        // Student B does nothing. Original complainant (Student A) confirms.
        const confirmRes = await api.post(`/complaints/${sharedRoomComp._id}/feedback`, {
            isSatisfied: true,
            text: "Latch repaired and secured tightly."
        }, { headers: { Authorization: `Bearer ${studentAAuth.token}` } });

        const finalizedDoc = await Complaint.findById(sharedRoomComp._id);

        if (finalizedDoc.lifecycleState === "CONFIRMED" && finalizedDoc.status === "Resolved") {
            console.log(`[PASS] Student A's confirmation closed the complaint without waiting for Roommate Student B.`);
            passedTests++;
        } else {
            throw new Error(`Complaint remained pending: state=${finalizedDoc.lifecycleState}`);
        }
    } catch (err) {
        console.error("[FAIL] Test 9 failed:", err.message);
    }

    // =========================================================================
    // TEST 10: Unauthorized User Manipulation Prevention
    // =========================================================================
    console.log("\n--- TEST 10: Unauthorized Confirmation & Administrative Manipulation Blocked ---");
    try {
        const testComp = await Complaint.findOne({ title: `Window Latch Loose in Room 204 ${runId}` });

        // 1. Unrelated Student C (Room 305) attempts to submit confirmation
        let studentCBlocked = false;
        try {
            await api.post(`/complaints/${testComp._id}/feedback`, {
                isSatisfied: true,
                text: "Student C confirming"
            }, { headers: { Authorization: `Bearer ${studentCAuth.token}` } });
        } catch (err) {
            if (err.status === 403) studentCBlocked = true;
        }

        // 2. Technician attempts to trigger administrative closure without management authority
        let staffCloseBlocked = false;
        try {
            await api.post(`/complaints/${testComp._id}/administrative-close`, {
                reason: "Staff attempting to force close"
            }, { headers: { Authorization: `Bearer ${techAuth.token}` } });
        } catch (err) {
            if (err.status === 403) staffCloseBlocked = true;
        }

        if (studentCBlocked && staffCloseBlocked) {
            console.log(`[PASS] Both unauthorized student and unauthorized staff actions strictly rejected with 403 Forbidden.`);
            passedTests++;
        } else {
            throw new Error(`Security breach: studentCBlocked=${studentCBlocked}, staffCloseBlocked=${staffCloseBlocked}`);
        }
    } catch (err) {
        console.error("[FAIL] Test 10 failed:", err.message);
    }

    // =========================================================================
    // TEST 11: Auditable Administrative Closure
    // =========================================================================
    console.log("\n--- TEST 11: Auditable Administrative Closure by Management ---");
    try {
        // Create a complaint awaiting confirmation where student is unavailable/graduated
        const orphanedComp = await Complaint.create({
            title: `Old Balcony Light Fitting ${runId}`,
            description: "Light fitting replaced",
            category: "Electrical",
            departmentId: electricalDept._id,
            studentId: studentA._id,
            doorNumber: "204",
            assignedTo: electrician._id,
            status: "Resolved",
            lifecycleState: "AWAITING_STUDENT_CONFIRMATION"
        });

        // Admin performs auditable administrative closure
        const adminCloseRes = await api.post(`/complaints/${orphanedComp._id}/administrative-close`, {
            reason: "Verified physically on floor inspection by Assistant Warden during semester break. Resident unavailable."
        }, { headers: { Authorization: `Bearer ${adminAuth.token}` } });

        const adminClosedDoc = await Complaint.findById(orphanedComp._id);

        if (
            adminClosedDoc.lifecycleState === "ADMINISTRATIVELY_CLOSED" &&
            adminClosedDoc.administrativeClosure &&
            adminClosedDoc.administrativeClosure.closedByRole === "MAIN_ADMIN" &&
            adminClosedDoc.administrativeClosure.reason.includes("Verified physically") &&
            (!adminClosedDoc.studentConfirmation || adminClosedDoc.studentConfirmation.isSatisfied === null) // Not falsely marked as student-confirmed!
        ) {
            console.log(`[PASS] Administrative closure recorded with distinct lifecycleState="ADMINISTRATIVELY_CLOSED".`);
            console.log(`       Student confirmation was NOT forged or silently marked approved. Audit reason persisted.`);
            passedTests++;
        } else {
            throw new Error(`Administrative closure failed: state=${adminClosedDoc.lifecycleState}, adminClosure=${JSON.stringify(adminClosedDoc.administrativeClosure)}`);
        }
    } catch (err) {
        console.error("[FAIL] Test 11 failed:", err.message);
    }

    // =========================================================================
    // Final Summary
    // =========================================================================
    console.log("\n================================================================================");
    console.log(`  BENCHMARK EXECUTION SUMMARY: ${passedTests}/${totalTests} SCENARIOS PASSED`);
    console.log("================================================================================");

    await mongoose.disconnect();
    if (passedTests === totalTests) {
        console.log("SUCCESS: All 11 staff availability, escalation, and student closure scenarios passed!\n");
        process.exit(0);
    } else {
        console.error(`FAILURE: Only ${passedTests}/${totalTests} scenarios passed.\n`);
        process.exit(1);
    }
}

main().catch(err => {
    console.error("Unhandled benchmark execution error:", err);
    process.exit(1);
});
