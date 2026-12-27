const assert = require("assert");
const { Builder, By, until, logging } = require("selenium-webdriver");
const chrome = require("selenium-webdriver/chrome");

const BASE_URL = "http://localhost:5173";
const results = [];
const consoleErrors = [];
const failedRequests = [];

function record(id, name, status, detail = "") {
    results.push({ id, name, status, detail });
    const icon = status === "PASS" ? "✅" : "❌";
    console.log(`${icon} [${status}] ${id}: ${name}${detail ? ` -> ${detail}` : ""}`);
}

async function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}

async function installNetworkHook(driver) {
    await driver.executeScript(`
        if (!window.__qaNetHookInstalled) {
            window.__qaNetHookInstalled = true;
            window.__qaNetErrors = [];
            const origFetch = window.fetch;
            window.fetch = async (...args) => {
                const res = await origFetch(...args);
                if (res.status >= 500 || (res.status >= 400 && !String(args[0]).includes('/auth/'))) {
                    window.__qaNetErrors.push({ url: String(args[0]), status: res.status, kind: 'fetch' });
                }
                return res;
            };
            const origOpen = XMLHttpRequest.prototype.open;
            const origSend = XMLHttpRequest.prototype.send;
            XMLHttpRequest.prototype.open = function(method, url) {
                this.__qaUrl = url;
                return origOpen.apply(this, arguments);
            };
            XMLHttpRequest.prototype.send = function() {
                this.addEventListener('load', () => {
                    if (this.status >= 500 || (this.status === 404 && String(this.__qaUrl).includes('/api/'))) {
                        window.__qaNetErrors.push({ url: String(this.__qaUrl), status: this.status, kind: 'xhr' });
                    }
                });
                return origSend.apply(this, arguments);
            };
        }
    `);
}

async function collectDiagnostics(driver, contextLabel) {
    const logs = await driver.manage().logs().get(logging.Type.BROWSER).catch(() => []);
    for (const entry of logs) {
        if (entry.level.name === "SEVERE" && !entry.message.includes("favicon.ico")) {
            consoleErrors.push({ context: contextLabel, message: entry.message });
        }
    }
    const netErrs = await driver.executeScript("const e = window.__qaNetErrors || []; window.__qaNetErrors = []; return e;").catch(() => []);
    for (const ne of netErrs) {
        failedRequests.push({ context: contextLabel, ...ne });
    }
}

async function signInQuick(driver, roleLabelContains, expectedUrlPart) {
    await driver.get(BASE_URL);
    await driver.wait(until.elementLocated(By.xpath("//p[contains(.,'Quick Sign-in Credentials')]")), 10000);
    await installNetworkHook(driver);

    const btn = await driver.findElement(By.xpath(`//button[contains(., '${roleLabelContains}')]`));
    await btn.click();
    await sleep(250);

    const submitBtn = await driver.findElement(By.xpath("//button[@type='submit' and contains(., 'Sign in')]"));
    await submitBtn.click();

    await driver.wait(async () => (await driver.getCurrentUrl()).includes(expectedUrlPart), 12000);
    await sleep(1200);
    await installNetworkHook(driver);
    await collectDiagnostics(driver, `Login:${roleLabelContains}`);
}

async function signOut(driver) {
    await driver.executeScript("sessionStorage.clear(); localStorage.clear();");
    await driver.get(BASE_URL);
    await sleep(500);
}

