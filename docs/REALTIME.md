# Hostel Hub — Real-Time Socket.IO Architecture

This document outlines the real-time event-driven infrastructure, WebSocket connection lifecycle, room partitioning, event dispatch payloads, and frontend state synchronization in **Hostel Hub**.

---

## Table of Contents

- [1. Overview](#1-overview)
- [2. WebSocket Lifecycle & Handshake Authentication](#2-websocket-lifecycle--handshake-authentication)
- [3. Room Partitioning & Pub/Sub Strategy](#3-room-partitioning--pubsub-strategy)
- [4. Event Dispatch & Recipient Matrix](#4-event-dispatch--recipient-matrix)
- [5. Frontend Listeners & State Synchronization](#5-frontend-listeners--state-synchronization)
- [6. Horizontal Scaling & Clustering Considerations](#6-horizontal-scaling--clustering-considerations)

---

## 1. Overview

Hostel Hub uses **Socket.IO** (v4.8.3) to provide instant bi-directional updates between the Express server and connected React dashboards. This eliminates aggressive HTTP polling and ensures that:

- Technicians immediately see new jobs routed to their trade department.
- Students watch real-time timeline steps change from `Pending` $\rightarrow$ `In Progress` $\rightarrow$ `Resolved` without refreshing their browser.
- Wardens and administrators see badge counts update dynamically as complaints are filed or escalated.

---

## 2. WebSocket Lifecycle & Handshake Authentication

Every WebSocket connection is cryptographically authenticated during the connection handshake:

```mermaid
sequenceDiagram
    autonumber
    actor Client as React Web App
    participant SocketCtx as SocketContext (Frontend)
    participant Server as Socket.IO Server (Backend)
    participant AuthMW as Socket Auth Middleware
    participant UserDB as MongoDB User Model

    Client->>SocketCtx: User logs in (JWT stored in sessionStorage)
    SocketCtx->>Server: Initiate WebSocket Handshake { auth: { token: JWT } }
    Server->>AuthMW: io.use(handshakeHandler)
    
    alt Token Missing or Invalid
        AuthMW-->>SocketCtx: Connection Error ("Authentication error: Invalid token")
        SocketCtx-->>Client: isConnected = false (Log error, do not retry)
    else Token Valid
        AuthMW->>AuthMW: jwt.verify(token, JWT_SECRET)
        AuthMW->>Server: Bind socket.user = { id, role, email }
        Server->>UserDB: Query active departmentId & permissions
        
        Server->>Server: socket.join("user:" + id)
        Server->>Server: socket.join("role:" + role)
        
        opt Role is Management (Warden, Incharge, Admin)
            Server->>Server: socket.join("wardens")
            Server->>Server: socket.join("management")
        end
        
        opt User has Department Assignment
            Server->>Server: socket.join("dept:" + departmentId)
            Server->>Server: socket.join("dept:" + departmentCode)
        end
        
        Server-->>SocketCtx: Handshake Accepted (event: "connect")
        SocketCtx-->>Client: isConnected = true (Trigger reactive listeners)
    end
```

---

## 3. Room Partitioning & Pub/Sub Strategy

Hostel Hub organizes connected clients into targeted virtual rooms to prevent data leakage and unnecessary network overhead:

```mermaid
flowchart TD
    subgraph Sockets["Connected Client Sockets"]
        S_Student["Student Socket (User 101)"]
        S_Plumber["Plumber Socket (Staff 201)"]
        S_Electrician["Electrician Socket (Staff 202)"]
        S_Warden["Warden Socket (User 301)"]
        S_Incharge["Incharge Socket (User 401)"]
    end

    subgraph Rooms["Targeted Socket.IO Rooms"]
        R_User["user:101<br/>(Private User Room)"]
        R_Plumbing["dept:PLUMBING<br/>(Plumbing Trade Room)"]
        R_Electrical["dept:ELECTRICAL<br/>(Electrical Trade Room)"]
        R_Wardens["wardens<br/>(Warden Operational Channel)"]
        R_Management["management<br/>(Senior Executive Channel)"]
    end

    S_Student --> R_User
    S_Plumber --> R_Plumbing
    S_Electrician --> R_Electrical
    S_Warden --> R_Wardens
    S_Warden --> R_Management
    S_Incharge --> R_Wardens
    S_Incharge --> R_Management
```

| Room Pattern | Target Members | Broadcasted Events |
| :--- | :--- | :--- |
| `user:<userId>` | Specific individual user (Student, Staff, Warden). | Direct assignments, status changes on filed tickets, personal alerts. |
| `dept:<deptId>` | All technicians belonging to a specific department. | New complaints routed to this department, unassigned job alerts. |
| `wardens` | All active Wardens, Head Wardens, and Admins. | Global complaint creations, duplicate alerts, room capacity warnings. |
| `management` | Hostel Incharge, Head Wardens, and Main Admins. | Executive announcements, critical Level 3 escalations, SLA breaches. |

---

## 4. Event Dispatch & Recipient Matrix

The backend emits structured event payloads from controllers and background services:

| Event Name | Emitting Controller / Service | Target Rooms | Payload Content |
| :--- | :--- | :--- | :--- |
| `complaint:created` | `complaintController.js` | `wardens`, `dept:<deptId>`, `user:<studentId>` | Full populated complaint object with student name, room, and category. |
| `complaint:status_change`| `departmentStaffController.js` | `user:<studentId>`, `wardens`, `dept:<deptId>` | Updated status (`In Progress`, `Resolved`), resolution note, timestamp. |
| `complaint:assigned` | `departmentStaffController.js` | `user:<staffId>`, `user:<studentId>`, `wardens` | Assigned technician ID, technician name, dispatch timestamp. |
| `complaint:reopened` | `complaintController.js` | `user:<staffId>`, `wardens`, `dept:<deptId>` | Reopened complaint with resident explanation and proof attachments. |
| `notification` | `notificationService.js` | `user:<userId>` or `role:<role>` | In-app notification bell message, category badge, and action link. |

---

## 5. Frontend Listeners & State Synchronization

In the React application, components consume real-time updates via `useContext(SocketContext)`:

```mermaid
flowchart TD
    EventReceived([Socket Receives Event: complaint:status_change]) --> HandlerFork{Component Type}

    HandlerFork -->|Complaint Timeline Component| UpdateTimeline[Append New Lifecycle State<br/>Animate Step Indicator]
    HandlerFork -->|Warden / Staff Task Table| UpdateList[Mutate Complaint in React State<br/>Or Invalidate TanStack Query Cache]
    HandlerFork -->|Admin Notification Bell| IncrementCounter[Increment Unread Count<br/>Display Toast Notification via Sonner]

    UpdateTimeline --> ReRender[Instant Component Re-render without Full Page Reload]
    UpdateList --> ReRender
    IncrementCounter --> ReRender
```

---

## 6. Horizontal Scaling & Clustering Considerations

In its current configuration, Hostel Hub uses an **in-memory single-instance Socket.IO server**.

### Scaling Path for Multi-Instance Deployments
If running multiple backend instances behind a reverse proxy (e.g. AWS ALB, Nginx, or Kubernetes Ingress):

1. **Redis Pub/Sub Adapter:** Install `@socket.io/redis-adapter` and connect instances to a shared Redis cluster. This allows an event emitted on Instance A to be forwarded to clients connected to Instance B.
2. **Sticky Sessions:** Enable sticky sessions (session affinity via cookies) on the load balancer to prevent WebSocket handshake disconnections during connection upgrades.

