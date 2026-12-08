# Community Order App: Design

Date: 2026-12-08
Owner: Riyan (the "admin" below)
Status: draft for approval

## 1. Intent

A private ordering app for one residential community of about 150 people who all know each other. Residents browse the products on offer, place orders, see their own orders and cancel them while they are still pending. Payment happens offline, in person. The admin sees every order, sorts them by apartment or by product, marks them paid and completed, and keeps the product list and stock up to date.

The app replaces informal ordering (messages, lists) with one place where both sides can see what was ordered and what state it is in.

## 2. Goals

- Works on iPhone and Android from one build, installable to the home screen.
- Residents sign up themselves with a username, password, name and apartment number. No email, no Google login.
- Residents place multi-item orders, see their order history and status, and cancel pending orders.
- Placing an order reduces available stock immediately. Cancelling returns it.
- The admin manages everything from screens inside the app, without opening the Supabase dashboard for day-to-day work.
- Runs on free tiers.

## 3. Non-goals

- Online payment of any kind.
- Native App Store or Play Store apps.
- Email, SMS or push notifications.
- Residents editing a placed order. They cancel and order again.
- Admin approval of new accounts.
- Delivery scheduling, slots, or addresses beyond the apartment number.
- Multiple communities, multiple languages, discounts, coupons.

## 4. Anti-goals (failure even if it "works")

- A resident can see another resident's orders, details, or any paid status, including their own, by any route (app screens or direct API calls).
- A resident can change stock, prices, products, order status (other than cancelling their own pending order) or the paid flag, by any route.
- Stock goes below zero, two people both get the last unit, or a cancellation returns stock twice.
- The admin has to use the Supabase dashboard or write SQL for routine tasks.
- Any flow depends on sending an email.

## 5. Constraints

- Scale: about 150 resident accounts, a handful of admins, low traffic.
- Hosting: Cloudflare Pages free plan (commercial use allowed). Not Vercel Hobby, which forbids commercial use.
- Backend: Supabase free plan. Free projects pause after 7 days without activity; the admin accepts this because the app has weekly traffic, and a paused project is restored with one click.
- Supabase free has no automatic backups, so the build includes its own nightly backup.
- Mobile-first. Must be fully usable on a small phone screen.

## 6. Approaches considered

1. **Installable web app (PWA) on Supabase and Cloudflare Pages.** One build for all phones, instant updates, free hosting, no store review. **Chosen** by the admin.
2. **Native store apps (Expo).** $99 a year for Apple, $25 once for Google plus a 14-day, 12-tester closed test for a new personal Google account, review on every update, and a real risk that Apple rejects an app only a closed community can use. Too much friction for 150 neighbours.
3. **No-code (Google Forms and Sheets, Glide and similar).** Fastest to start, but per-user privacy, pending-only cancellation and stock updates are fragile or need paid plans.

Backend alternatives considered and rejected: Firebase (does not pause, but its database fits the stock and cancellation rules less cleanly) and Appwrite (also pauses idle free projects after a week, so no gain).

## 7. Decided design

### 7.1 Accounts

Two roles: **resident** and **admin**. A user is an admin if their profile has the admin role; there can be more than one. The first admin is set by hand once at setup. After that, any admin can make another user an admin or remove admin rights from the Residents screen. The last remaining admin cannot be demoted, and no resident can grant themselves the role by any route. (My call.)

**Resident sign-up** collects:
- Username: what they log in with. Unique, case-insensitive ("Meera" and "meera" are the same username). If taken, they choose another.
- Password.
- Full name.
- Apartment number: free text (e.g. "4B", "A-102"). Not used for login; used to sort and group orders. On save it is tidied to a standard form (capitals, spaces and hyphens removed), so "4b", "4 B" and "4-B" all become "4B" and group together. The admin can correct any entry. (My call.)

Accounts are active immediately, with no approval step. Anyone with the link can sign up; the admin accepts this because the community is small and the apartment number identifies people.

**Login** is username and password.

**Email-free auth (implementation decision).** Supabase Auth needs an email-shaped identifier. The app derives one from the username (for example `meera@residents.invalid`) and never shows it. Email confirmation is turned off, so Supabase never sends mail and the email rate limit never applies.

**Forgotten passwords:** residents cannot reset their own. The admin sets a new password from the admin screens and tells them in person.

**Admin can, for any resident:** edit name, apartment number and username (the resident then logs in with the new username), set a new password, and deactivate or reactivate the account. A deactivated resident cannot log in; their past orders remain visible to the admin.

### 7.2 Products

Each product has: name, price, optional description, optional photo, available stock (whole number, 0 or more), and a shown/hidden switch.

- Residents see only shown products. A shown product with stock 0 appears as "Out of stock" and cannot be ordered.
- The admin can add products, edit any field, set stock to any number at any time, and hide a product.
- Products that have ever been ordered are hidden, never deleted, so order history stays intact. Products never ordered may be deleted. (My call.)

### 7.3 Orders

