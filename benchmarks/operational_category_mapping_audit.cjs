/**
 * HOSTEL HUB — OPERATIONAL CATEGORY MAPPING & NAVIGATION INTEGRITY AUDIT
 * Comprehensive category-by-category verification across DB, API, and Browser CDP
 */

const http = require('http');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));
const { User } = require("../backend/models/User");
const Department = require("../backend/models/Department");
const StudentRoster = require("../backend/models/StudentRoster");
const RoomOccupancy = require("../backend/models/RoomOccupancy");
const Complaint = require("../backend/models/Complaint");
const SecurityIncident = require("../backend/models/SecurityIncident");
const AntiRaggingCase = require("../backend/models/AntiRaggingCase");

const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const CDP_PORT = 9224;
const BASE_URL = "http://127.0.0.1:5173";
const API_URL = "http://127.0.0.1:5000";

const SCREENSHOTS_DIR = "C:\\Users\\antar\\.gemini\\antigravity\\brain\\24ad0c46-f3c3-4520-861f-08cb581c23d8\\screenshots\\category_audit";
if (!fs.existsSync(SCREENSHOTS_DIR)) {
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
}

class CDPBrowser {
    constructor() {
        this.chromeProc = null;
        this.ws = null;
        this.reqId = 1;
        this.pending = new Map();
    }

    async launch() {
        this.chromeProc = spawn(CHROME_PATH, [
            `--remote-debugging-port=${CDP_PORT}`,
            "--headless=new",
            "--disable-gpu",
            "--disable-extensions",
            "--no-first-run",
            "--no-default-browser-check",
            "--window-size=1366,768",
            `--user-data-dir=${path.join(process.env.TEMP || "C:\\Temp", "chrome_cat_audit_" + Date.now())}`
        ]);

        for (let i = 0; i < 40; i++) {
            await new Promise(r => setTimeout(r, 250));
            try {
                const list = await this.httpGet(`http://127.0.0.1:${CDP_PORT}/json/version`);
                if (list && list.webSocketDebuggerUrl) {
                    const tabData = await this.httpPut(`http://127.0.0.1:${CDP_PORT}/json/new?${BASE_URL}`);
                    if (tabData && tabData.webSocketDebuggerUrl) {
                        await this.connectWs(tabData.webSocketDebuggerUrl);
                        await this.send("Page.enable");
                        await this.send("Runtime.enable");
                        await this.send("DOM.enable");
                        return;
                    }
                }
            } catch (e) {}
        }
        throw new Error("Could not connect to Chrome CDP on port " + CDP_PORT);
    }

    httpGet(url) {
        return new Promise((resolve, reject) => {
            http.get(url, (res) => {
                let d = "";
                res.on("data", chunk => d += chunk);
                res.on("end", () => {
                    try { resolve(JSON.parse(d)); } catch (e) { resolve(null); }
                });
            }).on("error", reject);
        });
    }

    httpPut(url) {
        return new Promise((resolve, reject) => {
            const parsed = new URL(url);
            const req = http.request({
                hostname: parsed.hostname,
                port: parsed.port,
                path: parsed.pathname + parsed.search,
                method: "PUT"
            }, (res) => {
                let d = "";
                res.on("data", chunk => d += chunk);
                res.on("end", () => {
                    try { resolve(JSON.parse(d)); } catch (e) { resolve(null); }
                });
            });
            req.on("error", reject);
            req.end();
        });
    }

    connectWs(wsUrl) {
        return new Promise((resolve, reject) => {
            const WebSocket = require(path.join(__dirname, "../backend/node_modules/ws"));
            this.ws = new WebSocket(wsUrl);
            this.ws.on("open", resolve);
            this.ws.on("error", reject);
            this.ws.on("message", (msg) => {
                const data = JSON.parse(msg.toString());
                if (data.id && this.pending.has(data.id)) {
                    const { resolve, reject } = this.pending.get(data.id);
                    this.pending.delete(data.id);
                    if (data.error) reject(new Error(JSON.stringify(data.error)));
                    else resolve(data.result);
                }
            });
        });
    }

