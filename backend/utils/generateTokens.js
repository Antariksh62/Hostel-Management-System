const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const { User } = require("../models/User");

const getJwtSecret = () => process.env.JWT_SECRET;
const getRefreshSecret = () => process.env.JWT_REFRESH_SECRET || (process.env.JWT_SECRET + "_refresh_secret_key");

const generateTokens = async (res, user) => {
    const accessToken = jwt.sign(
        {
            id: user._id,
            role: user.role,
            email: user.email,
            token_type: "access"
        },
        getJwtSecret(),
        { expiresIn: "15m" }
    );

    const jti = crypto.randomUUID();
    const refreshToken = jwt.sign(
        {
            id: user._id,
            token_type: "refresh",
            jti
        },
        getRefreshSecret(),
        { expiresIn: "7d" }
    );

    // Compute SHA-256 hash of the issued refresh token for rotation and reuse tracking
    const tokenHash = crypto.createHash("sha256").update(refreshToken).digest("hex");
    try {
        await User.findByIdAndUpdate(user._id, { $set: { refreshTokenHash: tokenHash } });
    } catch (_) {}

    res.cookie("jwt", refreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "strict",
        maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
    });

    return accessToken;
};

module.exports = generateTokens;
