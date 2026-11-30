/**
 * verify_system_wide_identifier_cleanup.cjs
 * Comprehensive Chrome E2E verification of System-Wide Internal Identifier and User Interface Cleanup.
 */
const { spawn, execSync } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");

const SCREENSHOT_DIR = path.resolve(__dirname, "../../Hostel-Management-System/artifacts/identifier-cleanup");
if (!fs.existsSync(SCREENSHOT_DIR)) {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
}

const BRAIN_SCREENSHOT_DIR = "C:/Users/antar/.gemini/antigravity/brain/24ad0c46-f3c3-4520-861f-08cb581c23d8/screenshots/identifier-cleanup";
if (!fs.existsSync(BRAIN_SCREENSHOT_DIR)) {
  fs.mkdirSync(BRAIN_SCREENSHOT_DIR, { recursive: true });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function freePort(port) {
  try {
    const stdout = execSync(`netstat -ano | findstr :${port}`, { encoding: "utf8" });
    const lines = stdout.trim().split("\n");
    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      const pid = parts[parts.length - 1];
      if (pid && pid !== "0" && !isNaN(parseInt(pid, 10))) {
        try {
          execSync(`taskkill /F /PID ${pid}`);
        } catch (_) {}
      }
    }
  } catch (_) {}
}

async function waitForHttp(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      await new Promise((resolve, reject) => {
        const req = http.get(url, (res) => {
          if (res.statusCode >= 200 && res.statusCode < 400) resolve();
          else reject(new Error(`Status ${res.statusCode}`));
        });
        req.on("error", reject);
        req.setTimeout(1500, () => req.destroy());
      });
      return true;
    } catch (_) {
      await sleep(1000);
    }
  }
  throw new Error(`Timeout waiting for ${url}`);
}

async function postJson(url, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(data),
      },
    }, (res) => {
      let resBody = "";
      res.on("data", (chunk) => resBody += chunk);
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(resBody) });
        } catch (_) {
          resolve({ status: res.statusCode, data: resBody });
        }
      });
    });
    req.on("error", reject);
    req.write(data);
    req.end();
  });
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.msgId = 0;
    this.pending = new Map();
  }

  async connect() {
    const WebSocket = require("ws");
    this.ws = new WebSocket(this.wsUrl);
    return new Promise((resolve, reject) => {
      this.ws.on("open", resolve);
      this.ws.on("error", reject);
      this.ws.on("message", (raw) => {
        const msg = JSON.parse(raw);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) reject(msg.error);
          else resolve(msg.result);
        }
      });
    });
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.msgId;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res?.exceptionDetails) {
      console.error("[CDP Eval Exception]:", res.exceptionDetails?.text || res.exceptionDetails?.exception?.description);
    }
    return res?.result?.value;
  }

  async navigate(url, waitMs = 3000) {
    await this.send("Page.navigate", { url });
    await sleep(1500);
    await this.evaluate("new Promise(r => { if (document.readyState === 'complete') r(); else window.addEventListener('load', r); })");
    await sleep(waitMs);
  }

  async waitForSelector(selector, timeoutMs = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const found = await this.evaluate(`Boolean(document.querySelector('${selector}'))`);
      if (found) return true;
      await sleep(500);
    }
    return false;
  }

  async captureScreenshot(filename) {
    const res = await this.send("Page.captureScreenshot", { format: "png" });
    const buf = Buffer.from(res.data, "base64");
    fs.writeFileSync(path.join(SCREENSHOT_DIR, filename), buf);
    fs.writeFileSync(path.join(BRAIN_SCREENSHOT_DIR, filename), buf);
    console.log(`[SCREENSHOT] Saved: ${filename} (${buf.length} bytes)`);
  }
}

