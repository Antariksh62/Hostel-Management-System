# PICT Hostel Hub — Master project context

## Scope and evidence

This is a source-level review of the local working tree at `bc467a9b549876d0442ca139414a6362c096e331` on `main`. It includes eleven pre-existing edits across the backend and React app. Paths are relative to the repository unless indicated. Statuses describe what the checked-out code supports. Production data, migrations, live browser behavior and institutional policy remain open verification items.

- [Architecture](HOSTEL_PROJECT_COMPLETE_ARCHITECTURE.md) explains boundaries, persistence and event flow.
- [Feature and workflow inventory](HOSTEL_PROJECT_FEATURE_AND_WORKFLOW_INVENTORY.md) covers portals, operational actions and implementation status.
- [Technical findings](HOSTEL_PROJECT_TECHNICAL_FINDINGS.md) gives priorities, evidence and recommended verification.
- [Codebase map](HOSTEL_PROJECT_CODEBASE_MAP.md) indexes entry points, routes, controllers, models and data consumers.

## Purpose and stakeholders

Hostel Hub digitizes the operational work of running the PICT hostel. A resident reports a room issue, the system routes it to a department and possibly an available technician, and the student can confirm whether the work solved the problem. Wardens coordinate unresolved work and shared outages. The Head Warden and Hostel In-Charge also manage resident eligibility, occupancy and staff performance. Main Admin configures departments, people, permissions, rooms and institutional policies. Security and Anti-Ragging have separate records and access rules.

The code distinguishes a student's institutional affiliation from hostel residency. An approved roster can grant hostel access even for an otherwise non-institutional address. An eligible institutional account without a hostel admission has a restricted student experience, principally confidential reporting. The code also supports departments that explicitly allow non-residents. A rejected or revoked roster can block OTP login. Evidence comes from `backend/controllers/otpController.js` (`resolveStudentEligibility`, `sendOTP`, `verifyOTP`) and `backend/controllers/complaintController.js` (`createComplaint`).

| Stakeholder | Where they work | Operational responsibility |
| --- | --- | --- |
| Student or resident | `/student-dashboard` | Profile and room, quick reports, full complaints, evidence, timeline and resolution feedback |
| Department worker and supervisor | `/staff-dashboard` | Department queue, personal jobs, claim or assign according to role, accept, start, record delays, complete and view history. Supervisor is a flag or acting responsibility |
| Warden | `/admin-dashboard` | Operational overview, complaint assignment and triage, outage monitor, rooms, residents and staff visibility |
| Head Warden | `/headwarden-dashboard` | Warden operations plus admissions and senior resident administration |
| Hostel In-Charge | `/incharge-dashboard` and eligible Warden routes | HOIDSS oversight, departments, complaint management, occupancy, admissions and staff performance |
| Wi-Fi In-Charge | `/wifi-dashboard` | Specialist queue, room-level Wi-Fi heat map, contact reveal and status updates |
| Security staff and cleared operators | `/security-dashboard` | Officer-recorded safety incidents, notes and status |
| Anti-Ragging committee and cleared operators | `/anti-ragging-dashboard` | Confidential intake, case creation and investigation, officer assignment, evidence metadata and reporting |
| Main Administrator | `/main-admin-dashboard` | Institution-wide monitoring, people and department administration, topology, access grants, audit, policies and selected system operations |
| Custom-role holders | Capability-selected portals or `/no-access` | Role matrix, individual grants and acting delegations influence which gates admit the user |
| Institutional leadership | HOIDSS audience in the workspace PRD | The PRD describes Principals, Directors and committees as decision-makers. A distinct portal or built-in role for each was not found |

Routes and role sources are `frontend-react/src/App.jsx`, `frontend-react/src/lib/clearance.js`, `backend/models/User.js`, `backend/services/accessPolicy.js` and `backend/services/permissionService.js`.

## Departments and service ownership

`backend/services/bootstrapService.js` seeds Plumbing, Electrical, Workshop, Cleaning, Wi-Fi, Security and Anti-Ragging, plus eight templates including General Staff. `Department`, `ComplaintCategory` and `DashboardTemplate`/`DashboardInstance` let Main Admin configure categories, modules, workload, routing, deadlines, recipients and lifecycle. The four maintenance departments share the staff portal. Wi-Fi, Security and Anti-Ragging have specialist pages. A new dashboard instance is configuration data. React's route and component set still comes from `App.jsx`.

