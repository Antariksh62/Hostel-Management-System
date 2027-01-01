# PICT Hostel Hub — Codebase map

[Master context](HOSTEL_PROJECT_MASTER_CONTEXT.md) · [Architecture](HOSTEL_PROJECT_COMPLETE_ARCHITECTURE.md) · [Workflow inventory](HOSTEL_PROJECT_FEATURE_AND_WORKFLOW_INVENTORY.md) · [Technical findings](HOSTEL_PROJECT_TECHNICAL_FINDINGS.md)

Paths are relative to the working-tree root unless noted. The route appendix records registration order and route-file line numbers. Gates in the appendix are the registered middleware. Domain checks inside handlers are covered by the workflow inventory and technical findings.

## Entry points and directories

| Path | Start here |
| --- | --- |
| `package.json`, three lockfiles, `start-mongo.ps1` | Root `dev` uses concurrently to launch both packages. Root `test` invokes three Mocha Selenium specs. The Windows Mongo helper is separate |
| `frontend-react/index.html`, `src/main.jsx`, `src/App.jsx` | Browser boot, providers, canonical and legacy routes, lazy view loading, private gates, error boundary, toast and step-up surfaces |
| `frontend-react/vite.config.js`, `tsconfig.json`, `eslint.config.js` | React/Tailwind plugins, aliases, vendor splitting and lint/type tooling. Frontend files mix JSX and TSX |
| `backend/server.js` | Express configuration, mounted routers, health/media/errors, HTTP and Socket.IO start, Mongo initialization, periodic jobs and shutdown |
| `backend/socket.js` | `initSocket`, `recordAndEmit`, `recoverPendingOutbox`, `disconnectUserSockets` and complaint/incident/heatmap emitters |
| `backend/config/` | `envValidator.validateEnvironment`; `db.js` helper used outside the main server's direct `mongoose.connect` path |
| `backend/middleware/` | `auth.js` bearer/auth/role/permission/step-up, `validate.js` Joi and ObjectId validation, `rateLimiter.js`, `upload.js`, `protectedMedia.js` |
| `backend/routes/`, `controllers/`, `services/`, `models/`, `utils/` | Request wiring, domain orchestration, reusable business logic, document contracts and helpers |
| `frontend-react/src/context/`, `services/`, `lib/`, `hooks/` | `AuthProvider`, `SocketProvider`, theme, Axios and step-up, authorization mirrors, upload URLs, authoritative room inventory and fallback design room data |
| `frontend-react/src/pages/`, `components/`, `locales/`, `i18n/` | Portals, business views, HMS shared UI, HOIDSS presentation/data hooks, Radix wrappers and language resources |
| `backend/seed.js`, `backend/seedIncharge.js`, `backend/services/bootstrapService.js` | Explicit development seeding and startup bootstrap are distinct. Bootstrap upserts baseline departments, templates and categories, reconciles mappings and can provision Main Admin/demo staff under applicable configuration |
| `backend/scripts/`, `scripts/inventory.js` | Backup/restore wrappers, local backend smoke runner, department audit and case reference migration, repository inventory script |
| `tests/`, `benchmarks/`, `backend/*_test.cjs`, `backend/test_*.cjs` | Browser specs, security/role/concurrency/regression scripts, performance workloads, diagnostics and some stateful patch or data tooling |
| `README.md`, `docs/`, `.cursor/rules/`, root audit/QA Markdown | Intended role/architecture/runbook context with code drift. Draft workflow decisions and phase-two testing roadmap exist beside tracked documentation |
| `artifacts/`, `reports/`, `screenshots/`, ignored `scratch/`, `backups/`, `uploads/`, `backend/logs/`, frontend `dist/` | Historical evidence and operational/generated state. Directory shape was inventoried. Live payloads, secret values, browser profiles and production data were outside execution scope |

## Frontend to backend connections

Frontend paths below are inside `frontend-react/src/`.

| Frontend module | API and state boundary |
| --- | --- |
| `pages/Login.jsx`, `StudentLogin.jsx`, `Register.jsx`, `context/AuthProvider.jsx` | `/auth/login`, `/auth/me`, OTP send/verify/profile, refresh/logout. Applies user payload, session storage, tenant language and home route. Public API registration responds disabled |
| `services/api.js`, `services/stepUp.js`, `components/admin/StepUpDialog.jsx` | Axios base, correlation ID, credentials, bearer, refresh queue, revoked handling and one sensitive-action retry after MFA |
| `pages/student/StudentHome.jsx`, `StudentComplaints.jsx`, `StudentRoom.jsx`, `StudentProfile.jsx` | `/complaints/my-complaints`, full/quick report, detail and feedback, profile read/update. `components/hms/QuickServiceReporter.jsx` handles duplicate/quick intake |
| `pages/staff/StaffLayout.jsx`, `StaffWork.jsx`, `StaffHistory.jsx`, `StaffHeatmap.jsx`, `StaffProfile.jsx` | `/staff/department-info`, dept queue and colleagues, claim/assign/start/complete; `/complaints/all`, services heatmap, room inventory and user profile |
| `pages/warden/WardenOverview.jsx`, `WardenComplaints.jsx`, `WardenStaff.jsx` | Complaint analytics/list, assignment, staff directory. Head Warden and In-Charge reuse complaint/work modules |
| `pages/warden/WardenRooms.jsx`, `WardenServiceMonitor.jsx`, `components/hms/HostelFloorMap.jsx`, `RoomDetailDrawer.jsx`, `SharedIncidentModal.jsx` | Heat map, per-room complaints, inventory, outage actions, evidence and contact where enabled |
| `pages/residents/ResidentManagement.jsx`, `components/residents/{ResidentDirectory,ResidentDetailDrawer,ResidentOccupancy,ResidentImport,ResidentReports}.jsx` | `/residents` list/detail/contact, occupancy, room transfer, checkout/reversal, reports/CSV and term turnover. TanStack query keys drive updates |
| `components/admissions/StudentAdmissionModule.jsx` | `/admissions` worksheets, preview, commit, manual/edit, eligibility, export, history and import batches |
| `pages/InchargeDashboard.jsx`, `components/hoidss/useHoidssData.ts`, `services/inchargeApi.js` | `/incharge/*` wrappers, `/admin/departments`, `/complaints/all`, `/residents/occupancy`. HOIDSS hooks shape query data for Morning Brief, signals, heatmap, ownership, forecast and mission control components. Route mounts only the sections selected by the container |
| `components/analytics/StaffPerformanceAnalytics.jsx`, `components/admin/DepartmentComplaintAnalyticsChart.jsx` | Staff aggregate/table/drilldown/timeline plus Main Admin department analytics |
| `pages/wifi/WifiInchargeDashboard.jsx` | Dedicated `/complaints/wifi/queue` and status, room heatmap and student contact |
| `pages/security/SecurityDashboard.jsx` | `/security/incidents` list/report/notes/status and invalidation on incident events |
| `pages/antiragging/AntiRaggingDashboard.jsx`, `components/admin/AntiRaggingDetailModal.jsx` | `/anti-ragging/cases` list/create/status/notes/actions, detail and printable export |
| `pages/admin/MainAdminDashboard.jsx`, `components/admin/` | `DepartmentDetailModal`, `AddStaffModal`, `UserManagementView`, `UserDetailModal`, `RolePermissionMatrixView`, `AccessClearancesView`, `RoomsLayoutManager`, `AuditLogsView` and monitoring/operational components consume `/admin` and shared routes |
| `components/notifications/AdminNotificationBell.jsx`, `context/SocketContext.jsx` | Persistent notifications, read and unread counts, refresh on server events and navigation deep links. SocketProvider handles event IDs/version and reconnect invalidation |
| `components/hms/complaint-card.tsx`, `complaint-detail.tsx`, `complaint-timeline.tsx`, `media-uploader.tsx`, `media-gallery.tsx`, `app-shell.tsx` | Reusable complaint presentations, status, media, navigation and mobile shell. Data and actions are supplied by containers |