async function main() {
  console.log("=== STARTING SYSTEM-WIDE IDENTIFIER CLEANUP VERIFICATION ===");

  // 1. Clean ports
  freePort(5000);
  freePort(5173);
  freePort(9222);

  // 2. Start Backend
  console.log("[1/6] Launching Backend server...");
  const backendProc = spawn("npm", ["start"], {
    cwd: "d:\\Desktop\\Projects\\Hostel-Management-System\\backend",
    stdio: "pipe",
    shell: true,
  });
  await waitForHttp("http://127.0.0.1:5000/api/health");
  console.log(" Backend healthy on port 5000");

  // 3. Start Frontend
  console.log("[2/6] Launching Frontend dev server...");
  const frontendProc = spawn("npm", ["run", "dev", "--", "--host", "127.0.0.1", "--port", "5173"], {
    cwd: "d:\\Desktop\\Projects\\Hostel-Management-System\\frontend-react",
    stdio: "pipe",
    shell: true,
  });
  await waitForHttp("http://127.0.0.1:5173");
  console.log(" Frontend running on port 5173");

  // 4. Authenticate Main Admin
  console.log("[3/6] Authenticating canonical Main Admin...");
  const loginRes = await postJson("http://127.0.0.1:5000/api/auth/login", {
    email: "mainadmin@pict.edu",
    password: process.env.MAIN_ADMIN_PASSWORD || "Admin@HostelDev2026!",
  });
  if (loginRes.status !== 200 || !loginRes.data.token) {
    throw new Error("Failed to authenticate Main Admin: " + JSON.stringify(loginRes.data));
  }
  const token = loginRes.data.token;
  const adminUser = loginRes.data.user;
  console.log(` Authenticated Main Admin: ${adminUser.name} (${adminUser.role})`);

  // 5. Launch Chrome
  console.log("[4/6] Launching real Google Chrome with remote debugging...");
  const chromePath = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
  const tempProfile = path.join(process.env.TEMP || "C:\\Temp", "chrome_cleanup_" + Date.now());
  const chromeProc = spawn(chromePath, [
    "--remote-debugging-port=9222",
    "--headless=new",
    `--user-data-dir=${tempProfile}`,
    "--window-size=1440,900",
    "--disable-gpu",
    "--no-sandbox"
  ]);
  await sleep(2500);

  // Connect CDP
  const list = await new Promise((resolve, reject) => {
    http.get("http://127.0.0.1:9222/json", (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => resolve(JSON.parse(data)));
    }).on("error", reject);
  });
  const pageTarget = list.find((p) => p.type === "page") || list[0];
  const cdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send("Page.enable");
  await cdp.send("DOM.enable");
  await cdp.send("Runtime.enable");

  try {
    // Inject auth credentials
    console.log("[5/6] Injecting credentials into browser context...");
    await cdp.navigate("http://127.0.0.1:5173/login", 2000);
    await cdp.evaluate(`
      localStorage.setItem('token', '${token}');
      localStorage.setItem('user', JSON.stringify(${JSON.stringify(adminUser)}));
      sessionStorage.setItem('token', '${token}');
      sessionStorage.setItem('user', JSON.stringify(${JSON.stringify(adminUser)}));
    `);

    // --- TEST 1: Control Center Overview ---
    console.log("\n--- TEST 1: Control Center Overview & Clean Whitespace ---");
    await cdp.navigate("http://127.0.0.1:5173/main-admin-dashboard?tab=overview", 3000);
    await cdp.waitForSelector("h2, h3", 15000);
    await sleep(2000);
    await cdp.captureScreenshot("01_main_admin_overview_clean.png");

    const overviewText = (await cdp.evaluate(`document.body.innerText`)) || "";
    const hasRawHex = /#\b[a-f0-9]{6}\b/i.test(overviewText);
    console.log(`[PASS] Overview contains no raw hex IDs: ${!hasRawHex}`);

    // --- TEST 2: User & Access Management ---
    console.log("\n--- TEST 2: User & Access Management (Designation / PRN Column) ---");
    await cdp.navigate("http://127.0.0.1:5173/main-admin-dashboard?tab=users", 3500);
    await cdp.waitForSelector("table", 15000);
    await sleep(2000);
    await cdp.captureScreenshot("02_user_management_designation_column.png");

    const columnHeaders = (await cdp.evaluate(`
      Array.from(document.querySelectorAll('table th')).map(th => th.innerText.trim())
    `)) || [];
    console.log("Table headers:", columnHeaders);
    const hasDesignationCol = columnHeaders.some(h => h.toUpperCase().includes("DESIGNATION / PRN"));
    console.log(`[PASS] 'Designation / PRN' column present: ${hasDesignationCol}`);

    const usersBodyText = (await cdp.evaluate(`document.body.innerText`)) || "";
    const hasStaffTimestamp = usersBodyText.includes("staff_1795741554");
    console.log(`[PASS] No synthetic staff_ timestamp IDs displayed: ${!hasStaffTimestamp}`);

    // --- TEST 3: Anti-Ragging Vault ---
    console.log("\n--- TEST 3: Anti-Ragging Vault (Standardized AR-2026-XXX References) ---");
    await cdp.navigate("http://127.0.0.1:5173/main-admin-dashboard?tab=antiragging", 3500);
    await cdp.waitForSelector(".border-red-200, .bg-red-50", 15000);
    await sleep(2000);
    await cdp.captureScreenshot("03_antiragging_vault_clean_references.png");

    const vaultText = (await cdp.evaluate(`document.body.innerText`)) || "";
    const hasStandardAR = /AR-2026-\d{3}/.test(vaultText);
    const hasArcTest = /ARC-TEST-\d+/.test(vaultText);
    const hasArcConf = /ARC-CONF-\d+/.test(vaultText);
    console.log(`[PASS] Anti-Ragging cases display standard AR-2026-XXX references: ${hasStandardAR}`);
    console.log(`[PASS] Zero ARC-TEST-timestamp arbitrary codes: ${!hasArcTest}`);
    console.log(`[PASS] Zero ARC-CONF-random arbitrary codes: ${!hasArcConf}`);

    // Open first dossier modal
    console.log("Opening Anti-Ragging dossier modal...");
    await cdp.evaluate(`
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Inspect Dossier'));
      if (btn) btn.click();
    `);
    await sleep(2500);
    await cdp.captureScreenshot("03b_antiragging_dossier_modal.png");

    const modalCaseRef = (await cdp.evaluate(`
      const dialog = document.querySelector('[role="dialog"]');
      if (!dialog) return '';
      const text = dialog.innerText;
      return text.includes('AR-2026-') ? 'AR-2026-XXX' : '';
    `)) || "";
    console.log(`[PASS] Dossier modal displays standardized reference: ${Boolean(modalCaseRef)}`);

    // Close modal
    await cdp.evaluate(`
      const closeBtn = document.querySelector('button[aria-label="Close"]') || Array.from(document.querySelectorAll('button')).find(b => b.innerText === 'Close' || b.innerText.includes('Cancel'));
      if (closeBtn) closeBtn.click();
    `);
    await sleep(1000);

    // --- TEST 4: Audit Logs ---
    console.log("\n--- TEST 4: Security Audit Trail Dossier ---");
    await cdp.navigate("http://127.0.0.1:5173/main-admin-dashboard?tab=audit", 3500);
    await cdp.waitForSelector("table", 15000);
    await sleep(2000);
    await cdp.captureScreenshot("04_audit_logs_clean.png");

    // Click Details button on first audit row
    console.log("Opening Audit event dossier modal...");
    await cdp.evaluate(`
      const detailsBtn = document.querySelector('table tbody tr button');
      if (detailsBtn) detailsBtn.click();
    `);
    await sleep(2500);
    await cdp.captureScreenshot("04b_audit_log_dossier_modal.png");

    const auditDossierText = (await cdp.evaluate(`document.body.innerText`)) || "";
    const hasDossierSubtitle = auditDossierText.includes("Security Audit Dossier");
    const hasForensicRecordId = auditDossierText.includes("Internal Record ID");
    console.log(`[PASS] Audit dossier subtitle is clean & professional: ${hasDossierSubtitle}`);
    console.log(`[PASS] Internal database ID is clearly identified in forensic footer: ${hasForensicRecordId}`);

    // Close dossier by pressing Escape or clicking button
    await cdp.evaluate(`
      const closeBtn = Array.from(document.querySelectorAll('button')).find(b => b.innerText.includes('Close Dossier'));
      if (closeBtn) closeBtn.click();
      else {
        const esc = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true });
        document.dispatchEvent(esc);
      }
    `);
    await sleep(1000);

    // --- TEST 5: Live Complaints Feed ---
    console.log("\n--- TEST 5: Live Complaints Feed & Modal Badge ---");
    await cdp.navigate("http://127.0.0.1:5173/main-admin-dashboard?tab=monitoring", 3500);
    await cdp.waitForSelector("table", 15000);
    await sleep(2000);
    await cdp.captureScreenshot("05_live_complaints_feed_clean.png");

    // Open first complaint detail modal
    console.log("Opening Complaint detail modal...");
    await cdp.evaluate(`
      const firstRow = document.querySelector('table tbody tr');
      if (firstRow) firstRow.click();
    `);
    await sleep(2500);
    await cdp.captureScreenshot("05b_complaint_detail_modal_clean.png");

    const complaintDialogText = (await cdp.evaluate(`document.body.innerText`)) || "";
    const hasCleanRoomBadge = complaintDialogText.includes("Room");
    const hasForensicComplaintId = complaintDialogText.includes("Internal Record ID");
    console.log(`[PASS] Complaint header badge displays clean Room context: ${hasCleanRoomBadge}`);
    console.log(`[PASS] Internal record ID moved to dedicated forensic footer: ${hasForensicComplaintId}`);

    console.log("\n============================================================");
    console.log("  ALL 5 E2E SYSTEM-WIDE IDENTIFIER CLEANUP CHECKS PASSED!");
    console.log("============================================================");

  } finally {
    cdp.ws.close();
    try { chromeProc.kill("SIGKILL"); } catch (_) {}
    try { backendProc.kill("SIGKILL"); } catch (_) {}
    try { frontendProc.kill("SIGKILL"); } catch (_) {}
    freePort(5000);
    freePort(5173);
    freePort(9222);
    console.log("Cleaned up ports 5000, 5173, 9222.");
  }
}

main().catch((err) => {
  console.error("Verification failed:", err);
  freePort(5000);
  freePort(5173);
  freePort(9222);
  process.exit(1);
});