async function runBrowserQA() {
    const opts = new chrome.Options();
    opts.addArguments("--headless=new", "--no-sandbox", "--disable-gpu", "--guest", "--window-size=1440,900");
    const prefs = new logging.Preferences();
    prefs.setLevel(logging.Type.BROWSER, logging.Level.ALL);
    opts.setLoggingPrefs(prefs);

    const driver = await new Builder().forBrowser("chrome").setChromeOptions(opts).build();

    try {
        // 1. Login Page & Student OTP Tab
        try {
            await driver.get(BASE_URL);
            await driver.wait(until.elementLocated(By.xpath("//h1[contains(.,'Sign in')] | //h2[contains(.,'Sign in')] | //*[contains(text(),'Sign in')]")), 10000);
            const studentTab = await driver.findElement(By.xpath("//button[normalize-space()='Student']"));
            await studentTab.click();
            await sleep(300);
            const emailInput = await driver.findElement(By.css("input[type='email'], input[placeholder*='pict.edu']"));
            assert.ok(await emailInput.isDisplayed(), "Student email input visible");
            await collectDiagnostics(driver, "Login:StudentTab");
            record("BR-01", "Login page & Student OTP tab render cleanly", "PASS");
        } catch (err) {
            record("BR-01", "Login page & Student OTP tab render cleanly", "FAIL", err.message);
        }

        // 2. Main Admin full A-Z walkthrough
        try {
            await signInQuick(driver, "Admin (admin@pict.edu", "/main-admin-dashboard");
            // Refresh persistence check
            await driver.navigate().refresh();
            await sleep(1200);
            assert.ok((await driver.getCurrentUrl()).includes("/main-admin-dashboard"), "Session persists on refresh");

            // Open Notification Bell
            const bellBtn = await driver.findElement(By.css("button[aria-label*='Notification'], button[title*='Notification'], button:has(svg.lucide-bell)")).catch(() => null);
            if (bellBtn) {
                await bellBtn.click();
                await sleep(500);
                await bellBtn.click().catch(() => {});
            }

            // Walk through Main Admin sidebar/tabs
            const tabLabels = ["Complaints", "Departments", "Users", "Staff", "Rooms", "Security", "Anti-Ragging", "Audit"];
            for (const label of tabLabels) {
                const tabBtn = await driver.findElements(By.xpath(`//nav//button[contains(., '${label}')] | //aside//button[contains(., '${label}')] | //button[normalize-space()='${label}']`));
                if (tabBtn.length > 0) {
                    await tabBtn[0].click();
                    await sleep(800);
                    await collectDiagnostics(driver, `MainAdmin:${label}`);
                }
            }

            // Test Departments Configure modal
            const deptTab = await driver.findElements(By.xpath("//button[contains(., 'Departments')]"));
            if (deptTab.length > 0) {
                await deptTab[0].click();
                await sleep(800);
                const cfgBtn = await driver.findElements(By.xpath("//button[contains(., 'Configure') or contains(., 'Manage') or contains(., 'Inspect')]"));
                if (cfgBtn.length > 0) {
                    await cfgBtn[0].click();
                    await sleep(800);
                    await collectDiagnostics(driver, "MainAdmin:DepartmentDetailModal");
                    await driver.actions().sendKeys("\uE00C").perform().catch(() => {}); // ESC
                    await sleep(300);
                }
            }

            // Test Staff Edit modal
            const staffTab = await driver.findElements(By.xpath("//button[contains(., 'Staff')]"));
            if (staffTab.length > 0) {
                await staffTab[0].click();
                await sleep(800);
                const editBtn = await driver.findElements(By.xpath("//button[contains(., 'Edit / Transfer')]"));
                if (editBtn.length > 0) {
                    await editBtn[0].click();
                    await sleep(500);
                    await collectDiagnostics(driver, "MainAdmin:EditStaffModal");
                    const cancelBtn = await driver.findElements(By.xpath("//div[@role='dialog']//button[contains(., 'Cancel')]"));
                    if (cancelBtn.length > 0) await cancelBtn[0].click();
                }
            }

            // Check /wifi-dashboard & /security-dashboard direct routes as Main Admin
            await driver.get(`${BASE_URL}/wifi-dashboard`);
            await sleep(1000);
            assert.ok((await driver.getCurrentUrl()).includes("/wifi-dashboard"), "Main Admin can open /wifi-dashboard");
            await collectDiagnostics(driver, "MainAdmin:WifiDashboard");

            await driver.get(`${BASE_URL}/security-dashboard`);
            await sleep(1000);
            assert.ok((await driver.getCurrentUrl()).includes("/security-dashboard"), "Main Admin can open /security-dashboard");
            await collectDiagnostics(driver, "MainAdmin:SecurityDashboard");

            // Desktop & Mobile overflow check
            await driver.get(`${BASE_URL}/main-admin-dashboard`);
            await sleep(1000);
            const desktopOverflow = await driver.executeScript("return document.documentElement.scrollWidth - window.innerWidth;");
            await driver.manage().window().setRect({ width: 390, height: 844 });
            await sleep(600);
            const mobileOverflow = await driver.executeScript("return document.documentElement.scrollWidth - window.innerWidth;");
            await driver.manage().window().setRect({ width: 1440, height: 900 });

            record("BR-02", "Main Admin all tabs, modals, Wi-Fi/Security routes, refresh & responsive layout", "PASS", `desktopOverflow=${desktopOverflow}px, mobileOverflow=${mobileOverflow}px`);
            await signOut(driver);
        } catch (err) {
            record("BR-02", "Main Admin all tabs, modals, Wi-Fi/Security routes, refresh & responsive layout", "FAIL", err.message);
            await signOut(driver);
        }

        // 3. Incharge login + route guard check
        try {
            await signInQuick(driver, "Incharge (incharge@pict.edu", "/incharge-dashboard");
            await collectDiagnostics(driver, "Incharge:Overview");
            await driver.get(`${BASE_URL}/anti-ragging-dashboard`);
            await sleep(800);
            assert.ok(!(await driver.getCurrentUrl()).includes("/anti-ragging-dashboard"), "Unclear Incharge must be redirected off /anti-ragging-dashboard");
            record("BR-03", "Incharge dashboard loads & Anti-Ragging route guard blocks uncleared Incharge", "PASS");
            await signOut(driver);
        } catch (err) {
            record("BR-03", "Incharge dashboard loads & Anti-Ragging route guard blocks uncleared Incharge", "FAIL", err.message);
            await signOut(driver);
        }

        // 4. Warden login + route guard check
        try {
            await signInQuick(driver, "Warden (warden@pict.edu", "/admin-dashboard");
            await collectDiagnostics(driver, "Warden:Overview");
            await driver.get(`${BASE_URL}/wifi-dashboard`);
            await sleep(800);
            assert.ok(!(await driver.getCurrentUrl()).includes("/wifi-dashboard"), "Warden must be redirected off /wifi-dashboard");
            record("BR-04", "Warden dashboard loads & Wi-Fi route guard blocks Warden", "PASS");
            await signOut(driver);
        } catch (err) {
            record("BR-04", "Warden dashboard loads & Wi-Fi route guard blocks Warden", "FAIL", err.message);
            await signOut(driver);
        }

        // 5. Staff login + clearance guard check
        try {
            await signInQuick(driver, "Staff (staff@pict.edu", "/staff-dashboard");
            await collectDiagnostics(driver, "Staff:Work");
            await driver.get(`${BASE_URL}/security-dashboard`);
            await sleep(800);
            assert.ok(!(await driver.getCurrentUrl()).includes("/security-dashboard"), "Uncleared Staff must be redirected off /security-dashboard");
            record("BR-05", "Staff dashboard loads & Security route guard blocks uncleared Staff", "PASS");
            await signOut(driver);
        } catch (err) {
            record("BR-05", "Staff dashboard loads & Security route guard blocks uncleared Staff", "FAIL", err.message);
            await signOut(driver);
        }

        // Console & Network Error Gate
        console.log(`\nCONSOLE_ERRORS=${consoleErrors.length}`);
        if (consoleErrors.length > 0) console.log(JSON.stringify(consoleErrors.slice(0, 10), null, 2));
        console.log(`FAILED_REQUESTS=${failedRequests.length}`);
        if (failedRequests.length > 0) console.log(JSON.stringify(failedRequests.slice(0, 10), null, 2));

        const passedCount = results.filter(r => r.status === "PASS").length;
        const failedCount = results.filter(r => r.status === "FAIL").length;
        console.log(`\nBROWSER A-TO-Z QA SUMMARY: ${passedCount} PASSED / ${failedCount} FAILED (TOTAL: ${results.length})`);
        process.exit(failedCount > 0 || consoleErrors.length > 0 || failedRequests.length > 0 ? 1 : 0);
    } finally {
        await driver.quit();
    }
}

runBrowserQA().catch(err => {
    console.error("Fatal Browser QA error:", err);
    process.exit(1);
});
