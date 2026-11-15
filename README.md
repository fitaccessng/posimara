# POS.IMARA

POS.IMARA is a full-stack POS and commerce platform built with a React frontend and an Express + SQLite backend. A fresh backend database starts without business data; users create their business through the real registration flow, then add their own products, customers, and sales.

## Quick start

1. If `backend/.env` does not already exist, create it from the example, then set `JWT_SECRET` to a random secret:
   ```bash
   cp backend/.env.example backend/.env
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Start both frontend and backend:
   ```bash
   npm run dev
   ```
4. Open http://localhost:5173 and register an owner account, or sign in with an existing account.

The backend creates its SQLite schema and applies migrations on startup but never creates a default owner, sample business, products, or customers. Registration creates the owner, business, initial branch, and required account setup records, but no catalog, customer, or sales sample data. Existing database records are preserved; startup does not reset or clean an existing database. The backend refuses to start without `JWT_SECRET`; production requires a non-placeholder value of at least 32 characters. Password recovery currently exposes a single-use token only in development and tests. SMTP/email verification and recovery delivery are not configured, so recovery cannot be completed through email in staging or production yet.
POS.IMARA's in-person POS, products, inventory, customer, and receipt workflows do not require a website. Optional WooCommerce, Shopify, and custom REST connectors can be configured from **Integrations**. Connector credentials and customer-facing bank transfer account numbers are encrypted with `INTEGRATION_ENCRYPTION_KEY`, a persistent 32-byte key encoded as 64 hex characters (generate one with `openssl rand -hex 32`). Never commit the key or rotate it without a credential migration plan. Current connectors verify access and receive signed event receipts; product, inventory, and online-order synchronization is not active yet. See [backend integration setup](./backend/README.md) for the API contract.

The POS can open a live customer display in another tab/window on the same browser and mirror the active basket, checkout totals, payment QR, and receipt QR. It uses this register's real sale state; it does not relay display data between separate devices. USB keyboard-wedge barcode scanners work through the POS search field, with camera scanning also available. **Settings → Hardware devices** can pair serial receipt printers in browsers that support Web Serial; otherwise receipt preview uses the operating system's print dialog. A phone-scannable payment or receipt QR needs `PUBLIC_APP_URL` set to the frontend's reachable public HTTPS origin; `localhost` works only on the development machine.

Protected pages validate the saved sign-in with the backend before opening the workspace. On the sign-in form, select **Remember me** to persist access across browser restarts; otherwise the session lasts only for the current browser session.

## Scripts

- `npm run dev` - start backend and frontend together
- `npm run build` - build the frontend for production
- `npm start` - start the backend alone

## Stack

- Frontend: React + Vite
- Backend: Express + SQLite + JWT auth
- Database: SQLite (for local dev)
- Payment/QR: cash and audited manual confirmation, plus Bachs-hosted card/QR collection when live provider setup is verified; no simulated provider payment flow

## Notes

This repository is intentionally structured to be runnable as a complete local starter for the POS.IMARA product specification, with real database-backed APIs and a polished frontend shell.
