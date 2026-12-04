# Hostel Hub — Operations, Backup & Deployment Guide

## 1. Environment Variables
See `backend/.env.example`. Never commit `.env` or real secrets.
Required in production (`NODE_ENV=production`):
- `MONGO_URI`: MongoDB connection string (replica set recommended for multi-document transactions).
- `JWT_SECRET`: Unique >= 32-char (64-hex recommended) secret for access tokens.
- `JWT_REFRESH_SECRET`: Distinct >= 32-char secret for refresh tokens.
- `ALLOWED_ORIGINS` / `CLIENT_URL`: Exact HTTPS frontend origin(s), no trailing slash.
- `UPLOAD_DIR`: Persistent writable directory for complaint evidence uploads.
- `EMAIL_USER`, `EMAIL_PASS`: Institutional SMTP credentials for student OTP delivery.
- `MAIN_ADMIN_EMAIL`, `MAIN_ADMIN_PASSWORD`: Used **only** on first bootstrap when zero active `MAIN_ADMIN` accounts exist.
- `ALLOW_DEV_MASTER_PASSWORDS`: Must be `false` (or unset) in production.

## 2. MongoDB Replica Set & Transactions
- `complaintController.js` checks `deploymentSupportsTransactions()` (`isMaster`/`hello` `setName`) and uses multi-document transactions when running on a replica set, with compensating rollback on standalone instances.
- For production, deploy a MongoDB Replica Set (e.g., `rs0`) or MongoDB Atlas.
- For local replica-set testing: start `mongod --replSet rs0` and run `rs.initiate()`.

## 3. Timezone Strategy
- All timestamps are stored in MongoDB in **UTC**.
- Institutional date boundaries and analytics (`resolveIstDateRange` in `mainAdminController.js`) convert to **Asia/Kolkata (UTC+05:30)** consistently regardless of host OS timezone.

## 4. Backup & Restore Procedure
- **What is backed up:** MongoDB database collections (`db/*.json` + `manifest.json` with SHA-256 checksums) and local `UPLOAD_DIR` (`media/*`) via `backend/utils/backupRestore.js` (`performBackup`, `performRestore`) and `backend/scripts/backup.sh` / `restore.sh`.
- **Retention & Off-Host Storage:** Store encrypted/restricted backups off-host (e.g., institutional NAS or private object storage); never commit backups or personal-data exports to Git, and never expose `backups/` over HTTP. Retain daily backups for 30 days and monthly snapshots for 1 year.
- **Restore Verification:** Always test restores against an isolated non-production database (e.g., `hostelDB_backup_drill_test`). `performRestore()` refuses to overwrite `hostelDB` unless `allowPrimaryOverwrite: true` is explicitly passed, and verifies every complaint media reference on disk.

## 5. Spreadsheet Dependency (`xlsx`)
- `backend/package.json` currently uses `xlsx@0.18.5` (which has published Prototype Pollution `GHSA-4r6h-8v6p-xvw6` and ReDoS `GHSA-5pgg-2g8v-p4x9` advisories with no npm-registry fix).
- Mitigations applied: `cellFormula: false, cellHTML: false` on all `xlsx.read()` calls, strict `.xlsx`/`.xls`/`.csv` extension filtering, and 10–15 MB memory upload limits.
- Upgrade path: Replace with SheetJS `0.20.x+` tarball from `cdn.sheetjs.com` (if `.xls` binary support is required) or `exceljs` + `csv-parse` (if `.xlsx` + `.csv` only).

## 6. Health Checks
- `GET /health` and `GET /api/health` return `{ status, uptimeSeconds, timestamp, database: { connected, state }, socket: { initialized, connectedClients }, environment }` without exposing internal hostnames, PIDs, memory internals, or secrets.
