function applyPageSnapshot(filter, requested, { includeUndated = false } = {}) {
    // Reuse the first page's cutoff to keep later inserts out of the same traversal.
    const latest = Date.now() - 1;
    const timestamp = requested === undefined ? latest
        : typeof requested === "string" ? Date.parse(requested) : NaN;
    if (!Number.isFinite(timestamp) || timestamp > latest) return null;
    const cutoff = new Date(timestamp);
    const createdOnTime = { createdAt: { $lte: cutoff } };
    const condition = includeUndated ? { $or: [createdOnTime, { createdAt: null }] } : createdOnTime;
    filter.$and = [...(filter.$and || []), condition];
    return cutoff.toISOString();
}

module.exports = { applyPageSnapshot };
