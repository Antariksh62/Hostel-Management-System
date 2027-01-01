const RoomOccupancy = require("../models/RoomOccupancy");
const Room = require("../models/Room");
const { Student } = require("../models/User");
const StudentRoster = require("../models/StudentRoster");
const { ALL_ROOMS, isValidRoom, getRoomCapacity, getConfiguredCapacity, getRoomMeta } = require("../utils/hostelRooms");

const activeStudent = { role: "STUDENT", isActive: true };
const unregisteredAdmission = { admissionStatus: "APPROVED", registrationStatus: { $ne: "REGISTERED" } };

// Count a reservation only if the same person is not already an active occupant of that room.
function outstandingReservations(filter) {
    return [
        { $match: { ...unregisteredAdmission, ...filter } },
        {
            $lookup: {
                from: Student.collection.name,
                let: { studentId: { $ifNull: ["$userId", null] }, email: "$email", room: "$doorNumber" },
                pipeline: [
                    {
                        $match: {
                            ...activeStudent,
                            $expr: {
                                $and: [
                                    { $eq: ["$doorNumber", "$$room"] },
                                    {
                                        $cond: [
                                            { $ne: ["$$studentId", null] },
                                            { $eq: ["$_id", "$$studentId"] },
                                            { $eq: ["$email", "$$email"] }
                                        ]
                                    }
                                ]
                            }
                        }
                    },
                    { $limit: 1 },
                    { $project: { _id: 1 } }
                ],
                as: "registeredOccupant"
            }
        },
        { $match: { "registeredOccupant.0": { $exists: false } } }
    ];
}

function capacityMessage(room, count = null) {
    const meta = getRoomMeta(room);
    if (meta && meta.status !== "ACTIVE") {
        return `Room ${room} is blocked for maintenance${meta.blockReason ? ` (${meta.blockReason})` : ""} and cannot accept new occupants.`;
    }
    const cap = getConfiguredCapacity(room);
    return `Room ${room} has reached its maximum capacity of ${cap} students${count !== null ? ` (currently ${count}/${cap})` : ""}.`;
}
const logger = require("../utils/logger");

/**
 * Synchronize the RoomOccupancy and legacy Room collections with actual Student records and approved StudentRoster reservations in MongoDB.
 * Preserves existing student assignments, even if over-capacity, and flags them for administrative review.
 */
