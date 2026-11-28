/**
 * migrate_antiragging_refs.cjs
 *
 * Professional display reference migration for Anti-Ragging cases.
 * Assigns sequential, human-readable reference IDs: AR-2026-001, AR-2026-002, etc.
 *
 * Preserves 100% of existing data, foreign keys, and internal case numbers (ARC-2026-XXXX, ARC-CONF-XXXX, etc.).
 */

const mongoose = require("mongoose");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hostelDB";

async function run() {
  console.log("Connecting to MongoDB:", MONGO_URI);
  await mongoose.connect(MONGO_URI);
  const collection = mongoose.connection.collection("antiraggingcases");

  // Fetch all cases sorted chronologically
  const cases = await collection.find({}).sort({ createdAt: 1, _id: 1 }).toArray();
  console.log(`Found ${cases.length} cases to evaluate.`);

  let updatedCount = 0;
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    const year = c.createdAt ? new Date(c.createdAt).getFullYear() : 2026;
    const seq = i + 1;
    const referenceId = `AR-${year}-${String(seq).padStart(3, "0")}`;

    if (c.referenceId !== referenceId) {
      await collection.updateOne(
        { _id: c._id },
        { $set: { referenceId } }
      );
      console.log(`[${seq}/${cases.length}] Updated Case ID: ${c._id} | caseNumber: ${c.caseNumber} -> referenceId: ${referenceId}`);
      updatedCount++;
    } else {
      console.log(`[${seq}/${cases.length}] Already set: ${referenceId}`);
    }
  }

  // Ensure unique sparse index on referenceId
  try {
    await collection.createIndex({ referenceId: 1 }, { unique: true, sparse: true });
    console.log("Unique sparse index created on referenceId.");
  } catch (err) {
    console.warn("Index creation notice:", err.message);
  }

  console.log(`\nMigration completed successfully. Updated ${updatedCount} case records.`);
  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