## Backend controller and persistence map

Controller names below are inside `backend/controllers/`. Models appear under `backend/models/`. The table lists principal dependencies, including those reached through services.

| Controller | Key functions and dependencies |
| --- | --- |
| `authController.js` | `login`, `getMe`, `refresh`, `logout`, `logoutAllSessions` → `User`, `StudentRoster`, `AuditLog`, token utility, permission service and socket eviction |
| `otpController.js` | `sendOTP`, `verifyOTP`, `completeProfile`, `updateInfo`, step-up → `OTP`, `StudentRoster`, `Student/User`, occupancy service, settings, mail and tokens |
| `userController.js` | `getProfile`, `getAllStudents`, `getAllStaff`, `getAllUsers`, `updateLanguage` → `User` and role discriminators, selected projections and language preference |
| `complaintController.js` | `createComplaint`, reads/analytics, `assignComplaint`, `updateComplaintStatus`, `submitFeedback`, `reopenComplaint`, `getWifiQueue`, `changeDepartment` → `Complaint`, `ComplaintEvent`, `User`, `Department`, `ComplaintCategory`, `Incident`, `AuditLog`, routing/lifecycle/notifications/socket services |
| `departmentStaffController.js` | `getDepartmentComplaints`, `claimComplaint`, `assignDepartmentComplaint`, `acceptJob`, `startWork`, `completeWork`, `recordDelay` → `User`, `Department`, `Complaint`, `ComplaintEvent`, `AuditLog`, availability/dispatch/notifications |
| `serviceController.js` | `getServiceHeatMap`, `getRoomComplaints` → `Complaint`, `Incident`, room topology data used for spatial display |
| `incidentController.js` | Outage create, confirm, reject, assign, unlink, progress, restoration, resolve → `Incident`, `Complaint`, `User` and socket emitters |
| `securityController.js` | `reportIncident`, `getAllIncidents`, `updateIncidentStatus`, `addIncidentNote` → `SecurityIncident`, direct socket and notification delivery |
| `antiRaggingController.js` | `generateNextReferenceId`, `createCase`, `createCaseFromComplaint`, case status/officer/note/action/evidence and export → `AntiRaggingCase`, `SystemCounter`, `User`, source `Complaint`, `AuditLog`, notification service |
| `admissionController.js` | Worksheets, preview, commit, roster/lifecycle, export/batches/history → `admissionService` → `StudentRoster`, `AdmissionImportBatch`, `User`, occupancy, audits and notifications |
| `residentController.js` | Directory/detail, contact reveal/edit, transfer, occupancy/reports, import/export, checkout/reversal/turnover → `Student/User`, `StudentRoster`, `Complaint`, `RoomOccupancy`, `ResidentAuditLog`, `AuditLog` |
| `topologyController.js` | List/add/update/block/unblock/retire → `topologyService` → `HostelRoom`, room cache, occupancy state and audit |
| `inchargeDashboardController.js` | `getOverview`, `getComplaintAnalytics`, `getOperationalDashboard`, analytics/slas/predictive/heatmap/kanban, announcements → complaint, user, room and announcement records. Operational reporting uses a confidentiality-excluding complaint wrapper in relevant paths |
| `staffAnalyticsController.js` | `getAnalyticsOverview`, `getStaffTable`, `getStaffDrilldown`, `getComplaintResolutionTimeline` → `staffPerformanceService` plus complaint events and users |
| `notificationController.js` | `getMyNotifications`, counts, read, retry, `getMyAnnouncements`, `acknowledgeAnnouncement` → notification service, `Notification`, `Announcement` |
| `mainAdminController.js` | Departments, templates/instances, categories, accounts, staff, global monitoring, analytics, exceptions, delegations, announcements, settings, retention, jobs, approvals and audit → `Department`, `DashboardTemplate/Instance`, `ComplaintCategory`, `Complaint`, `User`, `AuditLog`, `ExceptionState`, `ApprovalRequest`, `Announcement`, `JobExecutionLog`, `SocketOutbox` and focused services |
| `permissionController.js` | Matrix, role/default, custom role, user override and audit → permission service, `RolePermission`, `PermissionAudit`, `User` |
| `accessController.js` | `explain`, `listGates`, clearance list/grant/revoke/recertify → `accessPolicy`, `clearanceService`, `User` and audit |
| Inline in `roomRoutes.js` | Inventory/cache map and legacy create/allocate/list/delete → `Room`, `Student` and the room topology/capacity service |

## Service and utility map

| Source group | Responsibilities and coupling |
| --- | --- |
| `services/workloadRoutingService.js`, `complaintLifecycleService.js`, `escalationService.js` | Route/assign, capacity and availability scoring, reassignment, deadlines, business-hours handling, status/version checks and notices. Depend on department/category policy, settings, complaints/events, people, notifications and socket |
| `services/incidentDetector.js` | Water/power clustering and proposal/link logic that couples `Complaint` and `Incident` |
| `services/admissionService.js`, `roomOccupancyService.js`, `topologyService.js` | Preview/commit, new roster/eligibility workflows, occupancy sync and capacity reserve/convert/assign/vacate, live room topology and maintenance blocks |
| `services/staffLifecycleService.js`, `staffImportService.js`, `staffPerformanceService.js` | Employee identity and department lifecycle, imports, availability/leave and unfinished work, workload and closure analytics |
| `services/permissionService.js`, `accessPolicy.js`, `clearanceService.js`, `delegationService.js` | Permission catalog, defaults and grants, effective gates/scopes, review/expiry and acting responsibilities |
| `services/bootstrapService.js`, `settingsService.js` | Default institution departments/templates/categories and initial accounts, policy settings validation/caching and audit |
| `services/notificationService.js`, `mediaRetentionService.js` | Persistent recipient/delivery/read state, retry and escalation alerts, local media orphan scanning |
| `utils/antiRaggingAccess.js`, `departmentPolicy.js`, `intakeWorkflow.js` | Clearance and confidential-query helpers, department flag/routing config normalization, intake/workflow snapshot and auto-close |
| `utils/hostelRooms.js`, `istTime.js`, `operationalCalendar.js`, `mongoTopology.js` | Room layout/cache helpers, institutional timezone, business-hour timing and transaction-support detection |
| `utils/generateTokens.js`, `sanitize.js`, `requestContext.js`, `logger.js` | Token issuance/cookie, Mongo-key and regex safety, correlation and Winston logs |
| `utils/spreadsheetParser.js`, `jobScheduler.js`, `backupRestore.js` | ExcelJS/CSV reading, input limits, lease/job history, backup/restore and file manifest verification |

