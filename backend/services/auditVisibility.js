const Complaint = require("../models/Complaint");
const { complaintVisibility } = require("./complaintVisibility");
const { hasAntiRaggingAccess } = require("../utils/antiRaggingAccess");

async function auditVisibility(user) {
    const ids = await Complaint.distinct("_id", await complaintVisibility(user));
    // Historical Mixed fields have stored both ObjectIds and their string representations.
    const references = [...ids, ...ids.map(String)];
    const scopes = [
        { $or: [{ "target.model": { $ne: "Complaint" } }, { "target.id": { $in: ids } }] }
    ];
    for (const field of ["details.complaintId", "details.sourceComplaintId"]) {
        scopes.push({ $or: [{ [field]: null }, { [field]: { $in: references } }] });
    }
    if (!hasAntiRaggingAccess(user)) {
        scopes.push({
            "target.model": { $ne: "AntiRaggingCase" },
            "details.isConfidential": { $ne: true },
            action: { $not: /^(ANTI_RAGGING_|CONFIDENTIAL_COMPLAINT_)/ }
        });
    }
    return { $and: scopes };
}

module.exports = { auditVisibility };
