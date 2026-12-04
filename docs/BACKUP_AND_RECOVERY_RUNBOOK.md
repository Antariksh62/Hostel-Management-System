# Hostel Hub — Production Backup, Recovery & MongoDB Transaction Readiness Runbook

## 1. MongoDB Deployment & Transaction Readiness

- **Current Local/Pilot Topology:** MongoDB Server 7.0 (`mongod.exe`) running as a **standalone** node (`mongodb://127.0.0.1:27017/hostelDB`).
- **Startup Verification:** `backend/server.js` inspects the active topology via `backend/utils/mongoTopology.js` (`hello: 1`) on startup and logs whether multi-document ACID transactions are `SUPPORTED` (replica set / `mongos`) or `NOT SUPPORTED` (standalone fallback active).
- **Transaction Usage & Fallback Behaviour:**
  - `backend/controllers/complaintController.js` (`createComplaint`): checks `deploymentSupportsTransactions()`. When connected to a replica set or `mongos`, writes `Complaint`, `ComplaintEvent`, and linked roommate `parentComplaint` inside a Mongoose session transaction (`startTransaction` / `commitTransaction` / `abortTransaction`). On standalone MongoDB, it falls back to sequential writes with compensating rollback.
  - `backend/services/roomOccupancyService.js`: uses single-document conditional atomic `RoomOccupancy.findOneAndUpdate` (`occupantCount < MAX_STUDENTS_PER_ROOM`) + compensating rollback on `student.save()` failure, plus startup `syncRoomOccupancy()`.
  - **Payment / Ledger Operations:** None exist in the codebase.
- **Production Recommendation:** Deploy a **3-node MongoDB replica set** (or managed MongoDB Atlas M10+ cluster) for both true multi-document ACID atomicity and automatic failover. A single-node replica set (`--replSet rs0`) enables MongoDB transactions locally/for small pilots, **but does not provide high availability or host-failure disaster recovery**.

---

## 2. Persistent Data Locations

| Data Category | Storage Location | Notes |
|---|---|---|
| Core Records (Users, StudentRoster, Rooms, RoomOccupancy, Allocations, Complaints, ComplaintEvents, AuditLogs, Departments, etc.) | MongoDB database (`MONGO_URI`, default `hostelDB`) | Includes PII, guardian contacts, residency history, and audit trails |
| Anti-Ragging Case Records | MongoDB collection `antiraggingcases` | Strictly confidential; restricted by `ANTI_RAGGING` clearance |
| Complaint Attachments | `UPLOAD_DIR` (default `backend/uploads/`) | Referenced by `complaints` (`media`, `image`, `feedback.media`, `beforePhotos`, `afterPhotos`) |
| Anti-Ragging Evidence & Notes Attachments | `UPLOAD_DIR` (default `backend/uploads/`) | Referenced by `antiraggingcases` (`evidenceMedia.url`, `investigationNotes.attachments`), served via `protectedMedia.js` |

> **Important:** Excel bulk-import routes (`admissionRoutes.js`, `mainAdminRoutes.js`) use `multer.memoryStorage()` and do not persist uploaded spreadsheets to disk.

---

## 3. Backup & Restore Procedures

### 3.1 Create & Verify a Backup (with Off-Host Copy)
```powershell
# Creates lossless EJSON dump + index metadata + uploads copy + SHA-256 manifest,
# verifies integrity, and copies to an off-host destination if BACKUP_DEST_DIR or --offhost is set.
node backend/scripts/backup.cjs --offhost "\\nas-or-offhost-share\hostelhub-backups"
```
- Never store the only backup on the same application host. Configure `BACKUP_DEST_DIR` (off-host NAS, secondary storage host, or encrypted cloud bucket sync).
- Never print `MONGO_URI` or credentials in backup logs.

### 3.2 Perform an Isolated Non-Production Restore Drill (Safe)
```powershell
node backend/scripts/restore.cjs `
  --backup backups/backup_YYYY-MM-DDTHH-MM-SS-SSSZ `
  --target-uri "mongodb://127.0.0.1:27017/hostelDB_restore_drill" `
  --target-uploads "D:\HostelHub_Drill\uploads_restored"
```
- The restore CLI **refuses to overwrite `hostelDB`** unless `--allow-primary-overwrite` is explicitly passed.
- Automatically verifies:
  1. Manifest completeness and `EJSON` parseability for every collection.
  2. SHA-256 checksums for every restored upload file.
  3. File existence for all `complaints` **and** `antiraggingcases` media URLs.
  4. Active student `doorNumber` vs `roomoccupancies` consistency.

### 3.3 Production Recovery & Safe Resumption
1. **Stop** the backend service (`node server.js` / PM2 / Windows Service) so no new writes arrive mid-restore.
2. **Verify** the target backup bundle with `verifyBackupIntegrity` before touching live storage.
3. **Restore** to the target database and `UPLOAD_DIR`:
   ```powershell
   node backend/scripts/restore.cjs --backup "<offhost-backup-path>" --target-uri "$env:MONGO_URI" --target-uploads "$env:UPLOAD_DIR" --allow-primary-overwrite
   ```
4. **Verify** `mediaVerification.brokenReferencesCount === 0` and `roomConsistency.missingRoomAssignmentsCount === 0`.
5. **Start** the backend service and confirm startup logs show:
   - `MongoDB Connected` + topology check
   - `syncRoomOccupancy` completed with zero unexpected drift
   - `/api/health` returns `200 OK`

---

## 4. Backup Security & Git Hygiene

- `.gitignore` excludes `backups/`, `backend/backups/`, `test_uploads_restore/`, `*.ejson`, `*.bson`, `*.archive`, `*.tar.gz`, `*.tgz`, `*.zip`, and `*.env*`.
- **Legacy Tracked Drill Data:** An earlier drill directory `backups/release_reconciliation_drill/` is currently tracked in Git history. Remove it from Git tracking (`git rm --cached -r backups/release_reconciliation_drill`) before pushing to any shared remote.
- **Access Control & Encryption:** Restrict backup destination read/write permissions to the backup service account and Main Admin / IT custodian only. Encrypt backup volumes/archives at rest (e.g., BitLocker / KMS-encrypted S3 / LUKS) because backups contain student PII and confidential Anti-Ragging records.

---

## 5. Proposed Recovery Objectives *(Subject to Hostel Incharge Approval)*

| Metric | Proposed Target | Status |
|---|---|---|
| **Backup Frequency** | Daily automated full backup at 02:00 IST + pre-upgrade manual backup | **[PROPOSED — SUBJECT TO HOSTEL INCHARGE APPROVAL]** |
| **Recovery Point Objective (RPO)** | ≤ 24 hours (daily backup) — or ≤ 15 minutes if managed MongoDB continuous oplog/PITR is enabled | **[PROPOSED — SUBJECT TO HOSTEL INCHARGE APPROVAL]** |
| **Recovery Time Objective (RTO)** | ≤ 2 hours for full host + DB + uploads restoration | **[PROPOSED — SUBJECT TO HOSTEL INCHARGE APPROVAL]** |
| **Retention Period** | 30 daily backups + 12 monthly backups; secure deletion thereafter (subject to institutional/UGC Anti-Ragging retention mandates) | **[PROPOSED — SUBJECT TO HOSTEL INCHARGE APPROVAL]** |
