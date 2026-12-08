# Test Environment Addendum (binding for every task)

The build workspace cannot run Docker images, the Supabase CLI stack, or any binary downloaded from GitHub (GoTrue, PostgREST, Deno). Do **not** download and execute binaries, and do not try to work around that. Network access is limited to npm and GitHub git clones. These rules replace the plan's `supabase start`, `supabase test db`, pgTAP and `supabase functions serve` instructions. Everything else in the plan stands.

## What exists

- **Postgres 16** (system install) at `postgres://postgres@127.0.0.1:54322/postgres`, trust auth. If it is not running:
  `su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D /home/claude/pgdata/main -o '-p 54322 -k /tmp' -l /home/claude/pgdata/log.txt start"`
  Production Supabase runs Postgres 17; write SQL valid on both.
- **Google Chrome** at `/usr/bin/google-chrome`. Use `@playwright/test` with `launchOptions.executablePath` set to it (never `npx playwright install`).
- **Node 22 / npm**. Install npm packages normally.

## Supabase shim (created in Task 2)

`supabase/test-shim/00_supabase_shim.sql` recreates, for tests only, the parts of Supabase the migrations rely on:
- roles `anon`, `authenticated`, `service_role` (nologin), with the usual grants on schema `public` (`usage`, plus default privileges for tables, sequences and functions to `anon, authenticated, service_role`);
- schema `extensions` with `pgcrypto` installed into it;
- schema `auth`: table `auth.users(id uuid pk default gen_random_uuid(), email text unique, encrypted_password text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}', banned_until timestamptz, email_confirmed_at timestamptz, created_at timestamptz default now(), updated_at timestamptz default now())`; functions `auth.uid()`, `auth.role()`, `auth.jwt()` reading `current_setting('request.jwt.claims', true)` exactly as Supabase does;
- schema `storage`: tables `storage.buckets(id text pk, name text, public boolean default false)` and `storage.objects(id uuid pk default gen_random_uuid(), bucket_id text references storage.buckets, name text, owner uuid, created_at timestamptz default now())` with RLS enabled, and `storage.foldername(name text) returns text[]`.

Migrations in `supabase/migrations/` must never create anything in `auth`, `storage` or `extensions` schemas other than: triggers on `auth.users`, rows in `storage.buckets`, and policies on `storage.objects` (all of which are allowed on real Supabase).

## Database tests

- Live in `tests/db/*.test.ts`, run by Vitest with `pg`, in a Vitest project named `db` with `fileParallelism: false`. Command: `npx vitest run --project db`.
- `tests/db/helpers.ts` provides `resetDb()` (drops and recreates schemas `public`, `auth`, `storage`, `extensions`; applies the shim, every migration in filename order, then `supabase/seed.sql`), `asUser(userId, fn)` / `asAnon(fn)` (a transaction with `set local role authenticated|anon` and `set local request.jwt.claims` to `{"sub": userId, "role": "authenticated"}`), and `asAdminDb(fn)` (superuser). Tests call `resetDb()` in `beforeEach` or `beforeAll` as needed.
- These replace every pgTAP file and `supabase test db` step in the plan, with the same assertions.

## Things that cannot be tested here (record them, do not fake them)

- Real GoTrue sign-up and login, real PostgREST, real Storage, real Edge runtime. Each task that touches these lists what it could not verify in its report under **Unverified until go-live**.

## Edge Function (Task 6)

Put the logic in `supabase/functions/admin-users/handler.ts` as `handleAdminUsers(req: Request, deps: AdminUsersDeps): Promise<Response>` with no Deno globals. `index.ts` is a thin Deno wrapper (`Deno.serve`, `npm:@supabase/supabase-js@2` import) that builds real `deps`. Vitest tests (project `unit` or `db`) exercise the handler with deps backed by the test database and a fake auth-admin that updates `auth.users` in the shim.

## Browser tests (Tasks 7 to 11)

Run against a small **local Supabase emulator** (`tests/emulator/`, built in Task 6b) that serves the HTTP endpoints supabase-js uses, backed by the same local Postgres with the real migrations and real RLS. The app must keep its data access within what the emulator supports:
- `supabase.rpc(name, args)`;
- `supabase.from(table).select('*' or a column list).eq(col, val).order(col)` (no embedded joins; joins go through RPCs);
- `.insert(row)`, `.update(patch).eq('id', id)`, `.delete().eq('id', id)`, with `.select()` chained optionally;
- `supabase.auth.signUp / signInWithPassword / signOut / getSession / onAuthStateChange`;
- `supabase.functions.invoke('admin-users', { body })`;
- `supabase.storage.from('product-photos').upload(path, file)` and `.getPublicUrl(path)`.
