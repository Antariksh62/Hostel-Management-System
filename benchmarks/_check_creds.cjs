'use strict';
const mongoose = require('mongoose');
mongoose.connect('mongodb://127.0.0.1:27017/hostelDB').then(async () => {
  const User = require('../backend/models/User');
  const admins = await User.find({ role: { $in: ['MAIN_ADMIN','INCHARGE'] } })
    .select('email role name isActive').lean();
  admins.forEach(u => console.log(u.role, '|', u.email, '| active:', u.isActive, '|', u.name));
  if (!admins.length) console.log('No MAIN_ADMIN or INCHARGE accounts found!');
  await mongoose.disconnect();
}).catch(e => console.error('DB error:', e.message));
