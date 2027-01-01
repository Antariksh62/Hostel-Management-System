const mongoose = require("mongoose");

const SocketOutboxSchema = new mongoose.Schema({
    eventId: {
        type: String,
        required: true,
        unique: true
    },
    eventType: {
        type: String,
        required: true
    },
    rooms: [{
        type: String
    }],
    payload: {
        type: mongoose.Schema.Types.Mixed,
        required: true
    },
    status: {
        type: String,
        enum: ["PENDING", "DELIVERED", "FAILED"],
        default: "PENDING"
    },
    attempts: {
        type: Number,
        default: 0
    },
    lastAttemptAt: {
        type: Date
    },
    dispatchLeaseUntil: {
        type: Date
    },
    error: {
        type: String
    },
    deliveredAt: {
        type: Date
    },
    createdAt: {
        type: Date,
        default: Date.now
    }
});

// TTL index: Automatically prune ONLY DELIVERED outbox events after 24 hours (86400s).
// PENDING and FAILED events are strictly excluded from TTL deletion, ensuring they remain recoverable.
SocketOutboxSchema.index(
    { deliveredAt: 1 },
    { expireAfterSeconds: 86400, partialFilterExpression: { status: "DELIVERED" } }
);

SocketOutboxSchema.index({ status: 1, createdAt: 1 });

module.exports = mongoose.model("SocketOutbox", SocketOutboxSchema);
