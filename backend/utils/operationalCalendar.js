/**
 * Asia/Kolkata operational calendar: working hours, holidays, and staff shifts.
 * Pure functions — callers pass the calendar stored on InstitutionalSettings.operationalCalendar.
 */
const { IST_OFFSET_MS, getISTDateKey } = require("./istTime");

const DEFAULT_CALENDAR = Object.freeze({
    workingDays: [1, 2, 3, 4, 5, 6], // Mon–Sat (0 = Sunday)
    startMinutes: 9 * 60,
    endMinutes: 18 * 60,
    holidays: []
});

const SHIFT_WINDOWS = {
    MORNING: [6 * 60, 14 * 60],
    EVENING: [14 * 60, 22 * 60],
    NIGHT: [22 * 60, 6 * 60]
};

function normalizeCalendar(input) {
    const src = input || {};
    const days = Array.isArray(src.workingDays) ? src.workingDays.map(Number).filter((d) => d >= 0 && d <= 6) : DEFAULT_CALENDAR.workingDays;
    return {
        workingDays: days.length ? [...new Set(days)] : [...DEFAULT_CALENDAR.workingDays],
        startMinutes: Number.isFinite(Number(src.startMinutes)) ? Number(src.startMinutes) : DEFAULT_CALENDAR.startMinutes,
        endMinutes: Number.isFinite(Number(src.endMinutes)) ? Number(src.endMinutes) : DEFAULT_CALENDAR.endMinutes,
        holidays: Array.isArray(src.holidays) ? src.holidays.map(String) : []
    };
}

function istParts(date) {
    const shifted = new Date(new Date(date).getTime() + IST_OFFSET_MS);
    return {
        dateKey: getISTDateKey(date),
        weekday: shifted.getUTCDay(),
        minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes()
    };
}

function isHoliday(calendar, dateKey) {
    return normalizeCalendar(calendar).holidays.includes(dateKey);
}

function isBusinessInstant(date, calendar) {
    const cal = normalizeCalendar(calendar);
    const parts = istParts(date);
    if (isHoliday(cal, parts.dateKey)) return false;
    if (!cal.workingDays.includes(parts.weekday)) return false;
    return parts.minutes >= cal.startMinutes && parts.minutes < cal.endMinutes;
}

/** Minutes of business time between two instants (holidays and off-hours excluded). */
function businessMinutesBetween(from, to, calendar) {
    const start = new Date(from).getTime();
    const end = new Date(to).getTime();
    if (end <= start) return 0;
    const cal = normalizeCalendar(calendar);
    let minutes = 0;
    // Walk hour by hour, then the remainder, so a multi-day SLA stays cheap.
    let cursor = start;
    while (cursor < end) {
        const step = Math.min(60 * 60 * 1000, end - cursor);
        if (isBusinessInstant(new Date(cursor), cal)) minutes += step / 60000;
        cursor += step;
    }
    return minutes;
}

/** Wall-clock instant at which `minutes` of business time will have elapsed. */
function addBusinessMinutes(from, minutes, calendar) {
    const target = Math.max(0, Number(minutes) || 0);
    if (target === 0) return new Date(from);
    const cal = normalizeCalendar(calendar);
    let cursor = new Date(from).getTime();
    let left = target;
    const limit = cursor + 120 * 24 * 60 * 60 * 1000;
    while (left > 0 && cursor < limit) {
        const stepMin = Math.min(60, left);
        if (isBusinessInstant(new Date(cursor), cal)) left -= stepMin;
        cursor += stepMin * 60000;
    }
    return new Date(cursor);
}

/** GENERAL and ON_CALL cover every hour. NIGHT wraps past midnight. */
function shiftCovers(shift, date) {
    const name = String(shift || "GENERAL").toUpperCase();
    if (name === "GENERAL" || name === "ON_CALL" || !SHIFT_WINDOWS[name]) return true;
    const [from, to] = SHIFT_WINDOWS[name];
    const { minutes } = istParts(date);
    return from < to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
}

module.exports = {
    DEFAULT_CALENDAR,
    SHIFT_WINDOWS,
    normalizeCalendar,
    istParts,
    isBusinessInstant,
    isHoliday,
    businessMinutesBetween,
    addBusinessMinutes,
    shiftCovers
};
