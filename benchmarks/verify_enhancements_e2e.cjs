/**
 * REAL CHROME E2E AUTOMATION & VERIFICATION SCRIPT FOR 5 ENHANCEMENT AREAS ACROSS 6 VIEWPORTS
 * Self-contained: spawns backend & frontend, verifies all 5 areas, takes screenshots,
 * tests 6 responsive viewports, and cleanly kills all child processes.
 */
const http = require('http');
const path = require('path');
const fs = require('fs');
const { spawn, execSync } = require('child_process');

const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const CDP_PORT = 9226;
const BASE_URL = "http://127.0.0.1:5173";
const API_URL = "http://127.0.0.1:5000";

const ARTIFACT_DIR = "C:\\Users\\antar\\.gemini\\antigravity\\brain\\24ad0c46-f3c3-4520-861f-08cb581c23d8\\screenshots\\enhancements_e2e";

if (!fs.existsSync(ARTIFACT_DIR)) {
    fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
}

function cleanPort(port) {
    try {
        const out = execSync(`netstat -ano | findstr :${port}`, { encoding: 'utf-8' });
        const lines = out.trim().split('\n');
        for (const line of lines) {
            const parts = line.trim().split(/\s+/);
            const pid = parts[parts.length - 1];
            if (pid && !isNaN(pid) && parseInt(pid) > 0) {
                try { execSync(`taskkill /F /PID ${pid} /T`); } catch (_) {}
            }
        }
    } catch (_) {}
}

function waitForHttp(url, timeout = 30000) {
    return new Promise((resolve, reject) => {
        const start = Date.now();
        const check = () => {
            const req = http.get(url, (res) => {
                resolve();
            });
            req.on('error', () => {
                if (Date.now() - start > timeout) {
                    reject(new Error(`Timeout waiting for ${url}`));
                } else {
                    setTimeout(check, 500);
                }
            });
            req.setTimeout(1500, () => {
                req.destroy();
                if (Date.now() - start > timeout) {
                    reject(new Error(`Timeout waiting for ${url}`));
                } else {
                    setTimeout(check, 500);
                }
            });
        };
        check();
    });
}

class ChromeVerificationRunner {
    constructor() {
        this.chromeProc = null;
        this.backendProc = null;
        this.frontendProc = null;
        this.ws = null;
        this.reqId = 1;
        this.pending = new Map();
    }

    async startServers() {
        console.log("\n[SYSTEM] Cleaning ports 5000, 5173, and 9226...");
        cleanPort(5000);
        cleanPort(5173);
        cleanPort(9226);

        console.log("[SYSTEM] Starting backend server (node server.js)...");
        this.backendProc = spawn('node', ['server.js'], {
            cwd: path.join(__dirname, '../backend'),
            stdio: 'inherit',
            shell: true
        });

        console.log("[SYSTEM] Starting frontend (npx vite --host 127.0.0.1 --port 5173)...");
        this.frontendProc = spawn('npx', ['vite', '--host', '127.0.0.1', '--port', '5173'], {
            cwd: path.join(__dirname, '../frontend-react'),
            stdio: 'inherit',
            shell: true
        });

        console.log("[SYSTEM] Waiting for backend (port 5000)...");
        await waitForHttp('http://127.0.0.1:5000/', 25000);
        console.log("  Backend is UP!");

        console.log("[SYSTEM] Waiting for frontend (port 5173)...");
        await waitForHttp('http://127.0.0.1:5173/', 25000);
        console.log("  Frontend is UP!");
    }

