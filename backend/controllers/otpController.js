const nodemailer = require("nodemailer");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const { User, Student } = require("../models/User");
const { isValidRoom } = require("../utils/hostelRooms");
const { checkRoomCapacity, assignStudentRoomAtomic, atomicConvertRosterToRegistered } = require("../services/roomOccupancyService");
const OTP = require("../models/OTP");
const StudentRoster = require("../models/StudentRoster");
const logger = require("../utils/logger");
const generateTokens = require("../utils/generateTokens");
const { getMongoTopologyStatus } = require("../utils/mongoTopology");

const JWT_SECRET = process.env.JWT_SECRET;
const OTP_BCRYPT_ROUNDS = 6;                    // Low rounds — OTP is short-lived anyway
const OTP_EXPIRY_MS = 10 * 60 * 1000;       // 10 minutes
const RESEND_COOLDOWN_S = process.env.NODE_ENV === "production" ? 60 : 2;                    // Cooldown between sends (relaxed in dev)
const MAX_ATTEMPTS = 5;
const INACTIVE_STUDENT = {
    message: "Your account has been deactivated. Please contact Administration.",
    code: "ACCOUNT_DEACTIVATED"
};

async function consumeOtp(email, code, maxAttempts) {
    const record = await OTP.findOne({ email }).lean();
    const unavailable = { status: 400, message: "No active OTP found. Please request a new one." };
    if (!record) return unavailable;

    const generation = { _id: record._id, otp: record.otp };
    if (record.expiresAt.getTime() <= Date.now()) {
        await OTP.deleteOne(generation);
        return { status: 400, message: "OTP has expired. Please request a new one." };
    }
    const limitReached = { status: 429, message: "Too many incorrect OTP attempts. Please request a new one." };
    if (record.attempts >= maxAttempts) return limitReached;

    const isMatch = await bcrypt.compare(code, record.otp);
    const active = { ...generation, attempts: { $lt: maxAttempts }, expiresAt: { $gt: new Date() } };
    if (isMatch) {
        const result = await OTP.deleteOne(active);
        return result.deletedCount === 1 ? null : unavailable;
    }
    const updated = await OTP.findOneAndUpdate(active, { $inc: { attempts: 1 } }, { new: true });
    if (!updated) return unavailable;
    const remaining = maxAttempts - updated.attempts;
    if (remaining === 0) return limitReached;
    return { status: 400, message: `Invalid OTP. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.` };
}

// ─── Nodemailer transporter with lightweight failure cooldown ─────────────────
let _transporter = null;
let _usingEthereal = false;
let _smtpConsecutiveFailures = 0;
let _smtpCooldownUntil = 0;
const SMTP_FAILURE_THRESHOLD = 3;
const SMTP_COOLDOWN_MS = 60 * 1000;

const resetTransporter = () => {
    _transporter = null;
    _usingEthereal = false;
};

const getTransporter = async () => {
    if (_smtpCooldownUntil > Date.now()) {
        return null;
    }
    if (_transporter) return _transporter;

    const user = process.env.EMAIL_USER;
    const pass = process.env.EMAIL_PASS;

    if (user && pass) {
        try {
            const gmailTransport = nodemailer.createTransport({
                host: "smtp.gmail.com",
                port: 587,
                secure: false,   // STARTTLS on port 587
                auth: { user, pass },
                tls: { rejectUnauthorized: false },
                connectionTimeout: 4000,
                greetingTimeout: 4000,
                socketTimeout: 8000
            });
            await gmailTransport.verify();
            logger.info("✅ Gmail SMTP verified — real emails will be delivered to students");
            _transporter = gmailTransport;
            _usingEthereal = false;
            _smtpConsecutiveFailures = 0;
            _smtpCooldownUntil = 0;
            return _transporter;
        } catch (err) {
            logger.warn("⚠️  Gmail SMTP verification failed (will fallback to dev test account): " + err.message);
        }
    }

    if (process.env.NODE_ENV === "production") {
        _smtpConsecutiveFailures++;
        if (_smtpConsecutiveFailures >= SMTP_FAILURE_THRESHOLD) {
            _smtpCooldownUntil = Date.now() + SMTP_COOLDOWN_MS;
            logger.warn(`[SMTP] Cooldown active for ${SMTP_COOLDOWN_MS / 1000}s after ${_smtpConsecutiveFailures} consecutive failures.`);
        }
        return null;
    }

    try {
        const testAccount = await nodemailer.createTestAccount();
        _transporter = nodemailer.createTransport({
            host: "smtp.ethereal.email",
            port: 587,
            secure: false,
            auth: { user: testAccount.user, pass: testAccount.pass },
            connectionTimeout: 4000,
            greetingTimeout: 4000,
            socketTimeout: 8000
        });
        _usingEthereal = true;
        _smtpConsecutiveFailures = 0;
        _smtpCooldownUntil = 0;
        logger.info("📧 Ethereal test SMTP active: " + testAccount.user);
        return _transporter;
    } catch (testErr) {
        _smtpConsecutiveFailures++;
        if (_smtpConsecutiveFailures >= SMTP_FAILURE_THRESHOLD) {
            _smtpCooldownUntil = Date.now() + SMTP_COOLDOWN_MS;
            logger.warn(`[SMTP] Cooldown active for ${SMTP_COOLDOWN_MS / 1000}s after ${_smtpConsecutiveFailures} consecutive failures.`);
        }
        logger.warn("⚠️  Ethereal SMTP fallback failed: " + testErr.message + " (OTP will still be generated and printed to console)");
        return null;
    }
};