async function syncRoomOccupancy() {
    try {
        const [studentAgg, rosterAgg] = await Promise.all([
            Student.aggregate([
                { $match: { ...activeStudent, doorNumber: { $exists: true, $nin: [null, ""] } } },
                {
                    $group: {
                        _id: "$doorNumber",
                        count: { $sum: 1 },
                        occupants: { $push: "$_id" },
                        occupantDetails: { $push: { name: { $ifNull: ["$fullName", { $ifNull: ["$name", "$prn"] }] } } }
                    }
                }
            ]),
            StudentRoster.aggregate([
                ...outstandingReservations({ doorNumber: { $exists: true, $nin: [null, ""] } }),
                { $group: { _id: "$doorNumber", count: { $sum: 1 }, reservations: { $push: "$_id" } } }
            ])
        ]);

        const occMap = {};
        studentAgg.forEach(item => {
            occMap[item._id] = {
                occupants: item.occupants,
                occupantDetails: item.occupantDetails || [],
                reservations: []
            };
        });
        rosterAgg.forEach(item => {
            if (!occMap[item._id]) {
                occMap[item._id] = { occupants: [], occupantDetails: [], reservations: [] };
            }
            occMap[item._id].reservations = item.reservations;
        });

        const ops = ALL_ROOMS.map(roomNum => {
            const data = occMap[roomNum] || { occupants: [], reservations: [] };
            const totalCount = data.occupants.length + data.reservations.length;
            return {
                updateOne: {
                    filter: { roomNumber: roomNum },
                    update: {
                        $set: {
                            occupantCount: totalCount,
                            occupants: data.occupants,
                            rosterReservations: data.reservations,
                            isOverCapacity: totalCount > getConfiguredCapacity(roomNum),
                            updatedAt: new Date()
                        }
                    },
                    upsert: true
                }
            };
        });

        const legacyRoomOps = ALL_ROOMS.map(roomNum => {
            const data = occMap[roomNum] || { occupantDetails: [] };
            return {
                updateOne: {
                    filter: { roomNumber: roomNum },
                    update: {
                        $set: {
                            roomNumber: roomNum,
                            capacity: getConfiguredCapacity(roomNum),
                            occupants: data.occupantDetails || []
                        }
                    },
                    upsert: true
                }
            };
        });

        await Promise.all([
            RoomOccupancy.bulkWrite(ops),
            Room.bulkWrite(legacyRoomOps)
        ]);

        const overCapacity = Object.entries(occMap)
            .map(([room, d]) => ({ room, count: d.occupants.length + d.reservations.length }))
            .filter(r => r.count > getConfiguredCapacity(r.room));

        if (overCapacity.length > 0) {
            logger.warn(`[OCCUPANCY] Flagged ${overCapacity.length} over-capacity rooms requiring review: ${overCapacity.map(o => `${o.room} (${o.count}/${getConfiguredCapacity(o.room)})`).join(", ")}`);
        } else {
            logger.info(`[OCCUPANCY] Synchronized ${ALL_ROOMS.length} rooms across Room and RoomOccupancy collections. All within configured capacities.`);
        }
        return { totalSynced: ALL_ROOMS.length, overCapacityRooms: overCapacity };
    } catch (err) {
        logger.error("syncRoomOccupancy error:", err);
        throw err;
    }
}

/**
 * Check if a room can accept an additional student.
 * Excludes studentId if they are already in the room.
 */
async function checkRoomCapacity(roomNumber, excludeStudentId = null) {
    const cleanRoom = String(roomNumber).trim();
    if (!isValidRoom(cleanRoom)) {
        return {
            allowed: false,
            message: `Room ${cleanRoom} is not a valid room in the hostel inventory`
        };
    }
    const capacity = getRoomCapacity(cleanRoom);

    const filter = { ...activeStudent, doorNumber: cleanRoom };
    const rosterFilter = { doorNumber: cleanRoom };
    if (excludeStudentId) {
        filter._id = { $ne: excludeStudentId };
        rosterFilter.userId = { $ne: StudentRoster.schema.path("userId").cast(excludeStudentId) };
    }

    const [studentCount, [reservationCount]] = await Promise.all([
        Student.countDocuments(filter),
        StudentRoster.aggregate([...outstandingReservations(rosterFilter), { $count: "total" }])
    ]);
    const count = studentCount + (reservationCount?.total || 0);

    if (count >= capacity) {
        return {
            allowed: false,
            currentCount: count,
            maxCapacity: capacity,
            availablePlaces: 0,
            message: capacityMessage(cleanRoom, count)
        };
    }

    return {
        allowed: true,
        currentCount: count,
        maxCapacity: capacity,
        availablePlaces: capacity - count
    };
}

/**
 * Atomically reserve a room slot for an approved roster entry.
 * Prevents over-capacity (the room's configured capacity) under high concurrency.
 * Safe for standalone MongoDB (uses atomic single-document findOneAndUpdate).
 */
