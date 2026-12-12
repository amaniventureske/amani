# Amani MotoSpares — Unified Operations Platform

A restructured, unified retail (POS), wholesale, inventory, supply management, and financial platform powered by **Supabase PostgreSQL** with server-side credential isolation and zero Firebase dependencies.

## 1. Security & `.env` Setup

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Fill in your real Supabase project values in `.env`:
   - `SUPABASE_URL`: Your Supabase Project URL (`https://<ref>.supabase.co`)
   - `SUPABASE_SERVICE_ROLE_KEY`: Your Supabase `service_role` secret key
3. **Never** commit `.env` to Git and **never** place `SUPABASE_SERVICE_ROLE_KEY` in `public/`. All database mutations run through the Node.js backend (`server/server.mjs`) and PostgreSQL RPC functions.

## 2. Create the Supabase PostgreSQL Schema

Run the three SQL migration files in order inside your Supabase **SQL Editor** (or via Supabase CLI):
1. `supabase/migrations/001_initial_schema.sql` — Tables, UUID keys, foreign keys, constraints, indexes, and RLS lockdown
2. `supabase/migrations/002_rpc_atomic_operations.sql` — Atomic RPCs for retail sales, wholesale sales, vehicle loading/unloading, and purchase receiving
3. `supabase/migrations/003_rpc_financial_and_returns.sql` — Atomic RPCs for stock adjustments, returns, and wholesale settlements

The database starts with an **empty inventory** and a single default `Shop Counter` location.

## 3. Run the Platform

Requires **Node.js 18+** (no `npm install` needed; zero external dependencies):

```bash
npm start
```

Open `http://127.0.0.1:3000` in your browser. The app opens directly into the Dashboard without a login screen.

## 4. Run Offline Integration Tests

```bash
npm test
```

*(Note: `npm test` verifies all server routes, VAT/commission math, idempotency, negative-stock guards, and accounting workflows against a local in-memory adapter. After configuring `.env` and applying the SQL migrations, verify live persistence directly in the running app against your Supabase project.)*
