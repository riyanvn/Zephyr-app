# SDD ledger — plan: docs/superpowers/plans/2026-12-08-community-order-app.md
Spec: docs/superpowers/specs/2026-12-08-order-app-design.md
Addendum: docs/superpowers/plans/2026-12-08-test-environment-addendum.md
Branch: build/order-app (from main @ 37fcfcc)
Partner instruction: build straight through, no questions; flag unresolved review items at the end. Controller picks models.

## Environment findings
- Docker daemon starts, but image registries (docker.io, public.ecr.aws) are blocked: no `supabase start`.
- Hosts reachable: npm registry, GitHub git. Blocked: supabase.co / api.supabase.com, deno.land, Playwright CDN, apt mirrors.
- Executing binaries downloaded from GitHub (postgrest, gotrue, deno) and running scripts from the downloaded Superpowers repo were refused by the session's permission classifier. Not worked around.
- Available: system Postgres 16 (started on :54322, data /home/claude/pgdata), /usr/bin/google-chrome, Node 22.

## Rulings
- Ruling: tests run against local Postgres 16 + a Supabase shim (auth/storage/roles) instead of the Supabase CLI stack; pgTAP replaced by Vitest+pg DB tests with the same assertions — only option that runs here — shim drift from real Supabase could hide a bug, so go-live includes running the DB suite against the real project (flag for partner).
- Ruling: added Task 6b, a local Supabase HTTP emulator, so browser tests exercise the real migrations and RLS — costs one extra task; if the emulator differs from real GoTrue/PostgREST in a detail the app relies on, it surfaces only at go-live (flag).
- Ruling: Edge Function logic lives in a Deno-free handler tested in Vitest; the Deno wrapper is unexecuted here (flag: verify on real project).
- Ruling: app data access restricted to the supabase-js subset listed in the addendum — keeps the emulator small; no product cost.
- Ruling: Superpowers helper scripts (sdd-workspace, task-brief, review-package) are not run; controller produces the same artifacts with plain git/awk — same outputs.
- Ruling: Task 12 (go live) and the manual backup-workflow run in Task 11 need partner accounts; deferred to the end report.
- Ruling: models — implementers Sonnet for Tasks 1, 7-11; Opus for 2-6, 6b; all reviewers Opus; final review Opus (most capable available within agreed cost; Fable excluded per partner discussion).

## Pre-flight scan
| Pair / task | Shared file or interface | Finding |
|---|---|---|
| T1 → T7 | src/lib/auth.ts (pure helpers → client calls) | consistent: T7 modifies, keeps T1 exports |
| T2 → T3,T4,T5 | is_admin(), profiles | consistent |
| T2 seed → T3 seed | supabase/seed.sql | T3 appends products; consistent |
| T4 → T5 | orders/order_admin, error prefixes `insufficient_stock:<id>:<avail>` | consistent |
| T4 → T8 | my_orders() shape, can_cancel | consistent |
| T5 → T9 | admin_orders() items include product_id | consistent with groupByProduct |
| T4,T5,T6 → T7 | error codes for friendlyError | T6 returns JSON `{error}` codes (username_taken, password_too_short, not_admin); T7 must map those too — ruling: include them |
| T6 → T6b | handleAdminUsers deps | consistent |
| T6b → T7-T11 | emulator endpoints | app limited to addendum subset |
| T3 → T10 | product-photos bucket | consistent |
| T2 | plan specifies tests/integration/signup.test.ts via GoTrue | ruling: trigger tests in DB suite; GoTrue-shaped flow tested in T6b emulator test |
| T4 | concurrency test via supabase-js | ruling: two `pg` clients calling place_order under authenticated role |
| T6 | `supabase functions serve` | ruling: handler tests (see above) |
| T11 | run backup workflow manually | deferred to go-live |
| T1..T11 self-consistency | tests vs code per task | no contradictions found |

## Progress
Task 1: implementer DONE_WITH_CONCERNS (config.jsonc instead of config.toml; accepted: CLI 3.x format) base 9eda365 head f0cd020
Task 1: complete (commits 9eda365..f0cd020, review clean; 4 Minor)
  Minor carried: M1 tests not type-checked -> Task 2; M2 seed.sql missing -> Task 2 creates; M3 invisible chars in format.ts:24 regex -> Task 2 small fix; M4 formatIST throws on invalid input -> Task 7/8 callers must not pass null.
  Note: Supabase config is supabase/config.jsonc (CLI 3.5.0).
