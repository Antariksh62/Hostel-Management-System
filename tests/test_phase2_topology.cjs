/**
 * PHASE 2.2 — Physical layout & capacity manager.
 * Requires the backend running on :5000 against the MONGO_URI in backend/.env.
 * Creates uniquely-numbered test rooms (retired through the API before cleanup) and test residents.
 */
const assert = require("assert");
const http = require("http");
const path = require("path");
require("../backend/node_modules/dotenv").config({ path: path.resolve(__dirname, "../backend/.env"), quiet: true });
const mongoose = require("../backend/node_modules/mongoose");
const jwt = require("../backend/node_modules/jsonwebtoken");

const { User, Student } = require("../backend/models/User");
const HostelRoom = require("../backend/models/HostelRoom");
const RoomOccupancy = require("../backend/models/RoomOccupancy");
const Room = require("../backend/models/Room");
const AuditLog = require("../backend/models/AuditLog");
const ResidentAuditLog = require("../backend/models/ResidentAuditLog");
const { releaseExpiredBlocks } = require("../backend/services/topologyService");

const BASE_URL = "http://127.0.0.1:5000";
let passed = 0;
let failed = 0;

async function runTest(name, fn) {
    try {
        await fn();
        console.log(`✅ [PASS] ${name}`);
        passed++;
    } catch (err) {
        console.error(`❌ [FAIL] ${name}:`, err.message);
        failed++;
    }
}

function httpReq(method, endpoint, { token = null, body = null } = {}) {
    return new Promise((resolve, reject) => {
        const url = new URL(BASE_URL + endpoint);
        const headers = {};
        let payload = null;
        if (body !== null) {
            payload = JSON.stringify(body);
            headers["Content-Type"] = "application/json";
            headers["Content-Length"] = Buffer.byteLength(payload);
        }
        if (token) headers.Authorization = `Bearer ${token}`;
        const req = http.request({ hostname: url.hostname, port: url.port, path: url.pathname + url.search, method, headers }, (res) => {
            let data = "";
            res.on("data", (c) => (data += c));
            res.on("end", () => {
                let parsed = data;
                try { parsed = JSON.parse(data); } catch (_) {}
                resolve({ status: res.statusCode, data: parsed });
            });
        });
        req.on("error", reject);
        if (payload) req.write(payload);
        req.end();
    });
}

const tokenFor = (u) => jwt.sign({ id: u._id, role: u.role, email: u.email, token_type: "access" }, process.env.JWT_SECRET, { expiresIn: "15m" });