## Model directory

| Model files | Stored relationships or constraints |
| --- | --- |
| `User.js` | Common users collection with student, Warden, Head Warden, In-Charge, staff, Wi-Fi and Main Admin discriminators, plus dynamic role model registration. Identity, refresh and availability live on user records |
| `Department.js`, `ComplaintCategory.js`, `DashboardInstance.js` | Department/supervisor and policy, assigned categories and workflow schema, dashboard templates and department instances. Category config validates before persistence |
| `Complaint.js`, `ComplaintEvent.js`, `EscalationEvent.js` | Student/assignee/department/incident/parent refs, lifecycle & feedback, timeline, SLA escalation evidence and indexes |
| `Room.js`, `HostelRoom.js`, `RoomOccupancy.js` | Older registry, editable topology and live capacity/reservation ledger sharing a room identifier |
| `StudentRoster.js`, `AdmissionImportBatch.js`, `ResidentAuditLog.js` | Pre-registration identity and eligibility, import batch context, linked users and rooms, room/contacts/lifecycle audit trails |
| `Incident.js`, `SecurityIncident.js`, `AntiRaggingCase.js`, `SystemCounter.js` | Shared outages, desk investigations, confidential case/evidence with optional complaint link, sequential reference allocation |
| `OTP.js`, `RolePermission.js`, `ActingDelegation.js`, `PermissionAudit.js` | Expiring hashed verification records, role grants/scopes, time-bounded acting responsibilities and protected permission history |
| `AuditLog.js`, `ExceptionState.js`, `ApprovalRequest.js`, `InstitutionalSettings.js` | Operational actions, acknowledgement/snooze state, independent approver decisions and shared settings |
| `Notification.js`, `Announcement.js`, `SocketOutbox.js` | User/role messages and reads, published audiences and acknowledgements, event snapshots and delivery status |
| `JobLock.js`, `JobExecutionLog.js` | Mongo job leases and scheduled run records |

## Configuration and inspection notes

- Backend variables referenced in source include `NODE_ENV`, `PORT`, `MONGO_URI`, `MONGODB_URI` (validator), `JWT_SECRET`, `JWT_REFRESH_SECRET`, `ALLOWED_ORIGINS`, `CLIENT_URL`, `TRUST_PROXY`, `UPLOAD_DIR`, `HTTP_REQUEST_TIMEOUT_MS`, `HTTP_HEADERS_TIMEOUT_MS` and `HTTP_KEEPALIVE_TIMEOUT_MS`.
- Mail, bootstrap and operations reference `EMAIL_USER`, `EMAIL_PASS`, `MAIN_ADMIN_EMAIL`, `MAIN_ADMIN_PASSWORD`, `SEED_DEMO_STAFF`, `ALLOW_DEV_MASTER_PASSWORDS` and `BACKUP_DEST_DIR`. Frontend source uses `VITE_API_BASE_URL`, `VITE_SOCKET_URL`, `VITE_BACKEND_URL` for media handling and Vite `DEV`.
- Startup, database and browser verification scripts may mutate operational records. Root Mocha runs browser specs; the backend smoke script checks syntax and local helpers. `tests/` has 80 tracked files and `benchmarks/` 67. Diagrams, reports and screenshots describe published or past states.
- This checkout has 636 tracked files at the reviewed commit and 150 current files under `frontend-react/src/`. The backend inventory includes 15 route files, 18 controller files, 18 services, 30 model files, five middleware files, 14 utilities and two config files.

## GraphQL and Graphify

| Evidence | How to navigate |
| --- | --- |
| `backend/server.js` router mounts, `frontend-react/src/services/api.js` and `inchargeApi.js` | Search the running API from Express route mounts. The checked-out source, manifests and lockfiles show no GraphQL endpoint, SDL file, resolver, operation document, code generation, gateway or GraphQL dependency. Client query keys refer to REST-backed TanStack operations. |
| [Workspace Graphify report](../../../graphify-out/GRAPH_REPORT.md), [graph JSON](../../../graphify-out/graph.json), [manifest](../../../graphify-out/manifest.json), [interactive graph](../../../graphify-out/graph.html) | Main snapshot dated November 1, 2026 with 1,857 nodes, 3,635 edges and 149 communities. Dated sibling folders include August 28, September 7, October 31 and a separate November 1 snapshot. The graph's node/edge search for GraphQL returned zero. |
| `server.js` → `initSocket()`; `login()` and `verifyOTP()` → `generateTokens`; `createComplaint()` → `Complaint` and `emitComplaintCreated()` | These existing extracted edges match current source relationships. Graph line numbers describe that snapshot. The `inchargeApi.js` neighborhood is a starting point for HOIDSS data flow and ends at REST wrappers. |
| `User` hub and mixed `runTests`/ `cn` neighborhoods | User is a genuine cross-cutting dependency. Browser QA scripts and shared UI helpers can create high-degree edges without adding a production subsystem. The report also lists 776 isolated nodes and legacy `xlsx`. |
| Current policy and topology | The snapshot has no per-file nodes for `accessPolicy.js`, `clearanceService.js`, `topologyService.js` or `complaintLifecycleService.js`. Follow live imports and gates when checking role access, room changes or transitions. |

## Mounted REST route index

Health is also registered at `GET /health` and `GET /api/health`. Media is mounted at `/uploads`. The index below lists method registrations for all backend routers, including compatibility methods. Staff routes share both `/api/staff` and `/api/department-staff`. All paths in each table are relative to the heading prefix.


257 method registrations across 15 router files, before counting the duplicate staff mount.

### /api/auth

[authRoutes.js](../../backend/routes/authRoutes.js) routes to authController (password/session) and otpController.

