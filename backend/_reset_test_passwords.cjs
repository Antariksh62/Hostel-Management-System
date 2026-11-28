'use strict';
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const EMAILS = ['mainadmin@pict.edu', 'incharge@pict.edu', 'incharge.test@pict.edu'];
const NEW_PASSWORD = 'Admin@123';

mongoose.connect('mongodb://127.0.0.1:27017/hostelDB').then(async () => {
  const db = mongoose.connection.db;
  const hash = await bcrypt.hash(NEW_PASSWORD, 12);
  
  for (const email of EMAILS) {
    const result = await db.collection('users').updateOne(
      { email },
      { $set: { password: hash } }
    );
    console.log(email, '→ updated:', result.modifiedCount);
  }
  
  // Also set Incharge@123 for incharge accounts
  const inchargeHash = await bcrypt.hash('Incharge@123', 12);
  const incResult = await db.collection('users').updateMany(
    { role: 'INCHARGE', email: { $ne: 'mainadmin@pict.edu' } },
    { $set: { password: inchargeHash } }
  );
  console.log('All INCHARGE passwords updated:', incResult.modifiedCount);
  
  mongoose.disconnect();
  console.log('Done.');
}).catch(e => console.error('Error:', e.message));