const sendMailWithCooldown = async (mailOptions) => {
    if (_smtpCooldownUntil > Date.now()) {
        return { delivered: false, previewUrl: null, skippedCooldown: true };
    }
    const transport = await getTransporter();
    if (!transport) {
        return { delivered: false, previewUrl: null };
    }
    try {
        const info = await transport.sendMail(mailOptions);
        _smtpConsecutiveFailures = 0;
        _smtpCooldownUntil = 0;
        return {
            delivered: true,
            previewUrl: _usingEthereal ? nodemailer.getTestMessageUrl(info) : null
        };
    } catch (err) {
        resetTransporter();
        _smtpConsecutiveFailures++;
        if (_smtpConsecutiveFailures >= SMTP_FAILURE_THRESHOLD) {
            _smtpCooldownUntil = Date.now() + SMTP_COOLDOWN_MS;
            logger.warn(`[SMTP] Entering ${SMTP_COOLDOWN_MS / 1000}s cooldown after ${_smtpConsecutiveFailures} send failures: ${err.message}`);
        }
        throw err;
    }
};

// ─── Helpers ──────────────────────────────────────────────────────────────────
const generateOTP = () => require("crypto").randomInt(100000, 1000000).toString();

const RESIDENCY_ENDED_STATUSES = ["CHECKED_OUT", "EXPIRED"];

/**
 * Two independent gates: an APPROVED roster grants hostel access; an allowed institutional
 * email domain grants Anti-Ragging-only (non-resident) access. A roster never re-admits a
 * student whose residency has ended — re-admission is an explicit administrative action.
 */
function resolveStudentEligibility({ email, roster, existingUser, settings }) {
    const allowedDomains = (settings?.allowedStudentDomains?.length ? settings.allowedStudentDomains : ["ms.pict.edu"]).map(d => d.toLowerCase());
    const isPictEmail = allowedDomains.some(d => email.endsWith("@" + d));
    const residencyEnded = Boolean(existingUser && RESIDENCY_ENDED_STATUSES.includes(existingUser.hostelAdmissionStatus));
    const isHostelResident = Boolean(roster && roster.admissionStatus === "APPROVED" && !residencyEnded);

    let hostelAdmissionStatus;
    if (isHostelResident) hostelAdmissionStatus = "ACTIVE";
    else if (residencyEnded) hostelAdmissionStatus = existingUser.hostelAdmissionStatus;
    else hostelAdmissionStatus = roster ? roster.admissionStatus : "NOT_ADMITTED";

    return {
        isPictEmail,
        residencyEnded,
        isHostelResident,
        hostelAdmissionStatus,
        allowed: isHostelResident || isPictEmail,
        institution: roster?.institution || (isPictEmail ? "PICT" : "External"),
        doorNumber: isHostelResident ? (roster?.doorNumber || null) : null
    };
}
const extractPRN = (email) => email.toLowerCase().split("@")[0];

