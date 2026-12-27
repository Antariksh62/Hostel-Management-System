const { User } = require("../models/User");

exports.getProfile = async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select("-password");
        if (!user) return res.status(404).json({ message: "User not found" });

        res.json(user);
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

exports.getAllStudents = async (req, res) => {
    try {
        const filter = { role: "STUDENT" };
        const total = await User.countDocuments(filter);
        res.set("X-Total-Count", String(total));

        if (req.query.page) {
            const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
            const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
            const skip = (page - 1) * limit;
            const totalPages = Math.ceil(total / limit);

            const students = await User.find(filter)
                .select("-password -phone -guardianPhone -emergencyContact -emergencyPhone -mobileNumber")
                .skip(skip)
                .limit(limit)
                .lean();

            res.set("X-Page", String(page));
            res.set("X-Per-Page", String(limit));
            res.set("X-Total-Pages", String(totalPages));

            return res.json({
                students,
                total,
                page,
                totalPages,
                limit,
                hasMore: page < totalPages
            });
        }

        const safeLimit = req.query.limit ? Math.min(parseInt(req.query.limit, 10), 500) : 500;
        const students = await User.find(filter)
            .select("-password -phone -guardianPhone -emergencyContact -emergencyPhone -mobileNumber")
            .limit(safeLimit)
            .lean();
        res.json(students);
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

exports.getAllStaff = async (req, res) => {
    try {
        const filter = { role: { $in: ["STAFF", "WIFI_INCHARGE"] }, isActive: { $ne: false } };
        const total = await User.countDocuments(filter);
        res.set("X-Total-Count", String(total));

        if (req.query.page) {
            const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
            const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
            const skip = (page - 1) * limit;
            const totalPages = Math.ceil(total / limit);

            const staff = await User.find(filter)
                .select("-password")
                .populate("departmentId", "name code")
                .skip(skip)
                .limit(limit)
                .lean();

            res.set("X-Page", String(page));
            res.set("X-Per-Page", String(limit));
            res.set("X-Total-Pages", String(totalPages));

            return res.json({
                staff,
                total,
                page,
                totalPages,
                limit,
                hasMore: page < totalPages
            });
        }

        const safeLimit = req.query.limit ? Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 500) : 500;
        const staff = await User.find(filter)
            .select("-password")
            .populate("departmentId", "name code")
            .limit(safeLimit)
            .lean();
        res.json(staff);
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

exports.getAllUsers = async (req, res) => {
    try {
        const total = await User.countDocuments();
        res.set("X-Total-Count", String(total));

        if (req.query.page) {
            const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
            const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
            const skip = (page - 1) * limit;
            const totalPages = Math.ceil(total / limit);

            const users = await User.find()
                .select("-password")
                .skip(skip)
                .limit(limit)
                .lean();

            res.set("X-Page", String(page));
            res.set("X-Per-Page", String(limit));
            res.set("X-Total-Pages", String(totalPages));

            return res.json({
                users,
                total,
                page,
                totalPages,
                limit,
                hasMore: page < totalPages
            });
        }

        const safeLimit = req.query.limit ? Math.min(parseInt(req.query.limit, 10), 500) : 500;
        const users = await User.find().select("-password").limit(safeLimit).lean();
        res.json(users);
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};

exports.updateLanguage = async (req, res) => {
    try {
        const { language } = req.body;
        if (!["en", "hi", "mr"].includes(language)) {
            return res.status(400).json({ message: "Invalid language code. Supported: 'en', 'hi', 'mr'" });
        }

        const user = await User.findByIdAndUpdate(
            req.user.id,
            { preferredLanguage: language },
            { new: true }
        ).select("-password");

        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        res.json({
            message: "Language preference updated",
            preferredLanguage: user.preferredLanguage
        });
    } catch (err) {
        res.status(500).json({ message: "Server error", error: err.message });
    }
};
