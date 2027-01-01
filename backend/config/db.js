const mongoose = require("mongoose");

const connectDB = async () => {
    try {
        const uri = process.env.MONGO_URI || process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/hostelDB";
        await mongoose.connect(uri, {
            maxPoolSize: 50,
            minPoolSize: 10,
            serverSelectionTimeoutMS: 5000,
            socketTimeoutMS: 45000,
            family: 4
        });
        console.log(`✅ MongoDB Connected (host=${mongoose.connection.host || "localhost"}, db=${mongoose.connection.name || "hostelDB"})`);
    } catch (err) {
        console.error("❌ DB Connection Error:", err);
        process.exit(1);
    }
};

module.exports = connectDB;
