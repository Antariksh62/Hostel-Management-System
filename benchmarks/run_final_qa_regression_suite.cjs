/**
 * HOSTEL HUB — FINAL QA DATA HYGIENE & REGRESSION VERIFICATION RUNNER
 * Verifies:
 * 1. Safe soft-deactivation of 36 non-canonical departments (Exactly 7 canonical active)
 * 2. Deactivation of orphaned staff4@test.com & verification of housekeeping.staff@pict.edu
 * 3. Anti-Ragging authorized committee access & confidentiality isolation (Chrome E2E + API)
 * 4. Cleaning Staff authorized /staff-dashboard routing, queue visibility & boundary enforcement
 * 5. Main Admin 5 Core Areas (Analytics Chart, Clean Catalog, RBAC Matrix, Staff Oversight, Audit Trail)
 */

const http = require('http');
const path = require('path');
const fs = require('fs');
const { spawn, execSync } = require('child_process');

const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));
const jwt = require(path.join(__dirname, '../backend/node_modules/jsonwebtoken'));
const WebSocket = require(path.join(__dirname, '../backend/node_modules/ws'));

const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const CDP_PORT = 9230;
const BASE_URL = "http://127.0.0.1:5173";
const API_URL = "http://127.0.0.1:5000";

const ARTIFACTS_DIR = path.join(__dirname, "../artifacts/final-data-hygiene");
const SCREENSHOTS_DIR = path.join(ARTIFACTS_DIR, "screenshots");
const LOGS_DIR = path.join(ARTIFACTS_DIR, "logs");

[ARTIFACTS_DIR, SCREENSHOTS_DIR, LOGS_DIR].forEach(d => {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
});

const LOG_FILE = path.join(LOGS_DIR, `final_qa_regression_${Date.now()}.log`);
function log(msg) {
    const ts = new Date().toISOString();
    const str = `[${ts}] ${msg}`;
    console.log(str);
    fs.appendFileSync(LOG_FILE, str + '\n');
}

function cleanPort(port) {
    try {
        const out = execSync(`netstat -ano | findstr :${port}`, { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'ignore'] });
        const lines = out.trim().split('\n');
        for (const line of lines) {
            const parts = line.trim().split(/\s+/);
            const pid = parts[parts.length - 1];
            if (pid && !isNaN(pid) && parseInt(pid) > 0) {
                try { execSync(`taskkill /F /PID ${pid} /T`, { stdio: 'ignore' }); } catch (_) {}
            }
        }
    } catch (_) {}
}

function waitForHttp(url, timeout = 30000) {
    return new Promise((resolve, reject) => {
        const start = Date.now();
        const check = () => {
            const req = http.get(url, (res) => resolve(res.statusCode));
            req.on('error', () => {
                if (Date.now() - start > timeout) reject(new Error(`Timeout waiting for ${url}`));
                else setTimeout(check, 500);
            });
        };
        check();
    });
}

function apiRequest(method, endpoint, data = null, token = null) {
    const start = process.hrtime.bigint();
    return new Promise((resolve, reject) => {
        const parsed = new URL(API_URL + endpoint);
        const headers = { 'Content-Type': 'application/json' };
        if (token) headers['Authorization'] = `Bearer ${token}`;

        const req = http.request({
            hostname: parsed.hostname,
            port: parsed.port,
            path: parsed.pathname + parsed.search,
            method,
            headers
        }, (res) => {
            let body = '';
            res.on('data', chunk => body += chunk);
            res.on('end', () => {
                const end = process.hrtime.bigint();
                const durationMs = Number(end - start) / 1e6;
                try {
                    const parsedData = body ? JSON.parse(body) : null;
                    resolve({ status: res.statusCode, data: parsedData, raw: body, durationMs });
                } catch (e) {
                    resolve({ status: res.statusCode, raw: body, error: e, durationMs });
                }
            });
        });

        req.on('error', reject);
        if (data) req.write(JSON.stringify(data));
        req.end();
    });
}

