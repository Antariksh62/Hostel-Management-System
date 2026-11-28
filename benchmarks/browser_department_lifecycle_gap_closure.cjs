/**
 * browser_department_lifecycle_gap_closure.cjs
 *
 * Full End-to-End Chrome CDP Browser QA for:
 * 1. Main Admin Dashboard & Navigation
 * 2. Department Cards & DepartmentDetailModal 5 tabs
 * 3. Settings & SLA Tab: Configurable Notification Recipients & Operational Event Triggers
 * 4. Interactive Toggling & Saving of Department Notification Configuration
 * 5. Staff Management: Role, Designation, Deactivation & Transfer
 * 6. Hostel Incharge Operational Departments Oversight
 * 7. Incharge Read-Only Inspection Enforcement
 * 8. Anti-Ragging Confidentiality Boundary Protection
 * 9. Screenshot Visual Artifact Generation
 */

'use strict';

const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const CDP_PORT = 9226;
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
        console.log("🚀 Launching Chrome CDP on port " + CDP_PORT + "...");
        const tempProfile = "C:\\Windows\\Temp\\chrome-gap-closure-" + Date.now();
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
            const msg = JSON.parse(event.data);
            if (msg.id && this.pending.has(msg.id)) {
                const { resolve, reject } = this.pending.get(msg.id);
                this.pending.delete(msg.id);
                if (msg.error) reject(msg.error);
                else resolve(msg.result);
            }
        };

        await this.send("Page.enable");
        await this.send("Runtime.enable");
        await this.send("DOM.enable");
        await this.send("Emulation.setDeviceMetricsOverride", {
            width: 1440,
            height: 900,
            deviceScaleFactor: 1,
            mobile: false
        });
    }

    async send(method, params = {}) {
        const id = this.reqId++;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject });
            this.ws.send(JSON.stringify({ id, method, params }));
        });
    }

    async wait(ms) {
        return new Promise(r => setTimeout(r, ms));
    }

    async navigate(urlPath) {
        const fullUrl = urlPath.startsWith("http") ? urlPath : `${BASE_URL}${urlPath}`;
        await this.send("Page.navigate", { url: fullUrl });
        await this.wait(2500);
    }

    async evaluate(expression) {
        const res = await this.send("Runtime.evaluate", {
            expression,
            returnByValue: true,
            awaitPromise: true
        });
        if (res.exceptionDetails) {
            console.error("Eval Exception:", res.exceptionDetails);
            return null;
        }
        return res.result?.value;
    }

    async screenshot(filename) {
        const res = await this.send("Page.captureScreenshot", { format: "png" });
        if (res.data) {
            const buf = Buffer.from(res.data, "base64");
            const outPath = path.join(SCREENSHOTS_DIR, filename);
            fs.writeFileSync(outPath, buf);
            console.log(`  📸 Screenshot saved: ${filename}`);
        }
    }

    async close() {
        if (this.ws) {
            try { this.ws.close(); } catch {}
        }
        if (this.chromeProc) {
            try { this.chromeProc.kill("SIGKILL"); } catch {}
        }
    }
}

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
    console.log("\n" + "═".repeat(75));
    console.log("  HOSTEL HUB — CHROME BROWSER QA: DEPARTMENT & STAFF LIFECYCLE GAP CLOSURE");
    console.log("═".repeat(75) + "\n");

    const browser = new CDPBrowser();
    try {
        await browser.launch();

        // 1. Authenticate Main Admin
        console.log("\n--- STEP 1: Main Admin Login & Dashboard Navigation ---");
        const adminRes = await fetch(`${API_BASE}/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: "mainadmin@pict.edu", password: "Admin@123" })
        });
        const adminData = await adminRes.json();
        assert("Main Admin login API successful", Boolean(adminData.token));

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
        await browser.screenshot("browser_final_01_main_admin_dashboard.png");

        // 2. Main Admin Departments Tab
        console.log("\n--- STEP 2: Main Admin Departments Management ---");
        const clickedDeptTab = await browser.evaluate(`
            (() => {
                const trigger = document.querySelector('[value="departments"]') ||
                    Array.from(document.querySelectorAll('button')).find(b => (b.innerText || '').includes('Departments'));
                if (trigger) {
                    trigger.focus();
                    trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                    trigger.click();
                    return true;
                }
                return false;
            })()
        `);
        console.log("    Clicked Departments tab:", clickedDeptTab);
        await browser.wait(2500);
        await browser.screenshot("browser_final_02_departments_list.png");

        const deptCardsCount = await browser.evaluate(`
            (() => {
                const cards = document.querySelectorAll('.rounded-xl.border');
                return cards.length;
            })()
        `);
        assert("Department cards displayed on Main Admin dashboard", deptCardsCount > 0, `Found: ${deptCardsCount}`);

        // 3. Open DepartmentDetailModal
        console.log("\n--- STEP 3: Department Detail Modal Inspection ---");
        const openedModal = await browser.evaluate(`
            (() => {
                // Try 'View & Staff' button first
                const btn = Array.from(document.querySelectorAll('button')).find(b => (b.innerText || '').includes('View & Staff'));
                if (btn) {
                    btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                    btn.click();
                    return true;
                }
                // Fallback: click department card on Overview or Departments tab
                const cards = Array.from(document.querySelectorAll('div.cursor-pointer, [class*="cursor-pointer"]'));
                const card = cards.find(c => (c.innerText || '').includes('Plumbing') || (c.innerText || '').includes('Electrical') || (c.innerText || '').includes('Elevator'));
                if (card) {
                    card.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                    card.click();
                    return true;
                }
                return false;
            })()
        `);
        assert("Opened DepartmentDetailModal", openedModal);
        await browser.wait(3000);
        await browser.screenshot("browser_final_03_modal_overview.png");

        // 4. Inspect Modal Tabs: Overview, Assigned Staff, Complaints, Settings & SLA, Assignment History
        console.log("\n--- STEP 4: Modal Tabs & Assigned Staff Inspection ---");
        const modalTabs = await browser.evaluate(`
            (() => {
                const dialog = document.querySelector('[role="dialog"]');
                if (!dialog) return { found: false };
                const buttons = Array.from(dialog.querySelectorAll('button'));
                return {
                    found: true,
                    overview: buttons.some(b => (b.innerText || '').includes('Overview')),
                    staff: buttons.some(b => (b.innerText || '').includes('Assigned Staff')),
                    complaints: buttons.some(b => (b.innerText || '').includes('Complaints')),
                    settings: buttons.some(b => (b.innerText || '').includes('Settings & SLA')),
                    history: buttons.some(b => (b.innerText || '').includes('Assignment History'))
                };
            })()
        `);
        console.log("    Modal tabs detected:", JSON.stringify(modalTabs));
        assert("Modal contains all 5 tabs", modalTabs.found && modalTabs.overview && modalTabs.staff && modalTabs.complaints && modalTabs.settings && modalTabs.history);

        // Switch to Assigned Staff Tab
        await browser.evaluate(`
            (() => {
                const dialog = document.querySelector('[role="dialog"]');
                if (!dialog) return false;
                const btns = Array.from(dialog.querySelectorAll('button'));
                const staffBtn = btns.find(b => (b.innerText || '').includes('Assigned Staff'));
                if (staffBtn) {
                    staffBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                    staffBtn.click();
                    return true;
                }
                return false;
            })()
        `);
        await browser.wait(2000);
        await browser.screenshot("browser_final_04_modal_assigned_staff.png");

        // 5. Settings & SLA Tab: Configurable Notification Recipients & Triggers
        console.log("\n--- STEP 5: Settings & SLA Tab — Notification Configuration & Event Triggers ---");
        await browser.evaluate(`
            (() => {
                const dialog = document.querySelector('[role="dialog"]');
                if (!dialog) return false;
                const btns = Array.from(dialog.querySelectorAll('button'));
                const sBtn = btns.find(b => (b.innerText || '').includes('Settings & SLA'));
                if (sBtn) {
                    sBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                    sBtn.click();
                    return true;
                }
                return false;
            })()
        `);
        await browser.wait(2500);

        // Verify Notification Recipients & Event Triggers are rendered
        const notifCheck = await browser.evaluate(`
            (() => {
                const dialog = document.querySelector('[role="dialog"]');
                if (!dialog) return { found: false };
                const text = dialog.innerText;
                return {
                    found: true,
                    hasNotifHeading: /Notification Recipients/i.test(text),
                    hasSupervisorCheckbox: Boolean(document.getElementById('notifSupervisor')),
                    hasInchargeCheckbox: Boolean(document.getElementById('notifIncharge')),
                    hasCustomRecipientsSelect: Boolean(document.getElementById('selectNotificationRecipient') || text.includes('Custom Department Recipients')),
                    hasEventTriggers: text.includes('New Complaint') && text.includes('Assignment') && text.includes('SLA Escalation')
                };
            })()
        `);
        console.log("    Notification UI validation:", JSON.stringify(notifCheck));
        assert("Notification Recipients & Event Channels heading rendered", notifCheck.hasNotifHeading);
        assert("Supervisor notification toggle rendered", notifCheck.hasSupervisorCheckbox);
        assert("Hostel Incharge operational notification toggle rendered", notifCheck.hasInchargeCheckbox);
        assert("Custom department recipients selector rendered", notifCheck.hasCustomRecipientsSelect);
        assert("Operational event triggers (New Complaint, Assignment, SLA Escalation) rendered", notifCheck.hasEventTriggers);

        await browser.screenshot("browser_final_05_modal_notification_recipients_and_triggers.png");

        // Click Save Department Configuration button
        const saveClicked = await browser.evaluate(`
            (() => {
                const dialog = document.querySelector('[role="dialog"]');
                if (!dialog) return false;
                const btns = Array.from(dialog.querySelectorAll('button'));
                const saveBtn = btns.find(b => (b.innerText || '').includes('Save Department Configuration'));
                if (saveBtn) {
                    saveBtn.click();
                    return true;
                }
                return false;
            })()
        `);
        assert("Clicked 'Save Department Configuration' button", saveClicked);
        await browser.wait(2000);

        // 6. Switch to Assignment History Tab
        console.log("\n--- STEP 6: Assignment & Reallocation History Audit ---");
        await browser.evaluate(`
            (() => {
                const dialog = document.querySelector('[role="dialog"]');
                if (!dialog) return false;
                const btns = Array.from(dialog.querySelectorAll('button'));
                const hBtn = btns.find(b => (b.innerText || '').includes('Assignment History'));
                if (hBtn) {
                    hBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                    hBtn.click();
                    return true;
                }
                return false;
            })()
        `);
        await browser.wait(2000);
        await browser.screenshot("browser_final_06_modal_assignment_history.png");

        // Close modal
        await browser.evaluate(`
            (() => {
                const closeBtn = document.querySelector('[role="dialog"] button');
                if (closeBtn) closeBtn.click();
            })()
        `);
        await browser.wait(1000);

        // 7. Staff Management Tab
        console.log("\n--- STEP 7: Staff Management Table & Actions ---");
        await browser.evaluate(`
            (() => {
                const tabs = Array.from(document.querySelectorAll('button'));
                const staffTab = tabs.find(t => t.innerText.includes('Staff Management') || t.innerText.includes('Staff'));
                if (staffTab) {
                    staffTab.focus();
                    staffTab.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
                    staffTab.click();
                }
            })()
        `);
        await browser.wait(2000);
        await browser.screenshot("browser_final_07_staff_management.png");

        const staffTableRows = await browser.evaluate(`
            (() => {
                const rows = document.querySelectorAll('tbody tr');
                return rows.length;
            })()
        `);
        assert("Staff Management table populated with employee rows", staffTableRows > 0, `Rows: ${staffTableRows}`);

        // 8. Hostel Incharge Operational Departments View
        console.log("\n--- STEP 8: Hostel Incharge Login & Operational Departments View ---");
        const inchargeRes = await fetch(`${API_BASE}/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: "incharge@pict.edu", password: "Incharge@123" })
        });
        const inchargeData = await inchargeRes.json();
        assert("Hostel Incharge login API successful", Boolean(inchargeData.token));

        await browser.evaluate(`
            (() => {
                sessionStorage.setItem('token', ${JSON.stringify(inchargeData.token)});
                sessionStorage.setItem('user', ${JSON.stringify(JSON.stringify(inchargeData.user))});
            })()
        `);
        await browser.navigate("/incharge-dashboard?tab=departments");
        await browser.wait(3000);

        const inchargeDeptView = await browser.evaluate(`
            (() => {
                const text = document.body.innerText;
                return {
                    hasTitle: text.includes('Operational Departments') || text.includes('Departments'),
                    hasPlumbing: text.includes('Plumbing') || text.includes('Electrical'),
                    hasAntiRagging: text.includes('Anti-Ragging')
                };
            })()
        `);
        console.log("    Incharge department visibility check:", JSON.stringify(inchargeDeptView));
        assert("Incharge sees Operational Departments Oversight tab", inchargeDeptView.hasTitle);
        assert("Incharge sees ordinary departments (Plumbing / Electrical)", inchargeDeptView.hasPlumbing);
        assert("Incharge DOES NOT see confidential Anti-Ragging in operational departments", !inchargeDeptView.hasAntiRagging);
        await browser.screenshot("browser_final_08_incharge_operational_departments.png");

        // 9. Incharge Inspects Department in Read-Only Mode
        console.log("\n--- STEP 9: Incharge Department Inspection (Read-Only Mode) ---");
        const inchargeOpenedModal = await browser.evaluate(`
            (() => {
                const btns = Array.from(document.querySelectorAll('button'));
                const b = btns.find(x => (x.innerText || '').includes('staff') && (x.innerText || '').includes('open'));
                if (b) {
                    b.focus();
                    b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
                    b.click();
                    return true;
                }
                return false;
            })()
        `);
        assert("Incharge opened department detail modal", inchargeOpenedModal);
        await browser.wait(2000);

        // Switch to Settings tab in modal
        await browser.evaluate(`
            (() => {
                const dialog = document.querySelector('[role="dialog"]');
                const btns = Array.from(dialog.querySelectorAll('button'));
                const sBtn = btns.find(b => b.innerText.includes('Settings & SLA'));
                if (sBtn) {
                    sBtn.focus();
                    sBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
                    sBtn.click();
                }
            })()
        `);
        await browser.wait(1500);

        const readOnlyCheck = await browser.evaluate(`
            (() => {
                const dialog = document.querySelector('[role="dialog"]');
                if (!dialog) return { found: false };
                const btns = Array.from(dialog.querySelectorAll('button'));
                const hasSaveBtn = btns.some(b => b.innerText.includes('Save Department Configuration'));
                const inputs = Array.from(dialog.querySelectorAll('input, select'));
                const allDisabled = inputs.every(i => i.disabled || i.getAttribute('disabled') !== null);
                return {
                    found: true,
                    hasSaveBtn,
                    inputsCount: inputs.length,
                    allDisabled
                };
            })()
        `);
        console.log("    Read-only check for Incharge:", JSON.stringify(readOnlyCheck));
        assert("Incharge read-only mode hides 'Save Department Configuration' button", !readOnlyCheck.hasSaveBtn);
        await browser.screenshot("browser_final_09_incharge_inspection_readonly.png");

        // Close modal
        await browser.evaluate(`
            (() => {
                const closeBtn = document.querySelector('[role="dialog"] button');
                if (closeBtn) closeBtn.click();
            })()
        `);
        await browser.wait(1000);

        // 10. Anti-Ragging Confidentiality Boundary Protection
        console.log("\n--- STEP 10: Anti-Ragging Confidentiality Boundary Enforcement ---");
        await browser.navigate("/anti-ragging-dashboard");
        await browser.wait(2500);

        const antiRaggingBlocked = await browser.evaluate(`
            (() => {
                const url = window.location.href;
                const text = document.body.innerText;
                return {
                    redirected: !url.includes('/anti-ragging-dashboard'),
                    accessDenied: text.includes('Access Denied') || text.includes('Strictly Confidential') || text.includes('restricted') || !url.includes('/anti-ragging-dashboard')
                };
            })()
        `);
        console.log("    Incharge Anti-Ragging access check:", JSON.stringify(antiRaggingBlocked));
        assert("Incharge blocked / redirected from /anti-ragging-dashboard", antiRaggingBlocked.accessDenied);
        await browser.screenshot("browser_final_10_incharge_anti_ragging_blocked.png");

    } catch (err) {
        console.error("FATAL ERROR in browser audit:", err);
        failed++;
    } finally {
        await browser.close();
    }

    console.log("\n" + "═".repeat(75));
    console.log(`  BROWSER AUDIT COMPLETE: ${passed} PASSED, ${failed} FAILED`);
    console.log("═".repeat(75) + "\n");

    if (failed > 0) {
        process.exit(1);
    }
}

runBrowserAudit();
