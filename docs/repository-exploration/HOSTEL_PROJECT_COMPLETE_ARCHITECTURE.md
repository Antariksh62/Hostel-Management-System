# PICT Hostel Hub — Complete architecture

[Master context](HOSTEL_PROJECT_MASTER_CONTEXT.md) · [Workflow inventory](HOSTEL_PROJECT_FEATURE_AND_WORKFLOW_INVENTORY.md) · [Codebase map](HOSTEL_PROJECT_CODEBASE_MAP.md) · [Technical findings](HOSTEL_PROJECT_TECHNICAL_FINDINGS.md)

## Deployment and application boundaries

```mermaid
flowchart LR
    Browser["Vite SPA · React Router · dashboards"]
    API["Node HTTP · Express REST /api"]
    Socket["Socket.IO · shared HTTP server"]
    Media["Protected /uploads"]
    Jobs["Server timers · Mongo job leases"]
    DB[("MongoDB · Mongoose")]
    Files[("Local upload directory")]
    SMTP["Configured SMTP / development test transport"]
    Browser -->|"Axios · bearer + cookie"| API
    Browser <-->|"JWT handshake · room events"| Socket
    Browser -->|"Bearer or refresh cookie"| Media
    API --> DB
    API --> SMTP
    API --> Files
    API --> Socket
    Jobs --> DB
    Jobs --> Socket
    Jobs --> Files
    Media --> DB
    Media --> Files
    Socket --> DB
```

The root dev command starts the independent Vite and Express processes. Express builds its own HTTP server and registers Socket.IO on it. `frontend-react/src/services/api.js` uses `VITE_API_BASE_URL` or local port 5000 and sends credentials. `SocketContext.jsx` uses `VITE_SOCKET_URL`, derives a host from the API URL, or falls back to port 5000. `frontend-react/src/lib/media.ts` constructs media URLs separately. The backend mounts protected upload serving. Deployment routing, TLS, static SPA hosting and volume persistence remain environment-specific.

### REST request execution

1. `backend/server.js` loads the backend environment and runs `validateEnvironment`. It installs Helmet, configured/local origin CORS, request ID and AsyncLocalStorage logging, 10 MB JSON/urlencoded parsers, cookie parsing and NoSQL-key rejection.
2. The mounted router applies bearer authentication and applicable role/capability gate, permission ID, request limiter, ObjectId/Joi validation and upload pipeline. The order is per route. Complaint uploads, for example, reach Multer and magic-byte inspection before body Joi.
3. The controller applies domain and record checks, then orchestrates services and Mongoose reads/writes. Operation-specific audits and events vary. An unmatched `/api` route returns a correlated 404. Global handlers cover parse, validation, upload, CORS and filesystem failures. Controllers that handle failures internally can expose their own messages and shapes.
4. The response updates React Query keys, component-local state, navigation or toasts. Socket listeners can independently invalidate state. See the [route and controller map](HOSTEL_PROJECT_CODEBASE_MAP.md).

### Identity and authorization

```mermaid
sequenceDiagram
    participant U as Browser login
    participant A as Auth or OTP controller
    participant R as User and StudentRoster
    participant M as Email transport
    participant P as Protected route
    U->>A: Staff password or student OTP request
    A->>R: Look up account or eligibility
    opt Student login or administrative step-up
      A->>M: Send email code where configured
      U->>A: Verify code
    end
    A->>R: Update account/registration and refresh hash
    A-->>U: Access JWT and HttpOnly refresh cookie
    U->>P: Authorization bearer
    P->>R: Resolve live role, active state and applicable eligibility
    P->>P: Compute capabilities, evaluate gate and record scope
    P-->>U: Resource, success or authorization error
    opt Expired access token
      U->>A: POST /api/auth/refresh with cookie
      A->>R: Validate and rotate refresh hash
      A-->>U: New access JWT and refresh cookie
    end
```

`authController` handles password login, current identity, refresh and revocation. `otpController` handles student onboarding and Main Admin email step-up. `generateTokens.js` issues 15-minute access and seven-day refresh tokens. Refresh hash and token invalidation timestamp live on `User`. `AuthProvider.jsx` rehydrates user and token, refreshes identity and handles logout. The Axios interceptor performs a per-tab refresh queue and a step-up retry on the appropriate response code.

