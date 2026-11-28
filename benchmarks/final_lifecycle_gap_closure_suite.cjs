/**
 * final_lifecycle_gap_closure_suite.cjs
 *
 * Authoritative Gap Closure and Deep Verification Suite for
 * Department & Staff Lifecycle, Configurable Notification Recipients,
 * Routing Policies, Anti-Ragging Confidentiality, and Edge Cases.
 */

'use strict';

const http = require('http');
const https = require('https');
const path = require('path');
const mongoose = require(path.join(__dirname, '../backend/node_modules/mongoose'));

const BASE = 'http://127.0.0.1:5000/api';
const ADMIN_EMAIL    = 'mainadmin@pict.edu';
const ADMIN_PASS     = 'Admin@123';
const INCHARGE_EMAIL = 'incharge@pict.edu';
const INCHARGE_PASS  = 'Incharge@123';
const MONGO_URI      = 'mongodb://127.0.0.1:27017/hostelDB';

function req(method, path, body, token) {
  return new Promise((resolve, reject) => {
    const url = new URL(BASE + path);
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
  console.log('HOSTEL HUB — FINAL DEPARTMENT & STAFF LIFECYCLE GAP CLOSURE TEST');
  console.log('================================================================\n');

  // 1. Authenticate Main Admin and Incharge
  console.log('[Phase 1] Authenticating Actors...');
  const adminLogin = await req('POST', '/auth/login', { email: ADMIN_EMAIL, password: ADMIN_PASS });
  assert('Admin login HTTP 200', adminLogin.status === 200, JSON.stringify(adminLogin.data));
  const adminToken = adminLogin.data?.token;

  const inchargeLogin = await req('POST', '/auth/login', { email: INCHARGE_EMAIL, password: INCHARGE_PASS });
  assert('Incharge login HTTP 200', inchargeLogin.status === 200, JSON.stringify(inchargeLogin.data));
  const inchargeToken = inchargeLogin.data?.token;

  // Connect to DB directly for state and notification verification
  await mongoose.connect(MONGO_URI);
  const Department = require(path.join(__dirname, '../backend/models/Department'));
  const { User } = require(path.join(__dirname, '../backend/models/User'));
  const Complaint = require(path.join(__dirname, '../backend/models/Complaint'));
  const Notification = require(path.join(__dirname, '../backend/models/Notification'));
  const AuditLog = require(path.join(__dirname, '../backend/models/AuditLog'));
  const EscalationEvent = require(path.join(__dirname, '../backend/models/EscalationEvent'));

  const stamp = Date.now().toString().slice(-5);

  // 2. Create Dynamic Department with Configurable Notification Recipients and Event Triggers
  console.log('\n[Phase 2] Department Lifecycle with Configurable Notification Configuration...');
  const testDeptCode = `ELEVATOR_${stamp}`;
  const testDeptName = `Elevator & Lift Maintenance ${stamp}`;

  // Create two staff members first for notifications and assignment
  const staff1Email = `lift_tech1_${stamp}@pict.edu`;
  const staff2Email = `lift_tech2_${stamp}@pict.edu`;
  const staff3Email = `lift_supervisor_${stamp}@pict.edu`;

  const s1Res = await req('POST', '/admin/staff', {
    name: `Elevator Tech A ${stamp}`,
    email: staff1Email,
    password: 'Password@123',
    role: 'STAFF',
    staffRole: 'Elevator Technician',
    designation: 'Junior Lift Engineer',
    employeeId: `ELV-A-${stamp}`,
    phoneNumber: '9876543210'
  }, adminToken);
  assert('Create staff 1 (Elevator Tech A) HTTP 201', s1Res.status === 201, JSON.stringify(s1Res.data));
  const s1Id = s1Res.data?.staff?.id || s1Res.data?.id;

  const s2Res = await req('POST', '/admin/staff', {
    name: `Elevator Tech B ${stamp}`,
    email: staff2Email,
    password: 'Password@123',
    role: 'STAFF',
    staffRole: 'Elevator Technician',
    designation: 'Senior Lift Engineer',
    employeeId: `ELV-B-${stamp}`,
    phoneNumber: '9876543211'
  }, adminToken);
  assert('Create staff 2 (Elevator Tech B) HTTP 201', s2Res.status === 201, JSON.stringify(s2Res.data));
  const s2Id = s2Res.data?.staff?.id || s2Res.data?.id;

  const s3Res = await req('POST', '/admin/staff', {
    name: `Elevator Supervisor ${stamp}`,
    email: staff3Email,
    password: 'Password@123',
    role: 'STAFF',
    staffRole: 'Elevator Maintenance Supervisor',
    designation: 'Department Head',
    isSupervisor: true,
    employeeId: `ELV-SUP-${stamp}`,
    phoneNumber: '9876543212'
  }, adminToken);
  assert('Create supervisor staff 3 HTTP 201', s3Res.status === 201, JSON.stringify(s3Res.data));
  const s3Id = s3Res.data?.staff?.id || s3Res.data?.id;

  // Create department with explicit notification configuration
  const createDeptRes = await req('POST', '/admin/departments', {
    name: testDeptName,
    code: testDeptCode,
    description: 'Elevator and escalator safety and maintenance',
    template: 'WORKSHOP',
    complaintCategories: [`Elevator Stoppage ${stamp}`, `Lift Jerking ${stamp}`],
    supervisor: s3Id,
    notificationRecipients: [s1Id, s2Id],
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
      maxActiveJobsPerEmployee: 5
    },
    escalationPolicy: {
      unresolvedThresholdHours: 48,
      ackDeadlineMinutes: 60
    }
  }, adminToken);
  assert('Create department with full notificationConfig HTTP 201', createDeptRes.status === 201, JSON.stringify(createDeptRes.data));
  const deptId = createDeptRes.data?.department?._id;

  // Assign staff to department
  const assignStaffRes = await req('POST', `/admin/departments/${deptId}/assign-staff`, {
    staffIds: [s1Id, s2Id, s3Id]
  }, adminToken);
  assert('Assign 3 staff members to new department HTTP 200', assignStaffRes.status === 200);

  // 3. Inspect Department Details and Notification Settings
  console.log('\n[Phase 3] Verify Department Persistence & Notification Configuration Retrieval...');
  const getDeptRes = await req('GET', `/admin/departments/${deptId}`, null, adminToken);
  assert('Get department details HTTP 200', getDeptRes.status === 200);
  const deptObj = getDeptRes.data?.department;
  assert('Department has supervisor designated', String(deptObj?.supervisor?._id || deptObj?.supervisor) === String(s3Id));
  assert('Department has 2 notification recipients populated', Array.isArray(deptObj?.notificationRecipients) && deptObj.notificationRecipients.length === 2);
  assert('Notification recipient has name and email populated', Boolean(deptObj?.notificationRecipients[0]?.email));
  assert('Department notificationConfig.events.onAssignment is true', deptObj?.notificationConfig?.events?.onAssignment === true);
  assert('Department notificationConfig.events.onEscalation is true', deptObj?.notificationConfig?.events?.onEscalation === true);

  // 4. Test Notification Delivery & Deactivated Staff Filtering
  console.log('\n[Phase 4] Testing Notification Delivery & Deactivated Staff Filter...');
  // Deactivate staff 2 temporarily to test that deactivated employees NEVER receive notifications
  await User.findByIdAndUpdate(s2Id, { isActive: false });

  // Use the notificationService helper directly to test delivery
  const { notifyDepartmentStakeholders } = require('../backend/services/notificationService');

  const testNotifRes1 = await notifyDepartmentStakeholders({
    departmentId: deptId,
    eventType: 'onAssignment',
    complaint: { _id: new mongoose.Types.ObjectId(), title: 'Test Elevator Breakdown' },
    title: 'Assignment Alert',
    message: 'A lift engineer has been assigned',
    priority: 'HIGH',
    extraUserIds: [s1Id]
  });

  assert('notifyDepartmentStakeholders returns sent: true', testNotifRes1.sent === true);
  assert('Deactivated staff 2 excluded from notification recipients', !testNotifRes1.recipients.includes(String(s2Id)));
  assert('Active staff 1 included in notification recipients', testNotifRes1.recipients.includes(String(s1Id)));
  assert('Supervisor s3 included in notification recipients', testNotifRes1.recipients.includes(String(s3Id)));
  assert('Incharge role included in operational notifications', testNotifRes1.roles.includes('INCHARGE'));

  // Test Event Toggle Suppression: Disable onAssignment
  await req('PATCH', `/admin/departments/${deptId}`, {
    notificationConfig: {
      events: {
        onAssignment: false
      }
    }
  }, adminToken);

  const testNotifSuppressed = await notifyDepartmentStakeholders({
    departmentId: deptId,
    eventType: 'onAssignment',
    complaint: { _id: new mongoose.Types.ObjectId(), title: 'Suppressed Elevator Event' },
    title: 'Suppressed',
    message: 'Should not send'
  });
  assert('Event onAssignment suppressed when toggled off', testNotifSuppressed.sent === false && testNotifSuppressed.reason.includes('disabled'));

  // Re-enable onAssignment and re-activate s2
  await req('PATCH', `/admin/departments/${deptId}`, {
    notificationConfig: {
      events: {
        onAssignment: true
      }
    }
  }, adminToken);
  await User.findByIdAndUpdate(s2Id, { isActive: true });

  // 5. Anti-Ragging Notification Isolation & Confidentiality
  console.log('\n[Phase 5] Anti-Ragging Notification & Security Barrier Testing...');
  const antiRaggingDept = await Department.findOne({ code: 'ANTI_RAGGING' });
  if (antiRaggingDept) {
    const arNotifRes = await notifyDepartmentStakeholders({
      department: antiRaggingDept,
      eventType: 'onNewComplaint',
      complaint: { _id: new mongoose.Types.ObjectId(), isAntiRagging: true, title: 'Confidential Case' },
      title: '🚨 Anti-Ragging Alert',
      message: 'Confidential report submitted',
      priority: 'HIGH'
    });

    assert('Anti-Ragging notification strictly targets MAIN_ADMIN', arNotifRes.roles.includes('MAIN_ADMIN'));
    assert('Anti-Ragging notification EXCLUDES WARDEN and INCHARGE', !arNotifRes.roles.includes('WARDEN') && !arNotifRes.roles.includes('INCHARGE') && !arNotifRes.roles.includes('HEADWARDEN'));
  }

  // 6. Automatic Workload-Aware Assignment Across Different Strategies
  console.log('\n[Phase 6] Testing Assignment Engine Across Balancing Strategies...');
  const jwt = require(path.join(__dirname, '../backend/node_modules/jsonwebtoken'));
  let studentDoc = await User.findOne({ role: 'STUDENT', isHostelResident: true, hostelAdmissionStatus: 'ACTIVE' });
  if (!studentDoc) {
    studentDoc = await User.findOne({ role: 'STUDENT' });
    if (studentDoc) {
      studentDoc.isHostelResident = true;
      studentDoc.hostelAdmissionStatus = 'ACTIVE';
      studentDoc.doorNumber = 'B-402';
      await studentDoc.save();
    } else {
      studentDoc = await User.create({
        name: 'Test Resident Student',
        email: `resident_${stamp}@pict.edu`,
        password: 'HashedPassword123!',
        role: 'STUDENT',
        prn: `PRN${stamp}`,
        doorNumber: 'B-402',
        isHostelResident: true,
        hostelAdmissionStatus: 'ACTIVE'
      });
    }
  }
  const studentToken = jwt.sign(
    { id: studentDoc._id, role: 'STUDENT', email: studentDoc.email, token_type: 'access' },
    'hostel_pict_jwt_super_secret_2024',
    { expiresIn: '1h' }
  );

  // 6a. LOWEST_WORKLOAD: Submit a complaint to Elevator department
  const comp1Res = await req('POST', '/complaints', {
    title: `Elevator 3 Stuck Floor 4 ${stamp}`,
    description: 'Elevator door does not open on fourth floor',
    category: `Elevator Stoppage ${stamp}`,
    departmentId: String(deptId),
    doorNumber: 'B-402'
  }, studentToken);
  assert('Submit complaint to Elevator dept HTTP 201', comp1Res.status === 201, JSON.stringify(comp1Res.data));
  const comp1Id = comp1Res.data?.complaint?._id;

  // Verify complaint assignment
  const comp1Doc = await Complaint.findById(comp1Id);
  assert('Complaint 1 auto-assigned to eligible staff in department', Boolean(comp1Doc?.assignedTo));
  assert('Complaint 1 assignedTo is in Elevator staff (s1 or s2)', [String(s1Id), String(s2Id)].includes(String(comp1Doc?.assignedTo)));
  assert('Complaint 1 lifecycleState is ASSIGNED', comp1Doc?.lifecycleState === 'ASSIGNED');

  // 6b. PRIORITY_AWARE: Submit an Emergency complaint
  await req('PATCH', `/admin/departments/${deptId}`, {
    workloadPolicy: { balancingStrategy: 'PRIORITY_AWARE', maxActiveJobsPerEmployee: 10 }
  }, adminToken);

  const comp2Res = await req('POST', '/complaints', {
    title: `URGENT: Resident Trapped in Elevator 1 ${stamp}`,
    description: 'Resident trapped between floors 2 and 3, alarm sounding',
    category: `Elevator Stoppage ${stamp}`,
    departmentId: String(deptId),
    doorNumber: 'B-201'
  }, studentToken);
  assert('Submit Emergency complaint HTTP 201', comp2Res.status === 201, JSON.stringify(comp2Res.data));
  const comp2Id = comp2Res.data?.complaint?._id;
  const comp2Doc = await Complaint.findById(comp2Id);
  assert('Emergency complaint assigned immediately', Boolean(comp2Doc?.assignedTo));
  assert('Emergency complaint lifecycleState is ASSIGNED', comp2Doc?.lifecycleState === 'ASSIGNED');

  // 6c. MANUAL_FALLBACK: When set to MANUAL_FALLBACK, tickets stay in department queue
  await req('PATCH', `/admin/departments/${deptId}`, {
    workloadPolicy: { balancingStrategy: 'MANUAL_FALLBACK', autoAssignIndividual: false }
  }, adminToken);

  const comp3Res = await req('POST', '/complaints', {
    title: `Elevator Display Screen Flickering ${stamp}`,
    description: 'Floor indicator screen flickering on ground floor',
    category: `Lift Jerking ${stamp}`,
    departmentId: String(deptId),
    doorNumber: 'B-101'
  }, studentToken);
  assert('Submit complaint under MANUAL_FALLBACK HTTP 201', comp3Res.status === 201, JSON.stringify(comp3Res.data));
  const comp3Id = comp3Res.data?.complaint?._id;
  const comp3Doc = await Complaint.findById(comp3Id);
  assert('MANUAL_FALLBACK keeps complaint unassigned in department pool', comp3Doc?.assignedTo === null || comp3Doc?.assignedTo === undefined);
  assert('MANUAL_FALLBACK complaint lifecycleState is ROUTED', comp3Doc?.lifecycleState === 'ROUTED');

  // Restore balancing strategy
  await req('PATCH', `/admin/departments/${deptId}`, {
    workloadPolicy: { balancingStrategy: 'LOWEST_WORKLOAD', autoAssignIndividual: true }
  }, adminToken);

  // 7. Staff Transfer Edge Cases
  console.log('\n[Phase 7] Testing Staff Transfer Edge Cases...');
  // Find a target department to transfer to (e.g. Electrical or Plumbing)
  const targetDept = await Department.findOne({ code: 'PLUMBING', isActive: true });
  assert('Found PLUMBING department for transfer test', Boolean(targetDept));

  // 7a. Transfer staff with active jobs (comp1 or comp2 assigned to s1 or s2)
  const activeStaffId = String(comp1Doc?.assignedTo);
  const colleagueStaffId = activeStaffId === String(s1Id) ? s2Id : s1Id;

  const transferRes = await req('POST', `/admin/staff/${activeStaffId}/transfer-department`, {
    targetDepartmentId: targetDept._id,
    reassignOutstandingWork: true,
    reassignToStaffId: colleagueStaffId,
    reason: 'Specialist reallocation for hostel expansion'
  }, adminToken);
  assert('Transfer staff with active jobs HTTP 200', transferRes.status === 200, JSON.stringify(transferRes.data));

  // Verify complaint reassignment
  const reassignedComp1 = await Complaint.findById(comp1Id);
  assert('Complaint 1 reassigned from transferred staff to colleague', String(reassignedComp1?.assignedTo) === String(colleagueStaffId));

  // Verify transferred staff department record
  const transferredStaff = await User.findById(activeStaffId);
  assert('Transferred staff departmentId updated to target dept', String(transferredStaff?.departmentId) === String(targetDept._id));

  // 7b. Transfer staff with 0 complaints
  const transferZeroRes = await req('POST', `/admin/staff/${s3Id}/transfer-department`, {
    targetDepartmentId: targetDept._id,
    reassignOutstandingWork: true,
    reason: 'Supervisor transfer with 0 active tickets'
  }, adminToken);
  assert('Transfer supervisor with 0 open complaints HTTP 200', transferZeroRes.status === 200);

  // 8. Staff Deactivation Edge Cases
  console.log('\n[Phase 8] Testing Staff Deactivation Edge Cases...');
  // Deactivate colleague who now holds the active ticket
  const deactRes = await req('POST', `/admin/staff/${colleagueStaffId}/deactivate`, {
    reason: 'Departing / Inactive for maintenance transition',
    reallocateWork: true
  }, adminToken);
  assert('Deactivate staff member HTTP 200', deactRes.status === 200, JSON.stringify(deactRes.data));

  const deactivatedStaff = await User.findById(colleagueStaffId);
  assert('Deactivated staff isActive is false', deactivatedStaff?.isActive === false);
  assert('Historical records preserved on deactivated staff', Boolean(deactivatedStaff?.name && deactivatedStaff?.email));

  // Verify that the ticket was reallocated cleanly to department queue
  const reallocatedComp1 = await Complaint.findById(comp1Id);
  assert('Complaint returned safely to department queue without orphaning', reallocatedComp1?.assignedTo === null || reallocatedComp1?.assignedTo === undefined);
  assert('Complaint lifecycleState reset to SUBMITTED for reallocation', reallocatedComp1?.lifecycleState === 'SUBMITTED');

  // 9. Department Lifecycle: Rename, Deactivation, & Re-activation
  console.log('\n[Phase 9] Testing Department Rename & Deactivation...');
  const updatedDeptName = `Elevator & Escalator Systems ${stamp}`;
  const renameRes = await req('PATCH', `/admin/departments/${deptId}`, {
    name: updatedDeptName,
    description: 'Modernized lift and elevator engineering wing'
  }, adminToken);
  assert('Rename department HTTP 200', renameRes.status === 200);

  const renamedDept = await Department.findById(deptId);
  assert('Department name updated in database', renamedDept?.name === updatedDeptName);

  // Deactivate department
  const deactDeptRes = await req('PATCH', `/admin/departments/${deptId}`, {
    isActive: false
  }, adminToken);
  assert('Deactivate department HTTP 200', deactDeptRes.status === 200);

  // Verify inactive department rejects new complaint submissions
  const rejectSubRes = await req('POST', '/complaints', {
    title: `Broken Button in Lift ${stamp}`,
    description: 'Should fail because department is inactive',
    category: `Elevator Stoppage ${stamp}`,
    departmentId: String(deptId),
    doorNumber: 'B-101'
  }, studentToken);
  assert('Submission to inactive department rejected (HTTP 400 or null dept)', rejectSubRes.status === 400 || rejectSubRes.data?.complaint?.departmentId !== String(deptId));

  // Reactivate department
  const reactDeptRes = await req('PATCH', `/admin/departments/${deptId}`, {
    isActive: true
  }, adminToken);
  assert('Reactivate department HTTP 200', reactDeptRes.status === 200);

  // 10. Incharge Operational Visibility & Anti-Ragging Access Control Regression
  console.log('\n[Phase 10] Incharge Visibility & Anti-Ragging Access Control Regression...');
  // Incharge can view departments list
  const inchargeDepts = await req('GET', '/admin/departments?operationalOnly=true', null, inchargeToken);
  assert('Incharge can fetch operational departments HTTP 200', inchargeDepts.status === 200);

  // Incharge can view ordinary department history
  const inchargeDeptHist = await req('GET', `/admin/departments/${targetDept._id}/history`, null, inchargeToken);
  assert('Incharge can view Plumbing department history HTTP 200', inchargeDeptHist.status === 200);

  // Incharge CANNOT access Anti-Ragging department history
  if (antiRaggingDept) {
    const inchargeArHist = await req('GET', `/admin/departments/${antiRaggingDept._id}/history`, null, inchargeToken);
    assert('Incharge strictly BLOCKED (HTTP 403) from Anti-Ragging department history', inchargeArHist.status === 403);
  }

  // Incharge CANNOT access Anti-Ragging cases endpoint
  const inchargeArCases = await req('GET', '/anti-ragging/cases', null, inchargeToken);
  assert('Incharge strictly BLOCKED (HTTP 403) from Anti-Ragging cases', inchargeArCases.status === 403);

  // 11. Audit Log Completeness
  console.log('\n[Phase 11] Verifying System Audit Logs...');
  const logs = await AuditLog.find({
    action: {
      $in: [
        'DEPARTMENT_CREATED',
        'DEPARTMENT_UPDATED',
        'STAFF_CREATED',
        'STAFF_DEPARTMENT_TRANSFERRED',
        'STAFF_DEACTIVATED'
      ]
    }
  }).sort({ timestamp: -1 }).limit(100).lean();

  assert('System audit log contains recent lifecycle actions', logs.length > 0);
  const actionsLogged = logs.map(l => l.action);
  assert('STAFF_DEPARTMENT_TRANSFERRED logged in audit trail', actionsLogged.includes('STAFF_DEPARTMENT_TRANSFERRED'));
  assert('STAFF_DEACTIVATED logged in audit trail', actionsLogged.includes('STAFF_DEACTIVATED'));
  assert('DEPARTMENT_CREATED logged in audit trail', actionsLogged.includes('DEPARTMENT_CREATED'));

  // Cleanup DB connection
  await mongoose.disconnect();

  console.log('\n================================================================');
  console.log(`FINAL GAP CLOSURE TEST COMPLETE: ${passed} PASSED, ${failed} FAILED`);
  console.log('================================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