(async () => {
    await mongoose.connect(process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB");
    const suffix = `${Date.now().toString().slice(-6)}${Math.floor(Math.random() * 90 + 10)}`;
    const roomA = `T${suffix}`;
    const roomB = `U${suffix}`;
    const created = { users: [], rooms: [roomA, roomB] };
    let adminToken = null;

    try {
        const admin = await User.create({ name: `P22 Admin ${suffix}`, email: `p22.admin.${suffix}@pict.edu`, password: "x", role: "MAIN_ADMIN", isActive: true, stepUpVerifiedAt: new Date() });
        const headwarden = await User.create({ name: `P22 HW ${suffix}`, email: `p22.hw.${suffix}@pict.edu`, password: "x", role: "HEADWARDEN", isActive: true });
        const incharge = await User.create({ name: `P22 Inc ${suffix}`, email: `p22.inc.${suffix}@pict.edu`, password: "x", role: "INCHARGE", isActive: true });
        created.users.push(admin._id, headwarden._id, incharge._id);
        adminToken = tokenFor(admin);
        const hwToken = tokenFor(headwarden);

        const students = [];
        for (let i = 0; i < 5; i++) {
            const s = await Student.create({ name: `P22 Stu${i} ${suffix}`, fullName: `P22 Stu${i} ${suffix}`, email: `p22s${i}${suffix}@ms.pict.edu`, prn: `P22S${i}${suffix}`, role: "STUDENT", isActive: true, isHostelResident: true, hostelAdmissionStatus: "ACTIVE", doorNumber: "" });
            students.push(s);
            created.users.push(s._id);
        }
        const moveTo = (s, room) => httpReq("PATCH", `/api/residents/${s._id}/room`, { token: hwToken, body: { newRoom: room, reason: "P22 layout test" } });

        await runTest("1. The original 77-room layout is seeded idempotently and served by the inventory API", async () => {
            const seeded = await HostelRoom.countDocuments({ roomNumber: { $in: ["101", "117", "417", "509"] } });
            assert.strictEqual(seeded, 4);
            const inv = await httpReq("GET", "/api/rooms/inventory", { token: hwToken });
            const live = await HostelRoom.countDocuments({ status: { $ne: "RETIRED" } });
            assert.strictEqual(inv.data.totalRooms, live);
            assert.ok(inv.data.rooms.every((r) => typeof r.capacity === "number" && r.status), "rooms carry capacity & status");
        });

        await runTest("2. Main Admin adds a 3-bed room on a new floor; validation and duplicates are rejected; Incharge is denied", async () => {
            const bad = await httpReq("POST", "/api/admin/topology/rooms", { token: adminToken, body: { roomNumber: roomA, floor: 6, capacity: 9 } });
            assert.strictEqual(bad.data?.code, "INVALID_CAPACITY");
            const ok = await httpReq("POST", "/api/admin/topology/rooms", { token: adminToken, body: { roomNumber: roomA, floor: 6, capacity: 3, roomType: "TRIPLE" } });
            assert.strictEqual(ok.status, 201, `add returned ${ok.status}: ${ok.data?.message}`);
            const dup = await httpReq("POST", "/api/admin/topology/rooms", { token: adminToken, body: { roomNumber: roomA, floor: 6, capacity: 3 } });
            assert.strictEqual(dup.status, 409);
            const denied = await httpReq("POST", "/api/admin/topology/rooms", { token: tokenFor(incharge), body: { roomNumber: roomB, floor: 6, capacity: 2 } });
            assert.strictEqual(denied.status, 403);
            const inv = await httpReq("GET", "/api/rooms/inventory", { token: hwToken });
            const row = inv.data.rooms.find((r) => r.roomNumber === roomA);
            assert.ok(row && row.capacity === 3 && row.floor === 6, `inventory row: ${JSON.stringify(row)}`);
            assert.ok(inv.data.floors.some((f) => f.floor === 6));
        });

        await runTest("3. Allocations respect the room's own capacity atomically (3 fit, the 4th is refused)", async () => {
            for (let i = 0; i < 3; i++) {
                const r = await moveTo(students[i], roomA);
                assert.strictEqual(r.status, 200, `student ${i} move returned ${r.status}: ${r.data?.message}`);
            }
            const fourth = await moveTo(students[3], roomA);
            assert.strictEqual(fourth.status, 400);
            assert.match(fourth.data?.message || "", /maximum capacity of 3/);
        });

        await runTest("4. Capacity can never drop below live occupancy; raising it works and is audited", async () => {
            const tooLow = await httpReq("PATCH", `/api/admin/topology/rooms/${roomA}`, { token: adminToken, body: { capacity: 2, reason: "test" } });
            assert.strictEqual(tooLow.status, 409);
            assert.strictEqual(tooLow.data?.code, "CAPACITY_BELOW_OCCUPANCY");
            const raise = await httpReq("PATCH", `/api/admin/topology/rooms/${roomA}`, { token: adminToken, body: { capacity: 4, reason: "Extra bed installed" } });
            assert.strictEqual(raise.status, 200);
            assert.ok(await AuditLog.exists({ action: "ROOM_UPDATED", "target.identifier": roomA }));
        });

        await runTest("5. Maintenance-blocked rooms keep occupants but refuse new allocations until unblocked", async () => {
            const block = await httpReq("POST", `/api/admin/topology/rooms/${roomA}/block`, { token: adminToken, body: { reason: "Ceiling repair" } });
            assert.strictEqual(block.status, 200);
            assert.strictEqual(block.data.occupantsRemaining, 3);
            const refused = await moveTo(students[3], roomA);
            assert.strictEqual(refused.status, 400);
            assert.match(refused.data?.message || "", /blocked for maintenance/);
            const unblock = await httpReq("POST", `/api/admin/topology/rooms/${roomA}/unblock`, { token: adminToken, body: {} });
            assert.strictEqual(unblock.status, 200);
            const accepted = await moveTo(students[3], roomA);
            assert.strictEqual(accepted.status, 200, `after unblock: ${accepted.data?.message}`);
        });

        await runTest("6. Expired maintenance blocks are released by the scheduler job with an audit entry", async () => {
            const add = await httpReq("POST", "/api/admin/topology/rooms", { token: adminToken, body: { roomNumber: roomB, floor: 6, capacity: 2 } });
            assert.strictEqual(add.status, 201);
            const until = new Date(Date.now() + 86400000).toISOString();
            const block = await httpReq("POST", `/api/admin/topology/rooms/${roomB}/block`, { token: adminToken, body: { reason: "Painting", blockedUntil: until } });
            assert.strictEqual(block.status, 200);
            await HostelRoom.updateOne({ roomNumber: roomB }, { $set: { blockedUntil: new Date(Date.now() - 1000) } });
            const result = await releaseExpiredBlocks();
            assert.ok(result.released >= 1);
            assert.strictEqual((await HostelRoom.findOne({ roomNumber: roomB }).lean()).status, "ACTIVE");
            assert.ok(await AuditLog.exists({ action: "ROOM_UNBLOCKED_AUTO", "target.identifier": roomB }));
        });

        await runTest("7. Rooms are retired only when empty (never deleted) and disappear from allocation", async () => {
            const occupied = await httpReq("POST", `/api/admin/topology/rooms/${roomA}/retire`, { token: adminToken, body: { reason: "Converted to store" } });
            assert.strictEqual(occupied.status, 409);
            assert.strictEqual(occupied.data?.code, "ROOM_NOT_EMPTY");
            await Student.updateMany({ doorNumber: roomA }, { $set: { doorNumber: "" } });
            await RoomOccupancy.updateOne({ roomNumber: roomA }, { $set: { occupantCount: 0, occupants: [] } });
            const retired = await httpReq("POST", `/api/admin/topology/rooms/${roomA}/retire`, { token: adminToken, body: { reason: "Converted to store" } });
            assert.strictEqual(retired.status, 200, `retire returned ${retired.status}: ${retired.data?.message}`);
            assert.ok(await HostelRoom.exists({ roomNumber: roomA, status: "RETIRED" }), "record preserved as RETIRED");
            const inv = await httpReq("GET", "/api/rooms/inventory", { token: hwToken });
            assert.ok(!inv.data.rooms.some((r) => r.roomNumber === roomA));
            const move = await moveTo(students[4], roomA);
            assert.strictEqual(move.status, 400);
        });
    } catch (err) {
        console.error("Fatal setup error:", err);
        failed++;
    } finally {
        // Retire remaining test rooms through the API so the running server's cache drops them, then remove test data
        if (adminToken) {
            for (const r of created.rooms) {
                await httpReq("POST", `/api/admin/topology/rooms/${r}/retire`, { token: adminToken, body: { reason: "P22 test cleanup" } }).catch(() => {});
            }
        }
        await HostelRoom.deleteMany({ roomNumber: { $in: created.rooms } });
        await RoomOccupancy.deleteMany({ roomNumber: { $in: created.rooms } });
        await Room.deleteMany({ roomNumber: { $in: created.rooms } });
        await AuditLog.deleteMany({ "target.identifier": { $in: created.rooms } });
        await ResidentAuditLog.deleteMany({ targetStudent: { $in: created.users } }).catch(() => {});
        await User.deleteMany({ _id: { $in: created.users } });
        await mongoose.disconnect();
        console.log(`\nPHASE 2.2 LAYOUT & CAPACITY SUMMARY: ${passed} PASSED / ${failed} FAILED (TOTAL: ${passed + failed})`);
        process.exit(failed > 0 ? 1 : 0);
    }
})();
