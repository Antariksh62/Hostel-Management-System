/**
 * Self-contained backend unit & syntax smoke tests (no live server or DB required).
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const BACKEND_ROOT = path.resolve(__dirname, "..");
const CHECK_DIRS = ["config", "controllers", "middleware", "models", "routes", "services", "utils"];

let passed = 0;
function check(name, fn) {
    fn();
    console.log(`✅ [PASS] ${name}`);
    passed++;
}

async function run() {
    // 1. Syntax check all backend source files
    check("Backend JS syntax check across all modules", () => {
        const files = [path.join(BACKEND_ROOT, "server.js"), path.join(BACKEND_ROOT, "socket.js")];
        for (const dir of CHECK_DIRS) {
            const fullDir = path.join(BACKEND_ROOT, dir);
            if (!fs.existsSync(fullDir)) continue;
            for (const entry of fs.readdirSync(fullDir)) {
                if (entry.endsWith(".js") || entry.endsWith(".cjs")) {
                    files.push(path.join(fullDir, entry));
                }
            }
        }
        for (const file of files) {
            execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
        }
    });

    // 2. Sanitize helpers
    check("sanitize.js escapes regexes and detects NoSQL/prototype keys", () => {
        const { escapeRegex, hasDangerousMongoKeys } = require("../utils/sanitize");
        assert.strictEqual(escapeRegex("a+b(c).*?"), "a\\+b\\(c\\)\\.\\*\\?");
        assert.strictEqual(hasDangerousMongoKeys({ a: { $ne: 1 } }), true);
        assert.strictEqual(hasDangerousMongoKeys({ "status[$ne]": "Resolved" }), true);
        assert.strictEqual(hasDangerousMongoKeys(JSON.parse('{"__proto__":{"admin":true}}')), true);
        assert.strictEqual(hasDangerousMongoKeys({ "Sr. No": "1", status: "Pending" }), false);
    });

    // 3. Env validator rejects insecure production config
    check("envValidator.js enforces production secret & URI constraints", () => {
        const { validateEnvironment } = require("../config/envValidator");
        assert.throws(() => validateEnvironment({
            NODE_ENV: "production",
            JWT_SECRET: "hostel_pict_jwt_super_secret_2024",
            JWT_REFRESH_SECRET: "short",
            MONGO_URI: "mongodb://127.0.0.1:27017/hostelDB",
            PORT: "5000"
        }), /Production startup aborted/);
    });

    // 4. AsyncLocalStorage requestContext propagation
    const { runWithRequestContext, getRequestContext } = require("../utils/requestContext");
    await runWithRequestContext({ requestId: "smoke-req-id" }, async () => {
        await new Promise((r) => setTimeout(r, 5));
        assert.strictEqual(getRequestContext()?.requestId, "smoke-req-id");
    });
    console.log("✅ [PASS] requestContext.js preserves requestId across async boundaries");
    passed++;

    // 5. Complaint lifecycle state machine & version check
    check("complaintLifecycleService.js enforces permitted transitions & version conflicts", () => {
        const { validateTransition, checkVersionConflict } = require("../services/complaintLifecycleService");
        assert.strictEqual(validateTransition("Pending", "Resolved").valid, false);
        assert.strictEqual(validateTransition("Pending", "In Progress").valid, true);
        assert.strictEqual(validateTransition("Resolved", "Reopened").valid, true);
        assert.strictEqual(checkVersionConflict({ __v: 2 }, 1).hasConflict, true);
        assert.strictEqual(checkVersionConflict({ __v: 2 }, 2).hasConflict, false);
    });

    // 6. Anti-Ragging access single source of truth
    check("antiRaggingAccess.js honors grants and explicit revocations", () => {
        const { hasAntiRaggingAccess } = require("../utils/antiRaggingAccess");
        assert.strictEqual(hasAntiRaggingAccess({ role: "MAIN_ADMIN" }), true);
        assert.strictEqual(hasAntiRaggingAccess({ role: "MAIN_ADMIN", revokedPermissions: ["ANTIRAGGING:VIEW"] }), false);
        assert.strictEqual(hasAntiRaggingAccess({ role: "INCHARGE" }), true);
        assert.strictEqual(hasAntiRaggingAccess({ role: "ANTI_RAGGING" }), false);
        assert.strictEqual(hasAntiRaggingAccess({ role: "ANTI_RAGGING", dashboardPermissions: ["ANTI_RAGGING"] }), true);
    });

    console.log(`\nSmoke tests complete: ${passed} passed, 0 failed.`);
}

run().catch((err) => {
    console.error("❌ Smoke test failed:", err);
    process.exit(1);
});
