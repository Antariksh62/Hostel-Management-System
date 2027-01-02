const mongoose = require("mongoose");
const { User, Student } = require("../models/User");
const Complaint = require("../models/Complaint");
const ResidentAuditLog = require("../models/ResidentAuditLog");
const { ALL_ROOMS, ROOMS_BY_FLOOR, isValidRoom, getFloorFromRoom, getRoomsByFloor, getConfiguredCapacity, MAX_STUDENTS_PER_ROOM } = require("../utils/hostelRooms");
const { checkRoomCapacity, assignStudentRoomAtomic, calculateBatchProjections } = require("../services/roomOccupancyService");
const logger = require("../utils/logger");
const { getMongoTopologyStatus } = require("../utils/mongoTopology");
const { hasAntiRaggingAccess, scopeConfidential } = require("../utils/antiRaggingAccess");
const { complaintVisibility } = require("../services/complaintVisibility");
const { applyPageSnapshot } = require("../utils/pageSnapshot");
const TERM_ACTIONS = ["RENEW", "CHECK_OUT", "MARK_EXPIRED"];

// Helper to escape regex input
function escapeRegex(text) {
    if (typeof text !== "string") return "";
    return text.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
}

// Helper to sanitize CSV cells against formula injection
function sanitizeCSVCell(value) {
    if (value === null || value === undefined || value === "") return '""';
    let str = String(value).trim();
    // Strip legacy em-dashes or hyphens intended as placeholders so cells remain truly empty in Excel
    if (str === "—" || str === "-" || str === "–" || str === "N/A" || str === "None") return '""';
    // Neutralize spreadsheet formula injection characters
    if (/^[=+@-]/i.test(str)) {
        str = "'" + str;
    }
    // Escape quotes
    return `"${str.replace(/"/g, '""')}"`;
}

// Mask sensitive phone numbers for unrevealed views
function maskPhone(phone) {
    if (!phone) return null;
    const clean = String(phone).replace(/\D/g, "");
    if (clean.length < 4) return "******";
    return "*".repeat(clean.length - 4) + clean.slice(-4);
}

