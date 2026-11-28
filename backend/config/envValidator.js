const path = require("path");
const fs = require("fs");
const logger = require("../utils/logger");

const INSECURE_JWT_DEFAULTS = [
    "hostel_pict_jwt_super_secret_2024",
    "replace_with_64_character_random_hex_string_in_production",
    "secret",
    "jwt_secret",
    "changeme"
];

/**
 * Validates required environment variables on startup without logging or exposing their values.
 * Throws an Error in production if critical security constraints are violated.
 */
function validateEnvironment(env = process.env) {
    const isProd = env.NODE_ENV === "production";
    const errors = [];
    const warnings = [];
    const sanitizedReport = {};

    // 1. JWT_SECRET Validation
    const jwtSecret = env.JWT_SECRET;
    if (!jwtSecret) {
        errors.push("JWT_SECRET is missing. A secure random secret is required to sign authentication tokens.");
        sanitizedReport.JWT_SECRET = "MISSING";
    } else {
        const len = jwtSecret.length;
        const isInsecureDefault = INSECURE_JWT_DEFAULTS.includes(jwtSecret);

        if (isProd && isInsecureDefault) {
            errors.push("JWT_SECRET is using a known insecure default or placeholder string. A unique 64-character hex string is required in production.");
            sanitizedReport.JWT_SECRET = "INSECURE_DEFAULT_REJECTED";
        } else if (isProd && len < 32) {
            errors.push(`JWT_SECRET length is insufficient (${len} chars). Production requires at least 32 characters.`);
            sanitizedReport.JWT_SECRET = `INSUFFICIENT_LENGTH (${len} chars)`;
        } else {
            sanitizedReport.JWT_SECRET = `VALID (${len} chars)`;
            if (!isProd && isInsecureDefault) {
                warnings.push("JWT_SECRET is using development default string. Ensure this is replaced before deploying to production.");
            }
        }
    }

    // 1b. JWT_REFRESH_SECRET Validation (Must be distinct from JWT_SECRET)
    const jwtRefreshSecret = env.JWT_REFRESH_SECRET;
    if (!jwtRefreshSecret) {
        if (isProd) {
            errors.push("JWT_REFRESH_SECRET is missing. A distinct secure random secret is required to sign refresh tokens in production.");
            sanitizedReport.JWT_REFRESH_SECRET = "MISSING";
        } else {
            warnings.push("JWT_REFRESH_SECRET is missing in development. Set a dedicated secret distinct from JWT_SECRET.");
            sanitizedReport.JWT_REFRESH_SECRET = "DEFAULT_DERIVED";
        }
    } else {
        const refreshLen = jwtRefreshSecret.length;
        const isRefreshInsecureDefault = INSECURE_JWT_DEFAULTS.includes(jwtRefreshSecret);

        if (jwtRefreshSecret === jwtSecret) {
            errors.push("JWT_REFRESH_SECRET must be distinct from JWT_SECRET to prevent cross-token substitution attacks.");
            sanitizedReport.JWT_REFRESH_SECRET = "COLLISION_WITH_JWT_SECRET";
        } else if (isProd && isRefreshInsecureDefault) {
            errors.push("JWT_REFRESH_SECRET is using an insecure default. A unique 64-character hex string is required in production.");
            sanitizedReport.JWT_REFRESH_SECRET = "INSECURE_DEFAULT_REJECTED";
        } else if (isProd && refreshLen < 32) {
            errors.push(`JWT_REFRESH_SECRET length is insufficient (${refreshLen} chars). Production requires at least 32 characters.`);
            sanitizedReport.JWT_REFRESH_SECRET = `INSUFFICIENT_LENGTH (${refreshLen} chars)`;
        } else {
            sanitizedReport.JWT_REFRESH_SECRET = `VALID (${refreshLen} chars, DISTINCT)`;
            if (!isProd && isRefreshInsecureDefault) {
                warnings.push("JWT_REFRESH_SECRET is using development default string.");
            }
        }
    }

    // 2. MONGO_URI Validation
    const mongoUri = env.MONGO_URI || env.MONGODB_URI;
    if (!mongoUri) {
        errors.push("MONGO_URI is missing. A valid MongoDB connection string is required.");
        sanitizedReport.MONGO_URI = "MISSING";
    } else if (!mongoUri.startsWith("mongodb://") && !mongoUri.startsWith("mongodb+srv://")) {
        errors.push("MONGO_URI protocol invalid. Must start with 'mongodb://' or 'mongodb+srv://'.");
        sanitizedReport.MONGO_URI = "INVALID_PROTOCOL";
    } else {
        const protocol = mongoUri.startsWith("mongodb+srv://") ? "mongodb+srv://" : "mongodb://";
        sanitizedReport.MONGO_URI = `VALID (protocol: ${protocol})`;
    }

    // 3. PORT Validation
    const portVal = env.PORT || "5000";
    const portNum = parseInt(portVal, 10);
    if (isNaN(portNum) || portNum < 1 || portNum > 65535) {
        errors.push(`PORT value "${portVal}" is invalid. Must be an integer between 1 and 65535.`);
        sanitizedReport.PORT = "INVALID";
    } else {
        sanitizedReport.PORT = `VALID (${portNum})`;
    }

    // 4. NODE_ENV Validation
    const nodeEnv = env.NODE_ENV || "development";
    sanitizedReport.NODE_ENV = nodeEnv;
    if (!["development", "production", "test"].includes(nodeEnv)) {
        warnings.push(`NODE_ENV is set to unrecognized value "${nodeEnv}". Standard values are 'development', 'production', or 'test'.`);
    }

    // 5. CORS / ALLOWED_ORIGINS Validation
    const allowedOrigins = env.ALLOWED_ORIGINS || env.CLIENT_URL;
    if (isProd && (!allowedOrigins || allowedOrigins.includes("localhost") || allowedOrigins.includes("127.0.0.1"))) {
        warnings.push("Production deployment detected with localhost or unconfigured ALLOWED_ORIGINS. Set ALLOWED_ORIGINS to institutional domain(s).");
        sanitizedReport.ALLOWED_ORIGINS = "LOCAL_OR_UNCONFIGURED";
    } else {
        sanitizedReport.ALLOWED_ORIGINS = allowedOrigins ? "CONFIGURED" : "DEFAULT_LOCAL";
    }

    // 6. UPLOAD_DIR Validation
    const uploadDirPath = path.resolve(env.UPLOAD_DIR || path.join(__dirname, "..", "uploads"));
    try {
        if (!fs.existsSync(uploadDirPath)) {
            fs.mkdirSync(uploadDirPath, { recursive: true });
        }
        // Test write permission without persisting artifacts
        const testFile = path.join(uploadDirPath, `.write_test_${Date.now()}`);
        fs.writeFileSync(testFile, "OK");
        fs.unlinkSync(testFile);
        sanitizedReport.UPLOAD_DIR = "WRITABLE";
    } catch (fsErr) {
        errors.push(`UPLOAD_DIR is not writable (${uploadDirPath}): ${fsErr.message}`);
        sanitizedReport.UPLOAD_DIR = "NOT_WRITABLE";
    }

    // Logging report safely
    logger.info("[StartupConfig] Environment validation report:", sanitizedReport);
    if (warnings.length > 0) {
        warnings.forEach(w => logger.warn(`[StartupConfig] WARNING: ${w}`));
    }

    if (errors.length > 0) {
        errors.forEach(e => logger.error(`[StartupConfig] ERROR: ${e}`));
        if (isProd) {
            throw new Error(`Production startup aborted due to configuration errors: ${errors.join("; ")}`);
        }
    }

    return {
        isValid: errors.length === 0,
        errors,
        warnings,
        sanitizedReport
    };
}

module.exports = {
    validateEnvironment,
    INSECURE_JWT_DEFAULTS
};
