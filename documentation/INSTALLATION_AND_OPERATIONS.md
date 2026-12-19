# NEXINVEN ERP — Installation, Operations & Backup Guide

## 1. Architecture Overview
- **Frontend**: React 19 + TypeScript + Tailwind CSS v4 + Framer Motion + Recharts
- **Backend**: Node.js + Express.js + WebSockets (`/ws`) + Zod validation
- **Database**: MongoDB with Mongoose ODM, `Decimal128` monetary precision, integer-paise math, and ACID replica-set transactions
- **Desktop Packaging**: Electron (`desktop/main/main.cjs`, `desktop/preload/preload.cjs`) with `contextIsolation: true` and `sandbox: true`

## 2. Running Web & API Server
1. Copy `.env.example` to `.env` and configure `MONGODB_URI` (optional in local development; if omitted, NEXINVEN starts an embedded MongoDB Replica Set persisted to `.data/mongodb`).
2. Install dependencies:
   ```bash
   npm install
   ```
3. Start development server on port `3000`:
   ```bash
   npm run dev
   ```
4. Build and run in production:
   ```bash
   npm run build
   npm run start
   ```

## 3. Docker Production Deployment (MongoDB Replica Set)
```bash
cd docker
docker compose up -d --build
```
This provisions MongoDB 7 with `--replSet rs0` so multi-document financial & inventory ACID transactions run automatically.

## 4. Windows Desktop Installer Build
```bash
cd desktop
npm install
npm run dist:win
```
Set `NEXINVEN_SERVER_URL` to your centralized NEXINVEN server URL (default `http://127.0.0.1:3000`) when deploying across multi-counter retail terminals. Desktop clients never connect directly to MongoDB; all database writes pass through authenticated REST APIs.

## 5. Backup & Restore Runbook
- **In-App Snapshot**: Navigate to **Admin & Backups → Backup & Restore → Download Full Backup** to generate a SHA-256 checksummed JSON snapshot (`BackupRecord` logged in MongoDB).
- **MongoDB Native Dump** (production):
  ```bash
  mongodump --uri="mongodb://127.0.0.1:27017/nexinven?replicaSet=rs0" --archive=nexinven-backup.gz --gzip
  mongorestore --uri="mongodb://127.0.0.1:27017/nexinven?replicaSet=rs0" --archive=nexinven-backup.gz --gzip
  ```

## 6. Known Limitations & Pending External Integrations
- **Government GST Portal Filing**: GSTR-1, GSTR-2B reconciliation, and GSTR-3B reports provide complete supporting registers and ITC workflows. Direct automated GSTN e-filing requires an authorized GST Suvidha Provider (GSP) license & credentials.
- **Accounting XML Exchange**: Generates and imports standard Accounting XML Envelopes (`.xml`) for portable ledger, tax master, and stock item backup/migration.
- **Identity Verification (PAN / Aadhaar)**: Development uses a clearly marked sandbox mock provider (`MockIdentityVerificationProvider`). Configure `KYC_PROVIDER_API_URL` and `KYC_PROVIDER_API_KEY` for an authorized verification provider in production.
- **Google OAuth**: Configure `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to enable Google Sign-In verification.
- **WhatsApp Sharing**: Supports click-to-WhatsApp (`https://wa.me/...`) deep-links out of the box and optional WhatsApp Business Cloud API when `WHATSAPP_ACCESS_TOKEN` and `WHATSAPP_PHONE_NUMBER_ID` are configured.