| Method | Path | Bound handler | Route-local middleware in order | Line |
| --- | --- | --- | --- | --- |
| POST | `/register` | `register` | `registerLimiter, validate(schemas.register)` | 11 |
| POST | `/login` | `login` | `loginLimiter, validate(schemas.login)` | 12 |
| POST | `/refresh` | `authController.refresh` | `refreshLimiter` | 13 |
| POST | `/logout` | `authController.logout` | — | 14 |
| POST | `/logout-all` | `authController.logoutAllSessions` | `authMiddleware` | 15 |
| GET | `/me` | `authController.getMe` | `authMiddleware` | 16 |
| POST | `/admin/stepup/request` | `otpController.requestAdminStepUpOTP` | `authMiddleware, mainAdminOnlyMiddleware, otpSendLimiter` | 19 |
| POST | `/admin/stepup/verify` | `otpController.verifyAdminStepUpOTP` | `authMiddleware, mainAdminOnlyMiddleware, otpVerifyLimiter` | 20 |
| POST | `/student/send-otp` | `sendOTP` | `otpSendLimiter, validate(schemas.sendOTP)` | 23 |
| POST | `/student/verify-otp` | `verifyOTP` | `otpVerifyLimiter, validate(schemas.verifyOTP)` | 29 |
| POST | `/student/complete-profile` | `completeProfile` | `authMiddleware, validate(schemas.completeProfile)` | 35 |
| PATCH | `/student/update-info` | `otpController.updateInfo` | `authMiddleware, validate(schemas.updateStudentInfo)` | 41 |

### /api/complaints

[complaintRoutes.js](../../backend/routes/complaintRoutes.js) routes to complaintController, with inline escalation trigger.

| Method | Path | Bound handler | Route-local middleware in order | Line |
| --- | --- | --- | --- | --- |
| GET | `/analytics` | `getAnalytics` | `authMiddleware, wardenMiddleware, requirePermission("reports:view")` | 36 |
| GET | `/check-duplicate` | `checkDuplicate` | `authMiddleware` | 39 |
| GET | `/categories` | `getActiveCategories` | `authMiddleware` | 40 |
| GET | `/departments` | `getActiveDepartments` | `authMiddleware` | 41 |
| GET | `/wifi/queue` | `getWifiQueue` | `authMiddleware, wifiInchargeOnlyMiddleware` | 42 |
| PUT | `/wifi/:id/status` | `updateWifiComplaintStatus` | `authMiddleware, wifiInchargeOnlyMiddleware` | 43 |
| POST | `/` | `createComplaint` | `authMiddleware, complaintCreateLimiter, upload.fields(images, video), validateFileMagicBytes, validate(schemas.createComplaint)` | 46 |
| GET | `/my-complaints` | `getStudentComplaints` | `authMiddleware` | 59 |
| GET | `/:id/student-contact` | `getStudentContact` | `authMiddleware, validateObjectId("id")` | 62 |
| POST | `/:id/feedback` | `complaintController.submitFeedback` | `authMiddleware, validateObjectId("id"), upload.fields(images, video), validateFileMagicBytes` | 64 |
| GET | `/` | `getAllComplaints` | `authMiddleware, wardenOrStaffMiddleware` | 77 |
| GET | `/all` | `getAllComplaints` | `authMiddleware, wardenOrStaffMiddleware` | 78 |
| GET | `/:id` | `getComplaintById` | `authMiddleware, validateObjectId("id")` | 79 |
| PUT | `/:id/status` | `updateComplaintStatus` | `authMiddleware, validateObjectId("id"), wardenOrStaffMiddleware, validate(schemas.updateComplaintStatus)` | 80 |
| PATCH | `/:id/status` | `updateComplaintStatus` | `authMiddleware, validateObjectId("id"), wardenOrStaffMiddleware, validate(schemas.updateComplaintStatus)` | 81 |
| DELETE | `/:id` | `deleteComplaint` | `authMiddleware, validateObjectId("id"), wardenMiddleware` | 84 |
| PUT | `/assign/:id` | `assignComplaint` | `authMiddleware, validateObjectId("id"), wardenOrSupervisorMiddleware, validate(schemas.assignComplaint)` | 85 |
| PATCH | `/:id/assign` | `assignComplaint` | `authMiddleware, validateObjectId("id"), wardenOrSupervisorMiddleware, validate(schemas.assignComplaint)` | 86 |
| PUT | `/:id/assign` | `assignComplaint` | `authMiddleware, validateObjectId("id"), wardenOrSupervisorMiddleware, validate(schemas.assignComplaint)` | 87 |
| POST | `/:id/reassign` | `reassignComplaint` | `authMiddleware, validateObjectId("id"), wardenOrSupervisorMiddleware, validate(schemas.reassignComplaint)` | 88 |
| POST | `/:id/change-department` | `complaintController.changeDepartment` | `authMiddleware, validateObjectId("id"), wardenOrSupervisorMiddleware` | 89 |
| POST | `/:id/admin-note` | `complaintController.addAdminNote` | `authMiddleware, validateObjectId("id"), wardenOrSupervisorMiddleware, validate(schemas.addNote)` | 90 |
| POST | `/:id/administrative-close` | `complaintController.administrativeCloseComplaint` | `authMiddleware, validateObjectId("id"), wardenOrSupervisorMiddleware` | 91 |
| POST | `/trigger-escalations` | `inline → escalationService.evaluateEscalations` | `authMiddleware, wardenOrSupervisorMiddleware, requirePermission("escalations:trigger")` | 92 |
| PATCH | `/:id/priority` | `complaintController.updateComplaintPriority` | `authMiddleware, validateObjectId("id"), wardenOrSupervisorMiddleware, validate(schemas.updateComplaintPriority)` | 101 |
| PUT | `/:id/priority` | `complaintController.updateComplaintPriority` | `authMiddleware, validateObjectId("id"), wardenOrSupervisorMiddleware, validate(schemas.updateComplaintPriority)` | 102 |
| POST | `/run-overdue-checks` | `complaintController.runOverdueChecks` | `authMiddleware, wardenOrSupervisorMiddleware` | 103 |
| POST | `/:id/reopen` | `complaintController.reopenComplaint` | `authMiddleware, validateObjectId("id"), validate(schemas.reopenComplaint)` | 104 |

### /api/users

[userRoutes.js](../../backend/routes/userRoutes.js) routes to userController.

| Method | Path | Bound handler | Route-local middleware in order | Line |
| --- | --- | --- | --- | --- |
| GET | `/profile` | `getProfile` | `authMiddleware` | 6 |
| PUT | `/language` | `updateLanguage` | `authMiddleware` | 7 |
| GET | `/students` | `getAllStudents` | `authMiddleware, wardenMiddleware, requirePermission("students:view")` | 8 |
| GET | `/staff` | `getAllStaff` | `authMiddleware, wardenMiddleware, requirePermission("staff:view")` | 9 |
| GET | `/` | `getAllUsers` | `authMiddleware, wardenMiddleware, requirePermission("users:view")` | 10 |

### /api/rooms

[roomRoutes.js](../../backend/routes/roomRoutes.js) routes to inline room inventory and legacy registry.

