const IST_TIMEZONE = "Asia/Kolkata";
const IST_OFFSET_MS = 330 * 60 * 1000; // UTC+05:30 (fixed, no DST)

/**
 * Returns the YYYY-MM-DD calendar date string in Asia/Kolkata regardless of host OS timezone.
 */
function getISTDateKey(input = new Date()) {
    const d = input instanceof Date ? input : new Date(input);
    if (isNaN(d.getTime())) throw new Error(`Invalid date passed to getISTDateKey: ${input}`);
    const shifted = new Date(d.getTime() + IST_OFFSET_MS);
    const yyyy = shifted.getUTCFullYear();
    const mm = String(shifted.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(shifted.getUTCDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
}

/**
 * Returns exact UTC Date boundaries [startUtc, endUtc] corresponding to
 * 00:00:00.000 IST through 23:59:59.999 IST for a given Date or YYYY-MM-DD string.
 */
function getISTDayRange(input = new Date()) {
    let dateKey;
    if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
        dateKey = input.trim();
    } else {
        dateKey = getISTDateKey(input);
    }
    const [year, month, day] = dateKey.split("-").map(Number);
    const startUtc = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0) - IST_OFFSET_MS);
    const endUtc = new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999) - IST_OFFSET_MS);
    return { dateKey, startUtc, endUtc };
}

/**
 * Parses a YYYY-MM-DD or ISO date string into the start of that IST day in UTC,
 * or returns the parsed Date if an explicit timestamp was supplied.
 */
function parseISTDateBoundary(input, endOfDay = false) {
    if (!input) return null;
    if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
        const range = getISTDayRange(input.trim());
        return endOfDay ? range.endUtc : range.startUtc;
    }
    const d = new Date(input);
    if (isNaN(d.getTime())) return null;
    const range = getISTDayRange(d);
    return endOfDay ? range.endUtc : range.startUtc;
}

/**
 * Formats a UTC Date in Asia/Kolkata human-readable form.
 */
function formatISTDateTime(input = new Date()) {
    const d = input instanceof Date ? input : new Date(input);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleString("en-IN", { timeZone: IST_TIMEZONE, hour12: true });
}

module.exports = {
    IST_TIMEZONE,
    IST_OFFSET_MS,
    getISTDateKey,
    getISTDayRange,
    parseISTDateBoundary,
    formatISTDateTime
};
