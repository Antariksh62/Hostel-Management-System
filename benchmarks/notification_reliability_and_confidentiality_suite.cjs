/**
 * notification_reliability_and_confidentiality_suite.cjs
 *
 * Exhaustive End-to-End Benchmark & Regression Suite for:
 * 1. All 8 Department Notification Events:
 *    - onNewComplaint
 *    - onAssignment
 *    - onUnassigned
 *    - onAckDelay
 *    - onStartDelay
 *    - onEscalation
 *    - onReassignment
 *    - onResolution
 * 2. Department Configuration Toggles & Filtering
 * 3. 5-Minute Deduplication Granularity (distinct complaints, events, recipients NOT suppressed)
 * 4. Delivery Channel, Failure Tracking & Retry Behavior
 * 5. Lifecycle State Changes (deactivated, transferred, changed recipients)
 * 6. Anti-Ragging Confidentiality Regression across APIs, Exports, Evidence URLs, Socket.IO, and Notifications
 */

'use strict';

const http = require('http');
const https = require('https');
const path = require('path');
const fs = require('fs');
require(path.join(__dirname, '../backend/node_modules/dotenv')).config({ path: path.join(__dirname, '../backend/.env') });
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));
const jwt = require(path.join(__dirname, '../backend/node_modules/jsonwebtoken'));

