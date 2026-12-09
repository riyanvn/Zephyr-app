# Admin Excel Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Allow admins to download order records as a multi-sheet `.xlsx` Excel workbook with both **Download all** and **Download filtered** options.

**Architecture:** Extract pure workbook row/column shaping in `src/lib/exportOrders.ts` (`buildOrderWorkbookData`) with a dynamic-imported browser download trigger (`downloadOrdersExcel` via `write-excel-file/browser`) so customer routes pay zero bundle cost. Add `Download all (.xlsx)` and `Download filtered (.xlsx)` buttons in `AdminLayout.tsx`: "all" fetches `fetchAdminOrders(null, null)` unconditionally; "filtered" exports the active filtered `orders` array directly.

**Tech Stack:** TypeScript, `write-excel-file`, React 19, Vitest, Playwright.

## Global Constraints

- Keep phone numbers formatted as strings (`type: String`) so Excel never converts 10-digit Indian mobile numbers to scientific notation.
- Always support both **Download all (.xlsx)** (`fetchAdminOrders(null, null)`) and **Download filtered (.xlsx)** (`orders` currently shown under filters).
- Accessibility: clear visible button labels (`Download all (.xlsx)` / `Download filtered (.xlsx)`), `min-h-11` targets, errors via `ErrorNote` (`role="alert"`), zero horizontal overflow at `390x844`, zero axe violations.

---

### Task 1: Export helper (`src/lib/exportOrders.ts`) & unit tests (TDD)

**Files:**
- Create: `src/lib/exportOrders.ts`
- Create: `tests/unit/exportOrders.test.ts`

- [ ] **Step 1: Write failing unit tests in `tests/unit/exportOrders.test.ts`** covering `Orders` summary sheet, `Order items` line breakdown sheet, string phone type, rupee numeric values (`total_paise / 100`), status labels, paid/refunded flags, empty input, and `excelFilename`.
- [ ] **Step 2: Run `npm run test:unit` and verify failure.**
- [ ] **Step 3: Implement `src/lib/exportOrders.ts` and verify unit tests pass.**

### Task 2: Admin UI trigger & Playwright E2E verification (TDD)

**Files:**
- Modify: `src/features/admin/AdminLayout.tsx`
- Modify: `tests/e2e/admin-orders.spec.ts`

- [ ] **Step 1: Add failing E2E test in `tests/e2e/admin-orders.spec.ts`** verifying `Download all (.xlsx)` and `Download filtered (.xlsx)` trigger `.xlsx` downloads (`zephyr-orders-all-*.xlsx` / `zephyr-orders-filtered-*.xlsx`), export expected order sets, show an error alert if `admin_orders` fails, and keep `390x844` zero overflow + zero axe violations.
- [ ] **Step 2: Run `admin-orders.spec.ts` and verify failure.**
- [ ] **Step 3: Add `Download all (.xlsx)` and `Download filtered (.xlsx)` buttons + handlers in `AdminLayout.tsx` and verify `admin-orders.spec.ts` passes.**

### Task 3: Full verification, commit, push, and Cloudflare Pages deploy

- [ ] Run `build`, `oxlint`, `test:unit`, `test:db`, `test:emulator`, `test:e2e`.
- [ ] Update `docs/superpowers/HANDOFF-LOG.md`, commit, push `build/order-app`, and verify live Cloudflare Pages deployment.
