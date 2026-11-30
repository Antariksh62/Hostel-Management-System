# Hostel Hub — Hostel Management System

A full-stack, enterprise-grade hostel operations and complaint management platform designed for collegiate residential facilities. Hostel Hub digitizes and coordinates the entire hostel maintenance lifecycle—from student complaint filing and automated departmental routing to technician job tracking, warden oversight, multi-floor occupancy management, and executive analytics.

---

## Technical Documentation Suite

For comprehensive deep-dive architecture and design guides, explore the dedicated documentation suite:

| Document | Focus & Contents |
| :--- | :--- |
| 🏗️ [**System Architecture Guide**](docs/ARCHITECTURE.md) | High-level system context, request lifecycle, component responsibilities, trust boundaries, and glossary. |
| 🔐 [**Authentication & RBAC Guide**](docs/AUTHENTICATION.md) | Student OTP, staff passwords, JWT token lifecycles, and route-level authorization middleware. |
| 🔄 [**Complaint Lifecycle & Routing**](docs/COMPLAINT-LIFECYCLE.md) | Auto-routing engine, review queues, technician dispatch, work progression, reopening, and SLA escalations. |
| ⚡ [**Real-Time Socket.IO Architecture**](docs/REALTIME.md) | WebSocket lifecycle, connection handshake, room partitioning, event matrices, and client state sync. |
| 🗄️ [**Database & Entity Relationships**](docs/DATABASE.md) | MongoDB schemas, Mongoose models, compound indexes, master ER diagram, and retention policies. |
| 🛡️ [**Security & Confidentiality**](docs/SECURITY.md) | RBAC hierarchy, Anti-Ragging isolation vault, binary magic bytes validation, and audit logging. |
| 🚀 [**Deployment & Operations**](docs/DEPLOYMENT.md) | Single-instance assumptions, in-flight mutex, horizontal scaling path (Redis/S3), and disaster recovery drills. |

---

## Table of Contents