- An order holds one or more lines; each line is a product and a quantity (1 or more). Residents build a cart, then place the order. (My call: multi-item orders, which the admin did not object to.)
- Each line stores the product name and unit price at the moment of ordering, so later price or name edits do not change past orders. The order stores its total.
- Statuses: **pending**, **completed**, **cancelled**. New orders are pending.
- Separate **paid** flag (yes/no), set only by the admin, visible only to admins. Residents never see it, including on their own orders.
- The admin marks "completed" by hand after payment is done. Status and paid are independent; the app does not link them.
- **Paid orders cannot be cancelled by the resident.** On a pending order the admin has marked paid, the resident's cancel button is replaced by the line "Contact us to cancel this order". The app shows nothing else that hints at payment.
- **Refunded** flag (yes/no), admin-only like paid. It applies to orders that are both paid and cancelled. Such an order shows as "Refund due" to admins until they tick refunded. If the admin unticks paid or moves the order out of cancelled, the refund flag no longer applies.

### 7.4 Stock rules

These rules are enforced in the database, not only in the app screens:

1. Placing an order checks every line against available stock and subtracts the quantities in one step. If any line exceeds stock, the whole order is refused, nothing is subtracted, and the resident sees which item is short and how many are left.
2. Concurrent orders cannot both take the same last unit.
3. Moving an order into **cancelled** (by the resident or the admin) returns its quantities to stock, exactly once.
4. Moving an order out of **cancelled** back to pending or completed (admin only) takes the quantities again, and is refused if stock is insufficient.
5. Pending to completed, and completed to pending, do not touch stock.
6. When the admin sets a stock number by hand, that number is the new available stock. It is not adjusted for pending orders, which have already been subtracted.

### 7.5 Who can do what

| Action | Resident | Admin |
|---|---|---|
| See shown products | yes | yes, plus hidden ones |
| Place an order | yes | not needed |
| See orders | own only | all |
| Cancel an order | own, only while pending and not paid | any, any status, paid or not |
| Change status to pending or completed | no | yes |
| See or set paid and refunded | no | yes |
| Edit products and stock | no | yes |
| See or edit residents | own profile view only | all |

A resident cannot edit their own name, apartment or username; they ask the admin. (My call, keeps apartment-based sorting trustworthy.)

### 7.6 Resident screens

- **Sign up / Log in.**
- **Products:** list with name, price, photo, stock state, and an add-to-cart control with quantity.
- **Cart:** lines, quantities, total, "Place order".
- **My orders:** newest first, each with date and time, items, total and status. Pending orders that are not paid show a "Cancel order" button with a confirmation step. Pending orders that are paid show "Contact us to cancel this order" instead.

### 7.7 Admin screens

Visible only to admins, reached from the same app after login.

- **Orders (list):** every order, newest first, showing order number, date and time, resident name, apartment, items, total, status and paid. Status, paid and (on paid, cancelled orders) refunded can be changed directly in the list. Filters: status, paid, refund due, apartment, resident, date range. Search by resident name or username.
- **By apartment:** orders grouped under each apartment, apartments in natural order (so "2A" comes before "10A"), each group showing its orders, items and a group total.
- **By product:** one row per product with the total quantity ordered, expanding to show who ordered it: resident name, apartment, quantity, order number and status.
- The apartment and product views default to **pending orders only**, with a switch to include completed and cancelled ones and the same date-range filter as the list. (My call: pending is what the admin acts on.)
- **Resident detail:** profile plus full order history.
- **Products:** list with inline stock and shown/hidden controls, edit form for all fields, add product.
- **Residents:** list with name, apartment, username, active state; edit, set password, deactivate or reactivate.

All dates and times shown in IST. Prices shown in rupees (₹). (My calls.)

### 7.8 Platform

- Single-page web app, installable as a PWA (manifest, icons, opens full-screen from the home screen), hosted on Cloudflare Pages.
- Supabase for the database, auth and photo storage.
- Admin-only actions that need elevated rights (changing a username, setting a password, deactivating an account) run on the server through Supabase Edge Functions that check the caller is an admin. The elevated key never reaches the browser.
- Nightly backup: a scheduled GitHub Actions job dumps the whole database to a private GitHub repository the admin owns.

### 7.9 Testing

- Database tests prove every rule in 7.4 and every row of 7.5, including attempts that bypass the app and call the API directly as a resident. They include a resident trying to cancel their own paid pending order (refused), and a resident trying to read paid or refunded through any route (refused).
- Browser tests (Playwright) walk through: sign up, log in, order, see the order, cancel it; admin changes status and paid, views by apartment and by product, edits stock and a product, edits a resident and resets a password.
- Tests use two resident accounts and one admin account.

## 8. Left to the builder

- Front-end framework and component choices, file structure, styling and visual design (aim for clean, readable, large touch targets).
- Exact username rules (allowed characters, length) and minimum password length, within Supabase's limits.
- How the derived internal email is built from the username, as long as it is never shown and survives username changes.
- Photo size limits and image resizing.
- Whether admin lists refresh live or on pull-to-refresh.
- Order number format.
- Backup retention period.