| Method | Path | Bound handler | Route-local middleware in order | Line |
| --- | --- | --- | --- | --- |
| GET | `/inventory` | `inline → hostelRooms cache/topology` | `authMiddleware, wifiInchargeOrWardenMiddleware` | 11 |
| POST | `/create` | `inline → Room create` | `authMiddleware, requirePermission("rooms:allocate"), validate(schemas.createRoom)` | 32 |
| POST | `/` | `inline → roomOccupancyService.assignStudentRoomAtomic` | `authMiddleware, requirePermission("rooms:allocate"), roomLimiter, validate(schemas.allocateRoom)` | 64 |
| GET | `/` | `inline → Room.find` | `authMiddleware, wardenOrStaffMiddleware` | 145 |
| DELETE | `/:id` | `inline → 403 deletion disabled` | `authMiddleware, wardenMiddleware` | 155 |

### /api/incharge

[inchargeRoutes.js](../../backend/routes/inchargeRoutes.js) routes to inchargeDashboardController. Common middleware in order `authMiddleware`, `seniorManagementMiddleware`.

| Method | Path | Bound handler | Route-local middleware in order | Line |
| --- | --- | --- | --- | --- |
| GET | `/operational-dashboard` | `getOperationalDashboard` | — | 20 |
| GET | `/overview` | `getOverview` | — | 23 |
| GET | `/complaint-analytics` | `getComplaintAnalytics` | — | 24 |
| GET | `/staff-performance` | `getStaffPerformance` | — | 25 |
| GET | `/warden-performance` | `getWardenPerformance` | — | 26 |
| GET | `/room-analytics` | `getRoomAnalytics` | — | 27 |
| GET | `/student-analytics` | `getStudentAnalytics` | — | 28 |
| GET | `/repeat-analysis` | `getRepeatAnalysis` | — | 29 |
| GET | `/kpis` | `getKPIs` | — | 30 |
| GET | `/predictive` | `getPredictiveInsights` | — | 31 |
| GET | `/maintenance` | `getMaintenanceInsights` | — | 32 |
| GET | `/heatmap` | `getHeatmap` | — | 33 |
| GET | `/student-complaint-correlation` | `getStudentComplaintCorrelation` | — | 34 |
| GET | `/monthly-trend` | `getMonthlyTrend` | — | 35 |
| GET | `/sla-breaches` | `getSLABreaches` | — | 38 |
| GET | `/comparison` | `getComparison` | — | 39 |
| GET | `/top-complainers` | `getTopComplainers` | — | 40 |
| GET | `/drill-down` | `getDrillDown` | — | 41 |
| GET | `/kanban` | `getKanban` | — | 42 |
| GET | `/announcements` | `getAnnouncements` | — | 45 |
| POST | `/announcements` | `createAnnouncement` | — | 46 |
| DELETE | `/announcements/:id` | `deleteAnnouncement` | — | 47 |

### /api/incidents

[incidentRoutes.js](../../backend/routes/incidentRoutes.js) routes to incidentController. Common middleware in order `authMiddleware`, `wardenMiddleware`.

| Method | Path | Bound handler | Route-local middleware in order | Line |
| --- | --- | --- | --- | --- |
| POST | `/` | `createIncident` | — | 21 |
| GET | `/` | `getAllIncidents` | — | 22 |
| GET | `/:id` | `getIncidentById` | — | 23 |
| PUT | `/:id/confirm` | `confirmIncident` | — | 24 |
| PUT | `/:id/reject` | `rejectIncident` | — | 25 |
| PUT | `/:id/status` | `updateIncidentStatus` | — | 26 |
| POST | `/:id/progress` | `inline → updateIncidentStatus (IN_PROGRESS)` | — | 27 |
| PUT | `/:id/progress` | `inline → updateIncidentStatus (IN_PROGRESS)` | — | 28 |
| PUT | `/:id/restoration` | `inline → updateIncidentStatus (RESTORATION_REPORTED)` | — | 29 |
| PUT | `/:id/assign` | `assignIncident` | — | 30 |
| PUT | `/:id/unlink-complaint` | `unlinkComplaint` | — | 31 |
| POST | `/:id/resolve` | `resolveIncident` | — | 32 |
| PUT | `/:id/resolve` | `resolveIncident` | — | 33 |

### /api/services

[serviceRoutes.js](../../backend/routes/serviceRoutes.js) routes to serviceController. Common middleware in order `authMiddleware`, `wifiInchargeOrWardenMiddleware`.

| Method | Path | Bound handler | Route-local middleware in order | Line |
| --- | --- | --- | --- | --- |
| GET | `/heat-map` | `getServiceHeatMap` | — | 14 |
| GET | `/room/:roomNumber/complaints` | `getRoomComplaints` | — | 15 |

### /api/residents

[residentRoutes.js](../../backend/routes/residentRoutes.js) routes to residentController. Common middleware in order `authMiddleware`, `residentAdminMiddleware`.

| Method | Path | Bound handler | Route-local middleware in order | Line |
| --- | --- | --- | --- | --- |
| GET | `/occupancy` | `getRoomOccupancy` | — | 29 |
| GET | `/reports` | `getResidentReports` | — | 30 |
| GET | `/export` | `exportResidentsCSV` | `headWardenOnlyMiddleware, exportLimiter, requirePermission("students:export")` | 33 |
| GET | `/import-template` | `downloadImportTemplate` | `headWardenOnlyMiddleware` | 34 |
| POST | `/import-preview` | `previewImportResidentsCSV` | `headWardenOnlyMiddleware` | 35 |
| POST | `/import-confirm` | `confirmImportResidentsCSV` | `headWardenOnlyMiddleware` | 36 |
| POST | `/term-turnover/preview` | `previewBulkTermTurnover` | `headWardenOnlyMiddleware` | 37 |
| POST | `/term-turnover/apply` | `applyBulkTermTurnover` | `headWardenOnlyMiddleware` | 38 |
| GET | `/` | `getResidents` | — | 41 |
| GET | `/:id` | `getResidentById` | `validateObjectId("id")` | 42 |
| POST | `/:id/reveal-contact` | `revealResidentContacts` | `validateObjectId("id")` | 43 |
| PATCH | `/:id/contacts` | `updateResidentContacts` | `validateObjectId("id")` | 44 |
| PATCH | `/:id/room` | `updateResidentRoom` | `validateObjectId("id"), requirePermission("rooms:transfer")` | 45 |
| POST | `/:id/checkout` | `checkoutResident` | `validateObjectId("id"), requirePermission("rooms:vacate")` | 46 |
| POST | `/:id/checkout-reverse` | `reverseCheckoutResident` | `validateObjectId("id"), requirePermission("rooms:allocate")` | 47 |
| GET | `/:id/complaints` | `getResidentComplaints` | `validateObjectId("id")` | 48 |

### /api/staff-analytics

[staffAnalyticsRoutes.js](../../backend/routes/staffAnalyticsRoutes.js) routes to staffAnalyticsController. Common middleware in order `authMiddleware`, `residentAdminMiddleware`.