async function atomicReserveRoomRoster({ roomNumber, rosterId, session = null }) {
    if (!roomNumber) return { success: false, message: "Room number required" };
    const cleanRoom = String(roomNumber).trim();
    if (!isValidRoom(cleanRoom)) {
        return { success: false, message: `Room ${cleanRoom} is not a valid room in the hostel inventory` };
    }

    // Ensure RoomOccupancy tracking document exists
    await RoomOccupancy.updateOne(
        { roomNumber: cleanRoom },
        { $setOnInsert: { roomNumber: cleanRoom, occupantCount: 0, occupants: [], rosterReservations: [], isOverCapacity: false } },
        { upsert: true, session }
    );

    // If this roster entry already has a reservation in this room, it's idempotent
    const existing = await RoomOccupancy.findOne({ roomNumber: cleanRoom, rosterReservations: rosterId }).session(session);
    if (existing) {
        return { success: true, alreadyReserved: true, doc: existing };
    }

    // Atomic conditional reservation:
    // Only increment and add rosterId if total occupantCount < the room's assignable capacity
    const reserved = await RoomOccupancy.findOneAndUpdate(
        {
            roomNumber: cleanRoom,
            rosterReservations: { $ne: rosterId },
            occupantCount: { $lt: getRoomCapacity(cleanRoom) }
        },
        {
            $addToSet: { rosterReservations: rosterId },
            $inc: { occupantCount: 1 },
            $set: { updatedAt: new Date() }
        },
        { returnDocument: 'after', session }
    );

    if (!reserved) {
        return {
            success: false,
            message: capacityMessage(cleanRoom)
        };
    }

    return { success: true, doc: reserved };
}

/**
 * Atomically release a room slot previously reserved by an approved roster entry
 * (e.g. on revocation, rejection, or room reassignment).
 */
async function atomicReleaseRoomRoster({ roomNumber, rosterId, session = null }) {
    if (!roomNumber || !rosterId) return { success: false };
    const cleanRoom = String(roomNumber).trim();

    const released = await RoomOccupancy.findOneAndUpdate(
        {
            roomNumber: cleanRoom,
            rosterReservations: rosterId
        },
        {
            $pull: { rosterReservations: rosterId },
            $inc: { occupantCount: -1 },
            $set: { updatedAt: new Date() }
        },
        { returnDocument: 'after', session }
    );

    return { success: !!released, doc: released };
}

/**
 * Atomically convert a roster reservation into a registered student occupant.
 * Pulls from rosterReservations and pushes to occupants in a single atomic update.
 * Crucially: keeps occupantCount identical, preventing double-counting or temporary release races.
 */
async function atomicConvertRosterToRegistered({ roomNumber, rosterId, studentId }) {
    if (!roomNumber || !studentId) return { success: false };
    const cleanRoom = String(roomNumber).trim();

    // Ensure document exists
    await RoomOccupancy.updateOne(
        { roomNumber: cleanRoom },
        { $setOnInsert: { roomNumber: cleanRoom, occupantCount: 0, occupants: [], rosterReservations: [], isOverCapacity: false } },
        { upsert: true }
    );

    // If rosterId was reserved, convert it atomically
    if (rosterId) {
        const converted = await RoomOccupancy.findOneAndUpdate(
            {
                roomNumber: cleanRoom,
                rosterReservations: rosterId
            },
            {
                $pull: { rosterReservations: rosterId },
                $addToSet: { occupants: studentId },
                $set: { updatedAt: new Date() }
            },
            { returnDocument: 'after' }
        );

        if (converted) {
            return { success: true, doc: converted, mode: "CONVERTED" };
        }
    }

    // If not found in rosterReservations (e.g. direct registration), check if already occupant
    const alreadyOccupant = await RoomOccupancy.findOne({ roomNumber: cleanRoom, occupants: studentId });
    if (alreadyOccupant) {
        return { success: true, doc: alreadyOccupant, mode: "EXISTING" };
    }

    // Atomically reserve a fresh slot for this student
    const assigned = await RoomOccupancy.findOneAndUpdate(
        {
            roomNumber: cleanRoom,
            occupants: { $ne: studentId },
            occupantCount: { $lt: getRoomCapacity(cleanRoom) }
        },
        {
            $addToSet: { occupants: studentId },
            $inc: { occupantCount: 1 },
            $set: { updatedAt: new Date() }
        },
        { returnDocument: 'after' }
    );

    if (!assigned) {
        return {
            success: false,
            message: capacityMessage(cleanRoom)
        };
    }

    return { success: true, doc: assigned, mode: "ASSIGNED" };
}

