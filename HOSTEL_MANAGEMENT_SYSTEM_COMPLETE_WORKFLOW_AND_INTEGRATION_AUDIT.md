# Hostel Management System — complete workflow and integration audit

**Phase 1 · Review copy · working tree based on commit `bc467a9`**

## 1. Executive Summary

The system has **9 dashboard families, 9 built-in role codes, 7 seeded departments and 8 seeded dashboard templates**. Custom roles, departments, clearance holders and acting delegates are data-dependent populations. A department, a role and a portal are different units of analysis. A person can belong to more than one operational audience.

Of **36 distinct built-in role pairs**, **24** have a source-supported operational relationship (4 direct, 1 indirect, 3 primarily read-only, 16 supervisory). The original snapshot classified two additional pairs (Student and Security, Warden and Security) against the former desk-first requirement. See S01 for the revised workflow. Three still need a business decision and seven have no baseline relationship. Same-role collaboration and custom/supervisor overlays are additional cases in §5. Counts reflect relationships between role types, not deployed account numbers.

**Original discovery snapshot.** The 59 scenarios covered 4 implemented end to end in source, 47 partially implemented, 1 missing, 1 implementation unclear and 6 then requiring clarification. Those six candidates are now outside the acceptance plan. One scenario can include several decisions or API operations with the same business outcome. A partial classification can mean a working primary path with a specific incomplete handoff, not 47 broken features. §11 enumerates 257 mounted application method/path declarations across 15 routers before counting the second staff prefix, infrastructure health routes or media middleware.

**Owner review.** Section 25 records the current business rules. Use them wherever the discovery inventory describes different behavior. The principal differences concern named Anti-Ragging reports and investigator access, Head Warden ownership of admissions and annual room choices, and dashboard reminders for unanswered repairs.

**Evidence boundary.** Static reading of the current React, Express, Mongoose, Socket.IO and scheduler sources. Existing uncommitted controller, model and frontend edits are included. Historical QA reports and repository-exploration notes were leads only. No browser session, API request, test suite, server bootstrap, job, database connection, or application change was used. No deployment-specific account counts, indexes, notification delivery or runtime outcomes are asserted. Test cases below are acceptance plans.