const parsePRN = (prn) => {
    prn = prn.toLowerCase();
    const yearMatch = prn.match(/^f(\d{2})/);
    const joiningYear = yearMatch ? 2000 + parseInt(yearMatch[1], 10) : null;

    const branchMatch = prn.match(/^f\d{2}([a-z]+)/);
    const branchCode = branchMatch ? branchMatch[1] : '';

    const branchMap = { ce: 'CE', et: 'ENTC', it: 'IT', ad: 'AIDS', ec: 'ECE' };
    const branch = branchMap[branchCode] || null;

    return { branch, joiningYear };
};

// =============================================================================
// POST /api/auth/student/send-otp
// =============================================================================
exports.sendOTP = async (req, res) => {
    try {
        let { email } = req.body;
        email = email.toLowerCase().trim();
        const existingUser = await User.findOne({ email });
        const isRegistered = !!existingUser;
        if (existingUser?.isActive === false) return res.status(403).json(INACTIVE_STUDENT);

        const { getSettings } = require("../services/settingsService");
        const settings = await getSettings();
        const roster = await StudentRoster.findOne({ email });

        // Case 1: approved roster (residency not ended) -> hostel resident
        // Case 2: PICT email without hostel eligibility -> non-resident, Anti-Ragging only
        // Case 3: neither -> blocked
        const eligibility = resolveStudentEligibility({ email, roster, existingUser, settings });
        if (!eligibility.allowed) {
            return res.status(403).json({
                message: eligibility.residencyEnded
                    ? "Access restricted: Your hostel residency has ended. Please contact the hostel office for re-admission."
                    : "Access restricted: Only verified PICT institutional students and approved hostel residents may access this portal.",
                ...(eligibility.residencyEnded ? { code: "RESIDENCY_ENDED" } : {})
            });
        }

        // Verify existing user account integrity
        if (existingUser) {
            if (existingUser.role !== "STUDENT") {
                return res.status(403).json({
                    message: `Account is registered with role ${existingUser.role}. Student OTP authentication is not permitted for administrative accounts.`
                });
            }
            if (roster && existingUser.prn && roster.prn && existingUser.prn.toUpperCase() !== roster.prn.toUpperCase()) {
                return res.status(400).json({
                    message: `Email is already registered to PRN ${existingUser.prn}, cannot link to roster PRN ${roster.prn}.`
                });
            }
        }

        // If a roster entry exists with revoked or rejected status, block immediately
        if (roster) {
            if (roster.admissionStatus === "REVOKED") {
                return res.status(403).json({
                    message: `Your hostel registration eligibility has been revoked. Reason: ${roster.rejectionReason || "Not specified"}.`
                });
            }
            if (roster.admissionStatus === "REJECTED") {
                return res.status(403).json({
                    message: `Your hostel admission was not approved. Reason: ${roster.rejectionReason || "Not specified"}.`
                });
            }
        }

        const resendCooldownS = settings?.otpResendCooldownSeconds ?? RESEND_COOLDOWN_S;
        const otpExpiryMs = (settings?.otpExpiryMinutes ?? 10) * 60 * 1000;

        const existing = await OTP.findOne({ email });
        if (existing) {
            const secondsSinceSent = Math.floor((Date.now() - existing.lastSentAt.getTime()) / 1000);
            if (secondsSinceSent < resendCooldownS) {
                const resendAfter = resendCooldownS - secondsSinceSent;
                return res.status(429).json({
                    message: `Please wait ${resendAfter} seconds before requesting a new OTP.`,
                    resendAfter
                });
            }
        }

        const rawOTP = generateOTP();
        const hashedOTP = await bcrypt.hash(rawOTP, OTP_BCRYPT_ROUNDS);

        await OTP.findOneAndUpdate(
            { email },
            {
                otp: hashedOTP,
                expiresAt: new Date(Date.now() + otpExpiryMs),
                attempts: 0,
                lastSentAt: new Date()
            },
            { upsert: true, new: true }
        );

        let emailDelivered = false;
        let etherealPreview = null;
        try {
            const mailRes = await sendMailWithCooldown({
                from: `"PICT Hostel Management" <${process.env.EMAIL_USER || "hostel@pict.edu"}>`,
                to: email,
                subject: "Your OTP for PICT Hostel Login",
                html: `<h2>Your OTP is: ${rawOTP}</h2>`
            });
            emailDelivered = mailRes.delivered;
            etherealPreview = mailRes.previewUrl;
        } catch (mailErr) {
            logger.warn(`OTP email delivery failed: ${mailErr.message}`);
        }
        if (!emailDelivered) {
            await OTP.deleteOne({ email, otp: hashedOTP });
            return res.status(503).json({
                message: "We could not send your verification email. Please try again shortly.",
                code: "OTP_DELIVERY_UNAVAILABLE"
            });
        }
        if (roster && !isRegistered && roster.registrationStatus === "NOT_REGISTERED") {
            await StudentRoster.updateOne({ _id: roster._id, registrationStatus: "NOT_REGISTERED" }, {
                $set: { registrationStatus: "REGISTRATION_STARTED" }
            }).catch(err => logger.warn("Could not update registration progress: " + err.message));
        }

        const response = {
            message: "OTP sent successfully",
            email,
            resendAfter: resendCooldownS,
            emailDelivered,
            isRegistered
        };

        if (process.env.NODE_ENV === "development" && etherealPreview) {
            response.etherealPreview = etherealPreview;
        }

        res.json(response);
    } catch (err) {
        logger.error("sendOTP error:", err);
        res.status(500).json({ message: "Failed to send OTP. Please try again.", error: err.message });
    }
};

