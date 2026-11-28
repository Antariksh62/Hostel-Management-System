const mongoose = require('../backend/node_modules/mongoose');

async function auditAntiRagging() {
  await mongoose.connect('mongodb://127.0.0.1:27017/hostelDB');
  const collection = mongoose.connection.collection('antiraggingcases');
  const total = await collection.countDocuments();
  console.log(`Total Anti-Ragging documents in MongoDB: ${total}`);

  const cases = await collection.find({}).sort({ createdAt: 1 }).toArray();
  console.log("\n=== INVENTORY OF ALL ANTI-RAGGING RECORDS ===");
  cases.forEach((c, idx) => {
    console.log(
      `[${idx + 1}] _id: ${c._id} | ref: ${c.referenceId || 'NONE'} | caseNum: ${c.caseNumber} | status: ${c.status} | title: "${c.title}" | isAnonymous: ${c.isAnonymous} | created: ${c.createdAt?.toISOString()}`
    );
  });

  // Check unique references
  const refs = cases.map(c => c.referenceId).filter(Boolean);
  const uniqueRefs = new Set(refs);
  console.log(`\nTotal referenceIds: ${refs.length}, Unique: ${uniqueRefs.size}`);

  // Check caseNumbers
  const caseNums = cases.map(c => c.caseNumber).filter(Boolean);
  const uniqueCaseNums = new Set(caseNums);
  console.log(`Total caseNumbers: ${caseNums.length}, Unique: ${uniqueCaseNums.size}`);

  // Check for any null or missing referenceId
  const missingRef = cases.filter(c => !c.referenceId);
  console.log(`Missing referenceId count: ${missingRef.length}`);

  await mongoose.disconnect();
}

auditAntiRagging().catch(console.error);
