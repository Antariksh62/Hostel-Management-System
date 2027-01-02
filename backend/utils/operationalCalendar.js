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
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const SHIFT_WINDOWS = {
    MORNING: [6 * 60, 14 * 60],
    EVENING: [14 * 60, 22 * 60],
    NIGHT: [22 * 60, 6 * 60]
};

function normalizeCalendar(input) {
    const src = input || {};
    const days = Array.isArray(src.workingDays)
        ? src.workingDays.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)
        : DEFAULT_CALENDAR.workingDays;
    const startMinutes = Number(src.startMinutes ?? DEFAULT_CALENDAR.startMinutes);
    const endMinutes = Number(src.endMinutes ?? DEFAULT_CALENDAR.endMinutes);
    const validHours = Number.isInteger(startMinutes) && Number.isInteger(endMinutes)
        && startMinutes >= 0 && endMinutes <= 1440 && startMinutes < endMinutes;
    return {
        workingDays: days.length ? [...new Set(days)] : [...DEFAULT_CALENDAR.workingDays],
        startMinutes: validHours ? startMinutes : DEFAULT_CALENDAR.startMinutes,
        endMinutes: validHours ? endMinutes : DEFAULT_CALENDAR.endMinutes,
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

function startOfIstDay(timestamp) {
    return Math.floor((timestamp + IST_OFFSET_MS) / DAY_MS) * DAY_MS - IST_OFFSET_MS;
}

function workingWindow(dayStart, calendar) {
    const weekday = new Date(dayStart + IST_OFFSET_MS).getUTCDay();
    if (!calendar.workingDays.includes(weekday) || calendar.holidays.includes(getISTDateKey(dayStart))) return null;
    return [dayStart + calendar.startMinutes * MINUTE_MS, dayStart + calendar.endMinutes * MINUTE_MS];
}

/** Minutes of business time between two instants (holidays and off-hours excluded). */
function businessMinutesBetween(from, to, calendar) {
    const start = new Date(from).getTime();
    const end = new Date(to).getTime();
    if (end <= start) return 0;
    const cal = normalizeCalendar(calendar);
    let elapsed = 0;
    for (let day = startOfIstDay(start); day < end; day += DAY_MS) {
        const window = workingWindow(day, cal);
        if (window) elapsed += Math.max(0, Math.min(end, window[1]) - Math.max(start, window[0]));
    }
    return elapsed / MINUTE_MS;
}

/** Wall-clock instant at which `minutes` of business time will have elapsed. */
function addBusinessMinutes(from, minutes, calendar) {
    const start = new Date(from).getTime();
    let remaining = Number(minutes) * MINUTE_MS;
    if (!Number.isFinite(start) || !Number.isFinite(remaining) || remaining <= 0) return new Date(start);
    const cal = normalizeCalendar(calendar);
    for (let day = startOfIstDay(start); ; day += DAY_MS) {
        const window = workingWindow(day, cal);
        if (!window) continue;
        const cursor = Math.max(start, window[0]);
        const available = Math.max(0, window[1] - cursor);
        if (remaining <= available) return new Date(cursor + remaining);
        remaining -= available;
    }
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
