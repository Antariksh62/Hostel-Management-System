# Hostel Hub — Deployment Architecture & Operational Guide

This document describes the current production deployment topology, single-instance operational assumptions, scaling paths for clustered infrastructure, and disaster recovery procedures in **Hostel Hub**.

---

## Table of Contents

- [1. Current Deployment Architecture](#1-current-deployment-architecture)
- [2. Single-Instance Operational Assumptions & Concurrency](#2-single-instance-operational-assumptions--concurrency)
- [3. Clustered / Multi-Instance Horizontal Scaling Path](#3-clustered--multi-instance-horizontal-scaling-path)
- [4. Environment Variables & Secret Hygiene](#4-environment-variables--secret-hygiene)
- [5. Disaster Recovery, Backups & Restoration Drills](#5-disaster-recovery-backups--restoration-drills)
- [6. Verified 77-Room Operational Ground Truth](#6-verified-77-room-operational-ground-truth)

---

## 1. Current Deployment Architecture

Hostel Hub operates as a production-ready single-service Node.js container or VM deployment backed by MongoDB and local persistent disk storage:

```mermaid
flowchart TD
    subgraph ClientTier["Client Tier (Browsers & Mobile Devices)"]
        UserBrowser["Web Browser (React 19 SPA)"]
    end

    subgraph EdgeTier["Reverse Proxy / Edge Gateway (Nginx / Cloudflare)"]
        Nginx["Nginx Reverse Proxy<br/>- TLS Termination (HTTPS / WSS)<br/>- Static Asset Caching<br/>- Gzip Compression"]
    end

    subgraph AppTier["Application Tier (Single Node.js Process)"]
        ViteBuild["Frontend Production Bundle<br/>(frontend-react/dist/)"]
        ExpressApp["Express 5 Web Server (Port 5000)<br/>- REST API Endpoints<br/>- Rate Limiters & Security Headers<br/>- Business Logic Controllers"]
        SocketServer["Socket.IO Server<br/>(In-Memory Pub/Sub Adapter)"]
        InFlightMutex["In-Flight Submission Mutex<br/>(In-Memory Map)"]
        EscalationWorker["Escalation Engine (5m Cron)"]
        RetentionWorker["Retention Prune Worker (24h Cron)"]
    end

    subgraph DataTier["Data Persistence Tier"]
        MongoDB[("MongoDB 7+ (hostelDB)<br/>- WiredTiger Storage Engine<br/>- 31 Collections & Compound Indexes")]
        MediaDisk[("Persistent Media Storage Volume<br/>(backend/uploads/<br/>UUIDv4-named files)")]
    end

    UserBrowser -->|HTTPS / WSS (Port 443)| Nginx
    Nginx -->|Proxy Static Assets| ViteBuild
    Nginx -->|Proxy API Requests| ExpressApp
    Nginx -->|Proxy WebSocket Upgrades| SocketServer

    ExpressApp --> InFlightMutex
    ExpressApp --> EscalationWorker
    ExpressApp --> RetentionWorker
    ExpressApp --> SocketServer

    ExpressApp -->|Mongoose Connection Pool (10-50)| MongoDB
    ExpressApp -->|Read / Write Media| MediaDisk
```

---

## 2. Single-Instance Operational Assumptions & Concurrency

The system is configured and tested under a **strict single-instance Node.js architecture**. The following operational rules apply:

> [!IMPORTANT]
> **Enforce Single Instance in Production Orchestration:**
> Container orchestrators (Docker Compose, Kubernetes, AWS ECS) must configure `replicas: 1` and disable horizontal autoscaling (HPA).
> Running multiple instances without distributed coordination will cause duplicate background escalations, duplicate notifications, and partitioned Socket.IO room messaging.

1. **In-Memory Submission Mutex:**
   - Rapid double-submission of identical complaints by the same resident is guarded by `inFlightSubmissions` (a JavaScript `Map` inside [`complaintController.js`](file:///D:/Desktop/Projects/Hostel-Management-System/backend/controllers/complaintController.js)).
   - This in-memory lock is thread-safe and non-blocking for a single Node.js process.
2. **In-Memory Job Mutex:**
   - The escalation evaluation worker utilizes an in-process boolean lock (`isEvaluating`). Overlapping evaluation ticks are rejected with `CONCURRENT_EXECUTION_BLOCKED`.
3. **In-Memory Socket.IO Adapter:**
   - The Socket.IO server uses default in-memory room storage. Broadcasts reach all clients connected to this specific Node.js process.
4. **Local Filesystem Media:**
   - Media attachments are written to `backend/uploads/` via Multer. Uploaded files must be mapped to a persistent volume (e.g. host directory mount or Kubernetes PVC) to prevent data loss across container redeployments.
5. **MongoDB Replica Set Prerequisite for Transactions:**
   - Multi-document atomic transactions between `Complaint`, `ComplaintEvent`, and `Incident` records require MongoDB deployed as a **Replica Set** (`rs.initiate()`) or MongoDB Atlas. On standalone single-node mongod instances, the backend gracefully falls back to sequential document writes.

---

## 3. Clustered / Multi-Instance Horizontal Scaling Path

If the system is scaled horizontally across multiple Node.js instances behind a load balancer, the following components require transition:

```mermaid
flowchart TD
    subgraph Clients["Load Balanced Clients"]
        Client1["Client A"]
        Client2["Client B"]
    end

    subgraph LoadBalancer["Load Balancer (AWS ALB / Nginx)"]
        ALB["Load Balancer with Sticky Sessions (Cookie-Based)"]
    end

    subgraph ClusteredApp["Clustered Node.js Instances"]
        Instance1["Instance 1 (Port 5001)<br/>Express + Socket.IO"]
        Instance2["Instance 2 (Port 5002)<br/>Express + Socket.IO"]
    end

    subgraph DistributedState["Distributed Infrastructure (Required for Scaling)"]
        RedisPubSub[("Redis Cluster / Valkey<br/>- @socket.io/redis-adapter<br/>- Distributed Redlock Mutex")]
        S3Storage[("S3-Compatible Cloud Storage<br/>(AWS S3 / Cloudflare R2 / MinIO)<br/>Replaces local uploads/ disk")]
        MongoReplica[("MongoDB Replica Set<br/>(High Availability Primary + Secondaries)")]
    end

    Client1 --> ALB
    Client2 --> ALB
    ALB --> Instance1
    ALB --> Instance2

    Instance1 <-->|WebSocket Broadcasts| RedisPubSub
    Instance2 <-->|WebSocket Broadcasts| RedisPubSub
    Instance1 <-->|Distributed Locks| RedisPubSub
    Instance2 <-->|Distributed Locks| RedisPubSub

    Instance1 -->|Stream Media Uploads| S3Storage
    Instance2 -->|Stream Media Uploads| S3Storage

    Instance1 -->|Mongoose Pool| MongoReplica
    Instance2 -->|Mongoose Pool| MongoReplica
```

---

## 4. Environment Variables & Secret Hygiene

- **Separation of Concerns:** Keep production `.env` files outside version control. Use `.env.example` templates as schemas.
- **Distinct JWT Secrets:**
  - `JWT_SECRET`: Used solely for short-lived access tokens (15-minute lifespan). Must be a cryptographically strong 64-character hexadecimal string.
  - `JWT_REFRESH_SECRET`: Used solely for refresh tokens (7-day lifespan). Must be cryptographically generated and **strictly distinct from `JWT_SECRET`** to prevent token substitution attacks.
- **CORS Allowed Origins:** Explicitly enumerate production web domains (e.g. `ALLOWED_ORIGINS=https://hostel.pict.edu`). Never use wildcards (`*`) with credentials enabled.

---

## 5. Disaster Recovery, Backups & Restoration Drills

Hostel Hub includes a disaster recovery subsystem ([`backend/utils/backupRestore.js`](file:///D:/Desktop/Projects/Hostel-Management-System/backend/utils/backupRestore.js)):

### Backup Architecture (`performBackup`)
1. Dumps all 31 MongoDB collections to JSON documents.
2. Copies all uploaded media files to the backup archive.
3. Computes cryptographic **SHA-256 hashes** for each media file.
4. Generates a signed `manifest.json` containing collection document counts and file checksums.

### Isolated Disaster Recovery Drill (`performRestore`)
1. Connects to an isolated drill database (`hostelDB_backup_drill_test`).
2. **Safety Guard:** Rejects restoring to the primary database (`hostelDB`) without explicit confirmation flags.
3. Restores all collections and verifies document count parity.
4. Verifies restored media files on disk match manifest SHA-256 checksums.
5. Audits database complaint records to confirm zero broken media references.

---

## 6. Verified 77-Room Operational Ground Truth

Hostel Hub operates with an **authoritative 77-room hostel inventory**:

- Floor 1: `101`–`117` (17 rooms)
- Floor 2: `201`–`217` (17 rooms)
- Floor 3: `301`–`317` (17 rooms)
- Floor 4: `401`–`417` (17 rooms)
- Floor 5: `501`–`509` (9 rooms)
- Total: **77 rooms**, 2 students/room standard capacity (154 theoretical max residents).

Room deletions are disabled with **HTTP 403 Forbidden** in production to prevent registry corruption.

---

## 7. Pre-Deployment Verification Checklist

Before releasing Hostel Hub into a live collegiate pilot, execute this verification checklist:

- [ ] **Node.js Runtime**: Node.js v20+ LTS installed.
- [ ] **Express Version**: Express 5.2.1 verified with zero route registration or middleware errors.
- [ ] **Replica Set**: MongoDB initialized as a Replica Set (`rs.status().ok === 1`) for multi-document ACID transactions.
- [ ] **Secret Isolation**: `JWT_SECRET` and `JWT_REFRESH_SECRET` are distinct, cryptographically random 64-char strings.
- [ ] **Single Instance Constraint**: Orchestration configured with `replicas: 1`; autoscaling disabled.
- [ ] **Persistent Upload Disk**: `/backend/uploads/` mounted to persistent storage with write permissions.
- [ ] **Reverse Proxy Timeouts**: Nginx configured with `proxy_read_timeout 300s` and WebSocket upgrade headers.
- [ ] **77-Room Confirmation**: Floor inventory confirmed across Ground through 5th floor (77 rooms total).
- [ ] **Disaster Recovery**: Automated daily backup cron configured with SHA-256 media validation.

