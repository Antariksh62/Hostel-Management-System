# Hostel Hub — Complaint Lifecycle & Department Routing Architecture

This document details the automated complaint routing engine, technician assignment mechanics, resolution tracking, reopening workflows, and autonomous escalation systems implemented in **Hostel Hub**.

---

## Table of Contents

- [1. Overview](#1-overview)
- [2. End-to-End Complaint Lifecycle Flowchart](#2-end-to-end-complaint-lifecycle-flowchart)
- [3. Department Routing Architecture](#3-department-routing-architecture)
- [4. Mapped vs. Unmapped Categories & Management Review Queue](#4-mapped-vs-unmapped-categories--management-review-queue)
- [5. Individual Staff Dispatch: Self-Claim vs. Supervisor Assignment](#5-individual-staff-dispatch-self-claim-vs-supervisor-assignment)
- [6. Work Progression, Notes & Evidence Upload](#6-work-progression-notes--evidence-upload)
- [7. Student Verification, Reopening & Feedback Loop](#7-student-verification-reopening--feedback-loop)
- [8. Autonomous SLA Escalation Engine](#8-autonomous-sla-escalation-engine)

---

## 1. Overview

Hostel maintenance systems often fail because tickets are either routed to a generic inbox or assigned to overwhelmed technicians without load balancing. 

Hostel Hub solves this by decoupling **Category-to-Department Routing** from **Individual Staff Assignment**:

1. **Phase 1 (System Routing):** An automated background routing engine maps incoming complaints to functional departments (`PLUMBING`, `ELECTRICAL`, `WORKSHOP`, `CLEANING`, `WIFI`, `SECURITY`, `ANTI_RAGGING`) based on category rules configured by the Main Admin.
2. **Phase 2 (Department Dispatch):** Once inside a department queue, tickets are either self-claimed by available technicians or assigned directly by designated Department Supervisors based on current workload.

---

## 2. End-to-End Complaint Lifecycle Flowchart

```mermaid
flowchart TD
    Start([Student Files Complaint]) --> ValidateInput{Payload & Files Valid?}
    ValidateInput -->|Invalid| ReturnError[HTTP 400 Bad Request]
    ValidateInput -->|Valid| DupeCheck{Duplicate Issue in Same Room?}

    DupeCheck -->|Active Duplicate Exists| WarnDupe[Return Warning / Existing Ticket]
    DupeCheck -->|No Duplicate| InFlightLock[Acquire In-Flight Submission Lock]

    InFlightLock --> SaveInitial[(Save Complaint to DB<br/>Status: Pending)]
    SaveInitial --> RouteEngine[Invoke Workload Routing Service]

    RouteEngine --> CatMapped{Category Mapped to Active Dept?}
    
    CatMapped -->|Unmapped / Unknown| ReviewQueue[Route to Management Review Queue<br/>departmentId: null]
    ReviewQueue --> WardenTriage[Warden / Admin Manual Review]
    WardenTriage --> AssignDept[Manually Assign to Department]

    CatMapped -->|Mapped Successfully| AssignDeptAuto[Assign departmentId<br/>Emit complaint:created to dept room]

    AssignDept --> DeptQueue[Active Department Work Queue]
    AssignDeptAuto --> DeptQueue

    DeptQueue --> DispatchMode{Dispatch Mechanism}
    DispatchMode -->|Technician Self-Claims| ClaimJob[POST /api/staff/complaint/:id/claim]
    DispatchMode -->|Supervisor Assigns Staff| SupervisorJob[POST /api/departments/:id/assign-staff]

    ClaimJob --> AssignedState[Status: In Progress<br/>assignedTo: staffId]
    SupervisorJob --> AssignedState

    AssignedState --> Commenced[Staff Commences Work<br/>workStartedAt timestamp recorded]
    Commenced --> WorkNotes[Staff Records Progress Notes / Photos]
    WorkNotes --> CompleteWork[Staff Completes Work<br/>Records Mandatory Resolution Note]

    CompleteWork --> ResolvedState[Status: Resolved<br/>lifecycleState: AWAITING_CONFIRMATION]
    ResolvedState --> NotifyStudent[Socket.IO Broadcasts to Student]

    NotifyStudent --> StudentReview{Student Verifies Fix}
    
    StudentReview -->|Satisfied| SubmitRating[POST /api/complaints/:id/feedback<br/>Rating 1-5 & Optional Comment]
    SubmitRating --> ClosedState([Status: Closed & Verified])

    StudentReview -->|Unsatisfied| ReopenTicket[POST /api/complaints/:id/reopen<br/>Mandatory Reason Provided]
    ReopenTicket --> PriorityQueue[Status: Reopened<br/>High-Priority Queue Alert]
    PriorityQueue --> Commenced

    AssignedState -.->|Overdue > 24h / 48h / 72h| EscalationCron[Autonomous Escalation Engine]
    EscalationCron -.->|Escalate Level 1/2/3| AlertMgmt[Warden & Incharge High-Priority Alert]
```

---

## 3. Department Routing Architecture

```mermaid
flowchart TD
    subgraph Config["Administrative Governance (Main Admin)"]
        AdminUser["Main Admin User"]
        DeptConfig["Configure Departments<br/>(Name, Code, Supervisor)"]
        CatConfig["Map Categories to Departments<br/>(Electricity -> Electrical, Leaks -> Plumbing)"]
        AdminUser --> DeptConfig
        AdminUser --> CatConfig
    end

    subgraph Filing["Resident Intake"]
        StudentUser["Hostel Resident"]
        SubmitTicket["Submit Complaint<br/>Category: 'Electricity', Room: '101'"]
        StudentUser --> SubmitTicket
    end

    subgraph Engine["Autonomous Routing Service (backend/services/workloadRoutingService.js)"]
        SubmitTicket --> ResolveCat[Evaluate Category Rules]
        ResolveCat --> MatchDept[(Query Matching Department)]
        MatchDept --> AutoAssign{Department Found?}
    end

    subgraph Operations["Department Queue & Execution"]
        AutoAssign -->|Yes| DeptBucket["Electrical Department Queue<br/>(Room: dept:Electrical)"]
        AutoAssign -->|No| UnmappedBucket["Management Review Queue<br/>(Alerts Wardens & Incharge)"]

        DeptBucket --> Supervisor["Department Supervisor"]
        DeptBucket --> StaffA["Electrician A (Load: 2)"]
        DeptBucket --> StaffB["Electrician B (Load: 5)"]

        Supervisor -->|Delegates Task| StaffA
        StaffA -->|Self-Claims Ticket| StaffA
    end

    subgraph Oversight["Management Oversight"]
        WardenView["Warden Monitor"]
        InchargeView["HOIDSS Executive Dashboard"]
        DeptBucket -.-> WardenView
        DeptBucket -.-> InchargeView
    end
```

---

## 4. Mapped vs. Unmapped Categories & Management Review Queue

When a student files an issue:

1. **Mapped Category:** If the category string matches an active department code (`PLUMBING`, `ELECTRICAL`, `WORKSHOP`, `CLEANING`, `WIFI`, `SECURITY`, `ANTI_RAGGING`), the ticket is immediately tagged with `departmentId: department._id`. A Socket.IO alert is dispatched to `dept:<departmentId>`.
2. **Unmapped Category:** If an unmapped or unrecognized category is submitted, the ticket is not discarded. Instead:
   - `complaint.departmentId` is set to `null`.
   - `complaint.lifecycleState` is marked as `SUBMITTED`.
   - An entry is logged in `ComplaintEvent` noting: `"No configured department mapping. Placed in Management Review Queue."`.
   - A `broadcastNotification` alert is pushed to all users with roles `["WARDEN", "HEADWARDEN", "INCHARGE", "MAIN_ADMIN"]`.
   - Wardens can manually route the ticket to a department from the Warden Command Center.

---

## 5. Individual Staff Dispatch: Self-Claim vs. Supervisor Assignment

Once a ticket enters a department queue, two assignment workflows are supported:

### 1. Technician Self-Claim (`POST /api/staff/complaint/:id/claim`)
- Any active technician belonging to the assigned department can claim an unassigned ticket.
- Backend verifies `authorizedDeptIds.includes(complaint.departmentId)`.
- Updates `complaint.assignedTo = req.user.id`, sets `status = "In Progress"`, and logs an event in `ComplaintEvent`.

### 2. Supervisor Direct Assignment (`POST /api/staff/complaint/:id/assign`)
- A designated Department Supervisor (`isSupervisor: true`) or Warden can assign tickets to specific technicians.
- Calculates target technician workload using the formula:
  $$\text{Workload} = (\text{Pending} \times 1) + (\text{Active} \times 1) + (\text{Overdue} \times 2) + \text{InFlightReservations}$$
- Rebalances tasks if a technician is on leave or overloaded.

---

## 6. Work Progression, Notes & Evidence Upload

Technicians record progress through distinct lifecycle milestones:

1. **Work Commencement (`POST /api/staff/complaint/:id/start-work`):** Records `workStartedAt` timestamp, transitions `lifecycleState = "IN_PROGRESS"`, and pushes updates to the student's live timeline.
2. **Progress Notes (`POST /api/staff/complaint/:id/note`):** Technicians can log intermediate notes (e.g., *"Waiting for replacement valve from central warehouse"*).
3. **Work Completion (`POST /api/staff/complaint/:id/complete-work`):** Requires a mandatory `resolutionNote` describing the repairs performed, along with optional completion photos (`afterPhotos`). Transitions status to `Resolved` and notifies the resident.

---

## 7. Student Verification, Reopening & Feedback Loop

Once work is marked `Resolved`, residents verify the repair:

```mermaid
flowchart TD
    ResolvedNode([Status: Resolved]) --> StudentPrompt{Resident Tests Repair}

    StudentPrompt -->|Satisfied| HappyFlow[Resident Submits Feedback<br/>POST /api/complaints/:id/feedback]
    HappyFlow --> RateStars[Star Rating: 1 to 5]
    HappyFlow --> OptionalComments[Optional Positive Comment]
    HappyFlow --> ClosedNode([Status: Closed & Verified])

    StudentPrompt -->|Unsatisfied| ReopenFlow[Resident Reopens Ticket<br/>POST /api/complaints/:id/reopen]
    ReopenFlow --> ReasonField[Mandatory Reopen Reason]
    ReopenFlow --> EvidenceAttach[Optional / Mandatory Photo Proof]
    ReopenFlow --> PriorityState[Status: Reopened<br/>High-Priority Queue]
    PriorityState --> NotifySupervisor[Socket.IO Alerts Supervisor & Technician]
    NotifySupervisor --> RevisitRepair[Technician Re-inspects Room]
    RevisitRepair --> ResolvedNode
```

---

## Paginated complaint reads

`GET /api/complaints/my-complaints`, `GET /api/complaints/all` and `GET /api/complaints/wifi/queue` return a `snapshotAt` timestamp when called with `page`. The Main Admin monitoring feed at `GET /api/admin/monitoring/feed` also returns this timestamp. To keep newly submitted complaints from shifting the next page, carry that timestamp into subsequent requests as `snapshotAt` and retain the same filters and page size. The Main Admin browser keeps the cutoff on Previous and Next and starts a fresh traversal when the operator changes a filter or selects Refresh Feed. The Wi-Fi browser uses the queue’s unpaged response. The paged sort uses creation time and complaint ID. Each request evaluates current filters and access, so changes to permissions, assignments or other filter fields can still change the eligible set.

The resident directory at `GET /api/residents` uses the same creation cutoff and returns it at `pagination.snapshotAt`. The directory keeps it on Previous and Next and resets it when the search or a filter changes. Resident ID breaks ties in the selected sort field. Legacy resident records without a creation timestamp remain eligible.

Department complaint analytics returns `drilldown.snapshotAt` when a department is selected. Its chart, KPI totals and drilldown apply the same viewer scope and date bounds. The drilldown uses the same cutoff on Previous and Next and starts a new traversal when the department, work mode or date range changes. Open Only excludes archived complaints and terminal lifecycle states.

## 8. Autonomous SLA Escalation Engine

Hostel Hub includes an autonomous background escalation service ([`backend/services/escalationService.js`](file:///D:/Desktop/Projects/Hostel-Management-System/backend/services/escalationService.js)) running on a **5-minute recurring schedule**:

| Escalation Tier | SLA Threshold | Trigger Condition | Automated System Actions |
| :---: | :---: | :--- | :--- |
| **Level 0** | Within SLA | Complaint active $\le 24$ hours. | Standard technician queue view. |
| **Level 1** | Warning SLA | Active $> 24$ hours without resolution. | Flags ticket with amber badge; dispatches reminder notification to assigned technician and supervisor. |
| **Level 2** | Urgent SLA | Active $> 48$ hours without resolution. | Flags ticket with red urgent badge; elevates to Warden Command Center dashboard with priority ranking. |
| **Level 3** | Critical SLA | Active $> 72$ hours or repeatedly reopened. | Triggers executive escalation to Hostel Incharge / HOIDSS; logs breach in `EscalationEvent` collection. |

