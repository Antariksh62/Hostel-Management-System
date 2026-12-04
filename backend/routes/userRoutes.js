const express = require("express");
const router = express.Router();
const { getProfile, getAllStudents, getAllStaff, getAllUsers, updateLanguage } = require("../controllers/userController");
const { authMiddleware, wardenMiddleware, requirePermission } = require("../middleware/auth");

router.get("/profile",  authMiddleware, getProfile);
router.put("/language", authMiddleware, updateLanguage);
router.get("/students", authMiddleware, wardenMiddleware, requirePermission("students:view"), getAllStudents);
router.get("/staff",    authMiddleware, wardenMiddleware, requirePermission("staff:view"), getAllStaff);
router.get("/",         authMiddleware, wardenMiddleware, requirePermission("users:view"), getAllUsers);

module.exports = router;
