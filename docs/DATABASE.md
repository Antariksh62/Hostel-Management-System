# Hostel Hub — Database Architecture & Entity Relationships

This document outlines the MongoDB schema designs, collections, relational references, embedded documents, compound indexes, and data retention policies implemented in **Hostel Hub**.

---

## Table of Contents

- [1. Overview](#1-overview)
- [2. Master Entity-Relationship Diagram](#2-master-entity-relationship-diagram)
- [3. Core Collection Schemas](#3-core-collection-schemas)
  - [3.1 User & Personas](#31-user--personas)
  - [3.2 Department & Policies](#32-department--policies)
  - [3.3 Complaint & Lifecycle Tracking](#33-complaint--lifecycle-tracking)
  - [3.4 ComplaintEvent](#34-complaintevent)
  - [3.5 Room & RoomOccupancy](#35-room--roomoccupancy)
  - [3.6 StudentRoster & Admission Batches](#36-studentroster--admission-batches)
  - [3.7 AuditLog & ResidentAuditLog](#37-auditlog--residentauditlog)
  - [3.8 AntiRaggingCase & SecurityIncident](#38-antiraggingcase--securityincident)
- [4. Indexing Strategy & Performance](#4-indexing-strategy--performance)
- [5. Automated Data Retention Policy](#5-automated-data-retention-policy)

---

## 1. Overview

Hostel Hub utilizes **MongoDB** via the **Mongoose 9 ODM**. The data model balances normalization (relational references between users, complaints, and departments) with embedding (status histories, media arrays, and workload policies) to optimize query performance and ensure atomic operational updates.

---

## 2. Master Entity-Relationship Diagram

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
    
    USER ||--o{ ANTI_RAGGING_CASE : "creates / investigates"
    USER ||--o{ SECURITY_INCIDENT : "reports / logs"

    USER {
        ObjectId _id PK
        string role "STUDENT | STAFF | WARDEN | HEADWARDEN | INCHARGE | MAIN_ADMIN | WIFI_INCHARGE"
        string email
        string password
        string name
        string fullName
        string prn
        string rollNumber
        string doorNumber
        string staffRole
        boolean isSupervisor
        ObjectId departmentId FK
        array authorizedDepartments FK
        array dashboardPermissions
        boolean isActive
    }

    DEPARTMENT {
        ObjectId _id PK
        string name
        string code "PLUMBING | ELECTRICAL | WORKSHOP | CLEANING | WIFI | SECURITY | ANTI_RAGGING"
        string template
        ObjectId supervisor FK
        array assignedStaff FK
        object workloadPolicy
        object escalationPolicy
        boolean isActive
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
        string lifecycleState
        string doorNumber
        int escalationLevel
        string resolutionNote
        date resolvedAt
        date workStartedAt
        boolean isConfidential
        boolean isAntiRagging
        boolean isSecurity
    }

    COMPLAINT_EVENT {
        ObjectId _id PK
        ObjectId complaintId FK
        string eventType
        object actor
        object previousState
        object newState
        string note
        date timestamp
    }

    ROOM_OCCUPANCY {
        ObjectId _id PK
        string roomNumber "101-509"
        int occupantCount
        array occupants FK
        array rosterReservations FK
        boolean isOverCapacity
        date updatedAt
    }

    STUDENT_ROSTER {
        ObjectId _id PK
        string prn
        string email
        string fullName
        string doorNumber
        string admissionStatus "PENDING | APPROVED | REJECTED"
        string registrationStatus "UNREGISTERED | REGISTERED"
        ObjectId importBatchId FK
    }

    AUDIT_LOG {
        ObjectId _id PK
        string action
        object performedBy
        object target
        object details
        string ipAddress
        date timestamp
    }
```

---

## 3. Core Collection Schemas

### 3.1 User & Personas (`User.js`)
Stores authentication credentials, persona roles, institutional PRN identifiers, assigned room numbers, and department associations:
- **Discriminators / Sub-schemas:** Differentiates `STUDENT`, `STAFF`, `WARDEN`, `HEADWARDEN`, `INCHARGE`, `MAIN_ADMIN`, and `WIFI_INCHARGE`.
- **Compound Indexes:** `{ email: 1, role: 1 }` (unique), `{ prn: 1 }` (sparse unique), `{ doorNumber: 1 }`.

### 3.2 Department & Policies (`Department.js`)
Configures functional maintenance trades and operational dispatch rules:
- **Embedded `workloadPolicy`:** Contains `maxActiveJobsPerEmployee` (default: 10), `weightPending` (1), `weightOverdue` (2), `balancingStrategy` (`LEAST_ACTIVE_LOAD`).
- **Embedded `escalationPolicy`:** Stores deadlines in minutes (`ackDeadlineMinutes`, `startDeadlineMinutes`, `resolveDeadlineMinutes`).

### 3.3 Complaint & Lifecycle Tracking (`Complaint.js`)
The central entity for hostel problem management:
- **Embedded `statusHistory`:** Chronological status event array tracking status, timestamp, note, and actor ID.
- **Embedded `media`:** Array of `{ url: string, type: 'image' | 'video' }`.
- **Embedded `feedback`:** Stores `{ isSatisfied: boolean, text: string, submittedAt: Date, media: [] }`.

### 3.4 ComplaintEvent (`ComplaintEvent.js`)
An append-only audit ledger tracking granular workflow events:
- **Event Types:** `SUBMITTED`, `ROUTED`, `ASSIGNED`, `REASSIGNED`, `ACKNOWLEDGED`, `WORK_STARTED`, `NOTE_ADDED`, `ESCALATED`, `WORK_COMPLETED`, `REOPENED`, `CLOSED`.
- **Immutability:** Records are never updated or deleted; each transition creates a new immutable event.

### 3.5 Room & RoomOccupancy (`RoomOccupancy.js` & `Room.js`)
Enforces the physical **77-room inventory**:
- **77-Room Boundary:** Rooms strictly within 101–117, 201–217, 301–317, 401–417, 501–509.
- **Capacity Limits:** Standard max capacity is 2 students per room. Over-capacity conditions trigger `isOverCapacity: true` for administrative review.

### 3.6 StudentRoster & Admission Batches (`StudentRoster.js`)
Pre-registration eligibility ledger:
- **Atomic Reservation:** Approved roster applicants reserve a room slot in `RoomOccupancy.rosterReservations` without creating a full student account.
- **Registration Conversion:** Converts roster reservation directly to resident occupant upon first login.

### 3.7 AuditLog & ResidentAuditLog (`AuditLog.js` & `ResidentAuditLog.js`)
General system and privacy audit records:
- **Zero Sensitive Data:** Automatically strips password hashes, OTPs, and JWT secrets.
- **Privacy Audit:** Tracks when wardens reveal masked resident phone numbers.

### 3.8 AntiRaggingCase & SecurityIncident (`AntiRaggingCase.js` & `SecurityIncident.js`)
Confidential disciplinary and security investigation records completely isolated from standard complaint listings.

---

## 4. Indexing Strategy & Performance

The database schemas define indexes to ensure optimal read and write throughput:

| Collection | Indexed Fields | Purpose |
| :--- | :--- | :--- |
| `complaints` | `{ status: 1, departmentId: 1 }` | Fast department queue filtering. |
| `complaints` | `{ studentId: 1, createdAt: -1 }` | Fast retrieval of student's filed complaints. |
| `complaints` | `{ doorNumber: 1, category: 1 }` | Duplicate issue detection in the same room. |
| `complaint_events` | `{ complaintId: 1, timestamp: 1 }` | Chronological timeline sorting. |
| `room_occupancies` | `{ roomNumber: 1 }` (unique) | Fast lookup and atomic allocation locks. |
| `users` | `{ email: 1 }` (unique) | Authentication queries. |
| `users` | `{ prn: 1 }` (sparse unique) | Student PRN lookups. |
| `audit_logs` | `{ action: 1, timestamp: -1 }` | Administrative audit log pagination. |

---

## 5. Automated Data Retention Policy

To comply with institutional record-keeping and data cleanliness requirements:

- **6-Month Automated Cleanup:** A recurring daily background cron job ([`backend/controllers/complaintController.js`](file:///D:/Desktop/Projects/Hostel-Management-System/backend/controllers/complaintController.js)) identifies complaints marked `Resolved` or `Closed` whose `resolvedAt` timestamp exceeds **180 days** (6 months).
- **Audit Preservation:** While expired complaint records are pruned, high-level administrative audit entries in `AuditLog` are permanently retained.
- **Manual Deletion Guard:** User attempts to delete active complaint tickets via REST endpoints are blocked with **HTTP 403 Forbidden** to preserve data integrity.

