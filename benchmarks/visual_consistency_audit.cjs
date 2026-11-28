const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE_URL = "http://127.0.0.1:5173";
const SCREENSHOTS_DIR = path.join(__dirname, "..", "screenshots", "visual_audit");

if (!fs.existsSync(SCREENSHOTS_DIR)) {
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
}

class CDPBrowser {
    constructor() {
        this.port = 9222;
        this.reqId = 1;
        this.pending = new Map();
        this.chromeProc = null;
        this.ws = null;
    }

    async launch() {
        const udata = path.join(__dirname, "..", "scratch", "chrome_audit_profile_" + Date.now());
        this.chromeProc = spawn(CHROME_PATH, [
            `--remote-debugging-port=${this.port}`,
            `--user-data-dir=${udata}`,
            "--headless=new",
            "--disable-gpu",
            "--no-first-run",
            "--no-default-browser-check"
        ]);

        let connected = false;
        for (let i = 0; i < 30; i++) {
            await new Promise(r => setTimeout(r, 500));
            try {
                const list = await this.httpGet(`http://127.0.0.1:${this.port}/json/list`);
                if (list && list.length > 0) {
                    const page = list.find(t => t.type === "page") || list[0];
                    await this.connectWs(page.webSocketDebuggerUrl);
                    connected = true;
                    break;
                }
            } catch (e) {}
        }
        if (!connected) throw new Error("Could not connect to Chrome CDP");

        await this.send("Page.enable");
        await this.send("Runtime.enable");
        await this.send("DOM.enable");
        await this.send("CSS.enable");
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

    async setViewport(width, height) {
        await this.send("Emulation.setDeviceMetricsOverride", {
            width,
            height,
            deviceScaleFactor: 1,
            mobile: width < 1024
        });
        await new Promise(r => setTimeout(r, 400));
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

async function loginUser(email, password) {
    return new Promise((resolve, reject) => {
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
        req.write(JSON.stringify({ email, password }));
        req.end();
    });
}

async function runVisualAudit() {
    console.log("================================================================================");
    console.log("   HOSTEL HUB — VISUAL CONSISTENCY & UI POLISH AUDIT");
    console.log("================================================================================");

    const browser = new CDPBrowser();
    try {
        await browser.launch();
        console.log("CDP browser launched.");

        const adminCreds = await loginUser('mainadmin@pict.edu', 'Admin@123');
        const inchargeCreds = await loginUser('incharge@pict.edu', 'Admin@123');

        const viewports = [
            { w: 360, h: 740, name: "360px_mobile_small" },
            { w: 390, h: 844, name: "390px_mobile_standard" },
            { w: 768, h: 1024, name: "768px_tablet" },
            { w: 1024, h: 768, name: "1024px_laptop_sm" },
            { w: 1366, h: 768, name: "1366px_laptop_standard" },
            { w: 1920, h: 1080, name: "1920px_desktop_fhd" }
        ];

        // 1. Audit Incharge Dashboard at standard viewports for baseline reference
        console.log("\n--- Capturing Hostel Incharge Dashboard Reference ---");
        await browser.navigate(`${BASE_URL}/login`);
        await browser.eval(`
            sessionStorage.setItem('token', ${JSON.stringify(inchargeCreds.token)});
            sessionStorage.setItem('user', JSON.stringify(${JSON.stringify(inchargeCreds.user)}));
        `);

        await browser.setViewport(1366, 768);
        await browser.navigate(`${BASE_URL}/incharge-dashboard`);
        await browser.wait(2500);
        await browser.screenshot("incharge_1366px_overview.png");

        // 2. Audit Main Admin Dashboard across all 6 viewports
        console.log("\n--- Capturing Main Admin Dashboard Across 6 Viewports ---");
        await browser.navigate(`${BASE_URL}/login`);
        await browser.eval(`
            sessionStorage.setItem('token', ${JSON.stringify(adminCreds.token)});
            sessionStorage.setItem('user', JSON.stringify(${JSON.stringify(adminCreds.user)}));
        `);

        for (const vp of viewports) {
            console.log(`\nEvaluating Main Admin at ${vp.w}x${vp.h} (${vp.name})...`);
            await browser.setViewport(vp.w, vp.h);
            await browser.navigate(`${BASE_URL}/main-admin-dashboard`);
            await browser.wait(2000);

            // Check horizontal overflow
            const overflow = await browser.eval(`
                ({
                    scrollWidth: document.documentElement.scrollWidth,
                    innerWidth: window.innerWidth,
                    hasOverflow: document.documentElement.scrollWidth > window.innerWidth,
                    bodyWidth: document.body.offsetWidth
                })
            `);
            console.log(`  Viewport ${vp.w}px overflow check:`, overflow);

            await browser.screenshot(`admin_${vp.name}_overview.png`);

            // Check mobile nav drawer toggle if on mobile
            if (vp.w < 1024) {
                await browser.eval(`
                    const menuBtn = document.querySelector('button[aria-label="Open operations menu"]');
                    if (menuBtn) menuBtn.click();
                `);
                await browser.wait(800);
                await browser.screenshot(`admin_${vp.name}_mobile_drawer.png`);
                // close drawer
                await browser.eval(`
                    const closeBtn = document.querySelector('button[aria-label="Close"]') || document.querySelector('div[role="dialog"] button');
                    if (closeBtn) closeBtn.click();
                `);
                await browser.wait(500);
            }
        }

        // 3. Test Detail-View & Sub-tabs at 1366px
        console.log("\n--- Capturing Drill-Down & Management Views at 1366px ---");
        await browser.setViewport(1366, 768);
        await browser.navigate(`${BASE_URL}/main-admin-dashboard`);
        await browser.wait(2000);

        // Click Plumber Category Card
        await browser.eval(`
            const cards = Array.from(document.querySelectorAll('div.grid.grid-cols-1.sm\\\\:grid-cols-2 > div'));
            const plumberCard = cards.find(c => c.innerText.includes('Plumber'));
            if (plumberCard) plumberCard.click();
        `);
        await browser.wait(1500);
        await browser.screenshot("admin_1366px_category_plumber_detail.png");

        // Test Category Detail on 390px mobile as well!
        await browser.setViewport(390, 844);
        await browser.wait(1000);
        const plumberMobileOverflow = await browser.eval(`
            ({
                scrollWidth: document.documentElement.scrollWidth,
                innerWidth: window.innerWidth,
                hasOverflow: document.documentElement.scrollWidth > window.innerWidth
            })
        `);
        console.log("  Plumber category 390px overflow:", plumberMobileOverflow);
        await browser.screenshot("admin_390px_category_plumber_detail.png");

        // Back to 1366px and test Live Feed, Departments, Users tabs
        await browser.setViewport(1366, 768);
        await browser.navigate(`${BASE_URL}/main-admin-dashboard?tab=monitoring`);
        await browser.wait(2000);
        await browser.screenshot("admin_1366px_tab_monitoring.png");

        await browser.navigate(`${BASE_URL}/main-admin-dashboard?tab=departments`);
        await browser.wait(2000);
        await browser.screenshot("admin_1366px_tab_departments.png");

        await browser.navigate(`${BASE_URL}/main-admin-dashboard?tab=users`);
        await browser.wait(2000);
        await browser.screenshot("admin_1366px_tab_users.png");

        console.log("\nVisual audit capture complete! Screenshots saved in screenshots/visual_audit/");
    } catch (err) {
        console.error("Audit error:", err);
    } finally {
        await browser.close();
    }
}

runVisualAudit();
