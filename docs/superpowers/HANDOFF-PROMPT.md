# Handoff prompt: Community Order App (paste everything below into the other assistant)

You are continuing a software project that another AI assistant (Claude) has been building with me. Claude may resume later, so keep the same structure, the same branch, and leave a clear record of what you did.

## What the project is

A private ordering web app (installable on phones as a PWA) for a small community, about 150 customers. I sell perishables; payment happens offline.

- **Customers** sign up with name, mobile number, password and an optional address, and log in with mobile number and password. An admin adds them to one or more **delivery groups**. They see only products offered in their groups, at that group's price, pick a group when ordering, see their orders, and can cancel any **pending** order.
- **Admins** manage groups (name, members), a **master product list with one shared total stock**, and per-group listings (which products each group gets, at what price). Every order records product, group and the group's price, and reduces the shared stock. Order status is pending / fulfilled / cancelled, plus admin-only **paid** and **refunded** flags. Admins see orders as a list, by group and by product, with filters, and get an in-app alert when a new customer needs a group.
- Stack: React 19 + Vite + TypeScript + Tailwind v4 + React Router 7 on the front end; Supabase (Postgres with row-level security, `security definer` SQL functions, one Edge Function `admin-users`) as the backend; Cloudflare Pages for hosting; nightly backup via GitHub Actions.

## Where the code is

The repository is on GitHub: https://github.com/riyanvn/Zephyr-app

```
git clone https://github.com/riyanvn/Zephyr-app order-app
cd order-app
git checkout build/order-app
npm install
```

(If you were given `order-app.bundle` instead, use `git clone order-app.bundle order-app`; it holds the same branches.)

All work happens on the branch `build/order-app`. Do not rewrite its history.

## Read these first, in this order

1. `docs/superpowers/specs/2026-12-08-order-app-design.md`: the v1 design.
2. `docs/superpowers/specs/2026-12-08-order-app-design-v2.md`: the v2 changes. **v2 wins wherever they differ.**
3. `docs/superpowers/plans/2026-12-08-v2-groups.md`: the v2 build plan (Tasks 1-7). This is your work list.
4. `docs/superpowers/plans/2026-12-08-test-environment-addendum.md`: how the tests run.
5. `README.md`: setup and operations.
6. `docs/superpowers/ledger/ledger-v1.md` and `ledger-v2.md` (or the attached copies): progress records, with every decision ("Ruling") already made. Check `ledger-v2.md` and `git log` to see which v2 tasks are finished. The last commit message for each task starts with `feat(v2):`.

## Status when this was written

- v1 (Tasks 1-11 of the v1 plan) is complete, reviewed and passing all tests.
- v2: the design is approved and the plan is written. Task 1 (phone accounts) was in progress. Check `git log --oneline` for `feat(v2): phone accounts` and the other `feat(v2):` commits to find where to continue.

## Rules you must follow

- **My priorities: simple to use, accessible, easy to maintain.** Make the smallest change that meets the design. Add no new layers, frameworks or "just in case" options. Delete code that v2 makes dead (username, apartment).
- **Business rules live in the database**: row-level security plus `security definer` functions with `search_path = ''`, schema-qualified names, execute revoked from `public`/`anon` and granted to `authenticated`. Customers reach products, prices and groups **only through RPCs that return one `jsonb` value**. Never let a customer see `paid`, `refunded`, another group's prices, or products outside their groups, by any route.
- **Stock:** all-or-nothing orders, never below zero, no two buyers getting the last unit (lock products `for update` in ascending id order), and a cancellation returns stock exactly once.
- **Test-driven:** for each change, write the failing test first, run it and see it fail, implement, then see it pass. Do not mark a task done while any test fails.
- **Accessibility:** visible labels on every input, errors announced (`role="alert"`), touch targets at least 44 px, contrast at least 4.5:1, full keyboard use, no decorative motion. UI tasks run `@axe-core/playwright` and must show zero serious or critical violations. Check every screen at 390x844 for horizontal overflow.
- **Copy:** use the exact messages written in the plan and design (for example `Enter a 10-digit mobile number`, `Cancel this order? If you've already paid, we'll arrange your refund.`).
- Work one plan task at a time, in order. After each task: run the suites, review your own diff against that task's section of the plan, and commit.
- Commit messages: `feat(v2): ...` or `fix(v2): ...`, ending with a line `Co-Authored-By: Gemini <noreply@google.com>` so Claude can tell your work apart.

## Running the tests

You need Node 22, a local **Postgres 16 or 17** on port 54322 with user `postgres` and no password (or set `TEST_DATABASE_URL`), and Google Chrome (Playwright uses `/usr/bin/google-chrome`; change `executablePath` in `playwright.config.ts` if yours is elsewhere, for example on a Mac).

Run these one at a time, never in parallel, because they share one database:

```
npm run test:unit
npm run test:db
npm run test:emulator
npm run test:e2e
npm run build
npm run lint
```

The browser tests run the real app against a local Supabase **emulator** (`tests/emulator/`) backed by your Postgres with the real migrations, because the real Supabase stack is not available. If you change an API call, keep it within the supabase-js calls the emulator supports (listed in the addendum).

## Keeping a record for Claude

Append a short entry to `docs/superpowers/HANDOFF-LOG.md` (create it if missing) for every task you finish or every decision you make that the plan does not cover. Write it as: date, task, what you did, commits, tests run with results, anything unverified or left for later. Commit that file with your work.

## When you stop

Push your commits to the `build/order-app` branch on GitHub (pull first; never force-push). If you cannot push, run `git bundle create order-app.bundle --all` and give me the file.

## Do not

- Deploy anything, create Supabase or Cloudflare projects, or touch real data.
- Change the design decisions in the spec without asking me.
- Commit secrets or `.env` files. The repository is **public**: never put real phone numbers, passwords, keys or database URLs in code, tests or docs.
