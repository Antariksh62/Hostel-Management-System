const { User } = require("../models/User");

function activeAnnouncements(role, now = new Date()) {
    return {
        isPublished: { $ne: false },
        targetRole: { $in: ["ALL", role] },
        $and: [
            { $or: [{ startsAt: null }, { startsAt: { $lte: now } }] },
            { $or: [{ expiresAt: null }, { expiresAt: { $gte: now } }] }
        ]
    };
}

function matchesAnnouncementTarget(announcement, user) {
    const { targetDepartmentIds, targetFloors, targetBlocks, targetRoomRange } = announcement;
    const departments = [user?.departmentId, ...(user?.authorizedDepartments || [])].filter(Boolean).map(String);
    const door = String(user?.doorNumber || "").trim().toUpperCase();
    if (targetDepartmentIds?.length && !targetDepartmentIds.some(id => departments.includes(String(id)))) return false;
    for (const prefixes of [targetFloors, targetBlocks]) {
        if (prefixes?.length && (!door || !prefixes.some(p => door.startsWith(String(p).trim().toUpperCase())))) return false;
    }
    if (!targetRoomRange?.from || !targetRoomRange?.to) return true;
    const roomNumber = value => parseInt(String(value).replace(/\D/g, ""), 10);
    const room = roomNumber(door);
    return room >= roomNumber(targetRoomRange.from) && room <= roomNumber(targetRoomRange.to);
}

function findAnnouncementReader(id) {
    return User.findById(id).select("departmentId authorizedDepartments doorNumber").lean();
}

async function findAnnouncementAudience(announcement) {
    const filter = { isActive: true };
    if (announcement.targetRole && announcement.targetRole !== "ALL") filter.role = announcement.targetRole;
    if (announcement.targetDepartmentIds?.length) {
        filter.$or = [
            { departmentId: { $in: announcement.targetDepartmentIds } },
            { authorizedDepartments: { $in: announcement.targetDepartmentIds } }
        ];
    }
    const users = await User.find(filter).select("name role doorNumber departmentId authorizedDepartments").lean();
    return users.filter(user => matchesAnnouncementTarget(announcement, user));
}

async function emitAnnouncement(announcement) {
    const now = new Date();
    if (announcement.isPublished === false || announcement.startsAt > now ||
        (announcement.expiresAt && announcement.expiresAt < now)) return;
    const { acknowledgedBy, ...publicAnnouncement } = announcement.toObject();
    const rooms = (await findAnnouncementAudience(announcement)).map(user => "user:" + user._id);
    if (rooms.length) {
        require("../socket").getIO().to(rooms).emit("announcement:new", {
            announcement: publicAnnouncement,
            timestamp: now.toISOString()
        });
    }
}

module.exports = {
    activeAnnouncements, matchesAnnouncementTarget, findAnnouncementReader, findAnnouncementAudience, emitAnnouncement
};