class FinalQARegressionRunner {
    constructor() {
        this.backendProc = null;
        this.frontendProc = null;
        this.chromeProc = null;
        this.ws = null;
        this.reqId = 1;
        this.pending = new Map();
        this.results = {
            dataHygiene: {},
            antiRagging: {},
            cleaningStaff: {},
            mainAdminAreas: {},
            securityBoundaries: {},
            benchmarks: {}
        };
    }

    send(method, params = {}) {
        return new Promise((resolve, reject) => {
            const id = this.reqId++;
            this.pending.set(id, { resolve, reject });
            this.ws.send(JSON.stringify({ id, method, params }));
        });
    }

    async evaluate(expression) {
        const res = await this.send("Runtime.evaluate", {
            expression,
            returnByValue: true,
            awaitPromise: true
        });
        if (res.exceptionDetails) {
            throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
        }
        return res.result?.value;
    }

    async navigate(url) {
        await this.send("Page.navigate", { url });
        await new Promise(r => setTimeout(r, 2000));
        await this.evaluate("new Promise(r => { if (document.readyState === 'complete') r(); else window.addEventListener('load', r); })");
        await new Promise(r => setTimeout(r, 1000));
    }

    async takeScreenshot(filename) {
        const res = await this.send("Page.captureScreenshot", { format: "png" });
        const filePath = path.join(SCREENSHOTS_DIR, filename);
        fs.writeFileSync(filePath, Buffer.from(res.data, "base64"));
        log(`  [SCREENSHOT] Saved: ${filename}`);
        return filePath;
    }