const BASE = 'http://127.0.0.1:5000/api';
const ADMIN_EMAIL    = 'mainadmin@pict.edu';
const ADMIN_PASS     = 'Admin@123';
const INCHARGE_EMAIL = 'incharge@pict.edu';
const INCHARGE_PASS  = 'Incharge@123';
const MONGO_URI      = 'mongodb://127.0.0.1:27017/hostelDB';
const JWT_SECRET     = process.env.JWT_SECRET || 'hostel_pict_jwt_super_secret_2024';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function req(method, endpoint, body, token) {
  return new Promise((resolve, reject) => {
    const url = new URL(BASE + endpoint);
    const payload = body ? JSON.stringify(body) : null;
    const opts = {
      hostname: url.hostname,
      port:     url.port || 5000,
      path:     url.pathname + url.search,
      method,
      headers: {
        'Content-Type':  'application/json',
        'Accept':        'application/json',
        ...(token       ? { Authorization: `Bearer ${token}` } : {}),
        ...(payload     ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
      },
    };
    const transport = url.protocol === 'https:' ? https : http;
    const r = transport.request(opts, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        let data;
        try { data = JSON.parse(raw); } catch { data = raw; }
        resolve({ status: res.statusCode, data });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

function reqRaw(method, fullUrl, token) {
  return new Promise((resolve, reject) => {
    const url = new URL(fullUrl);
    const opts = {
      hostname: url.hostname,
      port:     url.port || 5000,
      path:     url.pathname + url.search,
      method,
      headers: {
        'Accept': '*/*',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    };
    const transport = url.protocol === 'https:' ? https : http;
    const r = transport.request(opts, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        let data;
        try { data = JSON.parse(raw); } catch { data = raw; }
        resolve({ status: res.statusCode, data, headers: res.headers });
      });
    });
    r.on('error', reject);
    r.end();
  });
}

let passed = 0;
let failed = 0;
const results = [];

function assert(desc, condition, detail = '') {
  if (condition) {
    passed++;
    console.log(`  ✓ [PASS] ${desc}`);
    results.push({ test: desc, status: 'PASS', detail });
  } else {
    failed++;
    console.error(`  ✗ [FAIL] ${desc} — ${detail}`);
    results.push({ test: desc, status: 'FAIL', detail });
  }
}

async function run() {
  console.log('\n================================================================');
  console.log('HOSTEL HUB — NOTIFICATION RELIABILITY & CONFIDENTIALITY AUDIT');
  console.log('================================================================\n');

  // 1. Authenticate Actors
  console.log('[Phase 1] Authenticating Test Actors...');
  const adminLogin = await req('POST', '/auth/login', { email: ADMIN_EMAIL, password: ADMIN_PASS });
  assert('Admin login HTTP 200', adminLogin.status === 200, JSON.stringify(adminLogin.data));
  const adminToken = adminLogin.data?.token;

  const inchargeLogin = await req('POST', '/auth/login', { email: INCHARGE_EMAIL, password: INCHARGE_PASS });
  assert('Incharge login HTTP 200', inchargeLogin.status === 200, JSON.stringify(inchargeLogin.data));
  const inchargeToken = inchargeLogin.data?.token;

  // Direct DB Connection
  await mongoose.connect(MONGO_URI);
  const Department = require(path.join(__dirname, '../backend/models/Department'));
  const { User } = require(path.join(__dirname, '../backend/models/User'));
  const Complaint = require(path.join(__dirname, '../backend/models/Complaint'));
  const Notification = require(path.join(__dirname, '../backend/models/Notification'));
  const AntiRaggingCase = require(path.join(__dirname, '../backend/models/AntiRaggingCase'));
  const notificationService = require(path.join(__dirname, '../backend/services/notificationService'));
  const workloadRoutingService = require(path.join(__dirname, '../backend/services/workloadRoutingService'));
  const escalationService = require(path.join(__dirname, '../backend/services/escalationService'));
  const staffLifecycleService = require(path.join(__dirname, '../backend/services/staffLifecycleService'));

  const stamp = Date.now().toString().slice(-5);

  // Setup Test Staff & Supervisor
  console.log('\n[Phase 2] Setting up Test Department, Supervisor & Staff...');
  const supervisor = await User.create({
    name: `Supervisor ${stamp}`,
    email: `super_${stamp}@pict.edu`,
    password: 'Password@123',
    role: 'STAFF',
    staffRole: 'HVAC Supervisor',
    isSupervisor: true,
    isActive: true,
    isAvailable: true
  });

  const staffA = await User.create({
    name: `Technician Alpha ${stamp}`,
    email: `tech_a_${stamp}@pict.edu`,
    password: 'Password@123',
    role: 'STAFF',
    staffRole: 'HVAC Technician',
    isActive: true,
    isAvailable: true
  });

  const staffB = await User.create({
    name: `Technician Beta ${stamp}`,
    email: `tech_b_${stamp}@pict.edu`,
    password: 'Password@123',
    role: 'STAFF',
    staffRole: 'HVAC Technician',
    isActive: true,
    isAvailable: true
  });

  const customRecipient = await User.create({
    name: `Safety Officer ${stamp}`,
    email: `safety_${stamp}@pict.edu`,
    password: 'Password@123',
    role: 'STAFF',
    staffRole: 'Safety Inspector',
    isActive: true,
    isAvailable: true
  });

  const dept = await Department.create({
    name: `HVAC & Ventilation ${stamp}`,
    code: `HVAC_${stamp}`,
    template: 'GENERAL_STAFF',
    supervisor: supervisor._id,
    notificationRecipients: [customRecipient._id],
    notificationConfig: {
      notifySupervisor: true,
      notifyIncharge: true,
      notifyAssignedStaff: true,
      notifyCustomRecipients: true,
      events: {
        onNewComplaint: true,
        onAssignment: true,
        onUnassigned: true,
        onAckDelay: true,
        onStartDelay: true,
        onEscalation: true,
        onReassignment: true,
        onResolution: true
      }
    },
    workloadPolicy: {
      balancingStrategy: 'LOWEST_WORKLOAD',
      autoAssignIndividual: true,
      maxActiveJobsPerEmployee: 5
    },
    isActive: true
  });

  supervisor.departmentId = dept._id;
  await supervisor.save();
  staffA.departmentId = dept._id;
  await staffA.save();
  staffB.departmentId = dept._id;
  await staffB.save();

  // Create Student
  const student = await User.create({
    name: `Resident ${stamp}`,
    email: `resident_${stamp}@pict.edu`,
    password: 'Password@123',
    role: 'STUDENT',
    prn: `PRN${stamp}`,
    isHostelResident: true,
    hostelAdmissionStatus: 'ACTIVE',
    doorNumber: 'B-204',
    isActive: true
  });

  // =================================================================
  // EVENT 1: onNewComplaint
  // =================================================================
  console.log('\n[Phase 3] Testing Event 1: onNewComplaint...');
  const comp1 = await Complaint.create({
    title: `AC Leaking in Room B-204 ${stamp}`,
    description: 'Water dripping continuously from ceiling unit',
    studentId: student._id,
    doorNumber: 'B-204',
    category: 'HVAC',
    priority: 'High',
    departmentId: dept._id,
    lifecycleState: 'SUBMITTED',
    status: 'Pending'
  });

  const routeRes1 = await workloadRoutingService.routeAndAssignComplaint({
    complaintId: comp1._id,
    departmentId: dept._id,
    actor: { id: student._id, name: student.name, role: student.role }
  });
  assert('Complaint 1 routed successfully', routeRes1.success === true);

  await sleep(150);
  const notifNewComplaint = await Notification.find({
    entityId: String(comp1._id),
    'metadata.type': 'onNewComplaint'
  });
  assert('onNewComplaint generated notifications', notifNewComplaint.length > 0, `Count: ${notifNewComplaint.length}`);
  const notifiedSupervisor = notifNewComplaint.some(n => String(n.recipient) === String(supervisor._id));
  const notifiedInchargeRole = notifNewComplaint.some(n => n.recipientRole === 'INCHARGE');
  const notifiedCustomRecipient = notifNewComplaint.some(n => String(n.recipient) === String(customRecipient._id));
  assert('onNewComplaint notified supervisor', notifiedSupervisor);
  assert('onNewComplaint notified INCHARGE role', notifiedInchargeRole);
  assert('onNewComplaint notified custom recipient', notifiedCustomRecipient);

  // =================================================================
  // EVENT 2: onAssignment
  // =================================================================
  console.log('\n[Phase 4] Testing Event 2: onAssignment...');
  await sleep(150);
  const notifAssignment = await Notification.find({
    entityId: String(comp1._id),
    'metadata.type': 'onAssignment'
  });
  assert('onAssignment generated notifications', notifAssignment.length > 0, `Count: ${notifAssignment.length}`);
  const assignedTechId = routeRes1.assignedEmployee?.id;
  assert('Complaint assigned to an employee', Boolean(assignedTechId));
  const notifiedAssignedStaff = notifAssignment.some(n => String(n.recipient) === String(assignedTechId));
  assert('onAssignment notified assigned technician directly', notifiedAssignedStaff);

  // =================================================================
  // EVENT 3: onUnassigned
  // =================================================================
  console.log('\n[Phase 5] Testing Event 3: onUnassigned...');
  // Create an empty department with no staff
  const emptyDept = await Department.create({
    name: `Special Lift Engineering ${stamp}`,
    code: `LIFT_ENG_${stamp}`,
    template: 'GENERAL_STAFF',
    notificationConfig: {
      events: { onUnassigned: true }
    },
    workloadPolicy: {
      balancingStrategy: 'MANUAL_FALLBACK',
      autoAssignIndividual: false
    },
    isActive: true
  });

  const compUnassigned = await Complaint.create({
    title: `Lift Shaft Alignment ${stamp}`,
    description: 'Requires lift specialist inspection',
    studentId: student._id,
    doorNumber: 'B-204',
    category: 'Elevator',
    priority: 'Normal',
    departmentId: emptyDept._id,
    lifecycleState: 'SUBMITTED',
    status: 'Pending'
  });

  const routeUnassignedRes = await workloadRoutingService.routeAndAssignComplaint({
    complaintId: compUnassigned._id,
    departmentId: emptyDept._id,
    actor: { id: student._id, name: student.name, role: student.role }
  });
  assert('Complaint placed in unassigned queue when auto-assignment disabled', routeUnassignedRes.success === true && routeUnassignedRes.assignedEmployee === null);

  const notifUnassigned = await Notification.find({
    entityId: String(compUnassigned._id),
    'metadata.type': 'onUnassigned'
  });
  assert('onUnassigned notifications dispatched', notifUnassigned.length > 0);
  const unassignedInchargeNotified = notifUnassigned.some(n => n.recipientRole === 'INCHARGE');
  const unassignedWardenNotified = notifUnassigned.some(n => n.recipientRole === 'WARDEN');
  assert('onUnassigned notified INCHARGE and WARDENS for unassigned backlog', unassignedInchargeNotified && unassignedWardenNotified);

  // =================================================================
  // EVENT 4: onAckDelay
  // =================================================================
  console.log('\n[Phase 6] Testing Event 4: onAckDelay...');
  // Force complaint 1 into unacknowledged deadline breach
  dept.escalationPolicy = {
    ackDeadlineMinutes: 15,
    startDeadlineMinutes: 30,
    resolveDeadlineMinutes: 60,
    reEscalationIntervalMinutes: 1
  };
  await dept.save();

  const refreshedComp1 = await Complaint.findById(comp1._id);
  refreshedComp1.assignedAt = new Date(Date.now() - 3600 * 1000); // 60 mins ago
  refreshedComp1.ackDeadline = new Date(Date.now() - 1800 * 1000); // 30 mins overdue
  refreshedComp1.acceptedAt = null;
  refreshedComp1.escalationLevel = 0;
  refreshedComp1.lastEscalatedAt = null;
  await refreshedComp1.save();

  const ackEscalateRes = await escalationService.evaluateEscalations();
  assert('Escalation engine triggered acknowledgment breach', ackEscalateRes.escalatedCount > 0);

  await sleep(150);
  const notifAckDelay = await Notification.find({
    entityId: String(comp1._id),
    'metadata.type': 'onAckDelay'
  });
  assert('onAckDelay notification created', notifAckDelay.length > 0, `Count: ${notifAckDelay.length}`);
  assert('onAckDelay title contains Escalation Level 1', notifAckDelay[0]?.title?.includes('Escalation Level 1'));

  // =================================================================
  // EVENT 5: onStartDelay
  // =================================================================
  console.log('\n[Phase 7] Testing Event 5: onStartDelay...');
  const compStartDelay = await Complaint.create({
    title: `Filter Replacement ${stamp}`,
    description: 'Accepted but technician delayed in starting work',
    studentId: student._id,
    doorNumber: 'B-204',
    category: 'HVAC',
    priority: 'Normal',
    departmentId: dept._id,
    assignedTo: staffA._id,
    assignedAt: new Date(Date.now() - 7200 * 1000),
    acceptedAt: new Date(Date.now() - 7200 * 1000), // accepted 2 hours ago
    workStartedAt: null, // not started
    escalationLevel: 0,
    lastEscalatedAt: null,
    lifecycleState: 'IN_PROGRESS',
    status: 'In Progress'
  });

  const startEscalateRes = await escalationService.evaluateEscalations();
  assert('Escalation engine triggered work-start delay breach', startEscalateRes.escalatedCount > 0);

  await sleep(150);
  const notifStartDelay = await Notification.find({
    entityId: String(compStartDelay._id),
    'metadata.type': 'onStartDelay'
  });
  assert('onStartDelay notification created', notifStartDelay.length > 0, `Count: ${notifStartDelay.length}`);

  // =================================================================
  // EVENT 6: onEscalation
  // =================================================================
  console.log('\n[Phase 8] Testing Event 6: onEscalation...');
  const compOverdue = await Complaint.create({
    title: `Compressor Overhaul ${stamp}`,
    description: 'Work started but exceeded resolution SLA',
    studentId: student._id,
    doorNumber: 'B-204',
    category: 'HVAC',
    priority: 'Normal',
    departmentId: dept._id,
    assignedTo: staffA._id,
    assignedAt: new Date(Date.now() - 10000 * 1000),
    acceptedAt: new Date(Date.now() - 10000 * 1000),
    workStartedAt: new Date(Date.now() - 9000 * 1000), // started 2.5 hours ago (SLA: 1 hour)
    escalationLevel: 0,
    lastEscalatedAt: null,
    lifecycleState: 'IN_PROGRESS',
    status: 'In Progress'
  });

  const overdueEscalateRes = await escalationService.evaluateEscalations();
  assert('Escalation engine triggered resolution SLA overdue breach', overdueEscalateRes.escalatedCount > 0);

  await sleep(150);
  const notifEscalation = await Notification.find({
    entityId: String(compOverdue._id),
    'metadata.type': 'onEscalation'
  });
  assert('onEscalation notification created', notifEscalation.length > 0, `Count: ${notifEscalation.length}`);

  // =================================================================
  // EVENT 7: onReassignment
  // =================================================================
  console.log('\n[Phase 9] Testing Event 7: onReassignment...');
  // Transfer work from staffA to staffB
  const reassignRes = await staffLifecycleService.transferUnfinishedWork({
    fromStaffId: staffA._id,
    toStaffId: staffB._id,
    reason: `Staff Alpha reassigned to emergency training ${stamp}`,
    actor: { id: supervisor._id, name: supervisor.name, role: supervisor.role, email: supervisor.email }
  });
  assert('Work transferred from Staff A to Staff B', reassignRes.transferredCount > 0, `Transferred: ${reassignRes.transferredCount}`);

  await sleep(150);
  const notifReassignment = await Notification.find({
    entityId: String(compOverdue._id),
    'metadata.type': 'onReassignment'
  });
  assert('onReassignment notification created', notifReassignment.length > 0, `Count: ${notifReassignment.length}`);
  const staffBNotified = notifReassignment.some(n => String(n.recipient) === String(staffB._id));
  assert('onReassignment notified new assignee Staff B', staffBNotified);

  // =================================================================
  // EVENT 8: onResolution
  // =================================================================
  console.log('\n[Phase 10] Testing Event 8: onResolution...');
  const staffBToken = jwt.sign({ id: staffB._id, role: staffB.role }, JWT_SECRET, { expiresIn: '1h' });

  const resolveHttp = await req('PUT', `/complaints/${compOverdue._id}/status`, {
    status: 'Resolved',
    resolutionSummary: 'Compressor valve replaced and pressure calibrated.'
  }, staffBToken);
  assert('Staff marked complaint resolved HTTP 200', resolveHttp.status === 200, JSON.stringify(resolveHttp.data));

  await sleep(150);
  const notifResolution = await Notification.find({
    entityId: String(compOverdue._id),
    'metadata.type': 'onResolution'
  });
  assert('onResolution notification created', notifResolution.length > 0, `Count: ${notifResolution.length}`);

  // =================================================================
  // Phase 11: Configuration Toggles & Event Suppression
  // =================================================================
  console.log('\n[Phase 11] Testing Department Notification Configuration Toggles...');
  // Disable onNewComplaint for this department
  dept.notificationConfig.events.onNewComplaint = false;
  dept.markModified('notificationConfig');
  await dept.save();

  const compSuppressed = await Complaint.create({
    title: `Thermostat Calibration ${stamp}`,
    description: 'Should not generate onNewComplaint notification',
    studentId: student._id,
    doorNumber: 'B-204',
    category: 'HVAC',
    priority: 'Normal',
    departmentId: dept._id,
    lifecycleState: 'SUBMITTED',
    status: 'Pending'
  });

  await workloadRoutingService.routeAndAssignComplaint({
    complaintId: compSuppressed._id,
    departmentId: dept._id,
    actor: { id: student._id, name: student.name, role: student.role }
  });

  const notifSuppressed = await Notification.find({
    entityId: String(compSuppressed._id),
    'metadata.type': 'onNewComplaint'
  });
  assert('Disabled event toggle cleanly suppressed onNewComplaint notification', notifSuppressed.length === 0);

  // =================================================================
  // Phase 12: 5-Minute Deduplication Mechanism
  // =================================================================
  console.log('\n[Phase 12] Testing 5-Minute Deduplication Granularity...');
  const dedupKeyBase = `test_dedup_${stamp}`;

  // Call 1: user A
  const n1 = await notificationService.createNotification({
    recipient: staffA._id,
    title: 'Dedup Test',
    message: 'Message 1',
    dedupKey: dedupKeyBase
  });

  // Call 2: repeated call for user A within 5 min with same base key
  const n2 = await notificationService.createNotification({
    recipient: staffA._id,
    title: 'Dedup Test Duplicate',
    message: 'Message 2',
    dedupKey: dedupKeyBase
  });
  assert('Identical event & recipient deduplicated to same ID', String(n1._id) === String(n2._id));

  // Call 3: legitimate distinct recipient (staff B) with same base key -> MUST NOT be suppressed!
  const n3 = await notificationService.createNotification({
    recipient: staffB._id,
    title: 'Dedup Test for User B',
    message: 'Message 3',
    dedupKey: dedupKeyBase
  });
  assert('Distinct recipient is NOT suppressed by deduplication', String(n3._id) !== String(n1._id));

  // Call 4: legitimate distinct event on same complaint
  const n4 = await notificationService.createNotification({
    recipient: staffA._id,
    title: 'Distinct Event Test',
    message: 'Message 4',
    dedupKey: `${dedupKeyBase}_distinct_event`
  });
  assert('Distinct event on same recipient is NOT suppressed', String(n4._id) !== String(n1._id));

  // =================================================================
  // Phase 13: Delivery Tracking & Retry Behavior
  // =================================================================
  console.log('\n[Phase 13] Testing Delivery Channel & Retry Behavior...');
  assert('Persisted notification records deliveryAttempts', n1.metadata?.deliveryAttempts >= 1);
  assert('Persisted notification records socket delivery status', typeof n1.metadata?.socketDelivered === 'boolean');

  // Trigger retry on notification n1
  const retryOutcome = await notificationService.retryNotificationDelivery(n1._id);
  assert('retryNotificationDelivery returns status', typeof retryOutcome.deliveryStatus === 'string');
  assert('retryNotificationDelivery incremented attempts to 2', retryOutcome.attempts === 2);

  // Test via HTTP Endpoint
  const retryHttp = await req('POST', `/notifications/${n1._id}/retry`, {}, adminToken);
  assert('POST /api/notifications/:id/retry returns HTTP 200', retryHttp.status === 200, JSON.stringify(retryHttp.data));
  assert('HTTP retry incremented attempts to 3', retryHttp.data?.attempts === 3);

  // =================================================================
  // Phase 14: State Changes & Dynamic Lifecycle Updates
  // =================================================================
  console.log('\n[Phase 14] Testing State Changes & Dynamic Lifecycle Updates...');

  // 1. Deactivated employee filtering
  staffA.isActive = false;
  await staffA.save();

  const notifyResAfterDeact = await notificationService.notifyDepartmentStakeholders({
    department: dept,
    eventType: 'onAssignment',
    title: 'Deactivated Test',
    message: 'Should not reach deactivated employee',
    extraUserIds: [staffA._id, staffB._id]
  });
  assert('Deactivated staff member filtered out of notification recipients', !notifyResAfterDeact.recipients.includes(String(staffA._id)));
  assert('Active colleague staff B retained in recipients', notifyResAfterDeact.recipients.includes(String(staffB._id)));

  // 2. Transferred employee behavior
  const targetDept = await Department.create({
    name: `Carpentry & Woodwork ${stamp}`,
    code: `WOOD_${stamp}`,
    template: 'WORKSHOP',
    isActive: true
  });

  const transferStaffRes = await staffLifecycleService.transferStaffDepartment({
    staffId: staffB._id,
    targetDepartmentId: targetDept._id,
    actor: { id: adminLogin.data.user.id, name: adminLogin.data.user.name, role: adminLogin.data.user.role }
  });
  assert('Staff B transferred to target department', transferStaffRes.success === true);

  const staffBUpdated = await User.findById(staffB._id);
  assert('Staff B department updated to target department', String(staffBUpdated.departmentId) === String(targetDept._id));

  // 3. Changed department notification recipients
  dept.notificationRecipients = [supervisor._id]; // removed safety officer, kept supervisor
  dept.markModified('notificationRecipients');
  await dept.save();

  const notifyResAfterDeptChange = await notificationService.notifyDepartmentStakeholders({
    department: dept,
    eventType: 'onEscalation',
    title: 'Membership Change Test',
    message: 'Testing updated recipient list'
  });
  assert('Updated recipient list does not include old recipient', !notifyResAfterDeptChange.recipients.includes(String(customRecipient._id)));
  assert('Updated recipient list includes supervisor', notifyResAfterDeptChange.recipients.includes(String(supervisor._id)));

  // =================================================================
  // Phase 15: Anti-Ragging Confidentiality Regression
  // =================================================================
  console.log('\n[Phase 15] Testing Anti-Ragging Confidentiality Regression...');

  // Create confidential case
  const confidentialCase = await AntiRaggingCase.create({
    caseNumber: `ARC-CONF-${stamp}`,
    title: `Confidential Incident ${stamp}`,
    description: 'Strictly confidential anti-ragging incident report',
    location: 'Hostel Block C Room 301',
    severity: 'CRITICAL_EMERGENCY',
    status: 'CONFIDENTIAL_REPORTED',
    victimInfo: {
      name: 'Confidential Victim',
      prn: `PRN_VICTIM_${stamp}`,
      isAnonymous: false
    },
    evidenceMedia: [{ url: `/uploads/evidence_antiragging_${stamp}.pdf`, type: 'document' }]
  });

  // Create dummy evidence file on disk in backend/uploads
  const uploadsDir = path.join(__dirname, '../backend/uploads');
  if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
  const dummyFilePath = path.join(uploadsDir, `evidence_antiragging_${stamp}.pdf`);
  fs.writeFileSync(dummyFilePath, '%PDF-1.4 Confidential Anti-Ragging Evidence Content');

  // 1. Direct API: Incharge forbidden (403)
  const inchargeGetCases = await req('GET', '/anti-ragging/cases', null, inchargeToken);
  assert('Incharge direct access to Anti-Ragging cases is HTTP 403', inchargeGetCases.status === 403);

  // 2. Direct API: Main Admin allowed (200)
  const adminGetCases = await req('GET', '/anti-ragging/cases', null, adminToken);
  assert('Main Admin access to Anti-Ragging cases is HTTP 200', adminGetCases.status === 200);

  // 3. Export Report: Incharge forbidden (403)
  const inchargeExport = await req('GET', `/anti-ragging/cases/${confidentialCase._id}/export`, null, inchargeToken);
  assert('Incharge report export is HTTP 403', inchargeExport.status === 403);

  // 4. Export Report: Main Admin allowed (200)
  const adminExport = await req('GET', `/anti-ragging/cases/${confidentialCase._id}/export`, null, adminToken);
  assert('Main Admin report export is HTTP 200', adminExport.status === 200);

  // 5. Evidence URL: Unauthenticated blocked (401)
  const unauthEvidence = await reqRaw('GET', `http://127.0.0.1:5000/uploads/evidence_antiragging_${stamp}.pdf`, null);
  assert('Unauthenticated access to confidential evidence is HTTP 401', unauthEvidence.status === 401);

  // 6. Evidence URL: Incharge blocked (403)
  const inchargeEvidence = await reqRaw('GET', `http://127.0.0.1:5000/uploads/evidence_antiragging_${stamp}.pdf`, inchargeToken);
  assert('Incharge access to confidential evidence is HTTP 403', inchargeEvidence.status === 403);

  // 7. Evidence URL: Main Admin allowed (200)
  const adminEvidence = await reqRaw('GET', `http://127.0.0.1:5000/uploads/evidence_antiragging_${stamp}.pdf`, adminToken);
  assert('Main Admin access to confidential evidence is HTTP 200', adminEvidence.status === 200);

  // 8. Notification Isolation: Anti-Ragging event NEVER targets Incharge or Warden
  const arDept = await Department.findOne({ code: 'ANTI_RAGGING' });
  const arNotifyRes = await notificationService.notifyDepartmentStakeholders({
    department: arDept,
    eventType: 'onNewComplaint',
    title: 'Confidential Anti-Ragging Notice',
    message: 'High priority incident filed'
  });
  assert('Anti-Ragging notifications target ONLY MAIN_ADMIN role', arNotifyRes.roles.includes('MAIN_ADMIN') && !arNotifyRes.roles.includes('INCHARGE') && !arNotifyRes.roles.includes('WARDEN'));

  // 9. Verify no persisted Anti-Ragging notification has recipientRole INCHARGE/WARDEN
  const leakedNotifs = await Notification.find({
    category: 'ANTI_RAGGING',
    recipientRole: { $in: ['INCHARGE', 'WARDEN', 'HEADWARDEN', 'STAFF'] }
  });
  assert('Zero Anti-Ragging notifications leaked to operational roles', leakedNotifs.length === 0, `Leaked: ${leakedNotifs.length}`);

  // Cleanup dummy evidence file
  try { fs.unlinkSync(dummyFilePath); } catch {}

  console.log('\n================================================================');
  console.log(`TEST EXECUTION COMPLETE: ${passed} PASSED, ${failed} FAILED`);
  console.log('================================================================\n');

  await mongoose.disconnect();
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('Fatal test runner failure:', err);
  process.exit(1);
});