// =============================================================================
// POST /api/auth/student/verify-otp
// =============================================================================
exports.verifyOTP = async (req, res) => {
    try {
        let { email, otp } = req.body;
        email = email.toLowerCase().trim();
        otp = String(otp).trim();

        const { getSettings } = require("../services/settingsService");
        const settings = await getSettings();
        const otpError = await consumeOtp(email, otp, settings?.otpMaxAttempts ?? MAX_ATTEMPTS);
        if (otpError) return res.status(otpError.status).json({ message: otpError.message });

        const prn = extractPRN(email);
        let user = await Student.findOne({ email });
        if (user?.isActive === false) return res.status(403).json(INACTIVE_STUDENT);

        const roster = await StudentRoster.findOne({ email });

        // Eligibility verification
        if (roster && (roster.admissionStatus === "REVOKED" || roster.admissionStatus === "REJECTED")) {
            return res.status(403).json({
                message: `Login denied: Student admission eligibility was revoked or rejected. Reason: ${roster.rejectionReason || "Not specified"}.`
            });
        }

        const eligibility = resolveStudentEligibility({ email, roster, existingUser: user, settings });
        if (!eligibility.allowed) {
            return res.status(403).json({
                message: eligibility.residencyEnded
                    ? "Login denied: Your hostel residency has ended. Please contact the hostel office for re-admission."
                    : "Login denied: External residents must have an active approved hostel admission record.",
                ...(eligibility.residencyEnded ? { code: "RESIDENCY_ENDED" } : {})
            });
        }

        const { isPictEmail, isHostelResident, institution, hostelAdmissionStatus, doorNumber } = eligibility;

        if (!user) {
            // Concurrency protection: verify no user account was concurrently created
            const concurrentUser = await User.findOne({
                $or: [{ email }, { prn: (roster?.prn || prn).toUpperCase() }]
            });
            if (concurrentUser) {
                if (concurrentUser.role !== "STUDENT") {
                    return res.status(403).json({ message: "An administrative account exists with this credential." });
                }
                if (concurrentUser.isActive === false) return res.status(403).json(INACTIVE_STUDENT);
                user = concurrentUser;
            }
        }

        if (!user) {
            const { branch: parsedBranch, joiningYear } = parsePRN(prn);
            const branch = roster?.branch || parsedBranch || "General";
            const fullName = roster?.name || (isPictEmail ? prn : email.split("@")[0]);
            const rollNumber = roster?.rollNumber || null;
            const mobileNumber = roster?.studentMobile || null;
            const guardianPhone = roster?.parentMobile || "";
            const year = roster?.year || "FY";
            const classDiv = roster?.division || "";

            user = new Student({
                email,
                prn: roster?.prn || prn,
                institution,
                isHostelResident,
                hostelAdmissionStatus,
                branch,
                joiningYear,
                role: "STUDENT",
                isVerified: true,
                profileComplete: !isHostelResident, // Non-residents do not require room registration
                name: fullName,
                fullName,
                rollNumber,
                doorNumber,
                mobileNumber,
                guardianPhone,
                year,
                classDiv
            });
            await user.save();

            if (doorNumber && isValidRoom(doorNumber)) {
                try {
                    // Atomically convert the pre-registration roster reservation to a registered student occupant
                    await atomicConvertRosterToRegistered({
                        roomNumber: doorNumber,
                        rosterId: roster?._id,
                        studentId: user._id
                    });
                } catch (roomErr) {
                    logger.warn("Initial room allocation atomic check warning: " + roomErr.message);
                }
            }
        } else {
            user.isVerified = true;
            user.institution = user.institution || institution;
            user.isHostelResident = isHostelResident;
            user.hostelAdmissionStatus = hostelAdmissionStatus;
            // Room moves for existing residents go through the atomic room services; only fill an empty room here.
            const needsRoom = Boolean(doorNumber && !user.doorNumber && isValidRoom(doorNumber));
            if (needsRoom) user.doorNumber = doorNumber;
            await user.save();
            if (needsRoom) {
                const conv = await atomicConvertRosterToRegistered({ roomNumber: doorNumber, rosterId: roster?._id, studentId: user._id });
                if (!conv.success) {
                    user.doorNumber = null;
                    await user.save();
                    logger.warn(`verifyOTP: room ${doorNumber} unavailable for ${email}: ${conv.message || "capacity reached"}`);
                }
            }
            user = await Student.findById(user._id); // Refetch to ensure latest state
        }

        if (roster) {
            roster.userId = user._id;
            roster.registrationStatus = user.profileComplete ? "REGISTERED" : "REGISTRATION_STARTED";
            await roster.save();
        }

        const accessToken = await generateTokens(res, user);

        res.json({
            message: "OTP verified successfully",
            token: accessToken,
            user: {
                id: user._id,
                email: user.email,
                prn: user.prn,
                institution: user.institution || institution,
                isHostelResident: Boolean(user.isHostelResident),
                hostelAdmissionStatus: user.hostelAdmissionStatus || hostelAdmissionStatus,
                branch: user.branch || null,
                joiningYear: user.joiningYear || null,
                role: user.role,
                name: user.fullName || user.name,
                fullName: user.fullName || null,
                rollNumber: user.rollNumber || null,
                classDiv: user.classDiv || null,
                year: user.year || null,
                doorNumber: user.doorNumber || null,
                mobileNumber: user.mobileNumber || null,
                profileComplete: user.profileComplete,
                preferredLanguage: user.preferredLanguage || "en"
            }
        });
    } catch (err) {
        logger.error("verifyOTP error:", err);
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// =============================================================================
// POST /api/auth/student/complete-profile
// =============================================================================
exports.completeProfile = async (req, res) => {
    try {
        const { fullName, rollNumber, classDiv, year, doorNumber, branch, mobileNumber } = req.body;

        if (req.user.role !== "STUDENT") {
            return res.status(403).json({ message: "Only students can complete this profile" });
        }

        const mobileRegex = /^[6-9]\d{9}$/;
        const trimmedMobile = mobileNumber ? String(mobileNumber).trim() : "";
        if (!trimmedMobile || !mobileRegex.test(trimmedMobile)) {
            return res.status(400).json({ message: "Please provide a valid 10-digit mobile number" });
        }

        const existingUser = await Student.findById(req.user.id);

        if (!existingUser) {
            return res.status(404).json({ message: "User not found" });
        }

        if (existingUser.profileComplete) {
            return res.status(400).json({ message: "Profile already completed. Please login." });
        }

        // ✅ FIXED BUG: Changed "const user =" to "let updatedUser =" to prevent server crash
        let updatedUser = await Student.findByIdAndUpdate(
            req.user.id,
            {
                fullName,
                name: fullName,
                rollNumber,
                classDiv,
                year,
                doorNumber,
                branch,
                mobileNumber: trimmedMobile,
                profileComplete: true
            },
            { new: true, runValidators: true }
        );

        updatedUser = await Student.findById(updatedUser._id);

        // Update linked roster registration status if present
        try {
            await StudentRoster.findOneAndUpdate(
                { $or: [{ userId: updatedUser._id }, { email: updatedUser.email }, { prn: updatedUser.prn }] },
                { $set: { registrationStatus: "REGISTERED", userId: updatedUser._id } }
            );
        } catch (rosterErr) {
            logger.warn("Roster status update warning on profile completion: " + rosterErr.message);
        }

        logger.info("PROFILE COMPLETED SUCCESSFULLY FOR: " + updatedUser.email);

        res.json({
            message: "Profile updated successfully",
            user: {
                id: updatedUser._id,
                email: updatedUser.email,
                prn: updatedUser.prn,
                branch: updatedUser.branch || null,
                joiningYear: updatedUser.joiningYear || null,
                role: updatedUser.role,
                name: updatedUser.fullName,
                fullName: updatedUser.fullName,
                rollNumber: updatedUser.rollNumber,
                classDiv: updatedUser.classDiv,
                year: updatedUser.year,
                doorNumber: updatedUser.doorNumber,
                mobileNumber: updatedUser.mobileNumber || null,
                profileComplete: updatedUser.profileComplete
            }
        });
    } catch (err) {
        logger.error("completeProfile error:", err);
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

// =============================================================================
// PATCH /api/auth/student/update-info
// =============================================================================
exports.updateInfo = async (req, res) => {
    try {
        if (req.user.role !== "STUDENT") {
            return res.status(403).json({ message: "Only students can update info" });
        }

        const existing = await Student.findById(req.user.id);
        if (!existing) {
            return res.status(404).json({ message: "Student not found" });
        }

        const { rollNumber, classDiv, year, doorNumber, branch, mobileNumber } = req.body;
        const update = {};
        let targetRoom = null;
        if (rollNumber !== undefined) update.rollNumber = rollNumber;
        if (classDiv !== undefined) update.classDiv = classDiv;
        if (year !== undefined) update.year = year;
        if (doorNumber !== undefined) {
            const cleanDoor = String(doorNumber).trim();
            if (cleanDoor) {
                if (!isValidRoom(cleanDoor)) {
                    return res.status(400).json({ message: `Room ${cleanDoor} is not a valid room in the hostel inventory` });
                }
                // Only write a changed room through the allocator.
                if (existing.doorNumber !== cleanDoor) {
                    const capCheck = await checkRoomCapacity(cleanDoor, req.user.id);
                    if (!capCheck.allowed) {
                        return res.status(400).json({ message: capCheck.message });
                    }
                    targetRoom = cleanDoor;
                }
            } else {
                update.doorNumber = null;
            }
        }
        if (branch !== undefined) update.branch = branch;
        if (mobileNumber !== undefined) {
            const mobileRegex = /^[6-9]\d{9}$/;
            if (!mobileRegex.test(mobileNumber)) {
                return res.status(400).json({ message: "Please provide a valid 10-digit mobile number" });
            }
            update.mobileNumber = mobileNumber;
        }

        if (Object.keys(update).length === 0 && !targetRoom && doorNumber === undefined) {
            return res.status(400).json({ message: "No fields provided to update" });
        }

        const applyProfileUpdate = async (session = null) => {
            if (targetRoom) {
                await assignStudentRoomAtomic({
                    studentId: existing._id,
                    newRoom: targetRoom,
                    previousRoom: existing.doorNumber || null,
                    adminName: "Student Self-Update",
                    reason: "Student room update",
                    updateAdmissionRoster: true,
                    session
                });
            }
            return Object.keys(update).length
                ? Student.findByIdAndUpdate(existing._id, update, { new: true, runValidators: true, session })
                : Student.findById(existing._id).session(session);
        };

        let user;
        if (targetRoom && (await getMongoTopologyStatus()).supportsTransactions) {
            const session = await mongoose.startSession();
            try {
                user = await session.withTransaction(() => applyProfileUpdate(session));
            } finally {
                await session.endSession();
            }
        } else {
            user = await applyProfileUpdate();
        }

        if (!user) return res.status(404).json({ message: "User not found" });

        res.json({
            message: "Info updated successfully",
            user: {
                id: user._id,
                email: user.email,
                prn: user.prn,
                branch: user.branch || null,
                joiningYear: user.joiningYear || null,
                role: user.role,
                name: user.fullName,
                fullName: user.fullName,
                rollNumber: user.rollNumber,
                classDiv: user.classDiv,
                year: user.year,
                doorNumber: user.doorNumber,
                mobileNumber: user.mobileNumber || null,
                profileComplete: user.profileComplete
            }
        });
    } catch (err) {
        logger.error("updateInfo error:", err);
        res.status(err.statusCode || 500).json({ message: err.statusCode ? err.message : "Server error" });
    }
};

// =============================================================================
// MAIN ADMIN STEP-UP MFA / EMAIL OTP CHALLENGE
// =============================================================================
exports.requestAdminStepUpOTP = async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select("email role name isActive").lean();
        if (!user || !user.isActive || user.role !== "MAIN_ADMIN") {
            return res.status(403).json({ message: "Step-up MFA is restricted to active Main Administrators." });
        }

        const { getSettings } = require("../services/settingsService");
        const settings = await getSettings();
        const resendCooldownS = settings?.otpResendCooldownSeconds ?? RESEND_COOLDOWN_S;
        const otpExpiryMs = (settings?.otpExpiryMinutes ?? 10) * 60 * 1000;
        const stepUpKey = `stepup:${user.email.toLowerCase().trim()}`;

        const existing = await OTP.findOne({ email: stepUpKey });
        if (existing) {
            const secondsSinceSent = Math.floor((Date.now() - existing.lastSentAt.getTime()) / 1000);
            if (secondsSinceSent < resendCooldownS) {
                const resendAfter = resendCooldownS - secondsSinceSent;
                return res.status(429).json({
                    message: `Please wait ${resendAfter} seconds before requesting a new step-up OTP.`,
                    resendAfter
                });
            }
        }

        const rawOTP = generateOTP();
        const hashedOTP = await bcrypt.hash(rawOTP, OTP_BCRYPT_ROUNDS);

        await OTP.findOneAndUpdate(
            { email: stepUpKey },
            {
                otp: hashedOTP,
                expiresAt: new Date(Date.now() + otpExpiryMs),
                attempts: 0,
                lastSentAt: new Date()
            },
            { upsert: true, returnDocument: "after" }
        );

        let delivered = false;
        try {
            const mail = await sendMailWithCooldown({
                from: `"PICT Hostel Security" <${process.env.EMAIL_USER || "hostel@pict.edu"}>`,
                to: user.email,
                subject: "Main Admin Step-Up Verification OTP",
                html: `<h2>Your Step-Up Verification OTP is: ${rawOTP}</h2><p>Valid for ${settings?.otpExpiryMinutes ?? 10} minutes.</p>`
            });
            delivered = mail.delivered;
        } catch (mailErr) {
            logger.warn("Step-up OTP email dispatch warning: " + mailErr.message);
        }
        if (!delivered) {
            await OTP.deleteOne({ email: stepUpKey, otp: hashedOTP });
            return res.status(503).json({
                message: "We could not send the step-up verification email. Please try again shortly.",
                code: "OTP_DELIVERY_UNAVAILABLE"
            });
        }

        const AuditLog = require("../models/AuditLog");
        await AuditLog.create({
            action: "ADMIN_STEPUP_OTP_REQUESTED",
            performedBy: { id: req.user.id, name: user.name, role: user.role, email: user.email },
            target: { id: req.user.id, model: "User", identifier: user.email }
        }).catch(() => {});

        res.json({ success: true, message: "Step-up verification OTP dispatched to your registered administrator email." });
    } catch (err) {
        logger.error("requestAdminStepUpOTP error:", err);
        res.status(500).json({ message: "Failed to request step-up OTP", error: err.message });
    }
};

exports.verifyAdminStepUpOTP = async (req, res) => {
    try {
        const otp = String(req.body?.otp || "").trim();
        if (!otp) {
            return res.status(400).json({ message: "OTP is required." });
        }

        const user = await User.findById(req.user.id).select("email role name isActive");
        if (!user || !user.isActive || user.role !== "MAIN_ADMIN") {
            return res.status(403).json({ message: "Step-up MFA is restricted to active Main Administrators." });
        }

        const stepUpKey = `stepup:${user.email.toLowerCase().trim()}`;
        const { getSettings } = require("../services/settingsService");
        const settings = await getSettings();
        const otpError = await consumeOtp(stepUpKey, otp, settings?.otpMaxAttempts ?? MAX_ATTEMPTS);
        if (otpError) return res.status(otpError.status).json({ message: otpError.message });
        user.stepUpVerifiedAt = new Date();
        await user.save();

        const AuditLog = require("../models/AuditLog");
        await AuditLog.create({
            action: "ADMIN_STEPUP_VERIFIED",
            performedBy: { id: user._id, name: user.name, role: user.role, email: user.email },
            target: { id: user._id, model: "User", identifier: user.email }
        }).catch(() => {});

        res.json({ success: true, stepUpVerifiedAt: user.stepUpVerifiedAt });
    } catch (err) {
        logger.error("verifyAdminStepUpOTP error:", err);
        res.status(500).json({ message: "Failed to verify step-up OTP", error: err.message });
    }
};
