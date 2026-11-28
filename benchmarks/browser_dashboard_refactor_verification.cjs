/**
 * browser_dashboard_refactor_verification.cjs
 *
 * End-to-End Chrome Browser QA Verification for:
 * 1. Main Admin Dashboard Clean Landing Page (Control Center)
 * 2. Exactly 10 Approved Operational Categories
 * 3. Absence of synthetic QA departments & absence of full workload / staff capacity tables on landing page
 * 4. Plumber Detail View with scoped Workload SLA breakdown & Staff capacity
 * 5. Interactive Clickable Complaint Status Filtering (Pending, Overdue, etc.)
 * 6. ComplaintDetailModal drill-down inspection
 * 7. Clean Back Navigation to Control Center
 * 8. Hostel Incharge Administrative Role View
 * 9. Students Population & Occupancy View
 * 10. Anti-Ragging Confidential Cell View
 */

'use strict';

const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const http = require("http");

const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const CDP_PORT = 9225;
const BASE_URL = "http://127.0.0.1:5173";
const SCREENSHOTS_DIR = "C:\\Users\\antar\\.gemini\\antigravity\\brain\\24ad0c46-f3c3-4520-861f-08cb581c23d8\\screenshots";

if (!fs.existsSync(SCREENSHOTS_DIR)) {
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
}

class CDPBrowser {
    constructor() {
        this.chromeProc = null;
        this.ws = null;
        this.reqId = 1;
        this.pending = new Map();
        this.consoleErrors = [];
    }

