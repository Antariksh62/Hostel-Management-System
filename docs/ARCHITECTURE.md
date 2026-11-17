# Hostel Hub — Technical Architecture Guide

This document provides a comprehensive architectural deep-dive into the design, components, boundaries, and operational lifecycles of the **Hostel Hub (Hostel Management System)**.

---

## Table of Contents

- [1. System Context & High-Level Architecture](#1-system-context--high-level-architecture)
- [2. Component Responsibility Matrix](#2-component-responsibility-matrix)
- [3. Backend Request Lifecycle Flowchart](#3-backend-request-lifecycle-flowchart)
- [4. Data Flow & Subsystem Boundaries](#4-data-flow--subsystem-boundaries)
- [5. Trust Boundaries & Sensitive-Data Isolation](#5-trust-boundaries--sensitive-data-isolation)
- [6. External Dependencies & Infrastructure](#6-external-dependencies--infrastructure)
- [7. Project Glossary](#7-project-glossary)

---

## 1. System Context & High-Level Architecture

Hostel Hub is structured as a decoupled client-server architecture consisting of a **React 19 Single-Page Application (SPA)** client, an **Express 5 Node.js REST and WebSocket API service**, a **MongoDB NoSQL persistence layer**, and a **persistent media storage volume**.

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

## 2. Component Responsibility Matrix

| Architectural Layer | Component / Module | Implementation Path | Core Responsibilities |
| :--- | :--- | :--- | :--- |
| **Frontend UI** | Application Shell & Router | `frontend-react/src/App.jsx` | Renders adaptive sidebar/bottom-bar navigation, provides role-based route guards, and loads view bundles. |
| **Frontend State** | Auth & Socket Providers | `frontend-react/src/context/` | Manages authenticated user session, persistent theme, and real-time WebSocket connection state. |
| **Transport Security** | Helmet & Rate Limiters | `backend/middleware/rateLimiter.js` | Enforces HTTP security headers, limits login/OTP brute-force attempts, and throttles API abuse. |
| **Authentication** | JWT & Multi-Role RBAC | `backend/middleware/auth.js` | Verifies bearer tokens and HTTP-only cookies; enforces strict role gates (`STUDENT`, `STAFF`, `WARDEN`, etc.). |
| **File Validation** | Magic-Byte Inspection | `backend/middleware/upload.js` | Inspects binary file headers via `file-type` to detect disguised executables or invalid media formats. |
| **Media Gatekeeper** | Protected Media Stream | `backend/middleware/protectedMedia.js` | Restricts access to confidential/Anti-Ragging case attachments while streaming authorized files. |
| **Routing Engine** | Workload & Dept Router | `backend/services/workloadRoutingService.js`| Evaluates category mappings, calculates technician load, and routes tickets to departments or review queues. |
| **Escalation Service**| Autonomous SLA Checker | `backend/services/escalationService.js` | Evaluates overdue complaints every 5 minutes and escalates through Levels 1, 2, and 3. |
| **Occupancy Service**| Atomic Room Reservations | `backend/services/roomOccupancyService.js`| Executes concurrency-safe room allocations strictly enforcing the 77-room hostel inventory (max 2/room). |
| **Real-time Server** | Socket.IO Dispatch Hub | `backend/socket.js` | Partitions clients into departmental (`dept:*`) and personal (`user:*`) rooms; dispatches live events. |
| **Persistence** | MongoDB & Mongoose ODM | `backend/models/` | Manages schemas, compound indexes, relational references, and query execution across 31 collections. |

---

## 3. Backend Request Lifecycle Flowchart

The following diagram illustrates how an incoming HTTP request traverses the Express middleware pipeline, authentication gates, validation schemas, business controllers, and data services:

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

## 4. Data Flow & Subsystem Boundaries

Hostel Hub is partitioned into distinct subsystem domains:

1. **Authentication Boundary:** Passwordless OTP exchanges for students communicate externally with SMTP servers. Internal authentication operates via standard bcrypt verification and signed JWT tokens with a 2-hour TTL.
2. **Maintenance Domain:** Contains `Complaint`, `ComplaintCategory`, `Department`, and `ComplaintEvent`. Handles auto-routing, technician workloads, supervisor assignments, and SLA escalations.
3. **Residence & Facility Domain:** Contains `Room`, `RoomOccupancy`, `StudentRoster`, and `ResidentAuditLog`. Governs the immutable 77-room inventory, admission approvals, and room allocation concurrency.
4. **Disciplinary & Security Vault:** Isolated subsystem containing `AntiRaggingCase` and `SecurityIncident`. Bypasses general complaint logs and requires explicit authorization flags.

---

## 5. Trust Boundaries & Sensitive-Data Isolation

```mermaid
flowchart LR
    subgraph PublicZone["Untrusted Public Zone"]
        WebUser["External Browser Client"]
        Attacker["Potential Network Attacker"]
    end

    subgraph DMZ["Application Perimeter (Reverse Proxy / Gateway)"]
        TLS["TLS Termination (HTTPS)"]
        RateGate["Rate Limiters (Login, OTP, General API)"]
    end

    subgraph TrustedApp["Trusted Application Context"]
        AuthLayer["JWT Authenticator & RBAC Engine"]
        AppServices["Business Logic & Workflow Services"]
        
        subgraph Vault["Isolated Confidential Vault"]
            AntiRagging["Anti-Ragging Investigation Records"]
            SecurityLogs["Security Incidents & Gate Logs"]
        end
    end

    subgraph DataZone["Persistence Zone (Isolated Network)"]
        Mongo["MongoDB Instance (authSource=admin)"]
        Disk["Persistent Media Volume (/uploads)"]
    end

    WebUser -->|HTTPS| TLS --> RateGate --> AuthLayer
    Attacker -.->|Blocked by Rate Limits / WAF| RateGate
    
    AuthLayer -->|Standard Clearance| AppServices
    AuthLayer -->|Specialist Clearance Only| Vault

    AppServices --> Mongo
    AppServices --> Disk
    Vault --> Mongo
    Vault --> Disk
```

### Isolation Controls
- **Zero Credential Logging:** The administrative audit logger systematically strips passwords, OTPs, and JWT secrets before writing audit entries.
- **Phone Number Masking:** In the resident directory, phone numbers are masked by default (`******1234`). Revealing numbers requires an explicit click that logs an audit record in `ResidentAuditLog`.
- **Anti-Ragging Isolation:** Anti-Ragging files and incidents are invisible to general wardens and technicians; queries strictly filter by `antiRaggingAccessMiddleware`.

---

## 6. External Dependencies & Infrastructure

- **Node.js Environment:** Version `v20.x` or `v22.x` LTS.
- **MongoDB:** Community Server or Atlas Replica Set (v7.0+). Requires replica set topology if transactions or change streams are used in production.
- **SMTP Gateway:** Any standard RFC-compliant SMTP provider (Gmail SMTP, SendGrid, Amazon SES) for student OTP delivery.
- **Local File System:** Directory path specified by `UPLOAD_DIR` (defaults to `backend/uploads/`). Must support POSIX permissions for reading and writing files.

---

## 7. Project Glossary

| Term | Definition |
| :--- | :--- |
| **HOIDSS** | *Hostel Operations & Institutional Decision Support System* — The executive command center utilized by the Hostel Incharge. |
| **PRN** | *Permanent Registration Number* — Unique student academic identification number (e.g. `f24ce307`) bound to complaints and room records. |
| **Auto-Routing** | The background mechanism that evaluates complaint categories against active department mapping rules to assign tickets automatically. |
| **In-Flight Mutex** | In-memory locking mechanism preventing duplicate rapid submissions of the same issue by the same resident within seconds. |
| **77-Room Inventory** | The authoritative physical room configuration of the hostel spanning 5 floors (101–509) with a fixed maximum capacity of 2 students per room. |
| **Roster Reservation** | A temporary allocation slot reserved for an admitted student before their official registration and room occupancy conversion. |
| **Magic Bytes** | Leading binary byte sequences in file headers inspected to verify file format regardless of file extension or HTTP MIME headers. |