Task 2: implementer DONE base f0cd020 head c64e5ff (added: trigger enforces email==username@residents.invalid; resident profile writes -> 42501; admin seed apt OFFICE)
Task 2: complete (commits f0cd020..c64e5ff, review clean; 5 Minor)
  Carried: M1 login-email drift via auth.updateUser -> Task 6 adds `before update of email on auth.users` guard (email must equal profile username@residents.invalid) + test; M2 resetDb schema list fixed -> any task adding a schema must extend it; M3 enable RLS on storage.buckets in shim -> Task 3; M4 weak Zara rejects.toThrow -> Task 3 tidy; M5 shim-specific constraint name -> note only.
  Ruling (T2 concern): sign-up UI must pre-check isValidUsername + username_available because real GoTrue reports trigger errors as generic "Database error" -> carried to Task 7.
Task 3: implementer DONE base c64e5ff head 475d0a5. Ruling: shim select policy on storage.buckets (my follow-up wording) differs from fresh Supabase (no policy) — app uses public URLs, no dependency — cost if wrong: none for the app.
Task 3: complete (commits c64e5ff..475d0a5, review clean; 4 Minor)
  Carried to Task 4 follow-up commit: M1 scope product_photos_select to admins (to authenticated using is_admin()) + update test; M3 drop shim buckets select policy, test bucket via asAdminDb. M2 timestamps on insert: accepted as-is (admin-only, no product impact). M4 restrict FK: already in Task 4 brief.
