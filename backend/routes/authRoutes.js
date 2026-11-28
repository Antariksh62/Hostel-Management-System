const express  = require("express");
const router   = express.Router();

const { register, login }                          = require("../controllers/authController");
const { sendOTP, verifyOTP, completeProfile }      = require("../controllers/otpController");
const { authMiddleware }                            = require("../middleware/auth");
const { otpSendLimiter, otpVerifyLimiter, loginLimiter, registerLimiter } = require("../middleware/rateLimiter");
const { validate, schemas }                         = require("../middleware/validate");

// ─── Staff / Warden — email + password ────────────────────────────────────────
router.post("/register", registerLimiter, validate(schemas.register), register);
router.post("/login",    loginLimiter, validate(schemas.login), login);
router.post("/refresh",  require("../controllers/authController").refresh);
router.post("/logout",   require("../controllers/authController").logout);
router.get("/me",        authMiddleware, require("../controllers/authController").getMe);

// ─── Student — OTP flow ───────────────────────────────────────────────────────
router.post("/student/send-otp",
    otpSendLimiter,
    validate(schemas.sendOTP),
    sendOTP
);

router.post("/student/verify-otp",
    otpVerifyLimiter,
    validate(schemas.verifyOTP),
    verifyOTP
);

router.post("/student/complete-profile",
    authMiddleware,
    validate(schemas.completeProfile),
    completeProfile
);

router.patch("/student/update-info",
    authMiddleware,
    require("../controllers/otpController").updateInfo
);

module.exports = router;