- `authMiddleware` resolves live account and role data, then effective permissions through `permissionService`. The permission matrix, direct grants/revokes and active delegations contribute to authorization. The bearer path's missing-user branch is a material gap.
- `accessPolicy.evaluateGate` combines built-in role baselines, portal capabilities and supervisor eligibility. `requirePermission` adds action checks where called. `getUserScope` derives departments, floor/block prefixes and custom role scope. Controllers apply this selectively.
- `hasAntiRaggingAccess` evaluates explicit revocation, Main Admin, committee role, dashboard clearance or direct permission. A reporting student can see their own protected complaint without gaining case access. `SECURITY_DESK` has its own role and clearance rules. Staff assigned to a specialist department does not alone establish the same access as the specialist portal.
- `PrivateRoute` and `lib/clearance` choose browser routes and UX affordances. They coexist with separate backend rules. The media endpoint checks ownership and authorization independently of API routes.

## Core persistence and state

```mermaid
erDiagram
    USER ||--o{ COMPLAINT : files
    USER o|--o{ COMPLAINT : handles
    DEPARTMENT o|--o{ COMPLAINT : owns
    DEPARTMENT o|--o{ COMPLAINT_CATEGORY : configures
    DEPARTMENT ||--o{ DASHBOARD_INSTANCE : configures
    DASHBOARD_TEMPLATE ||--o{ DASHBOARD_INSTANCE : supplies
    COMPLAINT ||--o{ COMPLAINT_EVENT : records
    COMPLAINT o|--o{ COMPLAINT : associated_followup
    INCIDENT o|--o{ COMPLAINT : groups
    COMPLAINT o|--o| ANTI_RAGGING_CASE : source
    USER o|--o{ STUDENT_ROSTER : linked_account
    ADMISSION_IMPORT_BATCH o|--o{ STUDENT_ROSTER : batches
    HOSTEL_ROOM ||--o| ROOM_OCCUPANCY : shares_room_number
    ROOM_OCCUPANCY o|--o{ STUDENT_ROSTER : reservation
    ROOM_OCCUPANCY o|--o{ USER : occupant
    USER o|--o{ NOTIFICATION : direct_recipient
```

Some diagram edges are logical links by room number or contained IDs. Mongoose refs do not enforce foreign-key integrity. A separate `SecurityIncident` model records desk incidents independently of `Incident` and student `Complaint`. `RolePermission`, `ActingDelegation` and clearance fields on `User` provide access data. `InstitutionalSettings` holds global operating settings. `EscalationEvent`, `ExceptionState`, `ApprovalRequest`, `Announcement`, `AuditLog`, `PermissionAudit` and `ResidentAuditLog` support governance and history.

`User.js` defines role discriminators in a common users collection. `Complaint` is optimistic-concurrency enabled and has a partial unique student/idempotency-key index. It holds display status, lifecycle state, assignment and deadline timestamps, history, notes and evidence. `ComplaintEvent` records timeline events, which can differ in completeness by write path. `ComplaintCategory` validates custom intake and workflow configuration. `AntiRaggingCase` uses a counter-backed reference and the working tree declares a partial unique source-complaint index. The status of an older deployed index requires verification.

Room inventory starts from `utils/hostelRooms.js`, seed layout and database-managed `HostelRoom`. The loaded map drives validators, room pickers and counts. `RoomOccupancy` holds registered occupants plus provisional roster reservations and capacity state. `Room` remains an older registry/assignment surface exposed by `roomRoutes.js`. The active shape and room count should be read from deployment, since Main Admin can add, block or retire topology records.

## Complaint and outage flow

```mermaid
sequenceDiagram
    participant S as Student portal
    participant C as complaintController
    participant D as Complaint and ComplaintEvent
    participant W as Workload router / incident detector
    participant O as Notification and SocketOutbox
    participant P as Staff and management portals
    participant T as Department staff controller
    S->>C: Submit form or quick report
    C->>D: Persist complaint, Submitted event and optional parent link
    C->>W: Resolve department, dispatch and group outage if eligible
    W->>D: Write route, assignment, SLA or outage link
    C->>O: Dispatch event and create applicable notifications
    C-->>S: Complaint and current state
    O-->>P: Socket signal within recipient rooms
    P->>C: Reload complaint through REST
    P->>T: Start or complete via staff REST
    T->>D: Commit progress and timeline
    T->>O: Dispatch update and applicable notification
    O-->>S: Status signal or personal notification when emitted
    S->>C: Confirm satisfaction or reopen with feedback
    C->>D: Persist feedback and closure or reopening
    C->>O: Dispatch updated complaint state
```