Dispatch prefers explicit/configured ownership and can use routing rules and legacy category matches. `workloadRoutingService.routeAndAssignComplaint` accounts for availability, workload and deadlines. It can leave a ticket for manual dispatch or management review. Department flags in `departmentPolicy.js` affect special handling including room and residency requirements. Department permission checkboxes and access-role lists are persisted, while their operational enforcement is incomplete. See [Technical findings](HOSTEL_PROJECT_TECHNICAL_FINDINGS.md).

## System and repository

| Area | Source and responsibility |
| --- | --- |
| Root | `package.json` coordinates frontend/backend development and Mocha browser specs. `start-mongo.ps1` is the Windows local database helper. Lockfiles pin the three package scopes |
| React client | `frontend-react/src/main.jsx` and `App.jsx` compose React 19, React Router, authentication, theme, TanStack Query, Socket.IO and lazy dashboards. Vite 8 builds the SPA. Tailwind 4, Radix-based UI, Recharts, Sonner and i18next support the interface |
| HTTP and jobs | `backend/server.js` runs Express 5 on Node, mounts REST routers, initializes Socket.IO, connects MongoDB and starts scheduled jobs. Controllers coordinate Mongoose 9 models, policy and domain services |
| Data | Core documents are `User`, `Complaint`, `ComplaintEvent`, `Department`, `ComplaintCategory`, `StudentRoster`, `HostelRoom`, `RoomOccupancy`, `Incident`, `SecurityIncident` and `AntiRaggingCase`. Governance and delivery add audit, permission, announcement, job, outbox and exception collections |
| Supporting capabilities | JWT/bcrypt sessions and OTP, Nodemailer for email, Joi request validation, Multer and magic-byte checks for uploads, ExcelJS/CSV intake, Winston logging and backup/restore scripts |
| Operations and evidence | `backend/scripts/`, `scripts/`, `tests/`, `benchmarks/`, `docs/`, existing root audits, `artifacts/`, `reports/`, `screenshots/` and `.cursor/rules/`. Historical screenshots and results show previous observations, while scripts may be stateful |
| Workspace references | The sibling `../graphify-out/` holds analysis snapshots and the navigation graph. `../PICT_Hostel_Hub_Project_Context.md` and `../Hostel_Operations_Intelligence_PRD.pdf` supply history and design intent |

### GraphQL and Graphify

