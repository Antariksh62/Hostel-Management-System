# Hostel Hub — Security & Confidentiality Architecture

This document describes the security controls, access control enforcement, confidential case isolation, binary file inspection, and audit trail implementations in **Hostel Hub**.

---

## Table of Contents

- [1. Security Principles](#1-security-principles)
- [2. Role-Based Access Control (RBAC) Hierarchy & Matrix](#2-role-based-access-control-rbac-hierarchy--matrix)
- [3. Anti-Ragging Confidentiality Architecture](#3-anti-ragging-confidentiality-architecture)
- [4. Media Upload & Binary Magic-Byte Inspection Flowchart](#4-media-upload--binary-magic-byte-inspection-flowchart)
- [5. Token-Gated Media Streaming Gatekeeper](#5-token-gated-media-streaming-gatekeeper)
- [6. Administrative Audit Trail & Privacy Safeguards](#6-administrative-audit-trail--privacy-safeguards)

---

## 1. Security Principles

Hostel Hub is architected around the following core security principles:

1. **Defense-in-Depth:** Security is enforced at network perimeter (Helmet/CORS), application transport (Rate Limiters), routing (JWT & RBAC middleware), file system (Magic Bytes & UUIDs), and database levels (Compound unique constraints).
2. **Principle of Least Privilege:** Users receive strictly the permissions necessary for their duties. Maintenance staff cannot view resident grades/PRNs; wardens cannot view confidential Anti-Ragging case files without explicit clearance.
3. **Data Immutability:** Audit logs and complaint event histories are append-only. No REST APIs exist to delete historical audit records.
4. **Binary Validation:** Files are validated at the raw byte header level, preventing MIME-type spoofing or disguised malware uploads.

---

## 2. Role-Based Access Control (RBAC) Hierarchy & Matrix

Access is enforced on the backend via Express middleware functions rather than client-side UI visibility.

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

### Granular Permission Matrix

| Operational Domain | `STUDENT` | `STAFF` | `STAFF (Supervisor)` | `WARDEN` | `HEADWARDEN` | `INCHARGE` | `MAIN_ADMIN` | Anti-Ragging Officer |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **File Complaints** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **View Own Filed Complaints** | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Claim / Start / Resolve Jobs**| ❌ | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Assign Jobs to Colleagues** | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| **View All Hostel Complaints**| ❌ | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ | ❌ |
| **77-Room Occupancy Map** | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ | ✅ | ❌ |
| **Admissions & Pre-Roster** | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ | ❌ |
| **Exclusive CSV Import/Export** | ❌ | ❌ | ❌ | ❌ | ✅ | ❌ | ✅ | ❌ |
| **Executive Analytics & Heatmaps**| ❌ | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ | ❌ |
| **Department & Category Config** | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ | ❌ |
| **View Administrative Audit Logs**| ❌ | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ | ❌ |
| **Confidential Anti-Ragging Vault**| ❌ | ❌ | ❌ | ❌ | ❌ | ✅* | ✅* | ✅ |

*\*Note: `INCHARGE` and `MAIN_ADMIN` possess supervisory clearance over Anti-Ragging investigations.*

---

## 3. Anti-Ragging Confidentiality Architecture

Anti-Ragging reports involve sensitive personal information and witness testimony that must remain strictly isolated from general hostel complaints and staff:

```mermaid
flowchart TD
    subgraph Intake["Confidential Submission"]
        Victim["Student Victim / Whistleblower"]
        FileCase["Files Confidential Case<br/>POST /api/anti-ragging/cases"]
        Victim --> FileCase
    end

    subgraph Isolation["Multi-Layer Isolation Enforcement"]
        FileCase --> TagFlags["Tag Record:<br/>isConfidential: true<br/>isAntiRagging: true<br/>category: 'Anti-Ragging'"]
        
        TagFlags --> DBStore[(MongoDB anti_ragging_cases Collection<br/>Completely Separate from complaints)]
        
        TagFlags --> MediaVault["Uploads tagged with confidential complaint ID<br/>UUID Filename in /uploads"]
    end

    subgraph QueryFilters["Query Isolation Gatekeeper"]
        StandardWarden["Standard Warden / Staff"]
        CommitteeUser["Anti-Ragging Specialist / Incharge"]

        StandardWarden -->|GET /api/complaints| GeneralQuery["Filtered DB Query:<br/>{ isAntiRagging: { $ne: true } }"]
        GeneralQuery --> ZeroCases["Result: 0 Anti-Ragging Cases Visible"]

        CommitteeUser -->|GET /api/anti-ragging/cases| Gatekeeper{"antiRaggingAccessMiddleware"}
        Gatekeeper -->|Special Clearance Verified| VaultResults["Full Case Details & Evidence Returned"]
    end

    subgraph MediaGate["Protected Media Stream"]
        PublicReq["Direct Browser Request to /uploads/:uuid"]
        MediaGatekeeper{"protectedMediaMiddleware"}
        
        PublicReq --> MediaGatekeeper
        MediaGatekeeper --> IsConfidential{Confidential File?}
        IsConfidential -->|No (Plumbing/Electrical)| StreamFile[Stream Image/Video Directly]
        IsConfidential -->|Yes| TokenCheck{Bearer Token Has Specialist Clearance?}
        TokenCheck -->|No / Missing| BlockAccess[HTTP 403 Forbidden]
        TokenCheck -->|Yes| StreamConfidential[Stream Investigation Evidence]
    end
```

---

## 4. Media Upload & Binary Magic-Byte Inspection Flowchart

Uploads are secured to prevent malicious payloads, disguised executables, or oversized files:

```mermaid
flowchart TD
    Select([User Selects Photo / Video]) --> SubmitForm[Client Submits Multipart Form-Data]
    SubmitForm --> AuthGate{Valid Bearer JWT?}
    
    AuthGate -->|No| R401[HTTP 401 Unauthorized]
    AuthGate -->|Yes| MulterLimit{Multer File Limits}

    MulterLimit -->|File > 50 MB| R400_Size[HTTP 400 File Too Large]
    MulterLimit -->|Count > 6 Files| R400_Count[HTTP 400 Too Many Files]
    MulterLimit -->|Within Limits| DiskWrite[Multer Streams File to /uploads<br/>Filename = UUIDv4]

    DiskWrite --> InspectBytes[FileType.fromFile Inspects Binary Magic Bytes]
    InspectBytes --> MagicCheck{Magic Bytes Match Whitelist?}

    MagicCheck -->|Spoofed MIME / Executable / Script| DeleteTemp[fs.unlinkSync Deletes Uploaded File]
    DeleteTemp --> R400_Magic[HTTP 400 File Type Not Allowed]

    MagicCheck -->|Valid Image / Video Header| SaveDB[(Store Relative URL in Complaint Record<br/>/uploads/uuid-string)]
    SaveDB --> R201[HTTP 201 Upload Accepted]
```

---

## 5. Token-Gated Media Streaming Gatekeeper

All files served under `/uploads` pass through [`protectedMedia.js`](file:///D:/Desktop/Projects/Hostel-Management-System/backend/middleware/protectedMedia.js):

1. **Filename Sanitization:** Evaluates `path.basename(req.path)` and verifies that the resolved path is strictly contained within `uploadsDir`, eliminating path traversal (`../`) attacks.
2. **Confidentiality Check:** Queries the database to determine if the requested file URL is associated with a confidential or Anti-Ragging complaint.
3. **Public Maintenance Media:** If the file belongs to a routine maintenance issue (plumbing, electrical, furniture), it is streamed directly.
4. **Confidential Evidence:** If associated with an Anti-Ragging case, the gatekeeper requires an authenticated token (header, cookie, or query param) and verifies that the caller has explicit Anti-Ragging clearance. Unauthorized requests receive **HTTP 403 Forbidden**.

---

## 6. Administrative Audit Trail & Privacy Safeguards

The platform maintains accountability through structured audit ledgers:

- **Immutable Actions:** Tracks 16 administrative actions (`STAFF_CREATED`, `STAFF_DEACTIVATED`, `STAFF_RESTORED`, `DEPARTMENT_CREATED`, `DEPARTMENT_UPDATED`, `COMPLAINT_RESOLVED`, `COMPLAINT_REOPENED`, etc.).
- **Zero Sensitive Credential Exposure:** The audit logging pipeline strips passwords, OTPs, and JWT secrets before persisting to `AuditLog`.
- **Resident Privacy Safeguard:** Resident phone numbers are masked by default (`******1234`). When a warden clicks to reveal contact details, an audit entry is logged in `ResidentAuditLog` recording the warden's identity, the student's ID, and the exact timestamp.