// =============================================================================
// 1. GET /api/residents — Paginated directory with unified multi-field search
// =============================================================================
exports.getResidents = async (req, res) => {
    try {
        const {
            page = 1,
            limit = 20,
            q = "",
            floor,
            branch,
            year,
            division,
            roomStatus,
            profileStatus,
            sortBy = "createdAt",
            sortOrder = "desc"
        } = req.query;

        const pageNum = Math.max(1, parseInt(page, 10) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
        const skip = (pageNum - 1) * limitNum;

        // Base filter: must be STUDENT
        const filter = { role: "STUDENT" };

        // Floor filter
        if (floor) {
            const fNum = parseInt(floor, 10);
            if ([1, 2, 3, 4, 5].includes(fNum)) {
                const floorRooms = getRoomsByFloor(fNum);
                filter.doorNumber = { $in: floorRooms };
            }
        }

        // Branch filter
        if (branch) {
            filter.branch = String(branch).trim().toUpperCase();
        }

        // Year filter
        if (year) {
            filter.year = String(year).trim().toUpperCase();
        }

        // Division / class filter
        if (division) {
            filter.classDiv = { $regex: new RegExp(`^${escapeRegex(division.trim())}$`, "i") };
        }

        // Room assignment status filter
        if (roomStatus === "assigned") {
            filter.doorNumber = { $exists: true, $nin: [null, ""] };
        } else if (roomStatus === "unassigned") {
            filter.$or = [
                { doorNumber: { $exists: false } },
                { doorNumber: null },
                { doorNumber: "" }
            ];
        }

        // Profile status filter
        if (profileStatus === "complete") {
            filter.profileComplete = true;
        } else if (profileStatus === "incomplete") {
            filter.profileComplete = false;
        }

        // Unified multi-field search
        let matchReason = null;
        if (q && q.trim()) {
            const rawQuery = q.trim();
            const digitsOnly = rawQuery.replace(/\D/g, "");
            const searchOr = [];

            // 1. Phone number match (normalized Indian numbers, 4 to 10 digits)
            if (digitsOnly.length >= 4) {
                const phoneRegex = new RegExp(`${escapeRegex(digitsOnly)}$`);
                searchOr.push({ mobileNumber: { $regex: phoneRegex } });
                searchOr.push({ guardianPhone: { $regex: phoneRegex } });
                searchOr.push({ guardianSecondaryPhone: { $regex: phoneRegex } });
                searchOr.push({ emergencyPhone: { $regex: phoneRegex } });
                searchOr.push({ emergencySecondaryPhone: { $regex: phoneRegex } });
            }

            // 2. Tokenized Name Search (handles first name, middle name, surname)
            const tokens = rawQuery.split(/\s+/).filter(Boolean);
            if (tokens.length > 0) {
                const nameTokenConditions = tokens.map(token => {
                    const tRegex = new RegExp(escapeRegex(token), "i");
                    return {
                        $or: [
                            { fullName: { $regex: tRegex } },
                            { name: { $regex: tRegex } }
                        ]
                    };
                });
                // All tokens must match somewhere in the name
                searchOr.push({ $and: nameTokenConditions });
            }

            // 3. Identifier searches (PRN, Roll number, Room number, Email)
            const tokenRegex = new RegExp(escapeRegex(rawQuery), "i");
            searchOr.push({ prn: { $regex: tokenRegex } });
            searchOr.push({ rollNumber: { $regex: tokenRegex } });
            searchOr.push({ email: { $regex: tokenRegex } });

            // Room number lookup
            if (isValidRoom(rawQuery)) {
                searchOr.push({ doorNumber: rawQuery });
            } else if (/^\d{1,3}$/.test(rawQuery)) {
                searchOr.push({ doorNumber: { $regex: new RegExp(`^${escapeRegex(rawQuery)}`, "i") } });
            }

            if (filter.$or) {
                filter.$and = [{ $or: filter.$or }, { $or: searchOr }];
                delete filter.$or;
            } else {
                filter.$or = searchOr;
            }
        }

        // Sorting
        const sortOptions = {};
        const allowedSortFields = ["fullName", "name", "prn", "doorNumber", "createdAt", "year", "branch"];
        const cleanSortField = allowedSortFields.includes(sortBy) ? sortBy : "createdAt";
        sortOptions[cleanSortField] = sortOrder === "asc" ? 1 : -1;
        sortOptions._id = sortOptions[cleanSortField];

        const snapshotAt = applyPageSnapshot(filter, req.query.snapshotAt, { includeUndated: true });
        if (!snapshotAt) return res.status(400).json({ message: "Invalid resident page snapshot" });
        const total = await Student.countDocuments(filter);
        const students = await Student.find(filter)
            .sort(sortOptions)
            .skip(skip)
            .limit(limitNum)
            .lean();

        // Shape response and annotate search match reasons without leaking full contact numbers
        const cleanQuery = q.trim().toLowerCase();
        const queryDigits = q.trim().replace(/\D/g, "");

        const residents = students.map(s => {
            let matchedCategory = null;

            if (q && q.trim()) {
                const gPhone = (s.guardianPhone || "").replace(/\D/g, "");
                const gSec = (s.guardianSecondaryPhone || "").replace(/\D/g, "");
                const ePhone = (s.emergencyPhone || "").replace(/\D/g, "");
                const eSec = (s.emergencySecondaryPhone || "").replace(/\D/g, "");
                const mPhone = (s.mobileNumber || "").replace(/\D/g, "");

                if (queryDigits.length >= 4 && (gPhone.includes(queryDigits) || gSec.includes(queryDigits))) {
                    matchedCategory = "Guardian contact";
                } else if (queryDigits.length >= 4 && (ePhone.includes(queryDigits) || eSec.includes(queryDigits))) {
                    matchedCategory = "Emergency contact";
                } else if (queryDigits.length >= 4 && mPhone.includes(queryDigits)) {
                    matchedCategory = "Student mobile";
                } else if (s.doorNumber && s.doorNumber.toLowerCase() === cleanQuery) {
                    matchedCategory = "Room number";
                } else if (s.prn && s.prn.toLowerCase().includes(cleanQuery)) {
                    matchedCategory = "PRN";
                } else if (s.rollNumber && s.rollNumber.toLowerCase().includes(cleanQuery)) {
                    matchedCategory = "Roll number";
                } else if (s.email && s.email.toLowerCase().includes(cleanQuery)) {
                    matchedCategory = "College email";
                } else {
                    matchedCategory = "Student name";
                }
            }

            const floorNum = s.doorNumber ? getFloorFromRoom(s.doorNumber) : null;

            return {
                id: s._id,
                name: s.fullName || s.name || "—",
                fullName: s.fullName || s.name || "—",
                prn: s.prn,
                email: s.email,
                rollNumber: s.rollNumber || "—",
                branch: s.branch || "—",
                year: s.year || "—",
                classDiv: s.classDiv || "—",
                doorNumber: s.doorNumber || null,
                floor: floorNum,
                isAssigned: Boolean(s.doorNumber && isValidRoom(s.doorNumber)),
                profileComplete: Boolean(s.profileComplete),
                mobileNumberMasked: maskPhone(s.mobileNumber),
                hasGuardianContact: Boolean(s.guardianPhone || s.guardianName),
                hasEmergencyContact: Boolean(s.emergencyPhone || s.emergencyName),
                matchedCategory
            };
        });

        res.json({
            residents,
            pagination: {
                total,
                page: pageNum,
                limit: limitNum,
                totalPages: Math.ceil(total / limitNum) || 1,
                snapshotAt
            }
        });
    } catch (err) {
        logger.error("getResidents error:", err);
        res.status(500).json({ message: "Failed to fetch resident directory", error: err.message });
    }
};

// =============================================================================
// 2. GET /api/residents/:id — Single student complete detail record
// =============================================================================
exports.getResidentById = async (req, res) => {
    try {
        const student = await Student.findOne({ _id: req.params.id, role: "STUDENT" }).lean();
        if (!student) {
            return res.status(404).json({ message: "Resident not found" });
        }

        const floorNum = student.doorNumber ? getFloorFromRoom(student.doorNumber) : null;

        // Query roommates sharing the same room
        let roommates = [];
        if (student.doorNumber && isValidRoom(student.doorNumber)) {
            roommates = await Student.find({
                doorNumber: student.doorNumber,
                _id: { $ne: student._id },
                role: "STUDENT"
            }).select("name fullName prn email rollNumber mobileNumber isHostelResident").lean();
        }

        // Query roster admission record
        const StudentRoster = require("../models/StudentRoster");
        const roster = await StudentRoster.findOne({
            $or: [{ email: student.email }, { prn: student.prn }]
        }).lean();

        // Query recent complaints submitted by the student (strictly anti-ragging isolated)
        const complaintFilter = { studentId: student._id, $and: [await complaintVisibility(req.user)] };
        if (!hasAntiRaggingAccess(req.user)) {
            complaintFilter.isAntiRagging = { $ne: true };
            complaintFilter.isConfidential = { $ne: true };
            complaintFilter.category = { $nin: ["Anti-Ragging", "Anti Ragging", "Ragging"] };
        }
        const complaints = await Complaint.find(complaintFilter)
            .select("title category priority status lifecycleState createdAt resolvedAt")
            .sort({ createdAt: -1 })
            .limit(10)
            .lean();

        // Elevated roles (MAIN_ADMIN, INCHARGE, HEADWARDEN) have direct unmasked contact access
        const isElevated = ["MAIN_ADMIN", "INCHARGE", "HEADWARDEN"].includes(req.user?.role);
        const mobileNumber = isElevated ? student.mobileNumber : null;
        const guardianPhone = isElevated ? student.guardianPhone : null;
        const emergencyPhone = isElevated ? student.emergencyPhone : null;

        // Log sensitive audit access for elevated roles
        if (isElevated) {
            ResidentAuditLog.create({
                action: "RESIDENT_PROFILE_VIEWED",
                performedBy: { id: req.user.id, name: req.user.name, role: req.user.role },
                target: { id: student._id, model: "Student", identifier: student.prn || student.email },
                details: { studentName: student.name, doorNumber: student.doorNumber }
            }).catch(() => {});
        }

        res.json({
            id: student._id,
            name: student.fullName || student.name || "—",
            fullName: student.fullName || student.name || "—",
            prn: student.prn,
            email: student.email, // Read-only official email
            rollNumber: student.rollNumber || "—",
            branch: student.branch || "—",
            year: student.year || "—",
            classDiv: student.classDiv || "—",
            joiningYear: student.joiningYear || null,
            doorNumber: student.doorNumber || null,
            floor: floorNum,
            isAssigned: Boolean(student.doorNumber && isValidRoom(student.doorNumber)),
            profileComplete: Boolean(student.profileComplete),

            // Operational student attributes
            institution: student.institution || (student.email?.endsWith("@ms.pict.edu") ? "PICT" : "EXTERNAL"),
            isHostelResident: Boolean(student.isHostelResident),
            hostelAdmissionStatus: student.hostelAdmissionStatus || (student.isHostelResident ? "ACTIVE" : "NOT_ADMITTED"),
            hostelName: "PICT Main Hostel",
            accountStatus: student.isActive !== false ? "ACTIVE" : "DEACTIVATED",

            // Admission & exit lifecycle dates
            admissionDate: roster?.admissionDate || student.admissionDate || roster?.createdAt || student.createdAt,
            departureDate: roster?.departureDate || student.departureDate || null,
            rosterStatus: roster?.admissionStatus || (student.isHostelResident ? "ACTIVE" : "NOT_ADMITTED"),

            // Roommates
            roommates: roommates.map(rm => ({
                id: rm._id,
                name: rm.fullName || rm.name,
                prn: rm.prn,
                rollNumber: rm.rollNumber || "—",
                email: rm.email
            })),

            // Direct contact access for elevated roles
            mobileNumber,
            guardianPhone,
            emergencyPhone,

            // Masked contact information by default
            mobileNumberMasked: maskPhone(student.mobileNumber),
            guardianPhoneMasked: maskPhone(student.guardianPhone),
            guardianSecondaryPhoneMasked: maskPhone(student.guardianSecondaryPhone),
            emergencyPhoneMasked: maskPhone(student.emergencyPhone),
            emergencySecondaryPhoneMasked: maskPhone(student.emergencySecondaryPhone),

            // Names & relationships (not sensitive)
            guardianName: student.guardianName || "",
            guardianRelationship: student.guardianRelationship || "",
            emergencyName: student.emergencyName || "",
            emergencyRelationship: student.emergencyRelationship || "",

            // Historical room assignments & complaints
            roomHistory: student.roomHistory || [],
            complaintHistory: complaints,

            createdAt: student.createdAt,
            updatedAt: student.updatedAt
        });
    } catch (err) {
        logger.error("getResidentById error:", err);
        res.status(500).json({ message: "Failed to load resident details", error: err.message });
    }
};

// =============================================================================
// 3. POST /api/residents/:id/reveal-contact — On-demand contact unmask with audit
// =============================================================================
exports.revealResidentContacts = async (req, res) => {
    try {
        const student = await Student.findOne({ _id: req.params.id, role: "STUDENT" });
        if (!student) {
            return res.status(404).json({ message: "Resident not found" });
        }

        const admin = await User.findById(req.user.id);
        const adminName = admin ? (admin.name || admin.email) : "Administrator";

        // Audit the contact reveal
        await ResidentAuditLog.create({
            action: "REVEAL_CONTACT",
            performedBy: req.user.id,
            adminName,
            adminRole: req.user.role,
            adminEmail: admin?.email || "",
            targetStudent: student._id,
            studentName: student.fullName || student.name || student.prn,
            studentPRN: student.prn,
            details: { reason: "On-demand contact inspection" },
            ipAddress: req.ip || req.connection?.remoteAddress || ""
        });

        logger.info(`[AUDIT] Contact numbers for student ${student.prn} revealed by ${req.user.role} ${adminName}`);

        // Return unmasked contact numbers
        res.json({
            id: student._id,
            mobileNumber: student.mobileNumber || null,
            guardianName: student.guardianName || "",
            guardianRelationship: student.guardianRelationship || "",
            guardianPhone: student.guardianPhone || null,
            guardianSecondaryPhone: student.guardianSecondaryPhone || null,
            emergencyName: student.emergencyName || "",
            emergencyRelationship: student.emergencyRelationship || "",
            emergencyPhone: student.emergencyPhone || null,
            emergencySecondaryPhone: student.emergencySecondaryPhone || null
        });
    } catch (err) {
        logger.error("revealResidentContacts error:", err);
        res.status(500).json({ message: "Failed to reveal contact details", error: err.message });
    }
};

// =============================================================================
// 4. PATCH /api/residents/:id/contacts — Admin-managed emergency & parent contacts
// =============================================================================
exports.updateResidentContacts = async (req, res) => {
    try {
        const student = await Student.findOne({ _id: req.params.id, role: "STUDENT" });
        if (!student) {
            return res.status(404).json({ message: "Resident not found" });
        }

        const {
            guardianName,
            guardianRelationship,
            guardianPhone,
            guardianSecondaryPhone,
            emergencyName,
            emergencyRelationship,
            emergencyPhone,
            emergencySecondaryPhone
        } = req.body;

        const mobileRegex = /^[6-9]\d{9}$/;
        const fieldsChanged = [];

        if (guardianName !== undefined) {
            student.guardianName = guardianName.trim();
            fieldsChanged.push("guardianName");
        }
        if (guardianRelationship !== undefined) {
            student.guardianRelationship = guardianRelationship.trim();
            fieldsChanged.push("guardianRelationship");
        }
        if (guardianPhone !== undefined) {
            const cleanG = guardianPhone.trim();
            if (cleanG && !mobileRegex.test(cleanG)) {
                return res.status(400).json({ message: "Guardian phone must be a valid 10-digit Indian mobile number" });
            }
            student.guardianPhone = cleanG;
            fieldsChanged.push("guardianPhone");
        }
        if (guardianSecondaryPhone !== undefined) {
            const cleanGSec = guardianSecondaryPhone.trim();
            if (cleanGSec && !mobileRegex.test(cleanGSec)) {
                return res.status(400).json({ message: "Secondary guardian phone must be a valid 10-digit Indian mobile number" });
            }
            student.guardianSecondaryPhone = cleanGSec;
            fieldsChanged.push("guardianSecondaryPhone");
        }

        if (emergencyName !== undefined) {
            student.emergencyName = emergencyName.trim();
            fieldsChanged.push("emergencyName");
        }
        if (emergencyRelationship !== undefined) {
            student.emergencyRelationship = emergencyRelationship.trim();
            fieldsChanged.push("emergencyRelationship");
        }
        if (emergencyPhone !== undefined) {
            const cleanE = emergencyPhone.trim();
            if (cleanE && !mobileRegex.test(cleanE)) {
                return res.status(400).json({ message: "Emergency phone must be a valid 10-digit Indian mobile number" });
            }
            student.emergencyPhone = cleanE;
            fieldsChanged.push("emergencyPhone");
        }
        if (emergencySecondaryPhone !== undefined) {
            const cleanESec = emergencySecondaryPhone.trim();
            if (cleanESec && !mobileRegex.test(cleanESec)) {
                return res.status(400).json({ message: "Secondary emergency phone must be a valid 10-digit Indian mobile number" });
            }
            student.emergencySecondaryPhone = cleanESec;
            fieldsChanged.push("emergencySecondaryPhone");
        }

        await student.save();

        const admin = await User.findById(req.user.id);
        const adminName = admin ? (admin.name || admin.email) : "Administrator";

        // Audit the contact change
        await ResidentAuditLog.create({
            action: "UPDATE_CONTACT",
            performedBy: req.user.id,
            adminName,
            adminRole: req.user.role,
            adminEmail: admin?.email || "",
            targetStudent: student._id,
            studentName: student.fullName || student.name || student.prn,
            studentPRN: student.prn,
            details: { fieldsChanged },
            ipAddress: req.ip || req.connection?.remoteAddress || ""
        });

        logger.info(`[AUDIT] Contacts updated for student ${student.prn} by ${req.user.role} ${adminName}`);

        res.json({
            message: "Contacts updated successfully",
            contacts: {
                guardianName: student.guardianName,
                guardianRelationship: student.guardianRelationship,
                guardianPhone: student.guardianPhone,
                guardianSecondaryPhone: student.guardianSecondaryPhone,
                emergencyName: student.emergencyName,
                emergencyRelationship: student.emergencyRelationship,
                emergencyPhone: student.emergencyPhone,
                emergencySecondaryPhone: student.emergencySecondaryPhone
            }
        });
    } catch (err) {
        logger.error("updateResidentContacts error:", err);
        res.status(500).json({ message: "Failed to update contact records", error: err.message });
    }
};

// =============================================================================
// 5. PATCH /api/residents/:id/room — Admin-managed room reassignment with history
// =============================================================================
exports.updateResidentRoom = async (req, res) => {
    try {
        const student = await Student.findOne({ _id: req.params.id, role: "STUDENT" });
        if (!student) {
            return res.status(404).json({ message: "Resident not found" });
        }

        const { newRoom, reason = "Manual administrative reassignment" } = req.body;
        if (!newRoom) {
            return res.status(400).json({ message: "New room number is required" });
        }

        const cleanRoom = String(newRoom).trim();
        if (!isValidRoom(cleanRoom)) {
            return res.status(400).json({ message: `Room ${cleanRoom} is not a valid room in the hostel inventory` });
        }

        const previousRoom = student.doorNumber || "Unassigned";
        if (previousRoom === cleanRoom) {
            return res.status(400).json({ message: `Student is already registered in Room ${cleanRoom}` });
        }

        const admin = await User.findById(req.user.id);
        const adminName = admin ? (admin.name || admin.email) : "Administrator";

        const applyTransfer = (session = null) => assignStudentRoomAtomic({
            studentId: student._id,
            newRoom: cleanRoom,
            previousRoom: student.doorNumber || null,
            adminName,
            reason: reason.trim(),
            updateAdmissionRoster: true,
            session
        });
        const { supportsTransactions } = await getMongoTopologyStatus();
        let assignResult;
        if (supportsTransactions) {
            const session = await mongoose.startSession();
            try {
                assignResult = await session.withTransaction(() => applyTransfer(session));
            } finally {
                await session.endSession();
            }
        } else {
            assignResult = await applyTransfer();
        }

        // Audit the room update
        await ResidentAuditLog.create({
            action: "UPDATE_ROOM",
            performedBy: req.user.id,
            adminName,
            adminRole: req.user.role,
            adminEmail: admin?.email || "",
            targetStudent: student._id,
            studentName: student.fullName || student.name || student.prn,
            studentPRN: student.prn,
            details: { previousRoom, newRoom: cleanRoom, reason, maxCapacity: getConfiguredCapacity(cleanRoom) },
            ipAddress: req.ip || req.connection?.remoteAddress || ""
        });

        logger.info(`[AUDIT] Room for student ${student.prn} changed from ${previousRoom} to ${cleanRoom} by ${adminName}`);

        res.json({
            message: `Room updated to ${cleanRoom}`,
            doorNumber: cleanRoom,
            floor: getFloorFromRoom(cleanRoom),
            roomHistory: assignResult.roomHistory
        });
    } catch (err) {
        logger.error("updateResidentRoom error:", err);
        const isClientError = err.message && (
            err.message.includes("capacity") ||
            err.message.includes("valid room") ||
            err.message.includes("required")
        );
        res.status(err.statusCode || (isClientError ? 400 : 500)).json({
            message: err.message || "Failed to update room assignment",
            error: err.message
        });
    }
};

// =============================================================================
// 6. GET /api/residents/:id/complaints — Authorized complaints with Wi-Fi ISOLATION
// =============================================================================
exports.getResidentComplaints = async (req, res) => {
    try {
        const student = await Student.findOne({ _id: req.params.id, role: "STUDENT" });
        if (!student) {
            return res.status(404).json({ message: "Resident not found" });
        }

        // STRICT MANDATORY WI-FI ISOLATION:
        // Never expose Wi-Fi complaints or internet category to Warden/In-Charge resident views
        const filter = {
            studentId: student._id,
            category: { $ne: "Internet" },
            quickCategory: { $ne: "WIFI_NOT_WORKING" }
        };

        const scoped = scopeConfidential(filter, req.user);
        scoped.$and = [...(scoped.$and || []), await complaintVisibility(req.user)];
        const complaints = await Complaint.find(scoped)
            .populate("assignedTo", "name email role staffRole")
            .populate("incidentId", "incidentNumber title status")
            .sort({ createdAt: -1 })
            .lean();

        const activeStatuses = ["Pending", "In Progress", "Reopened"];
        const currentComplaints = complaints.filter(c => activeStatuses.includes(c.status));
        const previousComplaints = complaints.filter(c => !activeStatuses.includes(c.status));

        const summary = {
            total: complaints.length,
            activeCount: currentComplaints.length,
            resolvedCount: complaints.filter(c => c.status === "Resolved" || c.status === "resolved").length,
            reopenedCount: complaints.filter(c => c.status === "Reopened").length
        };

        res.json({
            summary,
            currentComplaints,
            previousComplaints
        });
    } catch (err) {
        logger.error("getResidentComplaints error:", err);
        res.status(500).json({ message: "Failed to load complaint history", error: err.message });
    }
};

// =============================================================================
// 7. GET /api/residents/occupancy — Room-wise occupancy across 77 rooms
// =============================================================================
exports.getRoomOccupancy = async (req, res) => {
    try {
        const { floor } = req.query;

        // Query all students
        const students = await Student.find({ role: "STUDENT" })
            .select("fullName name prn rollNumber branch year classDiv doorNumber")
            .lean();

        // Group students by doorNumber
        const occupancyMap = {};
        ALL_ROOMS.forEach(r => {
            occupancyMap[r] = [];
        });

        const unassignedStudents = [];

        students.forEach(s => {
            const rm = s.doorNumber ? String(s.doorNumber).trim() : null;
            if (rm && isValidRoom(rm)) {
                occupancyMap[rm].push({
                    id: s._id,
                    name: s.fullName || s.name || "—",
                    prn: s.prn,
                    rollNumber: s.rollNumber || "—",
                    branch: s.branch || "—",
                    year: s.year || "—",
                    classDiv: s.classDiv || "—"
                });
            } else {
                unassignedStudents.push({
                    id: s._id,
                    name: s.fullName || s.name || "—",
                    prn: s.prn,
                    rollNumber: s.rollNumber || "—",
                    branch: s.branch || "—",
                    year: s.year || "—",
                    invalidRoom: s.doorNumber || "None"
                });
            }
        });

        // Identify all over-capacity rooms (> 2) for administrative review
        const overCapacityList = [];
        ALL_ROOMS.forEach(rNum => {
            const occ = occupancyMap[rNum] || [];
            if (occ.length > getConfiguredCapacity(rNum)) {
                overCapacityList.push({
                    roomNumber: rNum,
                    occupantCount: occ.length,
                    maxCapacity: getConfiguredCapacity(rNum),
                    occupants: occ
                });
            }
        });

        // Structure room cards by floor with capacity state
        const knownFloors = Object.keys(ROOMS_BY_FLOOR).map(Number).sort((a, b) => a - b);
        const targetFloors = floor ? [parseInt(floor, 10)] : knownFloors;
        const floorsData = targetFloors.filter(f => knownFloors.includes(f)).map(f => {
            const floorRooms = getRoomsByFloor(f).map(rNum => {
                const occupants = occupancyMap[rNum] || [];
                const count = occupants.length;
                const maxCapacity = getConfiguredCapacity(rNum);
                const availablePlaces = Math.max(0, maxCapacity - count);
                const isFull = count >= maxCapacity;
                const isOverCapacity = count > maxCapacity;

                let statusState = "available";
                let statusText = `${count}/${maxCapacity} occupied — ${availablePlaces} ${availablePlaces === 1 ? 'place' : 'places'} available`;
                if (count === 0) {
                    statusState = "vacant";
                    statusText = `0/${maxCapacity} occupied — ${maxCapacity} places available`;
                } else if (isOverCapacity) {
                    statusState = "overcapacity";
                    statusText = `${count}/${maxCapacity} occupied — Over capacity (Requires Administrative Review)`;
                } else if (isFull) {
                    statusState = "full";
                    statusText = `${count}/${maxCapacity} occupied — Full`;
                }

                return {
                    roomNumber: rNum,
                    floor: f,
                    occupantCount: count,
                    maxCapacity,
                    availablePlaces,
                    isFull,
                    isOverCapacity,
                    statusState,
                    statusText,
                    occupants
                };
            });

            return {
                floor: f,
                totalRooms: floorRooms.length,
                assignedResidents: floorRooms.reduce((sum, r) => sum + r.occupantCount, 0),
                rooms: floorRooms
            };
        });

        res.json({
            floors: floorsData,
            unassignedCount: unassignedStudents.length,
            unassignedStudents,
            totalAssigned: students.length - unassignedStudents.length,
            totalStudents: students.length,
            maxCapacityPerRoom: MAX_STUDENTS_PER_ROOM,
            overCapacityCount: overCapacityList.length,
            overCapacityRooms: overCapacityList
        });
    } catch (err) {
        logger.error("getRoomOccupancy error:", err);
        res.status(500).json({ message: "Failed to load room occupancy", error: err.message });
    }
};

// =============================================================================
// 8. GET /api/residents/reports — Comprehensive administrative reports
// =============================================================================
exports.getResidentReports = async (req, res) => {
    try {
        const students = await Student.find({ role: "STUDENT" })
            .select("doorNumber branch year classDiv profileComplete")
            .lean();

        const totalResidents = students.length;
        let assignedCount = 0;
        let unassignedCount = 0;
        let profileCompleteCount = 0;
        let profileIncompleteCount = 0;

        const floorDist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
        const branchDist = {};
        const yearDist = { FY: 0, SY: 0, TY: 0 };
        const divisionDist = {};

        const occupiedRoomsSet = new Set();

        students.forEach(s => {
            if (s.profileComplete) profileCompleteCount++;
            else profileIncompleteCount++;

            if (s.doorNumber && isValidRoom(s.doorNumber)) {
                assignedCount++;
                const fl = getFloorFromRoom(s.doorNumber);
                if (fl && floorDist[fl] !== undefined) floorDist[fl]++;
                occupiedRoomsSet.add(s.doorNumber);
            } else {
                unassignedCount++;
            }

            if (s.branch) {
                branchDist[s.branch] = (branchDist[s.branch] || 0) + 1;
            }

            if (s.year && yearDist[s.year] !== undefined) {
                yearDist[s.year]++;
            }

            if (s.classDiv) {
                divisionDist[s.classDiv] = (divisionDist[s.classDiv] || 0) + 1;
            }
        });

        // Calculate room occupancy distribution
        const roomCounts = {};
        ALL_ROOMS.forEach(r => { roomCounts[r] = 0; });
        students.forEach(s => {
            if (s.doorNumber && isValidRoom(s.doorNumber)) {
                roomCounts[s.doorNumber] = (roomCounts[s.doorNumber] || 0) + 1;
            }
        });

        let vacantRoomsCount = 0;
        let singleOccupancyCount = 0;
        let fullRoomsCount = 0;
        let overCapacityRoomsCount = 0;

        ALL_ROOMS.forEach(r => {
            const cnt = roomCounts[r];
            if (cnt === 0) vacantRoomsCount++;
            else if (cnt === 1) singleOccupancyCount++;
            else if (cnt === getConfiguredCapacity(r)) fullRoomsCount++;
            else if (cnt > getConfiguredCapacity(r)) overCapacityRoomsCount++;
        });

        res.json({
            overview: {
                totalResidents,
                assignedCount,
                unassignedCount,
                profileCompleteCount,
                profileIncompleteCount,
                emptyRoomsCount: vacantRoomsCount,
                vacantRoomsCount,
                singleOccupancyCount,
                fullRoomsCount,
                overCapacityRoomsCount,
                maxCapacityPerRoom: MAX_STUDENTS_PER_ROOM,
                totalRooms: ALL_ROOMS.length
            },
            floorDistribution: floorDist,
            branchDistribution: branchDist,
            yearDistribution: yearDist,
            divisionDistribution: divisionDist
        });
    } catch (err) {
        logger.error("getResidentReports error:", err);
        res.status(500).json({ message: "Failed to generate reports", error: err.message });
    }
};

// =============================================================================
// 9. GET /api/residents/export — Secure sanitized CSV export
// =============================================================================
exports.exportResidentsCSV = async (req, res) => {
    try {
        const { floor, branch, year, roomStatus, profileStatus } = req.query;

        const filter = { role: "STUDENT" };

        if (floor) {
            const fNum = Number(floor);
            if (![1, 2, 3, 4, 5].includes(fNum)) {
                return res.status(400).json({ message: "Choose a valid floor from 1 through 5." });
            }
            filter.$and = [{ doorNumber: { $in: getRoomsByFloor(fNum) } }];
        }
        if (branch) filter.branch = String(branch).trim().toUpperCase();
        if (year) filter.year = String(year).trim().toUpperCase();
        if (roomStatus === "assigned") {
            filter.doorNumber = { $exists: true, $nin: [null, ""] };
        } else if (roomStatus === "unassigned") {
            filter.$or = [
                { doorNumber: { $exists: false } },
                { doorNumber: null },
                { doorNumber: "" }
            ];
        }
        if (profileStatus === "complete") filter.profileComplete = true;
        if (profileStatus === "incomplete") filter.profileComplete = false;

        const students = await Student.find(filter)
            .sort({ doorNumber: 1, prn: 1 })
            .lean();

        // Build Excel-compatible CSV content (starts with mandatory 5 template columns, followed by non-sensitive identity fields)
        const headers = [
            "PRN",
            "Branch",
            "Room",
            "Parent Contact Number",
            "Student Contact Number",
            "Full Name",
            "Roll Number",
            "Official College Email",
            "Year",
            "Division",
            "Floor"
        ];
        const rows = [headers.join(",")];

        students.forEach(s => {
            const fl = s.doorNumber ? (getFloorFromRoom(s.doorNumber) || "") : "";
            const rowValues = [
                sanitizeCSVCell(s.prn || ""),
                sanitizeCSVCell(s.branch || ""),
                sanitizeCSVCell(s.doorNumber || ""),
                sanitizeCSVCell(""),
                sanitizeCSVCell(""),
                sanitizeCSVCell(s.fullName || s.name || ""),
                sanitizeCSVCell(s.rollNumber || ""),
                sanitizeCSVCell(s.email || ""),
                sanitizeCSVCell(s.year || ""),
                sanitizeCSVCell(s.classDiv || ""),
                sanitizeCSVCell(fl)
            ];
            rows.push(rowValues.join(","));
        });

        // Prefix with UTF-8 Byte Order Mark (\uFEFF) for native Microsoft Excel character decoding
        const csvContent = "\uFEFF" + rows.join("\r\n");

        // Audit the export action
        const admin = await User.findById(req.user.id);
        await ResidentAuditLog.create({
            action: "CSV_EXPORT",
            performedBy: req.user.id,
            adminName: admin ? (admin.name || admin.email) : "Administrator",
            adminRole: req.user.role,
            adminEmail: admin?.email || "",
            details: { recordCount: students.length, filters: req.query },
            ipAddress: req.ip || req.connection?.remoteAddress || ""
        });

        logger.info(`[AUDIT] CSV Export of ${students.length} resident records by ${req.user.role}`);

        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", 'attachment; filename="hostel_residents_export.csv"');
        res.setHeader("Cache-Control", "no-store");
        res.status(200).send(csvContent);
    } catch (err) {
        logger.error("exportResidentsCSV error:", err);
        res.status(500).json({ message: "Failed to export resident records", error: err.message });
    }
};

// =============================================================================
// 10. GET /api/residents/import-template — Exclusive INCHARGE template download
// =============================================================================
exports.downloadImportTemplate = async (req, res) => {
    try {
        const csvContent = "\uFEFFPRN,Branch,Room,Parent Contact Number,Student Contact Number\r\nf21ce101,CE,101,9820012345,9820054321\r\nf21it102,IT,102,9821012345,9821054321\r\n";
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", 'attachment; filename="resident_import_template.csv"');
        res.status(200).send(csvContent);
    } catch (err) {
        logger.error("downloadImportTemplate error:", err);
        res.status(500).json({ message: "Failed to download template", error: err.message });
    }
};

// =============================================================================
// 11. POST /api/residents/import-preview — Exclusive INCHARGE parse & match (0 DB writes)
// =============================================================================
exports.previewImportResidentsCSV = async (req, res) => {
    try {
        const { rows } = req.body;
        if (!Array.isArray(rows) || rows.length === 0) {
            return res.status(400).json({ message: "No CSV records supplied for preview" });
        }

        const SUPPORTED_BRANCHES = ["CE", "ENTC", "IT", "AIDS", "ECE"];
        const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;

        const maskPhoneNumber = (phone) => {
            if (!phone) return "";
            const str = String(phone).replace(/\D/g, "");
            if (str.length < 10) return "••••••••••";
            return `+91 ••••• ••${str.slice(-3)}`;
        };

        // Fetch all existing students by PRN for matching and batch projection
        const existingStudents = await Student.find({ role: "STUDENT" }).lean();
        const studentMapByPRN = new Map();
        existingStudents.forEach(s => {
            if (s.prn) studentMapByPRN.set(s.prn.trim().toLowerCase(), s);
        });

        // Strip initial UTF-8 BOM (\uFEFF) from header keys if present
        const sanitizedRows = rows.map(r => {
            const clean = {};
            for (const [k, v] of Object.entries(r)) {
                clean[k.replace(/^\uFEFF/, "").trim()] = v;
            }
            return clean;
        });

        const seenPRNsInFile = new Set();
        const previewRecords = [];

        sanitizedRows.forEach((row, index) => {
            const rawPRN = String(row.PRN || row.prn || "").trim();
            const rawBranch = String(row.Branch || row.branch || "").trim().toUpperCase();
            const rawRoom = String(row.Room || row.room || row.doorNumber || row["Room Number"] || "").trim();
            const rawParentPhone = String(row["Parent Contact Number"] || row["Parent Phone"] || row.parentContactNumber || row.guardianPhone || "").trim();
            const rawStudentPhone = String(row["Student Contact Number"] || row["Student Phone"] || row.studentContactNumber || row.mobileNumber || "").trim();

            const recordErrors = [];

            // 1. PRN Validation
            if (!rawPRN) {
                recordErrors.push("Missing required field: PRN");
            } else if (seenPRNsInFile.has(rawPRN.toLowerCase())) {
                recordErrors.push("Duplicate PRN in CSV file");
            } else {
                seenPRNsInFile.add(rawPRN.toLowerCase());
            }

            const matchedStudent = rawPRN ? studentMapByPRN.get(rawPRN.toLowerCase()) : null;
            if (rawPRN && !matchedStudent) {
                recordErrors.push(`No existing student found with PRN ${rawPRN}`);
            }

            // 2. Branch Validation
            if (!rawBranch) {
                recordErrors.push("Missing required field: Branch");
            } else if (!SUPPORTED_BRANCHES.includes(rawBranch)) {
                recordErrors.push(`Invalid branch '${rawBranch}'. Must be one of: ${SUPPORTED_BRANCHES.join(", ")}`);
            }

            // 3. Room Validation
            if (!rawRoom) {
                recordErrors.push("Missing required field: Room");
            } else if (!isValidRoom(rawRoom)) {
                recordErrors.push(`Invalid room '${rawRoom}'. Must be a room in the hostel inventory`);
            }

            // 4. Parent Contact Number Validation
            const cleanParentDigits = rawParentPhone.replace(/\D/g, "");
            if (!rawParentPhone) {
                recordErrors.push("Missing required field: Parent Contact Number");
            } else if (!INDIAN_MOBILE_REGEX.test(cleanParentDigits)) {
                recordErrors.push("Invalid Parent Contact Number. Must be a valid 10-digit Indian mobile number (/^[6-9]\\d{9}$/)");
            }

            // 5. Student Contact Number Validation
            const cleanStudentDigits = rawStudentPhone.replace(/\D/g, "");
            if (!rawStudentPhone) {
                recordErrors.push("Missing required field: Student Contact Number");
            } else if (!INDIAN_MOBILE_REGEX.test(cleanStudentDigits)) {
                recordErrors.push("Invalid Student Contact Number. Must be a valid 10-digit Indian mobile number (/^[6-9]\\d{9}$/)");
            }

            const isError = recordErrors.length > 0;

            let hasRoomChange = false;
            let hasBranchChange = false;
            let hasParentPhoneChange = false;
            let hasStudentPhoneChange = false;

            let currentRoom = null;
            let currentBranch = null;
            let currentParentPhone = null;
            let currentStudentPhone = null;

            if (matchedStudent) {
                currentRoom = matchedStudent.doorNumber || "Unassigned";
                currentBranch = matchedStudent.branch || "Unassigned";
                currentParentPhone = matchedStudent.guardianPhone || null;
                currentStudentPhone = matchedStudent.mobileNumber || null;

                if (rawRoom && rawRoom !== matchedStudent.doorNumber) {
                    hasRoomChange = true;
                }
                if (rawBranch && rawBranch !== matchedStudent.branch) {
                    hasBranchChange = true;
                }
                if (cleanParentDigits && cleanParentDigits !== (matchedStudent.guardianPhone || "")) {
                    hasParentPhoneChange = true;
                }
                if (cleanStudentDigits && cleanStudentDigits !== (matchedStudent.mobileNumber || "")) {
                    hasStudentPhoneChange = true;
                }
            }

            previewRecords.push({
                rowIndex: index + 1,
                prn: rawPRN,
                matchedStudentId: matchedStudent ? matchedStudent._id : null,
                studentName: matchedStudent ? (matchedStudent.fullName || matchedStudent.name) : "—",
                currentRoom,
                newRoom: rawRoom,
                hasRoomChange,
                currentBranch,
                newBranch: rawBranch,
                hasBranchChange,
                currentParentPhoneMasked: maskPhoneNumber(currentParentPhone),
                newParentPhoneMasked: maskPhoneNumber(cleanParentDigits),
                hasParentPhoneChange,
                currentStudentPhoneMasked: maskPhoneNumber(currentStudentPhone),
                newStudentPhoneMasked: maskPhoneNumber(cleanStudentDigits),
                hasStudentPhoneChange,
                cleanData: !isError ? {
                    prn: matchedStudent.prn,
                    branch: rawBranch,
                    room: rawRoom,
                    parentPhone: cleanParentDigits,
                    studentPhone: cleanStudentDigits
                } : null,
                isValid: !isError,
                errors: recordErrors
            });
        });

        const proposedChanges = previewRecords.filter(record => record.isValid).map(record => record.cleanData);
        const { overCapacityRooms } = calculateBatchProjections(proposedChanges, existingStudents);
        for (const record of previewRecords) {
            const projection = overCapacityRooms.get(record.newRoom);
            if (!record.isValid || !projection) continue;
            record.errors.push(`Room ${record.newRoom} would exceed maximum capacity of ${projection.maxCapacity} students (projected: ${projection.projectedOccupancy})`);
            record.isValid = false;
            record.cleanData = null;
        }
        const valid = previewRecords.filter(record => record.isValid);

        // PREVIEW ONLY: Does not modify database
        res.json({
            previewId: `prev_${Date.now()}`,
            summary: {
                totalRows: rows.length,
                validRows: valid.length,
                roomChangesCount: valid.filter(record => record.hasRoomChange).length,
                unchangedCount: valid.filter(record => !record.hasRoomChange && !record.hasBranchChange &&
                    !record.hasParentPhoneChange && !record.hasStudentPhoneChange).length,
                errorCount: rows.length - valid.length,
                maxStudentsPerRoom: MAX_STUDENTS_PER_ROOM,
                overCapacityRoomsCount: overCapacityRooms.size
            },
            roomProjections: Array.from(overCapacityRooms.values()),
            records: previewRecords
        });
    } catch (err) {
        logger.error("previewImportResidentsCSV error:", err);
        res.status(500).json({ message: "Failed to parse import preview", error: err.message });
    }
};

// =============================================================================
// 12. POST /api/residents/import-confirm — Exclusive INCHARGE confirmed commit
// =============================================================================
exports.confirmImportResidentsCSV = async (req, res) => {
    try {
        const { records, idempotencyKey } = req.body;
        if (!Array.isArray(records) || records.length === 0) {
            return res.status(400).json({ message: "No confirmed records provided to import" });
        }

        const SUPPORTED_BRANCHES = ["CE", "ENTC", "IT", "AIDS", "ECE"];
        const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;

        // Prevent accidental duplicate application of the same import
        if (idempotencyKey) {
            const existingImport = await ResidentAuditLog.findOne({
                action: "CSV_IMPORT",
                "details.idempotencyKey": idempotencyKey
            });
            if (existingImport) {
                return res.status(409).json({
                    message: "This import batch has already been applied. Duplicate import prevented.",
                    appliedCount: 0
                });
            }
        }

        const admin = await User.findById(req.user.id);
        const adminName = admin ? (admin.name || admin.email) : "Hostel In-Charge";

        let appliedCount = 0;
        let failedCount = 0;
        const failedDetails = [];
        const normalizedPRNs = new Set();
        const StudentRoster = require("../models/StudentRoster");
        const { supportsTransactions } = await getMongoTopologyStatus();

        // Batch projected occupancy validation: reject entire import if any room would exceed 2
        const existingStudents = await Student.find({ role: "STUDENT" }).lean();
        const { overCapacityRooms, isBatchValid } = calculateBatchProjections(records.map(r => r.cleanData || r), existingStudents);

        if (!isBatchValid) {
            const conflictDetails = Array.from(overCapacityRooms.values()).map(o => `Room ${o.roomNumber} (projected: ${o.projectedOccupancy}/${o.maxCapacity})`).join(", ");
            return res.status(400).json({
                message: `Import rejected: One or more rooms would exceed their available capacity: ${conflictDetails}. Please correct the CSV and generate a new preview.`,
                conflictingRooms: Array.from(overCapacityRooms.values())
            });
        }

        for (const item of records) {
            try {
                const data = item.cleanData || item;
                const prn = String(data.prn || data.PRN || "").trim();
                const branch = String(data.branch || data.Branch || "").trim().toUpperCase();
                const room = String(data.room || data.doorNumber || data.Room || "").trim();
                const parentPhone = String(data.parentPhone || data["Parent Contact Number"] || data.guardianPhone || "").replace(/\D/g, "");
                const studentPhone = String(data.studentPhone || data["Student Contact Number"] || data.mobileNumber || "").replace(/\D/g, "");

                // Validate all 5 required fields strictly
                if (!prn || !branch || !room || !parentPhone || !studentPhone) {
                    failedCount++;
                    failedDetails.push({ prn: prn || "Unknown", error: "Missing required fields" });
                    continue;
                }

                if (!SUPPORTED_BRANCHES.includes(branch)) {
                    failedCount++;
                    failedDetails.push({ prn, error: `Invalid branch ${branch}` });
                    continue;
                }

                if (!isValidRoom(room)) {
                    failedCount++;
                    failedDetails.push({ prn, error: `Invalid room ${room}` });
                    continue;
                }

                if (!INDIAN_MOBILE_REGEX.test(parentPhone)) {
                    failedCount++;
                    failedDetails.push({ prn, error: "Invalid parent contact number" });
                    continue;
                }

                if (!INDIAN_MOBILE_REGEX.test(studentPhone)) {
                    failedCount++;
                    failedDetails.push({ prn, error: "Invalid student contact number" });
                    continue;
                }

                const normalizedPRN = prn.toLowerCase();
                if (normalizedPRNs.has(normalizedPRN)) {
                    failedCount++;
                    failedDetails.push({ prn, error: "Duplicate PRN in CSV file" });
                    continue;
                }
                normalizedPRNs.add(normalizedPRN);

                const applyRow = async (session = null) => {
                    let student = await Student.findOne({ prn, role: "STUDENT" }).session(session);
                    if (!student) throw new Error("Student not found");
                    if (room !== (student.doorNumber || "")) {
                        const allocation = await assignStudentRoomAtomic({
                            studentId: student._id,
                            newRoom: room,
                            previousRoom: student.doorNumber || null,
                            adminName,
                            reason: "Bulk CSV Import",
                            updateAdmissionRoster: true,
                            session
                        });
                        student = allocation.student;
                    }
                    student.branch = branch;
                    student.guardianPhone = parentPhone;
                    student.mobileNumber = studentPhone;
                    await student.save({ session });
                    await StudentRoster.updateOne({
                        admissionStatus: { $in: ["APPROVED", "PENDING_APPROVAL"] },
                        $or: [{ userId: student._id }, { userId: null, email: student.email }]
                    }, {
                        $set: { doorNumber: room, branch, parentMobile: parentPhone, studentMobile: studentPhone }
                    }, { session });
                };
                if (supportsTransactions) {
                    const session = await mongoose.startSession();
                    try {
                        await session.withTransaction(() => applyRow(session));
                    } finally {
                        await session.endSession();
                    }
                } else {
                    await applyRow();
                }

                appliedCount++;
            } catch (recordErr) {
                failedCount++;
                failedDetails.push({ prn: item.prn || "Unknown", error: recordErr.message });
            }
        }

        // Record audit log for the bulk import (no phone numbers in general log)
        await ResidentAuditLog.create({
            action: "CSV_IMPORT",
            performedBy: req.user.id,
            adminName,
            adminRole: req.user.role,
            adminEmail: admin?.email || "",
            details: {
                totalSubmitted: records.length,
                appliedCount,
                failedCount,
                idempotencyKey: idempotencyKey || null
            },
            ipAddress: req.ip || req.connection?.remoteAddress || ""
        });

        logger.info(`[AUDIT] CSV Bulk Import completed by ${req.user.role} (${adminName}): ${appliedCount} records updated, ${failedCount} errors`);

        res.json({
            message: `Import complete: ${appliedCount} records updated successfully`,
            appliedCount,
            failedCount,
            failedDetails
        });
    } catch (err) {
        logger.error("confirmImportResidentsCSV error:", err);
        res.status(500).json({ message: "Failed to apply bulk import", error: err.message });
    }
};

// =============================================================================
// POST /api/residents/:id/checkout
// Manual student check-out: records departureDate & reason, sets CHECKED_OUT,
// vacates room atomically, preserves history, and revokes resident sessions/sockets.
// =============================================================================
exports.checkoutResident = async (req, res) => {
    try {
        const { id } = req.params;
        const { departureDate, reason, previewOnly = false } = req.body;

        const student = await Student.findOne({ _id: id, role: "STUDENT" });
        if (!student) {
            return res.status(404).json({ message: "Resident not found" });
        }

        if (student.hostelAdmissionStatus === "CHECKED_OUT") {
            return res.status(400).json({
                message: "Resident is already checked out.",
                code: "ALREADY_CHECKED_OUT"
            });
        }

        const openComplaints = await Complaint.find(scopeConfidential({
            studentId: student._id,
            $and: [await complaintVisibility(req.user)],
            status: { $in: ["Pending", "In Progress", "Reopened"] },
            lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED", "ADMINISTRATIVELY_CLOSED"] }
        }, req.user)).select("title status category createdAt").lean();

        if (previewOnly) {
            return res.json({
                success: true,
                resident: {
                    id: student._id,
                    name: student.fullName || student.name,
                    prn: student.prn,
                    currentRoom: student.doorNumber || null
                },
                openComplaintsCount: openComplaints.length,
                openComplaints
            });
        }

        const cleanReason = (reason || "").trim();
        if (!cleanReason) {
            return res.status(400).json({ message: "A mandatory check-out reason is required." });
        }

        const effectiveDeparture = departureDate ? new Date(departureDate) : new Date();
        if (isNaN(effectiveDeparture.getTime())) {
            return res.status(400).json({ message: "Invalid departureDate provided." });
        }

        const adminName = req.user?.name || req.user?.email || "Administrator";
        const { vacateStudentRoomAtomic, assignStudentRoomAtomic } = require("../services/roomOccupancyService");
        const vacateResult = await vacateStudentRoomAtomic({
            studentId: student._id,
            adminName,
            reason: `Checked out: ${cleanReason}`
        });

        try {
            student.hostelAdmissionStatus = "CHECKED_OUT";
            student.isHostelResident = false;
            student.departureDate = effectiveDeparture;
            student.checkoutReason = cleanReason;
            student.refreshTokenHash = null; // Revoke active refresh sessions immediately
            student.tokenInvalidBefore = new Date(); // Revoke already-issued access JWTs immediately
            await student.save();
        } catch (saveErr) {
            if (vacateResult?.vacated && vacateResult?.room) {
                await assignStudentRoomAtomic({
                    studentId: student._id,
                    newRoom: vacateResult.room,
                    adminName,
                    reason: "Compensating rollback after failed check-out status save"
                }).catch(() => {});
            }
            throw saveErr;
        }

        // Sync StudentRoster departure metadata without deleting historical roster record
        const StudentRoster = require("../models/StudentRoster");
        if (student.email || student.prn) {
            await StudentRoster.updateOne(
                { $or: [...(student.email ? [{ email: student.email.toLowerCase() }] : []), ...(student.prn ? [{ prn: student.prn.toUpperCase() }] : [])] },
                {
                    $set: { departureDate: effectiveDeparture, isHostelResident: false },
                    $push: {
                        auditTrail: {
                            action: "STUDENT_CHECKED_OUT",
                            performedBy: { id: req.user.id, name: adminName, role: req.user.role },
                            details: { reason: cleanReason, vacatedRoom: vacateResult.room || null, departureDate: effectiveDeparture },
                            timestamp: new Date()
                        }
                    }
                }
            ).catch(() => {});
        }

        try {
            const { disconnectUserSockets } = require("../socket");
            disconnectUserSockets(student._id);
        } catch (_) {}

        await ResidentAuditLog.create({
            action: "STUDENT_CHECKED_OUT",
            performedBy: req.user.id,
            adminName,
            adminRole: req.user.role,
            adminEmail: req.user.email || "",
            targetStudent: student._id,
            studentName: student.fullName || student.name || "",
            studentPRN: student.prn || "",
            details: {
                reason: cleanReason,
                departureDate: effectiveDeparture,
                vacatedRoom: vacateResult.room || null,
                openComplaintsAtCheckout: openComplaints.length
            },
            ipAddress: req.ip || ""
        });

        res.json({
            success: true,
            message: `Checked out ${student.fullName || student.name}${vacateResult.vacated ? ` and vacated Room ${vacateResult.room}` : ""}.`,
            vacatedRoom: vacateResult.room || null,
            openComplaintsWarning: openComplaints.length,
            resident: {
                id: student._id,
                hostelAdmissionStatus: student.hostelAdmissionStatus,
                isHostelResident: student.isHostelResident,
                departureDate: student.departureDate,
                doorNumber: student.doorNumber
            }
        });
    } catch (err) {
        logger.error("checkoutResident error:", err);
        res.status(500).json({ message: "Failed to check out resident", error: err.message });
    }
};

// =============================================================================
// POST /api/residents/term-turnover/preview & /apply
// Bulk academic term renewal, year progression, and check-out with mandatory preview.
// =============================================================================
exports.previewBulkTermTurnover = async (req, res) => {
    try {
        const { residentIds = [], action = "RENEW", academicTerm = "", nextYear = "" } = req.body;
        if (!Array.isArray(residentIds) || residentIds.length === 0) {
            return res.status(400).json({ message: "Select at least one resident for term turnover preview." });
        }
        if (!TERM_ACTIONS.includes(action)) {
            return res.status(400).json({ message: `Invalid action. Allowed: ${TERM_ACTIONS.join(", ")}` });
        }

        const students = await Student.find({ _id: { $in: residentIds }, role: "STUDENT" })
            .select("name fullName prn email year doorNumber hostelAdmissionStatus academicTerm")
            .lean();

        const openComplaints = await Complaint.find(scopeConfidential({
            studentId: { $in: students.map(s => s._id) },
            $and: [await complaintVisibility(req.user)],
            status: { $in: ["Pending", "In Progress", "Reopened"] },
            lifecycleState: { $nin: ["RESOLVED", "AWAITING_STUDENT_CONFIRMATION", "CONFIRMED", "CLOSED", "ADMINISTRATIVELY_CLOSED"] }
        }, req.user)).select("studentId").lean();

        const openByStudent = {};
        for (const c of openComplaints) {
            const k = String(c.studentId);
            openByStudent[k] = (openByStudent[k] || 0) + 1;
        }

        const previewRows = students.map(s => ({
            id: s._id,
            name: s.fullName || s.name,
            prn: s.prn,
            currentYear: s.year || null,
            nextYear: action === "RENEW" && nextYear ? nextYear : s.year,
            currentTerm: s.academicTerm || "",
            nextTerm: academicTerm || s.academicTerm || "",
            currentRoom: s.doorNumber || null,
            willVacateRoom: action === "CHECK_OUT" && Boolean(s.doorNumber),
            currentStatus: s.hostelAdmissionStatus,
            nextStatus: action === "RENEW" ? "ACTIVE" : (action === "CHECK_OUT" ? "CHECKED_OUT" : "EXPIRED"),
            openComplaintsCount: openByStudent[String(s._id)] || 0
        }));

        res.json({
            success: true,
            action,
            totalSelected: previewRows.length,
            roomsToVacateCount: previewRows.filter(r => r.willVacateRoom).length,
            withOpenComplaintsCount: previewRows.filter(r => r.openComplaintsCount > 0).length,
            previewRows
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to preview bulk term turnover", error: err.message });
    }
};

exports.applyBulkTermTurnover = async (req, res) => {
    try {
        const { residentIds = [], action = "RENEW", academicTerm = "", nextYear = "", reason = "", confirmApply = false } = req.body;
        if (confirmApply !== true) {
            return res.status(400).json({ message: "Explicit administrator confirmation (confirmApply: true) is required.", requiresConfirmation: true });
        }
        if (!Array.isArray(residentIds) || residentIds.length === 0) {
            return res.status(400).json({ message: "residentIds array is required." });
        }
        if (!TERM_ACTIONS.includes(action)) {
            return res.status(400).json({ message: `Invalid action. Allowed: ${TERM_ACTIONS.join(", ")}` });
        }

        const adminName = req.user?.name || req.user?.email || "Administrator";
        const { vacateStudentRoomAtomic } = require("../services/roomOccupancyService");
        const { disconnectUserSockets } = require("../socket");
        const StudentRoster = require("../models/StudentRoster");
        const supportsTransactions = (await require("../utils/mongoTopology").getMongoTopologyStatus()).supportsTransactions;
        const now = new Date();
        const apply = async (session = null) => {
            const students = await Student.find({ _id: { $in: residentIds }, role: "STUDENT" }).session(session);
            const options = { session, runValidators: true };

            for (const student of students) {
                const rosterFilter = { $or: [{ userId: student._id }, { email: student.email }] };
                let changes;
                let current;
                if (action === "RENEW") {
                    changes = {
                        ...(academicTerm ? { academicTerm: academicTerm.trim() } : {}),
                        ...(["FY", "SY", "TY"].includes(nextYear) ? { year: nextYear } : {}),
                        isHostelResident: true,
                        departureDate: null
                    };
                    current = { ...changes, hostelAdmissionStatus: "ACTIVE", checkoutReason: "" };
                } else {
                    changes = { departureDate: now };
                    current = { departureDate: now, refreshTokenHash: null, tokenInvalidBefore: now };
                    if (action === "CHECK_OUT") {
                        await vacateStudentRoomAtomic({
                            studentId: student._id,
                            adminName,
                            reason: reason || "Bulk term check-out (" + (academicTerm || "Term end") + ")",
                            session
                        });
                        changes.isHostelResident = false;
                        Object.assign(current, { isHostelResident: false, hostelAdmissionStatus: "CHECKED_OUT", checkoutReason: reason || "Bulk term check-out" });
                    } else {
                        current.hostelAdmissionStatus = "EXPIRED";
                    }
                }
                await Student.updateOne({ _id: student._id }, { $set: current }, options);
                try {
                    await StudentRoster.updateOne(rosterFilter, { $set: changes }, options);
                } catch (err) {
                    if (!session && action === "RENEW") {
                        const previous = Object.fromEntries(Object.keys(current).map(key => [key, student[key]]));
                        await Student.updateOne({ _id: student._id, ...current }, { $set: previous });
                    }
                    throw err;
                }
            }

            const audit = new ResidentAuditLog({
                action: "BULK_TERM_TURNOVER",
                performedBy: req.user.id,
                adminName,
                adminRole: req.user.role,
                adminEmail: req.user.email || "",
                details: { action, academicTerm, nextYear, reason, updatedCount: students.length, residentIds },
                ipAddress: req.ip || ""
            });
            await audit.save({ session });
            return students.map(student => student._id);
        };

        let updatedIds;
        if (supportsTransactions) {
            const session = await mongoose.startSession();
            try {
                updatedIds = await session.withTransaction(() => apply(session));
            } finally {
                await session.endSession();
            }
        } else {
            updatedIds = await apply();
        }
        if (action !== "RENEW") {
            for (const id of updatedIds) {
                try { disconnectUserSockets(id); } catch (_) {}
            }
        }
        const updatedCount = updatedIds.length;


        res.json({
            success: true,
            action,
            updatedCount,
            message: `Bulk term turnover (${action}) applied to ${updatedCount} resident(s).`
        });
    } catch (err) {
        res.status(500).json({ message: "Failed to apply bulk term turnover", error: err.message });
    }
};

// =============================================================================
// POST /api/residents/:id/checkout-reverse
// Authorized correction/reversal of a resident check-out with reason & audit log.
// =============================================================================
exports.reverseCheckoutResident = async (req, res) => {
    try {
        const { id } = req.params;
        const { reason, restoreRoom = null } = req.body;
        if (!reason || !String(reason).trim()) {
            return res.status(400).json({ message: "A mandatory reason is required to reverse a check-out." });
        }
        const cleanReason = String(reason).trim();

        const adminName = req.user?.name || req.user?.email || "Administrator";
        const applyReversal = async (session = null) => {
            let student = await Student.findOne({ _id: id, role: "STUDENT" }).session(session);
            if (!student) throw Object.assign(new Error("Resident not found."), { statusCode: 404 });
            if (student.hostelAdmissionStatus !== "CHECKED_OUT") {
                throw Object.assign(new Error("Resident is not in CHECKED_OUT status."), { code: "NOT_CHECKED_OUT" });
            }
            let allocatedRoom = null;
            if (restoreRoom) {
                const allocation = await assignStudentRoomAtomic({
                    studentId: student._id,
                    newRoom: String(restoreRoom).trim().toUpperCase(),
                    adminName,
                    reason: `Check-out reversed: ${cleanReason}`,
                    updateAdmissionRoster: true,
                    session
                });
                student = allocation.student;
                allocatedRoom = student.doorNumber;
            }

            student.hostelAdmissionStatus = "ACTIVE";
            student.isHostelResident = true;
            student.departureDate = null;
            student.checkoutReason = "";
            await student.save({ session });

            const StudentRoster = require("../models/StudentRoster");
            if (student.email || student.prn) {
                await StudentRoster.updateOne(
                    { $or: [...(student.email ? [{ email: student.email.toLowerCase() }] : []), ...(student.prn ? [{ prn: student.prn.toUpperCase() }] : [])] },
                    {
                        $set: { departureDate: null, isHostelResident: true, ...(allocatedRoom ? { doorNumber: allocatedRoom } : {}) },
                        $push: {
                            auditTrail: {
                                action: "STUDENT_CHECKOUT_REVERSED",
                                performedBy: { id: req.user.id, name: adminName, role: req.user.role },
                                details: { reason: cleanReason, allocatedRoom },
                                timestamp: new Date()
                            }
                        }
                    },
                    { session }
                );
            }

            const audit = new ResidentAuditLog({
                action: "STUDENT_CHECKOUT_REVERSED",
                performedBy: req.user.id,
                adminName,
                adminRole: req.user.role,
                adminEmail: req.user.email || "",
                targetStudent: student._id,
                studentName: student.fullName || student.name || "",
                studentPRN: student.prn || "",
                details: { reason: cleanReason, allocatedRoom },
                ipAddress: req.ip || ""
            });
            await audit.save({ session });
            return { student, allocatedRoom };
        };

        let result;
        if ((await getMongoTopologyStatus()).supportsTransactions) {
            const session = await mongoose.startSession();
            try {
                result = await session.withTransaction(() => applyReversal(session));
            } finally {
                await session.endSession();
            }
        } else {
            result = await applyReversal();
        }
        const { student, allocatedRoom } = result;

        res.json({
            success: true,
            message: `Check-out reversed for ${student.fullName || student.name}.`,
            allocatedRoom,
            resident: {
                id: student._id,
                hostelAdmissionStatus: student.hostelAdmissionStatus,
                isHostelResident: student.isHostelResident,
                doorNumber: student.doorNumber
            }
        });
    } catch (err) {
        res.status(err.statusCode || 400).json({ message: err.message, ...(err.code === "NOT_CHECKED_OUT" ? { code: err.code } : {}) });
    }
};