The checked-out application has **REST and Socket.IO** interfaces. Searches of source, manifests and lockfiles located no GraphQL endpoint mount, schema or resolver modules, query documents, Apollo/other GraphQL client, code generation or GraphQL dependency. The archived Graphify JSON likewise has zero GraphQL-labelled or GraphQL-referencing nodes and edges. `useQuery` in `components/hoidss/useHoidssData.ts` calls functions in `services/inchargeApi.js`, which call Axios REST endpoints. See the [GraphQL and Graphify map](HOSTEL_PROJECT_CODEBASE_MAP.md#graphql-and-graphify).

The workspace's primary Graphify report is dated November 1, 2026. It reports 231 corpus files, 1,857 nodes, 3,635 edges and 149 communities. The JSON contains 3,569 extracted and 66 inferred edges. It identifies useful junctions including `App.jsx`, `server.js`, `complaintController.js`, `otpController.js`, `inchargeApi.js`, `inchargeDashboardController.js`, `roomOccupancyService.js` and `User.js`. Its corpus mixes tests, scripts, dependencies and runtime files. Current `accessPolicy.js`, `clearanceService.js`, `topologyService.js` and `complaintLifecycleService.js` are absent from that snapshot's per-file nodes. Graphify served as a navigation aid, with the active code deciding behavior.

## Core operations

1. **Admissions and onboarding.** Head Warden, In-Charge or authorized administration previews a sheet, commits roster rows and approves eligible residents. Room reservations precede OTP registration for eligible students. OTP verification reconciles account and roster and can convert a reservation to a registered occupant. Checkout, reversal, room moves and term turnover connect the roster, account, occupancy and resident audit trail.
2. **Complaint handling.** `StudentComplaints` or `QuickServiceReporter` submits a complaint. `createComplaint` derives the room, validates media and intake, persists the complaint and submitted event, runs workload dispatch and checks for shared outages. Staff work progresses through departmental action endpoints or management controls. Completion sets a confirmation state. The original complainant can confirm satisfaction or reopen, and category policy can auto-close some tickets.
3. **Outage coordination.** Plumbing/electrical reports feed `incidentDetector`. Repeated events across distinct rooms can generate a shared `Incident`. Wardens confirm, assign, progress, record restoration and resolve it. Ordinary complaint tickets remain meaningful records even when linked to a larger outage.
4. **Specialist and confidential work.** The Wi-Fi desk uses a dedicated complaint queue. The Security desk writes `SecurityIncident` documents, whereas new student Security submissions follow the complaint path, automatically alert Wardens and show students the ordinary complaint status. Anti-Ragging intake supports a restricted source complaint and separate committee-managed `AntiRaggingCase` records. Current portal visibility differs between paths.
5. **Oversight.** Main Admin configures access, topology, department workflow and policies. HOIDSS and Warden analytics combine operational data across complaints, rooms and staff. Escalation and retry jobs handle overdue workload, missed notifications and related exceptions. Governance approval records currently capture decisions without executing the approved operations.

## Cross-cutting architecture

- **Authorization.** Bearer access JWTs use live account checks. The browser stores the access token in session storage and sends a rotating, HttpOnly refresh cookie. Route-group gates and action permissions are separate layers. Additional record-scope checks depend on the controller. Anti-Ragging clearance is independent of department membership and role-matrix toggles. Selected Main Admin actions need recent email OTP step-up.
- **Frontend state.** React Query serves many dashboards, while login steps, modals, specialist desks and some lists also hold component-local state. React Query uses a 30-second default stale time and disables refetch on focus. Mutations refresh query keys or local state and show toasts/errors. Socket reconnect invalidates active queries. Layouts use a shared app shell, responsive navigation, drawers and room maps, with English, Marathi and Hindi locale resources.
- **Persistence.** Mongoose models share MongoDB. `User` uses role discriminators alongside custom-role records. Room topology, occupancy, roster and account data are distinct. Complaint status, dispatch state, confirmation state, timeline and audit are distinct records or fields. Some operations use atomic predicates, optimistic version checks or compensating writes. The main complaint submission transaction is conditional on Mongo topology.
- **Events.** Socket.IO joins account, role, department and clearance rooms. Complaint/outage events normally go through `SocketOutbox`. In-app notifications persist separately with direct or role addressing, read state and retry. Some sections use REST refetch and other updates use direct socket messages. Event room scope and REST field scope still diverge.
- **Storage and integrations.** Media lives on configured local disk behind `/uploads` and performs its own authorization. Spreadsheet endpoints handle Excel/CSV using bounded parsing on the applicable paths. OTP uses Nodemailer; actual SMTP connectivity and delivery are deployment checks. Critical external email/SMS flags are recorded, and no complete external provider dispatch was found.

## Implementation and limits at a glance

| Status | Examples |
| --- | --- |
| IMPLEMENTED | Student OTP and staff password flows in source, role portals, ordinary complaint submission and staff lifecycle, basic outage review, room inventory administration, resident/admission workflows, persistent notification and audit record handling |
| PARTIALLY IMPLEMENTED | Wi-Fi end-to-end consistency, Security student-report handoff, Anti-Ragging secondary isolation, department access switches, data-scoped access parity, approval execution, realtime parity, certain imports and reports |
| NOT IMPLEMENTED | GraphQL runtime, fee payment, visitor/gate-pass records, device registration, live chat and cross-department subtasks |
| PLANNED / REFERENCED | Full HOIDSS asset/budget/digital-twin vision, production cluster adapter, external critical-alert provider activation and wider approval workflow |
| REQUIRES VERIFICATION | Actual PICT account and roster policy, DB topology and indexes, environment and SMTP, production reverse proxy/storage, scheduled jobs under multi-instance load, browser flow and local-edit regression |

The main delivery risks are confidential record and recipient scoping, Wi-Fi category disagreement, authority checks that differ across controllers, multi-document updates outside a transaction, and configuration fields with inconsistent enforcement. The most likely design rationale is that a complaint MVP grew into a shared operations platform: discriminators unify accounts, separate safety collections preserve different case lifecycles, and REST plus socket invalidation lets dashboards share canonical records. These are architectural inferences. The working paths and limits are grounded in the linked source map.

## Verification record

The review cross-checked the five handoff files against the working tree, including all 257 method registrations in the route index. The inventory covered entry points, 15 router files, 18 controller files, 18 services, 30 model files, middleware, utilities, frontend pages and shared feature components, environment variable references, seeds, tests and historical evidence. Central paths were read directly and compared to registrations, handlers, schemas and consumers. Smaller UI primitives, test scripts and artifact assets were surveyed by structure, imports, names and representative reads. The existing backend smoke suite reported six passes. It imports the Winston logger and appended to ignored local runtime logs. No server, database, browser E2E, migration, seed, restore or production operation was run. Existing application files, tracked configuration, documentation and graph artifacts received no edits from this review.