/**
 * Concurrency-safe atomic room reservation and assignment.
 * Guarantees that occupancy never exceeds targetRoom's configured capacity.
 *
 * @param {Object} params
 * @param {ObjectId|string} params.studentId
 * @param {string} params.newRoom
 * @param {string} [params.previousRoom]
 * @param {string} [params.adminName]
 * @param {string} [params.reason]
 * @returns {Promise<{ success: boolean, student: Object, roomHistory: Array }>}
 */
async function assignStudentRoomAtomic({
    studentId, newRoom, previousRoom, adminName = "System", reason = "Room assignment",
    updateAdmissionRoster = false, session = null
}) {
    if (!newRoom) {
        throw new Error("Target room number is required");
    }

    const cleanRoom = String(newRoom).trim();
    if (!isValidRoom(cleanRoom)) {
        throw new Error(`Room ${cleanRoom} is not a valid room in the hostel inventory`);
    }

    const student = await Student.findOne({ _id: studentId, role: "STUDENT" }).session(session);
    if (!student) {
        throw new Error("Student not found");
    }

    const currentRoom = student.doorNumber ? String(student.doorNumber).trim() : null;
    const fromRoom = previousRoom !== undefined ? (previousRoom ? String(previousRoom).trim() : null) : currentRoom;
    if (updateAdmissionRoster && fromRoom !== currentRoom) {
        throw Object.assign(new Error("The resident's room changed. Refresh the profile before transferring again."), { statusCode: 409 });
    }

    // If student is already assigned to this room, no change needed
    if (currentRoom === cleanRoom) {
        return { success: true, student, roomHistory: student.roomHistory, unchanged: true };
    }

    // Ensure RoomOccupancy tracking document exists
    await RoomOccupancy.updateOne(
        { roomNumber: cleanRoom },
        { $setOnInsert: { roomNumber: cleanRoom, occupantCount: 0, occupants: [], isOverCapacity: false } },
        { upsert: true, session }
    );

    // ATOMIC RESERVATION STEP:
    // Atomically reserve a slot in cleanRoom ONLY IF occupantCount < the room's assignable capacity
    // (0 for maintenance-blocked rooms) and this student is not already listed as an occupant.
    const capacity = getRoomCapacity(cleanRoom);
    const reservation = await RoomOccupancy.findOneAndUpdate(
        {
            roomNumber: cleanRoom,
            occupants: { $ne: student._id },
            occupantCount: { $lt: capacity },
            $expr: { $lt: [{ $size: { $ifNull: ["$occupants", []] } }, capacity] }
        },
        {
            $addToSet: { occupants: student._id },
            $inc: { occupantCount: 1 },
            $set: { updatedAt: new Date() }
        },
        { returnDocument: 'after', session }
    );

    if (!reservation) {
        // Read current count to provide precise diagnostic message
        const currentDoc = await RoomOccupancy.findOne({ roomNumber: cleanRoom }).session(session);
        const count = currentDoc ? currentDoc.occupantCount : await Student.countDocuments({ doorNumber: cleanRoom, role: "STUDENT" }).session(session);
        throw Object.assign(new Error(capacityMessage(cleanRoom, count)), { statusCode: 400, code: "ROOM_UNAVAILABLE" });
    }

    // Step 2: Update student record with roomHistory
    let savedStudent = false;
    let roster;
    try {
        const prevRoomLabel = fromRoom || "Unassigned";
        student.roomHistory.push({
            previousRoom: prevRoomLabel,
            newRoom: cleanRoom,
            changedBy: adminName,
            reason: reason.trim(),
            changedAt: new Date()
        });
        student.doorNumber = cleanRoom;
        await student.save({ session });
        savedStudent = true;
        if (updateAdmissionRoster) {
            roster = await StudentRoster.findOneAndUpdate({
                admissionStatus: { $in: ["APPROVED", "PENDING_APPROVAL"] },
                $or: [{ userId: student._id }, { userId: null, email: student.email }]
            }, { $set: { doorNumber: cleanRoom } }, { returnDocument: "before", session });
        }
    } catch (saveErr) {
        if (session) throw saveErr;
        if (savedStudent) {
            student.doorNumber = currentRoom;
            student.roomHistory.pop();
            await student.save();
        }
        // Rollback atomic reservation on failure
        await RoomOccupancy.findOneAndUpdate(
            { roomNumber: cleanRoom, occupants: student._id },
            {
                $pull: { occupants: student._id },
                $inc: { occupantCount: -1 }
            }
        );
        throw saveErr;
    }

    // Step 3: Release previous room slot if student moved from a valid room
    if (fromRoom && isValidRoom(fromRoom) && fromRoom !== cleanRoom) {
        await RoomOccupancy.findOneAndUpdate(
            { roomNumber: fromRoom, occupants: student._id },
            {
                $pull: { occupants: student._id },
                $inc: { occupantCount: -1 },
                $set: { updatedAt: new Date() }
            },
            { session }
        );
    }
    if (roster?.doorNumber) {
        await atomicReleaseRoomRoster({ roomNumber: roster.doorNumber, rosterId: roster._id, session });
    }

    // Sync legacy Room collection for cleanRoom and fromRoom
    try {
        const roomsToSync = [cleanRoom];
        if (fromRoom && isValidRoom(fromRoom)) roomsToSync.push(fromRoom);
        for (const rm of roomsToSync) {
            const curStudents = await Student.find({ doorNumber: rm, role: "STUDENT" }, "fullName name prn").session(session);
            const occupantsList = curStudents.map(s => ({ name: s.fullName || s.name || s.prn }));
            await Room.updateOne(
                { roomNumber: rm },
                { $set: { roomNumber: rm, capacity: getConfiguredCapacity(rm), occupants: occupantsList } },
                { upsert: true, session }
            );
        }
    } catch (roomSyncErr) {
        if (session) throw roomSyncErr;
        logger.warn(`Non-critical Room legacy sync error: ${roomSyncErr.message}`);
    }

    return { success: true, student, roomHistory: student.roomHistory };
}

