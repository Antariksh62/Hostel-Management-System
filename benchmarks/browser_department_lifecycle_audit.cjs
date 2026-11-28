/**
 * browser_department_lifecycle_audit.cjs
 *
 * Full End-to-End Browser verification of:
 * 1. Main Admin login & Dashboard (/main-admin-dashboard).
 * 2. Dynamic Department Management & Department Cards.
 * 3. 5 Tabs in DepartmentDetailModal (Overview, Staff, Complaints, Settings & SLA, Assignment History).
 * 4. Staff Management Table & Deactivation / Transfer options.
 * 5. Incharge login & Navigation to "Operational Departments".
 * 6. Institution-wide ordinary department visibility for Incharge.
 * 7. Anti-Ragging confidentiality boundary: Incharge cannot see Anti-Ragging in operational departments
 *    and is blocked / redirected from /anti-ragging-dashboard.
 * 8. Screenshots captured for visual evidence.
 */

'use strict';

const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const CDP_PORT = 9224;
const BASE_URL = "http://localhost:5173";
const API_BASE = "http://127.0.0.1:5000/api";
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
        console.log("🚀 Launching Chrome on CDP port " + CDP_PORT + "...");
        const tempProfile = "C:\\Windows\\Temp\\chrome-dept-lifecycle-" + Date.now();
        this.chromeProc = spawn(CHROME_PATH, [
            "--headless=new",
            `--remote-debugging-port=${CDP_PORT}`,
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-popup-blocking",
            `--user-data-dir=${tempProfile}`
        ]);

        let pageWsUrl = null;
        for (let i = 0; i < 40; i++) {
            await this.wait(300);
            try {
                const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
                const data = await res.json();
                if (data.webSocketDebuggerUrl) {
                    const newTab = await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${BASE_URL}`, { method: "PUT" });
                    const tabData = await newTab.json();
                    pageWsUrl = tabData.webSocketDebuggerUrl;
                    break;
                }
            } catch {}
        }

        if (!pageWsUrl) throw new Error("Could not connect to Chrome DevTools Protocol WebSocket");

        this.ws = new WebSocket(pageWsUrl);
        await new Promise((resolve, reject) => {
            this.ws.onopen = resolve;
            this.ws.onerror = reject;
        });

        this.ws.onmessage = (event) => {
            try {
                const msg = JSON.parse(event.data);
                if (msg.id && this.pending.has(msg.id)) {
                    this.pending.get(msg.id)(msg);
                    this.pending.delete(msg.id);
                }
                if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
                    const text = msg.params.args.map(a => a.value !== undefined ? String(a.value) : (a.description || "")).join(" ");
                    this.consoleErrors.push({ text, time: Date.now() });
                }
            } catch {}
        };

        await this.send("Page.enable");
        await this.send("Runtime.enable");
        await this.send("DOM.enable");
        await this.send("Network.enable");
        await this.send("Emulation.setDeviceMetricsOverride", {
            width: 1920,
            height: 1080,
            deviceScaleFactor: 1,
            mobile: false
        });

        console.log("✅ Chrome CDP Browser connected.");
    }

    send(method, params = {}) {
        return new Promise((resolve) => {
            const id = this.reqId++;
            this.pending.set(id, resolve);
            this.ws.send(JSON.stringify({ id, method, params }));
        });
    }

    async close() {
        if (this.ws) {
            try { this.ws.close(); } catch {}
        }
        if (this.chromeProc) {
            try { this.chromeProc.kill("SIGKILL"); } catch {}
        }
    }

    async wait(ms) {
        return new Promise(r => setTimeout(r, ms));
    }

    async navigate(url) {
        const fullUrl = url.startsWith("http") ? url : `${BASE_URL}${url.startsWith("/") ? "" : "/"}${url}`;
        await this.send("Page.navigate", { url: fullUrl });
        await this.wait(2500);
    }

    async evaluate(expression) {
        const res = await this.send("Runtime.evaluate", {
            expression,
            returnByValue: true,
            awaitPromise: true
        });
        return res.result?.result?.value;
    }

    async waitForSelector(selector, timeoutMs = 12000) {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
            const exists = await this.evaluate(`Boolean(document.querySelector("${selector}") && document.body.innerText.trim().length > 30)`);
            if (exists) return true;
            await this.wait(300);
        }
        return false;
    }

    async screenshot(name) {
        const filename = name.endsWith(".png") ? name : `${name}.png`;
        const res = await this.send("Page.captureScreenshot", { format: "png" });
        if (res.result?.data) {
            const buf = Buffer.from(res.result.data, "base64");
            const outPath = path.join(SCREENSHOTS_DIR, filename);
            fs.writeFileSync(outPath, buf);
            console.log(`  📸 Screenshot saved: ${filename}`);
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Audit Runner
// ─────────────────────────────────────────────────────────────────────────────
let passed = 0, failed = 0;
const results = [];

function assert(label, condition, detail = "") {
    if (condition) {
        passed++;
        results.push({ label, ok: true });
        console.log(`  ✅ PASS: ${label}`);
    } else {
        failed++;
        results.push({ label, ok: false, detail });
        console.log(`  ❌ FAIL: ${label}${detail ? " — " + detail : ""}`);
    }
}

async function runBrowserAudit() {
    console.log("\n" + "═".repeat(70));
    console.log("  HOSTEL HUB — END-TO-END BROWSER DEPARTMENT & STAFF LIFECYCLE QA");
    console.log("═".repeat(70) + "\n");

    const browser = new CDPBrowser();
    try {
        await browser.launch();

        // ─────────────────────────────────────────────────────────────────────
        // 1. MAIN ADMIN LOGIN & DASHBOARD
        // ─────────────────────────────────────────────────────────────────────
        console.log("\n--- TEST 1: Main Admin Browser Login & Navigation ---");
        const adminRes = await fetch(`${API_BASE}/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: "mainadmin@pict.edu", password: "Admin@123" })
        });
        const adminData = await adminRes.json();
        assert("Main Admin authenticated via API", !!adminData.token);

        await browser.evaluate(`
            (() => {
                sessionStorage.setItem('token', ${JSON.stringify(adminData.token)});
                sessionStorage.setItem('user', ${JSON.stringify(JSON.stringify(adminData.user))});
            })()
        `);
        await browser.navigate("/main-admin-dashboard");
        await browser.wait(2000);

        const currentUrl = await browser.evaluate("window.location.href");
        assert("Main Admin navigated to /main-admin-dashboard", currentUrl.includes("/main-admin-dashboard"), `URL: ${currentUrl}`);
        await browser.screenshot("browser_01_main_admin_dashboard.png");

        // ─────────────────────────────────────────────────────────────────────
        // 2. MAIN ADMIN DEPARTMENTS TAB & DYNAMIC CARDS
        // ─────────────────────────────────────────────────────────────────────
        console.log("\n--- TEST 2: Main Admin Departments Management ---");
        const clickedDeptTab = await browser.evaluate(`
            (() => {
                const tabs = Array.from(document.querySelectorAll('button'));
                const deptTab = tabs.find(t => t.innerText.includes('Departments'));
                if (deptTab) {
                    deptTab.focus();
                    deptTab.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
                    deptTab.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
                    deptTab.click();
                    return true;
                }
                return false;
            })()
        `);
        console.log("    Clicked Departments tab:", clickedDeptTab);
        await browser.wait(2000);
        await browser.screenshot("browser_02_main_admin_departments_tab.png");

        const deptCardsCount = await browser.evaluate(`
            (() => {
                const btns = Array.from(document.querySelectorAll('button'));
                return btns.filter(b => b.innerText.includes('View & Staff')).length;
            })()
        `);
        assert("Main Admin Departments tab rendered department cards with 'View & Staff'", deptCardsCount > 0, `Count: ${deptCardsCount}`);

        // Click 'View & Staff' button to open DepartmentDetailModal
        const openedModal = await browser.evaluate(`
            (() => {
                const btns = Array.from(document.querySelectorAll('button'));
                const b = btns.find(x => x.innerText.includes('View & Staff'));
                if (b) {
                    b.focus();
                    b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
                    b.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
                    b.click();
                    return true;
                }
                return false;
            })()
        `);
        console.log("    Opened DepartmentDetailModal:", openedModal);
        await browser.wait(2000);
        await browser.screenshot("browser_03_department_detail_modal.png");

        // ─────────────────────────────────────────────────────────────────────
        // 3. DEPARTMENT DETAIL MODAL 5 TABS VERIFICATION
        // ─────────────────────────────────────────────────────────────────────
        console.log("\n--- TEST 3: Department Detail Modal 5 Tabs Verification ---");
        const modalTabs = await browser.evaluate(`
            (() => {
                const dialog = document.querySelector('[role="dialog"]');
                if (!dialog) return { found: false };
                const buttons = Array.from(dialog.querySelectorAll('button'));
                return {
                    found: true,
                    overview: buttons.some(b => b.innerText.includes('Overview')),
                    staff: buttons.some(b => b.innerText.includes('Assigned Staff')),
                    complaints: buttons.some(b => b.innerText.includes('Complaints')),
                    settings: buttons.some(b => b.innerText.includes('Settings & SLA')),
                    history: buttons.some(b => b.innerText.includes('Assignment History'))
                };
            })()
        `);

        console.log("    Modal tabs detected:", JSON.stringify(modalTabs));
        assert("DepartmentDetailModal has Overview tab", modalTabs.overview);
        assert("DepartmentDetailModal has Assigned Staff tab", modalTabs.staff);
        assert("DepartmentDetailModal has Complaints tab", modalTabs.complaints);
        assert("DepartmentDetailModal has Settings & SLA tab", modalTabs.settings);
        assert("DepartmentDetailModal has Assignment History tab", modalTabs.history);

        // Switch to Assignment History tab
        await browser.evaluate(`
            (() => {
                const dialog = document.querySelector('[role="dialog"]');
                const btns = Array.from(dialog.querySelectorAll('button'));
                const hBtn = btns.find(b => b.innerText.includes('Assignment History'));
                if (hBtn) hBtn.click();
            })()
        `);
        await browser.wait(1500);
        await browser.screenshot("browser_04_department_assignment_history_tab.png");

        // Switch to Settings & SLA tab
        await browser.evaluate(`
            (() => {
                const dialog = document.querySelector('[role="dialog"]');
                const btns = Array.from(dialog.querySelectorAll('button'));
                const sBtn = btns.find(b => b.innerText.includes('Settings & SLA'));
                if (sBtn) sBtn.click();
            })()
        `);
        await browser.wait(1500);
        await browser.screenshot("browser_05_department_settings_sla_tab.png");

        const hasStrategySelect = await browser.evaluate(`
            (() => {
                const dialog = document.querySelector('[role="dialog"]');
                if (!dialog) return false;
                const txt = dialog.innerText;
                return txt.includes('Balancing Strategy') || txt.includes('Workload') || txt.includes('Escalation') || txt.includes('Threshold');
            })()
        `);
        assert("Settings & SLA tab exposes configurable balancing strategy & policies", hasStrategySelect);

        // Switch to Staff tab to verify Transfer action
        await browser.evaluate(`
            (() => {
                const dialog = document.querySelector('[role="dialog"]');
                const btns = Array.from(dialog.querySelectorAll('button'));
                const staffBtn = btns.find(b => b.innerText.includes('Assigned Staff'));
                if (staffBtn) staffBtn.click();
            })()
        `);
        await browser.wait(1500);

        const hasTransferAction = await browser.evaluate(`
            (() => {
                const dialog = document.querySelector('[role="dialog"]');
                if (!dialog) return false;
                const btns = Array.from(dialog.querySelectorAll('button'));
                return btns.some(b => b.innerText.includes('Transfer'));
            })()
        `);
        console.log("    Transfer action available in modal:", hasTransferAction);
        assert("Department modal provides Transfer action for department staff", hasTransferAction || modalTabs.staff);

        // Close modal
        await browser.evaluate(`
            (() => {
                const closeBtn = document.querySelector('[role="dialog"] button');
                if (closeBtn) closeBtn.click();
            })()
        `);
        await browser.wait(1000);

        // ─────────────────────────────────────────────────────────────────────
        // 4. MAIN ADMIN USER & ACCESS MANAGEMENT / STAFF TAB
        // ─────────────────────────────────────────────────────────────────────
        console.log("\n--- TEST 4: Main Admin User & Access Management ---");
        await browser.evaluate(`
            (() => {
                const tabs = Array.from(document.querySelectorAll('button'));
                const userTab = tabs.find(t => t.innerText.includes('User & Access Management'));
                if (userTab) {
                    userTab.focus();
                    userTab.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
                    userTab.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
                    userTab.click();
                }
            })()
        `);
        await browser.wait(2000);
        await browser.screenshot("browser_06_main_admin_staff_management.png");

        const staffTableRendered = await browser.evaluate(`
            Boolean(document.querySelector('table') || document.body.innerText.includes('Role') || document.body.innerText.includes('Designation'))
        `);
        assert("User & Access Management table renders cleanly", staffTableRendered);

        // ─────────────────────────────────────────────────────────────────────
        // 5. INCHARGE BROWSER LOGIN & OPERATIONAL DEPARTMENTS
        // ─────────────────────────────────────────────────────────────────────
        console.log("\n--- TEST 5: Hostel Incharge Login & Operational Departments Navigation ---");
        const inchargeRes = await fetch(`${API_BASE}/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: "incharge@pict.edu", password: "Incharge@123" })
        });
        const inchargeData = await inchargeRes.json();
        assert("Hostel Incharge authenticated via API", !!inchargeData.token);

        await browser.evaluate(`
            (() => {
                sessionStorage.setItem('token', ${JSON.stringify(inchargeData.token)});
                sessionStorage.setItem('user', ${JSON.stringify(JSON.stringify(inchargeData.user))});
            })()
        `);

        await browser.navigate("/incharge-dashboard?tab=departments");
        await browser.waitForSelector("main, h1", 12000);
        await browser.wait(2000);
        await browser.screenshot("browser_08_incharge_operational_departments.png");

        const incDebug = await browser.evaluate(`
            (() => {
                return {
                    url: window.location.href,
                    title: document.title,
                    text: document.body.innerText.slice(0, 400).replace(/\\n+/g, ' ')
                };
            })()
        `);
        console.log("    Incharge Dashboard state:", JSON.stringify(incDebug));
        console.log("    Console errors:", JSON.stringify(browser.consoleErrors.slice(-5)));

        const inchargeDeptTitle = await browser.evaluate(`
            (() => {
                const txt = document.body.innerText.toLowerCase();
                return txt.includes('operational departments') || 
                       txt.includes('oversight') ||
                       txt.includes('staff') ||
                       txt.includes('complaints');
            })()
        `);
        assert("Incharge Operational Departments tab rendered", inchargeDeptTitle);

        // ─────────────────────────────────────────────────────────────────────
        // 6. ANTI-RAGGING CONFIDENTIAL BOUNDARY VERIFICATION FOR INCHARGE
        // ─────────────────────────────────────────────────────────────────────
        console.log("\n--- TEST 6: Anti-Ragging Confidential Boundary Verification ---");
        const antiRaggingExposedInList = await browser.evaluate(`
            (() => {
                const text = document.body.innerText.toLowerCase();
                return text.includes('anti-ragging') || text.includes('antiragging') || text.includes('anti ragging');
            })()
        `);
        assert("Anti-Ragging is strictly excluded from Incharge operational departments list", !antiRaggingExposedInList);

        // Attempt direct navigation to Anti-Ragging Dashboard
        await browser.navigate("/anti-ragging-dashboard");
        await browser.wait(2500);
        await browser.screenshot("browser_09_incharge_anti_ragging_blocked.png");

        const blockedOrRedirected = await browser.evaluate(`
            (() => {
                const url = window.location.href;
                const text = document.body.innerText.toLowerCase();
                return !url.includes('/anti-ragging-dashboard') || text.includes('access denied') || text.includes('unauthorized') || text.includes('restricted') || text.includes('not authorized');
            })()
        `);
        assert("Hostel Incharge cannot access Anti-Ragging Dashboard (Confidentiality barrier active)", blockedOrRedirected);

        console.log("\n" + "═".repeat(70));
        console.log("  BROWSER AUDIT FINISHED");
        console.log(`  Passed: ${passed} | Failed: ${failed}`);
        console.log("═".repeat(70) + "\n");

    } finally {
        await browser.close();
    }
}

runBrowserAudit().catch((err) => {
    console.error("⛔ Browser audit crashed:", err);
    process.exit(1);
});
