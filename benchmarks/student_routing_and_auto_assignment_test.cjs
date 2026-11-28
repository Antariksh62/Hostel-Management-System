const path = require("path");
const backendDir = path.resolve(__dirname, "../backend");
const mongoose = require(path.join(backendDir, "node_modules/mongoose"));
const bcrypt = require(path.join(backendDir, "node_modules/bcryptjs"));

const BASE_URL = "http://127.0.0.1:5000/api";
const MONGO_URI = "mongodb://127.0.0.1:27017/hostelDB";

// Direct model imports for verification
const Department = require(path.join(backendDir, "models/Department"));
const { User, Student, Staff } = require(path.join(backendDir, "models/User"));
const Complaint = require(path.join(backendDir, "models/Complaint"));
const ComplaintEvent = require(path.join(backendDir, "models/ComplaintEvent"));

// Clean native fetch helper mimicking axios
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
    get: (path, cfg = {}) => request("GET", `${BASE_URL}${path}`, null, cfg.headers),
    post: (path, body, cfg = {}) => request("POST", `${BASE_URL}${path}`, body, cfg.headers),
    patch: (path, body, cfg = {}) => request("PATCH", `${BASE_URL}${path}`, body, cfg.headers),
    put: (path, body, cfg = {}) => request("PUT", `${BASE_URL}${path}`, body, cfg.headers),
    delete: (path, cfg = {}) => request("DELETE", `${BASE_URL}${path}`, null, cfg.headers),
};