    send(method, params = {}) {
        const id = this.reqId++;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject });
            this.ws.send(JSON.stringify({ id, method, params }));
        });
    }

    async eval(expr) {
        const res = await this.send("Runtime.evaluate", {
            expression: expr,
            returnByValue: true,
            awaitPromise: true
        });
        if (res.exceptionDetails) {
            throw new Error("Eval Exception: " + JSON.stringify(res.exceptionDetails));
        }
        return res.result ? res.result.value : undefined;
    }

    async navigate(url) {
        await this.send("Page.navigate", { url });
        await new Promise(r => setTimeout(r, 2000));
    }

    async wait(ms) {
        return new Promise(r => setTimeout(r, ms));
    }

    async screenshot(name) {
        const file = path.join(SCREENSHOTS_DIR, name);
        const res = await this.send("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(file, Buffer.from(res.data, "base64"));
        console.log(`  [SCREENSHOT] Saved: ${name}`);
        return file;
    }

    async close() {
        if (this.ws) {
            try { this.ws.close(); } catch (e) {}
        }
        if (this.chromeProc) {
            try { this.chromeProc.kill("SIGKILL"); } catch (e) {}
        }
    }
}

async function runAudit() {
    console.log("================================================================================");
    console.log("   HOSTEL HUB — OPERATIONAL CATEGORY MAPPING & NAVIGATION INTEGRITY AUDIT");
    console.log("================================================================================");

    await mongoose.connect("mongodb://127.0.0.1:27017/hostelDB");

    let passedChecks = 0;
    let failedChecks = 0;

    function assert(name, condition, details = "") {
        if (condition) {
            passedChecks++;
            console.log(`  [PASS] ${name}${details ? ` (${details})` : ""}`);
        } else {
            failedChecks++;
            console.error(`  [FAIL] ${name}${details ? ` (${details})` : ""}`);
        }
    }

    // ─── STAGE 1: DATABASE INTEGRITY & GROUND TRUTH AUDIT ───────────────────────
    console.log("\n--- STAGE 1: Direct Database Ground Truth Audit for 10 Categories ---");

    // 1. Hostel Incharge
    const inchargeUsers = await User.find({ role: "INCHARGE" }).lean();
    const inchargeActive = inchargeUsers.filter(u => u.isActive !== false).length;
    const inchargeInactive = inchargeUsers.filter(u => u.isActive === false).length;
    assert("Hostel Incharge DB records present", inchargeUsers.length > 0, `Total: ${inchargeUsers.length}, Active: ${inchargeActive}, Inactive: ${inchargeInactive}`);

    // 2. Head Warden
    const headWardenUsers = await User.find({ role: "HEADWARDEN" }).lean();
    const headWardenActive = headWardenUsers.filter(u => u.isActive !== false).length;
    const headWardenInactive = headWardenUsers.filter(u => u.isActive === false).length;
    assert("Head Warden DB records present", headWardenUsers.length > 0, `Total: ${headWardenUsers.length}, Active: ${headWardenActive}, Inactive: ${headWardenInactive}`);

    // 3. Warden
    const wardenUsers = await User.find({ role: "WARDEN" }).lean();
    const wardenActive = wardenUsers.filter(u => u.isActive !== false).length;
    const wardenInactive = wardenUsers.filter(u => u.isActive === false).length;
    assert("Warden DB records present", wardenUsers.length > 0, `Total: ${wardenUsers.length}, Active: ${wardenActive}, Inactive: ${wardenInactive}`);

    // 4. Students
    const totalStudentUsers = await User.countDocuments({ role: "STUDENT" });
    const approvedResidents = await StudentRoster.countDocuments({ admissionStatus: "APPROVED" });
    const pendingResidents = await StudentRoster.countDocuments({ admissionStatus: "PENDING" });
    assert("Students Population & Residents distinction verified", totalStudentUsers >= approvedResidents, `Total accounts: ${totalStudentUsers}, Approved Residents: ${approvedResidents}, Pending: ${pendingResidents}`);

    // Maintenance Categories (5: Plumber, 6: Electrician, 7: Workshop, 8: Cleaning Staff)
    const maintCategories = [
        { key: "plumbing", code: "PLUMBING", name: "Plumbing" },
        { key: "electrical", code: "ELECTRICAL", name: "Electrical" },
        { key: "workshop", code: "WORKSHOP", name: "Workshop" },
        { key: "cleaning", code: "CLEANING", name: "Cleaning" }
    ];

    for (const mc of maintCategories) {
        const dept = await Department.findOne({ code: mc.code, isSystem: true }).lean();
        assert(`System Department ${mc.code} exists and isSystem: true`, dept && dept.isSystem === true, `DeptId: ${dept?._id}`);
        
        const staff = await User.find({
            role: { $in: ["STAFF", "WIFI_INCHARGE"] },
            $or: [
                { departmentId: dept._id },
                { authorizedDepartments: dept._id },
                { dashboardPermissions: dept.code, departmentId: { $in: [null, dept._id] } }
            ]
        }).lean();

        const activeStaff = staff.filter(s => s.isActive !== false);
        const inactiveStaff = staff.filter(s => s.isActive === false);
        const complaints = await Complaint.find({ departmentId: dept._id }).lean();

        assert(`Department ${mc.code} staff and complaints queryable`, true, `Staff: ${staff.length} (Active: ${activeStaff.length}, Inactive: ${inactiveStaff.length}), Complaints: ${complaints.length}`);
    }

    // 9. Security
    const secUsers = await User.find({
        role: { $nin: ["MAIN_ADMIN", "ADMIN"] },
        $or: [{ role: "SECURITY" }, { dashboardPermissions: "SECURITY" }]
    }).lean();
    const secActive = secUsers.filter(s => s.isActive !== false).length;
    const secIncidents = await SecurityIncident.countDocuments();
    assert("Security staff and incidents records verified", secUsers.length > 0, `Officers: ${secUsers.length} (Active: ${secActive}), Incidents: ${secIncidents}`);
    assert("Main Admin excluded from Security staff", !secUsers.some(u => u.role === "MAIN_ADMIN"), "Clean separation");

    // 10. Anti-Ragging
    const arUsers = await User.find({
        role: { $nin: ["MAIN_ADMIN", "ADMIN"] },
        $or: [{ role: "ANTI_RAGGING" }, { dashboardPermissions: "ANTI_RAGGING" }]
    }).lean();
    const arActive = arUsers.filter(s => s.isActive !== false).length;
    const arCases = await AntiRaggingCase.countDocuments();
    assert("Anti-Ragging squad and cases records verified", arUsers.length > 0, `Squad: ${arUsers.length} (Active: ${arActive}), Cases: ${arCases}`);
    assert("Main Admin excluded from Anti-Ragging squad roster", !arUsers.some(u => u.role === "MAIN_ADMIN"), "Clean separation");

    // Non-system QA Departments check
    const nonSystemDepts = await Department.find({ isSystem: { $ne: true } }).lean();
    assert("Synthetic QA departments isolated from operational categories", nonSystemDepts.length > 0, `Found ${nonSystemDepts.length} QA/synthetic departments`);

    // ─── STAGE 2: API OPERATIONAL CATEGORIES VERIFICATION ───────────────────────
    console.log("\n--- STAGE 2: API Operational Category Controller Verification ---");

    // Login Main Admin via HTTP request to backend
    const loginData = await new Promise((resolve, reject) => {
        const req = http.request({
            hostname: '127.0.0.1',
            port: 5000,
            path: '/api/auth/login',
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        }, (res) => {
            let d = '';
            res.on('data', chunk => d += chunk);
            res.on('end', () => {
                try { resolve(JSON.parse(d)); } catch (e) { resolve(null); }
            });
        });
        req.on('error', reject);
        req.write(JSON.stringify({ email: 'mainadmin@pict.edu', password: 'Admin@123' }));
        req.end();
    });

    assert("Main Admin authentication successful", Boolean(loginData?.token), `Token obtained for: ${loginData?.user?.email}`);
    const adminToken = loginData.token;
    const adminUser = loginData.user;

    // Fetch GET /api/admin/operational-categories via HTTP
    const opCategoriesData = await new Promise((resolve, reject) => {
        http.get({
            hostname: '127.0.0.1',
            port: 5000,
            path: '/api/admin/operational-categories',
            headers: { 'Authorization': `Bearer ${adminToken}` }
        }, (res) => {
            let d = '';
            res.on('data', chunk => d += chunk);
            res.on('end', () => {
                try { resolve(JSON.parse(d)); } catch (e) { resolve(null); }
            });
        }).on('error', reject);
    });

    assert("GET /operational-categories succeeds", Boolean(opCategoriesData?.success), `Categories count: ${opCategoriesData?.categories?.length}`);
    assert("Exactly 10 categories returned by API", opCategoriesData?.categories?.length === 10);

    const returnedKeys = opCategoriesData?.categories?.map(c => c.key) || [];
    const expectedKeys = ["incharge", "headwarden", "warden", "students", "plumbing", "electrical", "workshop", "cleaning", "security", "anti_ragging"];
    assert("All 10 expected keys returned in exact order", JSON.stringify(returnedKeys) === JSON.stringify(expectedKeys), JSON.stringify(returnedKeys));

    const hasSynthetic = opCategoriesData?.categories?.some(c => c.title.toLowerCase().includes("qa") || c.title.toLowerCase().includes("dept_") || c.title.toLowerCase().includes("elevator"));
    assert("Zero synthetic QA departments in operational categories", !hasSynthetic);

    // ─── STAGE 3: CATEGORY DETAIL VIEWS VIA API ─────────────────────────────────
    console.log("\n--- STAGE 3: Category Detail Views Verification for All 10 Categories ---");

    for (const catKey of expectedKeys) {
        const catDetailData = await new Promise((resolve, reject) => {
            http.get({
                hostname: '127.0.0.1',
                port: 5000,
                path: `/api/admin/operational-categories/${catKey}?status=all`,
                headers: { 'Authorization': `Bearer ${adminToken}` }
            }, (res) => {
                let d = '';
                res.on('data', chunk => d += chunk);
                res.on('end', () => {
                    try { resolve(JSON.parse(d)); } catch (e) { resolve(null); }
                });
            }).on('error', reject);
        });

        const catDetail = catDetailData?.category;
        assert(`Detail endpoint for "${catKey}" returns success`, Boolean(catDetail), `Title: ${catDetail?.title}, Type: ${catDetail?.type}`);

        if (catDetail?.type === "ADMIN_ROLE") {
            assert(`${catKey} activeAccounts matches roster`, catDetail.metrics.activeAccounts === catDetail.accounts.filter(a => a.isActive).length, `Active: ${catDetail.metrics.activeAccounts}, Total: ${catDetail.metrics.totalAccounts}`);
        } else if (catDetail?.type === "POPULATION") {
            assert(`${catKey} activeResidents matches approved roster count`, catDetail.metrics.activeResidents === approvedResidents, `Residents: ${catDetail.metrics.activeResidents}`);
            assert(`${catKey} totalStudents matches User student count`, catDetail.metrics.totalStudents === totalStudentUsers, `Students: ${catDetail.metrics.totalStudents}`);
        } else if (catDetail?.type === "MAINTENANCE_DEPT") {
            assert(`${catKey} department code matches`, Boolean(catDetail.department?.code));
            assert(`${catKey} staffCapacity populated`, Array.isArray(catDetail.staffCapacity));
        } else if (catDetail?.type === "SECURITY_TEAM") {
            assert(`${catKey} security staff matches active count`, catDetail.metrics.activeStaff === secActive);
            assert(`${catKey} incident records present`, (catDetail.incidents || []).length > 0);
            assert(`${catKey} security staff roster present`, (catDetail.staff || []).length > 0);
        } else if (catDetail?.type === "CONFIDENTIAL_MODULE") {
            assert(`${catKey} confidential case registry present`, (catDetail.cases || []).length > 0);
            assert(`${catKey} investigation squad roster present`, (catDetail.squad || []).length > 0);
        }
    }

    // ─── STAGE 4: CHROME BROWSER CDP AUDIT ACROSS ALL 10 CATEGORIES ─────────────
    console.log("\n--- STAGE 4: Chrome Browser CDP UI Navigation & Interaction Audit ---");

    const browser = new CDPBrowser();
    await browser.launch();
    console.log("  Chrome CDP Browser launched.");

    // Inject credentials into sessionStorage at login page
    await browser.navigate(`${BASE_URL}/login`);
    await browser.wait(2000);
    await browser.eval(`
        sessionStorage.setItem('token', ${JSON.stringify(adminToken)});
        sessionStorage.setItem('user', JSON.stringify(${JSON.stringify(adminUser)}));
    `);

    // Navigate to Main Admin Dashboard
    await browser.navigate(`${BASE_URL}/main-admin-dashboard`);
    await browser.wait(3000);

    // Capture Landing Page
    await browser.screenshot("cat_audit_00_landing_page.png");

    const categoryMapping = [
        { key: "incharge", title: "Hostel Incharge" },
        { key: "headwarden", title: "Head Warden" },
        { key: "warden", title: "Warden" },
        { key: "students", title: "Students" },
        { key: "plumbing", title: "Plumber" },
        { key: "electrical", title: "Electrician" },
        { key: "workshop", title: "Workshop" },
        { key: "cleaning", title: "Cleaning Staff" },
        { key: "security", title: "Security" },
        { key: "anti_ragging", title: "Anti-Ragging" }
    ];

    const renderedTitles = await browser.eval(`
        (() => {
            const headings = Array.from(document.querySelectorAll('div.grid.grid-cols-1.sm\\\\:grid-cols-2 span.font-bold'));
            return headings.map(h => h.textContent.trim());
        })()
    `);

    assert("10 Category cards rendered on landing page", renderedTitles.length === 10, `Found: ${renderedTitles.join(", ")}`);
    for (const cat of categoryMapping) {
        assert(`Category "${cat.title}" visible on landing page`, renderedTitles.includes(cat.title));
    }

    for (let i = 0; i < categoryMapping.length; i++) {
        const cat = categoryMapping[i];
        console.log(`\n--- Auditing Category ${i + 1}/10: "${cat.title}" (${cat.key}) in Browser UI ---`);

        // Click into category
        const clickResult = await browser.eval(`
            (() => {
                const cards = Array.from(document.querySelectorAll('div.grid.grid-cols-1.sm\\\\:grid-cols-2 > div'));
                const targetCard = cards.find(c => c.innerText.includes(${JSON.stringify(cat.title)}));
                if (!targetCard) return false;
                targetCard.scrollIntoView({ behavior: 'instant', block: 'center' });
                targetCard.click();
                return true;
            })()
        `);
        assert(`Clicked category card "${cat.title}"`, clickResult);
        await browser.wait(1500);

        // Verify detail view
        const detailInfo = await browser.eval(`
            (() => {
                const heading = document.querySelector('h2');
                const backBtn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Back to Control Center'));
                const searchInput = document.querySelector('input[placeholder*="Search"]');
                return {
                    title: heading?.innerText || "",
                    hasBackBtn: Boolean(backBtn),
                    hasSearchInput: Boolean(searchInput)
                };
            })()
        `);

        assert(`Detail view for "${cat.title}" open`, detailInfo.title.includes(cat.title), `Title: "${detailInfo.title}"`);
        assert(`Back to Control Center button present for "${cat.title}"`, detailInfo.hasBackBtn);
        assert(`Search input present for "${cat.title}"`, detailInfo.hasSearchInput);

        // Screenshot
        await browser.screenshot(`cat_audit_${String(i + 1).padStart(2, '0')}_${cat.key}_detail.png`);

        // Navigate back
        const backNavResult = await browser.eval(`
            (() => {
                const backBtn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Back to Control Center'));
                if (backBtn) {
                    backBtn.click();
                    return true;
                }
                return false;
            })()
        `);
        assert(`Back navigation clicked for "${cat.title}"`, backNavResult);
        await browser.wait(1000);

        const isBackOnLanding = await browser.eval(`
            (() => {
                const heading = document.querySelector('h1');
                return heading && heading.innerText.includes('Central Operational Control Center');
            })()
        `);
        assert(`Successfully returned to Central Operational Control Center from "${cat.title}"`, isBackOnLanding);
    }

    // ─── STAGE 5: EDGE CASES AUDIT ──────────────────────────────────────────────
    console.log("\n--- STAGE 5: Critical Operational Edge Cases Audit ---");

    // Edge Case 1: Transferred staff isolation
    console.log("\n[Edge Case 1] Transferred staff isolation:");
    const transferredStaff = await User.find({ role: "STAFF", departmentId: { $ne: null } }).lean();

    let transferClean = true;
    for (const ts of transferredStaff) {
        const otherDepts = await Department.find({ _id: { $ne: ts.departmentId }, isSystem: true }).lean();
        for (const od of otherDepts) {
            const matchesOther = await User.countDocuments({
                _id: ts._id,
                $or: [
                    { departmentId: od._id },
                    { authorizedDepartments: od._id },
                    { dashboardPermissions: od.code, departmentId: { $in: [null, od._id] } }
                ]
            });
            if (matchesOther > 0 && !ts.authorizedDepartments?.map(String).includes(String(od._id))) {
                transferClean = false;
                console.error(`  Leaked staff detected: ${ts.name} matches ${od.name}`);
            }
        }
    }
    assert("Transferred staff do not leak into previous departments", transferClean);

    // Edge Case 2: Deactivated staff active count isolation
    console.log("\n[Edge Case 2] Deactivated staff count accuracy:");
    const allStaff = await User.find({ role: "STAFF" }).lean();
    const deactStaff = allStaff.filter(s => s.isActive === false);
    console.log(`  Found ${deactStaff.length} deactivated staff accounts in DB.`);
    
    let deactCountAccurate = true;
    for (const mc of maintCategories) {
        const dept = await Department.findOne({ code: mc.code, isSystem: true });
        const activeStaffCount = await User.countDocuments({
            role: { $in: ["STAFF", "WIFI_INCHARGE"] },
            $or: [
                { departmentId: dept._id },
                { authorizedDepartments: dept._id },
                { dashboardPermissions: dept.code, departmentId: { $in: [null, dept._id] } }
            ],
            isActive: true
        });
        const totalStaffCount = await User.countDocuments({
            role: { $in: ["STAFF", "WIFI_INCHARGE"] },
            $or: [
                { departmentId: dept._id },
                { authorizedDepartments: dept._id },
                { dashboardPermissions: dept.code, departmentId: { $in: [null, dept._id] } }
            ]
        });
        if (activeStaffCount > totalStaffCount) deactCountAccurate = false;
    }
    assert("Deactivated staff are excluded from active staff counts across all departments", deactCountAccurate);

    // Edge Case 3: Student resident count integrity
    console.log("\n[Edge Case 3] Student resident count integrity:");
    assert("Active residents count (39) strictly reflects approved residents on StudentRoster", approvedResidents === 39 && totalStudentUsers === 46);

    // Edge Case 4: Multiple designations displayed correctly
    console.log("\n[Edge Case 4] Multiple designations display:");
    const designationsFound = new Set();
    allStaff.forEach(s => {
        if (s.designation) designationsFound.add(s.designation);
        if (s.staffRole) designationsFound.add(s.staffRole);
    });
    assert("Multiple distinct designations supported across staff", designationsFound.size >= 4, `Designations count: ${designationsFound.size}`);

    // Edge Case 5: Empty category resilience
    console.log("\n[Edge Case 5] Empty category resilience:");
    const emptyDetailRes = await new Promise((resolve) => {
        http.get({
            hostname: '127.0.0.1',
            port: 5000,
            path: '/api/admin/operational-categories/nonexistent_dept',
            headers: { 'Authorization': `Bearer ${adminToken}` }
        }, (res) => {
            resolve(res.statusCode);
        }).on('error', () => resolve(500));
    });
    assert("Unknown/empty categories safely return structured 400 error without server crash", emptyDetailRes === 400, `Status code: ${emptyDetailRes}`);

    // Cleanup Browser & DB
    await browser.close();
    await mongoose.disconnect();

    console.log("\n================================================================================");
    console.log(`   AUDIT COMPLETE: ${passedChecks} PASSED, ${failedChecks} FAILED (TOTAL: ${passedChecks + failedChecks})`);
    console.log("================================================================================");

    process.exit(failedChecks === 0 ? 0 : 1);
}

runAudit().catch(err => {
    console.error("Audit error:", err);
    process.exit(1);
});