/**
 * Concurrency-safe atomic vacating of a student's room on deactivation or checkout.
 * Releases bed in RoomOccupancy and legacy Room, updates student doorNumber and roomHistory.
 */
async function vacateStudentRoomAtomic({ studentId, adminName = "System", reason = "Student vacated", session = null }) {
    const student = await Student.findOne({ _id: studentId, role: "STUDENT" }).session(session);
    if (!student || !student.doorNumber) {
        return { success: true, vacated: false };
    }
    const oldRoom = String(student.doorNumber).trim();
    student.roomHistory = student.roomHistory || [];
    student.roomHistory.push({
        previousRoom: oldRoom,
        newRoom: "Unassigned",
        changedBy: adminName,
        reason: reason.trim(),
        changedAt: new Date()
    });
    student.doorNumber = "";
    await student.save({ session });

    if (isValidRoom(oldRoom)) {
        await RoomOccupancy.findOneAndUpdate(
            { roomNumber: oldRoom, occupants: student._id },
            {
                $pull: { occupants: student._id },
                $inc: { occupantCount: -1 },
                $set: { updatedAt: new Date() }
            },
            { session }
        );
        try {
            const curStudents = await Student.find({ doorNumber: oldRoom, role: "STUDENT", isActive: true }, "fullName name prn").session(session);
            const occupantsList = curStudents.map(s => ({ name: s.fullName || s.name || s.prn }));
            await Room.updateOne(
                { roomNumber: oldRoom },
                { $set: { occupants: occupantsList } },
                { session }
            );
        } catch (err) {
            if (session) throw err;
            logger.warn(`Non-critical Room legacy sync error on vacate: ${err.message}`);
        }
    }
    return { success: true, vacated: true, room: oldRoom };
}

