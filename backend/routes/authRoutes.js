const express  = require("express");
const router   = express.Router();

const { register, login }                          = require("../controllers/authController");
const { sendOTP, verifyOTP, completeProfile }      = require("../controllers/otpController");
const { authMiddleware, mainAdminOnlyMiddleware }     = require("../middleware/auth");
const { otpSendLimiter, otpVerifyLimiter, loginLimiter, registerLimiter, refreshLimiter } = require("../middleware/rateLimiter");
const { validate, schemas }                         = require("../middleware/validate");

// ─── Staff / Warden — email + password ────────────────────────────────────────
router.post("/register", registerLimiter, validate(schemas.register), register);
router.post("/login",    loginLimiter, validate(schemas.login), login);
router.post("/refresh",  refreshLimiter, require("../controllers/authController").refresh);
router.post("/logout",   require("../controllers/authController").logout);
router.post("/logout-all", authMiddleware, require("../controllers/authController").logoutAllSessions);
router.get("/me",        authMiddleware, require("../controllers/authController").getMe);

// ─── Main Admin Step-Up MFA (Email OTP) ───────────────────────────────────────
router.post("/admin/stepup/request", authMiddleware, mainAdminOnlyMiddleware, otpSendLimiter, require("../controllers/otpController").requestAdminStepUpOTP);
router.post("/admin/stepup/verify",  authMiddleware, mainAdminOnlyMiddleware, otpVerifyLimiter, require("../controllers/otpController").verifyAdminStepUpOTP);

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
    validate(schemas.updateStudentInfo),
    require("../controllers/otpController").updateInfo
);

module.exports = router;
