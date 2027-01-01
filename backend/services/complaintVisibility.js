const { getUserScope, roomInScope } = require("./accessPolicy");
const Department = require("../models/Department");
const { hasAntiRaggingAccess, isConfidentialComplaint, excludeConfidential } = require("../utils/antiRaggingAccess");

const idOf = value => String(value?._id || value || "");
const permissions = values => (values || []).map(value => String(value).toLowerCase());

function canTriageComplaints(user) {
    return user?.role !== "STUDENT" &&
        permissions(user?.grantedPermissions).includes("complaints:assign") &&
        !permissions(user?.revokedPermissions).includes("complaints:assign");
}

function canHandleSecurity(user) {
    return user?.role === "SECURITY" || user?.dashboardPermissions?.includes("SECURITY");
}

async function actingSupervisorDepartments(userId) {
    const { getActiveDelegationsForUser } = require("./delegationService");
    const active = await getActiveDelegationsForUser(userId);
    return active.filter(d => d.responsibility === "ACTING_SUPERVISOR" && d.departmentId)
        .map(d => d.departmentId._id || d.departmentId);
}

async function complaintVisibility(user) {
    const id = user?.id || user?._id;
    if (!id) return { _id: null };
    const clauses = [{ studentId: id }];
    const ordinary = { ...excludeConfidential(), securityDeskIntake: { $ne: true } };
    if (user.role === "WARDEN") ordinary.isSecurity = { $ne: true };
    if (user.role !== "STUDENT") {
        const [supervised, acting] = await Promise.all([
            Department.distinct("_id", { supervisor: id }),
            actingSupervisorDepartments(id)
        ]);
        const departments = [...supervised, ...acting];
        clauses.push({ ...ordinary, assignedTo: id });
        if (departments.length) clauses.push({ ...ordinary, departmentId: { $in: departments } });
        if (canTriageComplaints(user)) clauses.push(ordinary);
        if (user.role === "WIFI_INCHARGE") {
            clauses.push({ ...ordinary, $or: [{ category: "Internet" }, { quickCategory: "WIFI_NOT_WORKING" }] });
        }
        if (["WARDEN", "HEADWARDEN", "INCHARGE"].includes(user.role)) {
            const security = { ...ordinary, isSecurity: true };
            if (user.role === "WARDEN") {
                const scope = await getUserScope(user);
                const prefixes = [...scope.floors, ...scope.blocks].map(p => p.trim()).filter(Boolean);
                if (prefixes.length) {
                    const escaped = prefixes.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
                    security.doorNumber = new RegExp(`^(${escaped.join("|")})`, "i");
                }
            }
            clauses.push(security);
        }
        if (canHandleSecurity(user)) clauses.push({ ...excludeConfidential(), securityDeskIntake: true });
        if (hasAntiRaggingAccess(user)) {
            clauses.push({ $nor: [{ $and: ordinary.$and }] });
        }
    }
    return { $or: clauses };
}

async function canViewComplaint(user, complaint) {
    const id = idOf(user?.id || user?._id);
    if (!id || !complaint) return false;
    if (id === idOf(complaint.studentId)) return true;
    if (user.role === "STUDENT") return false;
    if (isConfidentialComplaint(complaint)) return hasAntiRaggingAccess(user);
    if (complaint.securityDeskIntake) return Boolean(canHandleSecurity(user));
    if (complaint.isSecurity) {
        if (user.role === "WARDEN") return roomInScope(await getUserScope(user), complaint.doorNumber);
        if (["HEADWARDEN", "INCHARGE"].includes(user.role)) return true;
    }
    if (id === idOf(complaint.assignedTo) || canTriageComplaints(user)) return true;
    if (user.role === "WIFI_INCHARGE" && (complaint.category === "Internet" || complaint.quickCategory === "WIFI_NOT_WORKING")) return true;
    const departmentId = idOf(complaint.departmentId);
    if (!departmentId) return false;
    if (await Department.exists({ _id: departmentId, supervisor: id })) return true;
    return (await actingSupervisorDepartments(id)).some(dept => String(dept) === departmentId);
}

function omitAdministrativeNotes(complaint) {
    if (!complaint) return complaint;
    const record = complaint.toObject ? complaint.toObject() : { ...complaint };
    const history = record.statusHistory || [];
    const prefix = "Admin note added: ";
    const legacyNotes = new Set(history.filter(entry => entry.note?.startsWith(prefix)).map(entry => entry.note.slice(prefix.length)));
    if (record.statusHistory) record.statusHistory = history.filter(entry => !entry.isInternal && !entry.note?.startsWith(prefix));
    if (record.workNotes) record.workNotes = record.workNotes.filter(entry => !entry.isInternal && !legacyNotes.has(entry.note?.slice(0, 100)));
    return record;
}

module.exports = { canViewComplaint, complaintVisibility, canTriageComplaints, actingSupervisorDepartments, canHandleSecurity, omitAdministrativeNotes };