- [Overview](#overview)
- [High-Level System Architecture](#high-level-system-architecture)
- [Backend Request Lifecycle](#backend-request-lifecycle)
- [Key Features](#key-features)
- [User Roles & Access Control](#user-roles--access-control)
- [Hostel Room & Occupancy Configuration](#hostel-room--occupancy-configuration)
- [Complaint Lifecycle & Routing Workflow](#complaint-lifecycle--routing-workflow)
- [Real-Time WebSocket Architecture](#real-time-websocket-architecture)
- [Database Entity Relationships](#database-entity-relationships)
- [Technology Stack](#technology-stack)
- [Directory Structure](#directory-structure)
- [Local Setup & Installation](#local-setup--installation)
- [Environment Variables](#environment-variables)
- [API Reference](#api-reference)
- [Security & Compliance](#security--compliance)
- [Testing & Quality Assurance](#testing--quality-assurance)
- [Deployment Architecture](#deployment-architecture)
- [Known Limitations](#known-limitations)
- [Future Improvements](#future-improvements)
- [License](#license)

---

## Overview

Collegiate hostels frequently struggle with fragmented maintenance tracking: paper registers go missing, students lack visibility into complaint progress, technicians receive duplicate or unverified tasks, and administration lacks objective operational data.

**Hostel Hub** resolves these challenges by providing a unified, multi-tenant-ready operational hub that connects residents, maintenance trade departments, wardens, and senior management into an automated, transparent workflow:

- **Students** log maintenance tickets, attach image/video evidence, track real-time resolution stages, review technician notes, and submit satisfaction feedback.
- **Trade Departments & Staff** (Electrical, Plumbing, Workshop, Cleaning, Wi-Fi, Security) receive automatically routed jobs, self-claim or assign tickets, post progress notes, and record resolution details.
- **Wardens** monitor live complaint registries, triage urgent issues, manage resident rosters across floors, and audit staff resolution benchmarks.
- **Head Wardens & Senior Management (Incharge / HOIDSS)** oversee facility-wide analytics, heatmaps of problematic rooms, admission eligibility, CSV batch roster operations, and SLA compliance.
- **Main Admin** configures functional departments, category routing matrices, supervisor delegations, and audits system-wide activities.
- **Anti-Ragging Committee** operates an isolated, confidential vault for incident intake, investigation tracking, and witness protection.

---

## High-Level System Architecture

The following diagram illustrates the relationship between user personas, the React frontend, transport security perimeter, Express backend services, Socket.IO hub, and persistence storage:

```mermaid
flowchart TD
    subgraph Clients["User Personas & Role Dashboards"]
        StudentClient["👨‍🎓 Student Portal<br/>(/student-dashboard)"]
        StaffClient["🧑‍🔧 Staff & Supervisor Workspace<br/>(/staff-dashboard)"]
        WardenClient["🛡️ Warden Command Center<br/>(/admin-dashboard)"]
        InchargeClient["🏛️ Hostel Incharge / HOIDSS<br/>(/incharge-dashboard)"]
        AdminClient["⚙️ Main Admin Console<br/>(/main-admin)"]
        AntiRaggingClient["🔒 Anti-Ragging Committee<br/>(/anti-ragging-dashboard)"]
    end

    subgraph Frontend["React 19 + Vite Frontend Layer"]
        Router["React Router 7<br/>(Client Route Guards)"]
        State["React Context & TanStack Query v5<br/>(Cache & Session State)"]
        SocketClient["Socket.IO Client<br/>(WebSocket Listener)"]
        AxiosClient["Axios REST Client<br/>(JWT Bearer Interceptor)"]
    end

    subgraph Gateway["Transport & Security Perimeter"]
        CORS["CORS Filter & Helmet Security Headers"]
        RateLimiters["Express Rate Limiters<br/>(Auth, OTP, API)"]
        AuthMiddleware["JWT Authentication & Multi-Tier RBAC Guards"]
        MulterHandler["Multer + Magic-Byte Validator (file-type)"]
        ProtectedMediaMW["Protected Media Stream Gatekeeper"]
    end

    subgraph Backend["Express 5 Application Backend"]
        Controllers["Domain Controllers<br/>(Auth, Complaints, Staff, Residents, Admin)"]
        
        subgraph Services["Core Business Services"]
            RoutingEngine["Workload & Department Router"]
            EscalationCron["Autonomous Escalation Engine (5m Cron)"]
            OccupancySvc["Atomic Room Occupancy Engine"]
            AdmissionSvc["Roster & CSV Import Engine"]
            RetentionWorker["6-Month Prune Worker (24h Cron)"]
        end

        SocketHub["Socket.IO Event Hub<br/>(Room-Based Pub/Sub)"]
    end

    subgraph Storage["Data Persistence & File Storage"]
        MongoDB[("MongoDB Database<br/>(31 Collections)")]
        UploadsDir[("Persistent File System<br/>(backend/uploads/)")]
    end

    Clients --> Router
    Router --> State
    State --> AxiosClient
    State <--> SocketClient

    AxiosClient -->|HTTPS REST| CORS
    CORS --> RateLimiters --> AuthMiddleware --> Controllers
    SocketClient <-->|WSS Bi-directional| SocketHub

    Controllers --> Services
    Services --> MongoDB
    Controllers --> MulterHandler --> UploadsDir
    ProtectedMediaMW <--> UploadsDir
    Services --> SocketHub
```

---

## Backend Request Lifecycle

Every API request follows an inspected, validated pipeline:

```mermaid
flowchart TD
    Req([Client Sends HTTP Request]) --> CORS{CORS Check}
    CORS -->|Invalid Origin| R403[HTTP 403 Forbidden]
    CORS -->|Valid Origin| SecHeaders[Helmet Sets Security Headers]

    SecHeaders --> RateLimit{Rate Limit Check}
    RateLimit -->|Limit Exceeded| R429[HTTP 429 Too Many Requests]
    RateLimit -->|Within Quota| RouteMatch{Route Matches?}

    RouteMatch -->|No Match| R404[HTTP 404 Not Found]
    RouteMatch -->|Match Found| AuthRequired{Protected Route?}

    AuthRequired -->|Public Route| BodyParse[Parse JSON / Form-Data]
    AuthRequired -->|Auth Required| JWTCheck{Valid JWT Token?}

    JWTCheck -->|Missing / Expired| R401[HTTP 401 Unauthorized]
    JWTCheck -->|Valid Token| RoleCheck{Role Authorized?}

    RoleCheck -->|Role Disallowed| R403_Role[HTTP 403 Access Denied]
    RoleCheck -->|Authorized| BodyParse

    BodyParse --> HasUploads{Multipart Upload?}
    HasUploads -->|Yes| Multer[Multer Streams to /uploads]
    Multer --> MagicBytes{Binary Magic Bytes Valid?}
    MagicBytes -->|MIME Spoofed / Invalid| UnlinkFile[Delete Temp File] --> R400_File[HTTP 400 File Type Not Allowed]
    MagicBytes -->|Valid Media| JoiVal{Joi Schema Validation}
    HasUploads -->|No| JoiVal

    JoiVal -->|Schema Failure| R400_Val[HTTP 400 Validation Error]
    JoiVal -->|Payload Valid| Controller[Execute Controller Handler]

    Controller --> ServiceCall[Invoke Business Services]
    ServiceCall --> MongoExec[(MongoDB Execution via Mongoose)]
    MongoExec --> DBSuccess{DB Operation OK?}

    DBSuccess -->|Error / Duplicate Key| R500[HTTP 500 / 409 Client Error]
    DBSuccess -->|Success| HasSocketEvent{Emit Socket Event?}

    HasSocketEvent -->|Yes| SocketBroadcast[Socket.IO Dispatches Event to Target Rooms]
    HasSocketEvent -->|No| SendResponse
    SocketBroadcast --> SendResponse[HTTP 200 / 201 JSON Response to Client]
```

---

## Key Features

### 1. Authentication & Identity Management
- **Student Passwordless Login:** One-Time Password (OTP) verification sent to institutional email addresses (`@ms.pict.edu`) via SMTP.
- **Staff & Administration Auth:** Cryptographic password authentication using `bcryptjs` (salt factor 10) and JSON Web Tokens (JWT) with secure HTTP-only cookies.
- **Role-Based Authorization (RBAC):** Backend route middleware strictly enforces role boundaries across 8 distinct user personas.

### 2. Automated Complaint Lifecycle
- **Smart Category Routing:** Dynamic category-to-department routing matrices automatically dispatch new tickets directly to responsible departments.
- **Evidence Handling:** Drag-and-drop file upload supporting up to 5 photos and 1 video per ticket, validated with binary magic-byte inspection.
- **Interactive Lightbox Viewer:** Full-screen zoom (50%–350%), drag-to-pan, and native video playback for inspecting reported defects.
- **Verification & Reopening Loop:** Students review completed work; unsatisfied resolutions require feedback explanation to automatically reopen the ticket.
- **Autonomous SLA Escalation Engine:** Background cron job running every 5 minutes evaluates breach thresholds and triggers Level 1–3 escalations.

### 3. Department Management & Staff Operations
- **7 Core Departments:** Pre-bootstrapped departments for *Plumbing*, *Electrical*, *Workshop*, *Cleaning*, *Wi-Fi*, *Security*, and *Anti-Ragging*.
- **Supervisor Workflows:** Designated department supervisors can assign jobs to colleagues, reassign tasks, and balance technician workloads.
- **Staff Workspaces:** Mobile-optimized task queues (`My Jobs`), job claiming, work commencement tracking, and completed work history.
- **Staff Availability Control:** Toggle technician availability status; inactive technicians are bypassed by auto-assignment algorithms.

### 4. Hostel Room & Resident Management
- **Verified 77-Room Inventory:** Authoritative multi-floor inventory (Floors 1–5) enforcing a maximum capacity of 2 students per room (154 residents total).
- **Interactive Rooms Map:** Floor-by-floor occupancy visualization displaying vacant, partially occupied, fully occupied, and over-capacity rooms.
- **Atomic Room Allocations:** Concurrency-safe atomic updates prevent double-allocation race conditions and track historical room changes.
- **Resident Directory:** Searchable resident roster with masked contact details, contact-reveal audit logging, and Head Warden CSV import/export.

### 5. Student Admissions & Eligibility Roster
- **Pre-Registration Roster:** Manage approved applicant eligibility before student account creation.
- **Atomic Reservation Conversion:** Approved applicants convert directly from roster reservations into registered occupants with zero capacity conflicts.
- **CSV Batch Import:** Bulk import student rosters with format validation, error reporting, and rollback on failure.

### 6. Anti-Ragging Confidential Vault
- **Complete Privacy Isolation:** Isolated from standard complaint registries; accessible strictly to authorized Anti-Ragging Officers and Senior Management.
- **Incident Lifecycle:** Case intake, witness record management, evidence attachment, action taken documentation, and formal case closure.

### 7. Wi-Fi Specialist Operations
- **Dedicated Network Queue:** Specialized interface for network infrastructure issues, bandwidth optimization requests, and MAC address registrations.

### 8. Executive Analytics & Reporting
- **Incharge Command Center:** Real-time KPI summaries, average resolution turnaround times (hours/days), and repeat complaint detectors.
- **Space Heatmaps:** Room-by-room complaint frequency heatmaps highlighting chronic facility defects.
- **Interactive Kanban:** Visual task pipeline tracking Active, In Progress, Resolved, and Escalated tickets.
- **Administrative Audit Trail:** Immutable audit logging tracking 16 distinct administrative actions with zero sensitive credential exposure.

### 9. User Experience & Design
- **Responsive Layout:** Adaptive desktop sidebars and mobile bottom navigation bars.
- **Dark & Light Modes:** System-aware theme toggle with persistent user preference storage.
- **Multilingual Support (i18n):** Complete localization support for **English**, **Marathi (मराठी)**, and **Hindi (हिंदी)**.

---

## User Roles & Access Control

Role boundaries are strictly validated on the backend via Express middleware functions rather than client-side UI visibility.

```mermaid
flowchart TD
    subgraph Management["Executive Governance Tier"]
        Admin["MAIN_ADMIN<br/>(Full System Config)"]
        Incharge["INCHARGE (HOIDSS)<br/>(Strategic Analytics)"]
        HeadWarden["HEADWARDEN<br/>(Admissions & CSV Operations)"]
    end

    subgraph Operations["Operational Tier"]
        Warden["WARDEN<br/>(Daily Triage & Rooms)"]
        Supervisor["STAFF (Supervisor)<br/>(Department Dispatch)"]
        Staff["STAFF<br/>(Work Execution)"]
        WifiSpecialist["WIFI_INCHARGE<br/>(Network Queue)"]
    end

    subgraph Specialized["Confidential Vault (Special Clearance Only)"]
        AntiRaggingOfficer["Anti-Ragging Committee<br/>(dashboardPermissions: ['ANTI_RAGGING'])"]
        SecurityOfficer["Security Personnel<br/>(dashboardPermissions: ['SECURITY'])"]
    end

    subgraph Resident["Resident Tier"]
        Student["STUDENT<br/>(Filing & Verification)"]
    end

    Admin -.->|Manages| Operations
    Incharge -.->|Audits| Operations
    HeadWarden -.->|Oversees| Warden
    Supervisor -.->|Assigns| Staff
```

| Role Identifier | Description & Primary Responsibilities | Authorized Access Scope |
| :--- | :--- | :--- |
| `STUDENT` | Hostel resident. Files complaints, verifies room assignments, and leaves feedback. | Student Portal (`/student-dashboard`), Ticket Creation, Feedback, Own Profile. |
| `STAFF` | Maintenance technician (electrician, plumber, etc.). Claims and completes jobs. | Staff Workspace (`/staff-dashboard`), Department Queue, Work History. |
| `STAFF` *(Supervisor)* | Department lead technician. Assigns tickets to colleagues and monitors workload. | Staff Workspace + Department Assignment, Colleague Directory. |
| `WARDEN` | Hostel warden. Oversees day-to-day operations, room assignments, and complaints. | Warden Command Center (`/admin-dashboard`), Rooms Map, Staff Directory. |
| `HEADWARDEN` | Senior warden. Governs admissions, CSV imports/exports, and major reallocations. | Warden Command Center + Exclusive CSV Import/Export, Admissions Roster. |
| `INCHARGE` | Hostel Incharge / HOIDSS executive. Oversees hostel health and strategic metrics. | Executive Analytics (`/incharge-dashboard`), Heatmaps, SLA Breaches, Kanban. |
| `MAIN_ADMIN` | System administrator. Configures departments, category mappings, and system roles. | Main Admin Console (`/main-admin`), Audit Logs, Global Feed, System Config. |
| `WIFI_INCHARGE` | Network engineer. Resolves connectivity tickets and manages device access. | Wi-Fi Queue (`/wifi-incharge`), Network Analytics, Bandwidth Monitoring. |
| *Security Officer* | Security personnel. Manages gate register, night checks, and incident logs. | Security Dashboard (`/security-dashboard`) via clearance permission flag. |
| *Anti-Ragging Officer*| Disciplinary committee member. Investigates sensitive harassment reports. | Confidential Vault (`/anti-ragging-dashboard`) via clearance permission flag. |

---

## Hostel Room & Occupancy Configuration

Hostel Hub operates with an **authoritative, verified 77-room inventory**. Legacy assumptions of 90 rooms were audited and removed. The room layout and capacity limits are strictly enforced:

| Floor | Room Numbers | Room Count | Standard Capacity | Floor Max Capacity |
| :---: | :---: | :---: | :---: | :---: |
| **Floor 1** | `101` through `117` | 17 rooms | 2 Students / Room | 34 Residents |
| **Floor 2** | `201` through `217` | 17 rooms | 2 Students / Room | 34 Residents |
| **Floor 3** | `301` through `317` | 17 rooms | 2 Students / Room | 34 Residents |
| **Floor 4** | `401` through `417` | 17 rooms | 2 Students / Room | 34 Residents |
| **Floor 5** | `501` through `509` | 9 rooms | 2 Students / Room | 18 Residents |
| **Total** | **5 Floors** | **77 Rooms** | **2 Students / Room** | **154 Residents** |

- **Registry Immutability:** Room deletion via API (`DELETE /api/rooms/:id`) is permanently disabled with **HTTP 403 Forbidden**.
- **Inventory Validation:** Room creation outside the valid 77-room set is rejected with **HTTP 400 Bad Request**.
- **Capacity Limits:** Atomic database operations reject assignments exceeding 2 students per room, unless over-capacity review is explicitly flagged.

---

## Complaint Lifecycle & Routing Workflow

```mermaid
flowchart TD
    A([Student Files Complaint]) --> B{Category Mapping}
    B -->|Recognized Trade| C[Auto-Route to Department Queue]
    B -->|Unmapped / General| D[Unmapped Queue for Warden Triage]
    D -->|Manual Triage| C
    
    C --> E{Technician Dispatch}
    E -->|Staff Self-Claims| F[Status: In Progress]
    E -->|Supervisor Assigns Staff| F
    
    F --> G[Technician Commences Work]
    G --> H[Technician Posts Resolution Note + Photos]
    H --> I[Status: Resolved]
    
    I --> J{Student Review}
    J -->|Satisfied| K([Status: Closed & Verified])
    J -->|Unsatisfied| L[Reopen Ticket with Required Feedback Evidence]
    L --> M[Urgent Reopened Queue]
    M --> F

    F -.->|SLA Exceeded > 24h/48h/72h| N[Autonomous Escalation Engine]
    N -.->|Escalate Level 1/2/3| O[Warden / Incharge SLA Alert]
```

Detailed routing and assignment mechanics are documented in the [Complaint Lifecycle Guide](docs/COMPLAINT-LIFECYCLE.md).

---

## Real-Time WebSocket Architecture

Hostel Hub uses **Socket.IO** to synchronize client state across browsers without requiring manual refreshes:

```mermaid
sequenceDiagram
    autonumber
    actor Student
    participant API as Express API
    participant Hub as Socket.IO Hub
    actor Staff as Department Staff
    actor Warden

    Staff->>Hub: Connect (JWT Handshake)
    Hub-->>Staff: Join Rooms ("dept:Electrical", "user:<staffId>")
    
    Student->>API: POST /api/complaints (Category: "Electricity")
    API->>Hub: Emit "complaint:created" to "dept:Electrical" & "wardens"
    Hub-->>Staff: Real-time ticket banner in Staff Dashboard
    Hub-->>Warden: Real-time counter badge increment
    
    Staff->>API: POST /api/staff/complaint/:id/claim
    API->>Hub: Emit "complaint:status_change" (Status: "In Progress")
    Hub-->>Student: Live timeline updates to "In Progress"
    
    Staff->>API: POST /api/staff/complaint/:id/complete-work
    API->>Hub: Emit "complaint:status_change" (Status: "Resolved")
    Hub-->>Student: Modal alert prompt to submit satisfaction feedback
```

Detailed room partitioning and event matrices are documented in the [Real-Time Socket.IO Guide](docs/REALTIME.md).

---

## Database Entity Relationships

The system persists 31 MongoDB collections through Mongoose ODM:

```mermaid
erDiagram
    USER ||--o{ COMPLAINT : "files (studentId)"
    USER ||--o{ COMPLAINT : "assigned_to (assignedTo)"
    DEPARTMENT ||--o{ COMPLAINT : "handles (departmentId)"
    DEPARTMENT ||--o{ USER : "supervisor"
    DEPARTMENT ||--o{ USER : "employs (assignedStaff)"
    
    COMPLAINT ||--o{ COMPLAINT_EVENT : "logs (complaintId)"
    COMPLAINT ||--o{ STATUS_EVENT : "embeds (statusHistory)"
    COMPLAINT ||--o{ MEDIA_ITEM : "embeds (media)"
    COMPLAINT ||--o| FEEDBACK_RECORD : "embeds (feedback)"

    ROOM_OCCUPANCY ||--o{ USER : "houses (occupants)"
    STUDENT_ROSTER ||--o{ ROOM_OCCUPANCY : "reserves (rosterReservations)"
    ADMISSION_IMPORT_BATCH ||--o{ STUDENT_ROSTER : "imports"

    USER ||--o{ AUDIT_LOG : "performs (performedBy.id)"
    USER ||--o{ RESIDENT_AUDIT_LOG : "audits (performedBy.id)"

    USER {
        ObjectId _id PK
        string role "STUDENT | STAFF | WARDEN | HEADWARDEN | INCHARGE | MAIN_ADMIN | WIFI_INCHARGE"
        string email
        string password
        string name
        string doorNumber
        string prn
        ObjectId departmentId FK
        boolean isSupervisor
        boolean isActive
    }

    DEPARTMENT {
        ObjectId _id PK
        string name
        string code "PLUMBING | ELECTRICAL | WORKSHOP | CLEANING | WIFI | SECURITY | ANTI_RAGGING"
        ObjectId supervisor FK
        boolean autoAssignIndividual
    }

    COMPLAINT {
        ObjectId _id PK
        string title
        string description
        string category
        ObjectId departmentId FK
        ObjectId studentId FK
        ObjectId assignedTo FK
        string status "Pending | In Progress | Resolved | Reopened"
        string doorNumber
        int escalationLevel
        array media
        object feedback
    }

    ROOM_OCCUPANCY {
        ObjectId _id PK
        string roomNumber "101-509"
        int occupantCount
        array occupants FK
        array rosterReservations FK
        boolean isOverCapacity
    }
```

Detailed model definitions and compound indexes are documented in the [Database Architecture Guide](docs/DATABASE.md).

---

## Technology Stack

### Frontend Architecture
- **Framework:** [React 19](https://react.dev/) (`19.2.4`)
- **Build Tool:** [Vite 8](https://vitejs.dev/) (`8.2.2`) with `@tailwindcss/vite`
- **Routing:** [React Router 7](https://reactrouter.com/) (`7.18.3`)
- **Styling:** [Tailwind CSS v4](https://tailwindcss.com/) (`4.3.3`)
- **UI Components:** [Radix UI](https://www.radix-ui.com/) accessible primitives
- **Icons:** [Lucide React](https://lucide.dev/) (`1.8.0`)
- **Data Fetching:** [TanStack React Query v5](https://tanstack.com/query/latest) (`5.100.10`) & [Axios](https://axios-http.com/) (`1.14.0`)
- **Real-Time Client:** [Socket.IO Client](https://socket.io/) (`4.8.3`)
- **Data Visualizations:** [Recharts](https://recharts.org/) (`2.15.4`)
- **Forms & Validation:** [React Hook Form](https://react-hook-form.com/) (`7.84.0`) & [Zod](https://zod.dev/) (`4.4.3`)
- **Internationalization:** [i18next](https://www.i18next.com/) (`26.5.12`) & `react-i18next` (`17.1.9`)
- **Notifications:** [Sonner](https://sonner.emilkowal.ski/) (`2.0.7`)

### Backend Architecture
- **Runtime:** [Node.js](https://nodejs.org/) (`v20+ LTS` or `v22+`)
- **Web Framework:** [Express 5](https://expressjs.com/) (`5.2.1`)
- **Database ODM:** [Mongoose 9](https://mongoosejs.com/) (`9.9.5`)
- **Real-Time Server:** [Socket.IO](https://socket.io/) (`4.8.3`)
- **Security & Headers:** [Helmet](https://helmetjs.github.io/) (`8.1.0`), [CORS](https://github.com/expressjs/cors) (`2.8.6`), [Express Rate Limit](https://github.com/express-rate-limit/express-rate-limit) (`8.3.2`)
- **Authentication:** [JSON Web Tokens](https://github.com/auth0/node-jsonwebtoken) (`9.0.3`), [bcryptjs](https://github.com/dcodeIO/bcrypt.js) (`3.0.3`), [cookie-parser](https://github.com/expressjs/cookie-parser) (`1.4.7`)
- **Payload Validation:** [Joi](https://joi.dev/) (`18.2.8`)
- **Media Uploads:** [Multer](https://github.com/expressjs/multer) (`2.3.0`) & [file-type](https://github.com/sindresorhus/file-type) (`16.5.4` binary magic-byte detection)
- **Spreadsheet Processing:** [SheetJS / XLSX](https://sheetjs.com/) (`0.18.5`)
- **Email Delivery:** [Nodemailer](https://nodemailer.com/) (`8.0.5`)
- **Structured Logging:** [Winston](https://github.com/winstonjs/winston) (`3.19.0`)

### Database & Storage
- **Primary Database:** [MongoDB](https://www.mongodb.com/) (Local Community Server or MongoDB Atlas Replica Set)
- **File Storage:** Local persistent disk (`backend/uploads/`) with custom authenticated stream middleware.

---

## Directory Structure

```
Hostel-Management-System/
├── backend/
│   ├── config/                      # Database & runtime configuration
│   ├── controllers/                 # Express controllers (business logic)
│   ├── middleware/                  # Request middleware (auth, rateLimit, upload)
│   ├── models/                      # Mongoose data schemas & indexes
│   ├── routes/                      # Express route endpoints
│   ├── services/                    # Business services (routing, escalation, occupancy)
│   ├── uploads/                     # Stored complaint evidence images/videos
│   ├── utils/                       # Disaster recovery & structured logging
│   ├── package.json
│   ├── server.js                    # Express app & Socket.IO server entry point
│   └── socket.js                    # WebSocket rooms & dispatch hub
│
├── frontend-react/
│   ├── src/
│   │   ├── components/              # UI component library (Radix + Tailwind)
│   │   ├── context/                 # Global React contexts (Auth, Socket, Theme)
│   │   ├── i18n/                    # English, Marathi, Hindi translations
│   │   ├── pages/                   # Role-based dashboard interfaces
│   │   ├── services/                # Axios API service clients
│   │   ├── App.jsx                  # Application router & route guards
│   │   └── main.jsx                 # React root entry point
│   ├── package.json
│   └── vite.config.js
│
├── docs/                            # Deep-dive technical documentation
│   ├── ARCHITECTURE.md              # System context, request lifecycle, boundaries
│   ├── AUTHENTICATION.md            # Student OTP & staff password flows
│   ├── COMPLAINT-LIFECYCLE.md       # Auto-routing & escalation mechanics
│   ├── REALTIME.md                  # Socket.IO architecture & room matrices
│   ├── DATABASE.md                  # Schemas, ER diagram, indexes, retention
│   ├── SECURITY.md                  # RBAC, Anti-Ragging isolation, magic bytes
│   └── DEPLOYMENT.md                # Deployment topology, mutex, disaster recovery
│
├── backups/                         # Backup manifests & collection dumps
├── tests/                           # Automated QA & validation suites
├── README.md
└── package.json
```

---

## Local Setup & Installation

Follow these steps to configure and run Hostel Hub in your local development environment on **Windows PowerShell**:

### 1. Prerequisites
- **Node.js:** `v20.x` or `v22.x` LTS ([Download](https://nodejs.org/))
- **MongoDB:** Local MongoDB Community Server running on port `27017` or a MongoDB Atlas URI ([Download](https://www.mongodb.com/try/download/community))
- **Git:** Version control client ([Download](https://git-scm.com/))

### 2. Clone the Repository
```powershell
git clone https://github.com/Antariksh62/Hostel-Management-System.git
cd Hostel-Management-System
```

### 3. Backend Setup
Open a PowerShell terminal for the backend service:

```powershell
cd backend
npm install

# Copy environment template
Copy-Item .env.example .env
```

Open `backend/.env` in your text editor and review the parameters:
- Ensure `MONGO_URI` matches your local MongoDB server (`mongodb://127.0.0.1:27017/hostelDB`).
- Set a secure `JWT_SECRET` string.
- Configure SMTP credentials (`EMAIL_USER`, `EMAIL_PASS`) if testing student OTP delivery.

Start the backend server:
```powershell
npm start
# Server and Socket.IO start listening on http://localhost:5000
```

> **Note:** On startup, the backend automatically seeds the 7 system departments, categories, default admin accounts, and synchronizes the 77-room inventory.

### 4. Frontend Setup
Open a **second** PowerShell terminal for the React frontend:

```powershell
cd frontend-react
npm install

# Copy environment template
Copy-Item .env.example .env
```

Start the Vite development server:
```powershell
npm run dev
# Frontend application launches on http://localhost:5173
```

### 5. Access the Application
Open your web browser and navigate to:
- **Web App:** `http://localhost:5173`
- **Backend API Root:** `http://localhost:5000`

---

## Environment Variables

### Backend Configuration (`backend/.env`)

| Variable Name | Purpose | Example Value | Required? |
| :--- | :--- | :--- | :---: |
| `NODE_ENV` | Application runtime mode (`development` / `production`). | `development` | Yes |
| `PORT` | Local network port for Express and Socket.IO. | `5000` | Yes |
| `MONGO_URI` | MongoDB connection URI. | `mongodb://127.0.0.1:27017/hostelDB` | Yes |
| `JWT_SECRET` | Cryptographic secret for signing JWT access tokens (minimum 32 chars). | `your_super_secret_jwt_key_here` | Yes |
| `ALLOWED_ORIGINS`| Comma-separated list of allowed CORS origins. | `http://localhost:5173` | Yes |
| `CLIENT_URL` | Primary frontend web client URL for Socket.IO handshake. | `http://localhost:5173` | Yes |
| `MAIN_ADMIN_EMAIL` | Initial email address used to bootstrap the Main Admin account. | `admin@example.com` | Yes |
| `MAIN_ADMIN_PASSWORD` | Initial password used to bootstrap the Main Admin account. | `<your_secure_admin_password>` | Yes |
| `UPLOAD_DIR` | Directory path where uploaded complaint photos and videos are stored. | `uploads/` | Yes |
| `EMAIL_USER` | SMTP email account used for sending student login OTP codes. | `notifications@example.com` | Optional |
| `EMAIL_PASS` | SMTP application password for email delivery. | `<your_smtp_app_password>` | Optional |

### Frontend Configuration (`frontend-react/.env`)

| Variable Name | Purpose | Example Value | Required? |
| :--- | :--- | :--- | :---: |
| `VITE_API_BASE_URL` | Base endpoint URL for all REST API requests (includes `/api`). | `http://localhost:5000/api` | Yes |
| `VITE_SOCKET_URL` | Root URL for Socket.IO WebSocket connections. | `http://localhost:5000` | Yes |
| `VITE_BACKEND_URL` | Root URL for serving authenticated static media files. | `http://localhost:5000` | Yes |

---

## API Reference

### Authentication & Identity (`/api/auth`)
| Method | Endpoint | Required Role | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/student/send-otp` | Public | Dispatches a 6-digit OTP to a student institutional email address. |
| `POST` | `/api/auth/student/verify-otp` | Public | Verifies OTP code and returns authenticated session token. |
| `POST` | `/api/auth/login` | Public | Authenticates Staff, Wardens, and Admins via email and password. |
| `POST` | `/api/auth/refresh` | Public | Refreshes expired access tokens using the HTTP-only refresh cookie. |
| `GET` | `/api/auth/me` | Authenticated | Retrieves current authenticated profile and permissions. |

### Complaint Operations (`/api/complaints`)
| Method | Endpoint | Required Role | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/complaints` | `STUDENT` | Submits a new complaint ticket with image/video attachments. |
| `GET` | `/api/complaints/my-complaints` | `STUDENT` | Retrieves complaints filed by the authenticated student. |
| `GET` | `/api/complaints/all` | Elevated / Staff | Lists all complaints with status, date, and category filters. |
| `POST` | `/api/complaints/:id/feedback` | `STUDENT` | Submits satisfaction rating; unsatisfied feedback requires proof. |
| `POST` | `/api/complaints/:id/reopen` | `STUDENT` / Mgmt | Reopens a resolved complaint with a recorded problem explanation. |
| `GET` | `/api/complaints/check-duplicate` | `STUDENT` | Checks for existing active complaints in the same room and category. |

### Department Staff Workspaces (`/api/staff`)
| Method | Endpoint | Required Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/staff/my-jobs` | `STAFF` | Lists active jobs assigned to the authenticated staff member. |
| `GET` | `/api/staff/my-history` | `STAFF` | Lists completed maintenance history for the staff member. |
| `POST` | `/api/staff/complaint/:id/claim` | `STAFF` | Self-claims an unassigned job belonging to the staff's department. |
| `POST` | `/api/staff/complaint/:id/start-work`| `STAFF` | Marks work as physically started (`In Progress`). |
| `POST` | `/api/staff/complaint/:id/complete-work`| `STAFF`| Completes a job with mandatory resolution notes and optional proof photos. |
| `GET` | `/api/staff/complaint/:id/events` | `STAFF` / Mgmt | Retrieves full chronological audit history of a specific ticket. |

### Room & Resident Operations (`/api/residents` & `/api/rooms`)
| Method | Endpoint | Required Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/rooms` | `WARDEN`+ | Lists all 77 rooms with capacity and current occupant details. |
| `POST` | `/api/rooms` | `WARDEN`+ | Allocates a student to a room atomically while checking capacity limits. |
| `DELETE`| `/api/rooms/:id` | Blocked | Disabled. Returns HTTP 403 Forbidden to protect fixed 77-room registry. |
| `GET` | `/api/residents/occupancy` | `WARDEN`+ | Returns floor-by-floor breakdown of all 77 rooms across 5 floors. |
| `GET` | `/api/residents/export` | `HEADWARDEN` | Generates and downloads secure CSV export of current resident roster. |

### Executive & HOIDSS Analytics (`/api/incharge`)
| Method | Endpoint | Required Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/incharge/overview` | `INCHARGE` / `HEADWARDEN` | Institutional KPI summary, active complaint counts, and speed metrics. |
| `GET` | `/api/incharge/room-analytics` | `INCHARGE` / `HEADWARDEN` | 77-room occupancy rates and complaint correlations across rooms. |
| `GET` | `/api/incharge/heatmap` | `INCHARGE` / `HEADWARDEN` | Complaint concentration heatmap across rooms, wings, and floors. |
| `GET` | `/api/incharge/sla-breaches` | `INCHARGE` / `HEADWARDEN` | Overdue complaints exceeding SLA resolution windows. |

### Main Administration & Governance (`/api/admin`)
| Method | Endpoint | Required Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/admin/departments` | `MAIN_ADMIN`+ | Lists all functional departments, supervisors, and auto-routing policies. |
| `PATCH`| `/api/admin/departments/:id` | `MAIN_ADMIN` | Updates department metadata, workload policies, or auto-assign rules. |
| `GET` | `/api/admin/audit-logs` | Management | Retrieves paginated administrative audit logs tracking system actions. |

---

## Security & Compliance

Hostel Hub implements defense-in-depth security controls across the stack:

1. **Authentication Security:** Passwords hashed using `bcryptjs` (salt factor 10). Access tokens generated via `jsonwebtoken` with 2-hour expiration; refresh tokens isolated in HTTP-only cookies (`SameSite=Strict`).
2. **Strict Request Rate Limiting:** Dedicated rate limiters prevent brute-force attacks on login (`5 attempts / 15 mins`), OTP delivery (`3 requests / 10 mins`), and general API routes (`100 requests / 15 mins`).
3. **Binary Magic-Byte Inspection:** Uploaded complaint files are validated at the byte-level via `file-type` to detect and reject disguised executables or spoofed MIME types.
4. **Token-Gated Media Streaming:** Uploaded files in `/uploads` are served through custom middleware ([`protectedMedia.js`](file:///D:/Desktop/Projects/Hostel-Management-System/backend/middleware/protectedMedia.js)) requiring a valid bearer token, preventing public file crawling.
5. **Anti-Ragging Vault Isolation:** Anti-Ragging records are isolated from standard complaint registries and accessible strictly to authorized committee members and senior management.
6. **Immutable Audit Trail:** Administrative actions (`STAFF_CREATED`, `DEPARTMENT_UPDATED`, `COMPLAINT_RESOLVED`, etc.) are written to an append-only `AuditLog` collection. Delete operations on audit logs return HTTP 404.

Detailed security models are documented in the [Security Architecture Guide](docs/SECURITY.md).

---

## Testing & Quality Assurance

Hostel Hub includes automated integration and reconciliation test suites located in `tests/`:

### Available Test Suites
- **`tests/final_release_reconciliation.cjs`**: Complete end-to-end verification suite covering the 77-room inventory, isolated database disaster recovery drill, audit trail completeness, multi-user complaint lifecycle, and Socket.IO delivery.
- **`tests/complete_application_qa_cycle.cjs`**: Application-wide regression test verifying all routes, authorization boundaries, and error handling.
- **`tests/operational_resilience_audit.cjs`**: Concurrency safety, race condition prevention, and schema integrity testing.

### Running Automated Verification
To execute the master release reconciliation suite against a running local instance:

```powershell
cd Hostel-Management-System
node tests/final_release_reconciliation.cjs
```

### Production Build Verification
To verify that the frontend compiles cleanly without errors:

```powershell
cd frontend-react
npm run build
```

---

## Deployment Architecture

The current production deployment topology runs as a single-instance service backed by MongoDB and local persistent media storage:

```mermaid
flowchart LR
    subgraph ClientTier["Client Tier"]
        Browser["User Browser<br/>(React 19 SPA)"]
    end

    subgraph ProxyTier["Edge Proxy"]
        Nginx["Nginx / Cloudflare<br/>- TLS Termination (HTTPS/WSS)<br/>- Static Asset Caching"]
    end

    subgraph AppTier["Application Container (Single Instance)"]
        ExpressApp["Express 5 Web Server (Port 5000)<br/>- In-Flight Submission Mutex<br/>- In-Memory Socket.IO Adapter<br/>- Escalation Cron (5m)<br/>- Retention Worker (24h)"]
    end

    subgraph PersistenceTier["Storage Tier"]
        MongoDB[("MongoDB 7+ (hostelDB)")]
        Disk[("Persistent Volume Mount<br/>(/backend/uploads/)")]
    end

    Browser -->|Port 443| Nginx
    Nginx -->|Port 5000| ExpressApp
    ExpressApp --> MongoDB
    ExpressApp --> Disk
```

Scaling parameters (Redis adapter, Redlock distributed mutex, S3 cloud storage) are detailed in the [Deployment & Operational Guide](docs/DEPLOYMENT.md).

---

## Known Limitations

- **In-Memory Duplicate Lock:** The duplicate complaint submission guard relies on a process-level memory map, which is scoped to a single Node.js instance.
- **Local Filesystem Uploads:** Files are stored on the server's local storage rather than streamed directly to third-party cloud object storage (S3/GCS).
- **Email Delivery:** Student OTP login requires an active, accessible SMTP service. If SMTP credentials are not configured in `.env`, student OTP emails cannot be delivered.

---

## Future Improvements

- **Distributed Locks:** Migrate in-memory submission locks to a Redis-backed distributed lock for clustered horizontal deployments.
- **Cloud Object Storage:** Add optional S3/GCS drivers for complaint photo and video uploads.
- **Web Push Notifications:** Implement browser push notifications via Web Push API for real-time mobile background alerts.

---

## License

This project is licensed under the [MIT License](LICENSE).