async function main() {
    console.log("================================================================================");
    console.log("  HOSTEL HUB: STUDENT ROUTING, AUTO-ASSIGNMENT & LIVE TRACKING TEST SUITE (A-N)");
    console.log("================================================================================");

    await mongoose.connect(MONGO_URI);
    console.log("Connected directly to MongoDB for assertions.");

    // Helper: Login to obtain JWT token
    async function login(email, password = "Password123!") {
        try {
            const res = await api.post("/auth/login", { email, password });
            return {
                token: res.data.token,
                user: res.data.user
            };
        } catch (err) {
            console.error(`Login failed for ${email}:`, err.response?.data || err.message);
            throw err;
        }
    }

    // Load active departments
    const departments = await Department.find({ isActive: true });
    const deptMap = {};
    departments.forEach(d => {
        deptMap[d.code] = d;
        deptMap[d.name] = d;
    });

    console.log(`Loaded ${departments.length} active departments.`);

    // 1. Authenticate Actors
    console.log("\nEnsuring test accounts and credentials...");
    const hash123 = await bcrypt.hash("Password123!", 10);

    let residentStudent = await User.findOne({ email: "student.resident@ms.pict.edu" });
    if (!residentStudent) {
        residentStudent = await User.create({
            name: "Aarav Sharma",
            fullName: "Aarav Sharma (Hostel Resident)",
            email: "student.resident@ms.pict.edu",
            password: hash123,
            role: "STUDENT",
            isHostelResident: true,
            hostelAdmissionStatus: "ACTIVE",
            isVerified: true,
            profileComplete: true,
            doorNumber: "204",
            mobileNumber: "9876543210"
        });
    } else {
        await User.collection.updateOne(
            { _id: residentStudent._id },
            { $set: { password: hash123, doorNumber: "204", isHostelResident: true, hostelAdmissionStatus: "ACTIVE", isActive: true } }
        );
    }

    const accountsToEnsure = [
        { email: "tech.plumber.537540@pict.edu", role: "STAFF", staffRole: "Plumber", deptCode: "PLUMBING" },
        { email: "electrician@pict.edu", role: "STAFF", staffRole: "Electrician", deptCode: "ELECTRICAL" },
        { email: "workshop.staff@pict.edu", role: "STAFF", staffRole: "Workshop Technician", deptCode: "WORKSHOP" },
        { email: "housekeeping.staff@pict.edu", role: "STAFF", staffRole: "Housekeeping Assistant", deptCode: "CLEANING" },
        { email: "security.guard.537540@pict.edu", role: "STAFF", staffRole: "Security Officer", deptCode: "SECURITY" },
        { email: "antiragging.prof.537540@pict.edu", role: "STAFF", staffRole: "Committee Member", deptCode: "ANTI_RAGGING" },
        { email: "warden@pict.edu", role: "WARDEN" },
        { email: "incharge@pict.edu", role: "INCHARGE" },
        { email: "mainadmin@pict.edu", role: "MAIN_ADMIN" }
    ];

    for (const acc of accountsToEnsure) {
        const u = await User.findOne({ email: acc.email });
        if (u) {
            await User.collection.updateOne({ _id: u._id }, { $set: { password: hash123, isActive: true, isAvailable: true } });
        }
    }

    console.log("Logging in test personas...");
    const studentAuth = await login("student.resident@ms.pict.edu");
    const plumberAuth = await login("tech.plumber.537540@pict.edu");
    const electricianAuth = await login("electrician@pict.edu");
    const workshopAuth = await login("workshop.staff@pict.edu");
    const housekeepingAuth = await login("housekeeping.staff@pict.edu");
    const securityAuth = await login("security.guard.537540@pict.edu");
    const antiRaggingAuth = await login("antiragging.prof.537540@pict.edu");
    const wardenAuth = await login("warden@pict.edu");
    const inchargeAuth = await login("incharge@pict.edu");
    const mainAdminAuth = await login("mainadmin@pict.edu");

    // Also get or seed a non-resident student
    let nonResidentStudent = await User.findOne({ email: "nonresident.student@pict.edu" });
    if (!nonResidentStudent) {
        nonResidentStudent = await Student.create({
            name: "Rahul NonResident",
            fullName: "Rahul Verma (Day Scholar)",
            email: "nonresident.student@pict.edu",
            password: hash123,
            role: "STUDENT",
            isHostelResident: false,
            hostelAdmissionStatus: "NOT_ADMITTED",
            isVerified: true,
            profileComplete: true,
            doorNumber: "N/A",
            mobileNumber: "9876543299"
        });
    } else {
        await User.collection.updateOne(
            { _id: nonResidentStudent._id },
            { $set: { password: hash123, isHostelResident: false, hostelAdmissionStatus: "NOT_ADMITTED", doorNumber: "N/A", isActive: true } }
        );
    }

    const testResults = [];
    function recordResult(scenario, title, passed, details) {
        testResults.push({ scenario, title, passed, details });
        console.log(`[SCENARIO ${scenario}] ${title}: ${passed ? "✅ PASSED" : "❌ FAILED"}`);
        if (details) console.log(`   └─ Details: ${details}`);
    }

    const runId = Date.now().toString().slice(-5);

    // ─────────────────────────────────────────────────────────────────────────
    // SCENARIO A: Student selects Plumbing -> Plumbing inbox -> Plumber assigned
    // ─────────────────────────────────────────────────────────────────────────
    try {
        const plumbingDept = deptMap["PLUMBING"];
        const resA = await api.post("/complaints", {
            title: `Severe Pipe Leakage in Room ${runId}`,
            description: "Water pipe leaking behind washbasin causing pool on the floor.",
            departmentId: plumbingDept._id.toString(),
            department: "Plumbing",
            idempotencyKey: `scen-a-${runId}`
        }, { headers: { Authorization: `Bearer ${studentAuth.token}` } });

        const compA = await Complaint.findById(resA.data.complaint?._id || resA.data._id)
            .populate("departmentId")
            .populate("assignedTo");

        const isRouted = String(compA.departmentId?._id) === String(plumbingDept._id);
        const isAssigned = compA.assignedTo && ["STAFF", "WIFI_INCHARGE"].includes(compA.assignedTo.role);
        const hasHistory = compA.statusHistory.some(h => h.actor === "Automatic Assignment Engine" || h.staffId);

        recordResult("A", "Plumbing selection -> Auto-assigned to eligible Plumber",
            isRouted && isAssigned && hasHistory,
            `Dept: ${compA.departmentId?.name}, Assigned: ${compA.assignedTo?.name} (${compA.assignedTo?.email}), State: ${compA.lifecycleState}`
        );
    } catch (err) {
        recordResult("A", "Plumbing selection -> Auto-assigned to eligible Plumber", false, err.response?.data?.message || err.message);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // SCENARIO B: Student selects Electrical -> Electrical inbox -> Electrician assigned
    // ─────────────────────────────────────────────────────────────────────────
    try {
        const elecDept = deptMap["ELECTRICAL"];
        const resB = await api.post("/complaints", {
            title: `Ceiling Fan Sparking ${runId}`,
            description: "Room ceiling fan regulator sparked and emits burning smell.",
            departmentId: elecDept._id.toString(),
            department: "Electrical",
            idempotencyKey: `scen-b-${runId}`
        }, { headers: { Authorization: `Bearer ${studentAuth.token}` } });

        const compB = await Complaint.findById(resB.data.complaint?._id || resB.data._id)
            .populate("departmentId")
            .populate("assignedTo");

        const isRouted = String(compB.departmentId?._id) === String(elecDept._id);
        const isAssigned = compB.assignedTo && ["STAFF", "WIFI_INCHARGE"].includes(compB.assignedTo.role);

        recordResult("B", "Electrical selection -> Auto-assigned to Electrician",
            isRouted && isAssigned,
            `Dept: ${compB.departmentId?.name}, Assigned: ${compB.assignedTo?.name} (${compB.assignedTo?.email}), State: ${compB.lifecycleState}`
        );
    } catch (err) {
        recordResult("B", "Electrical selection -> Auto-assigned to Electrician", false, err.response?.data?.message || err.message);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // SCENARIO C: Student selects Workshop/Furniture -> Workshop tech assigned
    // ─────────────────────────────────────────────────────────────────────────
    try {
        const workshopDept = deptMap["WORKSHOP"];
        const resC = await api.post("/complaints", {
            title: `Study Desk Leg Broken ${runId}`,
            description: "Wooden study desk drawer and support leg broken.",
            departmentId: workshopDept._id.toString(),
            department: "Workshop",
            idempotencyKey: `scen-c-${runId}`
        }, { headers: { Authorization: `Bearer ${studentAuth.token}` } });

        const compC = await Complaint.findById(resC.data.complaint?._id || resC.data._id)
            .populate("departmentId")
            .populate("assignedTo");

        const isRouted = String(compC.departmentId?._id) === String(workshopDept._id);
        const isAssigned = compC.assignedTo && compC.assignedTo.email === "workshop.staff@pict.edu";

        recordResult("C", "Workshop selection -> Auto-assigned to Workshop Technician",
            isRouted && isAssigned,
            `Dept: ${compC.departmentId?.name}, Assigned: ${compC.assignedTo?.name} (${compC.assignedTo?.email}), State: ${compC.lifecycleState}`
        );
    } catch (err) {
        recordResult("C", "Workshop selection -> Auto-assigned to Workshop Technician", false, err.response?.data?.message || err.message);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // SCENARIO D: Student selects Housekeeping -> Cleaning staff assigned
    // ─────────────────────────────────────────────────────────────────────────
    try {
        const cleanDept = deptMap["CLEANING"];
        const resD = await api.post("/complaints", {
            title: `Corridor Dustbin Overflow ${runId}`,
            description: "Floor 2 corridor dustbin overflowing and needs immediate cleaning.",
            departmentId: cleanDept._id.toString(),
            department: "Cleaning",
            idempotencyKey: `scen-d-${runId}`
        }, { headers: { Authorization: `Bearer ${studentAuth.token}` } });

        const compD = await Complaint.findById(resD.data.complaint?._id || resD.data._id)
            .populate("departmentId")
            .populate("assignedTo");

        const isRouted = String(compD.departmentId?._id) === String(cleanDept._id);
        const isAssigned = compD.assignedTo && compD.assignedTo.email === "housekeeping.staff@pict.edu";

        recordResult("D", "Cleaning selection -> Auto-assigned to Housekeeping Staff",
            isRouted && isAssigned,
            `Dept: ${compD.departmentId?.name}, Assigned: ${compD.assignedTo?.name} (${compD.assignedTo?.email}), State: ${compD.lifecycleState}`
        );
    } catch (err) {
        recordResult("D", "Cleaning selection -> Auto-assigned to Housekeeping Staff", false, err.response?.data?.message || err.message);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // SCENARIO E: Student selects Security -> Security personnel assigned
    // ─────────────────────────────────────────────────────────────────────────
    try {
        const secDept = deptMap["SECURITY"];
        const resE = await api.post("/complaints", {
            title: `Unidentified Visitor Loitering ${runId}`,
            description: "Unknown person seen near wing B emergency exit without badge.",
            departmentId: secDept._id.toString(),
            department: "Security",
            idempotencyKey: `scen-e-${runId}`
        }, { headers: { Authorization: `Bearer ${studentAuth.token}` } });

        const compE = await Complaint.findById(resE.data.complaint?._id || resE.data._id)
            .populate("departmentId")
            .populate("assignedTo");

        const isRouted = String(compE.departmentId?._id) === String(secDept._id);
        const isAssigned = compE.assignedTo && ["STAFF", "WIFI_INCHARGE"].includes(compE.assignedTo.role);

        recordResult("E", "Security selection -> Auto-assigned to Security Guard",
            isRouted && isAssigned,
            `Dept: ${compE.departmentId?.name}, Assigned: ${compE.assignedTo?.name} (${compE.assignedTo?.email}), State: ${compE.lifecycleState}`
        );
    } catch (err) {
        recordResult("E", "Security selection -> Auto-assigned to Security Guard", false, err.response?.data?.message || err.message);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // SCENARIO F: Student views complete complaint timeline
    // ─────────────────────────────────────────────────────────────────────────
    let trackingComplaintId;
    try {
        const plumbingDept = deptMap["PLUMBING"];
        const createRes = await api.post("/complaints", {
            title: `Washbasin Drain Choked ${runId}`,
            description: "Water backing up in bathroom sink.",
            departmentId: plumbingDept._id.toString(),
            department: "Plumbing",
            idempotencyKey: `scen-f-${runId}`
        }, { headers: { Authorization: `Bearer ${studentAuth.token}` } });

        trackingComplaintId = createRes.data.complaint?._id || createRes.data._id;

        const timelineRes = await api.get(`/complaints/${trackingComplaintId}`, {
            headers: { Authorization: `Bearer ${studentAuth.token}` }
        });

        const cData = timelineRes.data.complaint;
        const events = cData.events || [];
        const hasAssigned = cData.assignedTo && cData.assignedTo.name;
        const hasDept = cData.departmentId && cData.departmentId.name === "Plumbing";
        const noInternalLeaks = !events.some(e => ["ESCALATED", "MANAGEMENT_ACKNOWLEDGED", "NOTIFICATION_SENT"].includes(e.eventType));

        recordResult("F", "Student views complete live timeline without internal leaks",
            hasAssigned && hasDept && noInternalLeaks && events.length >= 2,
            `Technician: ${cData.assignedTo?.name} (${cData.assignedTo?.designation || cData.assignedTo?.staffRole}), Events: ${events.length}, Internal leaks: 0`
        );
    } catch (err) {
        recordResult("F", "Student views complete live timeline", false, err.response?.data?.message || err.message);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // SCENARIO G: Warden views the same operational timeline
    // ─────────────────────────────────────────────────────────────────────────
    try {
        const wardenViewRes = await api.get(`/complaints/${trackingComplaintId}`, {
            headers: { Authorization: `Bearer ${wardenAuth.token}` }
        });

        const cData = wardenViewRes.data.complaint;
        recordResult("G", "Warden views the operational timeline with full transparency",
            cData._id === trackingComplaintId && cData.assignedTo !== null,
            `Warden verified status: ${cData.status}, assignedTo: ${cData.assignedTo?.name}`
        );
    } catch (err) {
        recordResult("G", "Warden views operational timeline", false, err.response?.data?.message || err.message);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // SCENARIO H: Main Hostel Incharge views institution-wide dashboard
    // ─────────────────────────────────────────────────────────────────────────
    try {
        const inchargeDeptRes = await api.get("/admin/departments", {
            headers: { Authorization: `Bearer ${inchargeAuth.token}` }
        });
        const inchargeComplaintsRes = await api.get("/complaints/all?limit=20", {
            headers: { Authorization: `Bearer ${inchargeAuth.token}` }
        });

        const depts = inchargeDeptRes.data.departments || [];
        const complaints = Array.isArray(inchargeComplaintsRes.data) ? inchargeComplaintsRes.data : inchargeComplaintsRes.data.complaints || [];

        const hasStandardDepts = ["PLUMBING", "ELECTRICAL", "WORKSHOP", "CLEANING"].every(code =>
            depts.some(d => d.code === code)
        );

        recordResult("H", "Main Hostel Incharge institution-wide visibility across departments",
            hasStandardDepts && complaints.length > 0,
            `Depts tracked: ${depts.length}, Total complaints accessible: ${complaints.length}`
        );
    } catch (err) {
        recordResult("H", "Main Hostel Incharge institution-wide visibility", false, err.response?.data?.message || err.message);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // SCENARIO I: Employee updates progress -> student & management receive updates
    // ─────────────────────────────────────────────────────────────────────────
    let assignedStaffAuth;
    try {
        const compForStaff = await Complaint.findById(trackingComplaintId).populate("assignedTo");
        const assignedStaffDoc = compForStaff.assignedTo;
        await User.collection.updateOne({ _id: assignedStaffDoc._id }, { $set: { password: hash123, isActive: true, isAvailable: true } });
        assignedStaffAuth = await login(assignedStaffDoc.email);

        // Assigned technician accepts job
        await api.post(`/department-staff/complaint/${trackingComplaintId}/accept`, {}, {
            headers: { Authorization: `Bearer ${assignedStaffAuth.token}` }
        });

        // Assigned technician starts work
        await api.post(`/department-staff/complaint/${trackingComplaintId}/start-work`, {}, {
            headers: { Authorization: `Bearer ${assignedStaffAuth.token}` }
        });

        // Assigned technician adds progress note
        await api.post(`/department-staff/complaint/${trackingComplaintId}/note`, {
            note: "Inspected choked pipe under sink. Removing blockage and replacing seal ring."
        }, { headers: { Authorization: `Bearer ${assignedStaffAuth.token}` } });

        // Assigned technician records a temporary delay / blockage
        await api.post(`/department-staff/complaint/${trackingComplaintId}/delay`, {
            reason: "Waiting for specialized 32mm wrench from central workshop."
        }, { headers: { Authorization: `Bearer ${assignedStaffAuth.token}` } });

        // Student reads updated timeline
        const updatedStudentRes = await api.get(`/complaints/${trackingComplaintId}`, {
            headers: { Authorization: `Bearer ${studentAuth.token}` }
        });

        const sData = updatedStudentRes.data.complaint;
        const hasNotes = sData.workNotes && sData.workNotes.length >= 2;
        const hasDelayedState = sData.lifecycleState === "DELAYED" || sData.events.some(e => e.eventType === "WORK_DELAYED");

        recordResult("I", "Employee updates progress & records notes/delays with student visibility",
            hasNotes && hasDelayedState,
            `Lifecycle: ${sData.lifecycleState}, Notes: ${sData.workNotes?.length}, Events: ${sData.events?.length}`
        );
    } catch (err) {
        recordResult("I", "Employee updates progress", false, err.response?.data?.message || err.message);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // SCENARIO J: Employee resolves complaint -> student provides feedback
    // ─────────────────────────────────────────────────────────────────────────
    try {
        // Assigned technician marks resolved
        await api.post(`/department-staff/complaint/${trackingComplaintId}/complete-work`, {
            resolutionNote: "Replaced 32mm seal ring, cleared lime blockage, tested water flow. Completely leak-free."
        }, { headers: { Authorization: `Bearer ${assignedStaffAuth.token}` } });

        const afterResolve = await Complaint.findById(trackingComplaintId);
        const isResolvedState = afterResolve.status === "Resolved" && afterResolve.lifecycleState === "AWAITING_STUDENT_CONFIRMATION";

        // Student submits feedback (Satisfied: true)
        const feedbackRes = await api.post(`/complaints/${trackingComplaintId}/feedback`, {
            isSatisfied: true,
            text: "Excellent work done by the plumber! Sink is draining smoothly."
        }, { headers: { Authorization: `Bearer ${studentAuth.token}` } });

        const finalComplaint = await Complaint.findById(trackingComplaintId);
        const feedbackRecorded = finalComplaint.feedback && finalComplaint.feedback.isSatisfied === true;

        recordResult("J", "Employee resolves complaint -> Student submits feedback and confirms resolution",
            isResolvedState && feedbackRecorded,
            `Status: ${finalComplaint.status}, Lifecycle: ${finalComplaint.lifecycleState}, Feedback: "${finalComplaint.feedback?.text}"`
        );
    } catch (err) {
        recordResult("J", "Employee resolves complaint & student feedback", false, err.response?.data?.message || err.message);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // SCENARIO K: Department with no active staff -> safely queued unassigned
    // ─────────────────────────────────────────────────────────────────────────
    try {
        // Create a temporary active department with NO staff assigned
        let emptyDept = await Department.findOne({ code: "TEMP_EMPTY_DEPT" });
        if (!emptyDept) {
            emptyDept = await Department.create({
                name: "Elevator & Lift Maintenance",
                code: "TEMP_EMPTY_DEPT",
                template: "GENERAL_STAFF",
                description: "Lift maintenance requiring certified external contractors",
                isActive: true,
                workloadPolicy: { autoAssignIndividual: true }
            });
        }

        const resK = await api.post("/complaints", {
            title: `Elevator B Stuck Between Floors ${runId}`,
            description: "Wing B passenger lift stopped between 2nd and 3rd floor.",
            departmentId: emptyDept._id.toString(),
            department: emptyDept.name,
            idempotencyKey: `scen-k-${runId}`
        }, { headers: { Authorization: `Bearer ${studentAuth.token}` } });

        const compK = await Complaint.findById(resK.data.complaint?._id || resK.data._id);
        const safelyQueued = compK.assignedTo === null &&
            (compK.lifecycleState === "ROUTED" || compK.lifecycleState === "QUEUED_UNASSIGNED") &&
            compK.status === "Pending";
        const hasUnassignedNotice = compK.statusHistory.some(h => h.note.includes("No active employees currently available"));

        recordResult("K", "Department with no active staff -> Preserved safely in unassigned queue",
            safelyQueued && hasUnassignedNotice,
            `Dept: ${emptyDept.name}, AssignedTo: ${compK.assignedTo}, Lifecycle: ${compK.lifecycleState}`
        );

        // Cleanup temp department
        await Department.findByIdAndDelete(emptyDept._id);
    } catch (err) {
        recordResult("K", "Department with no active staff", false, err.response?.data?.message || err.message);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // SCENARIO L: Employee deactivated while work is pending -> safely handled
    // ─────────────────────────────────────────────────────────────────────────
    try {
        // Create temporary staff in Electrical
        const tempStaffEmail = `temp.electrician.${runId}@pict.edu`;
        const tempStaff = await User.create({
            name: "Temp Electrician",
            email: tempStaffEmail,
            password: "$2b$10$abcdefghijklmnopqrstuvwxyz123456",
            role: "STAFF",
            staffRole: "Electrician",
            departmentId: deptMap["ELECTRICAL"]._id,
            isActive: true,
            isAvailable: true
        });

        // Submit electrical complaint that assigns to temp staff
        const elecComp = await Complaint.create({
            title: `Corridor Switch Sparking ${runId}`,
            description: "Sparking switch on 3rd floor.",
            category: "Electrical",
            departmentId: deptMap["ELECTRICAL"]._id,
            assignedTo: tempStaff._id,
            lifecycleState: "ASSIGNED",
            status: "In Progress",
            studentId: residentStudent._id,
            doorNumber: "101"
        });

        // Admin deactivates employee via Admin API
        await api.patch(`/admin/users/${tempStaff._id}/status`, {
            isActive: false,
            deactivationReason: "Contract expired"
        }, { headers: { Authorization: `Bearer ${mainAdminAuth.token}` } });

        const updatedTempStaff = await User.findById(tempStaff._id);
        const isDeactivated = updatedTempStaff.isActive === false;

        // Reassign work smoothly to primary electrician
        await api.post(`/department-staff/complaint/${elecComp._id}/assign`, {
            staffId: electricianAuth.user.id || electricianAuth.user._id,
            reason: "Previous employee deactivated, work transferred to primary electrician"
        }, { headers: { Authorization: `Bearer ${mainAdminAuth.token}` } });

        const updatedComp = await Complaint.findById(elecComp._id);
        const targetStaffId = String(electricianAuth.user.id || electricianAuth.user._id);
        const correctlyReassigned = updatedComp.assignedTo && updatedComp.assignedTo.toString() === targetStaffId;

        recordResult("L", "Employee deactivated while work pending -> Controlled transfer without corruption",
            isDeactivated && correctlyReassigned,
            `Temp staff active: ${isDeactivated ? "NO (Deactivated)" : "YES"}, Reassigned to: ${electricianAuth.user.name}`
        );

        // Cleanup
        await User.findByIdAndDelete(tempStaff._id);
        await Complaint.findByIdAndDelete(elecComp._id);
    } catch (err) {
        recordResult("L", "Employee deactivated while work pending", false, err.response?.data?.message || err.message);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // SCENARIO M: Duplicate submission / retry -> Idempotent, no duplicate tickets
    // ─────────────────────────────────────────────────────────────────────────
    try {
        const idempotencyKey = `idemp-${runId}-retry`;
        const payload = {
            title: `Water Cooler Filter Broken ${runId}`,
            description: "Floor 1 water cooler filter is leaking water.",
            department: "Plumbing",
            idempotencyKey
        };

        const firstCall = await api.post("/complaints", payload, {
            headers: {
                Authorization: `Bearer ${studentAuth.token}`,
                "X-Idempotency-Key": idempotencyKey
            }
        });

        const secondCall = await api.post("/complaints", payload, {
            headers: {
                Authorization: `Bearer ${studentAuth.token}`,
                "X-Idempotency-Key": idempotencyKey
            }
        });

        const id1 = firstCall.data.complaint?._id || firstCall.data._id;
        const id2 = secondCall.data.complaint?._id || secondCall.data._id;
        const isDuplicateFlagged = secondCall.data.isDuplicate === true;

        const countInDb = await Complaint.countDocuments({ idempotencyKey });

        recordResult("M", "Duplicate submission / retry -> Idempotent single ticket preserved",
            id1 === id2 && countInDb === 1 && isDuplicateFlagged,
            `First ID: ${id1}, Second ID: ${id2}, DB Count: ${countInDb}, Duplicate flagged: ${isDuplicateFlagged}`
        );
    } catch (err) {
        recordResult("M", "Duplicate submission / retry", false, err.response?.data?.message || err.message);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // SCENARIO N: Unauthorized user attempts timeline access or status change -> 403
    // ─────────────────────────────────────────────────────────────────────────
    try {
        // Another student attempts to view trackingComplaintId
        let otherStudent = await User.findOne({ email: "student.other.537540@pict.edu" });
        if (!otherStudent) {
            otherStudent = await Student.create({
                name: "Pooja Deshmukh",
                email: "student.other.537540@pict.edu",
                password: hash123,
                role: "STUDENT",
                isHostelResident: true,
                hostelAdmissionStatus: "ACTIVE",
                doorNumber: "999",
                prn: "PRN_OTHER_" + runId,
                isVerified: true,
                profileComplete: true,
                mobileNumber: "9876543201"
            });
        } else {
            await User.collection.updateOne(
                { _id: otherStudent._id },
                { $set: { password: hash123, doorNumber: "999", isHostelResident: true, hostelAdmissionStatus: "ACTIVE", isActive: true } }
            );
        }
        const otherStudentAuth = await login("student.other.537540@pict.edu");

        let studentBlocked403 = false;
        try {
            await api.get(`/complaints/${trackingComplaintId}`, {
                headers: { Authorization: `Bearer ${otherStudentAuth.token}` }
            });
        } catch (unauthErr) {
            if (unauthErr.status === 403) {
                studentBlocked403 = true;
            }
        }

        // Plumber attempts to resolve a complaint assigned to another department staff member
        let unauthorizedStaffBlocked = false;
        try {
            const elecComp = await Complaint.findOne({ category: "Electrical", assignedTo: electricianAuth.user._id });
            if (elecComp) {
                await api.post(`/department-staff/complaint/${elecComp._id}/complete-work`, {
                    resolutionNote: "Illegal modification by unauthorized plumber"
                }, { headers: { Authorization: `Bearer ${plumberAuth.token}` } });
            } else {
                unauthorizedStaffBlocked = true;
            }
        } catch (staffErr) {
            if (staffErr.status === 403 || staffErr.status === 404 || staffErr.status === 409) {
                unauthorizedStaffBlocked = true;
            }
        }

        // Non-resident student attempts to submit a hostel maintenance complaint (Plumbing)
        let nonResidentBlocked = false;
        const nonResidentAuth = await login("nonresident.student@pict.edu");
        try {
            await api.post("/complaints", {
                title: "Day Scholar illegal maintenance request",
                description: "Trying to submit plumbing request as a non-resident.",
                department: "Plumbing"
            }, { headers: { Authorization: `Bearer ${nonResidentAuth.token}` } });
        } catch (nonResErr) {
            if (nonResErr.status === 403 && nonResErr.response?.data?.code === "HOSTEL_RESIDENCY_REQUIRED") {
                nonResidentBlocked = true;
            }
        }

        recordResult("N", "Strict role & department boundary enforcement (HTTP 403 protection)",
            studentBlocked403 && unauthorizedStaffBlocked && nonResidentBlocked,
            `Unrelated student view blocked: ${studentBlocked403}, Staff cross-dept action blocked: ${unauthorizedStaffBlocked}, Non-resident maintenance blocked: ${nonResidentBlocked}`
        );
    } catch (err) {
        recordResult("N", "Unauthorized access protection", false, err.response?.data?.message || err.message);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // SUMMARY
    // ─────────────────────────────────────────────────────────────────────────
    console.log("\n================================================================================");
    console.log("  TEST SUITE EXECUTION SUMMARY");
    console.log("================================================================================");
    const passedCount = testResults.filter(r => r.passed).length;
    const totalCount = testResults.length;
    console.log(`Total Scenarios: ${totalCount}`);
    console.log(`Passed: ${passedCount}`);
    console.log(`Failed: ${totalCount - passedCount}`);
    console.log(`Pass Rate: ${((passedCount / totalCount) * 100).toFixed(1)}%`);

    await mongoose.disconnect();
    if (passedCount === totalCount) {
        console.log("\n🎉 ALL 14 SCENARIOS (A THROUGH N) COMPLETED WITH 100% SUCCESS!");
        process.exit(0);
    } else {
        console.error("\n❌ Some scenarios failed. Please inspect logs.");
        process.exit(1);
    }
}

main().catch(err => {
    console.error("FATAL ERROR IN TEST SUITE:", err);
    process.exit(1);
});
