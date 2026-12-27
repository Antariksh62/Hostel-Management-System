const rateLimit = require("express-rate-limit");

// ─── OTP Send Email Throttling: 5 requests per 15 min in prod (relaxed in dev) ──
const otpSendEmailLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: process.env.NODE_ENV === "production" ? 5 : 100,
    keyGenerator: (req) => {
        const rawEmail = req.body?.email || "";
        const normalized = String(rawEmail).toLowerCase().trim();
        return normalized ? `email:${normalized}` : req.ip;
    },
    validate: false,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        message: "Too many OTP requests for this student email. Please wait 15 minutes before requesting again."
    }
});

// ─── OTP Send IP Abuse Protection: Sized for campus NAT (154 residents) ─────────
// Allows legitimate concurrent student logins behind shared campus Wi-Fi NAT
// while preventing automated denial-of-service / brute-force attacks.
const otpSendIpLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: process.env.NODE_ENV === "production" ? 200 : 500,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        message: "Too many OTP requests from this network. Please try again in 15 minutes."
    }
});

// Composite middleware combining network-level and per-student email rate limiting
const otpSendLimiter = [otpSendIpLimiter, otpSendEmailLimiter];

// ─── OTP Verify: 50 attempts per 15 minutes per IP ────────────────────────────
const otpVerifyLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: process.env.NODE_ENV === "production" ? 15 : 50,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        message: "Too many OTP verification attempts. Please try again later."
    }
});

// ─── Staff/Warden Login: 5 attempts per minute per IP (relaxed in dev) ─────────
const loginLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: process.env.NODE_ENV === "production" ? 5 : 100,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        message: "Too many login attempts. Please wait a minute and try again."
    }
});

// ─── Staff/Warden Register: 3 attempts per hour per IP ──────────────────────
const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 3,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        message: "Too many accounts created from this IP. Please try again after an hour."
    }
});

// ─── Room Booking/Allocation: 10 attempts per 15 minutes per IP ─────────────
const roomLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: process.env.NODE_ENV === "production" ? 10 : 100,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        message: "Too many room allocation requests from this IP."
    }
});

// ─── Complaint Submission: 30 complaints per 15 min per user in prod ──────────
const complaintCreateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: process.env.NODE_ENV === "production" ? 30 : 500,
    keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : req.ip),
    validate: false,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        message: "Too many complaint submissions in a short period. Please wait a few minutes before submitting again."
    }
});

// ─── Token Refresh: 60 requests per 15 min per IP ─────────────────────────────
const refreshLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: process.env.NODE_ENV === "production" ? 60 : 500,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        message: "Too many session refresh requests. Please sign in again later."
    }
});

// ─── Data Export Endpoints: 20 exports per 15 min per user ────────────────────
const exportLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: process.env.NODE_ENV === "production" ? 20 : 200,
    keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : req.ip),
    validate: false,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        message: "Too many export requests. Please wait before exporting again."
    }
});

module.exports = {
    otpSendLimiter,
    otpSendEmailLimiter,
    otpSendIpLimiter,
    otpVerifyLimiter,
    loginLimiter,
    registerLimiter,
    roomLimiter,
    complaintCreateLimiter,
    refreshLimiter,
    exportLimiter
};
