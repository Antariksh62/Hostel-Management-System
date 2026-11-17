# Hostel Hub — Authentication & Access Control Architecture

This document describes the authentication mechanisms, session token lifecycles, and authorization workflows implemented in **Hostel Hub**.

---

## Table of Contents

- [1. Overview](#1-overview)
- [2. Student Passwordless OTP Authentication Flow](#2-student-passwordless-otp-authentication-flow)
- [3. Staff & Administrative Password Authentication Flow](#3-staff--administrative-password-authentication-flow)
- [4. Token Architecture & Session Handling](#4-token-architecture--session-handling)
- [5. Route-Level RBAC Enforcement](#5-route-level-rbac-enforcement)
- [6. Anti-Ragging Access Gatekeeper](#6-anti-ragging-access-gatekeeper)

---

## 1. Overview

Hostel Hub operates a dual-stream authentication system tailored to institutional requirements:

1. **Students:** Passwordless One-Time Password (OTP) sent directly to their verified institutional email addresses (`@ms.pict.edu`). Eliminates password fatigue and guarantees that only verified enrolled residents access student services.
2. **Staff, Wardens & Administration:** Cryptographic email and password authentication using `bcryptjs` (salt rounds: 10) with JSON Web Tokens (JWT) and HTTP-only cookies.

---

## 2. Student Passwordless OTP Authentication Flow

```mermaid
sequenceDiagram
    autonumber
    actor Student
    participant UI as Frontend Client
    participant API as Express API (/api/auth/student)
    participant SMTP as Nodemailer SMTP Gateway
    participant DB as MongoDB (OTP & Users)

    Student->>UI: Enter institutional email (@ms.pict.edu)
    UI->>API: POST /api/auth/student/send-otp
    API->>API: Validate email domain format
    API->>API: Generate secure 6-digit numeric OTP
    API->>DB: Hash OTP with bcrypt & save (10m TTL)
    API->>SMTP: Dispatch email containing OTP code
    SMTP-->>Student: Deliver email to inbox
    API-->>UI: Return HTTP 200 (60s cooldown initiated)

    Student->>UI: Enter received 6-digit code
    UI->>API: POST /api/auth/student/verify-otp
    API->>DB: Query active OTP record by email
    API->>API: Validate attempts < 5 and expiry > now
    API->>API: Verify bcrypt hash match

    alt OTP Invalid or Expired
        API-->>UI: Return HTTP 400 (Invalid / Expired OTP)
    else OTP Verified Successfully
        API->>DB: Look up or create Student user record
        API->>DB: Check StudentRoster for pre-approved room
        API->>API: Generate JWT Access Token (2h TTL)
        API->>UI: Set HTTP-only refresh cookie & return JWT + user profile
        
        opt First-time Login / Profile Incomplete
            UI->>Student: Display Complete Profile Screen
            Student->>UI: Submit Name, PRN, Branch, Year, Door Number
            UI->>API: POST /api/auth/student/complete-profile
            API->>DB: Atomically validate room capacity (max 2) & save
            API-->>UI: Profile confirmed
        end

        UI-->>Student: Redirect to Student Dashboard (/student-dashboard)
    end
```

---

## 3. Staff & Administrative Password Authentication Flow

Used by **Maintenance Staff**, **Wardens**, **Head Wardens**, **Hostel Incharge**, and **Main Admins**:

```mermaid
flowchart TD
    Start([User Submits Email & Password]) --> RateCheck{Rate Limiter Check}
    RateCheck -->|Exceeded > 5 Attempts| R429[HTTP 429 Too Many Requests<br/>15m Lockout]
    RateCheck -->|Allowed| QueryDB[(Query User Record in MongoDB)]

    QueryDB --> UserExists{User Exists & Active?}
    UserExists -->|Not Found| R401[HTTP 401 Invalid Credentials]
    UserExists -->|Account Deactivated| R403_Deact[HTTP 403 Account Deactivated<br/>Contact Management]
    UserExists -->|Active User| VerifyHash{bcrypt.compareSync<br/>Password Hash Match?}

    VerifyHash -->|No Match| R401
    VerifyHash -->|Match OK| BuildPayload[Construct JWT Payload<br/>id, role, email, deptId, permissions]

    BuildPayload --> SignJWT[Sign JWT with JWT_SECRET<br/>TTL: 2 Hours]
    SignJWT --> SetCookie[Set Secure HTTP-Only Cookie]
    SetCookie --> R200[HTTP 200 OK<br/>Return JWT Token + User Object]

    R200 --> ClientRoute{Evaluate User Role}
    ClientRoute -->|STAFF| DashStaff[/staff-dashboard]
    ClientRoute -->|WARDEN| DashWarden[/admin-dashboard]
    ClientRoute -->|HEADWARDEN| DashHeadWarden[/admin-dashboard]
    ClientRoute -->|INCHARGE| DashIncharge[/incharge-dashboard]
    ClientRoute -->|MAIN_ADMIN| DashAdmin[/main-admin]
    ClientRoute -->|WIFI_INCHARGE| DashWifi[/wifi-incharge]
```

---

## 4. Token Architecture & Session Handling

### JWT Payload Structure
Signed with HMAC SHA-256 (`JWT_SECRET`):

```json
{
  "id": "6ae6fdb559b04e4fca116c8c",
  "role": "STAFF",
  "email": "electrician@pict.edu",
  "departmentId": "6ae6fdb559b04e4fca116c7c",
  "dashboardPermissions": ["SECURITY"],
  "iat": 1730980000,
  "exp": 1730987200
}
```

### Bearer Token Verification Pipeline (`backend/middleware/auth.js`)
1. Reads token from `Authorization: Bearer <token>` header or `req.cookies.jwt`.
2. Validates cryptographic signature against `JWT_SECRET`.
3. Verifies `exp` timestamp has not lapsed.
4. Checks that the corresponding user account still exists and `isActive !== false`.
5. Binds decoded user object to `req.user` for subsequent controller access.

---

## 5. Route-Level RBAC Enforcement

The backend provides specialized middleware guards guarding specific route groups:

```mermaid
flowchart TD
    Req[Incoming API Request] --> AuthMW[authMiddleware<br/>Validates Token]
    AuthMW -->|Valid| GuardFork{Route Guard}

    GuardFork -->|/api/complaints| StudentGuard[Student or Elevated Access]
    GuardFork -->|/api/staff| StaffGuard[Staff or Supervisor Access]
    GuardFork -->|/api/rooms| WardenGuard[wardenMiddleware<br/>WARDEN, HEADWARDEN, INCHARGE, MAIN_ADMIN]
    GuardFork -->|/api/residents/export| HeadWardenGuard[headWardenOnlyMiddleware<br/>HEADWARDEN or MAIN_ADMIN strictly]
    GuardFork -->|/api/incharge| InchargeGuard[inchargeOnlyMiddleware<br/>INCHARGE or MAIN_ADMIN]
    GuardFork -->|/api/admin/audit-logs| MgmtGuard[managementOnlyMiddleware<br/>MAIN_ADMIN, INCHARGE, HEADWARDEN]
    GuardFork -->|/api/anti-ragging| AntiRaggingGuard[antiRaggingAccessMiddleware<br/>Specialist Clearance Only]

    StudentGuard --> Next[Invoke Controller Handler]
    StaffGuard --> Next
    WardenGuard --> Next
    HeadWardenGuard --> Next
    InchargeGuard --> Next
    MgmtGuard --> Next
    AntiRaggingGuard --> Next
```

---

## 6. Anti-Ragging Access Gatekeeper

Access to confidential Anti-Ragging case files is guarded by `antiRaggingAccessMiddleware`:

1. Checks if `req.user.role === 'MAIN_ADMIN' || req.user.role === 'INCHARGE'`.
2. Checks if `req.user.dashboardPermissions` contains `'ANTI_RAGGING'`.
3. Checks if `req.user.departmentId` references the system Anti-Ragging department.
4. If none of these conditions are met, the request is rejected immediately with **HTTP 403 Forbidden**, even if the caller is an active warden or staff member.