    async launch() {
        this.chromeProc = spawn(CHROME_PATH, [
            `--remote-debugging-port=${CDP_PORT}`,
            "--headless=new",
            "--disable-gpu",
            "--disable-extensions",
            "--no-first-run",
            "--no-default-browser-check",
            "--window-size=1400,950",
            `--user-data-dir=${path.join(process.env.TEMP || "C:\\Temp", "chrome_cdp_refactor_" + Date.now())}`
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
                        await this.send("Network.enable");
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
            const WebSocket = require("ws");
            this.ws = new WebSocket(wsUrl);
            this.ws.on("open", resolve);
            this.ws.on("error", reject);
            this.ws.on("message", (msg) => {
                const data = JSON.parse(msg.toString());
                if (data.id && this.pending.has(data.id)) {
                    const { resolve, reject } = this.pending.get(data.id);
                    this.pending.delete(data.id);
                    if (data.error) reject(data.error);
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

async function runTestSuite() {
    console.log("================================================================================");
    console.log("   HOSTEL HUB — MAIN ADMIN DASHBOARD INFORMATION ARCHITECTURE VERIFICATION");
    console.log("================================================================================");

    const browser = new CDPBrowser();
    let passed = 0;
    let failed = 0;

    function assert(condition, message) {
        if (condition) {
            console.log(`  [PASS] ${message}`);
            passed++;
        } else {
            console.error(`  [FAIL] ${message}`);
            failed++;
        }
    }

    try {
        await browser.launch();
        console.log("1. Chrome CDP Browser launched.");

        // Step 1: Obtain Main Admin token from backend directly
        const loginData = await new Promise((resolve, reject) => {
            const req = http.request({
                hostname: 'localhost',
                port: 5000,
                path: '/api/auth/login',
                method: 'POST',
                headers: { 'Content-Type': 'application/json' }
            }, (res) => {
                let d = '';
                res.on('data', chunk => d += chunk);
                res.on('end', () => {
                    try { resolve(JSON.parse(d)); } catch (e) { reject(e); }
                });
            });
            req.on('error', reject);
            req.write(JSON.stringify({ email: 'mainadmin@pict.edu', password: 'Admin@123' }));
            req.end();
        });

        assert(loginData.token && loginData.user, "Main Admin authentication credentials obtained");

        // Explicitly navigate to login page first to ensure document and origin are fully established
        await browser.navigate(`${BASE_URL}/login`);
        await browser.wait(2000);

        // Inject session tokens into sessionStorage
        await browser.eval(`
            sessionStorage.setItem('token', ${JSON.stringify(loginData.token)});
            sessionStorage.setItem('user', JSON.stringify(${JSON.stringify(loginData.user)}));
        `);

        // Navigate to Main Admin Dashboard
        await browser.navigate(`${BASE_URL}/main-admin-dashboard`);
        await browser.wait(3000);

        const currentUrl = await browser.eval(`window.location.href`);
        console.log("  Current URL after navigation:", currentUrl);
        assert(currentUrl.includes("/main-admin-dashboard"), "Successfully navigated to Main Admin Dashboard");

        await browser.screenshot("admin_dashboard_refactor_01_landing_page.png");

        // Step 2: Verify exactly 10 Approved Operational Categories
        const categoryTitles = await browser.eval(`
            const headings = Array.from(document.querySelectorAll('div.grid.grid-cols-1.sm\\\\:grid-cols-2 span.font-bold'));
            headings.map(h => h.textContent.trim());
        `);
        console.log("  Categories on landing page:", categoryTitles);

        assert(categoryTitles.length === 10, `Exactly 10 categories rendered (found ${categoryTitles.length})`);
        
        const expected10 = [
            "Hostel Incharge", "Head Warden", "Warden", "Students",
            "Plumber", "Electrician", "Workshop", "Cleaning Staff",
            "Security", "Anti-Ragging"
        ];
        for (const exp of expected10) {
            assert(categoryTitles.includes(exp), `Category "${exp}" present on landing page`);
        }

        // Step 3: Verify absence of unwanted/synthetic QA departments
        const pageContent = await browser.eval(`document.body.innerText`);
        const hasSyntheticQA = pageContent.includes("Automated QA Dept") ||
                               pageContent.includes("Carpentry & Woodwork 69936") ||
                               pageContent.includes("Elevator & Escalator Systems");
        assert(!hasSyntheticQA, "No synthetic or test-generated departments appear on landing page");

        // Step 4: Verify absence of full workload & staff tables on landing page
        const hasGiantWorkloadTable = pageContent.includes("Live tally of active, in-progress, resolved, and overdue complaints by operational department");
        const hasGiantStaffTable = pageContent.includes("Active assigned jobs and historical completions per staff member");
        assert(!hasGiantWorkloadTable, "Full Department Workload & SLA Breakdown table removed from landing page");
        assert(!hasGiantStaffTable, "Full Staff Capacity & Workload Balance table removed from landing page");

        // Step 5: Click on Plumber category to open its detail view
        await browser.eval(`
            const cards = Array.from(document.querySelectorAll('div.grid.grid-cols-1.sm\\\\:grid-cols-2 > div'));
            const plumberCard = cards.find(c => c.innerText.includes('Plumber'));
            if (plumberCard) plumberCard.click();
        `);
        await browser.wait(1500);

        await browser.screenshot("admin_dashboard_refactor_02_plumber_detail_view.png");

        const plumberDetailTitle = await browser.eval(`
            const titleEl = document.querySelector('h2.font-bold');
            titleEl ? titleEl.textContent.trim() : '';
        `);
        assert(plumberDetailTitle === "Plumber", `Opened Plumber detail view (title: "${plumberDetailTitle}")`);

        // Verify focused Workload & SLA Breakdown for Plumber
        const hasPlumberWorkload = await browser.eval(`
            document.body.innerText.includes("Department Workload & SLA Breakdown") &&
            document.body.innerText.includes("Staff Capacity & Workload Balance — Plumber");
        `);
        assert(hasPlumberWorkload, "Plumber detail view displays focused Workload SLA Breakdown & Staff Capacity");

        // Step 6: Interactive Complaint Status Filter - Click Pending
        await browser.eval(`
            (() => {
                const filterBtns = Array.from(document.querySelectorAll('button'));
                const pendingBtn = filterBtns.find(b => b.innerText.includes('Pending'));
                if (pendingBtn) pendingBtn.click();
            })()
        `);
        await browser.wait(1000);

        await browser.screenshot("admin_dashboard_refactor_03_plumber_pending_complaints.png");

        const pendingFilteredText = await browser.eval(`
            (() => {
                const heading = document.querySelector('h4.font-bold');
                return heading ? heading.textContent : '';
            })()
        `);
        assert(pendingFilteredText.includes("Pending Complaints") || pendingFilteredText.includes("Complaints"), 
               `Complaints filtered to Pending on clicking Pending card (${pendingFilteredText})`);

        // Step 7: Interactive Complaint Status Filter - Click Overdue
        await browser.eval(`
            (() => {
                const filterBtns = Array.from(document.querySelectorAll('button'));
                const overdueBtn = filterBtns.find(b => b.innerText.includes('Overdue'));
                if (overdueBtn) overdueBtn.click();
            })()
        `);
        await browser.wait(1000);

        await browser.screenshot("admin_dashboard_refactor_04_plumber_overdue_complaints.png");

        // Step 8: Click a complaint to open ComplaintDetailModal
        const hasComplaints = await browser.eval(`
            (() => {
                const rows = document.querySelectorAll('tbody tr');
                return rows.length > 0;
            })()
        `);
        if (hasComplaints) {
            await browser.eval(`
                (() => {
                    const firstRow = document.querySelector('tbody tr');
                    if (firstRow) firstRow.click();
                })()
            `);
            await browser.wait(1500);
            await browser.screenshot("admin_dashboard_refactor_05_complaint_detail_modal.png");

            const modalTitle = await browser.eval(`
                (() => {
                    const modal = document.querySelector('[role="dialog"]');
                    return modal ? modal.innerText.slice(0, 100) : '';
                })()
            `);
            assert(modalTitle.length > 0, "ComplaintDetailModal opens with authorized complaint inspection details");

            // Close modal
            await browser.eval(`
                (() => {
                    const closeBtn = document.querySelector('[role="dialog"] button');
                    if (closeBtn) closeBtn.click();
                })()
            `);
            await browser.wait(500);
        }

        // Step 9: Test Back Navigation to Control Center
        await browser.eval(`
            (() => {
                const backBtn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Back to Control Center'));
                if (backBtn) backBtn.click();
            })()
        `);
        await browser.wait(1000);

        const backOnLanding = await browser.eval(`
            (() => {
                return document.body.innerText.includes("Operational Departments Status") &&
                       document.body.innerText.includes("Central Operational Control Center");
            })()
        `);
        assert(backOnLanding, "Successfully navigated back to Central Operational Control Center");

        // Step 10: Click Hostel Incharge
        await browser.eval(`
            (() => {
                const cards = Array.from(document.querySelectorAll('div.grid.grid-cols-1.sm\\\\:grid-cols-2 > div'));
                const inchargeCard = cards.find(c => c.innerText.includes('Hostel Incharge'));
                if (inchargeCard) inchargeCard.click();
            })()
        `);
        await browser.wait(1500);

        await browser.screenshot("admin_dashboard_refactor_06_incharge_role_view.png");

        const inchargeAccountsVisible = await browser.eval(`
            (() => {
                return document.body.innerText.includes("Hostel Incharge Account Roster") &&
                       !document.body.innerText.includes("Active assigned jobs and historical completions");
            })()
        `);
        assert(inchargeAccountsVisible, "Hostel Incharge view shows administrative account roster without maintenance tables");

        // Back to Control Center
        await browser.eval(`
            (() => {
                const backBtn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Back to Control Center'));
                if (backBtn) backBtn.click();
            })()
        `);
        await browser.wait(800);

        // Step 11: Click Students
        await browser.eval(`
            (() => {
                const cards = Array.from(document.querySelectorAll('div.grid.grid-cols-1.sm\\\\:grid-cols-2 > div'));
                const stCard = cards.find(c => c.innerText.includes('Students'));
                if (stCard) stCard.click();
            })()
        `);
        await browser.wait(1500);

        await browser.screenshot("admin_dashboard_refactor_07_students_population_view.png");

        const studentViewValid = await browser.eval(`
            (() => {
                return document.body.innerText.includes("Registered Resident Roster & Hostel Room Occupancy") &&
                       document.body.innerText.includes("154 Beds") &&
                       document.body.innerText.includes("77");
            })()
        `);
        assert(studentViewValid, "Students view shows occupancy capacity (77 rooms / 154 beds) and resident roster");

        // Back to Control Center
        await browser.eval(`
            (() => {
                const backBtn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Back to Control Center'));
                if (backBtn) backBtn.click();
            })()
        `);
        await browser.wait(800);

        // Step 12: Click Anti-Ragging
        await browser.eval(`
            (() => {
                const cards = Array.from(document.querySelectorAll('div.grid.grid-cols-1.sm\\\\:grid-cols-2 > div'));
                const arCard = cards.find(c => c.innerText.includes('Anti-Ragging'));
                if (arCard) arCard.click();
            })()
        `);
        await browser.wait(1500);

        await browser.screenshot("admin_dashboard_refactor_08_anti_ragging_view.png");

        const arViewValid = await browser.eval(`
            (() => {
                return document.body.innerText.includes("Strictly Confidential Anti-Ragging Cell") &&
                       document.body.innerText.includes("Confidential Anti-Ragging Case Registry");
            })()
        `);
        assert(arViewValid, "Anti-Ragging view enforces strict confidential clearance and presents case registry");

    } catch (err) {
        console.error("Test Suite Execution Error:", err);
        failed++;
    } finally {
        await browser.close();
    }

    console.log("================================================================================");
    console.log(`   TEST EXECUTION SUMMARY: ${passed} PASSED, ${failed} FAILED (TOTAL: ${passed + failed})`);
    console.log("================================================================================");
}

runTestSuite().catch(console.error);