| Method | Path | Bound handler | Route-local middleware in order | Line |
| --- | --- | --- | --- | --- |
| GET | `/overview` | `getAnalyticsOverview` | — | 15 |
| GET | `/staff-table` | `getStaffTable` | — | 16 |
| GET | `/staff/:staffId/complaints` | `getStaffDrilldown` | — | 17 |
| GET | `/complaint/:id/timeline` | `getComplaintResolutionTimeline` | — | 18 |

### /api/admissions

[admissionRoutes.js](../../backend/routes/admissionRoutes.js) routes to admissionController. Common middleware in order `authMiddleware`, `admissionAdminMiddleware`.

| Method | Path | Bound handler | Route-local middleware in order | Line |
| --- | --- | --- | --- | --- |
| POST | `/worksheets` | `admissionController.getWorksheets` | `excelUpload.single("file")` | 31 |
| POST | `/preview` | `admissionController.previewImport` | `excelUpload.single("file")` | 32 |
| POST | `/commit` | `admissionController.commitImport` | — | 33 |
| GET | `/template` | `admissionController.downloadTemplate` | — | 34 |
| GET | `/roster` | `admissionController.getRoster` | — | 37 |
| GET | `/roster/:id` | `admissionController.getRosterById` | — | 38 |
| POST | `/student` | `admissionController.addManualStudent` | — | 39 |
| PATCH | `/student/:id` | `admissionController.updateStudentDetails` | — | 40 |
| DELETE | `/roster/:id` | `admissionController.deleteRosterRecord` | — | 41 |
| POST | `/approve` | `admissionController.approveRecords` | — | 42 |
| POST | `/reject` | `admissionController.rejectRecords` | — | 43 |
| POST | `/revoke` | `admissionController.revokeEligibility` | — | 44 |
| POST | `/restore` | `admissionController.restoreEligibility` | — | 45 |
| GET | `/batches` | `admissionController.getBatches` | — | 48 |
| GET | `/audit-history` | `admissionController.getAuditHistory` | — | 49 |
| GET | `/export` | `admissionController.exportRoster` | `exportLimiter` | 50 |

### /api/notifications

[notificationRoutes.js](../../backend/routes/notificationRoutes.js) routes to notificationController. Common middleware in order `authMiddleware`.

| Method | Path | Bound handler | Route-local middleware in order | Line |
| --- | --- | --- | --- | --- |
| GET | `/announcements` | `notificationController.getMyAnnouncements` | — | 8 |
| POST | `/announcements/:id/acknowledge` | `notificationController.acknowledgeAnnouncement` | — | 9 |
| GET | `/` | `notificationController.getMyNotifications` | — | 10 |
| GET | `/unread-count` | `notificationController.getUnreadCount` | — | 11 |
| PATCH | `/:id/read` | `notificationController.markRead` | — | 12 |
| POST | `/:id/retry` | `notificationController.retryDelivery` | `managementOnlyMiddleware` | 13 |
| POST | `/mark-all-read` | `notificationController.markAllRead` | — | 14 |

### /api/admin

[mainAdminRoutes.js](../../backend/routes/mainAdminRoutes.js) routes to mainAdminController, permissionController, accessController, topologyController and inchargeDashboardController.

