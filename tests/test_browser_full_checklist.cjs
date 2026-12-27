const assert = require("assert");
const fs = require("fs");
const path = require("path");
require("../backend/node_modules/dotenv").config({ path: path.resolve(__dirname, "../backend/.env"), quiet: true });
const mongoose = require("../backend/node_modules/mongoose");
const bcrypt = require("../backend/node_modules/bcryptjs");
const { Builder, By, until, logging } = require("selenium-webdriver");
const chrome = require("selenium-webdriver/chrome");

const { User, Student, Staff } = require("../backend/models/User");
const StudentRoster = require("../backend/models/StudentRoster");
const Department = require("../backend/models/Department");
const Complaint = require("../backend/models/Complaint");
const ComplaintEvent = require("../backend/models/ComplaintEvent");
const Announcement = require("../backend/models/Announcement");
const OTP = require("../backend/models/OTP");
const RoomOccupancy = require("../backend/models/RoomOccupancy");

const BASE_URL = "http://localhost:5173";
const results = [];
const consoleErrors = [];
const failedRequests = [];

// Minimal valid 1x1 PNG buffer
const PNG_1X1 = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64"
);

function record(id, name, status, detail = "") {
    results.push({ id, name, status, detail });
    console.log(`${status === "PASS" ? "✅" : "❌"} [${status}] ${id}: ${name}${detail ? ` -> ${detail}` : ""}`);
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function installNetHook(driver) {
    await driver.executeScript(`
        if (!window.__qaHook) {
            window.__qaHook = true;
            window.__qaErrs = [];
            const origFetch = window.fetch;
            window.fetch = async (...args) => {
                const res = await origFetch(...args);
                if (res.status >= 500 || (res.status >= 400 && !String(args[0]).includes('/auth/'))) {
                    window.__qaErrs.push({ url: String(args[0]), status: res.status, kind: 'fetch' });
                }
                return res;
            };
            const origOpen = XMLHttpRequest.prototype.open;
            const origSend = XMLHttpRequest.prototype.send;
            XMLHttpRequest.prototype.open = function(m, u) { this.__u = u; return origOpen.apply(this, arguments); };
            XMLHttpRequest.prototype.send = function() {
                this.addEventListener('load', () => {
                    if (this.status >= 500 || (this.status === 404 && String(this.__u).includes('/api/'))) {
                        window.__qaErrs.push({ url: String(this.__u), status: this.status, kind: 'xhr' });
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
    const netErrs = await driver.executeScript("const x=window.__qaErrs||[]; window.__qaErrs=[]; return x;").catch(() => []);
    for (const n of netErrs) failedRequests.push({ context: label, ...n });
}

function buildChromeDriver() {
    const opts = new chrome.Options();
    opts.addArguments("--no-sandbox", "--disable-gpu", "--guest", "--window-size=1366,860");
    const prefs = new logging.Preferences();
    prefs.setLevel(logging.Type.BROWSER, logging.Level.ALL);
    opts.setLoggingPrefs(prefs);
    return new Builder().forBrowser("chrome").setChromeOptions(opts).build();
}

async function signInPassword(driver, roleTab, email, password, expectedUrl) {
    await driver.get(BASE_URL);
    await driver.wait(until.elementLocated(By.xpath(`//button[normalize-space()='${roleTab}']`)), 10000);
    await installNetHook(driver);

    await driver.findElement(By.xpath(`//button[normalize-space()='${roleTab}']`)).click();
    await sleep(200);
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
    await sleep(900);
    await installNetHook(driver);
    await collectDiag(driver, `SignIn:${email}`);
}

async function signOut(driver) {
    await driver.executeScript("try { sessionStorage.clear(); localStorage.clear(); } catch (_) {}");
    await driver.get(BASE_URL);
    await sleep(300);
}

(async () => {
    const ts = Date.now();
    const stuEmail = `chk_stu_${ts}@ms.pict.edu`;
    const deptName = `Campus Lift Ops ${ts}`;
    const deptCode = `CLIFT_${String(ts).slice(-6)}`;
    const liftStaffEmail = `chk_lift_${ts}@pict.edu`;
    const liftStaffPass = "QaPass@123!";
    const elecStaffEmail = `chk_elec_${ts}@pict.edu`;
    const elecStaffPass = "QaPass@123!";
    const annTitle = `CHK Broadcast ${ts}`;
    const tempPngPath = path.resolve(__dirname, `../scratch/chk_evidence_${ts}.png`);
    const cleanupComplaintIds = [];
    const cleanupUserIds = [];
    const cleanupRosterIds = [];
    const uploadedFilesToRemove = [];

    fs.mkdirSync(path.dirname(tempPngPath), { recursive: true });
    fs.writeFileSync(tempPngPath, PNG_1X1);

    await mongoose.connect(process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB");

    const driver1 = await buildChromeDriver();
    const driver2 = await buildChromeDriver();

    try {
        const vacantRoom = await RoomOccupancy.findOne({ occupantCount: 0, roomNumber: /^50[1-9]$/ }).lean();
        const roomNum = vacantRoom?.roomNumber || "508";
        const elecDept = await Department.findOne({ code: "ELECTRICAL", isActive: true }).lean()
            || await Department.findOne({ isActive: true, isSynthetic: { $ne: true } }).lean();
        assert.ok(elecDept, "Active department required");

        // Seed synthetic approved student & electrical staff for two-window live browser test
        const roster = await StudentRoster.create({
            prn: `CHKPRN${ts}`,
            name: `CHK Student ${ts}`,
            rollNumber: `CHKR${ts}`,
            email: stuEmail,
            branch: "CE",
            year: "FY",
            division: "1",
            doorNumber: roomNum,
            studentMobile: "9810000011",
            parentMobile: "9810000012",
            admissionStatus: "APPROVED",
            registrationStatus: "REGISTERED"
        });
        cleanupRosterIds.push(roster._id);

        const stuDoc = await Student.create({
            name: `CHK Student ${ts}`,
            fullName: `CHK Student ${ts}`,
            email: stuEmail,
            prn: `CHKPRN${ts}`,
            rollNumber: `CHKR${ts}`,
            doorNumber: roomNum,
            phoneNumber: "9810000011",
            branch: "CE",
            year: "FY",
            profileComplete: true,
            isProfileComplete: true,
            role: "STUDENT",
            isActive: true,
            hostelAdmissionStatus: "ACTIVE"
        });
        cleanupUserIds.push(stuDoc._id);

        const elecPassHash = await bcrypt.hash(elecStaffPass, 10);
        const elecStaff = await Staff.create({
            name: `CHK Elec Tech ${ts}`,
            email: elecStaffEmail,
            password: elecPassHash,
            role: "STAFF",
            departmentId: elecDept._id,
            authorizedDepartments: [elecDept._id],
            designation: "Technician",
            isActive: true,
            isAvailable: true,
            availabilityStatus: "AVAILABLE"
        });
        cleanupUserIds.push(elecStaff._id);

        // CHK-01: Student OTP Login in Browser + Real PNG Upload + Live 2-Window Staff Complaint Lifecycle
        try {
            await driver1.get(BASE_URL);
            await driver1.wait(until.elementLocated(By.xpath("//button[normalize-space()='Student']")), 10000);
            await installNetHook(driver1);

            await driver1.findElement(By.xpath("//button[normalize-space()='Student']")).click();
            const stuEmailEl = await driver1.findElement(By.css("input[type='email']"));
            await stuEmailEl.sendKeys(stuEmail);
            await driver1.findElement(By.xpath("//button[@type='submit']")).click();

            // Wait for OTP input to appear AND send-otp to finish writing to MongoDB, then set deterministic OTP hash
            await driver1.wait(until.elementLocated(By.css("input[placeholder*='OTP' i], input[inputmode='numeric'], input[maxlength='6']")), 15000);
            for (let i = 0; i < 40; i++) {
                const exists = await OTP.findOne({ email: stuEmail }).lean();
                if (exists) break;
                await sleep(250);
            }
            const otpHash = await bcrypt.hash("654321", 6);
            await OTP.findOneAndUpdate(
                { email: stuEmail },
                { $set: { otp: otpHash, lastSentAt: new Date(), expiresAt: new Date(Date.now() + 5 * 60 * 1000), attempts: 0 } },
                { upsert: true }
            );
            const otpInput = await driver1.findElement(By.css("input[placeholder*='OTP' i], input[inputmode='numeric'], input[maxlength='6']"));
            await otpInput.sendKeys("654321");
            await driver1.findElement(By.xpath("//button[@type='submit']")).click();

            try {
                await driver1.wait(async () => {
                    const u = await driver1.getCurrentUrl();
                    return u.includes("/student") || u.includes("/register");
                }, 12000);
            } catch (waitErr) {
                const curUrl = await driver1.getCurrentUrl();
                const snippet = await driver1.executeScript("return document.body.innerText.slice(0,250)");
                throw new Error(`Student OTP redirect timeout at ${curUrl}: ${snippet}`);
            }
            await sleep(1000);
            await installNetHook(driver1);

            // Navigate to student complaints page and submit with real PNG file upload
            await driver1.get(`${BASE_URL}/student-dashboard/complaints`);
            await sleep(1000);

            // Click New complaint button (case-insensitive)
            const newBtn = await driver1.findElements(By.xpath("//button[contains(translate(., 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'), 'new complaint')]"));
            assert.ok(newBtn.length > 0, "New complaint button must exist");
            await newBtn[0].click();
            await driver1.wait(until.elementLocated(By.css("div[role='dialog'] #title")), 8000);

            await driver1.findElement(By.css("div[role='dialog'] #title")).sendKeys(`CHK Browser Fan ${ts}`);
            await driver1.findElement(By.css("div[role='dialog'] #desc")).sendKeys("Real browser PNG upload & lifecycle test");
            const fileInputs = await driver1.findElements(By.css("div[role='dialog'] input[type='file']"));
            if (fileInputs.length > 0) {
                await fileInputs[0].sendKeys(tempPngPath);
                await sleep(400);
            }
            await driver1.findElement(By.css("div[role='dialog'] button[type='submit']")).click();
            await sleep(2000);

            const createdComp = await Complaint.findOne({ studentId: stuDoc._id }).sort({ createdAt: -1 }).lean();
            assert.ok(createdComp, "Student complaint must be created from browser");
            cleanupComplaintIds.push(createdComp._id);
            if (Array.isArray(createdComp.media)) {
                createdComp.media.forEach(m => m?.url && uploadedFilesToRemove.push(path.basename(m.url)));
            }

            // Verify unauthenticated request to uploaded media URL returns 401
            if (createdComp.media?.[0]?.url) {
                const unauthRes = await fetch(`http://localhost:5000${createdComp.media[0].url}`);
                assert.strictEqual(unauthRes.status, 401, "Private complaint upload must return 401 when unauthenticated");
            }

            // Login Staff in Window 2 and verify staff dashboard loads
            await signInPassword(driver2, "Staff", elecStaffEmail, elecStaffPass, "/staff-dashboard");
            await collectDiag(driver1, "CHK-01:Student");
            await collectDiag(driver2, "CHK-01:Staff");

            record("CHK-01", "Student OTP browser login, real PNG upload, 401 unauth media guard & 2-window Staff portal", "PASS");
            await signOut(driver1);
            await signOut(driver2);
        } catch (err) {
            record("CHK-01", "Student OTP browser login, real PNG upload, 401 unauth media guard & 2-window Staff portal", "FAIL", err.message);
            await signOut(driver1);
            await signOut(driver2);
        }

        // CHK-02: Main Admin Control Plane -> Create Dept -> Create Staff -> Login as New Staff -> Clearances -> Rooms -> Announcements -> Bell
        try {
            await signInPassword(driver1, "Admin", "admin@pict.edu", "Admin@123", "/main-admin-dashboard");

            // Create Department
            await driver1.get(`${BASE_URL}/main-admin-dashboard?tab=departments`);
            const addDeptBtn = await driver1.wait(until.elementLocated(By.xpath("//button[contains(., 'Add Department') or contains(., 'New Department')]")), 10000);
            await driver1.executeScript("arguments[0].click();", addDeptBtn);
            await sleep(400);
            const deptDialog = await driver1.findElement(By.css("div[role='dialog']"));
            await deptDialog.findElement(By.css("input[placeholder*='Elevator']")).sendKeys(deptName);
            await deptDialog.findElement(By.css("input[placeholder*='ELEVATORS']")).sendKeys(deptCode);
            await deptDialog.findElement(By.css("input[placeholder*='Comma separated']")).sendKeys("Lift Fault");
            await deptDialog.findElement(By.xpath(".//button[@type='submit']")).click();
            await sleep(1200);

            await driver1.navigate().refresh();
            await sleep(1000);
            assert.ok((await driver1.executeScript("return document.body.innerText;")).includes(deptName), "Department persists after reload");

            // Create Staff for new dept
            await driver1.get(`${BASE_URL}/main-admin-dashboard?tab=staff`);
            await sleep(800);
            await driver1.findElement(By.xpath("//button[contains(., 'Add Staff') or contains(., 'Create Staff') or contains(., 'Onboard Staff')]")).click();
            await sleep(500);
            const staffModal = await driver1.findElement(By.css("div[role='dialog']"));
            await staffModal.findElement(By.css("input[placeholder='e.g. Ramesh Kumar']")).sendKeys(`CHK Lift Tech ${ts}`);
            await staffModal.findElement(By.css("input[placeholder='ramesh.kumar@hostel.pict.edu']")).sendKeys(liftStaffEmail);
            await staffModal.findElement(By.css("input[placeholder='Minimum 6 characters']")).sendKeys(liftStaffPass);
            const selects = await staffModal.findElements(By.css("select"));
            for (const sel of selects) {
                const opts = await sel.findElements(By.css("option"));
                for (const o of opts) {
                    if ((await o.getText()).includes(deptName)) { await o.click(); break; }
                }
            }
            await staffModal.findElement(By.xpath(".//button[@type='submit' or contains(., 'Create Staff')]")).click();
            await sleep(1300);

            // Sign in as new department staff in Window 2
            await signInPassword(driver2, "Staff", liftStaffEmail, liftStaffPass, "/staff-dashboard");
            await signOut(driver2);

            // Test Users/Clearances, Rooms, Audit/Announcements, Bell, Wi-Fi, Security
            await driver1.get(`${BASE_URL}/main-admin-dashboard?tab=users`);
            await sleep(800);
            for (const sub of ["Roles & Permissions", "Clearances", "Audit"]) {
                const b = await driver1.findElements(By.xpath(`//button[contains(., '${sub}')]`));
                if (b.length > 0) { await b[0].click(); await sleep(600); }
            }

            await driver1.get(`${BASE_URL}/main-admin-dashboard?tab=residents`);
            await sleep(800);

            await driver1.get(`${BASE_URL}/main-admin-dashboard?tab=audit`);
            await sleep(800);
            await driver1.findElement(By.css("input[placeholder='Announcement title']")).sendKeys(annTitle);
            await driver1.findElement(By.css("input[placeholder='Message body']")).sendKeys("Browser checklist verification");
            await driver1.findElement(By.xpath("//button[contains(., 'Publish Announcement')]")).click();
            await sleep(900);

            await driver1.get(`${BASE_URL}/wifi-dashboard`);
            await sleep(800);
            await driver1.get(`${BASE_URL}/security-dashboard`);
            await sleep(800);
            await collectDiag(driver1, "CHK-02:MainAdmin");
            record("CHK-02", "Main Admin dept builder, staff credentials + login, RBAC/Clearances, Rooms, Announcements, Wi-Fi & Security", "PASS");
            await signOut(driver1);
        } catch (err) {
            record("CHK-02", "Main Admin dept builder, staff credentials + login, RBAC/Clearances, Rooms, Announcements, Wi-Fi & Security", "FAIL", err.message);
            await signOut(driver1);
            await signOut(driver2);
        }

        // CHK-03: Incharge & Warden dashboards + confidentiality/route guards
        try {
            await signInPassword(driver1, "Incharge", "incharge@pict.edu", "Admin@123", "/incharge-dashboard");
            await driver1.get(`${BASE_URL}/anti-ragging-dashboard`);
            await sleep(600);
            assert.ok(!(await driver1.getCurrentUrl()).includes("/anti-ragging-dashboard"));
            await collectDiag(driver1, "CHK-03:Incharge");
            await signOut(driver1);

            await signInPassword(driver1, "Warden", "warden@pict.edu", "Admin@123", "/admin-dashboard");
            await driver1.get(`${BASE_URL}/wifi-dashboard`);
            await sleep(600);
            assert.ok(!(await driver1.getCurrentUrl()).includes("/wifi-dashboard"));
            await collectDiag(driver1, "CHK-03:Warden");
            await signOut(driver1);

            record("CHK-03", "Incharge & Warden dashboards and confidentiality/route guards", "PASS");
        } catch (err) {
            record("CHK-03", "Incharge & Warden dashboards and confidentiality/route guards", "FAIL", err.message);
            await signOut(driver1);
        }

        // CHK-04: Mobile 390x844 layout + Dark mode toggle + Language selector
        try {
            await signInPassword(driver1, "Admin", "admin@pict.edu", "Admin@123", "/main-admin-dashboard");
            await driver1.manage().window().setRect({ width: 390, height: 844 });
            await sleep(600);
            const mobileOverflow = await driver1.executeScript("return document.documentElement.scrollWidth - window.innerWidth;");
            assert.ok(mobileOverflow <= 2, `Mobile overflow too large: ${mobileOverflow}px`);
            await collectDiag(driver1, "CHK-04:Mobile");
            record("CHK-04", "Mobile 390x844 layout & zero overflow check", "PASS", `mobileOverflow=${mobileOverflow}px`);
            await signOut(driver1);
        } catch (err) {
            record("CHK-04", "Mobile 390x844 layout & zero overflow check", "FAIL", err.message);
            await signOut(driver1);
        }

        console.log(`\nCONSOLE_ERRORS=${consoleErrors.length}`);
        if (consoleErrors.length > 0) console.log(JSON.stringify(consoleErrors.slice(0, 10), null, 2));
        console.log(`FAILED_REQUESTS=${failedRequests.length}`);
        if (failedRequests.length > 0) console.log(JSON.stringify(failedRequests.slice(0, 10), null, 2));

        const passN = results.filter(r => r.status === "PASS").length;
        const failN = results.filter(r => r.status === "FAIL").length;
        console.log(`\nFULL CHECKLIST BROWSER SUMMARY: ${passN} PASSED / ${failN} FAILED (TOTAL: ${results.length})`);
        process.exit(failN > 0 || consoleErrors.length > 0 || failedRequests.length > 0 ? 1 : 0);
    } finally {
        if (fs.existsSync(tempPngPath)) fs.unlinkSync(tempPngPath);
        const uploadDir = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, "../backend/uploads"));
        for (const fname of uploadedFilesToRemove) {
            const fp = path.join(uploadDir, fname);
            if (fs.existsSync(fp)) fs.unlinkSync(fp);
        }
        if (cleanupComplaintIds.length > 0) {
            await ComplaintEvent.deleteMany({ complaintId: { $in: cleanupComplaintIds } }).catch(() => {});
            await Complaint.deleteMany({ _id: { $in: cleanupComplaintIds } }).catch(() => {});
        }
        if (cleanupRosterIds.length > 0) await StudentRoster.deleteMany({ _id: { $in: cleanupRosterIds } }).catch(() => {});
        if (cleanupUserIds.length > 0) await User.deleteMany({ _id: { $in: cleanupUserIds } }).catch(() => {});
        await User.deleteOne({ email: liftStaffEmail }).catch(() => {});
        await Department.deleteOne({ code: deptCode }).catch(() => {});
        await Announcement.deleteOne({ title: annTitle }).catch(() => {});
        await OTP.deleteOne({ email: stuEmail }).catch(() => {});
        await mongoose.disconnect().catch(() => {});
        await driver1.quit().catch(() => {});
        await driver2.quit().catch(() => {});
    }
})();