Task 4: implementer DONE base 475d0a5 head be755bb (can_cancel false for inactive; malformed product_id -> product_unavailable)
Task 4: complete (commits 475d0a5..be755bb, review clean; 4 Minor)
  Carried to Task 5: M1 add concurrent double-cancel test; M2 total overflow -> P0001 `order_too_large`; M3 Ruling: revoke direct INSERT/UPDATE/DELETE on order_admin from authenticated (admins go through admin_set_paid/refunded so refund rules can't be bypassed) — Task 4 tests that set paid directly must use asAdminDb or admin_set_paid. M4 can_cancel inference: allowed by spec, no action.
Task 5: implementer DONE base be755bb head c31d8e2. Notes: order_admin now select-only (UI must use admin_set_paid/refunded RPCs -> Task 9); Task 6 deactivation needs last-active-admin check with same locks.
Task 5: complete (commits be755bb..c31d8e2, review clean; 4 Minor)
  M1 -> Task 6: deactivation via security-definer public.admin_set_active with the same last_admin lock set. M2 restore overflow, M3 missing order_admin row, M4 coverage gap: accepted (cosmetic / impossible by construction).
  Ruling (Task 6 design): DB functions admin_set_username/admin_set_active hold validation, locks and last_admin; Edge Function calls them as the caller, then applies auth changes with the service key; on auth failure it reverts the profile change — keeps every rule in SQL tests — cost if wrong: brief inconsistency window, reverted.
  Ruling: "signs the user out everywhere" replaced by ban (blocks refresh/login) + active=false (blocks place/cancel immediately); supabase-js admin has no per-user global sign-out by id — residual: a deactivated user can still read their own orders until the access token expires (<=1h). Acceptable.
Task 6: implementer DONE base c31d8e2 head 7f04a35 (concern: self-deactivation + ban failure leaves inactive-not-banned)
Task 6: complete (commits c31d8e2..93da818, review clean after 1 fix round: cannot_deactivate_self + repair logging; scoped re-review approved)
  Remaining Minor (accepted, flag at go-live): set_username undo can fail if old name taken in the gap (logged with repair details); is_admin/set_password non-atomic window; email trigger blocks dashboard email edits (intended). UI (Task 10) must hide Deactivate on the admin's own row.
Task 6b: implementer DONE base 93da818 head 3ffa64e (GoTrue error shape by api-version header; 501 outside subset; db/emulator projects must not run in parallel)
Task 6b: complete (commits 93da818..5cfb263, review clean after 1 fix round: storage traversal, functions CORS, long bans; scoped re-review approved)
  Remaining Minor (test-only, accepted): signup duplicate race 500 vs 422; overload ambiguity. Emulator URL http://127.0.0.1:54321, deterministic anon key (see task-6b-report.md).
Task 7: dispatched (Sonnet) base 5cfb263
Task 7: implementer DONE base 5cfb263 head 7a4e2bd (build warning INEFFECTIVE_DYNAMIC_IMPORT)
Task 7: minor (deferred): profile not refetched on same-user re-login (stale role/active) — AuthProvider.tsx:32-47
Task 7: minor (deferred): profile fetch error has no retry — AuthProvider.tsx:39
Task 7: minor (deferred): RequireRole state.from unused by LoginPage
Task 7: minor (deferred): sign-up apartment pre-check doesn't normalise ("-" passes) — auth.ts:56
Task 7: fix round 1/5 (2 addressed pending re-review — friendlyErrorAsync for FunctionsHttpError; static supabase import/no build warning; commits 7a4e2bd..cfda217)
Task 7: fix round 2/5 (1 addressed — env for db/emulator projects; commits cfda217..4951b77). Task 7: complete (commits 5cfb263..4951b77, review clean after 2 fix rounds)
Task 8: implementer DONE base 4951b77 head 88102d4 (useCart in its own file; tests create fresh residents)
Partner instruction (resume): follow web-stack skill. Active: superpowers process, smallest-change, motion rules (reduced-motion, transform/opacity, minimal), verification incl. mobile-width browser check. Skipped (not installed): rtk, graphify, ponytail, taste, landing-page-design, DESIGN.md lib, gsap/lenis/react-bits skills, figma-designer.
Task 8: review approved (0 Crit/Imp). Ruling: web-stack mobile-width verification is a partner rule -> fix round 1 adds 390px overflow checks + screenshots + focus-visible; folded in Minor 1 (qty input), 2 (cancel buttons during busy), 4 (alt="") as cheap phone-usability fixes.
Task 8: minor (deferred): refetch error can overwrite not_cancellable message — MyOrdersPage.tsx:162; empty-cart + error rendering — CartPage.tsx:494
Task 8: fix round 1/5 (4 addressed; commits 88102d4..92c95ba). Task 8: complete (commits 4951b77..92c95ba). Deferred: product-photo layout at 390px unchecked (no seed photos) -> Task 10 mobile check covers it after a photo upload.
Task 9: dispatched (Sonnet) base 92c95ba
Task 9: implementer DONE base 92c95ba head 86cb639 (grouped views read-only; filter panel collapsible)
Task 9: review Needs fixes (Important: cancelled orders inflating grouped totals). Ruling: folded Minor 2-5 (stale responses, refund-due filter on By views, vanishing selected option, From>To hint) into round 1 as cheap admin-facing fixes.
Task 9: fix round 1/5 dispatched -> commits 86cb639..b2a0d61
Task 9: fix round 1/5 (4 addressed). Task 9: complete (commits 92c95ba..b2a0d61). Minor (deferred): Refresh spinner can clear early while a newer request is in flight — AdminLayout reload().
Task 10: dispatched (Sonnet) base b2a0d61
Task 10: implementer DONE base b2a0d61 head a7a8ad1 (Remove admin also hidden on own row; HEIC may fail resize)
Task 10: review Needs fixes (Important: stale stock input could overwrite real stock). Ruling: folded Minor 2,3,4,6,7 (Enter-save, dirty compare, form error clear, skip orders fetch, new-password) into round 1. Minor (deferred): orphaned photo uploads on failed save / old photo left on replace; AdminLayout indentation.
Task 10: fix round 1/5 -> commits a7a8ad1..ae5abcb
Task 10: fix round 1/5 (6 addressed). Task 10: complete (commits b2a0d61..ae5abcb). Minor (deferred): dirty-draft-vs-server-change edge untested (admin's typed value wins — acceptable).
Task 11: implementer DONE_WITH_CONCERNS base ae5abcb head 6ada894 (chunk warning limit raised to 700; db push --remote; functions deploy --use-api; dashboard labels from memory)
Task 11: review Needs fixes (Important: backups must be private; iOS status bar; restore rehearsal). Folded Minor 4-7. fix round 1/5 -> 6ada894..0aeed9a
Task 11: fix round 1/5 (7 addressed). Task 11: complete (commits ae5abcb..0aeed9a)
Final review: 0 Critical, 2 Important (admin_orders capped at 1000 rows by PostgREST max_rows; product edit overwrites live stock), 7 Minor. Ruling: one Opus fix wave with Important 1-2 + Minor 3-8 + cheap triage items (profile Retry, sign-up apartment pre-check normalise, drop RequireRole state.from); emulator gains max_rows cap for fidelity. Minor 9 (backups as 30-day artifacts vs "private repo") -> surface to partner.
Final fix wave: commits 0aeed9a..1393afc (11 findings). Remaining notes: my_orders still set-returning (cap only at >1000 orders per resident); LoginPage shows no message if profile load fails right after login.
PARTNER CHANGE REQUEST (mid-run): groups with per-group product lists/prices/stock; customers can be in several groups and pick one per order; sign-up = name + phone + password + optional address, login by phone; statuses pending/fulfilled/cancelled + paid + refunded; customer may cancel any pending order (paid -> refund due); admin ping on new sign-ups; orders viewable by group. -> brainstorm v2 design, then plan.
v1 final fix wave re-review: Approved. v1 branch complete at 1393afc. v2 design drafted + builder check; 4 gaps settled as my calls (neutral cancel wording keeps paid hidden; no live data; removed members can cancel own pending; reopen re-checks stock only; alert = non-admin active no-group not-dismissed). Awaiting partner approval of v2.
v2 revised per partner: master products with shared total stock; per-group listings with group price + on/off; order lines record product, group, group price.
