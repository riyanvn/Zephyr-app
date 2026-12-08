# SDD ledger — plan: docs/superpowers/plans/2026-12-08-v2-groups.md
Specs: v1 design + v2 design (v2 wins). Addendum: test-environment-addendum.md. Branch build/order-app, v2 starts at e2361c1.
Partner instructions: build through without questions; flag at end; web-stack rules; priority simple, accessible, maintainable.
Rulings carried from v1 ledger (.superpowers/sdd/order-app/progress.md) still apply (environment, emulator, models).
Ruling: edit migrations 0001-0006 in place (nothing deployed) so the schema reads as one coherent v2 design — cost if wrong: none while undeployed.
Ruling: customers reach products/prices/groups only via jsonb RPCs; no direct customer table access — avoids cross-group price leaks and row caps.
Ruling: accessibility enforced by axe (zero serious/critical) in every UI task's e2e.
Ruling: models — Tasks 1-2 Opus (security/stock), 3-7 Sonnet; reviewers Opus; scoped re-reviews Sonnet.
Pre-flight: T1 changes SEED shape and auth helpers consumed by T2-T6; T2 jsonb RPC shapes consumed by T4-T6; errors.ts mappings for not_in_group / product_unavailable / phone codes owned by T3-T4; e2e expected red between T1 and T6 (UI catches up) — reviewers told.
## Progress
Partner: GitHub repo riyanvn/Zephyr-app (PUBLIC by partner's explicit choice). Pushed main + build/order-app at e2361c1. Push after every completed task.
Ruling (partner choice: keep public): backup workflow must run only when the repo is private (`if: github.event.repository.private`) -> added to Task 7; README states why. Until then the job cannot leak data because SUPABASE_DB_URL is unset (job stops at `test -n`).
Handoff: commit docs/superpowers/HANDOFF-PROMPT.md + docs/superpowers/ledger/ copies after Task 1 lands (avoid committing while an implementer works in the tree).
v2 Task 1: implementer DONE_WITH_CONCERNS base e2361c1 head 3f037f5 (SEED_PHONES separate; apartments.ts keeps compareApartments; adminApi still old calls -> Task 6; Unicode spaces rejected by both normalisers)
v2 Task 1: complete (fixed normalize_phone ASCII whitespace in 0001_profiles.sql for PG17/macOS C.UTF-8 parity + platform Chrome path in playwright.config.ts; unit 75/75, db 221/221, emulator 37/37, build & lint green; e2e deferred to T3-T6)
v2 Task 2: complete (groups, master products with shared stock, group_products, jsonb RPCs my_groups/group_catalogue/my_orders/admin_customers, v2 seed; db 252/252, emulator 36/36, unit 75/75, build & lint green)
v2 Task 3: complete (phone LoginPage/SignUpPage, no-group message in ProductsPage, Layout <main> & stone-600 contrast, @axe-core/playwright + a11y.ts helper; auth.spec.ts 10/10, build & lint green)
v2 Task 4: complete (my_groups/group_catalogue/place_order(p_group_id,p_items), cart-v2 + last-group-v2, group switcher + switch confirmation, MyOrdersPage group_name + v2 cancel copy, Fulfilled status; unit 76/76, db 252/252, emulator 36/36, e2e auth+shop+mobile-shop 18/18, build & lint green)
v2 Task 5: complete (groupByGroup, groupByProduct byGroup+unitPricePaise, ByGroupPage, OrdersPage, AdminLayout Group/Customer/phone/Fulfilled filters; unit 76/76, e2e admin-orders 7/7, build & lint green)
v2 Task 6: complete (CustomersPage/CustomerDetailPage, GroupsPage/GroupDetailPage, master ProductsAdminPage+ProductForm with listings, 6 tabs + Customers badge + signup alert banner; unit 76/76, db 252/252, emulator 36/36, e2e 35/35, build & lint green)
v2 Task 7: complete (deleted apartments.ts, added private-repo guard to backup.yml, updated README.md for v2; unit 76/76, db 252/252, emulator 36/36, e2e 35/35, build & lint green)