| Method | Path | Bound handler | Route-local middleware in order | Line |
| --- | --- | --- | --- | --- |
| GET | `/departments` | `controller.getAllDepartments` | `authMiddleware, wardenOrStaffMiddleware` | 33 |
| GET | `/departments/:id` | `controller.getDepartmentById` | `authMiddleware, wardenOrStaffMiddleware` | 34 |
| GET | `/departments/:id/dependencies` | `controller.getDepartmentDependencies` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:view")` | 35 |
| GET | `/departments/:id/readiness` | `controller.getDepartmentReadinessAdmin` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:view")` | 36 |
| GET | `/departments/:id/history` | `controller.getDepartmentHistory` | `authMiddleware, managementOnlyMiddleware, requirePermission("departments:view")` | 37 |
| POST | `/departments` | `controller.createDepartment` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:create")` | 38 |
| PATCH | `/departments/:id` | `controller.updateDepartment` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:edit")` | 39 |
| POST | `/departments/:id/toggle-status` | `controller.toggleDepartmentStatus` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:configure")` | 40 |
| POST | `/departments/:id/retire` | `controller.retireDepartmentAdmin` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:configure")` | 41 |
| POST | `/departments/:id/assign-staff` | `controller.assignStaffToDepartment` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:edit")` | 42 |
| POST | `/departments/:id/remove-staff` | `controller.removeStaffFromDepartment` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:edit")` | 43 |
| POST | `/departments/:id/supervisor` | `controller.setDepartmentSupervisor` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("staff:supervisor_toggle")` | 44 |
| GET | `/templates` | `controller.getAllTemplates` | `authMiddleware, managementOnlyMiddleware` | 47 |
| GET | `/instances` | `controller.getAllInstances` | `authMiddleware, managementOnlyMiddleware` | 48 |
| POST | `/instances` | `controller.createInstance` | `authMiddleware, mainAdminOnlyMiddleware` | 49 |
| GET | `/users` | `controller.getAllUsers` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("users:view")` | 52 |
| GET | `/users/:id` | `controller.getUserById` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("users:view")` | 53 |
| POST | `/users` | `controller.createUser` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("users:create")` | 54 |
| PATCH | `/users/:id` | `controller.updateUser` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("users:edit")` | 55 |
| PATCH | `/users/:id/status` | `controller.updateUserStatus` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("users:deactivate")` | 56 |
| POST | `/users/:id/reset-password` | `controller.adminResetUserPassword` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("users:reset_password"), requireRecentStepUp()` | 57 |
| POST | `/users/:id/revoke-sessions` | `controller.revokeUserSessionsAdmin` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("system:evict_sessions"), requireRecentStepUp()` | 58 |
| GET | `/permissions/matrix` | `permController.getPermissionMatrix` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage")` | 61 |
| POST | `/permissions/roles/custom` | `permController.createCustomRole` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), requireRecentStepUp()` | 62 |
| DELETE | `/permissions/roles/custom/:role` | `permController.deleteCustomRole` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), requireRecentStepUp()` | 63 |
| POST | `/permissions/role/toggle` | `permController.toggleRolePermission` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), requireRecentStepUp()` | 64 |
| POST | `/permissions/role/restore-defaults` | `permController.restoreRoleDefaults` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), requireRecentStepUp()` | 65 |
| GET | `/permissions/user/:id` | `permController.getUserPermissions` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage")` | 66 |
| POST | `/permissions/user/:id/override` | `permController.toggleUserPermissionOverride` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), requireRecentStepUp()` | 67 |
| GET | `/permissions/audit` | `permController.getPermissionAuditLogs` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage")` | 68 |
| GET | `/access/explain` | `accessController.explain` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage")` | 72 |
| GET | `/access/gates` | `accessController.listGates` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage")` | 73 |
| GET | `/clearances` | `accessController.listClearances` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage")` | 74 |
| POST | `/clearances` | `accessController.grant` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), requireRecentStepUp()` | 75 |
| POST | `/clearances/:userId/:clearance/revoke` | `accessController.revoke` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage"), requireRecentStepUp()` | 76 |
| POST | `/clearances/:userId/:clearance/recertify` | `accessController.recertify` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("roles:manage")` | 77 |
| GET | `/topology/rooms` | `topologyController.list` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("rooms:view")` | 81 |
| POST | `/topology/rooms` | `topologyController.add` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("rooms:manage_layout")` | 82 |
| PATCH | `/topology/rooms/:roomNumber` | `topologyController.update` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("rooms:manage_layout")` | 83 |
| POST | `/topology/rooms/:roomNumber/block` | `topologyController.block` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("rooms:manage_layout")` | 84 |
| POST | `/topology/rooms/:roomNumber/unblock` | `topologyController.unblock` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("rooms:manage_layout")` | 85 |
| POST | `/topology/rooms/:roomNumber/retire` | `topologyController.retire` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("rooms:manage_layout"), requireRecentStepUp()` | 86 |
| GET | `/staff` | `controller.getAllStaff` | `authMiddleware, staffManagementMiddleware, requirePermission("users:view")` | 89 |
| GET | `/staff/search` | `controller.searchStaff` | `authMiddleware, staffManagementMiddleware, requirePermission("users:view")` | 90 |
| GET | `/staff/import-template` | `controller.downloadStaffImportTemplate` | `authMiddleware, staffManagementMiddleware, requirePermission("users:create")` | 91 |
| POST | `/staff/import-preview` | `controller.previewStaffImport` | `authMiddleware, staffManagementMiddleware, requirePermission("users:create"), staffExcelUpload.single("file")` | 92 |
| POST | `/staff/import-commit` | `controller.commitStaffImport` | `authMiddleware, staffManagementMiddleware, requirePermission("users:create")` | 93 |
| POST | `/staff` | `controller.createStaff` | `authMiddleware, staffManagementMiddleware, requirePermission("users:create")` | 94 |
| PATCH | `/staff/:id` | `controller.updateStaff` | `authMiddleware, staffManagementMiddleware, requirePermission("users:edit")` | 95 |
| POST | `/staff/:id/reset-password` | `controller.resetStaffPassword` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("users:reset_password"), requireRecentStepUp()` | 96 |
| PATCH | `/staff/:id/availability` | `controller.updateStaffAvailability` | `authMiddleware, staffManagementMiddleware, requirePermission("users:edit")` | 97 |
| GET | `/staff/:id/dependencies` | `controller.getStaffDependenciesAdmin` | `authMiddleware, staffManagementMiddleware, requirePermission("users:view")` | 98 |
| POST | `/staff/:id/deactivate` | `controller.deactivateStaff` | `authMiddleware, staffManagementMiddleware, requirePermission("users:deactivate")` | 99 |
| DELETE | `/staff/:id` | `controller.deactivateStaff` | `authMiddleware, staffManagementMiddleware, requirePermission("users:deactivate")` | 100 |
| POST | `/staff/:id/restore` | `controller.restoreStaff` | `authMiddleware, staffManagementMiddleware, requirePermission("users:deactivate")` | 101 |
| POST | `/staff/transfer-work` | `controller.transferWork` | `authMiddleware, staffManagementMiddleware, requirePermission("users:edit")` | 102 |
| POST | `/staff/:id/transfer-department` | `controller.transferStaffDepartment` | `authMiddleware, staffManagementMiddleware, requirePermission("users:edit")` | 103 |
| POST | `/staff/:id/permissions` | `controller.updateStaffPermissions` | `authMiddleware, mainAdminOnlyMiddleware, requireRecentStepUp()` | 104 |
| PATCH | `/staff/:id/export-permissions` | `controller.updateStaffExportPermissions` | `authMiddleware, mainAdminOnlyMiddleware, requireRecentStepUp()` | 105 |
| GET | `/categories` | `controller.getAllCategories` | `authMiddleware, wardenOrStaffMiddleware` | 108 |
| POST | `/categories` | `controller.createCategory` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:configure")` | 109 |
| PATCH | `/categories/:id` | `controller.updateCategory` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("departments:configure")` | 110 |
| GET | `/monitoring/feed` | `controller.getGlobalMonitoringFeed` | `authMiddleware, managementOnlyMiddleware, requirePermission("complaints:view")` | 113 |
| GET | `/exceptions` | `controller.getExceptionInbox` | `authMiddleware, managementOnlyMiddleware, requirePermission("complaints:view")` | 114 |
| GET | `/overview/stats` | `controller.getSystemOverview` | `authMiddleware, managementOnlyMiddleware, requirePermission("reports:view")` | 115 |
| GET | `/analytics/department-complaints` | `controller.getDepartmentComplaintAnalytics` | `authMiddleware, mainAdminOnlyMiddleware, requirePermission("reports:view")` | 116 |
| GET | `/operational-categories` | `controller.getOperationalCategories` | `authMiddleware, managementOnlyMiddleware` | 117 |
| GET | `/operational-categories/:key` | `controller.getOperationalCategoryDetail` | `authMiddleware, managementOnlyMiddleware` | 118 |
| GET | `/operational-dashboard` | `inchargeDashboardController.getOperationalDashboard` | `authMiddleware, managementOnlyMiddleware` | 119 |
| POST | `/escalations/trigger` | `controller.triggerEscalationCheck` | `authMiddleware, managementOnlyMiddleware, requirePermission("escalations:trigger")` | 122 |
| GET | `/audit-logs` | `controller.getAuditLogs` | `authMiddleware, managementOnlyMiddleware, requirePermission("audit:view")` | 123 |
| GET | `/announcements` | `controller.getAnnouncementsAdmin` | `authMiddleware, managementOnlyMiddleware` | 124 |
| POST | `/announcements` | `controller.createAnnouncementAdmin` | `authMiddleware, mainAdminOnlyMiddleware` | 125 |
| PATCH | `/announcements/:id` | `controller.updateAnnouncementAdmin` | `authMiddleware, mainAdminOnlyMiddleware` | 126 |
| GET | `/delegations` | `controller.getDelegationsAdmin` | `authMiddleware, managementOnlyMiddleware` | 129 |
| POST | `/delegations` | `controller.createDelegationAdmin` | `authMiddleware, mainAdminOnlyMiddleware` | 130 |
| POST | `/delegations/:id/revoke` | `controller.revokeDelegationAdmin` | `authMiddleware, mainAdminOnlyMiddleware` | 131 |
| GET | `/settings` | `controller.getInstitutionalSettingsAdmin` | `authMiddleware, managementOnlyMiddleware` | 133 |
| PATCH | `/settings` | `controller.updateInstitutionalSettingsAdmin` | `authMiddleware, mainAdminOnlyMiddleware` | 134 |
| GET | `/notifications/failed` | `controller.getFailedNotificationsAdmin` | `authMiddleware, managementOnlyMiddleware` | 136 |
| POST | `/notifications/critical-alert` | `controller.dispatchCriticalAlertAdmin` | `authMiddleware, mainAdminOnlyMiddleware` | 137 |
| GET | `/retention/summary` | `controller.getRetentionSummaryAdmin` | `authMiddleware, managementOnlyMiddleware` | 139 |
| POST | `/retention/archive-complaints` | `controller.archiveOldComplaintsAdmin` | `authMiddleware, mainAdminOnlyMiddleware` | 140 |
| POST | `/exceptions/:key/acknowledge` | `controller.acknowledgeExceptionAdmin` | `authMiddleware, mainAdminOnlyMiddleware` | 143 |
| POST | `/exceptions/:key/snooze` | `controller.snoozeExceptionAdmin` | `authMiddleware, mainAdminOnlyMiddleware` | 144 |
| GET | `/scorecards` | `controller.getDepartmentScorecardsAdmin` | `authMiddleware, managementOnlyMiddleware, requirePermission("reports:view")` | 146 |
| GET | `/system/health-jobs` | `controller.getSystemHealthJobsAdmin` | `authMiddleware, managementOnlyMiddleware, requirePermission("system:view_health")` | 147 |
| GET | `/approvals` | `controller.getApprovalsAdmin` | `authMiddleware, managementOnlyMiddleware` | 149 |
| POST | `/approvals` | `controller.createApprovalAdmin` | `authMiddleware, mainAdminOnlyMiddleware` | 150 |
| POST | `/approvals/:id/decide` | `controller.decideApprovalAdmin` | `authMiddleware, mainAdminOnlyMiddleware` | 151 |
| GET | `/announcements/:id/acknowledgements` | `controller.getAnnouncementAcknowledgementsAdmin` | `authMiddleware, managementOnlyMiddleware` | 153 |
| GET | `/migrations/occupancy-preview` | `controller.getOccupancyMigrationPreviewAdmin` | `authMiddleware, managementOnlyMiddleware` | 154 |
| POST | `/migrations/occupancy-preview/rollback` | `controller.rollbackOccupancyMigrationAdmin` | `authMiddleware, mainAdminOnlyMiddleware` | 155 |
| POST | `/system/drain-outbox` | `inline → socket.recoverPendingOutbox` | `authMiddleware, managementOnlyMiddleware` | 158 |
| POST | `/system/evict-user-sockets` | `inline → socket.disconnectUserSockets` | `authMiddleware, managementOnlyMiddleware` | 168 |
| POST | `/system/cleanup-orphaned-media` | `inline → mediaRetentionService.cleanupOrphanedMedia` | `authMiddleware, managementOnlyMiddleware` | 179 |

### /api/security

[securityRoutes.js](../../backend/routes/securityRoutes.js) routes to securityController. Common middleware in order `authMiddleware`, `securityAccessMiddleware`.

| Method | Path | Bound handler | Route-local middleware in order | Line |
| --- | --- | --- | --- | --- |
| GET | `/incidents` | `controller.getAllIncidents` | — | 10 |
| POST | `/incidents` | `controller.reportIncident` | `validate(schemas.reportSecurityIncident)` | 11 |
| PATCH | `/incidents/:id/status` | `controller.updateIncidentStatus` | `validateObjectId("id"), validate(schemas.updateSecurityIncidentStatus)` | 12 |
| POST | `/incidents/:id/notes` | `controller.addIncidentNote` | `validateObjectId("id"), validate(schemas.addNote)` | 13 |

### /api/anti-ragging

[antiRaggingRoutes.js](../../backend/routes/antiRaggingRoutes.js) routes to antiRaggingController. Common middleware in order `authMiddleware`, `antiRaggingAccessMiddleware`.

| Method | Path | Bound handler | Route-local middleware in order | Line |
| --- | --- | --- | --- | --- |
| GET | `/cases` | `controller.getAllCases` | — | 11 |
| GET | `/cases/:id` | `controller.getCaseById` | `validateObjectId("id")` | 12 |
| GET | `/cases/:id/export` | `controller.exportCaseReport` | `validateObjectId("id"), exportLimiter` | 13 |
| POST | `/cases` | `controller.createCase` | — | 14 |
| POST | `/cases/from-complaint/:complaintId` | `controller.createCaseFromComplaint` | `validateObjectId("complaintId")` | 15 |
| PATCH | `/cases/:id/status` | `controller.updateCaseStatus` | `validateObjectId("id")` | 16 |
| PATCH | `/cases/:id/assign` | `controller.assignCaseOfficer` | `validateObjectId("id")` | 17 |
| POST | `/cases/:id/notes` | `controller.addInvestigationNote` | `validateObjectId("id")` | 18 |
| POST | `/cases/:id/actions` | `controller.recordActionTaken` | `validateObjectId("id")` | 19 |
| POST | `/cases/:id/evidence` | `controller.addEvidence` | `validateObjectId("id")` | 20 |

### /api/staff

[departmentStaffRoutes.js](../../backend/routes/departmentStaffRoutes.js) routes to departmentStaffController. Common middleware in order `authMiddleware`, `wifiInchargeOrWardenMiddleware`.

| Method | Path | Bound handler | Route-local middleware in order | Line |
| --- | --- | --- | --- | --- |
| GET | `/department-info` | `controller.getMyDepartmentInfo` | — | 10 |
| GET | `/department-complaints` | `controller.getDepartmentComplaints` | — | 11 |
| GET | `/department-colleagues` | `controller.getDepartmentColleagues` | — | 12 |
| POST | `/complaint/:id/claim` | `controller.claimComplaint` | `validateObjectId("id")` | 13 |
| POST | `/complaint/:id/assign` | `controller.assignDepartmentComplaint` | `validateObjectId("id")` | 14 |
| GET | `/my-jobs` | `controller.getMyAssignedJobs` | — | 16 |
| GET | `/my-history` | `controller.getMyWorkHistory` | — | 17 |
| PATCH | `/my-availability` | `controller.updateMyAvailability` | — | 18 |
| PUT | `/my-availability` | `controller.updateMyAvailability` | — | 19 |
| POST | `/complaint/:id/accept` | `controller.acceptJob` | `validateObjectId("id")` | 20 |
| POST | `/complaint/:id/start` | `controller.startWork` | `validateObjectId("id")` | 21 |
| POST | `/complaint/:id/start-work` | `controller.startWork` | `validateObjectId("id")` | 22 |
| POST | `/complaint/:id/note` | `controller.addWorkNote` | `validateObjectId("id"), validate(schemas.addNote)` | 23 |
| POST | `/complaint/:id/delay` | `controller.recordDelay` | `validateObjectId("id")` | 24 |
| POST | `/complaint/:id/complete` | `controller.completeWork` | `validateObjectId("id")` | 25 |
| POST | `/complaint/:id/complete-work` | `controller.completeWork` | `validateObjectId("id")` | 26 |
| GET | `/complaint/:id/events` | `controller.getComplaintTimeline` | `validateObjectId("id")` | 27 |