**Jump to a section.** [Role pairs](#role-pairs) · [Workflow catalogue](#catalogue) · [Synchronization](#sync) · [HTTP and controller index](#routes) · [Department lifecycle](#dept) · [Integration gaps](#gaps) · [Test cases](#test-plan) · [Owner decisions](#owner-questions)

**Reading guide.** §5 answers who interacts, §6 follows each business outcome, §10–12 bind it to screens, HTTP methods, guards, models and fields, and §18–24 turn the gaps into tests. A source link points to the audited working tree. For an absent path, the adjacent route registry, model inventory and counterpart UI are the search boundary.

## 2. Complete Application Architecture

React Router mounts public login/registration and nine authenticated portal families. React Query handles many lists and invalidations, while StudentComplaints, StaffHistory and other pages maintain local state. A single authenticated SocketProvider wraps the routers. A cached permission or menu state can live longer than the next server authorization decision. [App.jsx L64](frontend-react/src/App.jsx#L64) · [SocketContext.jsx L19](frontend-react/src/context/SocketContext.jsx#L19) · [StudentRoom.jsx L19](frontend-react/src/pages/student/StudentRoom.jsx#L19)

A user action passes through the Axios API client (or a specialized inchargeApi wrapper), an Express mount, route middleware, a controller and, where applicable, a domain service. Mongoose models share MongoDB. User discriminators share one collection. Attachments have protected HTTP delivery and a filesystem lifecycle outside Mongo. HTTP writes and Socket.IO emission are separate operations. Health routes and scheduled jobs are infrastructure entry points. [api.js L4](frontend-react/src/services/api.js#L4) · [server.js L131](backend/server.js#L131) · [protectedMedia.js](backend/middleware/protectedMedia.js) · [socket.js](backend/socket.js)

Authentication uses an access token and refresh cookie. REST loads live account details and permissions, then applies route role/capability or clearance checks and handler-specific document scope. Background bootstrap upserts defaults and backfills existing students. Scheduled work covers delegation/clearance expiry, leaves, outbox replay, notification retries, SLA scans, auto-close, room-block expiry, daily IST reports, media cleanup and complaint archiving. Startup is write-capable. Static inspection did not invoke it. [auth.js L7](backend/middleware/auth.js#L7) · [permissionService.js L778](backend/services/permissionService.js#L778) · [server.js L276](backend/server.js#L276) · [bootstrapService.js](backend/services/bootstrapService.js)

**Data path example.** StudentComplaints submits a multipart report. createComplaint stores the complaint and records submission, attempts workload routing, then reads the populated record and emits the created event. StaffWork reads the department queue, completes the assigned job, and the student records feedback. These steps join on complaint ID. A caught routing error permits a stored complaint without a successful handoff. S01 follows the ordinary complaint path. S03 has a separate confidential case model. [StudentComplaints.jsx L261](frontend-react/src/pages/student/StudentComplaints.jsx#L261) · [complaintController.js L494](backend/controllers/complaintController.js#L494) · [StaffWork.jsx L240](frontend-react/src/pages/staff/StaffWork.jsx#L240) · [departmentStaffController.js L782](backend/controllers/departmentStaffController.js#L782)

## 3. Master Dashboard and Role Inventory

| Portal / baseline role | Responsibilities and accessible modules | Create, change, approve, assign or remove | Inbound → outbound and restrictions |
| --- | --- | --- | --- |
| Student · STUDENT · /student-dashboard | Home, quick service, own complaints, room, profile | Create complaints and feedback, confirm or dispute own resolution, update permitted profile data. No technician assignment, case approval or complaint deletion | Receives admission eligibility, room, work progress. Sends reports to departments. Non-residents have narrower intake. Roommate detail and privacy need review. |
| Warden · WARDEN · /admin-dashboard | Overview, complaints, rooms, staff list/performance, residents, service monitor | Assign/reassign work, supervise status, respond to shared outages, manage eligible resident operations subject to capability. No formal admissions decision or general record deletion by baseline | Receives team work and SLA notices. Sends assignments/room changes. Floor/block scope is handler-dependent. No automatic vault or Security desk. |
| Head Warden · HEADWARDEN · /headwarden-dashboard | Shared Warden modules plus admissions, resident CSV, term and performance oversight | Admission decisions, imports, work assignments and permitted resident moves. Senior Security desk. Read high-impact approvals, no decision there | Admissions peer of In-charge. Receives admission and Security alerts. No automatic confidential-case access. |
| In-charge · INCHARGE · /incharge-dashboard | HOIDSS metrics, heatmap, signals, complaints, admissions and shared Warden route | Senior admissions and staff lifecycle, bulk resident operations, announcements and Security work. Governance operations gated to Main Admin remain restricted | Receives operational aggregates and escalations. Sends eligibility, staffing and publishing changes. Not a mandatory third approver. |
| Main Admin · MAIN_ADMIN · /main-admin-dashboard | Users, departments, categories, role matrix, grants, rooms, staff, safety desks, audit, exceptions, settings and approvals | Create/update users/departments, retire department/room, decide another admin’s request, provision access, reset credentials. Individual capability revocation and step-up matter | Receives monitoring and safety records. Configuration changes affect other sessions, queues and menus at different times. |
| Department staff · STAFF · /staff-dashboard | Assigned work, team queue, history, heatmap, profile and supervisor variant | Claim/start/complete eligible work. Supervisor adds colleague assignment. API also supports acceptance, delay, note and availability. No general staff-account administration | Reads primary/authorized team and assignee data. Updates same complaint seen by owner and managers. Department flags influence menu. |
| Wi-Fi · WIFI_INCHARGE · /wifi-dashboard | Network complaints, room map, detail/contact | Read Wi-Fi queue, change specialist status, document restoration. No connection provisioning found | Receives student Internet complaints. Sends specialist status to same complaint, owner and scoped map. Roles/capabilities and legacy category tests both matter. |
| Security · SECURITY or clearance · /security-dashboard | Incident register, severity, location, notes and status | Create officer incident, record note, set incident status. No gate pass, entry/exit ledger or student report conversion found | Senior roles have desk access. STAFF list narrows by assigned/unassigned. Report broadcasts to senior authorities. |
| Anti-Ragging · ANTI_RAGGING or clearance · /anti-ragging-dashboard | Confidential case list, investigation notes, actions and status. Admin detail adds officer/evidence/export | Create and update standalone case. API can convert a source complaint. Vault access has a distinct revocation rule. No public case deletion | Receives confidential intake by a separate source-record path. Student ownership allows own complaint, not vault entry. |

Route and permission evidence: [App.jsx L125](frontend-react/src/App.jsx#L125), [clearance.js](frontend-react/src/lib/clearance.js), [accessPolicy.js L33](backend/services/accessPolicy.js#L33), [auth.js L103](backend/middleware/auth.js#L103), [User.js](backend/models/User.js). Additional interfaces include the public Register and student OTP screens, /no-access, Main Admin step-up and audit panels, shared room and resident drawers, and admissions embedded in two senior portals. Aliases redirect to canonical portals. Supervisor is a User flag, acting official is a time-bounded delegation, and an approved external resident or institutional non-resident is a Student eligibility variant. Staff designations are descriptive. None adds another built-in role to the count.

## 4. Department and Module Inventory

| Seeded department / template | Request or record | Where it is handled |
| --- | --- | --- |
| Plumbing / PLUMBER | Leaks, taps, water supply | Shared StaffWork and Warden operations. Qualifying room reports can propose a WATER incident. |
| Electrical / ELECTRICIAN | Lights, fans, sockets, electricity | Shared work queue. Qualifying outages can become ELECTRICITY incidents. Existing Electrical differs from the proposed new Electrical Maintenance code. |
| Workshop / WORKSHOP | Furniture, beds, doors, carpentry | Category routing into shared staff queue, progress, history. |
| Cleaning / CLEANING | Room, corridor and washroom issues | Shared staff dispatch, workload and configured acknowledgement rules. |
| Wi-Fi / WIFI | Internet repair | Dedicated specialist queue and room map using known category keys. Template metadata also names network_monitor/router_map. |
| Security / SECURITY | Complaint or independently created officer incident | SecurityIncident desk and separate general Complaint path. |
| Anti-Ragging / ANTI_RAGGING | Confidential complaint or official case | Restricted intake and separately cleared vault. Mandatory confidential flag on system department. |
| Custom / default GENERAL_STAFF | Admin-defined categories, workload, calendar, forms, scope and recipients | Existing StaffLayout renders recognized module keys. A template/instance row has no automatic route generator. |

Bootstrap’s seven departments get default instance IDs, associated category rows and template defaults on insertion. Staff without an explicit department can receive General Maintenance display metadata. Inventory of actual active departments requires a later database read. [bootstrapService.js L9](backend/services/bootstrapService.js#L9) · [departmentStaffController.js L45](backend/controllers/departmentStaffController.js#L45) · [StaffLayout.jsx L25](frontend-react/src/pages/staff/StaffLayout.jsx#L25)

<a id="role-pairs"></a>

## 5. Complete Role-to-Role Interaction Matrix

One row per unordered pair, classified by its principal baseline relationship. Direction, evidence and expected state are given by the workflow IDs. “No baseline interaction” means no legitimate operational exchange identified for that pair in its ordinary roles. Separately granted authority changes the acting capacity of that user.

| Role A | Role B | Class | Workflows | Exchange and expected visibility |
| --- | --- | --- | --- | --- |
| Student | Warden | Direct | [C01](#c01), [C03](#c03), [C04](#c04), [C07](#c07), [R02](#r02) | Student supplies room and issue. Warden selects a technician and inspects open work. Owner reads updated assignment and later resolution. |
| Student | Head Warden | Approval or supervision | [A06](#a06), [A07](#a07), [A08](#a08), [C11](#c11) | Admissions decision changes eligibility. Head Warden also supervises overdue work, without a separate student escalation form. |
| Student | In-charge | Approval or supervision | [A07](#a07), [A08](#a08), [G12](#g12) | In-charge can decide roster eligibility and monitor complaints. The student learns eligibility through access, not an explicit approval inbox. |
| Student | Main Admin | Approval or supervision | [G01](#g01), [R02](#r02), [D05](#d05), [S03](#s03) | Account status, room and intake policy affect the student. Confidential case review requires the vault boundary. |
| Student | Staff | Direct | [C01](#c01), [C04](#c04), [C06](#c06), [C07](#c07) | Technician accepts or completes assigned work. Reporter confirms or disputes the same complaint. |
| Student | Wi-Fi | Direct | [C09](#c09) | Internet issue enters the specialist queue. Specialist records progress and resolution on the owner’s complaint. |
| Student | Security | Complaint routing | [S01](#s01) | Student submits through the ordinary complaint queue and tracks the complaint status. |
| Student | Anti-Ragging | Direct | [S03](#s03), [S04](#s04) | Confidential intake and a source-to-case API exist. The reporting student’s complaint timeline and the official investigation timeline are separate. |
| Warden | Head Warden | Read-only visibility | [C03](#c03), [C11](#c11), [G12](#g12) | Both can inspect eligible operational records and escalation alerts. No compulsory sign-off by Head Warden on a Warden assignment. |
| Warden | In-charge | Read-only visibility | [C10](#c10), [C11](#c11), [G12](#g12) | Warden work and outages contribute to In-charge analytics and exceptional cases. Operational and analytical views use different filters. |
| Warden | Main Admin | Approval or supervision | [C04](#c04), [D03](#d03), [G01](#g01), [G04](#g04) | Main Admin configures Warden account and authority and monitors work. A Warden may act within separately granted operations. |
| Warden | Staff | Approval or supervision | [C04](#c04), [C05](#c05), [C06](#c06), [C11](#c11) | Warden assigns and supervises work. Technician’s times, notes and completion return to the work record. |
| Warden | Wi-Fi | Requires clarification | [C03](#c03), [C09](#c09) | Ordinary Warden filters exclude Wi-Fi work. Whether the Warden needs any specialist monitoring or contact data remains open. |
| Warden | Security | Automatic alert | [S01](#s01), [S02](#s02) | Submission alerts Wardens. Officers may independently escalate desk incidents. |
| Warden | Anti-Ragging | No baseline interaction | [S03](#s03), [G04](#g04) | No baseline vault relationship. A separately cleared Warden acts as a cleared case operator. |
| Head Warden | In-charge | Approval or supervision | [A06](#a06), [A07](#a07), [A08](#a08), [G12](#g12) | Parallel admissions authority and a shared admission notification audience. Either can make an eligible decision. |
| Head Warden | Main Admin | Approval or supervision | [G03](#g03), [G04](#g04), [R05](#r05) | Main Admin controls role grants and topology. Head Warden consumes resident and room changes and manages admissions. |
| Head Warden | Staff | Approval or supervision | [C04](#c04), [C11](#c11), [G12](#g12) | Shared Warden operations permit assignment. Performance views and SLA exceptions report on departmental work. |
| Head Warden | Wi-Fi | Requires clarification | [C09](#c09), [G12](#g12) | No automatic specialist queue access through the Head Warden route. The desired level of aggregate oversight is open. |
| Head Warden | Security | Approval or supervision | [S02](#s02) | Automatic Security desk entry and report notification support senior review and incident updates. |
| Head Warden | Anti-Ragging | No baseline interaction | [S03](#s03), [G04](#g04) | Baseline senior status grants no official case access. |
| In-charge | Main Admin | Approval or supervision | [G01](#g01), [G06](#g06), [G08](#g08), [G12](#g12) | Administrative policy and department staffing feed In-charge operations. Senior management can inspect approval records but cannot decide them as In-charge. |
| In-charge | Staff | Approval or supervision | [C04](#c04), [G06](#g06), [G07](#g07), [G12](#g12) | In-charge can administer personnel and review workload. Individual operations also require their named capability. |
| In-charge | Wi-Fi | Read-only visibility | [G06](#g06), [G12](#g12), [C09](#c09) | Specialist staffing and institutional reporting create oversight. Specialist desk eligibility is evaluated independently. |
| In-charge | Security | Approval or supervision | [S02](#s02) | In-charge receives report alert and can review/update desk incidents under the senior role. |
| In-charge | Anti-Ragging | No baseline interaction | [S03](#s03), [G04](#g04) | No case visibility follows from senior analytics. A personal clearance changes the operator’s authority. |
| Main Admin | Staff | Approval or supervision | [D03](#d03), [G04](#g04), [G06](#g06), [G07](#g07) | Administrator controls membership, supervisor, availability and account lifecycle. Staff consume their current team queue. |
| Main Admin | Wi-Fi | Approval or supervision | [C09](#c09), [D02](#d02), [G04](#g04) | Admin can enter specialist portal and manage network department, members and policy. |
| Main Admin | Security | Approval or supervision | [S02](#s02), [G04](#g04) | Admin administers access, receives senior alerts and can open the operational desk. |
| Main Admin | Anti-Ragging | Approval or supervision | [S03](#s03), [S04](#s04), [S05](#s05), [G04](#g04) | Administrator has default vault eligibility subject to explicit revocation. Case oversight includes officer assignment and export. |
| Staff | Wi-Fi | Indirect | [C05](#c05), [D04](#d04), [G07](#g07) | A supervisor or management can transfer work or a person. No general technician-to-network chat or provisioning contract. |
| Staff | Security | No baseline interaction | [S02](#s02), [G04](#g04) | Ordinary maintenance work has no required exchange with desk incidents. Cleared staff can separately operate that desk. |
| Staff | Anti-Ragging | No baseline interaction | [S03](#s03), [G04](#g04) | Ordinary staff work conveys no right to confidential complaints. A cleared investigator has a separate responsibility. |
| Wi-Fi | Security | No baseline interaction | [C09](#c09), [S02](#s02) | Network ticket and desk incident use independent queues. |
| Wi-Fi | Anti-Ragging | No baseline interaction | [C09](#c09), [S03](#s03) | Network specialist has no routine role in a confidential investigation. |
| Security | Anti-Ragging | Requires clarification | [S02](#s02), [S03](#s03), [S04](#s04) | Both can record incidents independently. A referral between desks would require an explicit disclosure and ownership rule. |

**Same-role and dynamic combinations.** Student ↔ Student shares only eligible room issues (C02/C03). Staff ↔ Staff claim/reassign and hand over work (C04/C06/G07). Warden ↔ Warden and senior peers share scoped queues (C03/C11). Wi-Fi ↔ Wi-Fi shares C09. Security ↔ Security shares S02. Cleared investigator ↔ investigator shares S04–S06. Main Admin ↔ Main Admin is explicit dual control (G08). For custom role × each of the nine roles, evaluate the custom role’s selected portal, non-delegable gates and actual resource scope, then use the corresponding row above. A custom role with no portal has no dashboard handoff. Department × department is indexed in §8. Clearance or supervisor status is evaluated on both users before applying any pair. [accessPolicy.js](backend/services/accessPolicy.js) · [departmentStaffController.js L419](backend/controllers/departmentStaffController.js#L419) · [mainAdminController.js L5072](backend/controllers/mainAdminController.js#L5072)

<a id="catalogue"></a>

## 6. Detailed Workflow Catalogue

Each ID names a business outcome. Read its steps left to right. The screen references below identify UI evidence. §11 expands every operation into method, route, authorization, controller and business logic. §10 and §12 give the database collections, relationships and affected readers. The final state is the acceptance criterion. The classification and edge describe what current source actually supports.

<a id="a01"></a>

### A01 · Staff sign-in, refresh and sign-out

**PARTIALLY IMPLEMENTED · P1**  
Personnel → own portal

- **Preconditions.** Active account with a supported role or portal capability.
- **Sequence.** Sign in, resolve home from the returned identity, refresh the session, then sign out.
- **Data and completion.** Refresh hash and expiry belong to the account. The client clears its session and returns to login. Models: `User`.
- **Recipient update.** REST identity and session storage.
- **Boundary or failure.** A second device shares the account-level refresh state. Logout-all is an API-only variant.
- **Trace.** [AuthProvider.jsx](frontend-react/src/context/AuthProvider.jsx), [api.js](frontend-react/src/services/api.js) → [authController.js L19](backend/controllers/authController.js#L19). Full operation and permission index in §11.

<a id="a02"></a>

### A02 · Student eligibility and OTP registration

**IMPLEMENTED · P0**  
Admissions → Student

- **Preconditions.** Approved unexpired resident, or eligible institutional non-resident.
- **Sequence.** Submit email, verify one-time code, link or create student, complete any required resident profile.
- **Data and completion.** Registered resident links to roster and converts the room reservation. Eligible non-resident gets limited access. Models: `OTP`, `StudentRoster`, `User`, `RoomOccupancy`.
- **Recipient update.** Email OTP and authenticated student identity.
- **Boundary or failure.** Expired admission, rejected or revoked roster, reused code and last-bed conversion have different outcomes.
- **Trace.** [Login.jsx](frontend-react/src/pages/Login.jsx) → [otpController.js L177](backend/controllers/otpController.js#L177). Full operation and permission index in §11.

<a id="a03"></a>

### A03 · Student profile, room edits and language

**PARTIALLY IMPLEMENTED · P0**  
Student → Residents / student shell

- **Preconditions.** Authenticated student with an existing profile.
- **Sequence.** Edit permitted personal details, save, revisit student profile and resident directory. Exercise language persistence separately.
- **Data and completion.** Profile fields reflect accepted changes. A moved occupant should appear once in the new room with a consistent roster. Models: `User`, `StudentRoster`, `RoomOccupancy`, `ResidentAuditLog`.
- **Recipient update.** Identity refetch or new login. StudentRoom reads its room from auth context.
- **Boundary or failure.** Empty-room branch and self-initiated transfer need reconciliation with the allocation policy.
- **Trace.** [StudentProfile.jsx](frontend-react/src/pages/student/StudentProfile.jsx), [StudentRoom.jsx](frontend-react/src/pages/student/StudentRoom.jsx) → [otpController.js L569](backend/controllers/otpController.js#L569), [userController.js L3](backend/controllers/userController.js#L3). Full operation and permission index in §11.

<a id="a04"></a>

### A04 · Privileged identity challenge

**IMPLEMENTED · P0**  
Main Admin → same admin

- **Preconditions.** A signed-in Main Admin encounters a step-up protected command.
- **Sequence.** Request code, verify, retry original authorized command.
- **Data and completion.** A recent step-up timestamp authorizes the time-limited retry. Invalid code leaves the command unapplied. Models: `OTP`, `User`.
- **Recipient update.** Email and StepUpDialog via the Axios interceptor.
- **Boundary or failure.** Expired challenge, repeat submit, or an unrelated account must not authorize the change.
- **Trace.** [StepUpDialog.jsx](frontend-react/src/components/admin/StepUpDialog.jsx) → [otpController.js L663](backend/controllers/otpController.js#L663). Full operation and permission index in §11.

<a id="a05"></a>

### A05 · Public account registration

**PARTIALLY IMPLEMENTED · P2**  
Public applicant → administration

- **Preconditions.** Open registration page.
- **Sequence.** Submit the registration form and inspect the advertised onboarding alternative.
- **Data and completion.** Server refuses public account creation. Staff require provisioning and students use OTP. Models: `User`.
- **Recipient update.** HTTP rejection displayed by form.
- **Boundary or failure.** A visible form advertises an unavailable onboarding path.
- **Trace.** [AuthProvider.jsx](frontend-react/src/context/AuthProvider.jsx) → [authController.js L12](backend/controllers/authController.js#L12). Full operation and permission index in §11.

<a id="a06"></a>

### A06 · Roster preview, import and manual admission

**PARTIALLY IMPLEMENTED · P0**  
Head Warden / In-charge / Main Admin → admissions peers

- **Preconditions.** Admissions authority and a workbook or manual student identity.
- **Sequence.** Select sheet and mappings, preview rows, resolve conflicts, commit selected rows or add/edit one student, reload roster and batch.
- **Data and completion.** Committed rows carry admission state and room allocation or reservation where applicable. Preview produces no roster write. Models: `StudentRoster`, `AdmissionImportBatch`, `User`, `RoomOccupancy`, `AuditLog`.
- **Recipient update.** Admission-admin notification for selected writes and REST reload.
- **Boundary or failure.** Duplicate email/PRN, partial commit, already-registered student and simultaneous room assignment.
- **Trace.** [StudentAdmissionModule.jsx](frontend-react/src/components/admissions/StudentAdmissionModule.jsx) → [admissionController.js L10](backend/controllers/admissionController.js#L10). Full operation and permission index in §11.

<a id="a07"></a>

### A07 · Admission approval and rejection

**IMPLEMENTED · P0**  
Admissions authority → Student / admissions peers

**Owner rule.** Head Warden handles admission after fees have been paid outside HMS, and permits roommate selection for returning students. Annual room changes follow hostel rules.

- **Preconditions.** Pending roster record and a valid room where required.
- **Sequence.** Review record, approve or reject selected IDs, read decision, evaluate student eligibility on next OTP request.
- **Data and completion.** Admission status and actor/reason recorded. Approved resident is eligible subject to dates and capacity. Models: `StudentRoster`, `RoomOccupancy`, `User`, `AuditLog`, `Notification`.
- **Recipient update.** ADMISSION_ADMINS persistent notifications. OTP eligibility is a separate read.
- **Boundary or failure.** Mixed valid and invalid IDs in a batch require per-row reconciliation.
- **Trace.** [StudentAdmissionModule.jsx](frontend-react/src/components/admissions/StudentAdmissionModule.jsx) → [admissionController.js L276](backend/controllers/admissionController.js#L276). Full operation and permission index in §11.

<a id="a08"></a>

### A08 · Revoke and restore hostel eligibility

**PARTIALLY IMPLEMENTED · P0**  
Admissions authority → Student / residents

- **Preconditions.** Existing roster identity and, separately, an already registered student session.
- **Sequence.** Revoke with reason, inspect access and bed, restore eligibility and evaluate fresh identity.
- **Data and completion.** Revocation is visible on roster. Restoration must reconcile the linked student, dates and room capacity. Models: `StudentRoster`, `User`, `RoomOccupancy`, `AuditLog`, `Notification`.
- **Recipient update.** Admission bell, access checks and session eviction where invoked.
- **Boundary or failure.** An active session and an occupied former bed complicate restoration.
- **Trace.** [StudentAdmissionModule.jsx](frontend-react/src/components/admissions/StudentAdmissionModule.jsx) → [admissionController.js L351](backend/controllers/admissionController.js#L351). Full operation and permission index in §11.

<a id="a09"></a>

### A09 · Admissions history, export and record removal

**PARTIALLY IMPLEMENTED · P1**  
Admissions authority → authorized reviewer

- **Preconditions.** Existing filtered roster, batch and removable record.
- **Sequence.** Read paged records, inspect batch and history, export filtered set, compare removal eligibility.
- **Data and completion.** Read/export reflects the selected population. Removal service rejects protected records and logs permitted removal. Models: `StudentRoster`, `AdmissionImportBatch`, `AuditLog`, `Notification`.
- **Recipient update.** File download, REST history and admission notification on removal.
- **Boundary or failure.** API removal has limited UI evidence. Export identifiers and filters need audience checks.
- **Trace.** [StudentAdmissionModule.jsx](frontend-react/src/components/admissions/StudentAdmissionModule.jsx) → [admissionController.js L173](backend/controllers/admissionController.js#L173). Full operation and permission index in §11.

<a id="r01"></a>

### R01 · Resident directory, contact reveal and reports

**PARTIALLY IMPLEMENTED · P0**  
Resident administrator → resident oversight

- **Preconditions.** Resident authority and at least two residents with different rooms.
- **Sequence.** Search directory, open drawer, reveal or edit contacts, read complaint history, compare occupancy, reports and allowed export.
- **Data and completion.** Resident identity, room and scoped history agree. Reveal/edit leave accountability evidence where handled. Models: `User`, `StudentRoster`, `RoomOccupancy`, `ResidentAuditLog`, `Complaint`.
- **Recipient update.** HTTP detail, report, downloadable CSV and local refresh.
- **Boundary or failure.** Contact projections, direct reads, floors and export audiences differ across routes.
- **Trace.** [InchargeDashboard.jsx](frontend-react/src/pages/InchargeDashboard.jsx), [ResidentOccupancy.jsx](frontend-react/src/components/residents/ResidentOccupancy.jsx), [ResidentReports.jsx](frontend-react/src/components/residents/ResidentReports.jsx), [ResidentDirectory.jsx](frontend-react/src/components/residents/ResidentDirectory.jsx), [ResidentDetailDrawer.jsx](frontend-react/src/components/residents/ResidentDetailDrawer.jsx) → [residentController.js L653](backend/controllers/residentController.js#L653), [userController.js L14](backend/controllers/userController.js#L14). Full operation and permission index in §11.

<a id="r02"></a>

### R02 · Allocate or transfer an occupied bed

**PARTIALLY IMPLEMENTED · P0**  
Warden / authorized manager → Student / residents

- **Preconditions.** Valid available destination with capacity and an eligible student.
- **Sequence.** Select resident and destination, transfer, reread both rooms and student identity. Compare legacy allocation entry.
- **Data and completion.** Exactly one current bed per student. Old/new counters, reservation, student location and legacy room consumers must agree. Models: `HostelRoom`, `RoomOccupancy`, `User`, `StudentRoster`, `Room`, `ResidentAuditLog`.
- **Recipient update.** Directory refetch, inventory cache, next identity fetch for student.
- **Boundary or failure.** Concurrent final-bed allocation, legacy room document lag and standalone compensation.
- **Trace.** [ResidentDetailDrawer.jsx](frontend-react/src/components/residents/ResidentDetailDrawer.jsx), [useRoomInventory.js](frontend-react/src/hooks/useRoomInventory.js) → [residentController.js L534](backend/controllers/residentController.js#L534), [roomRoutes.js L11](backend/routes/roomRoutes.js#L11). Full operation and permission index in §11.

<a id="r03"></a>

### R03 · Checkout, reversal and term turnover

**PARTIALLY IMPLEMENTED · P0**  
Resident administration → Student / admissions

- **Preconditions.** Active resident or previously checked-out resident and an authorized operator.
- **Sequence.** Preview seasonal changes before applying. Check out or reverse one checkout and inspect eligibility and bed.
- **Data and completion.** Checkout vacates occupancy and updates student status. Reversal can only restore a valid available place. Models: `User`, `StudentRoster`, `RoomOccupancy`, `ResidentAuditLog`.
- **Recipient update.** REST directory, status on next auth, socket eviction on selected operations.
- **Boundary or failure.** Bulk/reversal API coverage exceeds visible controls. Returning to a full room must not create an extra occupant.
- **Trace.** [ResidentDetailDrawer.jsx](frontend-react/src/components/residents/ResidentDetailDrawer.jsx) → [residentController.js L1457](backend/controllers/residentController.js#L1457). Full operation and permission index in §11.

<a id="r04"></a>

### R04 · Resident spreadsheet changes

**PARTIALLY IMPLEMENTED · P1**  
Senior resident admin → residents / room desk

- **Preconditions.** Senior CSV authority and an existing roster of residents.
- **Sequence.** Download template, preview rows, confirm eligible changes, compare directory and occupancy.
- **Data and completion.** Each accepted change is attributable to an input row. Rejected and duplicate rows do not consume an extra bed. Models: `User`, `RoomOccupancy`, `ResidentAuditLog`, `StudentRoster`.
- **Recipient update.** REST directory and import results.
- **Boundary or failure.** Roster import and resident import use different services and may produce different room views.
- **Trace.** [ResidentImport.jsx](frontend-react/src/components/residents/ResidentImport.jsx) → [residentController.js L964](backend/controllers/residentController.js#L964). Full operation and permission index in §11.

<a id="r05"></a>

### R05 · Room layout, capacity, blocks and retirement

**PARTIALLY IMPLEMENTED · P0**  
Main Admin → wardens / staff / residents

- **Preconditions.** Layout permission, valid room and occupancy below proposed usable capacity.
- **Sequence.** Add or edit room, apply or release maintenance block, retire an eligible room, refresh map and allocation picker.
- **Data and completion.** Room status, configured capacity and block dates drive availability. Retirement preserves historical identity. Models: `HostelRoom`, `RoomOccupancy`, `AuditLog`.
- **Recipient update.** Topology cache, inventory hook and periodic cache refresh.
- **Boundary or failure.** Cross-process caches and fixed totals can lag. Block expiry and occupied retirement need separate checks.
- **Trace.** [RoomsLayoutManager.jsx](frontend-react/src/components/admin/RoomsLayoutManager.jsx), [useRoomInventory.js](frontend-react/src/hooks/useRoomInventory.js) → [inchargeDashboardController.js L1018](backend/controllers/inchargeDashboardController.js#L1018), [topologyController.js L17](backend/controllers/topologyController.js#L17), [roomRoutes.js L11](backend/routes/roomRoutes.js#L11). Full operation and permission index in §11.

<a id="c01"></a>

### C01 · Submit and route ordinary maintenance work

**PARTIALLY IMPLEMENTED · P0**  
Student → department / Warden / Head Warden / In-charge

- **Preconditions.** Resident with eligible room and an active routable category.
- **Sequence.** Select department and category, attach optional media, submit, route by policy, inspect owner list and receiving queue.
- **Data and completion.** One complaint holds student, room, department, lifecycle, assignee or unassigned reason, time limits and submission history. Models: `Complaint`, `Department`, `ComplaintCategory`, `User`, `ComplaintEvent`, `AuditLog`, `Notification`.
- **Recipient update.** Complaint created event, role notices and queue REST queries.
- **Boundary or failure.** Routing errors are caught after complaint creation. A successful receipt can leave no actionable staff assignment.
- **Trace.** [StudentComplaints.jsx](frontend-react/src/pages/student/StudentComplaints.jsx), [DepartmentDetailModal.jsx](frontend-react/src/components/admin/DepartmentDetailModal.jsx), [QuickServiceReporter.jsx](frontend-react/src/components/hms/QuickServiceReporter.jsx), [StudentHome.jsx](frontend-react/src/pages/student/StudentHome.jsx), [StudentRoom.jsx](frontend-react/src/pages/student/StudentRoom.jsx) → [complaintController.js L2356](backend/controllers/complaintController.js#L2356), [departmentStaffController.js L45](backend/controllers/departmentStaffController.js#L45). Full operation and permission index in §11.

<a id="c02"></a>

### C02 · Quick service report, duplicate and roommate linkage

**PARTIALLY IMPLEMENTED · P0**  
Student ↔ roommate / Warden

- **Preconditions.** Two residents in the same room with an open service issue.
- **Sequence.** Check existing issue, submit or link a related report, retry the same submission key and inspect both histories.
- **Data and completion.** Same-user retry resolves to one complaint. A deliberate related report keeps its own identity and parent relationship. Models: `Complaint`, `ComplaintEvent`, `Incident`.
- **Recipient update.** Owner REST list and created event.
- **Boundary or failure.** Lost response, parallel duplicate checks, private contact projections and cross-room parent linkage.
- **Trace.** [QuickServiceReporter.jsx](frontend-react/src/components/hms/QuickServiceReporter.jsx), [StudentComplaints.jsx](frontend-react/src/pages/student/StudentComplaints.jsx), [StudentHome.jsx](frontend-react/src/pages/student/StudentHome.jsx), [StudentRoom.jsx](frontend-react/src/pages/student/StudentRoom.jsx), [ComplaintDetailModal.jsx](frontend-react/src/components/admin/ComplaintDetailModal.jsx) → [complaintController.js L1980](backend/controllers/complaintController.js#L1980). Full operation and permission index in §11.

<a id="c03"></a>

### C03 · Queue, detail, timeline and scoped service maps

**PARTIALLY IMPLEMENTED · P0**  
Student / Staff / Wi-Fi / management → authorized viewers

- **Preconditions.** Cases across two rooms, departments and confidentiality levels.
- **Sequence.** Open owner queue, work history, service heatmap and allowed detail, compare visible fields and counts by identity.
- **Data and completion.** Read paths should agree on who can see the record, which contact fields appear, and what history is visible. Models: `Complaint`, `User`, `Department`, `ComplaintEvent`, `Incident`.
- **Recipient update.** REST, scoped complaint events and page-specific refetch.
- **Boundary or failure.** Roommate detail returns broader identity fields than owner list. Totals, archive flags and first-page limits can disagree.
- **Trace.** [WardenOverview.jsx](frontend-react/src/pages/warden/WardenOverview.jsx), [StudentComplaints.jsx](frontend-react/src/pages/student/StudentComplaints.jsx), [StudentHome.jsx](frontend-react/src/pages/student/StudentHome.jsx), [StudentRoom.jsx](frontend-react/src/pages/student/StudentRoom.jsx), [WifiInchargeDashboard.jsx](frontend-react/src/pages/wifi/WifiInchargeDashboard.jsx) → [complaintController.js L950](backend/controllers/complaintController.js#L950), [departmentStaffController.js L523](backend/controllers/departmentStaffController.js#L523), [serviceController.js L23](backend/controllers/serviceController.js#L23). Full operation and permission index in §11.

<a id="c04"></a>

### C04 · Claim, assign and reassign a technician

**PARTIALLY IMPLEMENTED · P0**  
Warden / supervisor / technician → assignee / Student

- **Preconditions.** Open work, eligible active assignee, correct departmental scope.
- **Sequence.** Claim unassigned work or select a colleague, then reassign with reason and reread both staff queues.
- **Data and completion.** One assignedTo, assignment timestamp, lifecycle and history. Prior owner loses active work. Models: `Complaint`, `User`, `Department`, `ComplaintEvent`, `Notification`.
- **Recipient update.** Assignment/status events and selected persistent notices.
- **Boundary or failure.** Two simultaneous claims, transfer during completion, inactive or wrong-department colleague.
- **Trace.** [WardenComplaints.jsx](frontend-react/src/pages/warden/WardenComplaints.jsx), [ComplaintDetailModal.jsx](frontend-react/src/components/admin/ComplaintDetailModal.jsx), [StaffWork.jsx](frontend-react/src/pages/staff/StaffWork.jsx) → [complaintController.js L1316](backend/controllers/complaintController.js#L1316), [departmentStaffController.js L243](backend/controllers/departmentStaffController.js#L243). Full operation and permission index in §11.

<a id="c05"></a>

### C05 · Change department, priority or administrative note

**PARTIALLY IMPLEMENTED · P0**  
Management / supervisor → source and destination teams

- **Preconditions.** An open scoped complaint and an authorized supervisor or manager.
- **Sequence.** Move to another team, change urgency or add an administrative note, inspect old/new queues and student-visible fields.
- **Data and completion.** Department/priority and history reflect accepted action, old ownership is reconciled, private notes follow intended visibility. Models: `Complaint`, `Department`, `ComplaintEvent`, `AuditLog`.
- **Recipient update.** Selected status events and REST detail.
- **Boundary or failure.** Destination existence and active readiness are different checks. New department and old assignee must not conflict.
- **Trace.** [ComplaintDetailModal.jsx](frontend-react/src/components/admin/ComplaintDetailModal.jsx) → [complaintController.js L2388](backend/controllers/complaintController.js#L2388). Full operation and permission index in §11.

<a id="c06"></a>

### C06 · Accept, start, document delay and complete work

**PARTIALLY IMPLEMENTED · P0**  
Assigned technician → Student / supervisor / Warden

- **Preconditions.** Assigned open job and applicable category evidence rules.
- **Sequence.** Accept or start, document note or delay, submit completion evidence, reopen student detail.
- **Data and completion.** Assigned job records timestamps, progress, resolution and transition history. Staff completion awaits student confirmation. Models: `Complaint`, `ComplaintEvent`, `User`, `ComplaintCategory`.
- **Recipient update.** Department completion sends the owner a persistent confirmation notice, and completion and progress emit complaint status hints. Work notes require reread.
- **Boundary or failure.** Generic update and staff completion apply different evidence and transition checks. Several API actions lack staff controls.
- **Trace.** [StaffWork.jsx](frontend-react/src/pages/staff/StaffWork.jsx) → [departmentStaffController.js L600](backend/controllers/departmentStaffController.js#L600), [complaintController.js L1062](backend/controllers/complaintController.js#L1062). Full operation and permission index in §11.

<a id="c07"></a>

### C07 · Student confirms or disputes a resolution

**PARTIALLY IMPLEMENTED · P0**  
Reporting student → Staff / management

- **Preconditions.** The owner has a resolved issue eligible for feedback.
- **Sequence.** Submit satisfaction or reason and optional evidence, reread owner detail, staff work queue and history.
- **Data and completion.** Satisfied sets CONFIRMED. Unsatisfied records feedback and REOPENED. Related timestamps and actor identify the response. Models: `Complaint`, `ComplaintEvent`, `AuditLog`.
- **Recipient update.** Complaint status event and REST owner list.
- **Boundary or failure.** Feedback and explicit reopen enforce different limits. A roommate must not decide for the original complainant.
- **Trace.** [StudentComplaints.jsx](frontend-react/src/pages/student/StudentComplaints.jsx) → [complaintController.js L1582](backend/controllers/complaintController.js#L1582). Full operation and permission index in §11.

<a id="c08"></a>

### C08 · Administrative closure, auto-close and retention

**PARTIALLY IMPLEMENTED · P1**  
Management / scheduler → Student / oversight

**Owner rule.** An unanswered repair stays pending. Remind the student on their dashboard. The existing scheduled auto-close is a mismatch.

- **Preconditions.** Awaiting confirmation or a resolved record meeting retention policy.
- **Sequence.** Close with authority and reason, or reach the configured auto-close interval. Later archive eligible history and query archived views.
- **Data and completion.** Closure state and archive flag preserve record identity. Ordinary delete is disabled. Models: `Complaint`, `ComplaintCategory`, `ComplaintEvent`, `AuditLog`.
- **Recipient update.** Administrative close emits a status event. Scheduled work requires reread.
- **Boundary or failure.** Auto-close and archive lack equivalent event/history coverage and stale pages can show old status.
- **Trace.** [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx) → [complaintController.js L1551](backend/controllers/complaintController.js#L1551), [mainAdminController.js L4723](backend/controllers/mainAdminController.js#L4723). Full operation and permission index in §11.

<a id="c09"></a>

### C09 · Wi-Fi repair, contact and service restoration

**PARTIALLY IMPLEMENTED · P0**  
Student ↔ Wi-Fi In-charge / Main Admin

- **Preconditions.** Recognized Wi-Fi complaint and Wi-Fi portal authority.
- **Sequence.** Load queue and map, inspect allowed contact, move issue to In Progress then Resolved, reread student detail.
- **Data and completion.** Same complaint records work start, resolution note, resolvedAt and lifecycle RESOLVED. Models: `Complaint`, `ComplaintEvent`, `User`, `RoomOccupancy`.
- **Recipient update.** Wi-Fi role bell, complaint status and service-map event.
- **Boundary or failure.** Dynamic network categories and legacy Internet labels need parity. Field visibility differs for specialist and management.
- **Trace.** [WifiInchargeDashboard.jsx](frontend-react/src/pages/wifi/WifiInchargeDashboard.jsx), [RoomDetailDrawer.jsx](frontend-react/src/components/hms/RoomDetailDrawer.jsx), [StaffHeatmap.jsx](frontend-react/src/pages/staff/StaffHeatmap.jsx), [WardenRooms.jsx](frontend-react/src/pages/warden/WardenRooms.jsx), [WardenServiceMonitor.jsx](frontend-react/src/pages/warden/WardenServiceMonitor.jsx) → [complaintController.js L2089](backend/controllers/complaintController.js#L2089), [serviceController.js L23](backend/controllers/serviceController.js#L23). Full operation and permission index in §11.

<a id="c10"></a>

### C10 · Shared power or water outage

**PARTIALLY IMPLEMENTED · P0**  
Students → Warden / management → affected students

- **Preconditions.** Qualifying service reports from enough distinct rooms in the configured window, or management-created incident.
- **Sequence.** Group proposal, confirm or reject, assign/progress, unlink or resolve selected children, retain still-open cases.
- **Data and completion.** Parent list and each child incidentId, status, timestamps and histories should agree on restoration. Models: `Incident`, `Complaint`, `User`, `InstitutionalSettings`.
- **Recipient update.** Incident and service heatmap hints. Inspect child owner views separately.
- **Boundary or failure.** KEEP_OPEN can leave asymmetric links. Bulk resolution does not follow ordinary child lifecycle/history.
- **Trace.** [SharedIncidentModal.jsx](frontend-react/src/components/hms/SharedIncidentModal.jsx) → [incidentController.js L10](backend/controllers/incidentController.js#L10), [incidentRoutes.js L27](backend/routes/incidentRoutes.js#L27). Full operation and permission index in §11.

<a id="c11"></a>

### C11 · Acknowledgement, SLA escalation and exception response

**PARTIALLY IMPLEMENTED · P0**  
Scheduler / management → department / supervisor / oversight

- **Preconditions.** Unacknowledged or overdue work and a policy with timing and recipients.
- **Sequence.** Evaluate deadlines, flag overdue, apply configured escalation or fallback, acknowledge/snooze exception and rescan.
- **Data and completion.** Complaint flags, escalation entry, escalation level and exception disposition are independently traceable. Models: `Complaint`, `Department`, `EscalationEvent`, `ExceptionState`, `Notification`, `AuditLog`.
- **Recipient update.** Configured/direct or role notifications and operational reads.
- **Boundary or failure.** Repeat scan, business hours, confidential audience and simultaneous reassignment.
- **Trace.** [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx) → [complaintRoutes.js L92](backend/routes/complaintRoutes.js#L92), [complaintController.js L2580](backend/controllers/complaintController.js#L2580), [mainAdminController.js L3943](backend/controllers/mainAdminController.js#L3943). Full operation and permission index in §11.

<a id="c12"></a>

### C12 · Evidence access and retention

**PARTIALLY IMPLEMENTED · P0**  
Student / operator → permitted evidence reviewers

- **Preconditions.** Authorized complaint or case with an upload or stored evidence reference.
- **Sequence.** Submit evidence, read it as an authorized reviewer, compare reference ownership and orphan-cleanup eligibility.
- **Data and completion.** Valid references stay associated with their record and remain available while policy permits. Models: `Complaint`, `AntiRaggingCase`.
- **Recipient update.** Protected media HTTP read, no independent evidence inbox.
- **Boundary or failure.** Coverage differs for feedback, nested evidence, URL references and cleanup. Retaining metadata cannot establish file availability.
- **Trace.** [media-gallery.tsx](frontend-react/src/components/hms/media-gallery.tsx), [StudentComplaints.jsx](frontend-react/src/pages/student/StudentComplaints.jsx), [QuickServiceReporter.jsx](frontend-react/src/components/hms/QuickServiceReporter.jsx), [AntiRaggingDetailModal.jsx](frontend-react/src/components/admin/AntiRaggingDetailModal.jsx) → [complaintController.js L120](backend/controllers/complaintController.js#L120), [antiRaggingController.js L297](backend/controllers/antiRaggingController.js#L297), [mainAdminRoutes.js L179](backend/routes/mainAdminRoutes.js#L179). Full operation and permission index in §11.

<a id="s01"></a>

### S01 · Student Security complaint and automatic Warden alert

**Verified on the isolated replica set · P0**

All seven requested S01 scenarios and one additional department-flag case passed on a local replica set. [Restored S01 evidence](reports/end-to-end-testing/restored-s01/1798836082646/results.json).

The student submits a Security complaint. The complaint service stores it, attempts ordinary department routing and issues the Warden notification. The student follows the same complaint ID through assignment, resolution and feedback. A separate Security incident is optional. Earlier desk submissions retain their original tracking.

- **Trace.** [StudentComplaints.jsx](frontend-react/src/pages/student/StudentComplaints.jsx), [QuickServiceReporter.jsx](frontend-react/src/components/hms/QuickServiceReporter.jsx), [StudentHome.jsx](frontend-react/src/pages/student/StudentHome.jsx), [StudentRoom.jsx](frontend-react/src/pages/student/StudentRoom.jsx), [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx) → [complaintController.js L120](backend/controllers/complaintController.js#L120), [securityController.js L19](backend/controllers/securityController.js#L19). Full operation and permission index in §11.

<a id="s02"></a>

### S02 · Officer reports, updates and annotates an incident

**PARTIALLY IMPLEMENTED · P0**  
Security ↔ authorized Head Warden / In-charge / Main Admin

- **Preconditions.** Authorized desk identity with a synthetic incident and optional assignee.
- **Sequence.** Record title, severity and location, update status, append note, inspect a second authorized desk session.
- **Data and completion.** reportedBy, assignment, status, resolution summary, notes and embedded history carry incident facts. Models: `SecurityIncident`, `Notification`.
- **Recipient update.** Report notifies three senior roles. Create/status emit incident events. Notes refresh local list.
- **Boundary or failure.** List narrows STAFF to assigned/unassigned while mutation lookup uses ID. Missing note broadcast and first-page truncation.
- **Trace.** [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx), [SecurityDashboard.jsx](frontend-react/src/pages/security/SecurityDashboard.jsx) → [securityController.js L19](backend/controllers/securityController.js#L19). Full operation and permission index in §11.

<a id="s03"></a>

### S03 · Confidential student report reaches the case vault

**PARTIALLY IMPLEMENTED · P0**  
Student → Anti-Ragging clearance holder

**Owner rule.** Student Anti-Ragging reports require an identified student. Staff visibility defaults to Hostel In-charge and Main Admin. Main Admin configures access. The named reporter is distinct from a staff reader.

- **Preconditions.** Eligible resident or permitted non-resident and a confidential category.
- **Sequence.** Submit evidence, record restricted source report, convert it into an official case and compare source and vault progress.
- **Data and completion.** Complaint has a student owner and privacy flags. Conversion creates a separate case with sourceComplaintId and a reference. Models: `Complaint`, `AntiRaggingCase`, `SystemCounter`, `AuditLog`, `Notification`.
- **Recipient update.** Redacted role notice and scoped complaint event. No demonstrated vault conversion control.
- **Boundary or failure.** Standalone case creation accepts victimInfo.isAnonymous. The student Complaint schema and createComplaint payload do not persist the isAnonymous value later read by conversion. The stored reporter ID and copied victim fields make anonymous student-to-vault intake unsubstantiated.
- **Trace.** [StudentComplaints.jsx](frontend-react/src/pages/student/StudentComplaints.jsx), [QuickServiceReporter.jsx](frontend-react/src/components/hms/QuickServiceReporter.jsx), [StudentHome.jsx](frontend-react/src/pages/student/StudentHome.jsx), [StudentRoom.jsx](frontend-react/src/pages/student/StudentRoom.jsx), [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx) → [complaintController.js L120](backend/controllers/complaintController.js#L120), [antiRaggingController.js L43](backend/controllers/antiRaggingController.js#L43). Full operation and permission index in §11.

<a id="s04"></a>

### S04 · Case opening, investigation, notes and actions

**PARTIALLY IMPLEMENTED · P0**  
Cleared officer ↔ other authorized investigators / Main Admin

**Owner rule.** Desk access, investigation details and alerts must follow the owner-defined audience in §25. A dedicated Anti-Ragging role alone is insufficient under the reviewed default.

- **Preconditions.** Cleared operator with a case or sufficient standalone intake details.
- **Sequence.** Create case, record hearing/status, append dated notes and actions, reload the case and authorized list.
- **Data and completion.** Reference, victim representation, current state and investigator entries persist independently of any source complaint. Models: `AntiRaggingCase`, `SystemCounter`, `AuditLog`, `Notification`.
- **Recipient update.** Standalone opening notifies Main Admin. Local query invalidation, unmatched case socket listeners.
- **Boundary or failure.** Case list scope, case-detail scope and export scope require a single policy. Closing alone does not update student complaint.
- **Trace.** [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx), [AntiRaggingDashboard.jsx](frontend-react/src/pages/antiragging/AntiRaggingDashboard.jsx), [AntiRaggingDetailModal.jsx](frontend-react/src/components/admin/AntiRaggingDetailModal.jsx) → [antiRaggingController.js L43](backend/controllers/antiRaggingController.js#L43). Full operation and permission index in §11.

<a id="s05"></a>

### S05 · Assign confidential officer, attach evidence and export

**PARTIALLY IMPLEMENTED · P0**  
Main Admin / cleared case operator → assigned investigator / authorized reviewer

- **Preconditions.** Case exists, candidate officer and appropriate clearance.
- **Sequence.** Open admin detail, select officer, add evidence metadata, request report and compare stored access/audit entries.
- **Data and completion.** assignedOfficer and evidenceMedia are saved. Case access, assignment and server export have distinct audit actions. Models: `AntiRaggingCase`, `User`, `AuditLog`.
- **Recipient update.** Admin detail refetch. Browser print and server export are separate paths.
- **Boundary or failure.** A cleared staff list is narrower than some detail reads. Officer eligibility, print and export need the same disclosure policy.
- **Trace.** [AntiRaggingDetailModal.jsx](frontend-react/src/components/admin/AntiRaggingDetailModal.jsx) → [antiRaggingController.js L83](backend/controllers/antiRaggingController.js#L83). Full operation and permission index in §11.

<a id="d01"></a>

### D01 · Create a department and its default workspace

**PARTIALLY IMPLEMENTED · P0**  
Main Admin → department members / Student

- **Preconditions.** Unique name and uppercase code, non-conflicting category and permissible policy.
- **Sequence.** Create Electrical Maintenance with a distinct code and category, inspect admin detail and default instance, check intake metadata.
- **Data and completion.** One Department ObjectId, one code-derived workspace and requested category ownership. Optional supervisor link and audit cite new entity. Models: `Department`, `DashboardTemplate`, `DashboardInstance`, `ComplaintCategory`, `User`, `AuditLog`.
- **Recipient update.** Admin query refresh. Student and staff metadata require a new read.
- **Boundary or failure.** Category conflict is detected after supervisor and instance writes. Cleanup removes department only in that branch.
- **Trace.** [InchargeDashboard.jsx](frontend-react/src/pages/InchargeDashboard.jsx), [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx), [WardenLayout.jsx](frontend-react/src/pages/warden/WardenLayout.jsx), [ComplaintDetailModal.jsx](frontend-react/src/components/admin/ComplaintDetailModal.jsx), [DepartmentDetailModal.jsx](frontend-react/src/components/admin/DepartmentDetailModal.jsx) → [mainAdminController.js L73](backend/controllers/mainAdminController.js#L73). Full operation and permission index in §11.

<a id="d02"></a>

### D02 · Configure routing, forms, access labels and modules

**PARTIALLY IMPLEMENTED · P0**  
Main Admin → Student / supervisor / department staff

- **Preconditions.** A department and a uniquely owned category.
- **Sequence.** Edit flags, labels, workload, SLA, escalation chain, category fields and module selection, then read intake and staff navigation.
- **Data and completion.** Stored category configuration drives supported intake and deadline rules. Instance module edits and access metadata should match department. Models: `Department`, `ComplaintCategory`, `DashboardInstance`, `InstitutionalSettings`.
- **Recipient update.** REST and cached department info, global calendar for business hours.
- **Boundary or failure.** Some menu flags and permission names lack corresponding enforcement or a mounted page.
- **Trace.** [DepartmentDetailModal.jsx](frontend-react/src/components/admin/DepartmentDetailModal.jsx), [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx), [StudentComplaints.jsx](frontend-react/src/pages/student/StudentComplaints.jsx), [StaffLayout.jsx](frontend-react/src/pages/staff/StaffLayout.jsx), [StaffWork.jsx](frontend-react/src/pages/staff/StaffWork.jsx) → [mainAdminController.js L518](backend/controllers/mainAdminController.js#L518), [complaintController.js L2356](backend/controllers/complaintController.js#L2356), [departmentStaffController.js L45](backend/controllers/departmentStaffController.js#L45). Full operation and permission index in §11.

<a id="d03"></a>

### D03 · Assign, remove and supervise department members

**PARTIALLY IMPLEMENTED · P0**  
Main Admin → Staff / supervisor / department

- **Preconditions.** Active department, eligible staff and current supervisor if replacing one.
- **Sequence.** Assign staff, select supervisor, remove or transfer a member and compare both team records.
- **Data and completion.** User.departmentId, authorizedDepartments and isSupervisor agree with Department.supervisor and current colleagues. Models: `Department`, `User`, `Complaint`, `AuditLog`.
- **Recipient update.** REST membership on reload, socket membership on reconnect or eviction.
- **Boundary or failure.** Supervisor flag is also a broad route gate. Prior assignments and existing sockets require review after removal.
- **Trace.** [AddStaffModal.jsx](frontend-react/src/components/admin/AddStaffModal.jsx), [DepartmentDetailModal.jsx](frontend-react/src/components/admin/DepartmentDetailModal.jsx), [StaffLayout.jsx](frontend-react/src/pages/staff/StaffLayout.jsx), [StaffWork.jsx](frontend-react/src/pages/staff/StaffWork.jsx) → [mainAdminController.js L976](backend/controllers/mainAdminController.js#L976), [departmentStaffController.js L45](backend/controllers/departmentStaffController.js#L45). Full operation and permission index in §11.

<a id="d04"></a>

### D04 · Deactivate, reactivate or retire a department

**PARTIALLY IMPLEMENTED · P0**  
Main Admin → former and receiving departments / students

- **Preconditions.** Department with members, pending and completed work and active categories.
- **Sequence.** Inspect dependencies, toggle availability, reactivate subject to readiness, or retire with separate work and category plans.
- **Data and completion.** Retired row and history persist. Transfer clears assignee on moved cases. Account membership is not deleted. Models: `Department`, `Complaint`, `ComplaintCategory`, `DashboardInstance`, `User`, `AuditLog`.
- **Recipient update.** Student options and staff queues change on re-fetch. No general history purge.
- **Boundary or failure.** HOLD_UNASSIGNED has no clearing branch. Reactivation toggles category flags in bulk. Standard edit and creation follow different readiness paths.
- **Trace.** [DepartmentStatusConfirmDialog.jsx](frontend-react/src/components/admin/DepartmentStatusConfirmDialog.jsx) → [mainAdminController.js L753](backend/controllers/mainAdminController.js#L753). Full operation and permission index in §11.

<a id="d05"></a>

### D05 · Category-specific forms, evidence and auto-close policy

**PARTIALLY IMPLEMENTED · P0**  
Main Admin → Student / assignee

- **Preconditions.** Configured category with typed questions and workflow requirements.
- **Sequence.** Publish form, validate answers on intake, carry category policy into work, resolution and follow-up.
- **Data and completion.** Validated intake answers and workflow fields persist. After-photo, confirmation or reopen policy should apply consistently across close paths. Models: `ComplaintCategory`, `Complaint`, `Department`.
- **Recipient update.** Student fetches active categories. Department reads complaint on its next fetch.
- **Boundary or failure.** Direct staff completion and feedback do not enforce all rules of generic status or explicit reopen.
- **Trace.** [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx), [DepartmentDetailModal.jsx](frontend-react/src/components/admin/DepartmentDetailModal.jsx), [StudentComplaints.jsx](frontend-react/src/pages/student/StudentComplaints.jsx), [QuickServiceReporter.jsx](frontend-react/src/components/hms/QuickServiceReporter.jsx), [StaffWork.jsx](frontend-react/src/pages/staff/StaffWork.jsx) → [mainAdminController.js L1743](backend/controllers/mainAdminController.js#L1743), [complaintController.js L2356](backend/controllers/complaintController.js#L2356), [departmentStaffController.js L782](backend/controllers/departmentStaffController.js#L782). Full operation and permission index in §11.

<a id="g01"></a>

### G01 · Provision, edit, deactivate and restore users

**PARTIALLY IMPLEMENTED · P0**  
Main Admin → account holder / oversight

- **Preconditions.** Authorized administrator with appropriate users permission.
- **Sequence.** Create and configure identity, assign role and scopes, change active status, compare next login and protected request.
- **Data and completion.** One user identity owns role, permitted departments and active status. Deactivation denies a live user on subsequent authorized reads. Models: `User`, `RolePermission`, `Department`, `AuditLog`.
- **Recipient update.** REST live user lookup and explicit evictions on selected writes.
- **Boundary or failure.** A role switch or deactivation with outstanding jobs requires independent work ownership reconciliation.
- **Trace.** [AccessClearancesView.jsx](frontend-react/src/components/admin/AccessClearancesView.jsx), [UserDetailModal.jsx](frontend-react/src/components/admin/UserDetailModal.jsx), [CreateUserModal.jsx](frontend-react/src/components/admin/CreateUserModal.jsx) → [mainAdminController.js L2728](backend/controllers/mainAdminController.js#L2728), [userController.js L102](backend/controllers/userController.js#L102). Full operation and permission index in §11.

<a id="g02"></a>

### G02 · Reset credentials and revoke sessions

**PARTIALLY IMPLEMENTED · P0**  
Main Admin / session owner → active sessions

- **Preconditions.** Known active sessions and recent admin step-up where required.
- **Sequence.** Reset credentials or revoke sessions, inspect subsequent auth and reconnect, sign in with the approved credentials.
- **Data and completion.** Refresh material is invalidated and revocation boundary applies according to the operation. Socket ejection alone is transient. Models: `User`, `AuditLog`.
- **Recipient update.** Credential flow, token reread, socket disconnect/reconnect.
- **Boundary or failure.** Socket eviction, refresh revocation and access-token invalidation provide different guarantees.
- **Trace.** [UserDetailModal.jsx](frontend-react/src/components/admin/UserDetailModal.jsx), [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx) → [mainAdminController.js L3647](backend/controllers/mainAdminController.js#L3647), [mainAdminRoutes.js L168](backend/routes/mainAdminRoutes.js#L168), [authController.js L348](backend/controllers/authController.js#L348). Full operation and permission index in §11.

<a id="g03"></a>

### G03 · Compose a custom role and change its matrix

**PARTIALLY IMPLEMENTED · P0**  
Main Admin → custom and built-in role holders

- **Preconditions.** Step-up and role management authority.
- **Sequence.** Create scoped role, toggle permission, preview explanation, restore defaults or delete an unused custom role.
- **Data and completion.** Role row and permission audit persist. New effective permissions are recalculated during authorization. Models: `RolePermission`, `PermissionAudit`, `User`.
- **Recipient update.** New identity snapshot for navigation and live backend role lookup.
- **Boundary or failure.** A mandatory built-in gate and an individually revoked portal can disagree with the frontend role shortcut.
- **Trace.** [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx), [CreateUserModal.jsx](frontend-react/src/components/admin/CreateUserModal.jsx), [DepartmentDetailModal.jsx](frontend-react/src/components/admin/DepartmentDetailModal.jsx), [RolePermissionMatrixView.jsx](frontend-react/src/components/admin/RolePermissionMatrixView.jsx), [UserDetailModal.jsx](frontend-react/src/components/admin/UserDetailModal.jsx) → [permissionController.js L21](backend/controllers/permissionController.js#L21), [accessController.js L9](backend/controllers/accessController.js#L9). Full operation and permission index in §11.

<a id="g04"></a>

### G04 · Grant or revoke individual capabilities and clearances

**PARTIALLY IMPLEMENTED · P0**  
Main Admin → a named operator / confidential desks

- **Preconditions.** Eligible non-student target and step-up where specified.
- **Sequence.** Override capability, grant timed clearance, recertify or revoke, inspect REST, desk navigation, history, socket and subsequent login.
- **Data and completion.** Individual grants/revokes, live dashboardPermissions, grant history and expiry are reconciled by the relevant services. Models: `User`, `PermissionAudit`, `AuditLog`, `RolePermission`, `Notification`.
- **Recipient update.** Clearance eviction, expiry job and selected Main Admin notification. UI needs identity refresh.
- **Boundary or failure.** Role notifications and room membership can diverge from effective clearance after revocation.
- **Trace.** [UserDetailModal.jsx](frontend-react/src/components/admin/UserDetailModal.jsx), [PermissionAuditTrailView.jsx](frontend-react/src/components/admin/PermissionAuditTrailView.jsx), [AccessClearancesView.jsx](frontend-react/src/components/admin/AccessClearancesView.jsx) → [permissionController.js L158](backend/controllers/permissionController.js#L158), [accessController.js L9](backend/controllers/accessController.js#L9), [mainAdminController.js L1585](backend/controllers/mainAdminController.js#L1585). Full operation and permission index in §11.

<a id="g05"></a>

### G05 · Temporary acting delegation and expiry

**PARTIALLY IMPLEMENTED · P0**  
Main Admin → acting official / oversight

- **Preconditions.** Allowed grantor, eligible delegate, interval and scope.
- **Sequence.** Create delegated responsibility, evaluate at start/end, revoke early and inspect effective access.
- **Data and completion.** Bounded delegation includes permissions and scope. Expiry/revocation removes delegated authority and records history. Models: `ActingDelegation`, `User`, `AuditLog`.
- **Recipient update.** Subsequent effective-permission lookup and socket eviction on expiry/revoke.
- **Boundary or failure.** Overlapping responsibility, clock boundary and already open views.
- **Trace.** [AccessClearancesView.jsx](frontend-react/src/components/admin/AccessClearancesView.jsx), [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx) → [mainAdminController.js L4609](backend/controllers/mainAdminController.js#L4609). Full operation and permission index in §11.

<a id="g06"></a>

### G06 · Provision, import and maintain staff accounts

**PARTIALLY IMPLEMENTED · P1**  
Main Admin / In-charge → staff and department supervisor

- **Preconditions.** Staff management gate, relevant user permission and valid identities.
- **Sequence.** Preview spreadsheet, commit or create manually, edit profile, inspect searchable staff roster and usable sign-in.
- **Data and completion.** Accepted staff records include identity, department and availability. Invalid rows are reported. Models: `User`, `Department`, `AuditLog`.
- **Recipient update.** Import response and staff roster refetch.
- **Boundary or failure.** Generated temporary credentials on imports require a verified delivery route.
- **Trace.** [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx), [AntiRaggingDetailModal.jsx](frontend-react/src/components/admin/AntiRaggingDetailModal.jsx), [ComplaintDetailModal.jsx](frontend-react/src/components/admin/ComplaintDetailModal.jsx), [DepartmentDetailModal.jsx](frontend-react/src/components/admin/DepartmentDetailModal.jsx), [AddStaffModal.jsx](frontend-react/src/components/admin/AddStaffModal.jsx) → [mainAdminController.js L1204](backend/controllers/mainAdminController.js#L1204), [userController.js L57](backend/controllers/userController.js#L57). Full operation and permission index in §11.

<a id="g07"></a>

### G07 · Availability, leave, work transfer and staff departure

**PARTIALLY IMPLEMENTED · P0**  
Staff / Main Admin / In-charge → supervisor / assignees

- **Preconditions.** Staff currently has work or scheduled leave and a viable reassignment plan.
- **Sequence.** Set availability, inspect dependencies, transfer work or department, deactivate or restore staff and inspect both queues.
- **Data and completion.** Availability affects candidate selection. Transfers and unfinished work must remain accountable after deactivation. Models: `User`, `Complaint`, `Department`, `ComplaintEvent`, `AuditLog`.
- **Recipient update.** Staff and department REST reads, scheduled leave scan and selected work events.
- **Boundary or failure.** Partial transfer, late-started work, returning staff and transferred legacy assignments.
- **Trace.** [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx), [DepartmentDetailModal.jsx](frontend-react/src/components/admin/DepartmentDetailModal.jsx) → [mainAdminController.js L1465](backend/controllers/mainAdminController.js#L1465), [departmentStaffController.js L1000](backend/controllers/departmentStaffController.js#L1000). Full operation and permission index in §11.

<a id="g08"></a>

### G08 · Dual-control administrative decision

**PARTIALLY IMPLEMENTED · P0**  
Main Admin requester → different Main Admin / senior monitoring

**Owner rule.** The existing second-admin decision module is documented for discovery. It is not a required step for an authorized administrative action.

- **Preconditions.** Two distinct active Main Admin accounts, pending request and reason.
- **Sequence.** Create pending action, review, approve or reject with reason, compare target record with decision record.
- **Data and completion.** Decision persists with requester, approver and timestamps. Handler ends after request and audit writes. Models: `ApprovalRequest`, `AuditLog`.
- **Recipient update.** Approval list refetch. No requester notification located in decision function.
- **Boundary or failure.** No action execution binding and read-then-save leaves simultaneous decisions to reconcile.
- **Trace.** [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx) → [mainAdminController.js L5028](backend/controllers/mainAdminController.js#L5028). Full operation and permission index in §11.

<a id="g09"></a>

### G09 · Institutional settings and calendar

**IMPLEMENTED · P1**  
Main Admin → admissions / allocation / operations

- **Preconditions.** Authorized settings editor and an existing setting-dependent workflow.
- **Sequence.** Read settings, edit supported institutional values or holidays, then calculate a new policy-dependent decision.
- **Data and completion.** Persisted settings affect consumers that load them, including campus calendar and service detection. Models: `InstitutionalSettings`, `AuditLog`.
- **Recipient update.** Settings REST refetch and service-side reads.
- **Boundary or failure.** Existing deadlines may retain prior values. Capture newly created and already open work separately.
- **Trace.** [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx), [DepartmentDetailModal.jsx](frontend-react/src/components/admin/DepartmentDetailModal.jsx) → [mainAdminController.js L4664](backend/controllers/mainAdminController.js#L4664). Full operation and permission index in §11.

<a id="g10"></a>

### G10 · Publish, target and acknowledge announcements

**PARTIALLY IMPLEMENTED · P0**  
Senior publisher → targeted users → senior oversight

- **Preconditions.** Published item with role, time window and optional department/room constraints.
- **Sequence.** Create or schedule message, load audience feed, acknowledge once, compare published and acknowledgement lists.
- **Data and completion.** Announcement retains audience, publication state and acknowledgedBy. Replies must belong to intended audience. Models: `Announcement`, `User`, `AuditLog`.
- **Recipient update.** Audience REST feed and acknowledgement endpoints. Reader/ack control not found in routed client.
- **Boundary or failure.** Acknowledgement checks role without repeating all read filters. Post-query filtering can drop eligible older messages.
- **Trace.** [inchargeApi.js](frontend-react/src/services/inchargeApi.js), [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx) → [inchargeDashboardController.js L1016](backend/controllers/inchargeDashboardController.js#L1016), [mainAdminController.js L4489](backend/controllers/mainAdminController.js#L4489), [notificationController.js L99](backend/controllers/notificationController.js#L99). Full operation and permission index in §11.

<a id="g11"></a>

### G11 · Receive, mark read and retry alerts

**PARTIALLY IMPLEMENTED · P0**  
Workflow actor / scheduler → intended recipient / admin

- **Preconditions.** An individual alert, a role alert and two users of the same role.
- **Sequence.** Read list and unread count, mark single/all, refresh both sessions, retry a failed dispatch or issue critical alert.
- **Data and completion.** Individual read/readAt or role readBy changes for the correct recipient. Retry metadata is distinct from business state. Models: `Notification`, `User`, `AuditLog`.
- **Recipient update.** notification:new and HTTP notification list. Dispatch indicates emission, not receipt.
- **Boundary or failure.** A record carrying recipient and recipientRole can broaden the read audience. Saved role matching differs from clearance socket targeting.
- **Trace.** [AdminNotificationBell.jsx](frontend-react/src/components/notifications/AdminNotificationBell.jsx), [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx) → [notificationController.js L7](backend/controllers/notificationController.js#L7), [mainAdminController.js L4686](backend/controllers/mainAdminController.js#L4686). Full operation and permission index in §11.

<a id="g12"></a>

### G12 · Institutional and staff performance oversight

**PARTIALLY IMPLEMENTED · P1**  
Operational teams → Warden / Head Warden / In-charge / Main Admin

- **Preconditions.** Data across dates, floors, departments, statuses and confidentiality classes.
- **Sequence.** Compare KPIs, staff drilldown, heatmap, trend, scorecard and underlying queue using the same interval and cohort.
- **Data and completion.** Reads aggregate existing records. Display counts and timing must reconcile with scoped source identities. Models: `Complaint`, `ComplaintEvent`, `Department`, `User`, `RoomOccupancy`, `EscalationEvent`.
- **Recipient update.** HTTP analytics, HOIDSS hooks and selected event-driven refetch.
- **Boundary or failure.** Different denominator, archive, scope, terminal state, legacy labels and sample/display defaults.
- **Trace.** [inchargeApi.js](frontend-react/src/services/inchargeApi.js), [StaffPerformanceAnalytics.jsx](frontend-react/src/components/analytics/StaffPerformanceAnalytics.jsx), [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx), [DepartmentComplaintAnalyticsChart.jsx](frontend-react/src/components/admin/DepartmentComplaintAnalyticsChart.jsx), [CategoryDetailView.jsx](frontend-react/src/components/admin/CategoryDetailView.jsx) → [inchargeDashboardController.js L1118](backend/controllers/inchargeDashboardController.js#L1118), [staffAnalyticsController.js L17](backend/controllers/staffAnalyticsController.js#L17), [mainAdminController.js L1628](backend/controllers/mainAdminController.js#L1628). Full operation and permission index in §11.

<a id="g13"></a>

### G13 · Activity audit and operator accountability

**PARTIALLY IMPLEMENTED · P0**  
Management / Main Admin → authorized audit reviewer

- **Preconditions.** An attributable resident, complaint, configuration or permission change.
- **Sequence.** Open applicable trail, filter by actor and target, compare previous/new values and immutable identity to entity history.
- **Data and completion.** Distinct audit stores retain different evidence. Not every business mutation supplies both values or a durable log. Models: `AuditLog`, `PermissionAudit`, `ResidentAuditLog`, `ComplaintEvent`.
- **Recipient update.** HTTP review or export. Access restrictions depend on log family.
- **Boundary or failure.** Best-effort log writes, actor names without IDs and confidential snapshots limit reconstruction.
- **Trace.** [PermissionAuditTrailView.jsx](frontend-react/src/components/admin/PermissionAuditTrailView.jsx), [AuditLogsView.jsx](frontend-react/src/components/admin/AuditLogsView.jsx), [StudentAdmissionModule.jsx](frontend-react/src/components/admissions/StudentAdmissionModule.jsx) → [mainAdminController.js L336](backend/controllers/mainAdminController.js#L336), [permissionController.js L229](backend/controllers/permissionController.js#L229), [admissionController.js L420](backend/controllers/admissionController.js#L420). Full operation and permission index in §11.

<a id="g14"></a>

### G14 · Job monitoring, retries, retention and migration preview

**PARTIALLY IMPLEMENTED · P1**  
Scheduler / management → operations

- **Preconditions.** Eligible jobs, stale outbox record, or migration preview.
- **Sequence.** Review jobs, recover pending events, run retention or maintenance with scope, compare preview and rollback response with occupancy.
- **Data and completion.** Lease and job logs record runs. Outbox attempts track dispatch. Migration rollback handler records a dry-run result. Models: `JobLock`, `JobExecutionLog`, `SocketOutbox`, `Notification`, `Complaint`, `RoomOccupancy`, `AuditLog`.
- **Recipient update.** Socket replay and REST inspection. Live infrastructure assumptions remain open.
- **Boundary or failure.** An emitted event is not a client acknowledgement. Dry-run rollback does not restore data.
- **Trace.** [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx) → [mainAdminController.js L4686](backend/controllers/mainAdminController.js#L4686), [mainAdminRoutes.js L158](backend/routes/mainAdminRoutes.js#L158). Full operation and permission index in §11.

<a id="g15"></a>

### G15 · Live convergence after a reconnect

**PARTIALLY IMPLEMENTED · P0**  
Student / Staff / managers ↔ authorized peers

- **Preconditions.** Two sessions and a durable change while one is disconnected.
- **Sequence.** Reconnect, compare owner, work queue and notification bell with fresh REST records and database state.
- **Data and completion.** Eligible queries converge to the current stored version. No extra complaint is created by replay. Models: `SocketOutbox`, `Complaint`, `Notification`.
- **Recipient update.** SocketProvider invalidates React Query on connect, deduplicates IDs and tracks complaint versions.
- **Boundary or failure.** Effect-managed lists, event name reuse, retained versions and deployment adapter change delivery guarantees.
- **Trace.** [SocketContext.jsx](frontend-react/src/context/SocketContext.jsx), [StudentComplaints.jsx](frontend-react/src/pages/student/StudentComplaints.jsx), [StudentHome.jsx](frontend-react/src/pages/student/StudentHome.jsx), [StudentRoom.jsx](frontend-react/src/pages/student/StudentRoom.jsx), [InchargeDashboard.jsx](frontend-react/src/pages/InchargeDashboard.jsx), [StaffHistory.jsx](frontend-react/src/pages/staff/StaffHistory.jsx) → [complaintController.js L621](backend/controllers/complaintController.js#L621), [departmentStaffController.js L111](backend/controllers/departmentStaffController.js#L111), [notificationController.js L7](backend/controllers/notificationController.js#L7). Full operation and permission index in §11.

<a id="s06"></a>

### S06 · Live refresh of a second open case desk

**NOT IMPLEMENTED · P0**  
Cleared officer → second cleared officer

- **Preconditions.** Two authorized investigators have the same desk open.
- **Sequence.** One saves a change, second desk awaits the antiragging:created or antiragging:updated event subscribed to by the page.
- **Data and completion.** Case mutation persists. A fresh list read can recover it. A matching server case-event producer was not located. Models: `AntiRaggingCase`.
- **Recipient update.** Expected desk invalidation has a consumer only.
- **Boundary or failure.** Leaving a case screen open can hide another officer’s new status until refetch.
- **Trace.** Consumer and adjacent write paths: [AntiRaggingDashboard.jsx](frontend-react/src/pages/antiragging/AntiRaggingDashboard.jsx), [AntiRaggingDetailModal.jsx](frontend-react/src/components/admin/AntiRaggingDetailModal.jsx) → [antiRaggingController.js L121](backend/controllers/antiRaggingController.js#L121). Full operation and permission index in §11.

<a id="u01"></a>

### U01 · Live operation across multiple backend processes

**IMPLEMENTATION UNCLEAR · P1**  
Scheduler / application process → sessions on other processes

- **Preconditions.** Deployment has multiple backend processes, if applicable.
- **Sequence.** After approval, verify deployed adapter, process placement, lease ownership and delivery to a different process.
- **Data and completion.** One logical business change, no duplicate durable change, authorized client converges. Models: `SocketOutbox`, `JobLock`, `JobExecutionLog`.
- **Recipient update.** Socket runtime and deployed infrastructure.
- **Boundary or failure.** Source establishes local room operations and Mongo leases. Deployed process count and adapter are unknown.
- **Trace.** [SocketContext.jsx](frontend-react/src/context/SocketContext.jsx), [MainAdminDashboard.jsx](frontend-react/src/pages/admin/MainAdminDashboard.jsx) → [mainAdminController.js L4987](backend/controllers/mainAdminController.js#L4987), [mainAdminRoutes.js L158](backend/routes/mainAdminRoutes.js#L158). Full operation and permission index in §11.

<a id="q01"></a>

### Q01 · Gate pass, visitor and entry/exit records

**OUT OF SCOPE** · Closed by owner review. No implementation or test case is requested. See §25.


<a id="q02"></a>

### Q02 · Network account or device provisioning

**OUT OF SCOPE** · Closed by owner review. No implementation or test case is requested. See §25.


<a id="q03"></a>

### Q03 · Fees and payment reconciliation

**OUT OF SCOPE** · Closed by owner review. No implementation or test case is requested. See §25.


<a id="q04"></a>

### Q04 · Pre-resolution information request and reply

**OUT OF SCOPE** · Closed by owner review. No implementation or test case is requested. See §25.


<a id="q05"></a>

### Q05 · Sequential Warden, Head Warden and In-charge approvals

**OUT OF SCOPE** · Closed by owner review. No implementation or test case is requested. See §25.


<a id="q06"></a>

### Q06 · Multiple departments own concurrent subtasks

**OUT OF SCOPE** · Closed by owner review. No implementation or test case is requested. See §25.


## 7. Student-to-Department Workflow Mapping

| Department or audience | Student action → departmental operation | Return to student / decision point |
| --- | --- | --- |
| Plumbing, Electrical | C01/C02 → D05 intake validation → C04/C06 work. C10 may group distinct rooms | Own complaint and feedback C07. Group closure must update the child, not just the outage. |
| Workshop, Cleaning | C01 → routing and workload selection → staff work/department queue | C06 completion and C07 confirmation or dispute of the same ID. |
| Wi-Fi | Quick Internet report or recognized category → Wi-Fi queue and specialist contact/map → C09 | Owner reads updated work state. Network provisioning is Q02. |
| Security | Student → Security complaint → regular complaint handlers and Warden alert | Student tracks the ordinary complaint status. |
| Anti-Ragging | Eligible student → confidential Complaint. Authorized conversion → AntiRaggingCase.sourceComplaintId, case reference, investigator actions | Source owner can track own report. Case and complaint status evolve separately. No official case timeline or two-way confidential inbox for student found. |
| Custom new department | D01–D03 → active department and category in intake → routing policy → authorized Staff queue | Same complaint ID should reach the student. Dynamic category names, specialist flags, incomplete staffing or inactive destination can interrupt the handoff. |
| Admissions and accommodation | A06–A08 roster decision → OTP eligibility → R02 room allocation → student auth/profile | Room view reads auth identity. Student receives an OTP if eligible. Admission-admin broadcast is not a student decision notification. |

The general complaint schema supplies one student reference, one department reference, one current assignee and one primary lifecycle. No universal inter-department messaging, fee account, device identity or gate-pass relationship was found. [Complaint.js L16](backend/models/Complaint.js#L16) · [StudentRoom.jsx L16](frontend-react/src/pages/student/StudentRoom.jsx#L16) · [antiRaggingController.js L379](backend/controllers/antiRaggingController.js#L379)

## 8. Department-to-Department Workflow Mapping

| Source × destination | Class / authorized mediator | Record movement and test expectation |
| --- | --- | --- |
| Each of Plumbing, Electrical, Workshop, Cleaning and an ordinary custom team × each other ordinary team | Indirect via authorized management/supervisor (C05), or Main Admin retirement (D04) | Single departmentId changes. Manual transfer clears assignedTo and adds route history. Source work leaves queue and destination must claim/reassign. No general team-to-team approval or shared-subtask mechanism. |
| Each ordinary team × Wi-Fi, both directions | Conditional reclassification via C05/D04 | Department pointer alone cannot turn a category into Internet. Check the specialist queue, contact and map filters before promising transfer visibility. |
| Each ordinary team or Wi-Fi × Security | Complaint rerouting only. S01 covers student intake | Moving a Complaint does not create a SecurityIncident. Clearance-gated incident work remains separate. |
| Each ordinary team, Wi-Fi or Security × Anti-Ragging | No baseline confidential case transfer | Receiving a department ID is not sufficient authority for confidential evidence. Conversion S03 requires a confidential source and a cleared operator. No automatic safety-desk referral found. |
| Any active department × retiring department | Admin-mediated D04 and G07 | Open-work plan and category plan are separate choices. Recheck retained history, existing assignees, inactive destination and reception after reactivation. |
| Supervisor × own or additionally authorized team | D03, C04 and G05 | Department membership and delegated scope can affect some reads. Validate caller and recipient independently for colleague assignment. A general supervisor flag alone cannot define the intended boundary. |

This covers every seeded pair and any number of custom departments by behavior flags. For a custom confidential, security or network department, apply the matching specialist row as well as the ordinary transfer row. The more restrictive audience wins as an acceptance condition pending policy confirmation. [departmentPolicy.js L6](backend/utils/departmentPolicy.js#L6) · [complaintController.js L2388](backend/controllers/complaintController.js#L2388) · [mainAdminController.js L5239](backend/controllers/mainAdminController.js#L5239)

## 9. Warden and Administrative Approval Hierarchy

| Decision | Who may initiate / decide | Sequence and accountability |
| --- | --- | --- |
| Student eligibility | Admissions authority (Head Warden, In-charge, Main Admin or admissions capability) | A single authorized decision changes the roster. Batch and per-record actors/history, notification, OTP and bed reservation are separate effects. Direct import auto-approval is supported. |
| Complaint allocation, progress and confirmation | Management/supervisor → eligible worker → original complainant | Assignment precedes normal progress. Completion can await student confirmation. Administrative close and auto-close are distinct branches. No general “request more information” stage. |
| Shared service outage | Detector or management → authorized Warden operations | Proposal can be confirmed or rejected. Other progress/status handlers have weaker source-state constraints. Resolving selected children is a separate write. |
| SLA escalation | Scheduler or authorized trigger → configured oversight role/user | Time, priority, reopens, department policy and escalation chain drive actions. Escalation need not await a prior human signature. |
| High-impact action | Main Admin creates → different Main Admin decides. Senior management can list | Pending status and mandatory reasons checked. Decision updates ApprovalRequest and AuditLog. No automatic execution, enforcement across corresponding target commands, or requester notice demonstrated. |
| Sensitive access / department activation | Main Admin with named capability and recent step-up where route requires | Clearance, role change and readiness decisions use separate controllers. A grant, an approval record and an active department are three distinct facts. |

No designated Warden → Head Warden → In-charge forwarding/override sequence found. Concurrent approvals and superseding decisions require the policy in Q05. [admissionRoutes.js](backend/routes/admissionRoutes.js) · [incidentController.js L118](backend/controllers/incidentController.js#L118) · [escalationService.js L19](backend/services/escalationService.js#L19) · [mainAdminController.js L5072](backend/controllers/mainAdminController.js#L5072)

<a id="sync"></a>

## 10. Cross-Dashboard Data Synchronization Matrix

| Entity / physical collection inferred from model | Source and modifiers | Consumers to reconcile | Stored data / refresh expectation |
| --- | --- | --- | --- |
| User / `users` | Admin provision, OTP onboarding, staff lifecycle and personal profile | Own identity, authorized administrative directory, scoped staff/room viewers | Account/role/status, room, clearance and department fields. Compare fresh auth with mounted shell and existing socket. |
| StudentRoster / `studentrosters` | Admissions create/import, approve/reject/revoke/restore, student registration | Admissions, OTP eligibility, resident/occupancy preparation | Email, PRN, admissionStatus, registrationStatus, doorNumber and link to User. Existing reservations depend on status. |
| AdmissionImportBatch / `admissionimportbatches` | Admissions commit | Senior admissions history | Batch identity, counts, outcome and mode. Preview must not commit rows. Compare counts with roster and notifications. |
| HostelRoom / `hostelrooms` | Main Admin topology and expiry job | Room picker, resident allocation, Warden/staff maps | Physical room identity, floor, capacity and status. In-process cache and periodic refresh. |
| RoomOccupancy / `roomoccupancies` | Admission reservations, registration, resident transfer/checkout and startup sync | Residents, room-capacity checks, occupancy reports | roomNumber, occupants, rosterReservations, occupantCount, isOverCapacity. Compare old and new rooms. |
| Room / `rooms` | Legacy registry creation and allocation endpoint | Legacy room list | Capacity and occupant name snapshots. Separate document from floor topology and operational census. |
| Department / `departments` | Main Admin or bootstrap, supervisor and member administration | Intake, admin, team queues, SLA and route selection | Code/ObjectId, flags, active state, supervisor, policies and categories. Separate reads by each client. |
| ComplaintCategory / `complaintcategories` | Bootstrap, Main Admin creation/configuration, department lifecycle | Student intake, validation, routing and work policy | Name/code, departmentId, active flag and intake/workflow config. Stale forms must be revalidated. |
| DashboardTemplate / `dashboardtemplates` | Bootstrap for known templates | Admin template lookup and instance configuration | Template ID, defaultModules and roleCode. Metadata has no independent route. |
| DashboardInstance / `dashboardinstances` | Bootstrap or Main Admin creates instance, config updates selected metadata | Admin instance registry | instanceId, departmentId, assignedEmployees and activeModules. StaffLayout reads department metadata separately. |
| Complaint / `complaints` | Student, routing service, assignee, specialists, management, feedback and lifecycle jobs | Student owner, authorized staff/management, special desks according to scope | status, lifecycleState, version, assignedTo, departmentId, incidentId, SLA fields, media, feedback and history. REST plus eligible event. |
| ComplaintEvent / `complaintevents` | Individual work/management/feedback controllers and services | Timeline, staff analysis, authorized detail | complaintId, actor, previousState/newState and eventType. Not all status writers add an event. |
| Incident / `incidents` | Detector or management, management confirms/rejects/assigns/resolves | Warden service monitor, incident modal, linked complaint/room readers | Parent linkedComplaints and affectedRooms versus each Complaint.incidentId. Event plus REST. |
| SecurityIncident / `securityincidents` | Security desk or eligible senior user | Security desk, senior oversight, assigned/unassigned STAFF filter | reportedBy, status, notes, auditHistory and resolution. Separate from Complaint and Incident. |
| AntiRaggingCase / `antiraggingcases` | Vault operators create/convert, assign, note, attach and close | Authorized vault and Main Admin detail, protected evidence subject to policy | referenceId, sourceComplaintId, victimInfo, assignedOfficer, investigationNotes, actionsTaken and evidenceMedia. Source complaint has separate progress. |
| SystemCounter / `systemcounters` | Case reference generator and other model hooks where invoked | Internal identity generation, reference visible on official records | Counter key and sequence. Check uniqueness on retries and year boundary. |
| RolePermission / `rolepermissions` | Main Admin changes a role or restores defaults | Effective authorization, matrix and access explanation | Role, permissions and custom scope. Recompute at protected request, UI from identity snapshot. |
| ActingDelegation / `actingdelegations` | Main Admin creates/revokes, expiry job or scope read expires | Delegate and management list | delegatee, grantedBy, responsibility, interval and status. Time and scope constrain permission union. |
| ApprovalRequest / `approvalrequests` | Main Admin proposes, another Main Admin decides | Management approval list | requestedBy, approver, decisionReason, status, beforeState and afterState. No demonstrated target mutation. |
| EscalationEvent / `escalationevents` | SLA evaluation | Supervisors/management within disclosure scope | complaintId, cycle, triggerType, notifiedUsers/roles. Compare escalationLevel and notices. |
| ExceptionState / `exceptionstates` | Main Admin acknowledges or snoozes computed signal | Management inbox | exceptionKey, status, actor and time. Disposition changes how a computed exception is displayed. |
| Notification / `notifications` | Backend workflow writers and retry job, recipient reads | Target user or role through eligible inboxes | recipient, recipientRole, read/readBy, dedupKey and metadata.deliveryStatus. REST first, socket hint. |
| Announcement / `announcements` | Senior publishing or admin settings, targeted users acknowledge | Eligible audience API, management publishing and count views | targetRole, time, room/department scope, acknowledgedBy. Audience and ack validation differ. |
| InstitutionalSettings / `institutionalsettings` | Main Admin changes policy | OTP, SLA, workday calendar, routing and retention consumers where read | Singleton key, domains, thresholds, recipients, retention and holidays. Compare hardcoded and configurable paths. |
| AuditLog / `auditlogs` | Many management/sensitive workflows | Authorized audit viewers | performedBy, action, target and details. Fields depend on writer, some writes best effort. |
| PermissionAudit / `permissionaudits` | Role/override administration | Main Admin permission audit trail | Permission change, actor and reason. Separate persistence from operational audit. |
| ResidentAuditLog / `residentauditlogs` | Resident reveal, edit, transfer, import/export and checkout | Authorized resident history | Resident and operator identities, action, time and details. Compare with User and occupancy. |
| JobLock / `joblocks` | Distributed scheduler | Internal lease and admin job monitoring | jobName, lockedUntil, last result and IST key. Lease ownership does not prove business success. |
| JobExecutionLog / `jobexecutionlogs` | Scheduled job runner | Management job history | jobName, status, duration and error. Inspect business entities separately. |
| SocketOutbox / `socketoutboxes` | Selected emitters enqueue, emit or replay | Authorized socket rooms, admin recovery | eventId, rooms, payload, status and attempts. DELIVERED refers to server dispatch. |
| OTP / `otps` | OTP controllers and eligibility/step-up services | Code recipient by email, authenticated session on verification | Email-scoped challenge, expiry, attempts and consumption. Never collect raw OTPs in test evidence. |

A write response is the first observation. Check the persisted business record, the receiving dashboard after a fresh authorized fetch, and its already-open state separately. React Query’s default stale time is 30 seconds with window-focus refetch disabled. Reconnect invalidates React Query globally, while effect-managed pages need their own listener/refetch. StudentRoom uses an identity snapshot and an own-complaints fetch. StudentComplaints’ no-page request caps results at 200. The safety dashboards load server-paginated lists without automatically aggregating all pages. Check the last item on each side of a page boundary and filtered totals. [App.jsx L11](frontend-react/src/App.jsx#L11) · [SocketContext.jsx L91](frontend-react/src/context/SocketContext.jsx#L91) · [complaintController.js L621](backend/controllers/complaintController.js#L621) · [securityController.js L19](backend/controllers/securityController.js#L19) · [AntiRaggingDashboard.jsx L58](frontend-react/src/pages/antiragging/AntiRaggingDashboard.jsx#L58)

<a id="routes"></a>

## 11. Frontend-to-Backend Workflow Mapping

Each row is a mounted HTTP operation. Prefix every path with /api. The staff router also mounts under /api/department-staff. Operations point to their route declarations for validation, upload and rate limits. The gate column names the actual middleware chain for identity/authorization, including router-level guards. An authenticated route may impose additional ownership checks in the linked handler. The last column identifies direct model operations or service calls visible there. Aliases share handlers. “No direct call located” includes API-only and dynamically composed paths and carries no positive UI claim. A client helper is evidence of an HTTP call, not necessarily a mounted control. Candidate workflows in §20 refer to adjacent routes only.

**How to use an entry.** Match the workflow ID in §6 to its rows here, inspect the client and handler links, then check the collection in §12 and recipient policy in §16. API test IDs in §23 use the route IDs in the first column. Route declaration counts exclude Express middleware-only paths. [server.js L131](backend/server.js#L131)

### admission · 16 operations

| Route ID / workflows | HTTP and declaration | Client evidence | Authentication and route gate | Controller / service or model operations |
| --- | --- | --- | --- | --- |
| admission1 · A06 | [POST /admissions/worksheets](backend/routes/admissionRoutes.js#L31) | [StudentAdmissionModule.jsx L260](frontend-react/src/components/admissions/StudentAdmissionModule.jsx#L260) | auth + admissionAdmin | [getWorksheets](backend/controllers/admissionController.js#L10) → [getWorksheetNames](backend/services/admissionService.js#L75) |
| admission2 · A06 | [POST /admissions/preview](backend/routes/admissionRoutes.js#L32) | [StudentAdmissionModule.jsx L288](frontend-react/src/components/admissions/StudentAdmissionModule.jsx#L288) | auth + admissionAdmin | [previewImport](backend/controllers/admissionController.js#L27) → [generateImportPreview](backend/services/admissionService.js#L161) |
| admission3 · A06 | [POST /admissions/commit](backend/routes/admissionRoutes.js#L33) | [StudentAdmissionModule.jsx L329](frontend-react/src/components/admissions/StudentAdmissionModule.jsx#L329) | auth + admissionAdmin | [commitImport](backend/controllers/admissionController.js#L64) → [commitRosterImport](backend/services/admissionService.js#L357) |
| admission4 · A06 | [GET /admissions/template](backend/routes/admissionRoutes.js#L34) | [StudentAdmissionModule.jsx L559](frontend-react/src/components/admissions/StudentAdmissionModule.jsx#L559) | auth + admissionAdmin | [downloadTemplate](backend/controllers/admissionController.js#L522) → [generateTemplateWorkbook](backend/services/admissionService.js#L1243) |
| admission5 · A06, A09 | [GET /admissions/roster](backend/routes/admissionRoutes.js#L37) | [StudentAdmissionModule.jsx L172](frontend-react/src/components/admissions/StudentAdmissionModule.jsx#L172) | auth + admissionAdmin | [getRoster](backend/controllers/admissionController.js#L173) · `StudentRoster.find`, `StudentRoster.countDocuments`, `StudentRoster.aggregate` |
| admission6 · A07, A09 | [GET /admissions/roster/:id](backend/routes/admissionRoutes.js#L38) | [StudentAdmissionModule.jsx L362](frontend-react/src/components/admissions/StudentAdmissionModule.jsx#L362), [StudentAdmissionModule.jsx L393](frontend-react/src/components/admissions/StudentAdmissionModule.jsx#L393), [StudentAdmissionModule.jsx L430](frontend-react/src/components/admissions/StudentAdmissionModule.jsx#L430) | auth + admissionAdmin | [getRosterById](backend/controllers/admissionController.js#L276) · `StudentRoster.findById` |
| admission7 · A06 | [POST /admissions/student](backend/routes/admissionRoutes.js#L39) | [StudentAdmissionModule.jsx L452](frontend-react/src/components/admissions/StudentAdmissionModule.jsx#L452) | auth + admissionAdmin | [addManualStudent](backend/controllers/admissionController.js#L99) → [addManualStudent](backend/services/admissionService.js#L854) |
| admission8 · A06 | [PATCH /admissions/student/:id](backend/routes/admissionRoutes.js#L40) | [StudentAdmissionModule.jsx L501](frontend-react/src/components/admissions/StudentAdmissionModule.jsx#L501) | auth + admissionAdmin | [updateStudentDetails](backend/controllers/admissionController.js#L123) → [updateStudentRosterDetails](backend/services/admissionService.js#L994) |
| admission9 · A09 | [DELETE /admissions/roster/:id](backend/routes/admissionRoutes.js#L41) | No direct call located | auth + admissionAdmin | [deleteRosterRecord](backend/controllers/admissionController.js#L148) → [deleteRosterRecord](backend/services/admissionService.js#L1128) |
| admission10 · A07 | [POST /admissions/approve](backend/routes/admissionRoutes.js#L42) | [StudentAdmissionModule.jsx L353](frontend-react/src/components/admissions/StudentAdmissionModule.jsx#L353) | auth + admissionAdmin | [approveRecords](backend/controllers/admissionController.js#L294) → [approveRosterRecords](backend/services/admissionService.js#L620) |
| admission11 · A07 | [POST /admissions/reject](backend/routes/admissionRoutes.js#L43) | [StudentAdmissionModule.jsx L387](frontend-react/src/components/admissions/StudentAdmissionModule.jsx#L387) | auth + admissionAdmin | [rejectRecords](backend/controllers/admissionController.js#L321) → [rejectRosterRecords](backend/services/admissionService.js#L685) |
| admission12 · A08 | [POST /admissions/revoke](backend/routes/admissionRoutes.js#L44) | [StudentAdmissionModule.jsx L424](frontend-react/src/components/admissions/StudentAdmissionModule.jsx#L424) | auth + admissionAdmin | [revokeEligibility](backend/controllers/admissionController.js#L351) → [revokeRosterEligibility](backend/services/admissionService.js#L738) |
| admission13 · A08 | [POST /admissions/restore](backend/routes/admissionRoutes.js#L45) | [StudentAdmissionModule.jsx L520](frontend-react/src/components/admissions/StudentAdmissionModule.jsx#L520) | auth + admissionAdmin | [restoreEligibility](backend/controllers/admissionController.js#L379) → [restoreRosterEligibility](backend/services/admissionService.js#L797) |
| admission14 · A06, A09 | [GET /admissions/batches](backend/routes/admissionRoutes.js#L48) | [StudentAdmissionModule.jsx L204](frontend-react/src/components/admissions/StudentAdmissionModule.jsx#L204) | auth + admissionAdmin | [getBatches](backend/controllers/admissionController.js#L404) · `AdmissionImportBatch.find` |
| admission15 · A06, A09, G13 | [GET /admissions/audit-history](backend/routes/admissionRoutes.js#L49) | [StudentAdmissionModule.jsx L216](frontend-react/src/components/admissions/StudentAdmissionModule.jsx#L216) | auth + admissionAdmin | [getAuditHistory](backend/controllers/admissionController.js#L420) · `StudentRoster.find` |
| admission16 · A09 | [GET /admissions/export](backend/routes/admissionRoutes.js#L50) | [StudentAdmissionModule.jsx L542](frontend-react/src/components/admissions/StudentAdmissionModule.jsx#L542) | auth + admissionAdmin | [exportRoster](backend/controllers/admissionController.js#L457) · `StudentRoster.find` |

### antiRagging · 10 operations

| Route ID / workflows | HTTP and declaration | Client evidence | Authentication and route gate | Controller / service or model operations |
| --- | --- | --- | --- | --- |
| antiRagging1 · S03, S04 | [GET /anti-ragging/cases](backend/routes/antiRaggingRoutes.js#L11) | [MainAdminDashboard.jsx L491](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L491), [AntiRaggingDashboard.jsx L59](frontend-react/src/pages/antiragging/AntiRaggingDashboard.jsx#L59) | auth + antiRaggingAccess | [getAllCases](backend/controllers/antiRaggingController.js#L43) · `AntiRaggingCase.find`, `AntiRaggingCase.countDocuments` |
| antiRagging2 · S04, S05 | [GET /anti-ragging/cases/:id](backend/routes/antiRaggingRoutes.js#L12) | [AntiRaggingDetailModal.jsx L34](frontend-react/src/components/admin/AntiRaggingDetailModal.jsx#L34) | auth + antiRaggingAccess | [getCaseById](backend/controllers/antiRaggingController.js#L83) · `AntiRaggingCase.findById`, `AuditLog.create`, `User.findOne` |
| antiRagging3 · S05 | [GET /anti-ragging/cases/:id/export](backend/routes/antiRaggingRoutes.js#L13) | [AntiRaggingDetailModal.jsx L102](frontend-react/src/components/admin/AntiRaggingDetailModal.jsx#L102) | auth + antiRaggingAccess | [exportCaseReport](backend/controllers/antiRaggingController.js#L331) · `AntiRaggingCase.findById`, `AuditLog.create` |
| antiRagging4 · S04, S06 | [POST /anti-ragging/cases](backend/routes/antiRaggingRoutes.js#L14) | [AntiRaggingDashboard.jsx L89](frontend-react/src/pages/antiragging/AntiRaggingDashboard.jsx#L89) | auth + antiRaggingAccess | [createCase](backend/controllers/antiRaggingController.js#L121) → [broadcastNotification](backend/services/notificationService.js#L245) · `AntiRaggingCase.create` |
| antiRagging5 · S03 | [POST /anti-ragging/cases/from-complaint/:complaintId](backend/routes/antiRaggingRoutes.js#L15) | No direct call located | auth + antiRaggingAccess | [createCaseFromComplaint](backend/controllers/antiRaggingController.js#L379) · `AntiRaggingCase.findOne`, `Complaint.findById`, `AntiRaggingCase.create`, `AuditLog.create` |
| antiRagging6 · S04, S06 | [PATCH /anti-ragging/cases/:id/status](backend/routes/antiRaggingRoutes.js#L16) | [AntiRaggingDashboard.jsx L106](frontend-react/src/pages/antiragging/AntiRaggingDashboard.jsx#L106), [AntiRaggingDetailModal.jsx L57](frontend-react/src/components/admin/AntiRaggingDetailModal.jsx#L57) | auth + antiRaggingAccess | [updateCaseStatus](backend/controllers/antiRaggingController.js#L176) · `AntiRaggingCase.findById`, `AuditLog.create`, `caseRecord.save` |
| antiRagging7 · S05 | [PATCH /anti-ragging/cases/:id/assign](backend/routes/antiRaggingRoutes.js#L17) | [AntiRaggingDetailModal.jsx L46](frontend-react/src/components/admin/AntiRaggingDetailModal.jsx#L46) | auth + antiRaggingAccess | [assignCaseOfficer](backend/controllers/antiRaggingController.js#L254) · `User.findById`, `AntiRaggingCase.findById`, `AuditLog.create`, `caseRecord.save` |
| antiRagging8 · S04, S06 | [POST /anti-ragging/cases/:id/notes](backend/routes/antiRaggingRoutes.js#L18) | [AntiRaggingDashboard.jsx L119](frontend-react/src/pages/antiragging/AntiRaggingDashboard.jsx#L119), [AntiRaggingDetailModal.jsx L68](frontend-react/src/components/admin/AntiRaggingDetailModal.jsx#L68) | auth + antiRaggingAccess | [addInvestigationNote](backend/controllers/antiRaggingController.js#L205) · `AntiRaggingCase.findById`, `caseRecord.save` |
| antiRagging9 · S04, S06 | [POST /anti-ragging/cases/:id/actions](backend/routes/antiRaggingRoutes.js#L19) | [AntiRaggingDashboard.jsx L136](frontend-react/src/pages/antiragging/AntiRaggingDashboard.jsx#L136), [AntiRaggingDetailModal.jsx L79](frontend-react/src/components/admin/AntiRaggingDetailModal.jsx#L79) | auth + antiRaggingAccess | [recordActionTaken](backend/controllers/antiRaggingController.js#L230) · `AntiRaggingCase.findById`, `caseRecord.save` |
| antiRagging10 · C12, S05 | [POST /anti-ragging/cases/:id/evidence](backend/routes/antiRaggingRoutes.js#L20) | [AntiRaggingDetailModal.jsx L90](frontend-react/src/components/admin/AntiRaggingDetailModal.jsx#L90) | auth + antiRaggingAccess | [addEvidence](backend/controllers/antiRaggingController.js#L297) · `AntiRaggingCase.findById`, `AuditLog.create`, `caseRecord.save` |

### auth · 12 operations

| Route ID / workflows | HTTP and declaration | Client evidence | Authentication and route gate | Controller / service or model operations |
| --- | --- | --- | --- | --- |
| auth1 · A05 | [POST /auth/register](backend/routes/authRoutes.js#L11) | [AuthProvider.jsx L101](frontend-react/src/context/AuthProvider.jsx#L101) | Public entry / handler validation | [register](backend/controllers/authController.js#L12) |
| auth2 · A01 | [POST /auth/login](backend/routes/authRoutes.js#L12) | [AuthProvider.jsx L56](frontend-react/src/context/AuthProvider.jsx#L56) | Public entry / handler validation | [login](backend/controllers/authController.js#L19) → [getEffectivePermissions](backend/services/permissionService.js#L778) · `User.findOne`, `User.findById` |
| auth3 · A01 | [POST /auth/refresh](backend/routes/authRoutes.js#L13) | [api.js L126](frontend-react/src/services/api.js#L126) | Public entry / handler validation | [refresh](backend/controllers/authController.js#L166) · `User.findById`, `StudentRoster.findOne`, `user.save` |
| auth4 · A01 | [POST /auth/logout](backend/routes/authRoutes.js#L14) | [AuthProvider.jsx L118](frontend-react/src/context/AuthProvider.jsx#L118) | Public entry / handler validation | [logout](backend/controllers/authController.js#L308) · `User.findByIdAndUpdate` |
| auth5 · A01, G02 | [POST /auth/logout-all](backend/routes/authRoutes.js#L15) | No direct call located | auth | [logoutAllSessions](backend/controllers/authController.js#L348) · `User.findByIdAndUpdate`, `AuditLog.create` |
| auth6 · A01 | [GET /auth/me](backend/routes/authRoutes.js#L16) | [AuthProvider.jsx L42](frontend-react/src/context/AuthProvider.jsx#L42) | auth | [getMe](backend/controllers/authController.js#L118) · `User.findById` |
| auth7 · A04 | [POST /auth/admin/stepup/request](backend/routes/authRoutes.js#L19) | [StepUpDialog.jsx L45](frontend-react/src/components/admin/StepUpDialog.jsx#L45) | auth + mainAdminOnly | [requestAdminStepUpOTP](backend/controllers/otpController.js#L663) → [getSettings](backend/services/settingsService.js#L49) · `User.findById`, `OTP.findOne`, `OTP.findOneAndUpdate`, `AuditLog.create` |
| auth8 · A04 | [POST /auth/admin/stepup/verify](backend/routes/authRoutes.js#L20) | [StepUpDialog.jsx L59](frontend-react/src/components/admin/StepUpDialog.jsx#L59) | auth + mainAdminOnly | [verifyAdminStepUpOTP](backend/controllers/otpController.js#L727) → [getSettings](backend/services/settingsService.js#L49) · `User.findById`, `OTP.findOne`, `OTP.deleteOne`, `OTP.findOneAndUpdate`, `AuditLog.create` |
| auth9 · A02 | [POST /auth/student/send-otp](backend/routes/authRoutes.js#L23) | [Login.jsx L102](frontend-react/src/pages/Login.jsx#L102), [Login.jsx L174](frontend-react/src/pages/Login.jsx#L174) | Public entry / handler validation | [sendOTP](backend/controllers/otpController.js#L177) → [getSettings](backend/services/settingsService.js#L49) · `User.findOne`, `StudentRoster.findOne`, `OTP.findOne`, `OTP.findOneAndUpdate`, `roster.save` |
| auth10 · A02 | [POST /auth/student/verify-otp](backend/routes/authRoutes.js#L29) | [Login.jsx L133](frontend-react/src/pages/Login.jsx#L133) | Public entry / handler validation | [verifyOTP](backend/controllers/otpController.js#L303) → [atomicConvertRosterToRegistered](backend/services/roomOccupancyService.js#L251), [getSettings](backend/services/settingsService.js#L49) · `OTP.findOne`, `OTP.deleteOne`, `OTP.findOneAndUpdate`, `Student.findOne`, `StudentRoster.findOne` |
| auth11 · A02 | [POST /auth/student/complete-profile](backend/routes/authRoutes.js#L35) | [Login.jsx L207](frontend-react/src/pages/Login.jsx#L207) | auth | [completeProfile](backend/controllers/otpController.js#L486) · `Student.findById`, `Student.findByIdAndUpdate`, `StudentRoster.findOneAndUpdate` |
| auth12 · A03 | [PATCH /auth/student/update-info](backend/routes/authRoutes.js#L41) | [StudentProfile.jsx L85](frontend-react/src/pages/student/StudentProfile.jsx#L85) | auth | [updateInfo](backend/controllers/otpController.js#L569) → [checkRoomCapacity](backend/services/roomOccupancyService.js#L124), [assignStudentRoomAtomic](backend/services/roomOccupancyService.js#L325) · `Student.findById`, `Student.findByIdAndUpdate` |

### complaint · 28 operations

| Route ID / workflows | HTTP and declaration | Client evidence | Authentication and route gate | Controller / service or model operations |
| --- | --- | --- | --- | --- |
| complaint1 · C03 | [GET /complaints/analytics](backend/routes/complaintRoutes.js#L36) | [WardenOverview.jsx L28](frontend-react/src/pages/warden/WardenOverview.jsx#L28) | auth + warden + permission("reports:view") | [getAnalytics](backend/controllers/complaintController.js#L950) · `Complaint.aggregate` |
| complaint2 · C02 | [GET /complaints/check-duplicate](backend/routes/complaintRoutes.js#L39) | [QuickServiceReporter.jsx L81](frontend-react/src/components/hms/QuickServiceReporter.jsx#L81) | auth | [checkDuplicate](backend/controllers/complaintController.js#L1980) · `Student.findById`, `Complaint.findOne` |
| complaint3 · C01, D02, D05 | [GET /complaints/categories](backend/routes/complaintRoutes.js#L40) | [StudentComplaints.jsx L133](frontend-react/src/pages/student/StudentComplaints.jsx#L133), [DepartmentDetailModal.jsx L269](frontend-react/src/components/admin/DepartmentDetailModal.jsx#L269) | auth | [getActiveCategories](backend/controllers/complaintController.js#L2356) · `ComplaintCategory.find` |
| complaint4 · C01, D02 | [GET /complaints/departments](backend/routes/complaintRoutes.js#L41) | [StudentComplaints.jsx L118](frontend-react/src/pages/student/StudentComplaints.jsx#L118) | auth | [getActiveDepartments](backend/controllers/complaintController.js#L2318) · `Department.find` |
| complaint5 · C09 | [GET /complaints/wifi/queue](backend/routes/complaintRoutes.js#L42) | [WifiInchargeDashboard.jsx L88](frontend-react/src/pages/wifi/WifiInchargeDashboard.jsx#L88) | auth + wifiInchargeOnly | [getWifiQueue](backend/controllers/complaintController.js#L2089) · `Complaint.countDocuments`, `Complaint.find` |
| complaint6 · C09 | [PUT /complaints/wifi/:id/status](backend/routes/complaintRoutes.js#L43) | [WifiInchargeDashboard.jsx L136](frontend-react/src/pages/wifi/WifiInchargeDashboard.jsx#L136) | auth + wifiInchargeOnly | [updateWifiComplaintStatus](backend/controllers/complaintController.js#L2175) → [validateTransition](backend/services/complaintLifecycleService.js#L21), [checkVersionConflict](backend/services/complaintLifecycleService.js#L162) · `ComplaintEvent.create`, `Complaint.findById`, `complaint.save` |
| complaint7 · C01, C02, C12, S01, S03, D05 | [POST /complaints](backend/routes/complaintRoutes.js#L46) | [StudentComplaints.jsx L261](frontend-react/src/pages/student/StudentComplaints.jsx#L261), [QuickServiceReporter.jsx L120](frontend-react/src/components/hms/QuickServiceReporter.jsx#L120) | auth | [createComplaint](backend/controllers/complaintController.js#L120) → [processComplaintForIncidents](backend/services/incidentDetector.js#L31), [createNotification](backend/services/notificationService.js#L9), [getSettings](backend/services/settingsService.js#L49), [normalizePriority](backend/services/workloadRoutingService.js#L71) · `Department.findById`, `Department.findOne`, `Student.findById`, `User.findById`, `ComplaintCategory.findOne` |
| complaint8 · C01, C02, C03, S01, S03, G15 | [GET /complaints/my-complaints](backend/routes/complaintRoutes.js#L59) | [StudentComplaints.jsx L106](frontend-react/src/pages/student/StudentComplaints.jsx#L106), [StudentHome.jsx L25](frontend-react/src/pages/student/StudentHome.jsx#L25), [StudentRoom.jsx L22](frontend-react/src/pages/student/StudentRoom.jsx#L22) | auth | [getStudentComplaints](backend/controllers/complaintController.js#L621) · `Complaint.countDocuments`, `Complaint.find` |
| complaint9 · C03, C09 | [GET /complaints/:id/student-contact](backend/routes/complaintRoutes.js#L62) | [WifiInchargeDashboard.jsx L118](frontend-react/src/pages/wifi/WifiInchargeDashboard.jsx#L118), [RoomDetailDrawer.jsx L49](frontend-react/src/components/hms/RoomDetailDrawer.jsx#L49) | auth | [getStudentContact](backend/controllers/complaintController.js#L2031) · `Complaint.findById` |
| complaint10 · C07, C12, D05 | [POST /complaints/:id/feedback](backend/routes/complaintRoutes.js#L64) | [StudentComplaints.jsx L359](frontend-react/src/pages/student/StudentComplaints.jsx#L359) | auth | [submitFeedback](backend/controllers/complaintController.js#L1582) · `Complaint.findById`, `Student.findById`, `User.findById`, `ComplaintEvent.create`, `AuditLog.create` |
| complaint11 · C03 | [GET /complaints](backend/routes/complaintRoutes.js#L77) | No direct call located | auth + wardenOrStaff | [getAllComplaints](backend/controllers/complaintController.js#L780) → [getUserScope](backend/services/accessPolicy.js#L193) · `Department.findOne`, `Student.find`, `Complaint.countDocuments`, `Complaint.find` |
| complaint12 · C03, G15 | [GET /complaints/all](backend/routes/complaintRoutes.js#L78) | [InchargeDashboard.jsx L163](frontend-react/src/pages/InchargeDashboard.jsx#L163), [StaffHistory.jsx L34](frontend-react/src/pages/staff/StaffHistory.jsx#L34), [WardenComplaints.jsx L110](frontend-react/src/pages/warden/WardenComplaints.jsx#L110) | auth + wardenOrStaff | [getAllComplaints](backend/controllers/complaintController.js#L780) → [getUserScope](backend/services/accessPolicy.js#L193) · `Department.findOne`, `Student.find`, `Complaint.countDocuments`, `Complaint.find` |
| complaint13 · C02, C03 | [GET /complaints/:id](backend/routes/complaintRoutes.js#L79) | [ComplaintDetailModal.jsx L33](frontend-react/src/components/admin/ComplaintDetailModal.jsx#L33) | auth | [getComplaintById](backend/controllers/complaintController.js#L683) → [getUserScope](backend/services/accessPolicy.js#L193), [roomInScope](backend/services/accessPolicy.js#L232) · `Complaint.findById`, `AuditLog.create`, `ComplaintEvent.find` |
| complaint14 · C06, D05 | [PUT /complaints/:id/status](backend/routes/complaintRoutes.js#L80) | [StaffWork.jsx L217](frontend-react/src/pages/staff/StaffWork.jsx#L217) | auth + wardenOrStaff | [updateComplaintStatus](backend/controllers/complaintController.js#L1062) → [validateTransition](backend/services/complaintLifecycleService.js#L21), [validateStatusPermission](backend/services/complaintLifecycleService.js#L48), [checkVersionConflict](backend/services/complaintLifecycleService.js#L162), [notifyDepartmentStakeholders](backend/services/notificationService.js#L294) · `User.findById`, `ComplaintEvent.create`, `AuditLog.create`, `Complaint.findById`, `existingDoc.save` |
| complaint15 · C06 | [PATCH /complaints/:id/status](backend/routes/complaintRoutes.js#L81) | No direct call located | auth + wardenOrStaff | [updateComplaintStatus](backend/controllers/complaintController.js#L1062) → [validateTransition](backend/services/complaintLifecycleService.js#L21), [validateStatusPermission](backend/services/complaintLifecycleService.js#L48), [checkVersionConflict](backend/services/complaintLifecycleService.js#L162), [notifyDepartmentStakeholders](backend/services/notificationService.js#L294) · `User.findById`, `ComplaintEvent.create`, `AuditLog.create`, `Complaint.findById`, `existingDoc.save` |
| complaint16 · C08 | [DELETE /complaints/:id](backend/routes/complaintRoutes.js#L84) | No direct call located | auth + warden | [deleteComplaint](backend/controllers/complaintController.js#L1551) |
| complaint17 · C04 | [PUT /complaints/assign/:id](backend/routes/complaintRoutes.js#L85) | No direct call located | auth + wardenOrSupervisor | [assignComplaint](backend/controllers/complaintController.js#L1316) → [checkVersionConflict](backend/services/complaintLifecycleService.js#L162), [getActiveDelegationsForUser](backend/services/delegationService.js#L47), [createNotification](backend/services/notificationService.js#L9) · `User.findById`, `ComplaintEvent.create`, `AuditLog.create`, `Complaint.findById`, `existingComplaint.save` |
| complaint18 · C04 | [PATCH /complaints/:id/assign](backend/routes/complaintRoutes.js#L86) | [WardenComplaints.jsx L164](frontend-react/src/pages/warden/WardenComplaints.jsx#L164) | auth + wardenOrSupervisor | [assignComplaint](backend/controllers/complaintController.js#L1316) → [checkVersionConflict](backend/services/complaintLifecycleService.js#L162), [getActiveDelegationsForUser](backend/services/delegationService.js#L47), [createNotification](backend/services/notificationService.js#L9) · `User.findById`, `ComplaintEvent.create`, `AuditLog.create`, `Complaint.findById`, `existingComplaint.save` |
| complaint19 · C04 | [PUT /complaints/:id/assign](backend/routes/complaintRoutes.js#L87) | No direct call located | auth + wardenOrSupervisor | [assignComplaint](backend/controllers/complaintController.js#L1316) → [checkVersionConflict](backend/services/complaintLifecycleService.js#L162), [getActiveDelegationsForUser](backend/services/delegationService.js#L47), [createNotification](backend/services/notificationService.js#L9) · `User.findById`, `ComplaintEvent.create`, `AuditLog.create`, `Complaint.findById`, `existingComplaint.save` |
| complaint20 · C04 | [POST /complaints/:id/reassign](backend/routes/complaintRoutes.js#L88) | [ComplaintDetailModal.jsx L51](frontend-react/src/components/admin/ComplaintDetailModal.jsx#L51) | auth + wardenOrSupervisor | [reassignComplaint](backend/controllers/complaintController.js#L2285) → [reassignComplaint](backend/services/workloadRoutingService.js#L610) |
| complaint21 · C05 | [POST /complaints/:id/change-department](backend/routes/complaintRoutes.js#L89) | [ComplaintDetailModal.jsx L64](frontend-react/src/components/admin/ComplaintDetailModal.jsx#L64) | auth + wardenOrSupervisor | [changeDepartment](backend/controllers/complaintController.js#L2388) · `Department.findById`, `ComplaintEvent.create`, `AuditLog.create`, `Complaint.findById`, `complaint.save` |
| complaint22 · C05 | [POST /complaints/:id/admin-note](backend/routes/complaintRoutes.js#L90) | [ComplaintDetailModal.jsx L78](frontend-react/src/components/admin/ComplaintDetailModal.jsx#L78) | auth + wardenOrSupervisor | [addAdminNote](backend/controllers/complaintController.js#L2450) · `AuditLog.create`, `complaint.save` |
| complaint23 · C08 | [POST /complaints/:id/administrative-close](backend/routes/complaintRoutes.js#L91) | No direct call located | auth + wardenOrSupervisor | [administrativeCloseComplaint](backend/controllers/complaintController.js#L1732) → [getActiveDelegationsForUser](backend/services/delegationService.js#L47) · `ComplaintEvent.create`, `AuditLog.create`, `Complaint.findById`, `complaint.save` |
| complaint24 · C11 | [POST /complaints/trigger-escalations](backend/routes/complaintRoutes.js#L92) | No direct call located | auth + wardenOrSupervisor + permission("escalations:trigger") | [Inline route logic](backend/routes/complaintRoutes.js#L92) → [evaluateEscalations](backend/services/escalationService.js#L19) |
| complaint25 · C05 | [PATCH /complaints/:id/priority](backend/routes/complaintRoutes.js#L101) | No direct call located | auth + wardenOrSupervisor | [updateComplaintPriority](backend/controllers/complaintController.js#L2499) → [normalizePriority](backend/services/workloadRoutingService.js#L71), [resolveDeadlines](backend/services/workloadRoutingService.js#L117) · `ComplaintEvent.create`, `AuditLog.create`, `Complaint.findById`, `complaint.save` |
| complaint26 · C05 | [PUT /complaints/:id/priority](backend/routes/complaintRoutes.js#L102) | No direct call located | auth + wardenOrSupervisor | [updateComplaintPriority](backend/controllers/complaintController.js#L2499) → [normalizePriority](backend/services/workloadRoutingService.js#L71), [resolveDeadlines](backend/services/workloadRoutingService.js#L117) · `ComplaintEvent.create`, `AuditLog.create`, `Complaint.findById`, `complaint.save` |
| complaint27 · C11 | [POST /complaints/run-overdue-checks](backend/routes/complaintRoutes.js#L103) | No direct call located | auth + wardenOrSupervisor | [runOverdueChecks](backend/controllers/complaintController.js#L2580) → [checkOverdueAcknowledgements](backend/services/workloadRoutingService.js#L775), [checkSLABreaches](backend/services/workloadRoutingService.js#L840) · `Complaint.countDocuments` |
| complaint28 · C07 | [POST /complaints/:id/reopen](backend/routes/complaintRoutes.js#L104) | No direct call located | auth | [reopenComplaint](backend/controllers/complaintController.js#L1844) → [validateStatusPermission](backend/services/complaintLifecycleService.js#L48), [checkVersionConflict](backend/services/complaintLifecycleService.js#L162) · `User.findById`, `ComplaintEvent.create`, `AuditLog.create`, `Complaint.findById`, `complaint.save` |

### departmentStaff · 17 operations

| Route ID / workflows | HTTP and declaration | Client evidence | Authentication and route gate | Controller / service or model operations |
| --- | --- | --- | --- | --- |
| departmentStaff1 · C01, D02, D03 | [GET /staff/department-info](backend/routes/departmentStaffRoutes.js#L10) | [StaffLayout.jsx L21](frontend-react/src/pages/staff/StaffLayout.jsx#L21), [StaffWork.jsx L57](frontend-react/src/pages/staff/StaffWork.jsx#L57) | auth + wifiInchargeOrWarden | [getMyDepartmentInfo](backend/controllers/departmentStaffController.js#L45) · `User.findById`, `Department.findOne`, `User.countDocuments` |
| departmentStaff2 · C01, D03, G15 | [GET /staff/department-complaints](backend/routes/departmentStaffRoutes.js#L11) | [StaffWork.jsx L73](frontend-react/src/pages/staff/StaffWork.jsx#L73) | auth + wifiInchargeOrWarden | [getDepartmentComplaints](backend/controllers/departmentStaffController.js#L111) · `User.findById`, `Department.findOne`, `Complaint.countDocuments`, `Complaint.find` |
| departmentStaff3 · C04, D03 | [GET /staff/department-colleagues](backend/routes/departmentStaffRoutes.js#L12) | [StaffWork.jsx L81](frontend-react/src/pages/staff/StaffWork.jsx#L81) | auth + wifiInchargeOrWarden | [getDepartmentColleagues](backend/controllers/departmentStaffController.js#L243) · `User.findById`, `User.find` |
| departmentStaff4 · C04 | [POST /staff/complaint/:id/claim](backend/routes/departmentStaffRoutes.js#L13) | [StaffWork.jsx L160](frontend-react/src/pages/staff/StaffWork.jsx#L160) | auth + wifiInchargeOrWarden | [claimComplaint](backend/controllers/departmentStaffController.js#L281) · `User.findById`, `Complaint.findById`, `Department.findById`, `Complaint.countDocuments`, `Complaint.findOneAndUpdate` |
| departmentStaff5 · C04 | [POST /staff/complaint/:id/assign](backend/routes/departmentStaffRoutes.js#L14) | [StaffWork.jsx L179](frontend-react/src/pages/staff/StaffWork.jsx#L179) | auth + wifiInchargeOrWarden | [assignDepartmentComplaint](backend/controllers/departmentStaffController.js#L419) → [broadcastNotification](backend/services/notificationService.js#L245) · `User.findById`, `Complaint.findById`, `ComplaintEvent.create`, `complaint.save` |
| departmentStaff6 · C03 | [GET /staff/my-jobs](backend/routes/departmentStaffRoutes.js#L16) | No direct call located | auth + wifiInchargeOrWarden | [getMyAssignedJobs](backend/controllers/departmentStaffController.js#L523) · `Complaint.find` |
| departmentStaff7 · C03 | [GET /staff/my-history](backend/routes/departmentStaffRoutes.js#L17) | No direct call located | auth + wifiInchargeOrWarden | [getMyWorkHistory](backend/controllers/departmentStaffController.js#L566) · `Complaint.find` |
| departmentStaff8 · G07 | [PATCH /staff/my-availability](backend/routes/departmentStaffRoutes.js#L18) | No direct call located | auth + wifiInchargeOrWarden | [updateMyAvailability](backend/controllers/departmentStaffController.js#L1000) → [updateEmployeeAvailability](backend/services/staffLifecycleService.js#L895) |
| departmentStaff9 · G07 | [PUT /staff/my-availability](backend/routes/departmentStaffRoutes.js#L19) | No direct call located | auth + wifiInchargeOrWarden | [updateMyAvailability](backend/controllers/departmentStaffController.js#L1000) → [updateEmployeeAvailability](backend/services/staffLifecycleService.js#L895) |
| departmentStaff10 · C06 | [POST /staff/complaint/:id/accept](backend/routes/departmentStaffRoutes.js#L20) | No direct call located | auth + wifiInchargeOrWarden | [acceptJob](backend/controllers/departmentStaffController.js#L600) · `Complaint.findOne`, `ComplaintEvent.create`, `Complaint.findById`, `complaint.save` |
| departmentStaff11 · C06 | [POST /staff/complaint/:id/start](backend/routes/departmentStaffRoutes.js#L21) | [StaffWork.jsx L215](frontend-react/src/pages/staff/StaffWork.jsx#L215) | auth + wifiInchargeOrWarden | [startWork](backend/controllers/departmentStaffController.js#L652) · `Complaint.findById`, `ComplaintEvent.create`, `complaint.save` |
| departmentStaff12 · C06 | [POST /staff/complaint/:id/start-work](backend/routes/departmentStaffRoutes.js#L22) | No direct call located | auth + wifiInchargeOrWarden | [startWork](backend/controllers/departmentStaffController.js#L652) · `Complaint.findById`, `ComplaintEvent.create`, `complaint.save` |
| departmentStaff13 · C06 | [POST /staff/complaint/:id/note](backend/routes/departmentStaffRoutes.js#L23) | No direct call located | auth + wifiInchargeOrWarden | [addWorkNote](backend/controllers/departmentStaffController.js#L746) · `Complaint.findOne`, `ComplaintEvent.create`, `complaint.save` |
| departmentStaff14 · C06 | [POST /staff/complaint/:id/delay](backend/routes/departmentStaffRoutes.js#L24) | No direct call located | auth + wifiInchargeOrWarden | [recordDelay](backend/controllers/departmentStaffController.js#L908) · `Complaint.findById`, `ComplaintEvent.create`, `complaint.save` |
| departmentStaff15 · C06, D05 | [POST /staff/complaint/:id/complete](backend/routes/departmentStaffRoutes.js#L25) | [StaffWork.jsx L240](frontend-react/src/pages/staff/StaffWork.jsx#L240) | auth + wifiInchargeOrWarden | [completeWork](backend/controllers/departmentStaffController.js#L782) → [broadcastNotification](backend/services/notificationService.js#L245) · `Complaint.findById`, `ComplaintEvent.create`, `AuditLog.create`, `complaint.save` |
| departmentStaff16 · C06 | [POST /staff/complaint/:id/complete-work](backend/routes/departmentStaffRoutes.js#L26) | No direct call located | auth + wifiInchargeOrWarden | [completeWork](backend/controllers/departmentStaffController.js#L782) → [broadcastNotification](backend/services/notificationService.js#L245) · `Complaint.findById`, `ComplaintEvent.create`, `AuditLog.create`, `complaint.save` |
| departmentStaff17 · C03 | [GET /staff/complaint/:id/events](backend/routes/departmentStaffRoutes.js#L27) | [MainAdminDashboard.jsx L651](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L651) | auth + wifiInchargeOrWarden | [getComplaintTimeline](backend/controllers/departmentStaffController.js#L963) · `Complaint.findById`, `ComplaintEvent.find` |

### incharge · 22 operations

| Route ID / workflows | HTTP and declaration | Client evidence | Authentication and route gate | Controller / service or model operations |
| --- | --- | --- | --- | --- |
| incharge1 · G12 | [GET /incharge/operational-dashboard](backend/routes/inchargeRoutes.js#L20) | No direct call located | auth + seniorManagement | [getOperationalDashboard](backend/controllers/inchargeDashboardController.js#L1118) · `User.find`, `Complaint.find`, `Complaint.aggregate`, `Department.find`, `Complaint.countDocuments` |
| incharge2 · G12 | [GET /incharge/overview](backend/routes/inchargeRoutes.js#L23) | [inchargeApi.js L13](frontend-react/src/services/inchargeApi.js#L13) | auth + seniorManagement | [getOverview](backend/controllers/inchargeDashboardController.js#L34) · `User.countDocuments`, `Room.find`, `Complaint.aggregate`, `Complaint.countDocuments` |
| incharge3 · G12 | [GET /incharge/complaint-analytics](backend/routes/inchargeRoutes.js#L24) | [inchargeApi.js L18](frontend-react/src/services/inchargeApi.js#L18) | auth + seniorManagement | [getComplaintAnalytics](backend/controllers/inchargeDashboardController.js#L138) · `Complaint.aggregate` |
| incharge4 · G12 | [GET /incharge/staff-performance](backend/routes/inchargeRoutes.js#L25) | [inchargeApi.js L20](frontend-react/src/services/inchargeApi.js#L20) | auth + seniorManagement | [getStaffPerformance](backend/controllers/inchargeDashboardController.js#L240) · `User.find`, `Complaint.aggregate` |
| incharge5 · G12 | [GET /incharge/warden-performance](backend/routes/inchargeRoutes.js#L26) | [inchargeApi.js L21](frontend-react/src/services/inchargeApi.js#L21) | auth + seniorManagement | [getWardenPerformance](backend/controllers/inchargeDashboardController.js#L315) · `User.find`, `Complaint.countDocuments`, `Complaint.aggregate` |
| incharge6 · G12 | [GET /incharge/room-analytics](backend/routes/inchargeRoutes.js#L27) | [inchargeApi.js L22](frontend-react/src/services/inchargeApi.js#L22) | auth + seniorManagement | [getRoomAnalytics](backend/controllers/inchargeDashboardController.js#L377) · `Room.find`, `Complaint.aggregate` |
| incharge7 · G12 | [GET /incharge/student-analytics](backend/routes/inchargeRoutes.js#L28) | [inchargeApi.js L23](frontend-react/src/services/inchargeApi.js#L23) | auth + seniorManagement | [getStudentAnalytics](backend/controllers/inchargeDashboardController.js#L431) · `User.aggregate`, `User.countDocuments` |
| incharge8 · G12 | [GET /incharge/repeat-analysis](backend/routes/inchargeRoutes.js#L29) | [inchargeApi.js L24](frontend-react/src/services/inchargeApi.js#L24) | auth + seniorManagement | [getRepeatAnalysis](backend/controllers/inchargeDashboardController.js#L457) · `Complaint.aggregate` |
| incharge9 · G12 | [GET /incharge/kpis](backend/routes/inchargeRoutes.js#L30) | [inchargeApi.js L25](frontend-react/src/services/inchargeApi.js#L25) | auth + seniorManagement | [getKPIs](backend/controllers/inchargeDashboardController.js#L508) · `Complaint.countDocuments`, `Complaint.aggregate`, `Room.countDocuments` |
| incharge10 · G12 | [GET /incharge/predictive](backend/routes/inchargeRoutes.js#L31) | [inchargeApi.js L26](frontend-react/src/services/inchargeApi.js#L26) | auth + seniorManagement | [getPredictiveInsights](backend/controllers/inchargeDashboardController.js#L589) · `Complaint.aggregate` |
| incharge11 · G12 | [GET /incharge/maintenance](backend/routes/inchargeRoutes.js#L32) | [inchargeApi.js L27](frontend-react/src/services/inchargeApi.js#L27) | auth + seniorManagement | [getMaintenanceInsights](backend/controllers/inchargeDashboardController.js#L650) · `Complaint.aggregate` |
| incharge12 · G12 | [GET /incharge/heatmap](backend/routes/inchargeRoutes.js#L33) | [inchargeApi.js L28](frontend-react/src/services/inchargeApi.js#L28) | auth + seniorManagement | [getHeatmap](backend/controllers/inchargeDashboardController.js#L691) · `Complaint.aggregate` |
| incharge13 · G12 | [GET /incharge/student-complaint-correlation](backend/routes/inchargeRoutes.js#L34) | [inchargeApi.js L29](frontend-react/src/services/inchargeApi.js#L29) | auth + seniorManagement | [getStudentComplaintCorrelation](backend/controllers/inchargeDashboardController.js#L760) · `Complaint.aggregate` |
| incharge14 · G12 | [GET /incharge/monthly-trend](backend/routes/inchargeRoutes.js#L35) | [inchargeApi.js L30](frontend-react/src/services/inchargeApi.js#L30) | auth + seniorManagement | [getMonthlyTrend](backend/controllers/inchargeDashboardController.js#L786) · `Complaint.aggregate` |
| incharge15 · G12 | [GET /incharge/sla-breaches](backend/routes/inchargeRoutes.js#L38) | [inchargeApi.js L31](frontend-react/src/services/inchargeApi.js#L31) | auth + seniorManagement | [getSLABreaches](backend/controllers/inchargeDashboardController.js#L831) · `Complaint.find` |
| incharge16 · G12 | [GET /incharge/comparison](backend/routes/inchargeRoutes.js#L39) | [inchargeApi.js L32](frontend-react/src/services/inchargeApi.js#L32) | auth + seniorManagement | [getComparison](backend/controllers/inchargeDashboardController.js#L878) · `Complaint.aggregate` |
| incharge17 · G12 | [GET /incharge/top-complainers](backend/routes/inchargeRoutes.js#L40) | [inchargeApi.js L33](frontend-react/src/services/inchargeApi.js#L33) | auth + seniorManagement | [getTopComplainers](backend/controllers/inchargeDashboardController.js#L940) · `Complaint.aggregate` |
| incharge18 · G12 | [GET /incharge/drill-down](backend/routes/inchargeRoutes.js#L41) | [inchargeApi.js L34](frontend-react/src/services/inchargeApi.js#L34) | auth + seniorManagement | [getDrillDown](backend/controllers/inchargeDashboardController.js#L971) · `Complaint.find` |
| incharge19 · G12 | [GET /incharge/kanban](backend/routes/inchargeRoutes.js#L42) | [inchargeApi.js L35](frontend-react/src/services/inchargeApi.js#L35) | auth + seniorManagement | [getKanban](backend/controllers/inchargeDashboardController.js#L1056) · `Complaint.find`, `Complaint.countDocuments` |
| incharge20 · G10 | [GET /incharge/announcements](backend/routes/inchargeRoutes.js#L45) | [inchargeApi.js L36](frontend-react/src/services/inchargeApi.js#L36) | auth + seniorManagement | [getAnnouncements](backend/controllers/inchargeDashboardController.js#L1016) · `Announcement.find` |
| incharge21 · G10 | [POST /incharge/announcements](backend/routes/inchargeRoutes.js#L46) | [inchargeApi.js L37](frontend-react/src/services/inchargeApi.js#L37) | auth + seniorManagement | [createAnnouncement](backend/controllers/inchargeDashboardController.js#L1028) · `Announcement.create`, `Announcement.findById` |
| incharge22 · G10 | [DELETE /incharge/announcements/:id](backend/routes/inchargeRoutes.js#L47) | [inchargeApi.js L38](frontend-react/src/services/inchargeApi.js#L38) | auth + seniorManagement | [deleteAnnouncement](backend/controllers/inchargeDashboardController.js#L1042) · `Announcement.findByIdAndDelete` |

### incident · 13 operations

| Route ID / workflows | HTTP and declaration | Client evidence | Authentication and route gate | Controller / service or model operations |
| --- | --- | --- | --- | --- |
| incident1 · C10 | [POST /incidents](backend/routes/incidentRoutes.js#L21) | No direct call located | auth + warden | [createIncident](backend/controllers/incidentController.js#L10) · `Complaint.find`, `Complaint.updateMany`, `Incident.findById`, `incident.save` |
| incident2 · C10 | [GET /incidents](backend/routes/incidentRoutes.js#L22) | [SharedIncidentModal.jsx L38](frontend-react/src/components/hms/SharedIncidentModal.jsx#L38) | auth + warden | [getAllIncidents](backend/controllers/incidentController.js#L74) · `Incident.find` |
| incident3 · C10 | [GET /incidents/:id](backend/routes/incidentRoutes.js#L23) | [SharedIncidentModal.jsx L76](frontend-react/src/components/hms/SharedIncidentModal.jsx#L76) | auth + warden | [getIncidentById](backend/controllers/incidentController.js#L98) · `Incident.findById` |
| incident4 · C10 | [PUT /incidents/:id/confirm](backend/routes/incidentRoutes.js#L24) | [SharedIncidentModal.jsx L45](frontend-react/src/components/hms/SharedIncidentModal.jsx#L45) | auth + warden | [confirmIncident](backend/controllers/incidentController.js#L118) · `Incident.findById`, `incident.save` |
| incident5 · C10 | [PUT /incidents/:id/reject](backend/routes/incidentRoutes.js#L25) | [SharedIncidentModal.jsx L58](frontend-react/src/components/hms/SharedIncidentModal.jsx#L58) | auth + warden | [rejectIncident](backend/controllers/incidentController.js#L155) · `Incident.findById`, `Complaint.updateMany`, `incident.save` |
| incident6 · C10 | [PUT /incidents/:id/status](backend/routes/incidentRoutes.js#L26) | No direct call located | auth + warden | [updateIncidentStatus](backend/controllers/incidentController.js#L190) · `Incident.findById`, `incident.save` |
| incident7 · C10 | [POST /incidents/:id/progress](backend/routes/incidentRoutes.js#L27) | No direct call located | auth + warden | [Inline route logic](backend/routes/incidentRoutes.js#L27) |
| incident8 · C10 | [PUT /incidents/:id/progress](backend/routes/incidentRoutes.js#L28) | No direct call located | auth + warden | [Inline route logic](backend/routes/incidentRoutes.js#L28) |
| incident9 · C10 | [PUT /incidents/:id/restoration](backend/routes/incidentRoutes.js#L29) | No direct call located | auth + warden | [Inline route logic](backend/routes/incidentRoutes.js#L29) |
| incident10 · C10 | [PUT /incidents/:id/assign](backend/routes/incidentRoutes.js#L30) | No direct call located | auth + warden | [assignIncident](backend/controllers/incidentController.js#L228) · `Incident.findById`, `User.findById`, `incident.save` |
| incident11 · C10 | [PUT /incidents/:id/unlink-complaint](backend/routes/incidentRoutes.js#L31) | [SharedIncidentModal.jsx L71](frontend-react/src/components/hms/SharedIncidentModal.jsx#L71) | auth + warden | [unlinkComplaint](backend/controllers/incidentController.js#L272) · `Complaint.findById`, `Incident.findById`, `Complaint.find`, `complaint.save`, `incident.save` |
| incident12 · C10 | [POST /incidents/:id/resolve](backend/routes/incidentRoutes.js#L32) | [SharedIncidentModal.jsx L95](frontend-react/src/components/hms/SharedIncidentModal.jsx#L95) | auth + warden | [resolveIncident](backend/controllers/incidentController.js#L317) · `Incident.findById`, `complaint.save`, `incident.save` |
| incident13 · C10 | [PUT /incidents/:id/resolve](backend/routes/incidentRoutes.js#L33) | No direct call located | auth + warden | [resolveIncident](backend/controllers/incidentController.js#L317) · `Incident.findById`, `complaint.save`, `incident.save` |

### mainAdmin · 96 operations

| Route ID / workflows | HTTP and declaration | Client evidence | Authentication and route gate | Controller / service or model operations |
| --- | --- | --- | --- | --- |
| mainAdmin1 · D01 | [GET /admin/departments](backend/routes/mainAdminRoutes.js#L33) | [InchargeDashboard.jsx L95](frontend-react/src/pages/InchargeDashboard.jsx#L95), [MainAdminDashboard.jsx L270](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L270), [WardenLayout.jsx L21](frontend-react/src/pages/warden/WardenLayout.jsx#L21) | auth + wardenOrStaff | [getAllDepartments](backend/controllers/mainAdminController.js#L73) · `Department.find`, `User.find`, `Complaint.countDocuments` |
| mainAdmin2 · D01 | [GET /admin/departments/:id](backend/routes/mainAdminRoutes.js#L34) | [DepartmentDetailModal.jsx L171](frontend-react/src/components/admin/DepartmentDetailModal.jsx#L171) | auth + wardenOrStaff | [getDepartmentById](backend/controllers/mainAdminController.js#L132) → [calculateEmployeeWorkload](backend/services/workloadRoutingService.js#L145) · `Department.findById`, `User.find`, `Complaint.countDocuments`, `Complaint.find`, `ComplaintEvent.find` |
| mainAdmin3 · D04 | [GET /admin/departments/:id/dependencies](backend/routes/mainAdminRoutes.js#L35) | [DepartmentStatusConfirmDialog.jsx L26](frontend-react/src/components/admin/DepartmentStatusConfirmDialog.jsx#L26) | auth + mainAdminOnly + permission("departments:view") | [getDepartmentDependencies](backend/controllers/mainAdminController.js#L753) · `Department.findById`, `User.countDocuments`, `Complaint.find`, `Complaint.countDocuments`, `ComplaintCategory.countDocuments` |
| mainAdmin4 · D04 | [GET /admin/departments/:id/readiness](backend/routes/mainAdminRoutes.js#L36) | No direct call located | auth + mainAdminOnly + permission("departments:view") | [getDepartmentReadinessAdmin](backend/controllers/mainAdminController.js#L881) · `Department.findById` |
| mainAdmin5 · D04, G13 | [GET /admin/departments/:id/history](backend/routes/mainAdminRoutes.js#L37) | No direct call located | auth + managementOnly + permission("departments:view") | [getDepartmentHistory](backend/controllers/mainAdminController.js#L336) · `Department.findById`, `Complaint.find`, `ComplaintEvent.find`, `AuditLog.find` |
| mainAdmin6 · D01 | [POST /admin/departments](backend/routes/mainAdminRoutes.js#L38) | [MainAdminDashboard.jsx L525](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L525) | auth + mainAdminOnly + permission("departments:create") | [createDepartment](backend/controllers/mainAdminController.js#L408) · `Department.findOne`, `Department.create`, `User.findByIdAndUpdate`, `DashboardInstance.findOneAndUpdate`, `ComplaintCategory.find` |
| mainAdmin7 · D02 | [PATCH /admin/departments/:id](backend/routes/mainAdminRoutes.js#L39) | [DepartmentDetailModal.jsx L348](frontend-react/src/components/admin/DepartmentDetailModal.jsx#L348) | auth + mainAdminOnly + permission("departments:edit") | [updateDepartment](backend/controllers/mainAdminController.js#L518) · `Department.findById`, `ComplaintCategory.findOne`, `Department.countDocuments`, `User.findById`, `DashboardInstance.updateMany` |
| mainAdmin8 · D04 | [POST /admin/departments/:id/toggle-status](backend/routes/mainAdminRoutes.js#L40) | [DepartmentStatusConfirmDialog.jsx L33](frontend-react/src/components/admin/DepartmentStatusConfirmDialog.jsx#L33) | auth + mainAdminOnly + permission("departments:configure") | [toggleDepartmentStatus](backend/controllers/mainAdminController.js#L896) · `Department.findById`, `ComplaintCategory.updateMany`, `User.countDocuments`, `Complaint.countDocuments`, `AuditLog.create` |
| mainAdmin9 · D04 | [POST /admin/departments/:id/retire](backend/routes/mainAdminRoutes.js#L41) | No direct call located | auth + mainAdminOnly + permission("departments:configure") | [retireDepartmentAdmin](backend/controllers/mainAdminController.js#L5239) · `Department.findById`, `Complaint.find`, `ComplaintCategory.find`, `Department.findOne`, `ComplaintCategory.updateMany` |
| mainAdmin10 · D03 | [POST /admin/departments/:id/assign-staff](backend/routes/mainAdminRoutes.js#L42) | [AddStaffModal.jsx L251](frontend-react/src/components/admin/AddStaffModal.jsx#L251), [DepartmentDetailModal.jsx L300](frontend-react/src/components/admin/DepartmentDetailModal.jsx#L300) | auth + mainAdminOnly + permission("departments:edit") | [assignStaffToDepartment](backend/controllers/mainAdminController.js#L976) · `Department.findById`, `User.find`, `User.updateMany`, `AuditLog.create` |
| mainAdmin11 · D03 | [POST /admin/departments/:id/remove-staff](backend/routes/mainAdminRoutes.js#L43) | [DepartmentDetailModal.jsx L326](frontend-react/src/components/admin/DepartmentDetailModal.jsx#L326) | auth + mainAdminOnly + permission("departments:edit") | [removeStaffFromDepartment](backend/controllers/mainAdminController.js#L1044) · `Department.findById`, `User.findById`, `AuditLog.create`, `dept.save`, `staff.save` |
| mainAdmin12 · D03 | [POST /admin/departments/:id/supervisor](backend/routes/mainAdminRoutes.js#L44) | [DepartmentDetailModal.jsx L337](frontend-react/src/components/admin/DepartmentDetailModal.jsx#L337) | auth + mainAdminOnly + permission("staff:supervisor_toggle") | [setDepartmentSupervisor](backend/controllers/mainAdminController.js#L1079) · `Department.findById`, `Department.countDocuments`, `User.findById`, `AuditLog.create`, `prevUser.save` |
| mainAdmin13 · D01 | [GET /admin/templates](backend/routes/mainAdminRoutes.js#L47) | No direct call located | auth + managementOnly | [getAllTemplates](backend/controllers/mainAdminController.js#L1151) · `DashboardTemplate.find` |
| mainAdmin14 · D01 | [GET /admin/instances](backend/routes/mainAdminRoutes.js#L48) | No direct call located | auth + managementOnly | [getAllInstances](backend/controllers/mainAdminController.js#L1160) · `DashboardInstance.find` |
| mainAdmin15 · D01 | [POST /admin/instances](backend/routes/mainAdminRoutes.js#L49) | No direct call located | auth + mainAdminOnly | [createInstance](backend/controllers/mainAdminController.js#L1178) · `DashboardInstance.create` |
| mainAdmin16 · G01 | [GET /admin/users](backend/routes/mainAdminRoutes.js#L52) | [AccessClearancesView.jsx L27](frontend-react/src/components/admin/AccessClearancesView.jsx#L27) | auth + mainAdminOnly + permission("users:view") | [getAllUsers](backend/controllers/mainAdminController.js#L2728) · `RolePermission.find`, `User.countDocuments`, `User.find`, `Department.findOne` |
| mainAdmin17 · G01 | [GET /admin/users/:id](backend/routes/mainAdminRoutes.js#L53) | [UserDetailModal.jsx L132](frontend-react/src/components/admin/UserDetailModal.jsx#L132) | auth + mainAdminOnly + permission("users:view") | [getUserById](backend/controllers/mainAdminController.js#L2905) · `User.findById`, `Complaint.find`, `AuditLog.find` |
| mainAdmin18 · G01 | [POST /admin/users](backend/routes/mainAdminRoutes.js#L54) | [CreateUserModal.jsx L156](frontend-react/src/components/admin/CreateUserModal.jsx#L156) | auth + mainAdminOnly + permission("users:create") | [createUser](backend/controllers/mainAdminController.js#L2951) → [syncRoomOccupancy](backend/services/roomOccupancyService.js#L21) · `User.findOne`, `Student.findOne`, `RoomOccupancy.updateOne`, `RoomOccupancy.findOneAndUpdate`, `StudentRoster.findOneAndUpdate` |
| mainAdmin19 · G01 | [PATCH /admin/users/:id](backend/routes/mainAdminRoutes.js#L55) | [UserDetailModal.jsx L201](frontend-react/src/components/admin/UserDetailModal.jsx#L201) | auth + mainAdminOnly + permission("users:edit") | [updateUser](backend/controllers/mainAdminController.js#L3349) → [assignStudentRoomAtomic](backend/services/roomOccupancyService.js#L325) · `User.findById`, `User.countDocuments`, `User.findOne`, `AuditLog.create`, `user.save` |
| mainAdmin20 · G01 | [PATCH /admin/users/:id/status](backend/routes/mainAdminRoutes.js#L56) | [UserDetailModal.jsx L218](frontend-react/src/components/admin/UserDetailModal.jsx#L218) | auth + mainAdminOnly + permission("users:deactivate") | [updateUserStatus](backend/controllers/mainAdminController.js#L3548) → [broadcastNotification](backend/services/notificationService.js#L245), [vacateStudentRoomAtomic](backend/services/roomOccupancyService.js#L441), [deactivateStaffAccount](backend/services/staffLifecycleService.js#L386) · `User.findById`, `User.countDocuments`, `AuditLog.create`, `user.save` |
| mainAdmin21 · G02 | [POST /admin/users/:id/reset-password](backend/routes/mainAdminRoutes.js#L57) | [UserDetailModal.jsx L240](frontend-react/src/components/admin/UserDetailModal.jsx#L240) | auth + mainAdminOnly + permission("users:reset_password") + requireRecentStepUp() | [adminResetUserPassword](backend/controllers/mainAdminController.js#L3647) · `User.findById`, `AuditLog.create`, `user.save` |
| mainAdmin22 · G02 | [POST /admin/users/:id/revoke-sessions](backend/routes/mainAdminRoutes.js#L58) | No direct call located | auth + mainAdminOnly + permission("system:evict_sessions") + requireRecentStepUp() | [revokeUserSessionsAdmin](backend/controllers/mainAdminController.js#L5214) · `User.findById`, `AuditLog.create`, `user.save` |
| mainAdmin23 · G03 | [GET /admin/permissions/matrix](backend/routes/mainAdminRoutes.js#L61) | [MainAdminDashboard.jsx L264](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L264), [CreateUserModal.jsx L24](frontend-react/src/components/admin/CreateUserModal.jsx#L24), [DepartmentDetailModal.jsx L250](frontend-react/src/components/admin/DepartmentDetailModal.jsx#L250) | auth + mainAdminOnly + permission("roles:manage") | [getPermissionMatrix](backend/controllers/permissionController.js#L21) → [getRolePermissions](backend/services/permissionService.js#L762), [getAllConfiguredRoles](backend/services/permissionService.js#L864) |
| mainAdmin24 · G03 | [POST /admin/permissions/roles/custom](backend/routes/mainAdminRoutes.js#L62) | [RolePermissionMatrixView.jsx L151](frontend-react/src/components/admin/RolePermissionMatrixView.jsx#L151) | auth + mainAdminOnly + permission("roles:manage") + requireRecentStepUp() | [createCustomRole](backend/controllers/permissionController.js#L118) → [createCustomRole](backend/services/permissionService.js#L891) |
| mainAdmin25 · G03 | [DELETE /admin/permissions/roles/custom/:role](backend/routes/mainAdminRoutes.js#L63) | [RolePermissionMatrixView.jsx L166](frontend-react/src/components/admin/RolePermissionMatrixView.jsx#L166) | auth + mainAdminOnly + permission("roles:manage") + requireRecentStepUp() | [deleteCustomRole](backend/controllers/permissionController.js#L140) → [deleteCustomRole](backend/services/permissionService.js#L955) |
| mainAdmin26 · G03 | [POST /admin/permissions/role/toggle](backend/routes/mainAdminRoutes.js#L64) | [RolePermissionMatrixView.jsx L120](frontend-react/src/components/admin/RolePermissionMatrixView.jsx#L120) | auth + mainAdminOnly + permission("roles:manage") + requireRecentStepUp() | [toggleRolePermission](backend/controllers/permissionController.js#L49) → [getAllConfiguredRoles](backend/services/permissionService.js#L864), [setRolePermission](backend/services/permissionService.js#L1021) |
| mainAdmin27 · G03 | [POST /admin/permissions/role/restore-defaults](backend/routes/mainAdminRoutes.js#L65) | [RolePermissionMatrixView.jsx L136](frontend-react/src/components/admin/RolePermissionMatrixView.jsx#L136) | auth + mainAdminOnly + permission("roles:manage") + requireRecentStepUp() | [restoreRoleDefaults](backend/controllers/permissionController.js#L88) → [getAllConfiguredRoles](backend/services/permissionService.js#L864), [restoreRoleDefaults](backend/services/permissionService.js#L1108) |
| mainAdmin28 · G04 | [GET /admin/permissions/user/:id](backend/routes/mainAdminRoutes.js#L66) | [UserDetailModal.jsx L75](frontend-react/src/components/admin/UserDetailModal.jsx#L75) | auth + mainAdminOnly + permission("roles:manage") | [getUserPermissions](backend/controllers/permissionController.js#L158) → [getRolePermissions](backend/services/permissionService.js#L762), [getEffectivePermissions](backend/services/permissionService.js#L778) · `User.findById` |
| mainAdmin29 · G04 | [POST /admin/permissions/user/:id/override](backend/routes/mainAdminRoutes.js#L67) | [UserDetailModal.jsx L110](frontend-react/src/components/admin/UserDetailModal.jsx#L110) | auth + mainAdminOnly + permission("roles:manage") + requireRecentStepUp() | [toggleUserPermissionOverride](backend/controllers/permissionController.js#L199) → [setUserPermissionOverride](backend/services/permissionService.js#L1149) |
| mainAdmin30 · G03, G04, G13 | [GET /admin/permissions/audit](backend/routes/mainAdminRoutes.js#L68) | [PermissionAuditTrailView.jsx L24](frontend-react/src/components/admin/PermissionAuditTrailView.jsx#L24) | auth + mainAdminOnly + permission("roles:manage") | [getPermissionAuditLogs](backend/controllers/permissionController.js#L229) · `PermissionAudit.find`, `PermissionAudit.countDocuments` |
| mainAdmin31 · G03, G04 | [GET /admin/access/explain](backend/routes/mainAdminRoutes.js#L72) | [AccessClearancesView.jsx L109](frontend-react/src/components/admin/AccessClearancesView.jsx#L109) | auth + mainAdminOnly + permission("roles:manage") | [explain](backend/controllers/accessController.js#L9) → [explainAccess](backend/services/accessPolicy.js#L239) |
| mainAdmin32 · G03, G04 | [GET /admin/access/gates](backend/routes/mainAdminRoutes.js#L73) | No direct call located | auth + mainAdminOnly + permission("roles:manage") | [listGates](backend/controllers/accessController.js#L22) |
| mainAdmin33 · G04 | [GET /admin/clearances](backend/routes/mainAdminRoutes.js#L74) | [AccessClearancesView.jsx L72](frontend-react/src/components/admin/AccessClearancesView.jsx#L72) | auth + mainAdminOnly + permission("roles:manage") | [listClearances](backend/controllers/accessController.js#L37) → [listClearances](backend/services/clearanceService.js#L135) |
| mainAdmin34 · G04 | [POST /admin/clearances](backend/routes/mainAdminRoutes.js#L75) | [AccessClearancesView.jsx L81](frontend-react/src/components/admin/AccessClearancesView.jsx#L81) | auth + mainAdminOnly + permission("roles:manage") + requireRecentStepUp() | [grant](backend/controllers/accessController.js#L46) → [grantClearance](backend/services/clearanceService.js#L53) |
| mainAdmin35 · G04 | [POST /admin/clearances/:userId/:clearance/revoke](backend/routes/mainAdminRoutes.js#L76) | [AccessClearancesView.jsx L97](frontend-react/src/components/admin/AccessClearancesView.jsx#L97) | auth + mainAdminOnly + permission("roles:manage") + requireRecentStepUp() | [revoke](backend/controllers/accessController.js#L57) → [revokeClearance](backend/services/clearanceService.js#L78) |
| mainAdmin36 · G04 | [POST /admin/clearances/:userId/:clearance/recertify](backend/routes/mainAdminRoutes.js#L77) | [AccessClearancesView.jsx L97](frontend-react/src/components/admin/AccessClearancesView.jsx#L97) | auth + mainAdminOnly + permission("roles:manage") | [recertify](backend/controllers/accessController.js#L67) → [recertifyClearance](backend/services/clearanceService.js#L107) |
| mainAdmin37 · R05 | [GET /admin/topology/rooms](backend/routes/mainAdminRoutes.js#L81) | [RoomsLayoutManager.jsx L31](frontend-react/src/components/admin/RoomsLayoutManager.jsx#L31) | auth + mainAdminOnly + permission("rooms:view") | [list](backend/controllers/inchargeDashboardController.js#L1018) · `Announcement.find` |
| mainAdmin38 · R05 | [POST /admin/topology/rooms](backend/routes/mainAdminRoutes.js#L82) | [RoomsLayoutManager.jsx L46](frontend-react/src/components/admin/RoomsLayoutManager.jsx#L46) | auth + mainAdminOnly + permission("rooms:manage_layout") | [add](backend/controllers/topologyController.js#L17) → [addRoom](backend/services/topologyService.js#L86) |
| mainAdmin39 · R05 | [PATCH /admin/topology/rooms/:roomNumber](backend/routes/mainAdminRoutes.js#L83) | [RoomsLayoutManager.jsx L57](frontend-react/src/components/admin/RoomsLayoutManager.jsx#L57) | auth + mainAdminOnly + permission("rooms:manage_layout") | [update](backend/controllers/topologyController.js#L22) → [updateRoom](backend/services/topologyService.js#L109) |
| mainAdmin40 · R05 | [POST /admin/topology/rooms/:roomNumber/block](backend/routes/mainAdminRoutes.js#L84) | [RoomsLayoutManager.jsx L57](frontend-react/src/components/admin/RoomsLayoutManager.jsx#L57) | auth + mainAdminOnly + permission("rooms:manage_layout") | [block](backend/controllers/topologyController.js#L28) → [blockRoom](backend/services/topologyService.js#L137) |
| mainAdmin41 · R05 | [POST /admin/topology/rooms/:roomNumber/unblock](backend/routes/mainAdminRoutes.js#L85) | [RoomsLayoutManager.jsx L57](frontend-react/src/components/admin/RoomsLayoutManager.jsx#L57) | auth + mainAdminOnly + permission("rooms:manage_layout") | [unblock](backend/controllers/topologyController.js#L33) → [unblockRoom](backend/services/topologyService.js#L155) |
| mainAdmin42 · R05 | [POST /admin/topology/rooms/:roomNumber/retire](backend/routes/mainAdminRoutes.js#L86) | [RoomsLayoutManager.jsx L57](frontend-react/src/components/admin/RoomsLayoutManager.jsx#L57) | auth + mainAdminOnly + permission("rooms:manage_layout") + requireRecentStepUp() | [retire](backend/controllers/topologyController.js#L38) → [retireRoom](backend/services/topologyService.js#L167) |
| mainAdmin43 · G06 | [GET /admin/staff](backend/routes/mainAdminRoutes.js#L89) | [MainAdminDashboard.jsx L283](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L283), [AntiRaggingDetailModal.jsx L40](frontend-react/src/components/admin/AntiRaggingDetailModal.jsx#L40), [ComplaintDetailModal.jsx L39](frontend-react/src/components/admin/ComplaintDetailModal.jsx#L39) | auth + staffManagement + permission("users:view") | [getAllStaff](backend/controllers/mainAdminController.js#L1204) → [calculateEmployeeWorkload](backend/services/workloadRoutingService.js#L145) · `User.find` |
| mainAdmin44 · G06 | [GET /admin/staff/search](backend/routes/mainAdminRoutes.js#L90) | [AddStaffModal.jsx L244](frontend-react/src/components/admin/AddStaffModal.jsx#L244) | auth + staffManagement + permission("users:view") | [searchStaff](backend/controllers/mainAdminController.js#L1275) → [calculateEmployeeWorkload](backend/services/workloadRoutingService.js#L145) · `User.countDocuments`, `User.find` |
| mainAdmin45 · G06 | [GET /admin/staff/import-template](backend/routes/mainAdminRoutes.js#L91) | [AddStaffModal.jsx L158](frontend-react/src/components/admin/AddStaffModal.jsx#L158) | auth + staffManagement + permission("users:create") | [downloadStaffImportTemplate](backend/controllers/mainAdminController.js#L1355) → [generateStaffTemplateBuffer](backend/services/staffImportService.js#L66) · `Department.find` |
| mainAdmin46 · G06 | [POST /admin/staff/import-preview](backend/routes/mainAdminRoutes.js#L92) | [AddStaffModal.jsx L184](frontend-react/src/components/admin/AddStaffModal.jsx#L184) | auth + staffManagement + permission("users:create") | [previewStaffImport](backend/controllers/mainAdminController.js#L1369) → [previewStaffImport](backend/services/staffImportService.js#L289) · `Department.find` |
| mainAdmin47 · G06 | [POST /admin/staff/import-commit](backend/routes/mainAdminRoutes.js#L93) | [AddStaffModal.jsx L204](frontend-react/src/components/admin/AddStaffModal.jsx#L204) | auth + staffManagement + permission("users:create") | [commitStaffImport](backend/controllers/mainAdminController.js#L1402) → [commitStaffImport](backend/services/staffImportService.js#L332) · `Department.find` |
| mainAdmin48 · G06 | [POST /admin/staff](backend/routes/mainAdminRoutes.js#L94) | [AddStaffModal.jsx L108](frontend-react/src/components/admin/AddStaffModal.jsx#L108) | auth + staffManagement + permission("users:create") | [createStaff](backend/controllers/mainAdminController.js#L1255) → [createStaffAccount](backend/services/staffLifecycleService.js#L35) |
| mainAdmin49 · G06 | [PATCH /admin/staff/:id](backend/routes/mainAdminRoutes.js#L95) | [MainAdminDashboard.jsx L574](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L574) | auth + staffManagement + permission("users:edit") | [updateStaff](backend/controllers/mainAdminController.js#L1430) → [updateStaffAccount](backend/services/staffLifecycleService.js#L190) |
| mainAdmin50 · G02, G06 | [POST /admin/staff/:id/reset-password](backend/routes/mainAdminRoutes.js#L96) | [MainAdminDashboard.jsx L620](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L620) | auth + mainAdminOnly + permission("users:reset_password") + requireRecentStepUp() | [resetStaffPassword](backend/controllers/mainAdminController.js#L1447) → [resetStaffPassword](backend/services/staffLifecycleService.js#L278) |
| mainAdmin51 · G07 | [PATCH /admin/staff/:id/availability](backend/routes/mainAdminRoutes.js#L97) | [MainAdminDashboard.jsx L361](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L361) | auth + staffManagement + permission("users:edit") | [updateStaffAvailability](backend/controllers/mainAdminController.js#L1465) → [updateEmployeeAvailability](backend/services/staffLifecycleService.js#L895) |
| mainAdmin52 · G07 | [GET /admin/staff/:id/dependencies](backend/routes/mainAdminRoutes.js#L98) | [MainAdminDashboard.jsx L540](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L540) | auth + staffManagement + permission("users:view") | [getStaffDependenciesAdmin](backend/controllers/mainAdminController.js#L1490) → [getStaffDependenciesPreview](backend/services/staffLifecycleService.js#L324) |
| mainAdmin53 · G07 | [POST /admin/staff/:id/deactivate](backend/routes/mainAdminRoutes.js#L99) | [MainAdminDashboard.jsx L605](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L605) | auth + staffManagement + permission("users:deactivate") | [deactivateStaff](backend/controllers/mainAdminController.js#L1499) → [deactivateStaffAccount](backend/services/staffLifecycleService.js#L386) |
| mainAdmin54 · G07 | [DELETE /admin/staff/:id](backend/routes/mainAdminRoutes.js#L100) | No direct call located | auth + staffManagement + permission("users:deactivate") | [deactivateStaff](backend/controllers/mainAdminController.js#L1499) → [deactivateStaffAccount](backend/services/staffLifecycleService.js#L386) |
| mainAdmin55 · G07 | [POST /admin/staff/:id/restore](backend/routes/mainAdminRoutes.js#L101) | [MainAdminDashboard.jsx L604](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L604) | auth + staffManagement + permission("users:deactivate") | [restoreStaff](backend/controllers/mainAdminController.js#L1548) → [restoreStaffAccount](backend/services/staffLifecycleService.js#L775) |
| mainAdmin56 · G07 | [POST /admin/staff/transfer-work](backend/routes/mainAdminRoutes.js#L102) | [MainAdminDashboard.jsx L590](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L590) | auth + staffManagement + permission("users:edit") | [transferWork](backend/controllers/mainAdminController.js#L1564) → [transferUnfinishedWork](backend/services/staffLifecycleService.js#L802) |
| mainAdmin57 · G07 | [POST /admin/staff/:id/transfer-department](backend/routes/mainAdminRoutes.js#L103) | [MainAdminDashboard.jsx L566](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L566), [DepartmentDetailModal.jsx L313](frontend-react/src/components/admin/DepartmentDetailModal.jsx#L313) | auth + staffManagement + permission("users:edit") | [transferStaffDepartment](backend/controllers/mainAdminController.js#L1523) → [transferStaffDepartment](backend/services/staffLifecycleService.js#L553) |
| mainAdmin58 · G04 | [POST /admin/staff/:id/permissions](backend/routes/mainAdminRoutes.js#L104) | No direct call located | auth + mainAdminOnly + requireRecentStepUp() | [updateStaffPermissions](backend/controllers/mainAdminController.js#L1585) · `User.findById`, `AuditLog.create`, `staff.save` |
| mainAdmin59 · G04 | [PATCH /admin/staff/:id/export-permissions](backend/routes/mainAdminRoutes.js#L105) | No direct call located | auth + mainAdminOnly + requireRecentStepUp() | [updateStaffExportPermissions](backend/controllers/mainAdminController.js#L1867) · `User.findById`, `AuditLog.create`, `staff.save` |
| mainAdmin60 · D02, D05 | [GET /admin/categories](backend/routes/mainAdminRoutes.js#L108) | [MainAdminDashboard.jsx L277](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L277) | auth + wardenOrStaff | [getAllCategories](backend/controllers/mainAdminController.js#L1743) · `ComplaintCategory.find` |
| mainAdmin61 · D02, D05 | [POST /admin/categories](backend/routes/mainAdminRoutes.js#L109) | [MainAdminDashboard.jsx L638](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L638) | auth + mainAdminOnly + permission("departments:configure") | [createCategory](backend/controllers/mainAdminController.js#L1761) · `ComplaintCategory.findOne`, `ComplaintCategory.create`, `AuditLog.create` |
| mainAdmin62 · D02, D05 | [PATCH /admin/categories/:id](backend/routes/mainAdminRoutes.js#L110) | [DepartmentDetailModal.jsx L274](frontend-react/src/components/admin/DepartmentDetailModal.jsx#L274) | auth + mainAdminOnly + permission("departments:configure") | [updateCategory](backend/controllers/mainAdminController.js#L1797) · `ComplaintCategory.findById`, `ComplaintCategory.findOne`, `Department.findById`, `AuditLog.create`, `category.save` |
| mainAdmin63 · G12 | [GET /admin/monitoring/feed](backend/routes/mainAdminRoutes.js#L113) | [MainAdminDashboard.jsx L291](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L291) | auth + managementOnly + permission("complaints:view") | [getGlobalMonitoringFeed](backend/controllers/mainAdminController.js#L1628) · `Department.findOne`, `Complaint.find`, `Complaint.countDocuments` |
| mainAdmin64 · C11 | [GET /admin/exceptions](backend/routes/mainAdminRoutes.js#L114) | [MainAdminDashboard.jsx L303](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L303) | auth + managementOnly + permission("complaints:view") | [getExceptionInbox](backend/controllers/mainAdminController.js#L3943) → [calculateEmployeeWorkload](backend/services/workloadRoutingService.js#L145) · `Complaint.find`, `Department.find`, `ComplaintCategory.find`, `User.find`, `Complaint.aggregate` |
| mainAdmin65 · G12 | [GET /admin/overview/stats](backend/routes/mainAdminRoutes.js#L115) | [MainAdminDashboard.jsx L308](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L308) | auth + managementOnly + permission("reports:view") | [getSystemOverview](backend/controllers/mainAdminController.js#L1972) → [calculateEmployeeWorkload](backend/services/workloadRoutingService.js#L145) · `Department.find`, `Complaint.find`, `User.find`, `RoomOccupancy.find`, `AuditLog.find` |
| mainAdmin66 · G12 | [GET /admin/analytics/department-complaints](backend/routes/mainAdminRoutes.js#L116) | [DepartmentComplaintAnalyticsChart.jsx L83](frontend-react/src/components/admin/DepartmentComplaintAnalyticsChart.jsx#L83) | auth + mainAdminOnly + permission("reports:view") | [getDepartmentComplaintAnalytics](backend/controllers/mainAdminController.js#L3737) · `Department.find`, `Complaint.aggregate`, `Complaint.countDocuments`, `Complaint.find` |
| mainAdmin67 · G12 | [GET /admin/operational-categories](backend/routes/mainAdminRoutes.js#L117) | [MainAdminDashboard.jsx L496](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L496) | auth + managementOnly | [getOperationalCategories](backend/controllers/mainAdminController.js#L2137) · `Department.find`, `SecurityIncident.countDocuments`, `AntiRaggingCase.countDocuments`, `User.find`, `Complaint.find` |
| mainAdmin68 · G12 | [GET /admin/operational-categories/:key](backend/routes/mainAdminRoutes.js#L118) | [CategoryDetailView.jsx L60](frontend-react/src/components/admin/CategoryDetailView.jsx#L60) | auth + managementOnly | [getOperationalCategoryDetail](backend/controllers/mainAdminController.js#L2303) → [calculateEmployeeWorkload](backend/services/workloadRoutingService.js#L145) · `User.find`, `User.countDocuments`, `StudentRoster.countDocuments`, `RoomOccupancy.find`, `Department.findOne` |
| mainAdmin69 · G12 | [GET /admin/operational-dashboard](backend/routes/mainAdminRoutes.js#L119) | No direct call located | auth + managementOnly | [getOperationalDashboard](backend/controllers/inchargeDashboardController.js#L1118) · `User.find`, `Complaint.find`, `Complaint.aggregate`, `Department.find`, `Complaint.countDocuments` |
| mainAdmin70 · C11 | [POST /admin/escalations/trigger](backend/routes/mainAdminRoutes.js#L122) | [MainAdminDashboard.jsx L630](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L630) | auth + managementOnly + permission("escalations:trigger") | [triggerEscalationCheck](backend/controllers/mainAdminController.js#L1732) → [evaluateEscalations](backend/services/escalationService.js#L19) |
| mainAdmin71 · G13 | [GET /admin/audit-logs](backend/routes/mainAdminRoutes.js#L123) | [AuditLogsView.jsx L167](frontend-react/src/components/admin/AuditLogsView.jsx#L167) | auth + managementOnly + permission("audit:view") | [getAuditLogs](backend/controllers/mainAdminController.js#L1893) · `AuditLog.find`, `AuditLog.countDocuments` |
| mainAdmin72 · G10 | [GET /admin/announcements](backend/routes/mainAdminRoutes.js#L124) | [MainAdminDashboard.jsx L314](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L314) | auth + managementOnly | [getAnnouncementsAdmin](backend/controllers/mainAdminController.js#L4489) · `Announcement.find` |
| mainAdmin73 · G10 | [POST /admin/announcements](backend/routes/mainAdminRoutes.js#L125) | [MainAdminDashboard.jsx L318](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L318) | auth + mainAdminOnly | [createAnnouncementAdmin](backend/controllers/mainAdminController.js#L4507) · `Announcement.create`, `AuditLog.create` |
| mainAdmin74 · G10 | [PATCH /admin/announcements/:id](backend/routes/mainAdminRoutes.js#L126) | [MainAdminDashboard.jsx L328](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L328) | auth + mainAdminOnly | [updateAnnouncementAdmin](backend/controllers/mainAdminController.js#L4572) · `Announcement.findById`, `AuditLog.create`, `ann.save` |
| mainAdmin75 · G05 | [GET /admin/delegations](backend/routes/mainAdminRoutes.js#L129) | [MainAdminDashboard.jsx L338](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L338) | auth + managementOnly | [getDelegationsAdmin](backend/controllers/mainAdminController.js#L4609) → [expireStaleDelegations](backend/services/delegationService.js#L11) · `ActingDelegation.find` |
| mainAdmin76 · G05 | [POST /admin/delegations](backend/routes/mainAdminRoutes.js#L130) | [MainAdminDashboard.jsx L342](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L342) | auth + mainAdminOnly | [createDelegationAdmin](backend/controllers/mainAdminController.js#L4627) → [createDelegation](backend/services/delegationService.js#L81) |
| mainAdmin77 · G05 | [POST /admin/delegations/:id/revoke](backend/routes/mainAdminRoutes.js#L131) | [MainAdminDashboard.jsx L352](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L352) | auth + mainAdminOnly | [revokeDelegationAdmin](backend/controllers/mainAdminController.js#L4648) → [revokeDelegation](backend/services/delegationService.js#L225) |
| mainAdmin78 · G09 | [GET /admin/settings](backend/routes/mainAdminRoutes.js#L133) | [MainAdminDashboard.jsx L390](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L390), [DepartmentDetailModal.jsx L244](frontend-react/src/components/admin/DepartmentDetailModal.jsx#L244) | auth + managementOnly | [getInstitutionalSettingsAdmin](backend/controllers/mainAdminController.js#L4664) → [getSettings](backend/services/settingsService.js#L49) |
| mainAdmin79 · G09 | [PATCH /admin/settings](backend/routes/mainAdminRoutes.js#L134) | [MainAdminDashboard.jsx L394](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L394), [DepartmentDetailModal.jsx L255](frontend-react/src/components/admin/DepartmentDetailModal.jsx#L255) | auth + mainAdminOnly | [updateInstitutionalSettingsAdmin](backend/controllers/mainAdminController.js#L4674) → [updateSettings](backend/services/settingsService.js#L65) |
| mainAdmin80 · G11, G14 | [GET /admin/notifications/failed](backend/routes/mainAdminRoutes.js#L136) | [MainAdminDashboard.jsx L406](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L406) | auth + managementOnly | [getFailedNotificationsAdmin](backend/controllers/mainAdminController.js#L4686) → [getFailedNotifications](backend/services/notificationService.js#L499) |
| mainAdmin81 · G11 | [POST /admin/notifications/critical-alert](backend/routes/mainAdminRoutes.js#L137) | No direct call located | auth + mainAdminOnly | [dispatchCriticalAlertAdmin](backend/controllers/mainAdminController.js#L4696) → [dispatchCriticalSafetyAlert](backend/services/notificationService.js#L532) · `AuditLog.create` |
| mainAdmin82 · C08, G14 | [GET /admin/retention/summary](backend/routes/mainAdminRoutes.js#L139) | [MainAdminDashboard.jsx L420](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L420) | auth + managementOnly | [getRetentionSummaryAdmin](backend/controllers/mainAdminController.js#L4723) → [getSettings](backend/services/settingsService.js#L49) · `User.countDocuments`, `Complaint.countDocuments`, `AuditLog.countDocuments`, `StudentRoster.countDocuments` |
| mainAdmin83 · C08, G14 | [POST /admin/retention/archive-complaints](backend/routes/mainAdminRoutes.js#L140) | [MainAdminDashboard.jsx L424](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L424) | auth + mainAdminOnly | [archiveOldComplaintsAdmin](backend/controllers/mainAdminController.js#L4779) → [getSettings](backend/services/settingsService.js#L49) · `Complaint.updateMany`, `AuditLog.create` |
| mainAdmin84 · C11 | [POST /admin/exceptions/:key/acknowledge](backend/routes/mainAdminRoutes.js#L143) | [MainAdminDashboard.jsx L434](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L434) | auth + mainAdminOnly | [acknowledgeExceptionAdmin](backend/controllers/mainAdminController.js#L4818) · `ExceptionState.findOneAndUpdate`, `AuditLog.create` |
| mainAdmin85 · C11 | [POST /admin/exceptions/:key/snooze](backend/routes/mainAdminRoutes.js#L144) | [MainAdminDashboard.jsx L443](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L443) | auth + mainAdminOnly | [snoozeExceptionAdmin](backend/controllers/mainAdminController.js#L4849) · `ExceptionState.findOneAndUpdate`, `AuditLog.create` |
| mainAdmin86 · G12 | [GET /admin/scorecards](backend/routes/mainAdminRoutes.js#L146) | [MainAdminDashboard.jsx L453](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L453) | auth + managementOnly + permission("reports:view") | [getDepartmentScorecardsAdmin](backend/controllers/mainAdminController.js#L4897) · `Department.find`, `User.find`, `Complaint.find` |
| mainAdmin87 · G14, U01 | [GET /admin/system/health-jobs](backend/routes/mainAdminRoutes.js#L147) | [MainAdminDashboard.jsx L458](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L458) | auth + managementOnly + permission("system:view_health") | [getSystemHealthJobsAdmin](backend/controllers/mainAdminController.js#L4987) · `JobExecutionLog.findOne`, `SocketOutbox.countDocuments`, `Notification.countDocuments`, `RoomOccupancy.countDocuments` |
| mainAdmin88 · G08 | [GET /admin/approvals](backend/routes/mainAdminRoutes.js#L149) | [MainAdminDashboard.jsx L472](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L472) | auth + managementOnly | [getApprovalsAdmin](backend/controllers/mainAdminController.js#L5028) · `ApprovalRequest.find` |
| mainAdmin89 · G08 | [POST /admin/approvals](backend/routes/mainAdminRoutes.js#L150) | No direct call located | auth + mainAdminOnly | [createApprovalAdmin](backend/controllers/mainAdminController.js#L5043) · `ApprovalRequest.create`, `AuditLog.create` |
| mainAdmin90 · G08 | [POST /admin/approvals/:id/decide](backend/routes/mainAdminRoutes.js#L151) | [MainAdminDashboard.jsx L476](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L476) | auth + mainAdminOnly | [decideApprovalAdmin](backend/controllers/mainAdminController.js#L5072) · `ApprovalRequest.findById`, `AuditLog.create`, `doc.save` |
| mainAdmin91 · G10 | [GET /admin/announcements/:id/acknowledgements](backend/routes/mainAdminRoutes.js#L153) | No direct call located | auth + managementOnly | [getAnnouncementAcknowledgementsAdmin](backend/controllers/mainAdminController.js#L5123) · `Announcement.findById`, `User.find` |
| mainAdmin92 · G14 | [GET /admin/migrations/occupancy-preview](backend/routes/mainAdminRoutes.js#L154) | No direct call located | auth + managementOnly | [getOccupancyMigrationPreviewAdmin](backend/controllers/mainAdminController.js#L5153) · `RoomOccupancy.find`, `User.find` |
| mainAdmin93 · G14 | [POST /admin/migrations/occupancy-preview/rollback](backend/routes/mainAdminRoutes.js#L155) | No direct call located | auth + mainAdminOnly | [rollbackOccupancyMigrationAdmin](backend/controllers/mainAdminController.js#L5196) · `AuditLog.create` |
| mainAdmin94 · G14, U01 | [POST /admin/system/drain-outbox](backend/routes/mainAdminRoutes.js#L158) | [MainAdminDashboard.jsx L462](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L462) | auth + managementOnly | [Inline route logic](backend/routes/mainAdminRoutes.js#L158) |
| mainAdmin95 · G02, G14 | [POST /admin/system/evict-user-sockets](backend/routes/mainAdminRoutes.js#L168) | No direct call located | auth + managementOnly | [Inline route logic](backend/routes/mainAdminRoutes.js#L168) |
| mainAdmin96 · C12, G14 | [POST /admin/system/cleanup-orphaned-media](backend/routes/mainAdminRoutes.js#L179) | No direct call located | auth + managementOnly | [Inline route logic](backend/routes/mainAdminRoutes.js#L179) → [cleanupOrphanedMedia](backend/services/mediaRetentionService.js#L13) |

### notification · 7 operations

| Route ID / workflows | HTTP and declaration | Client evidence | Authentication and route gate | Controller / service or model operations |
| --- | --- | --- | --- | --- |
| notification1 · G10 | [GET /notifications/announcements](backend/routes/notificationRoutes.js#L8) | No direct call located | auth | [getMyAnnouncements](backend/controllers/notificationController.js#L99) · `User.findById`, `Announcement.find` |
| notification2 · G10 | [POST /notifications/announcements/:id/acknowledge](backend/routes/notificationRoutes.js#L9) | No direct call located | auth | [acknowledgeAnnouncement](backend/controllers/notificationController.js#L161) · `Announcement.findById`, `ann.save` |
| notification3 · G11, G15 | [GET /notifications](backend/routes/notificationRoutes.js#L10) | [AdminNotificationBell.jsx L75](frontend-react/src/components/notifications/AdminNotificationBell.jsx#L75) | auth | [getMyNotifications](backend/controllers/notificationController.js#L7) → [getUserNotifications](backend/services/notificationService.js#L124) |
| notification4 · G11 | [GET /notifications/unread-count](backend/routes/notificationRoutes.js#L11) | [AdminNotificationBell.jsx L77](frontend-react/src/components/notifications/AdminNotificationBell.jsx#L77) | auth | [getUnreadCount](backend/controllers/notificationController.js#L29) → [getUnreadCount](backend/services/notificationService.js#L177) |
| notification5 · G11 | [PATCH /notifications/:id/read](backend/routes/notificationRoutes.js#L12) | [AdminNotificationBell.jsx L151](frontend-react/src/components/notifications/AdminNotificationBell.jsx#L151) | auth | [markRead](backend/controllers/notificationController.js#L42) → [markAsRead](backend/services/notificationService.js#L196) |
| notification6 · G11 | [POST /notifications/:id/retry](backend/routes/notificationRoutes.js#L13) | [MainAdminDashboard.jsx L410](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L410) | auth + managementOnly | [retryDelivery](backend/controllers/notificationController.js#L75) → [retryNotificationDelivery](backend/services/notificationService.js#L430) · `AuditLog.create` |
| notification7 · G11 | [POST /notifications/mark-all-read](backend/routes/notificationRoutes.js#L14) | [AdminNotificationBell.jsx L169](frontend-react/src/components/notifications/AdminNotificationBell.jsx#L169) | auth | [markAllRead](backend/controllers/notificationController.js#L62) → [markAllAsRead](backend/services/notificationService.js#L225) |

### resident · 16 operations

| Route ID / workflows | HTTP and declaration | Client evidence | Authentication and route gate | Controller / service or model operations |
| --- | --- | --- | --- | --- |
| resident1 · R01 | [GET /residents/occupancy](backend/routes/residentRoutes.js#L29) | [InchargeDashboard.jsx L169](frontend-react/src/pages/InchargeDashboard.jsx#L169), [ResidentOccupancy.jsx L59](frontend-react/src/components/residents/ResidentOccupancy.jsx#L59) | auth + residentAdmin | [getRoomOccupancy](backend/controllers/residentController.js#L653) · `Student.find` |
| resident2 · R01 | [GET /residents/reports](backend/routes/residentRoutes.js#L30) | [ResidentReports.jsx L53](frontend-react/src/components/residents/ResidentReports.jsx#L53) | auth + residentAdmin | [getResidentReports](backend/controllers/residentController.js#L775) · `Student.find` |
| resident3 · R01 | [GET /residents/export](backend/routes/residentRoutes.js#L33) | [ResidentReports.jsx L77](frontend-react/src/components/residents/ResidentReports.jsx#L77) | auth + residentAdmin + headWardenOnly + permission("students:export") | [exportResidentsCSV](backend/controllers/residentController.js#L871) · `Student.find`, `User.findById`, `ResidentAuditLog.create` |
| resident4 · R04 | [GET /residents/import-template](backend/routes/residentRoutes.js#L34) | [ResidentImport.jsx L153](frontend-react/src/components/residents/ResidentImport.jsx#L153) | auth + residentAdmin + headWardenOnly | [downloadImportTemplate](backend/controllers/residentController.js#L964) |
| resident5 · R04 | [POST /residents/import-preview](backend/routes/residentRoutes.js#L35) | [ResidentImport.jsx L98](frontend-react/src/components/residents/ResidentImport.jsx#L98) | auth + residentAdmin + headWardenOnly | [previewImportResidentsCSV](backend/controllers/residentController.js#L979) → [calculateBatchProjections](backend/services/roomOccupancyService.js#L485) · `Student.find` |
| resident6 · R04 | [POST /residents/import-confirm](backend/routes/residentRoutes.js#L36) | [ResidentImport.jsx L120](frontend-react/src/components/residents/ResidentImport.jsx#L120) | auth + residentAdmin + headWardenOnly | [confirmImportResidentsCSV](backend/controllers/residentController.js#L1168) → [assignStudentRoomAtomic](backend/services/roomOccupancyService.js#L325), [calculateBatchProjections](backend/services/roomOccupancyService.js#L485) · `ResidentAuditLog.findOne`, `User.findById`, `Student.find`, `Student.findOne`, `ResidentAuditLog.create` |
| resident7 · R03 | [POST /residents/term-turnover/preview](backend/routes/residentRoutes.js#L37) | No direct call located | auth + residentAdmin + headWardenOnly | [previewBulkTermTurnover](backend/controllers/residentController.js#L1457) · `Student.find`, `Complaint.find` |
| resident8 · R03 | [POST /residents/term-turnover/apply](backend/routes/residentRoutes.js#L38) | No direct call located | auth + residentAdmin + headWardenOnly | [applyBulkTermTurnover](backend/controllers/residentController.js#L1512) → [vacateStudentRoomAtomic](backend/services/roomOccupancyService.js#L441) · `Student.findOne`, `ResidentAuditLog.create`, `student.save` |
| resident9 · R01 | [GET /residents](backend/routes/residentRoutes.js#L41) | [ResidentDirectory.jsx L71](frontend-react/src/components/residents/ResidentDirectory.jsx#L71) | auth + residentAdmin | [getResidents](backend/controllers/residentController.js#L41) · `Student.countDocuments`, `Student.find` |
| resident10 · R01 | [GET /residents/:id](backend/routes/residentRoutes.js#L42) | [ResidentDetailDrawer.jsx L121](frontend-react/src/components/residents/ResidentDetailDrawer.jsx#L121) | auth + residentAdmin | [getResidentById](backend/controllers/residentController.js#L247) · `Student.findOne`, `Student.find`, `StudentRoster.findOne`, `Complaint.find`, `ResidentAuditLog.create` |
| resident11 · R01 | [POST /residents/:id/reveal-contact](backend/routes/residentRoutes.js#L43) | [ResidentDetailDrawer.jsx L136](frontend-react/src/components/residents/ResidentDetailDrawer.jsx#L136) | auth + residentAdmin | [revealResidentContacts](backend/controllers/residentController.js#L372) · `Student.findOne`, `User.findById`, `ResidentAuditLog.create` |
| resident12 · R01 | [PATCH /residents/:id/contacts](backend/routes/residentRoutes.js#L44) | [ResidentDetailDrawer.jsx L165](frontend-react/src/components/residents/ResidentDetailDrawer.jsx#L165) | auth + residentAdmin | [updateResidentContacts](backend/controllers/residentController.js#L420) · `Student.findOne`, `User.findById`, `ResidentAuditLog.create`, `student.save` |
| resident13 · R02 | [PATCH /residents/:id/room](backend/routes/residentRoutes.js#L45) | [ResidentDetailDrawer.jsx L196](frontend-react/src/components/residents/ResidentDetailDrawer.jsx#L196) | auth + residentAdmin + permission("rooms:transfer") | [updateResidentRoom](backend/controllers/residentController.js#L534) → [assignStudentRoomAtomic](backend/services/roomOccupancyService.js#L325) · `Student.findOne`, `User.findById`, `ResidentAuditLog.create` |
| resident14 · R03 | [POST /residents/:id/checkout](backend/routes/residentRoutes.js#L46) | [ResidentDetailDrawer.jsx L89](frontend-react/src/components/residents/ResidentDetailDrawer.jsx#L89), [ResidentDetailDrawer.jsx L99](frontend-react/src/components/residents/ResidentDetailDrawer.jsx#L99) | auth + residentAdmin + permission("rooms:vacate") | [checkoutResident](backend/controllers/residentController.js#L1317) → [assignStudentRoomAtomic](backend/services/roomOccupancyService.js#L325), [vacateStudentRoomAtomic](backend/services/roomOccupancyService.js#L441) · `Student.findOne`, `Complaint.find`, `StudentRoster.updateOne`, `ResidentAuditLog.create`, `student.save` |
| resident15 · R03 | [POST /residents/:id/checkout-reverse](backend/routes/residentRoutes.js#L47) | No direct call located | auth + residentAdmin + permission("rooms:allocate") | [reverseCheckoutResident](backend/controllers/residentController.js#L1589) → [assignStudentRoomAtomic](backend/services/roomOccupancyService.js#L325) · `Student.findOne`, `StudentRoster.updateOne`, `ResidentAuditLog.create`, `student.save` |
| resident16 · R01 | [GET /residents/:id/complaints](backend/routes/residentRoutes.js#L48) | [ResidentDetailDrawer.jsx L128](frontend-react/src/components/residents/ResidentDetailDrawer.jsx#L128) | auth + residentAdmin | [getResidentComplaints](backend/controllers/residentController.js#L607) · `Student.findOne`, `Complaint.find` |

### room · 5 operations

| Route ID / workflows | HTTP and declaration | Client evidence | Authentication and route gate | Controller / service or model operations |
| --- | --- | --- | --- | --- |
| room1 · R02, R05 | [GET /rooms/inventory](backend/routes/roomRoutes.js#L11) | [useRoomInventory.js L8](frontend-react/src/hooks/useRoomInventory.js#L8) | auth + wifiInchargeOrWarden | [Inline route logic](backend/routes/roomRoutes.js#L11) |
| room2 · R02 | [POST /rooms/create](backend/routes/roomRoutes.js#L32) | No direct call located | auth + permission("rooms:allocate") | [Inline route logic](backend/routes/roomRoutes.js#L32) · `Room.findOne`, `room.save` |
| room3 · R02 | [POST /rooms](backend/routes/roomRoutes.js#L64) | No direct call located | auth + permission("rooms:allocate") | [Inline route logic](backend/routes/roomRoutes.js#L64) → [checkRoomCapacity](backend/services/roomOccupancyService.js#L124), [assignStudentRoomAtomic](backend/services/roomOccupancyService.js#L325) · `Student.findOne`, `Student.find`, `Room.findOne`, `legacyRoom.save` |
| room4 · R02 | [GET /rooms](backend/routes/roomRoutes.js#L145) | No direct call located | auth + wardenOrStaff | [Inline route logic](backend/routes/roomRoutes.js#L145) · `Room.find` |
| room5 · R05 | [DELETE /rooms/:id](backend/routes/roomRoutes.js#L155) | No direct call located | auth + warden | [Inline route logic](backend/routes/roomRoutes.js#L155) |

### security · 4 operations

| Route ID / workflows | HTTP and declaration | Client evidence | Authentication and route gate | Controller / service or model operations |
| --- | --- | --- | --- | --- |
| security1 · S01, S02 | [GET /security/incidents](backend/routes/securityRoutes.js#L10) | [MainAdminDashboard.jsx L486](frontend-react/src/pages/admin/MainAdminDashboard.jsx#L486), [SecurityDashboard.jsx L54](frontend-react/src/pages/security/SecurityDashboard.jsx#L54) | auth + securityAccess | [getAllIncidents](backend/controllers/securityController.js#L19) · `SecurityIncident.find`, `SecurityIncident.countDocuments` |
| security2 · S01, S02 | [POST /security/incidents](backend/routes/securityRoutes.js#L11) | [SecurityDashboard.jsx L84](frontend-react/src/pages/security/SecurityDashboard.jsx#L84) | auth + securityAccess | [reportIncident](backend/controllers/securityController.js#L59) → [broadcastNotification](backend/services/notificationService.js#L245) · `SecurityIncident.create` |
| security3 · S02 | [PATCH /security/incidents/:id/status](backend/routes/securityRoutes.js#L12) | [SecurityDashboard.jsx L97](frontend-react/src/pages/security/SecurityDashboard.jsx#L97) | auth + securityAccess | [updateIncidentStatus](backend/controllers/securityController.js#L108) · `SecurityIncident.findById`, `incident.save` |
| security4 · S02 | [POST /security/incidents/:id/notes](backend/routes/securityRoutes.js#L13) | [SecurityDashboard.jsx L109](frontend-react/src/pages/security/SecurityDashboard.jsx#L109) | auth + securityAccess | [addIncidentNote](backend/controllers/securityController.js#L151) · `SecurityIncident.findById`, `incident.save` |

### service · 2 operations

| Route ID / workflows | HTTP and declaration | Client evidence | Authentication and route gate | Controller / service or model operations |
| --- | --- | --- | --- | --- |
| service1 · C03, C09 | [GET /services/heat-map](backend/routes/serviceRoutes.js#L14) | [StaffHeatmap.jsx L23](frontend-react/src/pages/staff/StaffHeatmap.jsx#L23), [WardenRooms.jsx L17](frontend-react/src/pages/warden/WardenRooms.jsx#L17), [WardenServiceMonitor.jsx L41](frontend-react/src/pages/warden/WardenServiceMonitor.jsx#L41) | auth + wifiInchargeOrWarden | [getServiceHeatMap](backend/controllers/serviceController.js#L23) · `Complaint.find`, `Incident.find` |
| service2 · C03, C09 | [GET /services/room/:roomNumber/complaints](backend/routes/serviceRoutes.js#L15) | [RoomDetailDrawer.jsx L38](frontend-react/src/components/hms/RoomDetailDrawer.jsx#L38) | auth + wifiInchargeOrWarden | [getRoomComplaints](backend/controllers/serviceController.js#L163) · `Complaint.find`, `Incident.find` |

### staffAnalytics · 4 operations

| Route ID / workflows | HTTP and declaration | Client evidence | Authentication and route gate | Controller / service or model operations |
| --- | --- | --- | --- | --- |
| staffAnalytics1 · G12 | [GET /staff-analytics/overview](backend/routes/staffAnalyticsRoutes.js#L15) | [StaffPerformanceAnalytics.jsx L107](frontend-react/src/components/analytics/StaffPerformanceAnalytics.jsx#L107) | auth + residentAdmin | [getAnalyticsOverview](backend/controllers/staffAnalyticsController.js#L17) → [getOverallPerformanceAnalytics](backend/services/staffPerformanceService.js#L213) |
| staffAnalytics2 · G12 | [GET /staff-analytics/staff-table](backend/routes/staffAnalyticsRoutes.js#L16) | [StaffPerformanceAnalytics.jsx L121](frontend-react/src/components/analytics/StaffPerformanceAnalytics.jsx#L121) | auth + residentAdmin | [getStaffTable](backend/controllers/staffAnalyticsController.js#L43) → [getStaffPerformanceTable](backend/services/staffPerformanceService.js#L342) |
| staffAnalytics3 · G12 | [GET /staff-analytics/staff/:staffId/complaints](backend/routes/staffAnalyticsRoutes.js#L17) | [StaffPerformanceAnalytics.jsx L134](frontend-react/src/components/analytics/StaffPerformanceAnalytics.jsx#L134) | auth + residentAdmin | [getStaffDrilldown](backend/controllers/staffAnalyticsController.js#L67) → [getStaffComplaintDrilldown](backend/services/staffPerformanceService.js#L537) · `User.findById` |
| staffAnalytics4 · G12 | [GET /staff-analytics/complaint/:id/timeline](backend/routes/staffAnalyticsRoutes.js#L18) | [StaffPerformanceAnalytics.jsx L142](frontend-react/src/components/analytics/StaffPerformanceAnalytics.jsx#L142) | auth + residentAdmin | [getComplaintResolutionTimeline](backend/controllers/staffAnalyticsController.js#L105) → [analyzeComplaintLifecycle](backend/services/staffPerformanceService.js#L22) · `Complaint.findById` |

### user · 5 operations

| Route ID / workflows | HTTP and declaration | Client evidence | Authentication and route gate | Controller / service or model operations |
| --- | --- | --- | --- | --- |
| user1 · A03 | [GET /users/profile](backend/routes/userRoutes.js#L6) | No direct call located | auth | [getProfile](backend/controllers/userController.js#L3) · `User.findById` |
| user2 · A03 | [PUT /users/language](backend/routes/userRoutes.js#L7) | [LanguageSwitcher.jsx L50](frontend-react/src/components/common/LanguageSwitcher.jsx#L50) | auth | [updateLanguage](backend/controllers/userController.js#L141) · `User.findByIdAndUpdate` |
| user3 · R01 | [GET /users/students](backend/routes/userRoutes.js#L8) | No direct call located | auth + warden + permission("students:view") | [getAllStudents](backend/controllers/userController.js#L14) · `User.countDocuments`, `User.find` |
| user4 · G06 | [GET /users/staff](backend/routes/userRoutes.js#L9) | [WardenComplaints.jsx L116](frontend-react/src/pages/warden/WardenComplaints.jsx#L116), [WardenStaff.jsx L11](frontend-react/src/pages/warden/WardenStaff.jsx#L11) | auth + warden + permission("staff:view") | [getAllStaff](backend/controllers/userController.js#L57) · `User.countDocuments`, `User.find` |
| user5 · G01 | [GET /users](backend/routes/userRoutes.js#L10) | No direct call located | auth + warden + permission("users:view") | [getAllUsers](backend/controllers/userController.js#L102) · `User.countDocuments`, `User.find` |

Additional non-router entries include protected /uploads reads, GET /health and /api/health, Socket.IO authentication/join, outbox recovery and retention jobs. These participate in C12, G14, G15 and U01. [server.js L125](backend/server.js#L125) · [protectedMedia.js](backend/middleware/protectedMedia.js) · [socket.js](backend/socket.js)
## 12. Database Entities and Relationship Mapping

All 31 registered base model names below use Mongoose’s default collection naming. The physical names are derived using the installed pluralizer. These are schema/index declarations, not an inventory of a running MongoDB. User role discriminators share users. Embedded notes, work assignments, approvals for admission, clearances, evidence and read receipts have different storage forms.

| Mongoose model → collection | Declared references or key relationship | Schema |
| --- | --- | --- |
| ActingDelegation → `actingdelegations` | Object refs: User, Department. delegatee, grantedBy, responsibility, interval and status | [ActingDelegation.js](backend/models/ActingDelegation.js) |
| AdmissionImportBatch → `admissionimportbatches` | Object refs: User. Batch identity, counts, outcome and mode | [AdmissionImportBatch.js](backend/models/AdmissionImportBatch.js) |
| Announcement → `announcements` | Object refs: Department, User. targetRole, time, room/department scope, acknowledgedBy | [Announcement.js](backend/models/Announcement.js) |
| AntiRaggingCase → `antiraggingcases` | Object refs: User, Complaint. referenceId, sourceComplaintId, victimInfo, assignedOfficer, investigationNotes, actionsTaken and evidenceMedia | [AntiRaggingCase.js](backend/models/AntiRaggingCase.js) |
| ApprovalRequest → `approvalrequests` | Object refs: User. requestedBy, approver, decisionReason, status, beforeState and afterState | [ApprovalRequest.js](backend/models/ApprovalRequest.js) |
| AuditLog → `auditlogs` | Object refs: User. performedBy, action, target and details | [AuditLog.js](backend/models/AuditLog.js) |
| Complaint → `complaints` | Object refs: User, Department, Incident, Complaint. status, lifecycleState, version, assignedTo, departmentId, incidentId, SLA fields, media, feedback and history | [Complaint.js](backend/models/Complaint.js) |
| ComplaintCategory → `complaintcategories` | Object refs: Department. Name/code, departmentId, active flag and intake/workflow config | [ComplaintCategory.js](backend/models/ComplaintCategory.js) |
| ComplaintEvent → `complaintevents` | Object refs: Complaint, User. complaintId, actor, previousState/newState and eventType | [ComplaintEvent.js](backend/models/ComplaintEvent.js) |
| DashboardTemplate → `dashboardtemplates` | Template ID, defaultModules and roleCode | [DashboardInstance.js](backend/models/DashboardInstance.js) |
| DashboardInstance → `dashboardinstances` | Object refs: Department, User. instanceId, departmentId, assignedEmployees and activeModules | [DashboardInstance.js](backend/models/DashboardInstance.js) |
| Department → `departments` | Object refs: User. Code/ObjectId, flags, active state, supervisor, policies and categories | [Department.js](backend/models/Department.js) |
| EscalationEvent → `escalationevents` | Object refs: Complaint, Department, User. complaintId, cycle, triggerType, notifiedUsers/roles | [EscalationEvent.js](backend/models/EscalationEvent.js) |
| ExceptionState → `exceptionstates` | Object refs: User. exceptionKey, status, actor and time | [ExceptionState.js](backend/models/ExceptionState.js) |
| HostelRoom → `hostelrooms` | Object refs: User. Physical room identity, floor, capacity and status | [HostelRoom.js](backend/models/HostelRoom.js) |
| Incident → `incidents` | Object refs: Complaint, User. Parent linkedComplaints and affectedRooms versus each Complaint.incidentId | [Incident.js](backend/models/Incident.js) |
| InstitutionalSettings → `institutionalsettings` | Object refs: User. Singleton key, domains, thresholds, recipients, retention and holidays | [InstitutionalSettings.js](backend/models/InstitutionalSettings.js) |
| JobExecutionLog → `jobexecutionlogs` | jobName, status, duration and error | [JobExecutionLog.js](backend/models/JobExecutionLog.js) |
| JobLock → `joblocks` | jobName, lockedUntil, last result and IST key | [JobLock.js](backend/models/JobLock.js) |
| Notification → `notifications` | Object refs: User. recipient, recipientRole, read/readBy, dedupKey and metadata.deliveryStatus | [Notification.js](backend/models/Notification.js) |
| OTP → `otps` | Email-scoped challenge, expiry, attempts and consumption | [OTP.js](backend/models/OTP.js) |
| PermissionAudit → `permissionaudits` | Object refs: User. Permission change, actor and reason | [PermissionAudit.js](backend/models/PermissionAudit.js) |
| ResidentAuditLog → `residentauditlogs` | Object refs: User. Resident and operator identities, action, time and details | [ResidentAuditLog.js](backend/models/ResidentAuditLog.js) |
| RolePermission → `rolepermissions` | Object refs: User. Role, permissions and custom scope | [RolePermission.js](backend/models/RolePermission.js) |
| Room → `rooms` | Capacity and occupant name snapshots | [Room.js](backend/models/Room.js) |
| RoomOccupancy → `roomoccupancies` | Object refs: User, StudentRoster. roomNumber, occupants, rosterReservations, occupantCount, isOverCapacity | [RoomOccupancy.js](backend/models/RoomOccupancy.js) |
| SecurityIncident → `securityincidents` | Object refs: User. reportedBy, status, notes, auditHistory and resolution | [SecurityIncident.js](backend/models/SecurityIncident.js) |
| SocketOutbox → `socketoutboxes` | eventId, rooms, payload, status and attempts | [SocketOutbox.js](backend/models/SocketOutbox.js) |
| StudentRoster → `studentrosters` | Object refs: User, AdmissionImportBatch. Email, PRN, admissionStatus, registrationStatus, doorNumber and link to User | [StudentRoster.js](backend/models/StudentRoster.js) |
| SystemCounter → `systemcounters` | Counter key and sequence | [SystemCounter.js](backend/models/SystemCounter.js) |
| User → `users` | Object refs: User, Department, DashboardInstance. Account/role/status, room, clearance and department fields | [User.js](backend/models/User.js) |

**Join checks.** Join User and roster via the stored user link and normalized identity. Room membership is duplicated in user/roster room fields and occupancy arrays. A category can refer to a department even when its textual labels change. A complaint may have a parent report, service Incident or official AntiRaggingCase pointing back to it. SecurityIncident has no equivalent student-complaint reference. A notification entityId and a generic AuditLog target can refer to different model types. Resolve both type and ID before linking. [StudentRoster.js](backend/models/StudentRoster.js) · [Complaint.js](backend/models/Complaint.js) · [AntiRaggingCase.js L107](backend/models/AntiRaggingCase.js#L107) · [SecurityIncident.js](backend/models/SecurityIncident.js)

<a id="dept"></a>

## 13. Dynamic Department Creation and Configuration

**Worked scenario — Electrical Maintenance.** Electrical already exists as a seed. Use a distinct code and category for a genuinely new team. These are planned observations based on source, with no records created.

1. Main Admin’s department form posts name, code and supported options. createDepartment checks name/code collisions, normalizes policy, and creates a Department. Draft forces inactive. An ordinary create can start active without using the separate readiness transition.
2. If supplied, the supervisor’s User row is updated. A default DashboardInstance is upserted under the code plus `_INSTANCE_1`. Explicit complaintCategories produce ComplaintCategory upserts. The fallback array on Department is distinct from creating category documents. A conflicting category causes a late 409 and department deletion after the supervisor/instance changes. Compare all four collections, including after retry.
3. Assign staff using membership endpoints. Compare primary department, additional departments, supervisor flag and Department.supervisor. On fresh load, StudentComplaints fetches active departments and categories. StaffLayout fetches department-info, displays the current name and renders known module flags. No new browser path is registered. The student form selects intake metadata by category name equal to its selected department value. Distinct department/category labels deserve a specific test.
4. Route one ordinary eligible request. Workload rules decide a worker or manual queue. Department staff must find it by the same complaint ID. The student and management should observe the assignment and later completion. A custom networkService or securityDesk flag does not establish a specialist queue integration until the specialist filters and records agree.
5. Test each stored configuration independently. The department permission keys are viewDept, viewComplaints, createComplaints, assignStaff, manageStaff, slaConfig, viewReports and exportLogs. accessRoles, modules, template, routing rules, recipient settings and flags are separate fields. Universal per-department create/update/delete/approve grants were not found. RolePermission, user overrides, clearance and route guards are separate authorization inputs.
6. Toggle a capability for a named user or their role. Confirm the write in User or RolePermission and inspect PermissionAudit. On the next REST request authMiddleware loads live account data and effective permissions. Frontend identity and department metadata use different refresh mechanisms. Repeat the same allowed/denied decision before reload, after reconnect, and after re-login.
7. Status toggle deactivates the department and bulk-toggles categories. It preserves members and historical complaints. Reactivation through toggle checks active staffing/supervisor, categories, positive SLA and configured recipients with supported exceptions. Editing isActive through updateDepartment and creating active do not traverse the same readiness check. Bulk reactivation may revive a category independently disabled earlier.
8. Retirement records actor/time/reason and requires plans for active work and categories. TRANSFER_TO_DEPARTMENT moves eligible work to an active target and clears its assignment. HOLD_UNASSIGNED is accepted, but the work mutation shown in retireDepartmentAdmin exists only for transfer. The previous supervisor flag is cleared conditionally. Historical rows remain. No general hard-delete or separate department archive command is mounted. Compare current members, instance state and pending work after retirement and any reactivation.

Evidence: [mainAdminController.js L408](backend/controllers/mainAdminController.js#L408), [mainAdminController.js L518](backend/controllers/mainAdminController.js#L518), [mainAdminController.js L829](backend/controllers/mainAdminController.js#L829), [mainAdminController.js L896](backend/controllers/mainAdminController.js#L896), [mainAdminController.js L5239](backend/controllers/mainAdminController.js#L5239), [StudentComplaints.jsx L95](frontend-react/src/pages/student/StudentComplaints.jsx#L95), [StaffLayout.jsx L25](frontend-react/src/pages/staff/StaffLayout.jsx#L25), [workloadRoutingService.js L195](backend/services/workloadRoutingService.js#L195).

## 14. Role-Based Permission and Access Control

**Decision order.** Protected HTTP requests verify the access token, read current User state, apply active/revocation checks, resolve role permissions with individual adjustments, and check student eligibility where applicable. Route gates then admit a baseline role, capability, supervisor or clearance as defined per gate. Controllers apply object ownership, department/floor, category, assignment and state restrictions selectively. An eligible route does not prove all records returned by that route are eligible. [auth.js L7](backend/middleware/auth.js#L7) · [accessPolicy.js L33](backend/services/accessPolicy.js#L33) · [permissionService.js L778](backend/services/permissionService.js#L778)

| Boundary | Observed enforcement and residual uncertainty |
| --- | --- |
| Effective capability | Configured role permissions or defaults, specialty permissions from dashboard grants, personal grants and active delegations are combined. Personal revocations take precedence in the effective set. Students have a capability ceiling. Static role gates and the special security/vault checks are additional decisions. |
| Role vs UI | PrivateRoute allows selected built-in roles directly, custom capability paths on some routes, and clearance helpers on the sensitive desks. A baseline route can stay visibly mounted while an individual backend restriction blocks the action. Main Admin bypasses only the specific route and permission checks coded for that role. |
| Custom scopes | RolePermission.scope supports INSTITUTION, HOSTEL, DEPARTMENT and OWN. getUserScope merges department IDs, floors/blocks and active temporary scopes. roomInScope checks room prefixes. Only callers that use these helpers enforce them. Compare queue, single-record view, action and export. |
| Student isolation | Own complaints list uses studentId. Detail also admits a same-room student on ordinary complaints and populates mobile, guardian and emergency fields. Feedback enforces original reporter. Confidential complaints have a further clearance/ownership gate. Owner rule: roommate status gives no right to view another student's complaint or its attachments. |
| Department assignment | Department-specific assignment checks caller management/supervisor, target role/activity, confidentiality and shared department. Ordinary staff claim checks live scope and availability. Compare every path with the general assignment and transfer handlers. |
| Anti-Ragging | Explicit ANTIRAGGING:VIEW revocation wins, including for Main Admin. Otherwise Main Admin, designated role, live dashboard clearance or individual grant can enter. Department membership alone gives no vault right. A STAFF list is assignment-filtered. Detail and update routines use ID lookups under the desk gate. |
| Security | Main Admin, Head Warden and In-charge have automatic desk entry, plus SECURITY role and specific dashboard grant. Ordinary Warden has no automatic access. STAFF list has narrower scope than desk mutations and room broadcasts. |
| Files and exports | Protected media re-evaluates token/cookie and references. Ordinary media permits broad management and Wi-Fi branches. Confidential media allows clearance or matching reporter/victim logic. Vault server export uses desk clearance and logging. Roster export, resident CSV, staff export flag and UI print have distinct controls. |
| Revocation | REST refreshes live identity when the corresponding user exists. authMiddleware proceeds beyond lookup if no live document is found. Role data saved in an open tab, a room joined at socket connection and document scope in an export must be checked independently. |
| Step-up and administration | Sensitive Main Admin commands use requireRecentStepUp (default ten minutes). stepUpVerifiedAt belongs to the user, which makes concurrent admin sessions a relevant acceptance case. The role matrix does not replace explicit governance-only routes. |

Sources: [App.jsx L66](frontend-react/src/App.jsx#L66), [antiRaggingAccess.js L10](backend/utils/antiRaggingAccess.js#L10), [complaintController.js L683](backend/controllers/complaintController.js#L683), [antiRaggingController.js L43](backend/controllers/antiRaggingController.js#L43), [securityController.js L19](backend/controllers/securityController.js#L19), [protectedMedia.js L110](backend/middleware/protectedMedia.js#L110), [mainAdminRoutes.js](backend/routes/mainAdminRoutes.js).

## 15. Status Lifecycle and Escalation Mapping

| Entity / vocabulary | Allowed operations and actor | Forbidden, ambiguous or divergent edges / history |
| --- | --- | --- |
| Complaint.status · Pending, In Progress, Resolved, Reopened | Ordinary progress Pending → In Progress → Resolved. Owner disputes Resolved → Reopened. Reopened → In Progress returns to work. Same-target generic transitions can be idempotent. | Service transition vocabulary also includes Assigned, Reassigned and Escalated, absent from Complaint.status enum. Assignment/escalation are recorded separately. Student cannot start or resolve. Compare history, ComplaintEvent and actor. |
| Complaint.lifecycleState · SUBMITTED, ROUTED, ASSIGNED, ACCEPTED, IN_PROGRESS, DELAYED, RESOLVED, AWAITING_STUDENT_CONFIRMATION, CONFIRMED, REOPENED, CLOSED, ADMINISTRATIVELY_CLOSED | Router submits/routes/assigns, assignee accepts/starts/delays/completes. Generic resolve → confirmation or CONFIRMED per snapshot. Staff complete → awaiting confirmation. Wi-Fi resolve → RESOLVED. Student satisfaction → CONFIRMED or REOPENED. Admin close/auto-close are separate exits. | No single global transition table governs all writers. Test unstarted completion, terminal reassignment, insufficient after-photo, disallowed subStatus, reopen limit, archive edits and owner-only feedback. Outage bulk resolution and scheduled close have different histories. |
| Escalation · unacknowledged, unstarted, unresolved, emergency, repeatedly reopened and configured levels | Scheduled scans or authorized trigger use deadlines, elapsed time, priority, escalation chain and re-escalation interval. notify/reassign/raise priority according to policy. | Check cycle uniqueness and lastEscalatedAt, event recipients, no double escalation and audit when affected work changes during scan. |
| Service Incident · PROPOSED, CONFIRMED, IN_PROGRESS, RESTORATION_REPORTED, RESOLVED, REJECTED | Detector defaults to five distinct rooms in ten minutes, configurable. Warden operations confirm only a proposal. Reject unlinks children. Assign can progress, resolve closes selected children or leaves them open. | Generic status checks target membership but does not require a particular source. Reject and resolve have independent guards. Event history can identify a role without a unique actor. |
| SecurityIncident · REPORTED, INVESTIGATING, ESCALATED, RESOLVED, CLOSED | Desk creates REPORTED. Allowed status changes append auditHistory with actorId and previous/new. Closing or resolving sets resolvedAt. | No mandatory sequential transition graph in updateIncidentStatus. Check backward transitions, resolution date and duplicate decisions. |
| AntiRaggingCase · CONFIDENTIAL_REPORTED, UNDER_INVESTIGATION, HEARING_SCHEDULED, ACTION_TAKEN, CLOSED | Cleared desk creates, officer assignment may advance first stage, status update sets resolvedAt on action/closure. Notes/actions preserve authors. | Enum validity does not establish mandatory hearing or stage order. Previous status is not consistently in audit details. Source Complaint status is independent. |
| Roster · PENDING_APPROVAL, APPROVED, REJECTED, REVOKED. Registration · NOT_REGISTERED, REGISTRATION_STARTED, REGISTERED | Admissions can approve/reject, revoke/restore and import with auto-approval. OTP completes registration. Student resident state includes ACTIVE, PENDING_APPROVAL, EXPIRED, CHECKED_OUT, REVOKED, NOT_ADMITTED. | Approval reservation and roster save are separate. Old registration state, full former room and rejected/expired eligibility need explicit acceptance cases. Roster statusHistory and auditTrail record decisions. |
| Department · DRAFT, ACTIVE, RETIRED plus isActive | Admin creates draft/active, toggles active or retires with plans. Toggle can reactivate retired on readiness. | Inactive boolean need not equal DRAFT or RETIRED. Member accounts and instances can survive deactivation. |
| Staff availability · AVAILABLE, BUSY, OFF_DUTY, ON_LEAVE, TEMPORARILY_UNAVAILABLE, INACTIVE | Admin, authorized personnel manager and selected self-service API update availability. Scheduler processes leaves. | Availability, isActive and maxConcurrentJobs independently affect routing. Restoring an account need not restore former work. |
| Room · ACTIVE, MAINTENANCE_BLOCKED, RETIRED | Admin block/unblock, retire and time-based block release. Occupancy gates capacity/retirement. | A retired room is historical. Deleting via legacy route is disabled. Check blocked/occupied edge cases. |
| Approval · PENDING → APPROVED or REJECTED | Only another Main Admin, reason required. State stores approver and decidedAt. | Requester cannot decide. A read/check/save sequence is not a conditional single-winner update. Check decision and target independently. |
| Delegation · ACTIVE → EXPIRED or REVOKED. Clearance · grant, recertify, revoke, expire | Management grants bounded responsibility. Expiry or revocation updates user/assignment state and evicts selected sockets. | Delegated permissions cannot legitimately exceed grantor authority. Validate stale browser identity and already subscribed clients. |
| Other tracked states | ExceptionState OPEN/ACKNOWLEDGED/SNOOZED/RESOLVED. Import batch PREVIEWED/COMPLETED/PARTIALLY_COMPLETED/FAILED. Notification pending/dispatched/failed delivery plus independent read status. Outbox PENDING/DELIVERED/FAILED. | Announcement published and time window plus per-user acknowledgement, job RUNNING/SUCCESS/FAILED and lease SKIPPED, and OTP expiry/consumption are independent lifecycles. A declared enum alone proves no UI transition. |

Source anchors: [Complaint.js L29](backend/models/Complaint.js#L29), [complaintLifecycleService.js L8](backend/services/complaintLifecycleService.js#L8), [departmentStaffController.js L782](backend/controllers/departmentStaffController.js#L782), [intakeWorkflow.js](backend/utils/intakeWorkflow.js), [incidentController.js L190](backend/controllers/incidentController.js#L190), [antiRaggingController.js L176](backend/controllers/antiRaggingController.js#L176), [securityController.js L109](backend/controllers/securityController.js#L109), [incidentDetector.js L9](backend/services/incidentDetector.js#L9). §12 links each remaining status schema. For every edge, verify the writer, current source state, next allowed state, actor, timestamp and receiver against §23.

## 16. Notification and Communication Matrix

| Trigger / workflow | Initiator → actual target | Mechanism / expected view and gap |
| --- | --- | --- |
| OTP and admin step-up · A02/A04 | Student or Main Admin → email account | OTP mail is outside the Notification collection. Verify delivered challenge and expiry separately. |
| Ordinary complaint submitted · C01 | Student → Warden, Head Warden, In-charge | Persistent role notices plus complaint:created to owner, management/department rooms. Routing service can additionally notify stakeholders. |
| Internet complaint submitted · C09 | Student → WIFI_INCHARGE | Specialist persistent role notice. Complaint-created event can also reach the wardens room despite REST filtering. Compare the payload audience, not just visible cards. |
| Confidential intake · S03 | Student → Anti-Ragging audience | Redacted role notice, live clearance room and owner complaint event. REST role inbox and live clearance audience differ. |
| Routed, assigned, unassigned · C01/C04 | Routing → active configured recipients, supervisor, assignee, In-charge or oversight according to config | notifyDepartmentStakeholders honors enabled event and recipient flags. Confidential branch filters user recipients and redacts. No-route fallback sends oversight alert. |
| Management assignment / reassignment · C04 | Manager → assignee and selected oversight; supervisor → named assignee | General assignment stores recipient and STAFF role. Supervisor path uses target user IDs. Reassignment emits to new worker. Compare role read query with user-only dispatch. |
| Work progress/completion · C06/C07 | Staff → original student and interested work readers | Department completion sends COMPLAINT_RESOLVED_PENDING_CONFIRMATION directly to student plus status event. Notes, feedback and all status writes do not have a corresponding persistent notice for every viewer. |
| Reminders, acknowledgement delay, SLA breach and escalation · C11 | Scheduler → technician, configured hierarchy, oversight or cleared audience | Persistent user/role notices and escalation-cycle record. Event config, inactive recipients, confidential flag and deduplication affect delivery. |
| Security report/status/note · S02 | Officer → Main Admin, In-charge, Head Warden | Report sends bell alert. Create/status emit incident:created/updated to dept:SECURITY and management. Notes lack matching broadcast. Work outages use the same event names. |
| Official case open and updates · S04–S06 | Vault officer → Main Admin on standalone creation | Standalone alert uses a role broadcast. Case status/note/action save and local invalidate. No matching dedicated case-event sender found. |
| Roster imported, manual add/remove, approve, reject, revoke, restore · A06–A09 | Admissions → ADMISSION_ADMINS | Seven service writers. Role alias maps to Head Warden and In-charge for both REST and socket. Main Admin can operate admissions but is not automatically in that broadcast. |
| Clearance recertification due / Main Admin suspension · G01/G04 | Job or admin → Main Admin | Persisted governance alert. Compare due/expired grant history, active sessions and actor’s own inbox. |
| Critical safety alert · G11 | Main Admin → configured emergency roles, confidential → Anti-Ragging | In-app broadcast. External delivery status explicitly reports skipped or in-app-only even when an external provider is configured. |
| Announcements and approval decisions · G08/G10 | Publisher → defined audience; second admin → approvals list | Announcements use their own persistence and acknowledgement API. No student reader/ack control found. Approval decision handler has no notification call to requester. |
| Read, retry and reconnect · G11/G15 | Recipient or retry job → target user/role sessions | notification:new accompanies durable notice. Mark-read uses personal read/readAt or per-user readBy for role records. Retry tracks attempts. Cross-tab read receipt broadcast not found. |

Individual writers differ on failure: complaint creation catches asynchronous notice/routing errors, while several admission and audit paths await subsequent writes. A business write can succeed before the caller sees a failure or before delivery. Deduplication uses a recipient-scoped key and time window where supplied. Reconcile the exact record count and target audience; a dispatch flag is not a browser receipt. [notificationService.js L9](backend/services/notificationService.js#L9) · [notificationService.js L295](backend/services/notificationService.js#L295) · [complaintController.js L1506](backend/controllers/complaintController.js#L1506) · [admissionService.js L594](backend/services/admissionService.js#L594) · [departmentStaffController.js L879](backend/controllers/departmentStaffController.js#L879) · [securityController.js L93](backend/controllers/securityController.js#L93) · [antiRaggingController.js L161](backend/controllers/antiRaggingController.js#L161)

## 17. Audit Logging and Accountability

| Action family | Recorded evidence | What an investigator can and cannot establish |
| --- | --- | --- |
| Complaint creation, routing, work, feedback | Complaint.statusHistory, ComplaintEvent.actor/previousState/newState, selected AuditLog records | Reconstruct major transitions by complaintId. actorId is optional in history. Some saves precede event creation, some event failures are caught, and automatic/bulk paths have less detail. |
| School admission and resident room/contact action | StudentRoster.statusHistory/auditTrail, AdmissionImportBatch.uploadedBy, ResidentAuditLog, User room fields and RoomOccupancy | Per-record decision and import batch answer different questions. Compare allocation with physical occupancy. Track confidential contact reveals separately from ordinary reads. |
| Confidential case and Security incident | Case notes/actions/evidence plus selected AuditLog for detail/status/officer/export. SecurityIncident has auditHistory and notes | Case list reads and local copies do not establish a per-record access audit. Status log on confidential case records new status. Security status records previous and new. Officer notes and files use separate metadata. |
| Governance, staff lifecycle and department retirement | AuditLog.performedBy/target/details, PermissionAudit for grants/role changes, delegation/clearance records | Reason, old/new value and effective time depend on command. Before/after approval snapshots can be supplied as data rather than independently observed changes. |
| System operation | Request correlation ID in HTTP logs, JobExecutionLog, JobLock and SocketOutbox | Connect API response, job and event to business ID/time where present. A request log, job success, or outbox mark alone cannot establish recipient visibility or a complete before/after history. |

Proposed accountability requirement for review: every sensitive read/export and critical mutation should identify the acting user, role at action time, target, changed values or redacted digest, effective department and time. Compare log accessibility to the protected entity itself. No blanket immutable, transactional audit guarantee was established. [AuditLog.js](backend/models/AuditLog.js) · [PermissionAudit.js](backend/models/PermissionAudit.js) · [ComplaintEvent.js](backend/models/ComplaintEvent.js) · [ResidentAuditLog.js](backend/models/ResidentAuditLog.js) · [mainAdminController.js L5072](backend/controllers/mainAdminController.js#L5072)

## 18. Edge Cases and Failure Scenarios

| ID | Workflows | Condition | Phase 2 acceptance result | Implementation risk |
| --- | --- | --- | --- | --- |
| E01 | [C01](#c01), [C02](#c02) | Student retries after a lost receipt, with a legitimate roommate follow-up present | One ID for the same student/idempotency key. A deliberate child keeps its own ID and parent. One logical submission notification per intended recipient. | Unique partial index and fallback dedup windows cover different cases. Count from all pages. |
| E02 | [C04](#c04), [C06](#c06), [G07](#g07) | Two eligible technicians claim or one completes during a reassignment | Exactly one owner and one accepted completion. Losing client refreshes after conflict. History identifies the winner. | Atomic claim, optional expectedVersion and document saves differ by writer. |
| E03 | [D01](#d01), [D02](#d02) | New code, existing category owner and optional supervisor | Rejected creation leaves old category and supervisor intact and no dangling default instance. | Conflict is detected after side effects. Count new references even if API returned an error. |
| E04 | [D04](#d04), [C05](#c05) | Inactive department is a transfer target or a team retires with open work | Disable is refused while the department owns open jobs. Main Admin reassigns every open job before disabling. | Manual change and full retirement validate destinations differently. HOLD_UNASSIGNED does not satisfy the required reassignment. |
| E05 | [G04](#g04), [G05](#g05), [S05](#s05) | A cleared member loses access while a case is open | Next protected read and next event follow current clearance. Previous browser data is assessed separately. History retains the prior authorized actor. | Desk, media, notification, audit and socket checks have different inputs. |
| E06 | [A08](#a08), [G01](#g01), [C07](#c07) | A student is deactivated while a repair awaits confirmation | Access denial should not destroy the complaint. Keep the repair pending and retain a dashboard reminder for the student. | Verify that the auto-close job cannot treat silence as confirmation. |
| E07 | [C07](#c07), [D05](#d05) | The issue persists after resolution, or the same feedback is sent twice | One feedback outcome and documented reopen with reason. Confirmation/reopen limits apply according to approved category policy. | Feedback, explicit reopen and admin close use different guard sets. |
| E08 | [C01](#c01), [G11](#g11) | Business write succeeds but routing, notification storage or delivery fails | One recoverable business record. Distinguish missing notice, pending dispatch and dispatch without client receipt. | Creating a ticket can succeed after routing error. Some notifications are best effort and retries operate only on recorded notices. |
| E09 | [C07](#c07), [G08](#g08) | Event/audit is written and business write fails, or two reviewers decide at once | No phantom terminal event. One accepted decision, attributable requester and independent decider. Target state is checked separately. | Several writers save event and entity separately. Approval model lacks a conditional pending-to-decided write in handler. |
| E10 | [C03](#c03), [S02](#s02), [S03](#s03), [S05](#s05) | Two unrelated departments or same-room students have different data entitlements | An unrelated reader sees no private record, contact, evidence, notification content or export. Authorized reader sees the minimum approved projection. | List, detail, aggregate, export, file and live-room filters differ. |
| E11 | [G03](#g03), [G04](#g04), [D02](#d02) | Read-only permission becomes write, then is removed while logged in | Grant and removal appear in current server decisions. Fresh login, direct route and menu converge to effective authority. | Portal eligibility, module flags and object-level authority are separate. |
| E12 | [R02](#r02), [R03](#r03), [A07](#a07) | Two admissions/transfers compete for one remaining bed | At most one additional occupant or reservation. Count, linked User, roster and history match after retry. | Atomic destination update does not make all other collection writes a transaction. |
| E13 | [C10](#c10) | Some children of a restored outage are resolved and others kept open | Every kept-open child remains independently actionable. Both directions of links, status, event and owner detail agree. | Parent holds linked IDs while child resolution can change only the child fields. |
| E14 | [S03](#s03), [S04](#s04), [S06](#s06) | Two conversions of the same confidential report and two open case desks | One official source-to-case link, unique case reference, timely authorized refresh and no disclosure to another desk. | The partial unique source index must exist in DB. Dedicated case emitters were not found. |
| E15 | [C03](#c03), [G10](#g10), [G12](#g12) | Many pages, filtered views, new rows arrive during paging | No missing eligible entity, doubled membership or misleading total. Compare stable ID sets under a fixed snapshot. | First 200 owner records, first safety page, limit-before-filter announcements and shifting offsets affect interpretation. |
| E16 | [G11](#g11), [G15](#g15) | Same alert delivered twice, clocks/reconnect cause out-of-order hints, two role recipients read independently | Client converges to stored state. Per-user read history remains separate. Replay adds no business write. | Outbox and bell use different paths. Socket delivery has no client receipt guarantee. |
| E17 | [C12](#c12), [G14](#g14) | Evidence is referenced only in a nested field, or removed from its last record | Keep live referenced evidence under authorized access. Clear eligible orphan only after retention grace. | Lookup reference set and cleanup reference set need parity. |
| E18 | [A06](#a06), [A09](#a09), [R04](#r04) | Workbook has duplicate identities, a rejected row and a registered student absent in full-sync mode | Preview lists consequences before commit. Per-row results, batch counts, resulting eligibility, bed totals and notices reconcile. | Full roster sync can revoke missing students. Partial results can be legitimate. |
| E19 | [R05](#r05), [D04](#d04), [G09](#g09) | Topology or department configuration changes while forms are open | Server rechecks eligibility and capacity. Old forms cannot commit blocked allocations or unexpectedly reactivate disabled categories. | Cache refresh interval and bulk category toggling can produce stale choices. |
| E20 | [A01](#a01), [A04](#a04), [G02](#g02) | An invalid or unresolvable identity, expired step-up, or revoked session is presented | Protected operations require a current eligible principal and appropriate step-up. Denial leaves business records and confidential audiences untouched. | Live-user lookup, account-bound step-up and socket handshakes have distinct lifetime semantics. |
| E21 | [C03](#c03), [G04](#g04), [S02](#s02) | Client uses a bookmarked detail, unknown/malformed reference, or a valid record beyond its scope | Server gives a bounded denial or validation error and leaves data unchanged. Frontend handles the outcome without showing prior user data. | Route-specific ObjectId validation and handler filters are uneven. |
| E22 | [G10](#g10) | User is outside the floor/department/time audience of a published message | Audience list and acknowledgement agree. The user cannot record an acknowledgement for another audience. | Read filter is broader in detail than the acknowledgement check. |
| E23 | [A03](#a03), [R02](#r02) | Self-service room edit, clear and admin transfer overlap | One current room or a fully vacated bed. No stale reservation or duplicate occupant. Who may authorize the move is an owner decision. | Non-empty change runs allocation service. Empty input has a separate update branch. |
| E24 | [C11](#c11), [G11](#g11) | Confidential SLA threshold is crossed while recipient is revoked or inactive | Allowed readers receive only approved redacted metadata. No duplicate cycle or unauthorized inbox entry. | Role recipients, configured individual recipients and live clearance use different logic. |

For a partial or policy-dependent row, an expected result is a proposed acceptance criterion. The review owner can change it before test execution. Do not record a pass from a toast or HTTP status alone.

<a id="gaps"></a>

## 19. Identified Integration Gaps

| Priority / workflow | Observed break in the handoff | Evidence |
| --- | --- | --- |
| P0 · S01 | Verify creation, routing, automatic Warden alert and student status against the same complaint ID. | [Complaint controller](backend/controllers/complaintController.js) |
| P0 · S03/S06 | A source-to-case API exists and a unique partial sourceComplaintId index is declared. The routed vault lacks a conversion action. The desk subscribes to dedicated case events while searched controller/socket producers do not emit them. Closing a case does not write source Complaint.status. | [antiRaggingController.js L379](backend/controllers/antiRaggingController.js#L379) · [AntiRaggingCase.js L107](backend/models/AntiRaggingCase.js#L107) · [AntiRaggingDashboard.jsx L59](frontend-react/src/pages/antiragging/AntiRaggingDashboard.jsx#L59) · [socket.js](backend/socket.js) |
| P0 · G08 | Approval decision records requester, independent decider, reason and status and appends audit. The decision function ends there. No generic execution or mandatory approval reference was found on corresponding governance mutations. | [mainAdminController.js L5043](backend/controllers/mainAdminController.js#L5043) · [mainAdminController.js L5072](backend/controllers/mainAdminController.js#L5072) · [mainAdminRoutes.js](backend/routes/mainAdminRoutes.js) |
| P0 · D01/D04 | Department conflict cleanup can leave ancillary writes. Direct active creation/edit differs from toggle readiness. HOLD_UNASSIGNED lacks a work-clearing mutation. Category bulk enable and default workspace metadata can diverge from operator intent. | [mainAdminController.js L408](backend/controllers/mainAdminController.js#L408) · [mainAdminController.js L714](backend/controllers/mainAdminController.js#L714) · [mainAdminController.js L5291](backend/controllers/mainAdminController.js#L5291) |
| P0 · C01/C06/C10 | Stored reports can lack routing after a caught error. Work completion, generic resolve, Wi-Fi and incident-child closure produce different lifecycle/event histories. A resolved count cannot certify student confirmation. | [complaintController.js L494](backend/controllers/complaintController.js#L494) · [departmentStaffController.js L844](backend/controllers/departmentStaffController.js#L844) · [incidentController.js L337](backend/controllers/incidentController.js#L337) |
| P1 · D02/C09 | Configured modules and access roles have different enforcement from route gates. Staff navbar expects heatmap while templates seed spatial_map. Wi-Fi queue, contact and mapping logic recognizes legacy category keys. | [StaffLayout.jsx L32](frontend-react/src/pages/staff/StaffLayout.jsx#L32) · [bootstrapService.js L13](backend/services/bootstrapService.js#L13) · [complaintController.js L2089](backend/controllers/complaintController.js#L2089) · [serviceController.js L23](backend/controllers/serviceController.js#L23) |
| P1 · G10/G11 | Signed-in announcement listing and acknowledgement have server paths without a located audience reader/ack control. A stored personal student completion notice has no corresponding bell in StudentLayout. The student complaint page has status listeners. | [notificationController.js](backend/controllers/notificationController.js) · [StudentLayout.jsx](frontend-react/src/pages/student/StudentLayout.jsx) · [departmentStaffController.js L879](backend/controllers/departmentStaffController.js#L879) |
| P1 · R01/G12/G15 | Mount-time lists, query caches and per-component listeners refresh differently. First pages and fixed display cohorts can look complete. Local action success does not update every other session. | [SocketContext.jsx L91](frontend-react/src/context/SocketContext.jsx#L91) · [StudentRoom.jsx L19](frontend-react/src/pages/student/StudentRoom.jsx#L19) · [securityController.js L19](backend/controllers/securityController.js#L19) · [useHoidssData.ts](frontend-react/src/components/hoidss/useHoidssData.ts) |

## 20. Missing or Incomplete Workflows

**Missing source-supported expectation.** S06 is counted as NOT IMPLEMENTED for the specific second-desk case-event handoff. The case CRUD and first desk’s own refetch exist (S04). No matching emit for either exact event in the backend sources reviewed. [AntiRaggingDashboard.jsx L65](frontend-react/src/pages/antiragging/AntiRaggingDashboard.jsx#L65) · [antiRaggingController.js L176](backend/controllers/antiRaggingController.js#L176) · [socket.js](backend/socket.js)

**Partial integrations.** S03, G08, D01/D04 and C06/C10 have writers and receivers but incomplete linking, policy or reconciliation. G10 has a recipient API without a located audience-facing acknowledgement action. Staff note/delay/accept and dedicated availability APIs, department retirement and certain resident bulk/reversal operations have uneven frontend coverage (§11). The institution’s critical-alert service explicitly returns external delivery as unimplemented even under an enabled provider configuration. [notificationService.js L528](backend/services/notificationService.js#L528)

**Scope decisions.** Q01–Q06 are closed scope decisions. Gate passes, visitors, student leave and entry/exit logs are permanently excluded. Wi-Fi device registration/provisioning, fee processing, two-way student messaging, accommodation appeals and splitting one job across departments are excluded. A mandatory second administrator or sequential management sign-off is not required. Keep the existing approval module in the source inventory only.

**Unclear at deployment.** U01 requires the actual socket adapter, process count and Mongo topology. Physical indexes, deployment-time grants, scheduled jobs, live mail and external storage cannot be decided from code alone.

## 21. Potential Security and Data Consistency Risks

| Priority | Exposure or integrity concern | Defensive verification target |
| --- | --- | --- |
| P0 · S03/S05/G11 | Record scopes differ between vault list, bounded case detail, officer assignment, export, notification and media. Officer assignment checks that a User exists without requiring active investigator eligibility in that handler. | Compare approved audience across every surface. Preserve redaction for former clearance holders. [antiRaggingController.js L254](backend/controllers/antiRaggingController.js#L254) · [notificationService.js L127](backend/services/notificationService.js#L127) |
| P0 · C03/C12 | Same-room detail populates resident/guardian/emergency fields and ordinary file serving permits broad Wi-Fi/management access. Case evidence also authorizes a victim identity match. | Approve a field-level disclosure matrix. Review a synthetic reference inventory and projected fields against it. [complaintController.js L683](backend/controllers/complaintController.js#L683) · [protectedMedia.js L115](backend/middleware/protectedMedia.js#L115) |
| P0 · C04/G11 | Assignment alert may identify both individual recipient and STAFF recipientRole. Inbox uses either condition, unlike user-first socket dispatch. Ordinary assignment branch does not mirror the confidential submission notification branch. | Ensure an unrelated technician has no assignment content in stored inbox/list/unread, and ordinary supervisors see no private case identifiers. [complaintController.js L1506](backend/controllers/complaintController.js#L1506) · [notificationService.js L124](backend/services/notificationService.js#L124) |
| P0 · S02/C09 | Security socket payload includes incident, sent to management and department rooms independently of desk list restrictions. Ordinary Wi-Fi complaint events can target wardens while their REST list excludes network issues. | Require agreement among allowed readers, room membership, emitted fields and reconnect behavior. [securityController.js L6](backend/controllers/securityController.js#L6) · [socket.js L346](backend/socket.js#L346) · [complaintController.js L849](backend/controllers/complaintController.js#L849) |
| P0 · A01/G02/G04 | REST auth can continue past an absent live user and keeps the decoded identity. Clearance and role changes can alter REST and existing sockets at different times. | A session must have a current authorized principal at every protected boundary. Check deactivation, absent user, role change, recertification and logout-all separately. [auth.js L23](backend/middleware/auth.js#L23) · [clearanceService.js L24](backend/services/clearanceService.js#L24) |
| P0 · G08/D01/R02 | Approval decisions, department creation and bed moves involve multiple writes. Some use atomic per-document updates or compensation. A historic audit entry alone cannot prove overall consistency. | Assert single accepted decision, no dangling refs, one resident bed and recoverable partial completion after retry. [mainAdminController.js L408](backend/controllers/mainAdminController.js#L408) · [mainAdminController.js L5072](backend/controllers/mainAdminController.js#L5072) · [roomOccupancyService.js L325](backend/services/roomOccupancyService.js#L325) |
| P1 · G10/D02/G12 | Audience rules, cached permissions, presentation flags and queried operational scopes are independently evaluated. Returning a smaller list does not constrain a detail, export, or acknowledgement route. | Review aligned resource predicates for synthetic users across each read and write family. [notificationController.js](backend/controllers/notificationController.js) · [accessPolicy.js](backend/services/accessPolicy.js) · [StaffLayout.jsx L32](frontend-react/src/pages/staff/StaffLayout.jsx#L32) |

These are findings from local source and acceptance questions. They describe possible disclosure or inconsistency, with no assertion about live incidents or successful unauthorized access.

<a id="test-plan"></a>

## 22. Comprehensive Browser Testing Plan

**Execution is pending approval.** Use isolated test accounts and synthetic records in the approved environment. Prepare two students sharing a room, a student on another floor, an eligible non-resident, an external roster resident, Warden with and without floor scope, Head Warden, In-charge, two Main Admins, two technicians in one department, an unrelated technician, supervisor, Wi-Fi operator, dedicated and separately cleared safety users, and a limited custom role. A clearance-granted staff user and a dedicated role are distinct fixtures. Include an active, draft and retired test department.

**Notation.** B = browser, A = direct API contract, D = read-only database verification, M = multiple accounts, S = independent sessions, RT = real-time event verification. Each row is a planned end-to-end case, with §23/24 specifying the accompanying API and database observations. Priorities are P0 core integrity/security, P1 major integration, P2 secondary flow and P3 usability. Keep recipient sessions open before the action. Record the view immediately, after a fresh authorized fetch, after navigation and after sign-in. A known gap is a candidate failure, never a waived assertion. For policy-dependent cells use the approved owner answer before pass/fail.

The owner decisions in §25 govern all cases below, including alert, case export, evidence and audit audiences. References to cleared investigators mean readers authorized under the Main Admin configuration. A second-admin approval and auto-closure for silence are not acceptance requirements.

### P0 · workflow cases

| Test ID | Workflow | Preconditions | Action | Expected frontend | Expected backend / database | Expected cross-dashboard result | Priority / tools |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T-A02 | [A02](#a02) | Approved unexpired resident, or eligible institutional non-resident | Submit email, verify one-time code, link or create student, complete any required resident profile | Resident sees assigned room or profile completion, non-resident sees limited home | Registered resident links to roster and converts the room reservation. Eligible non-resident gets limited access | Admissions shows linked registered student and converted bed reservation | P0 · B / A / D / M / S |
| T-A03 | [A03](#a03) | Authenticated student with an existing profile | Edit permitted personal details, save, revisit student profile and resident directory. Exercise language persistence separately | Profile and room display saved values after identity refresh | Profile fields reflect accepted changes. A moved occupant should appear once in the new room with a consistent roster | Resident directory and occupancy agree with student display | P0 · B / A / D / M / S |
| T-A04 | [A04](#a04) | A signed-in Main Admin encounters a step-up protected command | Request code, verify, retry original authorized command | Challenge appears, valid verification resumes the original command once | A recent step-up timestamp authorizes the time-limited retry. Invalid code leaves the command unapplied | Only the intended administrative action is audited | P0 · B / A / D |
| T-A06 | [A06](#a06) | Admissions authority and a workbook or manual student identity | Select sheet and mappings, preview rows, resolve conflicts, commit selected rows or add/edit one student, reload roster and batch | Preview, per-row commit result and batch history reconcile | Committed rows carry admission state and room allocation or reservation where applicable. Preview produces no roster write | Second admissions desk and occupancy show accepted rows only | P0 · B / A / D / M / S / RT |
| T-A07 | [A07](#a07) | Fees already paid outside HMS, roster record pending | Head Warden reviews admission and records the decision | Roster shows the decision | Eligibility and reservation reflect the accepted decision | Student access follows eligibility | P0 · B / A / D / M / S |
| T-ROOMMATES | A07 / R02 | Returning second- or third-year students, current annual hostel rules known | Head Warden permits roommate choice, students submit their choices to the Head Warden, then review allocation | Choices and resulting allocation can be distinguished | Room and roommate assignment follows the applicable year’s rules and capacity | Residents and Head Warden see the resulting allocation. Verify UI support before classifying this path | P1 · B / A / D / M / S |
| T-A08 | [A08](#a08) | Existing roster identity and, separately, an already registered student session | Revoke with reason, inspect access and bed, restore eligibility and evaluate fresh identity | Roster shows revocation then restored eligibility where allowed | Revocation is visible on roster. Restoration must reconcile the linked student, dates and room capacity | Student session and occupancy agree with the current decision | P0 · B / A / D / M / S / RT |
| T-C01 | [C01](#c01) | Resident with eligible room and an active routable category | Select department and category, attach optional media, submit, route by policy, inspect owner list and receiving queue | Student receives one trackable ticket with its current assignment or explicit unassigned state | One complaint holds student, room, department, lifecycle, assignee or unassigned reason, time limits and submission history | Correct department and managers can find the same ID | P0 · B / A / D / M / S / RT |
| T-C02 | [C02](#c02) | Two residents in the same room with an open service issue | Check existing issue, submit or link a related report, retry the same submission key and inspect both histories | Quick report distinguishes existing report, retry and new related report | Same-user retry resolves to one complaint. A deliberate related report keeps its own identity and parent relationship | Each student sees only their own report. Duplicate notices and related IDs must not disclose the other student's complaint | P0 · B / A / D / M / S / RT |
| T-C03 | [C03](#c03) | Reporter, roommate, current handler and uninvolved colleague | Compare lists, details, media, exports and notifications for one ordinary complaint | Reporter and current handlers can see it. Roommate and uninvolved colleague see no complaint details | Same record-level rule on direct requests and event delivery | Uninvolved users receive no identifiable complaint data, including from a duplicate lookup | P0 · B / A / D / M / S / RT |
| T-C04 | [C04](#c04) | Open work, eligible active assignee, correct departmental scope | Claim unassigned work or select a colleague, then reassign with reason and reread both staff queues | Only a user authorized by Main Admin can assign work. One staff member has the active job with latest assignment shown | One assignedTo, assignment timestamp, lifecycle and history. Prior owner loses active work | Old assignee loses access unless still handling the case. Reporter and current handlers see the updated assignment | P0 · B / A / D / M / S / RT |
| T-C05 | [C05](#c05) | An open scoped complaint and an authorized supervisor or manager | Move to another team, change urgency or add an administrative note, inspect old/new queues and student-visible fields | New department, priority or note is visible to its entitled viewer | Department/priority and history reflect accepted action, old ownership is reconciled, private notes follow intended visibility | Old queue loses the ticket and new queue receives a routable unassigned job | P0 · B / A / D / M / S / RT |
| T-C06 | [C06](#c06) | Assigned open job and applicable category evidence rules | Accept or start, document note or delay, submit completion evidence, reopen student detail | Staff sees recorded progress and completion, including required evidence | Assigned job records timestamps, progress, resolution and transition history. Staff completion awaits student confirmation | Student can review the completed repair and management sees matching timestamps | P0 · B / A / D / M / S |
| T-C07 | [C07](#c07) | The owner has a resolved issue eligible for feedback | Submit satisfaction or reason and optional evidence, reread owner detail, staff work queue and history | Student sees confirmed outcome or reopened issue with reason | Satisfied sets CONFIRMED. Unsatisfied records feedback and REOPENED. Related timestamps and actor identify the response | Technician and supervisor see updated actionable or finished state | P0 · B / A / D / M / S / RT |
| T-C09 | [C09](#c09) | Recognized Wi-Fi complaint and Wi-Fi portal authority | Load queue and map, inspect allowed contact, move issue to In Progress then Resolved, reread student detail | Wi-Fi queue and map show the same authorized ticket and state | Same complaint records work start, resolution note, resolvedAt and lifecycle RESOLVED | Owner sees specialist resolution and other departments retain approved visibility only | P0 · B / A / D / M / S / RT |
| T-C10 | [C10](#c10) | Qualifying service reports from enough distinct rooms in the configured window, or management-created incident | Group proposal, confirm or reject, assign/progress, unlink or resolve selected children, retain still-open cases | Outage modal shows parent status, linked rooms and child decisions | Parent list and each child incidentId, status, timestamps and histories should agree on restoration | Students see the correct individual result including a still-open issue | P0 · B / A / D / M / S |
| T-C11 | [C11](#c11) | Unacknowledged or overdue work and a policy with timing and recipients | Evaluate deadlines, flag overdue, apply configured escalation or fallback, acknowledge/snooze exception and rescan | Overdue flags and exception disposition correspond to actual deadlines | Complaint flags, escalation entry, escalation level and exception disposition are independently traceable | Correct supervisor sees appropriate notice or exception, other departments do not | P0 · B / A / D / M / S / RT |
| T-C12 | [C12](#c12) | Authorized complaint or case with an upload or stored evidence reference | Submit evidence, read it as an authorized reviewer, compare reference ownership and orphan-cleanup eligibility | Intended reviewer sees valid evidence and expected denial for private files | Valid references stay associated with their record and remain available while policy permits | File boundary matches record boundary, retained evidence persists after cleanup | P0 · B / A / D / M / S |
| T-D01 | [D01](#d01) | Unique name and uppercase code, non-conflicting category and permissible policy | Create Electrical Maintenance with a distinct code and category, inspect admin detail and default instance, check intake metadata | Admin sees one department with expected code, category and default instance | One Department ObjectId, one code-derived workspace and requested category ownership. Optional supervisor link and audit cite new entity | Intake and team metadata expose it only at the appropriate lifecycle stage | P0 · B / A / D / M / S |
| T-D02 | [D02](#d02) | A department and a uniquely owned category | Edit flags, labels, workload, SLA, escalation chain, category fields and module selection, then read intake and staff navigation | Selected modules and configured intake questions appear on the relevant pages | Stored category configuration drives supported intake and deadline rules. Instance module edits and access metadata should match department | Server-enforced capability and routing behavior match the configured policy | P0 · B / A / D / M / S |
| T-D03 | [D03](#d03) | Active department, eligible staff and current supervisor if replacing one | Assign staff, select supervisor, remove or transfer a member and compare both team records | Members and supervisor shown on admin detail match staff profile and colleagues | User.departmentId, authorizedDepartments and isSupervisor agree with Department.supervisor and current colleagues | Former member stops receiving new team work or confidential updates | P0 · B / A / D / M / S / RT |
| T-D04 | [D04](#d04) | Department has open work and completed history | Attempt disable with open jobs, then have Main Admin reassign them and disable. Repeat for each entry point that can deactivate a team | First attempt leaves the team active. After reassignment, disabling succeeds | No open job remains owned by the disabled team. Completed history retains its department | Receiving handlers see their jobs and the inactive team is excluded from intake | P0 · B / A / D / M / S |
| T-D05 | [D05](#d05) | Configured category with typed questions and workflow requirements | Publish form, validate answers on intake, carry category policy into work, resolution and follow-up | Form displays the configured fields and refuses invalid answers | Validated intake answers and workflow fields persist. After-photo, confirmation or reopen policy should apply consistently across close paths | Assignee and student observe the same evidence and confirmation requirements | P0 · B / A / D / M / S |
| T-G01 | [G01](#g01) | Authorized administrator with appropriate users permission | Create and configure identity, assign role and scopes, change active status, compare next login and protected request | User detail shows updated role, active state and scope | One user identity owns role, permitted departments and active status. Deactivation denies a live user on subsequent authorized reads | Account holder’s next authorized action reflects current server state | P0 · B / A / D / M / S / RT |
| T-G02 | [G02](#g02) | Known active sessions and recent admin step-up where required | Reset credentials or revoke sessions, inspect subsequent auth and reconnect, sign in with the approved credentials | Revoked/reset sessions follow the command-specific sign-in behavior | Refresh material is invalidated and revocation boundary applies according to the operation. Socket ejection alone is transient | Other active sessions and sockets reflect intended revocation scope | P0 · B / A / D / M / S / RT |
| T-G03 | [G03](#g03) | Step-up and role management authority | Create scoped role, toggle permission, preview explanation, restore defaults or delete an unused custom role | Matrix, role list and explanation agree on accepted change | Role row and permission audit persist. New effective permissions are recalculated during authorization | Target identity receives authorized routes and named operations after refresh | P0 · B / A / D / M / S |
| T-G04 | [G04](#g04) | Eligible non-student target and step-up where specified | Override capability, grant timed clearance, recertify or revoke, inspect REST, desk navigation, history, socket and subsequent login | Grant, revoke, recertification and audit history show current state | Individual grants/revokes, live dashboardPermissions, grant history and expiry are reconciled by the relevant services | Target desk, media, inbox and socket obey same effective authority | P0 · B / A / D / M / S / RT |
| T-G05 | [G05](#g05) | Allowed grantor, eligible delegate, interval and scope | Create delegated responsibility, evaluate at start/end, revoke early and inspect effective access | Delegation list displays actor, scope and active period | Bounded delegation includes permissions and scope. Expiry/revocation removes delegated authority and records history | Delegate’s effective access appears only during allowed interval | P0 · B / A / D / M / S / RT |
| T-G07 | [G07](#g07) | Staff currently has work or scheduled leave and a viable reassignment plan | Set availability, inspect dependencies, transfer work or department, deactivate or restore staff and inspect both queues | Availability and dependency view show disposition of unfinished work | Availability affects candidate selection. Transfers and unfinished work must remain accountable after deactivation | Old/new assignees and departments see one consistent set of active jobs | P0 · B / A / D / M / S / RT |
| T-G08 | [G08](#g08) | Historical governance module | Excluded from required acceptance cases | No additional approval screen required | Existing role authorization applies | No second administrator required | Outside acceptance plan |
| T-G10 | [G10](#g10) | Published item with role, time window and optional department/room constraints | Create or schedule message, load audience feed, acknowledge once, compare published and acknowledgement lists | Only intended audience can read and acknowledge published message | Announcement retains audience, publication state and acknowledgedBy. Replies must belong to intended audience | Publisher sees one acknowledgement per eligible user | P0 · B / A / D / M / S |
| T-G11 | [G11](#g11) | An individual alert, a role alert and two users of the same role | Read list and unread count, mark single/all, refresh both sessions, retry a failed dispatch or issue critical alert | Bell unread count and list agree after marking one/all and refreshing | Individual read/readAt or role readBy changes for the correct recipient. Retry metadata is distinct from business state | Second user’s read state remains independent and deep link reaches entitled record | P0 · B / A / D / M / S / RT |
| T-G13 | [G13](#g13) | An attributable resident, complaint, configuration or permission change | Open applicable trail, filter by actor and target, compare previous/new values and immutable identity to entity history | Audit view identifies actor, target, action and event time | Distinct audit stores retain different evidence. Not every business mutation supplies both values or a durable log | Independent authorized reviewer reconstructs before/after without disclosing private data | P0 · B / A / D / M / S |
| T-G15 | [G15](#g15) | Two sessions and a durable change while one is disconnected | Reconnect, compare owner, work queue and notification bell with fresh REST records and database state | Previously disconnected view converges without a duplicate card | Eligible queries converge to the current stored version. No extra complaint is created by replay | Both sessions agree with latest durable state and authorized event membership | P0 · B / A / D / M / S / RT |
| T-R01 | [R01](#r01) | Resident authority and at least two residents with different rooms | Search directory, open drawer, reveal or edit contacts, read complaint history, compare occupancy, reports and allowed export | Directory, drawer and report agree on allowed fields | Resident identity, room and scoped history agree. Reveal/edit leave accountability evidence where handled | Second authorized admin sees the edit while unentitled views remain redacted | P0 · B / A / D / M / S |
| T-R02 | [R02](#r02) | Valid available destination with capacity and an eligible student | Select resident and destination, transfer, reread both rooms and student identity. Compare legacy allocation entry | Directory shows new room with updated old/new counts | Exactly one current bed per student. Old/new counters, reservation, student location and legacy room consumers must agree | Student profile and staff room map converge to new location | P0 · B / A / D / M / S |
| T-R03 | [R03](#r03) | Active resident or previously checked-out resident and an authorized operator | Preview seasonal changes before applying. Check out or reverse one checkout and inspect eligibility and bed | Checked-out resident disappears from active occupancy, reversal shows restored eligible room | Checkout vacates occupancy and updates student status. Reversal can only restore a valid available place | Student access and admissions reflect the same residency outcome | P0 · B / A / D / M / S / RT |
| T-R05 | [R05](#r05) | Layout permission, valid room and occupancy below proposed usable capacity | Add or edit room, apply or release maintenance block, retire an eligible room, refresh map and allocation picker | Layout shows updated room capacity, block or retirement | Room status, configured capacity and block dates drive availability. Retirement preserves historical identity | Other room selectors reflect new availability on permitted refresh | P0 · B / A / D / M / S |
| T-S01 | [S01](#s01) | Student and in-scope Warden in separate sessions | Submit a Security complaint and retry with the same submission key. Have a handler update its status. | Student sees the ordinary complaint status and subsequent change | One complaint and one creation alert per intended audience | Warden receives the alert without officer action and opens the complaint. A new desk intake item must not appear. | P0 · B / A / D / M / S / RT |
| T-S02 | [S02](#s02) | Authorized desk identity with a synthetic incident and optional assignee | Record title, severity and location, update status, append note, inspect a second authorized desk session | Officer sees saved note, severity and current status | reportedBy, assignment, status, resolution summary, notes and embedded history carry incident facts | Authorized senior desk converges, other staff see only their allowed records | P0 · B / A / D / M / S / RT |
| T-S03 | [S03](#s03) | Identified student and signed-in staff with different access | Submit a named Anti-Ragging report and compare authorized and unauthorized views | Anonymous student submission unavailable | Reporter identity retained and protected | By default only Hostel In-charge and Main Admin see the report on the staff side. Main Admin configures access | P0 · B / A / D / M / S / RT |
| T-S04 | [S04](#s04) | Cleared operator with a case or sufficient standalone intake details | Create case, record hearing/status, append dated notes and actions, reload the case and authorized list | Desk lists new case, notes, action and status on reload | Reference, victim representation, current state and investigator entries persist independently of any source complaint | Other eligible investigators read the latest stored state within assigned scope | P0 · B / A / D / M / S / RT |
| T-S05 | [S05](#s05) | Case exists, candidate officer and appropriate clearance | Open admin detail, select officer, add evidence metadata, request report and compare stored access/audit entries | Admin case detail shows assigned officer, evidence and export result | assignedOfficer and evidenceMedia are saved. Case access, assignment and server export have distinct audit actions | Eligible assignee sees case while prior or ineligible staff follow defined scope | P0 · B / A / D / M / S |
| T-S06 | [S06](#s06) | Two authorized investigators have the same desk open | One saves a change, second desk awaits the antiragging:created or antiragging:updated event subscribed to by the page | Second open case desk refreshes automatically for created/updated case | Case mutation persists. A fresh list read can recover it. A matching server case-event producer was not located | Only entitled second session receives the update, fresh REST supplies comparison | P0 · B / A / D / M / S |

### P1 · workflow cases

| Test ID | Workflow | Preconditions | Action | Expected frontend | Expected backend / database | Expected cross-dashboard result | Priority / tools |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T-A01 | [A01](#a01) | Active account with a supported role or portal capability | Sign in, resolve home from the returned identity, refresh the session, then sign out | Home opens for the current role and sign-out returns to login | Refresh hash and expiry belong to the account. The client clears its session and returns to login | A second session follows the approved refresh and revocation policy | P1 · B / A / D / M / S |
| T-A09 | [A09](#a09) | Existing filtered roster, batch and removable record | Read paged records, inspect batch and history, export filtered set, compare removal eligibility | Export rows and visible filters match, protected deletion is refused | Read/export reflects the selected population. Removal service rejects protected records and logs permitted removal | History and count reflect only accepted changes | P1 · B / A / D / M / S / RT |
| T-C08 | [C08](#c08) | Repair awaiting student response, including an inactive account | Reach the configured response deadline and inspect pending work and the dashboard reminder | Student sees a reminder to respond when able to access the dashboard | Repair remains awaiting response. Store the reminder for later delivery if the student cannot sign in | Staff sees the response is outstanding. Silence does not confirm or close the repair | P0 · B / A / D / M / S |
| T-G06 | [G06](#g06) | Staff management gate, relevant user permission and valid identities | Preview spreadsheet, commit or create manually, edit profile, inspect searchable staff roster and usable sign-in | Staff roster reports valid imported/edited employees and errors | Accepted staff records include identity, department and availability. Invalid rows are reported | Supervisor sees active members and employee can sign in using approved onboarding | P1 · B / A / D / M / S |
| T-G09 | [G09](#g09) | Authorized settings editor and an existing setting-dependent workflow | Read settings, edit supported institutional values or holidays, then calculate a new policy-dependent decision | Settings page shows persisted selected value after reload | Persisted settings affect consumers that load them, including campus calendar and service detection | New qualifying workflow uses updated threshold or calendar | P1 · B / A / D / M / S |
| T-G12 | [G12](#g12) | Data across dates, floors, departments, statuses and confidentiality classes | Compare KPIs, staff drilldown, heatmap, trend, scorecard and underlying queue using the same interval and cohort | Filtered KPI, drilldown and room views agree on IDs and interval | Reads aggregate existing records. Display counts and timing must reconcile with scoped source identities | Management totals reconcile to entitled operational records | P1 · B / A / D / M / S / RT |
| T-G14 | [G14](#g14) | Eligible jobs, stale outbox record, or migration preview | Review jobs, recover pending events, run retention or maintenance with scope, compare preview and rollback response with occupancy | Job state and maintenance responses distinguish dry-run, write and retry | Lease and job logs record runs. Outbox attempts track dispatch. Migration rollback handler records a dry-run result | Actual affected records agree with reported effects after another authorized read | P1 · B / A / D / RT |
| T-R04 | [R04](#r04) | Senior CSV authority and an existing roster of residents | Download template, preview rows, confirm eligible changes, compare directory and occupancy | Preview and import results identify accepted and skipped rows | Each accepted change is attributable to an input row. Rejected and duplicate rows do not consume an extra bed | Second directory and room view match the confirmed import | P1 · B / A / D / M / S |
| T-U01 | [U01](#u01) | Deployment has multiple backend processes, if applicable | After approval, verify deployed adapter, process placement, lease ownership and delivery to a different process | Sessions served by different processes see the same current result | One logical business change, no duplicate durable change, authorized client converges | Recipient on the other process converges without unauthorized delivery | P1 · B / A / D / M / S / RT |

### P2 · workflow cases

| Test ID | Workflow | Preconditions | Action | Expected frontend | Expected backend / database | Expected cross-dashboard result | Priority / tools |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T-A05 | [A05](#a05) | Open registration page | Submit the registration form and inspect the advertised onboarding alternative | Public form reports administrative provisioning requirement | Server refuses public account creation. Staff require provisioning and students use OTP | No new account appears in administration | P2 · B / A / D |

### Usability

| Test ID | Workflow | Preconditions | Action | Expected frontend | Expected backend | Expected cross-dashboard result | Priority / tools |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T-UX1 | A03 | Signed-in user and two supported locales | Switch locale, reload, and inspect current page and next login | Selected locale survives supported persistence path | User.preferredLanguage matches valid choice | Second session sees preference on fresh identity load | P3 · B/A/D/S |
| T-UX2 | G11 | Authorized user with notice and deep link | Follow link and return to bell on narrow and wide screens | Correct record opens, navigation remains usable | Read state belongs to current user | Unrelated viewer gains no new access | P3 · B/A/M/S |

**Parameter coverage.** Repeat the mapped cases for every meaningful row of §5 and every department class in §8. Include each active template, custom flags, distinct accessRoles, read-only, read/write and explicit denial, primary vs additionally authorized membership, supervisor replacement, re-login, and role with no portal. For each row of §16, record sender, every included and one excluded recipient, expected bell link and stored entity ID; observe read/unread in two sessions, refresh and reconnect. A socket-only action should not accidentally create duplicate persistent notices.
## 23. Backend/API Testing Plan

**Method-level test family.** Every §11 row defines a unique test `API-<route ID>` (for example, API-complaint7 and API-mainAdmin90). Use the workflow IDs in that row for prerequisites, expected business state and receiving dashboard in §6/22. Verify the exact declared method and path, the scoped response DTO, validation outcome and record identity. For reads, a fresh permitted read must equal the authorized projection of the fixture. For writes, compare before/after collection fields in §10/12, expected event/audit and the independently authorized receiver. Do both staff mounts for alias parity. Run all mutating variants separately on clean fixtures. Public registration and legacy deletion are expected denials, even for a well-formed request. Private media and health are separate non-router contracts.

**Identity and document scope.** For each protected operation plan an allowed actor, an authenticated actor outside the required gate/permission, and, when applicable, an in-role actor outside the permitted resource scope. For sensitive reads, assert approved fields and no data on denial, including downloadable files. For writes, assert rejection leaves target, related documents and recipient state unchanged. Include expired eligibility, an inactive identity, a fresh grant/revoke during an existing session, a missing identifier and a malformed synthetic identifier. Test only the agreed contract in the approved environment.

**HTTP response and failure evidence.** For each API case record the status and safe response projection, request correlation ID, returned entity ID/version, and domain-specific rejection or partial-batch counts. An authenticated request with malformed input should produce a bounded validation response. Two valid but conflicting decisions should produce a single authoritative outcome. A read-only export may legitimately write an access audit. Distinguish this from a mutation of the subject. For failures after a primary save, reconcile before retry so an error response does not count as proof of rollback.

**Transition coverage.** For each writer in §15, parameterize the persisted source state × requested target × actor class (owner, assignee, supervisor, unrelated, manager as applicable). Include a repeat of the same transition. Use separate fixtures for generic complaint status, departmental complete, Wi-Fi status, explicit reopen, feedback, auto-close and outage resolution. Inspect status/lifecycleState, timestamps, history, actor, version, event, notice and authorized receiver. Record “owner decision pending” where source accepts multiple targets and no business transition policy has been approved. Compare the direct API result to the same permitted browser operation. Never infer an allowed transition solely from an enum.

**Failure and concurrency cases.** The following test IDs expand §18. Each row uses the same role fixtures and screen as its linked T-case. Frontend failure should preserve the authoritative prior state or display the one committed outcome on reload. Use database and notification snapshots to distinguish a rejected action from a partially committed action.

| Test ID | Workflow | Preconditions / action | Expected frontend | Expected backend | Expected cross-dashboard result | Priority / tools |
| --- | --- | --- | --- | --- | --- | --- |
| T-E01 | [C01](#c01), [C02](#c02) | Student retries after a lost receipt, with a legitimate roommate follow-up present | Compare with T-C01 after refresh. Make any conflict or partial outcome visible. | One ID for the same student/idempotency key. A deliberate child keeps its own ID and parent. One logical submission notification per intended recipient. | Correct department and managers can find the same ID | P0 · B/A/D/M/S |
| T-E02 | [C04](#c04), [C06](#c06), [G07](#g07) | Two eligible technicians claim or one completes during a reassignment | Compare with T-C04 after refresh. Make any conflict or partial outcome visible. | Exactly one owner and one accepted completion. Losing client refreshes after conflict. History identifies the winner. | Old assignee loses access unless still handling the case. Reporter and current handlers see the updated assignment | P0 · B/A/D/M/S |
| T-E03 | [D01](#d01), [D02](#d02) | New code, existing category owner and optional supervisor | Compare with T-D01 after refresh. Make any conflict or partial outcome visible. | Rejected creation leaves old category and supervisor intact and no dangling default instance. | Intake and team metadata expose it only at the appropriate lifecycle stage | P0 · B/A/D/M/S |
| T-E04 | [D04](#d04), [C05](#c05) | Inactive department is a transfer target or a team retires with open work | Compare with T-D04 after refresh. Make any conflict or partial outcome visible. | Disable is refused while the department owns open jobs. Main Admin reassigns every open job before disabling. | New intake excludes inactive team, transferred work appears in target and history remains attributable | P0 · B/A/D/M/S |
| T-E05 | [G04](#g04), [G05](#g05), [S05](#s05) | A cleared member loses access while a case is open | Compare with T-G04 after refresh. Make any conflict or partial outcome visible. | Next protected read and next event follow current clearance. Previous browser data is assessed separately. History retains the prior authorized actor. | Target desk, media, inbox and socket obey same effective authority | P0 · B/A/D/M/S/RT |
| T-E06 | [A08](#a08), [G01](#g01), [C07](#c07) | A student is deactivated while a repair awaits confirmation | Compare with T-A08 after refresh. Make any conflict or partial outcome visible. | Access denial should not destroy the complaint. Keep the repair pending and retain a dashboard reminder for the student. | Student session and occupancy agree with the current decision | P0 · B/A/D/M/S |
| T-E07 | [C07](#c07), [D05](#d05) | The issue persists after resolution, or the same feedback is sent twice | Compare with T-C07 after refresh. Make any conflict or partial outcome visible. | One feedback outcome and documented reopen with reason. Confirmation/reopen limits apply according to approved category policy. | Technician and supervisor see updated actionable or finished state | P0 · B/A/D/M/S |
| T-E08 | [C01](#c01), [G11](#g11) | Business write succeeds but routing, notification storage or delivery fails | Compare with T-C01 after refresh. Make any conflict or partial outcome visible. | One recoverable business record. Distinguish missing notice, pending dispatch and dispatch without client receipt. | Correct department and managers can find the same ID | P0 · B/A/D/M/S/RT |
| T-E09 | [C07](#c07), [G08](#g08) | Event/audit is written and business write fails, or two reviewers decide at once | Compare with T-C07 after refresh. Make any conflict or partial outcome visible. | No phantom terminal event. One accepted decision, attributable requester and independent decider. Target state is checked separately. | Technician and supervisor see updated actionable or finished state | P0 · B/A/D/M/S |
| T-E10 | [C03](#c03), [S02](#s02), [S03](#s03), [S05](#s05) | Two unrelated departments or same-room students have different data entitlements | Compare with T-C03 after refresh. Make any conflict or partial outcome visible. | An unrelated reader sees no private record, contact, evidence, notification content or export. Authorized reader sees the minimum approved projection. | Same ID and allowed fields agree across all entitled readers | P0 · B/A/D/M/S |
| T-E11 | [G03](#g03), [G04](#g04), [D02](#d02) | Read-only permission becomes write, then is removed while logged in | Compare with T-G03 after refresh. Make any conflict or partial outcome visible. | Grant and removal appear in current server decisions. Fresh login, direct route and menu converge to effective authority. | Target identity receives authorized routes and named operations after refresh | P0 · B/A/D/M/S |
| T-E12 | [R02](#r02), [R03](#r03), [A07](#a07) | Two admissions/transfers compete for one remaining bed | Compare with T-R02 after refresh. Make any conflict or partial outcome visible. | At most one additional occupant or reservation. Count, linked User, roster and history match after retry. | Student profile and staff room map converge to new location | P0 · B/A/D/M/S |
| T-E13 | [C10](#c10) | Some children of a restored outage are resolved and others kept open | Compare with T-C10 after refresh. Make any conflict or partial outcome visible. | Every kept-open child remains independently actionable. Both directions of links, status, event and owner detail agree. | Students see the correct individual result including a still-open issue | P0 · B/A/D/M/S |
| T-E14 | [S03](#s03), [S04](#s04), [S06](#s06) | Two conversions of the same confidential report and two open case desks | Compare with T-S03 after refresh. Make any conflict or partial outcome visible. | One official source-to-case link, unique case reference, timely authorized refresh and no disclosure to another desk. | Cleared desk receives official case on conversion, uncleared management receives no confidential content | P0 · B/A/D/M/S/RT |
| T-E15 | [C03](#c03), [G10](#g10), [G12](#g12) | Many pages, filtered views, new rows arrive during paging | Compare with T-C03 after refresh. Make any conflict or partial outcome visible. | No missing eligible entity, doubled membership or misleading total. Compare stable ID sets under a fixed snapshot. | Same ID and allowed fields agree across all entitled readers | P1 · B/A/D/M/S |
| T-E16 | [G11](#g11), [G15](#g15) | Same alert delivered twice, clocks/reconnect cause out-of-order hints, two role recipients read independently | Compare with T-G11 after refresh. Make any conflict or partial outcome visible. | Client converges to stored state. Per-user read history remains separate. Replay adds no business write. | Second user’s read state remains independent and deep link reaches entitled record | P0 · B/A/D/M/S/RT |
| T-E17 | [C12](#c12), [G14](#g14) | Evidence is referenced only in a nested field, or removed from its last record | Compare with T-C12 after refresh. Make any conflict or partial outcome visible. | Keep live referenced evidence under authorized access. Clear eligible orphan only after retention grace. | File boundary matches record boundary, retained evidence persists after cleanup | P1 · B/A/D/M/S |
| T-E18 | [A06](#a06), [A09](#a09), [R04](#r04) | Workbook has duplicate identities, a rejected row and a registered student absent in full-sync mode | Compare with T-A06 after refresh. Make any conflict or partial outcome visible. | Preview lists consequences before commit. Per-row results, batch counts, resulting eligibility, bed totals and notices reconcile. | Second admissions desk and occupancy show accepted rows only | P1 · B/A/D/M/S |
| T-E19 | [R05](#r05), [D04](#d04), [G09](#g09) | Topology or department configuration changes while forms are open | Compare with T-R05 after refresh. Make any conflict or partial outcome visible. | Server rechecks eligibility and capacity. Old forms cannot commit blocked allocations or unexpectedly reactivate disabled categories. | Other room selectors reflect new availability on permitted refresh | P1 · B/A/D/M/S |
| T-E20 | [A01](#a01), [A04](#a04), [G02](#g02) | An invalid or unresolvable identity, expired step-up, or revoked session is presented | Compare with T-A01 after refresh. Make any conflict or partial outcome visible. | Protected operations require a current eligible principal and appropriate step-up. Denial leaves business records and confidential audiences untouched. | A second session follows the approved refresh and revocation policy | P0 · B/A/D/M/S/RT |
| T-E21 | [C03](#c03), [G04](#g04), [S02](#s02) | Client uses a bookmarked detail, unknown/malformed reference, or a valid record beyond its scope | Compare with T-C03 after refresh. Make any conflict or partial outcome visible. | Server gives a bounded denial or validation error and leaves data unchanged. Frontend handles the outcome without showing prior user data. | Same ID and allowed fields agree across all entitled readers | P0 · B/A/D/M/S |
| T-E22 | [G10](#g10) | User is outside the floor/department/time audience of a published message | Compare with T-G10 after refresh. Make any conflict or partial outcome visible. | Audience list and acknowledgement agree. The user cannot record an acknowledgement for another audience. | Publisher sees one acknowledgement per eligible user | P0 · B/A/D/M/S |
| T-E23 | [A03](#a03), [R02](#r02) | Self-service room edit, clear and admin transfer overlap | Compare with T-A03 after refresh. Make any conflict or partial outcome visible. | One current room or a fully vacated bed. No stale reservation or duplicate occupant. Who may authorize the move is an owner decision. | Resident directory and occupancy agree with student display | P0 · B/A/D/M/S |
| T-E24 | [C11](#c11), [G11](#g11) | Confidential SLA threshold is crossed while recipient is revoked or inactive | Compare with T-C11 after refresh. Make any conflict or partial outcome visible. | Allowed readers receive only approved redacted metadata. No duplicate cycle or unauthorized inbox entry. | Correct supervisor sees appropriate notice or exception, other departments do not | P0 · B/A/D/M/S |

**Scope and configuration coverage.** For each of the seven seeded departments and the new Electrical Maintenance fixture, compare intake eligibility, destination queue, authorized colleagues and visibility on reread. Exercise category conflict before a successful create, draft activation with each readiness prerequisite, deactivation with pending work, retirement with each work/category plan, then reactivation. Run the same permission addition and removal through a personal override, role matrix and timed delegation. Record the active tab, fresh REST response, post-reconnect event audience and re-login view independently. Apply these variants to T-D01–D05 and T-G03–G05.

**Notification contract per trigger.** For each trigger in §16, test enabled and disabled department event flags where applied, active/inactive named recipients, role recipients, revoked clearance, a direct recipient who shares a role with another user, and two distinct real events inside the dedup window. Observe the database and intended consumer when notification persistence or dispatch is interrupted in an approved test harness. Match a business ID, dedup key, event ID, attempt count and per-user read state before retry. Avoid delivery to real people.
## 24. Database Verification Plan

Every non-proposed workflow has a planned read-only verification case **DB-&lt;workflow ID&gt;**. Snapshot its models listed in §6 before and after the T-case. Use fixture IDs, request ID and event timestamps rather than resident names. Capture counts, references, changed fields, permitted missing rows and actor attribution. Never substitute a database write for a normal application action. Inspect deployed index definitions and topology in Phase 2 before interpreting uniqueness or transaction behavior.

| Verification family / IDs | Reconciliation after each action | Failure evidence to preserve |
| --- | --- | --- |
| DB-A02/A06–A09, R01–R05 | Join roster and student, compare doorNumber/eligibility/profile and registrationStatus. For each affected room count distinct occupants and reservations according to service rules. Check old room, new room, blocked capacity, duplicate reservations and current roster/occupant conversion. Compare physical topology and legacy Room. | Capture approved/registered/checked-out counts, import row outcomes and room histories. For FULL_SYNC include missing roster rows and preview before commit. |
| DB-C01–C09, D05 | Find complaint by owner and idempotencyKey. Check partial unique index declared on that pair. Reconcile department, category, assignee, status/lifecycle, time limits, feedback, media, archival and version. Join ComplaintEvent and audit by target. | One logical submission, no dangling assignee or silent terminal state. Record missing notification/event independently of successful business write. |
| DB-C10/C11 | Compare Incident.linkedComplaints with Complaint.incidentId in both directions. Check retained/open/resolved children individually. Compare EscalationEvent cycle with lastEscalatedAt, notified recipients, and ExceptionState key. | Parent success with stale child lifecycle, duplicate escalation or mismatched visible resolution. |
| DB-S01–S06 | Check student security complaint and officer incident as separate entities. For vault conversion compare source ID, unique partial index, reference number, system counter, anonymity/evidence fields and official case trend. | Duplicate source case or wrong audience, missing official case despite source complaint, closed case with independent source progress. |
| DB-D01–D04, G03–G07 | Join department, category, workspace, supervisor, members, assigned work and effective role/grant records. Include draft/retired references, history, cancelled grants and expired delegations. | Dangling default instance, supervisor pointing to missing department, stale assignment or inactive category re-enabled. |
| DB-G08–G11/G13 | Join approval request and actor, target mutation and audits. Compare intended/persisted user/role notification, acknowledgement audience, dedup and delivery metadata. | Self-decision or competing decisions, target change without approval link, phantom role recipient, one user changing another’s read state. |
| DB-C12/G14/G15/U01 | Compare file references in complaint, feedback and official case with protected-media and cleanup reference sets. Check job lease/log and persistent eventId, version, rooms, attempts and dispatch time. Review topology and adapter in deployment. | Referenced file removed, orphan retained beyond policy, repeated business action on replay, critical notice without recipient convergence. |
| DB-A01/A03/A04/A05, G01/G02/G09/G12 | Verify one active identity, token invalidation boundary and step-up timestamp from safe metadata. Compare request-time grants, institutional settings and authorized aggregate cohorts. For report/export, reconstruct the filtered set from IDs. | Do not capture tokens, OTPs, passwords or real incident narratives. A request with no permitted mutation must leave before/after state identical. |

**Exit evidence per case.** Record fixture, timestamp, build, role/clearance, workflow/test ID, initiating/receiving screens, API result and correlation ID, redacted database delta and event observation. Report pass, fail, blocked by fixture, or awaiting owner decision separately. Database evidence should identify the primary writer and any partial secondary write. A source review classification does not change to a runtime pass until this evidence exists.

<a id="owner-questions"></a>

## 25. Owner decisions and remaining clarifications

| Topic | Decision or point to clarify |
| --- | --- |
| Student Security intake | New student Security reports enter the regular complaint queue. Submission automatically alerts Wardens, and students track the normal complaint status. Reports previously submitted directly to the Security desk retain officer tracking. |
| Anti-Ragging | Students must identify themselves. The default staff readers are Hostel In-charge and Main Admin. Main Admin controls access configuration. Apply the same audience to case details, evidence, exports and notifications. The current vault gate uses different role/grant defaults, so parity is a Phase 2 verification item. |
| Administrative actions | No additional approver or chain of approvals is required. Existing role and access permissions still matter. The Head Warden’s admissions decision is a separate business responsibility. |
| Admissions and roommates | Fees are paid outside HMS. Head Warden handles admissions after payment and permits roommate selection. Second- and third-year students bring their choices to the Head Warden. Whether an allocation carries over or changes each year follows hostel rules. Roommate selection remains a requirement to verify, not a confirmed existing feature. |
| Unanswered repairs | Keep the repair awaiting the student’s response and give the student a dashboard reminder. Inactivity or an elapsed deadline does not close or confirm the repair. If the account cannot currently sign in, preserve the reminder for the next authorized login. |
| Permanent exclusions | Gate passes, visitor management, student leave, entry logs and exit logs. |
| Other excluded workflows | Wi-Fi device registration/provisioning, fee payments, two-way student messaging, accommodation appeals and splitting one job across departments. Reporting a Wi-Fi fault and assigning a whole complaint to a different department remain distinct existing workflows. |
| Ordinary complaints and Security alerts | Only the student who filed an ordinary complaint and the people handling that complaint may see it. Sharing a room, department or management role alone gives no access. Student Security submissions automatically alert Wardens. Security can separately escalate desk incidents. |
| Department assignment and disabling | Main Admin decides who can assign work. Before disabling a department, Main Admin must reassign every open job. Block disabling while any open job remains with the department. |

Operational details without an owner decision, including notification channels beyond the student dashboard, retention periods, staff credential delivery, export rights and the staging environment, remain unspecified. Earlier suggested defaults are not approvals.

**Phase 2 remains on hold until the owner explicitly instructs it to start.**