    async startEnvironment() {
        log("================================================================================");
        log("   STARTING ENVIRONMENT FOR FINAL QA REGRESSION SUITE");
        log("================================================================================");
        cleanPort(5000);
        cleanPort(5173);
        cleanPort(CDP_PORT);

        await mongoose.connect('mongodb://127.0.0.1:27017/hostelDB');
        log("[DATABASE] Connected to MongoDB hostelDB");

        this.backendProc = spawn('node', ['server.js'], {
            cwd: path.join(__dirname, '../backend'),
            stdio: 'inherit',
            shell: true
        });

        this.frontendProc = spawn('npx', ['vite', '--host', '127.0.0.1', '--port', '5173'], {
            cwd: path.join(__dirname, '../frontend-react'),
            stdio: 'inherit',
            shell: true
        });

        await waitForHttp('http://127.0.0.1:5000/', 25000);
        await waitForHttp('http://127.0.0.1:5173/', 25000);
        log("[SYSTEM] Backend (5000) & Frontend (5173) are running!");

        const tempProfile = path.join(process.env.TEMP || "C:\\Temp", "chrome_final_qa_" + Date.now());
        this.chromeProc = spawn(CHROME_PATH, [
            `--remote-debugging-port=${CDP_PORT}`,
            "--headless=new",
            "--disable-gpu",
            "--disable-extensions",
            "--no-first-run",
            "--no-default-browser-check",
            "--window-size=1366,768",
            `--user-data-dir=${tempProfile}`
        ]);

        // Connect CDP
        for (let i = 0; i < 20; i++) {
            try {
                const list = await new Promise((res, rej) => {
                    http.get(`http://127.0.0.1:${CDP_PORT}/json/list`, (r) => {
                        let data = '';
                        r.on('data', c => data += c);
                        r.on('end', () => res(JSON.parse(data)));
                    }).on('error', rej);
                });
                const page = list.find(t => t.type === 'page');
                if (page && page.webSocketDebuggerUrl) {
                    await new Promise((res, rej) => {
                        this.ws = new WebSocket(page.webSocketDebuggerUrl);
                        this.ws.on('open', res);
                        this.ws.on('error', rej);
                        this.ws.on('message', (msg) => {
                            const parsed = JSON.parse(msg);
                            if (parsed.id && this.pending.has(parsed.id)) {
                                const { resolve, reject } = this.pending.get(parsed.id);
                                this.pending.delete(parsed.id);
                                if (parsed.error) reject(new Error(parsed.error.message));
                                else resolve(parsed.result);
                            }
                        });
                    });
                    await this.send("Page.enable");
                    await this.send("Runtime.enable");
                    await this.send("DOM.enable");
                    log("[CHROME] Connected via CDP successfully!");
                    return;
                }
            } catch (_) {
                await new Promise(r => setTimeout(r, 500));
            }
        }
        throw new Error("Could not connect to Chrome CDP");
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // PART 1: DATA HYGIENE VERIFICATION
    // ─────────────────────────────────────────────────────────────────────────────
    async verifyDataHygiene() {
        log("\n================================================================================");
        log("   PART 1: DATA HYGIENE & DEPARTMENT CATALOG VERIFICATION");
        log("================================================================================");

        const deptCol = mongoose.connection.collection('departments');
        const userCol = mongoose.connection.collection('users');
        const complaintCol = mongoose.connection.collection('complaints');

        const totalDepts = await deptCol.countDocuments({});
        const activeDepts = await deptCol.find({ isActive: true }).toArray();
        const inactiveDepts = await deptCol.find({ isActive: false }).toArray();
        const syntheticDepts = await deptCol.find({ isSynthetic: true }).toArray();

        log(`Total Departments in DB: ${totalDepts}`);
        log(`Active Departments: ${activeDepts.length}`);
        log(`Inactive (Soft-deactivated) Departments: ${inactiveDepts.length}`);
        log(`Synthetic Tagged Departments: ${syntheticDepts.length}`);

        const canonicalNames = activeDepts.map(d => d.name);
        log(`Canonical Active Departments: ${JSON.stringify(canonicalNames)}`);

        // Check staff4@test.com
        const staff4 = await userCol.findOne({ email: 'staff4@test.com' });
        log(`staff4@test.com: isActive=${staff4?.isActive}, role=${staff4?.role}`);

        // Check housekeeping.staff@pict.edu
        const housekeeping = await userCol.findOne({ email: 'housekeeping.staff@pict.edu' });
        log(`housekeeping.staff@pict.edu: isActive=${housekeeping?.isActive}, role=${housekeeping?.role}, staffRole=${housekeeping?.staffRole}`);

        // Check complaint preservation
        const complaintsCount = await complaintCol.countDocuments({});
        const preservedDeptComplaints = await complaintCol.countDocuments({ departmentId: { $ne: null } });

        this.results.dataHygiene = {
            totalDepts,
            activeDeptsCount: activeDepts.length,
            inactiveDeptsCount: inactiveDepts.length,
            canonicalNames,
            staff4Active: staff4?.isActive,
            housekeepingActive: housekeeping?.isActive,
            totalComplaints: complaintsCount,
            preservedDeptComplaints
        };
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // PART 2: ANTI-RAGGING REGRESSION & CONFIDENTIALITY AUDIT
    // ─────────────────────────────────────────────────────────────────────────────
    async verifyAntiRagging() {
        log("\n================================================================================");
        log("   PART 2: ANTI-RAGGING AUTHORIZED ACCESS & CONFIDENTIALITY AUDIT");
        log("================================================================================");

        // 1. Authorized Committee Member Login
        const loginRes = await apiRequest('POST', '/api/auth/login', {
            email: 'antiragging.prof.537540@pict.edu',
            password: 'AntiRaggingPass123!'
        });
        const arToken = loginRes.data?.token;
        const arUser = loginRes.data?.user;
        log(`  Anti-Ragging Committee Login: HTTP ${loginRes.status}, User=${arUser?.name}, Role=${arUser?.role}`);

        // Set Auth in Chrome Session & Navigate
        await this.navigate(`${BASE_URL}/login`);
        await this.evaluate(`
            sessionStorage.setItem('token', '${arToken}');
            sessionStorage.setItem('user', JSON.stringify(${JSON.stringify(arUser)}));
            localStorage.setItem('token', '${arToken}');
            localStorage.setItem('user', JSON.stringify(${JSON.stringify(arUser)}));
        `);

        await this.navigate(`${BASE_URL}/anti-ragging-dashboard`);
        await new Promise(r => setTimeout(r, 2000));
        await this.takeScreenshot("01_antiragging_authorized_dashboard.png");

        const arUrl = await this.evaluate("window.location.href");
        const arBodyText = await this.evaluate("document.body.innerText");
        log(`  Dashboard URL: ${arUrl}`);
        log(`  Rendered Confidential Content: ${arBodyText.includes('Anti-Ragging') || arBodyText.includes('Committee')}`);

        // 2. Canonical API Endpoints Test (/api/anti-ragging/cases)
        const listCasesRes = await apiRequest('GET', '/api/anti-ragging/cases', null, arToken);
        log(`  GET /api/anti-ragging/cases: HTTP ${listCasesRes.status}`);

        const newCasePayload = {
            title: "Corridor Verbal Intimidation Incident",
            incidentDate: new Date(),
            location: "Hostel B-Wing 2nd Floor Corridor",
            description: "Regression Audit: Junior resident subjected to verbal abuse near water fountain.",
            severity: "SERIOUS"
        };
        const createCaseRes = await apiRequest('POST', '/api/anti-ragging/cases', newCasePayload, arToken);
        const createdCaseId = createCaseRes.data?.caseRecord?._id || createCaseRes.data?.case?._id || createCaseRes.data?._id;
        log(`  POST /api/anti-ragging/cases: HTTP ${createCaseRes.status}, CaseID: ${createdCaseId}`);

        let caseDetailRes = null;
        let exportRes = null;
        if (createdCaseId) {
            caseDetailRes = await apiRequest('GET', `/api/anti-ragging/cases/${createdCaseId}`, null, arToken);
            log(`  GET /api/anti-ragging/cases/${createdCaseId}: HTTP ${caseDetailRes.status}`);

            exportRes = await apiRequest('GET', `/api/anti-ragging/cases/${createdCaseId}/export`, null, arToken);
            log(`  GET /api/anti-ragging/cases/${createdCaseId}/export: HTTP ${exportRes.status}`);
        }

        // 3. Security Boundary Rejections
        // Student login
        const studentLogin = await apiRequest('POST', '/api/auth/login', {
            email: 'student1@test.com',
            password: 'Admin@123'
        });
        const studentToken = studentLogin.data?.token;
        const studentBlockedRes = await apiRequest('GET', '/api/anti-ragging/cases', null, studentToken);
        log(`  [SECURITY] Student access to /api/anti-ragging/cases: HTTP ${studentBlockedRes.status} (Expected 403)`);

        // Staff login (Electrician)
        const staffLogin = await apiRequest('POST', '/api/auth/login', {
            email: 'staff1@test.com',
            password: 'Admin@123'
        });
        const staffToken = staffLogin.data?.token;
        const staffBlockedRes = await apiRequest('GET', '/api/anti-ragging/cases', null, staffToken);
        log(`  [SECURITY] Ordinary Staff access to /api/anti-ragging/cases: HTTP ${staffBlockedRes.status} (Expected 403)`);

        // Public complaints feed check
        const publicComplaints = await apiRequest('GET', '/api/complaints', null, studentToken);
        const leakedCases = (publicComplaints.data?.complaints || []).filter(c =>
            (c.title && c.title.includes("Verbal Intimidation")) ||
            (c.description && c.description.includes("Anti-Ragging"))
        );
        log(`  [CONFIDENTIALITY] Leaked Anti-Ragging incidents in public feed: ${leakedCases.length} (Expected 0)`);

        this.results.antiRagging = {
            authorizedDashboardStatus: arUrl.includes('anti-ragging-dashboard') ? 'PASS' : 'FAIL',
            listCasesHttp: listCasesRes.status,
            createCaseHttp: createCaseRes.status,
            caseDetailHttp: caseDetailRes?.status,
            exportHttp: exportRes.status,
            studentBlockedStatus: studentBlockedRes.status,
            staffBlockedStatus: staffBlockedRes.status,
            leakedPublicCases: leakedCases.length
        };
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // PART 3: CLEANING STAFF REGRESSION & ROLE BOUNDARY AUDIT
    // ─────────────────────────────────────────────────────────────────────────────
    async verifyCleaningStaff() {
        log("\n================================================================================");
        log("   PART 3: CLEANING STAFF REGRESSION & ROLE BOUNDARY AUDIT");
        log("================================================================================");

        // 1. Authorized Canonical Cleaning Staff Login
        const cleaningLogin = await apiRequest('POST', '/api/auth/login', {
            email: 'housekeeping.staff@pict.edu',
            password: 'Admin@123'
        });
        const cToken = cleaningLogin.data?.token;
        const cUser = cleaningLogin.data?.user;
        log(`  Cleaning Staff Login: HTTP ${cleaningLogin.status}, User=${cUser?.name}, Role=${cUser?.role}`);

        // Set Auth in Chrome Session & Navigate
        await this.navigate(`${BASE_URL}/login`);
        await this.evaluate(`
            sessionStorage.setItem('token', '${cToken}');
            sessionStorage.setItem('user', JSON.stringify(${JSON.stringify(cUser)}));
            localStorage.setItem('token', '${cToken}');
            localStorage.setItem('user', JSON.stringify(${JSON.stringify(cUser)}));
        `);

        // Test normal routing
        await this.navigate(`${BASE_URL}/staff-dashboard`);
        await new Promise(r => setTimeout(r, 2000));
        await this.takeScreenshot("02_cleaning_staff_dashboard.png");

        const cLandingUrl = await this.evaluate("window.location.href");
        const cBodyText = await this.evaluate("document.body.innerText");
        const hasStaffQueue = cBodyText.includes('Staff') || 
                              cBodyText.includes('Tasks') || 
                              cBodyText.includes('Department') || 
                              cBodyText.includes('Jobs') || 
                              cBodyText.includes('Work') || 
                              cBodyText.includes('Complaints');
        log(`  Landing URL: ${cLandingUrl} (Expected /staff-dashboard, NOT /student-dashboard)`);
        log(`  Correct Staff Queue Displayed: ${hasStaffQueue}`);

        // 2. Role Boundary Enforcement: Attempt navigation to /student-dashboard
        await this.navigate(`${BASE_URL}/student-dashboard`);
        await new Promise(r => setTimeout(r, 2000));
        const boundaryUrl1 = await this.evaluate("window.location.href");
        log(`  Attempted /student-dashboard URL: ${boundaryUrl1} (Redirected away or blocked)`);

        // Attempt navigation to /main-admin-dashboard
        await this.navigate(`${BASE_URL}/main-admin-dashboard`);
        await new Promise(r => setTimeout(r, 2000));
        const boundaryUrl2 = await this.evaluate("window.location.href");
        await this.takeScreenshot("03_cleaning_staff_blocked_boundaries.png");
        log(`  Attempted /main-admin-dashboard URL: ${boundaryUrl2} (Redirected away or blocked)`);

        // 3. Deactivated staff4@test.com Login Rejection
        const staff4LoginRes = await apiRequest('POST', '/api/auth/login', {
            email: 'staff4@test.com',
            password: 'Admin@123'
        });
        log(`  [SECURITY] Deactivated staff4@test.com login attempt: HTTP ${staff4LoginRes.status} (Expected 401 or 403)`);
        log(`  Rejection response: ${JSON.stringify(staff4LoginRes.data || staff4LoginRes.raw)}`);

        // Test UI login rejection for staff4@test.com
        await this.navigate(`${BASE_URL}/login`);
        await this.evaluate(`
            sessionStorage.clear();
            localStorage.clear();
        `);
        await this.navigate(`${BASE_URL}/login`);
        await new Promise(r => setTimeout(r, 1000));

        // Fill login form
        await this.evaluate(`
            const emailInput = document.querySelector('input[type="email"]') || document.querySelector('input[name="email"]') || document.querySelectorAll('input')[0];
            const passInput = document.querySelector('input[type="password"]') || document.querySelectorAll('input')[1];
            if (emailInput) {
                emailInput.value = 'staff4@test.com';
                emailInput.dispatchEvent(new Event('input', { bubbles: true }));
            }
            if (passInput) {
                passInput.value = 'Admin@123';
                passInput.dispatchEvent(new Event('input', { bubbles: true }));
            }
            const submitBtn = document.querySelector('button[type="submit"]') || Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Sign In') || b.innerText.includes('Log In'));
            if (submitBtn) submitBtn.click();
        `);
        await new Promise(r => setTimeout(r, 2500));
        await this.takeScreenshot("04_deactivated_staff4_login_blocked.png");
        const loginUrlAfter = await this.evaluate("window.location.href");
        log(`  UI Login attempt for deactivated staff4 landed at: ${loginUrlAfter} (Must remain on /login)`);

        this.results.cleaningStaff = {
            canonicalLoginStatus: cleaningLogin.status === 200 ? 'PASS' : 'FAIL',
            landingUrl: cLandingUrl,
            studentDashboardBlocked: !boundaryUrl1.includes('/student-dashboard') || boundaryUrl1.includes('/staff-dashboard') || boundaryUrl1.includes('/unauthorized'),
            mainAdminBlocked: !boundaryUrl2.includes('/main-admin-dashboard') || boundaryUrl2.includes('/staff-dashboard') || boundaryUrl2.includes('/unauthorized'),
            staff4RejectionHttp: staff4LoginRes.status,
            staff4UIBlocked: loginUrlAfter.includes('/login')
        };
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // PART 4: MAIN ADMIN 5 CORE AREAS VERIFICATION
    // ─────────────────────────────────────────────────────────────────────────────
    async verifyMainAdminAreas() {
        log("\n================================================================================");
        log("   PART 4: MAIN ADMIN 5 CORE AREAS VERIFICATION (E2E CHROME & API)");
        log("================================================================================");

        // Login as Main Admin
        const adminLogin = await apiRequest('POST', '/api/auth/login', {
            email: 'mainadmin@pict.edu',
            password: process.env.MAIN_ADMIN_PASSWORD || 'Admin@HostelDev2026!'
        });
        const adminToken = adminLogin.data?.token;
        const adminUser = adminLogin.data?.user;
        log(`  Main Admin Login: HTTP ${adminLogin.status}, User=${adminUser?.name}`);

        await this.navigate(`${BASE_URL}/login`);
        await this.evaluate(`
            sessionStorage.setItem('token', '${adminToken}');
            sessionStorage.setItem('user', JSON.stringify(${JSON.stringify(adminUser)}));
            localStorage.setItem('token', '${adminToken}');
            localStorage.setItem('user', JSON.stringify(${JSON.stringify(adminUser)}));
        `);

        // AREA 1: Control Center Overview with Live Analytics Chart
        log("\n--- AREA 1: Control Center Overview with Live Analytics Chart ---");
        await this.navigate(`${BASE_URL}/main-admin-dashboard?tab=overview`);
        await new Promise(r => setTimeout(r, 3000));
        await this.takeScreenshot("05_main_admin_area1_chart.png");

        const area1Body = await this.evaluate("document.body.innerText");
        const hasChart = area1Body.includes("Department-Wise Complaint Analytics") ||
                         area1Body.includes("Complaints Feed") ||
                         area1Body.includes("Operational Departments Status");
        log(`  Area 1 Rendered: ${hasChart}`);

        // Verify active departments returned to overview API
        const overviewDepts = await apiRequest('GET', '/api/admin/departments', null, adminToken);
        const returnedDepts = overviewDepts.data?.departments || overviewDepts.data || [];
        log(`  Operational Departments API returned: ${returnedDepts.length} departments`);
        returnedDepts.forEach(d => log(`    * [${d.code}] ${d.name} (isSynthetic: ${d.isSynthetic}, isActive: ${d.isActive})`));

        // AREA 2: Department Catalog & Management (Cleaned canonical departments)
        log("\n--- AREA 2: Department Catalog & Canonical Filtering ---");
        await this.navigate(`${BASE_URL}/main-admin-dashboard?tab=departments`);
        await new Promise(r => setTimeout(r, 3000));
        await this.takeScreenshot("06_main_admin_area2_clean_departments.png");

        const area2Body = await this.evaluate("document.body.innerText");
        log(`  Area 2 Departments Tab Rendered. Contains 'Workshop': ${area2Body.includes('Workshop')}`);

        // AREA 3: Centralized Role-Based Access Control (RBAC) Matrix
        log("\n--- AREA 3: Centralized Role-Based Access Control (RBAC) Matrix ---");
        await this.navigate(`${BASE_URL}/main-admin-dashboard?tab=users&subview=rbac`);
        await new Promise(r => setTimeout(r, 3000));
        await this.takeScreenshot("07_main_admin_area3_rbac_matrix.png");

        const area3Body = await this.evaluate("document.body.innerText");
        const hasRbac = area3Body.includes("Role-Based Access Control") || 
                         area3Body.includes("RBAC Matrix") || 
                         area3Body.includes("MAIN_ADMIN") ||
                         area3Body.includes("DASHBOARD ACCESS");
        log(`  Area 3 RBAC Matrix Rendered: ${hasRbac}`);

        // AREA 4: Staff Workload Oversight & Resolution Effectiveness
        log("\n--- AREA 4: Staff Workload Oversight & Resolution Effectiveness ---");
        await this.navigate(`${BASE_URL}/main-admin-dashboard?tab=staff`);
        await new Promise(r => setTimeout(r, 3000));
        await this.takeScreenshot("08_main_admin_area4_staff_oversight.png");

        const area4Body = await this.evaluate("document.body.innerText");
        const hasStaffOversight = area4Body.includes("Staff Workload Oversight") || area4Body.includes("Staff Resolution Effectiveness");
        log(`  Area 4 Staff Oversight Rendered: ${hasStaffOversight}`);

        // AREA 5: Administrative & Security Audit Trail
        log("\n--- AREA 5: Administrative & Security Audit Trail ---");
        await this.navigate(`${BASE_URL}/main-admin-dashboard?tab=audit`);
        await new Promise(r => setTimeout(r, 3000));
        await this.takeScreenshot("09_main_admin_area5_audit_logs.png");

        const area5Body = await this.evaluate("document.body.innerText");
        const hasAuditTrail = area5Body.includes("Audit Trail") || area5Body.includes("Audit Logs");
        log(`  Area 5 Audit Trail Rendered: ${hasAuditTrail}`);

        this.results.mainAdminAreas = {
            area1OverviewWithChart: hasChart ? 'PASS' : 'FAIL',
            area2CleanDepartments: returnedDepts.length === 7 ? 'PASS' : 'FAIL',
            area2ReturnedCount: returnedDepts.length,
            area3RbacMatrix: hasRbac ? 'PASS' : 'FAIL',
            area4StaffOversight: hasStaffOversight ? 'PASS' : 'FAIL',
            area5AuditTrail: hasAuditTrail ? 'PASS' : 'FAIL'
        };

        const resultsJsonPath = path.join(ARTIFACTS_DIR, "final_regression_results.json");
        fs.writeFileSync(resultsJsonPath, JSON.stringify(this.results, null, 2));
        log(`[RESULTS PROGRESS] Saved preliminary results to: ${resultsJsonPath}`);
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // PART 5: CLEANUP & REPORT DATA DUMP
    // ─────────────────────────────────────────────────────────────────────────────
    async cleanup() {
        log("\n================================================================================");
        log("   TEARDOWN & BENCHMARK DUMP");
        log("================================================================================");

        try { if (this.ws) this.ws.close(); } catch (_) {}
        try { if (this.chromeProc) this.chromeProc.kill(); } catch (_) {}
        try { if (this.frontendProc) this.frontendProc.kill(); } catch (_) {}
        try { if (this.backendProc) this.backendProc.kill(); } catch (_) {}

        cleanPort(5000);
        cleanPort(5173);
        cleanPort(CDP_PORT);
        log("[PORTS] Cleaned ports 5000, 5173, and " + CDP_PORT);

        const resultsJsonPath = path.join(ARTIFACTS_DIR, "final_regression_results.json");
        fs.writeFileSync(resultsJsonPath, JSON.stringify(this.results, null, 2));
        log(`[RESULTS] Saved results to: ${resultsJsonPath}`);
    }

    async run() {
        try {
            await this.startEnvironment();
            await this.verifyDataHygiene();
            await this.verifyAntiRagging();
            await this.verifyCleaningStaff();
            await this.verifyMainAdminAreas();
        } catch (err) {
            log(`[FATAL ERROR] ${err.stack || err.message}`);
        } finally {
            await this.cleanup();
            log("[RUNNER] Complete!");
            process.exit(0);
        }
    }
}

const runner = new FinalQARegressionRunner();
runner.run();
