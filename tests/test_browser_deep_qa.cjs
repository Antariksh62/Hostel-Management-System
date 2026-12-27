const assert = require("assert");
const path = require("path");
require("../backend/node_modules/dotenv").config({ path: path.resolve(__dirname, "../backend/.env"), quiet: true });
const mongoose = require("../backend/node_modules/mongoose");
const { Builder, By, until, logging } = require("selenium-webdriver");
const chrome = require("selenium-webdriver/chrome");

const Department = require("../backend/models/Department");
const { User } = require("../backend/models/User");
const Announcement = require("../backend/models/Announcement");

const BASE_URL = "http://localhost:5173";
const results = [];
const consoleErrors = [];
const failedRequests = [];

function record(id, name, status, detail = "") {
    results.push({ id, name, status, detail });
    const icon = status === "PASS" ? "✅" : "❌";
    console.log(`${icon} [${status}] ${id}: ${name}${detail ? ` -> ${detail}` : ""}`);
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function installNetHook(driver) {
    await driver.executeScript(`
        if (!window.__qaNetHook) {
            window.__qaNetHook = true;
            window.__qaNetErrs = [];
            const origFetch = window.fetch;
            window.fetch = async (...args) => {
                const res = await origFetch(...args);
                if (res.status >= 500 || (res.status >= 400 && !String(args[0]).includes('/auth/'))) {
                    window.__qaNetErrs.push({ url: String(args[0]), status: res.status, kind: 'fetch' });
                }
                return res;
            };
            const origOpen = XMLHttpRequest.prototype.open;
            const origSend = XMLHttpRequest.prototype.send;
            XMLHttpRequest.prototype.open = function(m, u) { this.__u = u; return origOpen.apply(this, arguments); };
            XMLHttpRequest.prototype.send = function() {
                this.addEventListener('load', () => {
                    if (this.status >= 500 || (this.status === 404 && String(this.__u).includes('/api/'))) {
                        window.__qaNetErrs.push({ url: String(this.__u), status: this.status, kind: 'xhr' });
                    }
                });
                return origSend.apply(this, arguments);
            };
        }
    `);
}

async function collectDiag(driver, label) {
    const logs = await driver.manage().logs().get(logging.Type.BROWSER).catch(() => []);
    for (const e of logs) {
        if (e.level.name === "SEVERE" && !e.message.includes("favicon.ico")) {
            consoleErrors.push({ context: label, message: e.message });
        }
    }
    const netErrs = await driver.executeScript("const x=window.__qaNetErrs||[]; window.__qaNetErrs=[]; return x;").catch(() => []);
    for (const n of netErrs) failedRequests.push({ context: label, ...n });
}

async function signIn(driver, roleTab, email, password, expectedUrl) {
    await driver.get(BASE_URL);
    await driver.wait(until.elementLocated(By.xpath(`//button[normalize-space()='${roleTab}']`)), 10000);
    await installNetHook(driver);

    await driver.findElement(By.xpath(`//button[normalize-space()='${roleTab}']`)).click();
    await sleep(250);

    const emailEl = await driver.findElement(By.css("input[type='email'], input[name='email']"));
    await emailEl.clear();
    await emailEl.sendKeys(email);
    await driver.findElement(By.xpath("//button[@type='submit']")).click();

    await driver.wait(until.elementLocated(By.css("input[type='password']")), 8000);
    const pwEl = await driver.findElement(By.css("input[type='password']"));
    await pwEl.clear();
    await pwEl.sendKeys(password);
    await driver.findElement(By.xpath("//button[@type='submit']")).click();

    await driver.wait(async () => (await driver.getCurrentUrl()).includes(expectedUrl), 12000);
    await sleep(1000);
    await installNetHook(driver);
    await collectDiag(driver, `SignIn:${email}`);
}

async function signOut(driver) {
    await driver.executeScript("sessionStorage.clear(); localStorage.clear();");
    await driver.get(BASE_URL);
    await sleep(400);
}

(async () => {
    const ts = Date.now();
    const deptName = `Campus Elevator Ops ${ts}`;
    const deptCode = `CELEV_${String(ts).slice(-6)}`;
    const staffEmail = `qa_lift_${ts}@pict.edu`;
    const staffPass = "QaPass@123!";
    const annTitle = `QA Browser Announcement ${ts}`;

    await mongoose.connect(process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB");

    const opts = new chrome.Options();
    opts.addArguments("--no-sandbox", "--disable-gpu", "--guest", "--window-size=1440,900");
    const prefs = new logging.Preferences();
    prefs.setLevel(logging.Type.BROWSER, logging.Level.ALL);
    opts.setLoggingPrefs(prefs);

    const driver = await new Builder().forBrowser("chrome").setChromeOptions(opts).build();

    try {
        // 1. Login as Main Admin & Create New Department -> Edit Policy -> Verify Persistence
        let createdDeptId = null;
        await signIn(driver, "Admin", "admin@pict.edu", "Admin@123", "/main-admin-dashboard");

        try {
            // Open Departments tab
            await driver.get(`${BASE_URL}/main-admin-dashboard?tab=departments`);
            await sleep(900);

            // Click Add Department
            const createDeptBtn = await driver.findElement(By.xpath("//button[contains(., 'Add Department') or contains(., 'New Department')]"));
            await createDeptBtn.click();
            await sleep(500);

            const dialog = await driver.findElement(By.css("div[role='dialog']"));
            await dialog.findElement(By.css("input[placeholder*='Elevator']")).sendKeys(deptName);
            await dialog.findElement(By.css("input[placeholder*='ELEVATORS']")).sendKeys(deptCode);
            const catInput = await dialog.findElement(By.css("input[placeholder*='Comma separated']"));
            await catInput.sendKeys("Lift Stuck, Lift Light");

            await dialog.findElement(By.xpath(".//button[@type='submit']")).click();
            await sleep(1200);
            await collectDiag(driver, "MainAdmin:CreateDepartment");

            const deptDoc = await Department.findOne({ code: deptCode }).lean();
            assert.ok(deptDoc, "New department must exist in MongoDB");
            createdDeptId = deptDoc._id;

            // Reload & verify persistence
            await driver.navigate().refresh();
            await sleep(1000);
            const bodyText = await driver.executeScript("return document.body.innerText;");
            assert.ok(bodyText.includes(deptName), "Created department visible after reload");
            record("DEEP-01", "Main Admin creates new department & verifies UI/DB persistence across reload", "PASS", deptCode);
        } catch (err) {
            record("DEEP-01", "Main Admin creates new department & verifies UI/DB persistence across reload", "FAIL", err.message);
        }

        // 2. Create Login Credentials for that Department via Staff UI -> Sign Out -> Login as New Staff!
        try {
            await driver.get(`${BASE_URL}/main-admin-dashboard?tab=staff`);
            await sleep(900);

            const addStaffBtn = await driver.findElement(By.xpath("//button[contains(., 'Add Staff') or contains(., 'Create Staff') or contains(., 'Onboard Staff')]"));
            await addStaffBtn.click();
            await sleep(600);

            const modal = await driver.findElement(By.css("div[role='dialog']"));
            await modal.findElement(By.css("input[placeholder='e.g. Ramesh Kumar']")).sendKeys(`QA Lift Tech ${ts}`);
            await modal.findElement(By.css("input[placeholder='ramesh.kumar@hostel.pict.edu']")).sendKeys(staffEmail);
            await modal.findElement(By.css("input[placeholder='Minimum 6 characters']")).sendKeys(staffPass);

            // Select our newly created department in dropdown if present
            const deptSelects = await modal.findElements(By.css("select"));
            for (const sel of deptSelects) {
                const optsEls = await sel.findElements(By.css("option"));
                for (const o of optsEls) {
                    const txt = await o.getText();
                    if (txt.includes(deptName) || txt.includes(deptCode)) {
                        await o.click();
                        break;
                    }
                }
            }

            const submitStaffBtn = await modal.findElement(By.xpath(".//button[@type='submit' or contains(., 'Create Staff') or contains(., 'Add Staff')]"));
            await submitStaffBtn.click();
            await sleep(1500);
            await collectDiag(driver, "MainAdmin:CreateStaffForNewDept");

            const createdStaff = await User.findOne({ email: staffEmail }).lean();
            assert.ok(createdStaff, "New staff account must exist in MongoDB");

            // Sign out and login as the newly created department staff!
            await signOut(driver);
            await signIn(driver, "Staff", staffEmail, staffPass, "/staff-dashboard");
            const staffBody = await driver.executeScript("return document.body.innerText;");
            assert.ok(staffBody.includes("QA Lift Tech") || (await driver.getCurrentUrl()).includes("/staff-dashboard"), "New staff logged into /staff-dashboard");
            await collectDiag(driver, "NewDeptStaff:Dashboard");
            record("DEEP-02", "Create login credentials for new department & login as that staff member", "PASS", staffEmail);
            await signOut(driver);
        } catch (err) {
            record("DEEP-02", "Create login credentials for new department & login as that staff member", "FAIL", err.message);
            await signOut(driver);
        }

        // 3. Main Admin remaining deep tabs: Users / Access Clearances / Rooms Layout Manager / Announcements / Audit Logs / Security / Wi-Fi
        try {
            await signIn(driver, "Admin", "admin@pict.edu", "Admin@123", "/main-admin-dashboard");

            // Users + subviews (RBAC, Clearances, Audit)
            await driver.get(`${BASE_URL}/main-admin-dashboard?tab=users`);
            await sleep(900);
            await collectDiag(driver, "MainAdmin:UsersDirectory");
            for (const sub of ["Roles & Permissions", "Clearances", "Audit"]) {
                const subBtn = await driver.findElements(By.xpath(`//button[contains(., '${sub}')]`));
                if (subBtn.length > 0) {
                    await subBtn[0].click();
                    await sleep(700);
                    await collectDiag(driver, `MainAdmin:Users:${sub}`);
                }
            }

            // Residents / Rooms Layout Manager
            await driver.get(`${BASE_URL}/main-admin-dashboard?tab=residents`);
            await sleep(900);
            await collectDiag(driver, "MainAdmin:ResidentsRooms");

            // Audit & Announcements -> create announcement -> verify in list
            await driver.get(`${BASE_URL}/main-admin-dashboard?tab=audit`);
            await sleep(900);
            const annTitleEl = await driver.findElement(By.css("input[placeholder='Announcement title']"));
            await annTitleEl.sendKeys(annTitle);
            await driver.findElement(By.css("input[placeholder='Message body']")).sendKeys("Automated deep browser QA test");
            await driver.findElement(By.xpath("//button[contains(., 'Publish Announcement')]")).click();
            await sleep(1000);
            await collectDiag(driver, "MainAdmin:PublishAnnouncement");

            const annDoc = await Announcement.findOne({ title: annTitle }).lean();
            assert.ok(annDoc, "Announcement persisted in MongoDB");

            // Wi-Fi & Security routes
            await driver.get(`${BASE_URL}/wifi-dashboard`);
            await sleep(900);
            await collectDiag(driver, "MainAdmin:WifiDashboard");
            await driver.get(`${BASE_URL}/security-dashboard`);
            await sleep(900);
            await collectDiag(driver, "MainAdmin:SecurityDashboard");

            record("DEEP-03", "Main Admin Users/RBAC/Clearances, Rooms Layout, Announcements, Wi-Fi & Security deep check", "PASS");
            await signOut(driver);
        } catch (err) {
            record("DEEP-03", "Main Admin Users/RBAC/Clearances, Rooms Layout, Announcements, Wi-Fi & Security deep check", "FAIL", err.message);
            await signOut(driver);
        }

        // 4. Incharge, Warden, Staff role dashboards + guard checks
        for (const [id, tab, email, url, blockedUrl] of [
            ["DEEP-04", "Incharge", "incharge@pict.edu", "/incharge-dashboard", "/anti-ragging-dashboard"],
            ["DEEP-05", "Warden", "warden@pict.edu", "/admin-dashboard", "/wifi-dashboard"],
            ["DEEP-06", "Staff", "staff@pict.edu", "/staff-dashboard", "/security-dashboard"]
        ]) {
            try {
                await signIn(driver, tab, email, "Admin@123", url);
                await driver.get(`${BASE_URL}${blockedUrl}`);
                await sleep(700);
                assert.ok(!(await driver.getCurrentUrl()).includes(blockedUrl), `${tab} must be blocked from ${blockedUrl}`);
                await collectDiag(driver, `Role:${tab}`);
                record(id, `${tab} (${email}) dashboard & route guard (${blockedUrl} blocked)`, "PASS");
                await signOut(driver);
            } catch (err) {
                record(id, `${tab} (${email}) dashboard & route guard (${blockedUrl} blocked)`, "FAIL", err.message);
                await signOut(driver);
            }
        }

        console.log(`\nCONSOLE_ERRORS=${consoleErrors.length}`);
        if (consoleErrors.length > 0) console.log(JSON.stringify(consoleErrors.slice(0, 10), null, 2));
        console.log(`FAILED_REQUESTS=${failedRequests.length}`);
        if (failedRequests.length > 0) console.log(JSON.stringify(failedRequests.slice(0, 10), null, 2));

        const passN = results.filter(r => r.status === "PASS").length;
        const failN = results.filter(r => r.status === "FAIL").length;
        console.log(`\nDEEP BROWSER QA SUMMARY: ${passN} PASSED / ${failN} FAILED (TOTAL: ${results.length})`);
        process.exit(failN > 0 || consoleErrors.length > 0 || failedRequests.length > 0 ? 1 : 0);
    } finally {
        await User.deleteOne({ email: staffEmail }).catch(() => {});
        await Department.deleteOne({ code: deptCode }).catch(() => {});
        await Announcement.deleteOne({ title: annTitle }).catch(() => {});
        await mongoose.disconnect().catch(() => {});
        await driver.quit();
    }
})();