/**
 * Calculate projected occupancy across all 77 rooms for a proposed batch of CSV records.
 * Accurately tracks additions, removals, and prevents double-counting existing occupants.
 */
function calculateBatchProjections(rows, existingStudents) {
    const studentMapByPRN = new Map();
    const existingRoomOccupants = {}; // room -> Set of PRNs
    ALL_ROOMS.forEach(r => {
        existingRoomOccupants[r] = new Set();
    });

    existingStudents.forEach(s => {
        if (s.prn) studentMapByPRN.set(s.prn.trim().toLowerCase(), s);
        const rm = s.doorNumber ? String(s.doorNumber).trim() : null;
        if (rm && isValidRoom(rm)) {
            existingRoomOccupants[rm].add(s.prn.trim().toLowerCase());
        }
    });

    const projectedRoomOccupants = {};
    const roomAdditions = {};
    const roomRemovals = {};
    ALL_ROOMS.forEach(r => {
        projectedRoomOccupants[r] = new Set(existingRoomOccupants[r]);
        roomAdditions[r] = 0;
        roomRemovals[r] = 0;
    });

    // Track simulated movements
    rows.forEach(row => {
        const rawPRN = String(row.PRN || row.prn || "").trim().toLowerCase();
        const rawRoom = String(row.Room || row.room || row.doorNumber || "").trim();
        if (rawPRN && rawRoom && isValidRoom(rawRoom)) {
            const student = studentMapByPRN.get(rawPRN);
            if (student) {
                const currentRoom = student.doorNumber ? String(student.doorNumber).trim() : null;
                if (currentRoom && currentRoom !== rawRoom && isValidRoom(currentRoom)) {
                    // Moving out of current room
                    projectedRoomOccupants[currentRoom].delete(rawPRN);
                    roomRemovals[currentRoom] = (roomRemovals[currentRoom] || 0) + 1;
                }
                if (currentRoom !== rawRoom) {
                    // Moving into target room
                    projectedRoomOccupants[rawRoom].add(rawPRN);
                    roomAdditions[rawRoom] = (roomAdditions[rawRoom] || 0) + 1;
                } else {
                    // Retaining existing room (no double count)
                    projectedRoomOccupants[rawRoom].add(rawPRN);
                }
            }
        }
    });

    const roomProjections = {};
    const conflictingRooms = new Map(); // Rooms where this CSV creates or increases over-capacity
    const allOverCapacityRooms = new Map();

    ALL_ROOMS.forEach(r => {
        const existCount = existingRoomOccupants[r].size;
        const projCount = projectedRoomOccupants[r].size;
        const roomCapacity = getRoomCapacity(r);
        const exceeds = projCount > roomCapacity;
        const additions = roomAdditions[r] || 0;
        const removals = roomRemovals[r] || 0;

        const proj = {
            roomNumber: r,
            existingOccupancy: existCount,
            proposedAdditions: additions,
            proposedRemovals: removals,
            projectedOccupancy: projCount,
            maxCapacity: roomCapacity,
            exceedsLimit: exceeds,
            isCSVConflict: additions > 0 && exceeds
        };
        roomProjections[r] = proj;

        if (exceeds) {
            allOverCapacityRooms.set(r, proj);
            if (additions > 0) {
                conflictingRooms.set(r, proj);
            }
        }
    });

    return {
        roomProjections,
        overCapacityRooms: conflictingRooms,
        allOverCapacityRooms,
        isBatchValid: conflictingRooms.size === 0
    };
}

module.exports = {
    syncRoomOccupancy,
    checkRoomCapacity,
    assignStudentRoomAtomic,
    vacateStudentRoomAtomic,
    atomicReserveRoomRoster,
    atomicReleaseRoomRoster,
    atomicConvertRosterToRegistered,
    calculateBatchProjections
};
