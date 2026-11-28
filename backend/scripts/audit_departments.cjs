const mongoose = require('mongoose');
require('dotenv').config({ path: '.env' });

const Department = require('../models/Department');
const { User } = require('../models/User');
const Complaint = require('../models/Complaint');
const ComplaintCategory = require('../models/ComplaintCategory');

async function audit() {
  const mongoUri = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB";
  await mongoose.connect(mongoUri);
  console.log("Connected to MongoDB:", mongoUri);

  const depts = await Department.find({}).sort({ createdAt: 1 }).lean();
  console.log(`\nFound ${depts.length} total departments in database.\n`);

  const results = [];

  for (const d of depts) {
    const complaintCount = await Complaint.countDocuments({ departmentId: d._id });
    const staffCount = await User.countDocuments({
      role: { $in: ["STAFF", "WIFI_INCHARGE"] },
      $or: [
        { departmentId: d._id },
        { authorizedDepartments: d._id },
        { dashboardPermissions: d.code }
      ]
    });
    const categoryCount = await ComplaintCategory.countDocuments({ departmentId: d._id });

    // Classification
    let classification = "GENUINE_OPERATIONAL";
    let reason = "Core operational department";

    const code = (d.code || "").toUpperCase();
    const name = (d.name || "").toUpperCase();

    if (code.startsWith("QA_") || name.startsWith("QA_") || name.startsWith("AUTOMATED QA")) {
      classification = "CONFIRMED_AUTOMATED_TEST";
      reason = "Created by automated QA test suite";
    } else if (code.startsWith("DEPT_") || name.includes("HVAC CELL")) {
      classification = "CONFIRMED_AUTOMATED_TEST";
      reason = "Generated synthetic test department with timestamp suffix";
    } else if (name.includes("TEST") || code.includes("TEST")) {
      classification = "CONFIRMED_AUTOMATED_TEST";
      reason = "Test string in department identifier";
    } else if (code === "UNCONFIGURED_DEPT" || name.includes("UNCONFIGURED")) {
      classification = "ORPHANED_UNCONFIGURED";
      reason = "Unconfigured test placeholder";
    } else if (!d.isSystem && complaintCount === 0 && staffCount === 0) {
      classification = "UNCERTAIN";
      reason = "Custom department with zero active staff and zero complaints";
    }

    results.push({
      id: String(d._id),
      name: d.name,
      code: d.code,
      isSystem: Boolean(d.isSystem),
      template: d.template,
      isActive: d.isActive !== false,
      complaintCount,
      staffCount,
      categoryCount,
      classification,
      reason,
      createdAt: d.createdAt
    });
  }

  console.log("=== DEPARTMENT AUDIT BREAKDOWN ===");
  for (const r of results) {
    console.log(`[${r.classification}] ${r.name} (${r.code}): ID=${r.id}, isSystem=${r.isSystem}, Active=${r.isActive}, Complaints=${r.complaintCount}, Staff=${r.staffCount}, Categories=${r.categoryCount}`);
  }

  // Summary counts
  const summary = results.reduce((acc, r) => {
    acc[r.classification] = (acc[r.classification] || 0) + 1;
    return acc;
  }, {});
  console.log("\nSummary by Classification:", summary);

  await mongoose.disconnect();
}

audit().catch(console.error);