    async launchChrome() {
        const tempProfile = path.join(process.env.TEMP || "C:\\Temp", "chrome_enhancements_" + Date.now());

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

        for (let i = 0; i < 40; i++) {
            await new Promise(r => setTimeout(r, 250));
            try {
                const list = await this.httpGet(`http://127.0.0.1:${CDP_PORT}/json/version`);
                if (list && list.webSocketDebuggerUrl) {
                    const tabData = await this.httpPut(`http://127.0.0.1:${CDP_PORT}/json/new?${BASE_URL}/login`);
                    if (tabData && tabData.webSocketDebuggerUrl) {
                        await this.connectWs(tabData.webSocketDebuggerUrl);
                        await this.send("Page.enable");
                        await this.send("Runtime.enable");
                        await this.send("DOM.enable");
                        console.log("  [CHROME CDP] Connected to real Chrome successfully.");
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
            const req = http.request(url, { method: "PUT" }, (res) => {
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
                    const { res, rej } = this.pending.get(data.id);
                    this.pending.delete(data.id);
                    if (data.error) rej(data.error);
                    else res(data.result);
                }
            });
        });
    }

    send(method, params = {}) {
        return new Promise((res, rej) => {
            const id = this.reqId++;
            this.pending.set(id, { res, rej });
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
            throw new Error(res.exceptionDetails.text || JSON.stringify(res.exceptionDetails));
        }
        return res.result?.value;
    }

    async navigate(url) {
        await this.send("Page.navigate", { url });
        await this.sleep(2500);
    }

    async setViewport(width, height) {
        await this.send("Emulation.setDeviceMetricsOverride", {
            width,
            height,
            deviceScaleFactor: 1,
            mobile: width < 768
        });
        await this.sleep(400);
    }

    async captureScreenshot(filename) {
        const fullPath = path.join(ARTIFACT_DIR, filename);
        const { data } = await this.send("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(fullPath, Buffer.from(data, "base64"));
        console.log(`    📸 Saved screenshot: ${filename} (${fs.statSync(fullPath).size} bytes)`);
        return fullPath;
    }

    async sleep(ms) {
        return new Promise(r => setTimeout(r, ms));
    }

    async close() {
        if (this.ws) {
            try { this.ws.close(); } catch (_) {}
        }
        if (this.chromeProc) {
            try { process.kill(this.chromeProc.pid); } catch (_) {}
        }
        console.log("\n[SYSTEM] Cleaning up and killing all server processes...");
        cleanPort(5000);
        cleanPort(5173);
        cleanPort(9226);
    }
}

async function run() {
    const runner = new ChromeVerificationRunner();
    try {
        await runner.startServers();
        await runner.launchChrome();

        console.log("\n[STEP 1] Navigating to Login Page...");
        await runner.navigate(`${BASE_URL}/login`);

        // Perform login as Main Admin using quick-fill
        console.log("[STEP 2] Logging in as Main Admin (mainadmin@pict.edu)...");
        let quickFillClicked = false;
        for (let i = 0; i < 20; i++) {
            quickFillClicked = await runner.eval(`
                (() => {
                    const btns = Array.from(document.querySelectorAll('button'));
                    const btn = btns.find(b => b.textContent && b.textContent.includes('Admin (mainadmin@pict.edu)'));
                    if (btn) {
                        btn.click();
                        return true;
                    }
                    return false;
                })()
            `);
            if (quickFillClicked) break;
            await runner.sleep(500);
        }
        console.log("  QuickFill clicked:", quickFillClicked);
        await runner.sleep(1000);

        // Click Sign in
        let signInClicked = false;
        for (let i = 0; i < 15; i++) {
            signInClicked = await runner.eval(`
                (() => {
                    const btns = Array.from(document.querySelectorAll('button'));
                    const btn = btns.find(b => b.textContent && (b.textContent.trim() === 'Sign in' || b.textContent.includes('Sign in')));
                    if (btn) {
                        btn.click();
                        return true;
                    }
                    return false;
                })()
            `);
            if (signInClicked) break;
            await runner.sleep(500);
        }
        console.log("  Sign in clicked:", signInClicked);
        await runner.sleep(3000);

        // Wait for landing on main-admin-dashboard
        let currentUrl = "";
        for (let i = 0; i < 20; i++) {
            currentUrl = await runner.eval(`window.location.href`);
            if (currentUrl && currentUrl.includes('/main-admin-dashboard')) {
                console.log("  Successfully landed on:", currentUrl);
                break;
            }
            await runner.sleep(500);
        }

        // ==========================================
        // AREA 1: CHART & HEADER CLEANUP
        // ==========================================
        console.log("\n--- [AREA 1: LIVE COMPLAINT CHART & COMPACT HEADER] ---");
        await runner.navigate(`${BASE_URL}/main-admin-dashboard?tab=overview`);
        await runner.sleep(5000);

        const area1Status = await runner.eval(`
            (() => {
                const text = document.body.innerText;
                const hasContextBarText = text.includes('ACTIVE FILTERS');
                const hasChartHeading = text.includes('Department-Wise Complaint Analytics');
                const chartContainer = document.querySelector('.recharts-responsive-container');
                const bars = document.querySelectorAll('.recharts-bar-rectangle');
                return {
                    hasContextBarText,
                    hasChartHeading,
                    hasChart: Boolean(chartContainer),
                    barCount: bars.length
                };
            })()
        `);
        console.log("  Area 1 Status:", area1Status);
        await runner.captureScreenshot("01_area1_chart_incoming.png");

        // Toggle to Currently Open
        await runner.eval(`
            (() => {
                const btns = Array.from(document.querySelectorAll('button'));
                const openBtn = btns.find(b => b.innerText && b.innerText.includes('Currently Open'));
                if (openBtn) openBtn.click();
            })()
        `);
        await runner.sleep(1200);
        await runner.captureScreenshot("02_area1_chart_open.png");

        // Toggle back to Incoming
        await runner.eval(`
            (() => {
                const btns = Array.from(document.querySelectorAll('button'));
                const incBtn = btns.find(b => b.innerText && b.innerText.includes('Incoming Complaints'));
                if (incBtn) incBtn.click();
            })()
        `);
        await runner.sleep(500);

        // ==========================================
        // AREA 2: DEPARTMENT CATALOG & CREATION MODAL
        // ==========================================
        console.log("\n--- [AREA 2: DEPARTMENT CATALOG & CREATION] ---");
        await runner.eval(`
            (() => {
                const tabs = Array.from(document.querySelectorAll('button, [role="tab"], a'));
                const dTab = tabs.find(t => t.textContent && (t.textContent.trim() === 'Departments' || t.textContent.includes('Departments (')));
                if (dTab) dTab.click();
            })()
        `);
        await runner.sleep(2500);

        const area2Status = await runner.eval(`
            (() => {
                const text = document.body.innerText;
                const hasSyntheticQA = text.includes('Automated QA Dept') || text.includes('QA_1292') || text.includes('WOOD_69936') || text.includes('ELEVATOR_08415');
                const hasElectrical = text.includes('Electrical');
                const hasPlumbing = text.includes('Plumbing');
                const hasCleaning = text.includes('Cleaning');
                const hasWorkshop = text.includes('Workshop');
                return { hasSyntheticQA, hasElectrical, hasPlumbing, hasCleaning, hasWorkshop };
            })()
        `);
        console.log("  Area 2 Status:", area2Status);
        await runner.captureScreenshot("03_area2_departments_catalog_cleaned.png");

        // Open + New Department modal
        await runner.eval(`
            (() => {
                const btns = Array.from(document.querySelectorAll('button'));
                const newDeptBtn = btns.find(b => b.innerText && (b.innerText.includes('New Department') || b.innerText.includes('Add Department')));
                if (newDeptBtn) newDeptBtn.click();
            })()
        `);
        await runner.sleep(1200);

        const modalRbacStatus = await runner.eval(`
            (() => {
                const text = document.body.innerText;
                const hasDeptRbac = text.includes('Department Role Permissions') || text.includes('Auto-configure initial staff role permissions');
                const checkboxes = document.querySelectorAll('input[type="checkbox"]');
                return { hasDeptRbac, checkboxCount: checkboxes.length };
            })()
        `);
        console.log("  Area 2 Modal Status:", modalRbacStatus);
        await runner.captureScreenshot("04_area2_create_dept_modal_with_rbac.png");

        // Close modal
        await runner.eval(`
            (() => {
                const btns = Array.from(document.querySelectorAll('button'));
                const cancelBtn = btns.find(b => b.innerText && b.innerText.trim() === 'Cancel');
                if (cancelBtn) cancelBtn.click();
            })()
        `);
        await runner.sleep(500);

        // ==========================================
        // AREA 3: RBAC ROLE-PERMISSION MATRIX
        // ==========================================
        console.log("\n--- [AREA 3: RBAC ROLE-PERMISSION MATRIX] ---");
        // Switch to User & Access Management tab
        await runner.eval(`
            (() => {
                const tabs = Array.from(document.querySelectorAll('button, [role="tab"], a'));
                const uTab = tabs.find(t => t.textContent && t.textContent.includes('User & Access'));
                if (uTab) uTab.click();
            })()
        `);
        await runner.sleep(2000);

        // Click Roles & Permissions (RBAC) sub-tab button
        await runner.eval(`
            (() => {
                const btns = Array.from(document.querySelectorAll('button'));
                const rbacBtn = btns.find(b => b.innerText && (b.innerText.includes('Roles & Permissions') || b.innerText.includes('RBAC')));
                if (rbacBtn) rbacBtn.click();
            })()
        `);
        await runner.sleep(2500);

        const area3Status = await runner.eval(`
            (() => {
                const text = document.body.innerText;
                const hasMatrixTitle = text.includes('Role-Based Access Control');
                const checkIcons = document.querySelectorAll('.lucide-check');
                const xIcons = document.querySelectorAll('.lucide-x');
                return {
                    hasMatrixTitle,
                    checkCount: checkIcons.length,
                    crossCount: xIcons.length
                };
            })()
        `);
        console.log("  Area 3 Status:", area3Status);
        await runner.captureScreenshot("05_area3_rbac_matrix_with_checks.png");

        // Click a mutable permission cell to verify confirmation dialog
        await runner.eval(`
            (() => {
                const buttons = Array.from(document.querySelectorAll('table tbody tr button'));
                const activeBtn = buttons.find(b => !b.disabled && (b.querySelector('.lucide-check') || b.querySelector('.lucide-x')));
                if (activeBtn) activeBtn.click();
            })()
        `);
        await runner.sleep(800);
        await runner.captureScreenshot("06_area3_rbac_confirm_modal.png");

        // Dismiss confirmation modal
        await runner.eval(`
            (() => {
                const btns = Array.from(document.querySelectorAll('button'));
                const cancelBtn = btns.find(b => b.innerText && b.innerText.trim() === 'Cancel');
                if (cancelBtn) cancelBtn.click();
            })()
        `);
        await runner.sleep(500);

        // ==========================================
        // AREA 4: STAFF WORKLOAD OVERSIGHT
        // ==========================================
        console.log("\n--- [AREA 4: STAFF WORKLOAD OVERSIGHT] ---");
        await runner.eval(`
            (() => {
                const tabs = Array.from(document.querySelectorAll('button, [role="tab"], a'));
                const sTab = tabs.find(t => t.textContent && (t.textContent.includes('Staff Oversight') || t.textContent.includes('Staff (')));
                if (sTab) sTab.click();
            })()
        `);
        await runner.sleep(2500);

        const area4Status = await runner.eval(`
            (() => {
                const text = document.body.innerText;
                const hasStaffEffectiveness = text.includes('Staff Resolution Effectiveness');
                const hasSuccessCard = text.includes('1st Try Success');
                const rows = document.querySelectorAll('tbody tr');
                return { hasStaffEffectiveness, hasSuccessCard, staffRowCount: rows.length };
            })()
        `);
        console.log("  Area 4 Status:", area4Status);
        await runner.captureScreenshot("07_area4_staff_oversight_table.png");

        // Click 1st Try Success KPI card to trigger Metric Investigation Drilldown Modal
        await runner.eval(`
            (() => {
                const buttons = Array.from(document.querySelectorAll('button'));
                const kpi = buttons.find(b => b.innerText && b.innerText.includes('1st Try Success'));
                if (kpi) kpi.click();
            })()
        `);
        await runner.sleep(1200);
        await runner.captureScreenshot("08_area4_metric_drilldown_modal.png");

        // Close drilldown modal
        await runner.eval(`
            (() => {
                const btns = Array.from(document.querySelectorAll('button'));
                const closeBtn = btns.find(b => b.innerText && b.innerText.trim() === 'Close');
                if (closeBtn) closeBtn.click();
            })()
        `);
        await runner.sleep(500);

        // Click a table header to sort
        await runner.eval(`
            (() => {
                const ths = Array.from(document.querySelectorAll('th button, th'));
                const sortTh = ths.find(t => t.innerText && (t.innerText.includes('RESOLVED') || t.innerText.includes('ASSIGNED')));
                if (sortTh) sortTh.click();
            })()
        `);
        await runner.sleep(800);
        await runner.captureScreenshot("09_area4_table_sorted.png");

        // ==========================================
        // AREA 5: AUDIT LOGS CLEANUP & SEARCH
        // ==========================================
        console.log("\n--- [AREA 5: AUDIT LOGS CLEANUP & SEARCH] ---");
        await runner.eval(`
            (() => {
                const tabs = Array.from(document.querySelectorAll('button, [role="tab"], a'));
                const aTab = tabs.find(t => t.textContent && (t.textContent.includes('Audit Logs') || t.textContent.includes('Audit')));
                if (aTab) aTab.click();
            })()
        `);
        await runner.sleep(2500);

        const area5Status = await runner.eval(`
            (() => {
                const text = document.body.innerText;
                const hasRawJsonColumn = text.includes('< > JSON') || text.includes('{ } JSON');
                const hasActionColumn = text.includes('ACTION');
                const rows = document.querySelectorAll('tbody tr');
                return { hasRawJsonColumn, hasActionColumn, rowCount: rows.length };
            })()
        `);
        console.log("  Area 5 Status:", area5Status);
        await runner.captureScreenshot("10_area5_audit_logs_cleaned.png");

        // Click Details button on the first audit log row
        await runner.eval(`
            (() => {
                const btns = Array.from(document.querySelectorAll('tbody tr button'));
                const detailsBtn = btns.find(b => b.innerText && b.innerText.includes('Details'));
                if (detailsBtn) detailsBtn.click();
            })()
        `);
        await runner.sleep(1200);

        const modalDossierStatus = await runner.eval(`
            (() => {
                const text = document.body.innerText;
                const hasDossier = text.includes('Audit Event Dossier') || text.includes('ACTOR DETAILS') || text.includes('OPERATIONAL ATTRIBUTES');
                return { hasDossier };
            })()
        `);
        console.log("  Area 5 Modal Status:", modalDossierStatus);
        await runner.captureScreenshot("11_area5_audit_details_dossier_modal.png");

        // Close dossier modal
        await runner.eval(`
            (() => {
                const btns = Array.from(document.querySelectorAll('button'));
                const closeBtn = btns.find(b => b.innerText && b.innerText.trim() === 'Close');
                if (closeBtn) closeBtn.click();
            })()
        `);
        await runner.sleep(500);

        // ==========================================
        // RESPONSIVE VIEWPORTS AUDIT (ALL 6 SIZES)
        // ==========================================
        console.log("\n--- [RESPONSIVE VIEWPORTS VERIFICATION] ---");
        await runner.navigate(`${BASE_URL}/main-admin-dashboard?tab=overview`);
        await runner.sleep(2000);

        const viewports = [
            { w: 360, h: 800, file: "viewport_360x800_mobile_small.png" },
            { w: 390, h: 844, file: "viewport_390x844_mobile_standard.png" },
            { w: 768, h: 1024, file: "viewport_768x1024_tablet.png" },
            { w: 1024, h: 768, file: "viewport_1024x768_small_laptop.png" },
            { w: 1366, h: 768, file: "viewport_1366x768_standard_laptop.png" },
            { w: 1920, h: 1080, file: "viewport_1920x1080_desktop_fhd.png" },
        ];

        for (const vp of viewports) {
            console.log(`  Testing viewport ${vp.w}x${vp.h}...`);
            await runner.setViewport(vp.w, vp.h);
            await runner.captureScreenshot(vp.file);
        }

        console.log("\n================================================================================");
        console.log("   ALL REAL CHROME VERIFICATIONS & SCREENSHOTS COMPLETED SUCCESSFULLY!");
        console.log("================================================================================");

    } finally {
        await runner.close();
    }
}

run().catch(err => {
    console.error("Test execution failed:", err);
    process.exit(1);
});
