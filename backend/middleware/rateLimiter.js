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

module.exports = {
    otpSendLimiter,
    otpSendEmailLimiter,
    otpSendIpLimiter,
    otpVerifyLimiter,
    loginLimiter,
    registerLimiter,
    roomLimiter
};