`createComplaint` uses a database transaction for the initial complaint, submitted event and parent update when the topology probe supports it. Standalone fallback attempts compensation. Dispatch, notification, incident detection and logging are outside that initial transaction. `departmentStaffController` handles department work actions. `complaintLifecycleService` validates generic status transitions and version checks. `workloadRoutingService` implements routing, workload, reassignments and SLA calculations. Category workflow snapshots let per-category rules follow a complaint after configuration edits. The related-report link joins complaints from repeated room reports and does not represent multi-department subtasks.

Shared water/electricity outages use `incidentDetector.processComplaintForIncidents` and the `/api/incidents` controller. Its settings defaults are five distinct rooms in ten minutes, with auto-merge from previously unrelated rooms off by default. Proposed outages progress through management confirmation, assignment, work, restoration and resolution. The Security desk has its own incident collection and similarly named event strings.

## Delivery, background work and recovery

| Delivery | Write and fanout | React consumer behavior |
| --- | --- | --- |
| Ordinary complaint events | `socket.js` emits created, assigned, status-updated and defines deleted through `recordAndEmit`. Targeting branches for owner, assignee, department, specialist and management. Confidential complaints use a restricted branch | Student, staff, Warden, In-Charge, Wi-Fi and Main Admin listeners vary by page. Consumers refetch or invalidate on applicable events |
| Repository-managed outbox | `SocketOutbox` stores event ID, event type, room targets, payload and delivery status. Scheduler retries recent pending work and can mark exhausted entries failed | `SocketContext` deduplicates event IDs, rejects older complaint versions where provided and invalidates TanStack queries on socket connect |
| Persistent in-app notification | `notificationService` writes `Notification` with recipient or role, delivery attempts, dedup key and read/readBy. It emits `notification:new` directly and can retry | `AdminNotificationBell` fetches list and unread count, handles socket messages and updates read state |
| Announcement | `Announcement` stores publish/target/window/ack state. `notificationController` selects announcements and records reader acknowledgement | Main Admin uses REST. The audience feed and acknowledgement endpoints lack a current React consumer. Main Admin publication also emits `announcement:new` |
| Outage and security events | Outage uses outbox and wardens room. Security controllers directly emit incident events to Security department and management rooms | Service monitor, Security and In-Charge listeners can receive similarly named events with different payloads |
| Confidential cases | `AntiRaggingCase` routes enforce dedicated clearance. Complaint alerts and case-opening broadcasts have separate recipient logic | Vault refreshes on local mutations and has listeners for dedicated events whose case-controller emitters were not found |

The socket handshakes against live user and applicable roster state and joins personal, role, department and clearance rooms. The Socket.IO adapter is process-local. Outbox “sent” records describe server dispatch, with no per-recipient delivery receipt or durable replay cursor. The scheduling loop uses Mongo-backed `JobLock` leases and `JobExecutionLog`. Five-minute jobs scan delegation and clearance expiry, staff leave, room blocks, notification/outbox recovery, SLA, overdue acknowledgements, escalation and category auto-close. It also refreshes the process-local room cache. Daily operational reporting is keyed to IST day and checked every 15 minutes. Media cleanup runs at startup and every six hours. Complaint archival runs at startup and every day.

`services/mediaRetentionService.js` removes aged unreferenced local files according to its reference scan. `utils/backupRestore.js` and the CLI wrappers implement Mongo/document/index and upload handling with integrity manifests. They are operational tooling. Production invocation, storage, encryption, restoration and disaster-recovery results remain unverified.

## GraphQL and Graphify

`server.js` has 15 router modules, 16 `/api` router mounts with the staff alias, and the health endpoints. GraphQL, schema/resolver execution and GraphQL subscriptions have no wiring in this application. React Query is a browser cache and request lifecycle library. `useHoidssData.ts` → `inchargeApi.js` → Axios → `inchargeRoutes.js` → `inchargeDashboardController.js` is the actual query path. Socket.IO events are a separate transport.

Graphify's `App.jsx`, `server.js`, `complaintController.js` and `inchargeApi.js` hubs locate the client, server, work-order and analytics entry points. `User` is a real cross-cutting dependency across identity, residents, occupancy, complaints and analytics, with tests appearing in the same graph neighborhood. The snapshot predates current policy/topology/lifecycle paths and covers only part of the current architecture. Source imports, route registrations and caller behavior ground the boundaries described here.

