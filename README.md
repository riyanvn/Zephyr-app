# Zypher — Community Orders

A private ordering web app for a community (about 150 customers). Customers sign up with their name, 10-digit Indian mobile number, password and an optional address. An admin adds each customer to one or more delivery groups. Customers see only the products offered in their groups at that group's price, pick a group when ordering, view their orders, and can cancel any pending order. Payment happens offline; the app only records it.

Customers can install it on their phone like an app. It runs on free plans: Supabase (database, logins, photos) and Cloudflare Pages (the website). Nothing in it sends email.

You need accounts on Supabase, Cloudflare and GitHub, plus Node.js 22 on your computer.

## 1. One-time setup

### 1.1 Create the database

1. Go to supabase.com and create a new project on the **Free** plan. Choose a region near your customers. Save the database password somewhere safe.
2. On your computer, open a terminal in this folder and run `npm install`.
3. Run `npx supabase login`. A browser opens. Approve it.
4. Run `npx supabase link --project-ref <ref>`. The ref is the 20 letters in your project's dashboard URL. If asked, enter the database password.
5. Run `npx supabase db push --remote`. This creates all tables, rules and the photo storage.

Never run `db push` with `--include-seed`. The file `supabase/seed.sql` holds fake test data and is only for tests. A normal `db push` does not run it (the CLI's help lists the seed as an extra flag, `--include-seed`). Leave that flag alone.

### 1.2 Login settings

In the Supabase dashboard, go to **Authentication**, then **Sign In / Providers**.

1. Under **User Signups**, switch **Allow new users to sign up** on.
2. Under **Email**, switch **Confirm email** off. Customers have no real email address, so nobody could confirm.
3. "Secure email change" can stay as it is. It makes no difference here, because the admin function confirms changes itself.

### 1.3 Deploy the functions

`admin-users` lets the admin set a customer's mobile number, password and active state. `login` lets people log in with their username (a mobile number works without it).

1. Run `npx supabase functions deploy admin-users --use-api`. The `--use-api` part means Docker is not needed.
2. Set no secrets. Supabase gives every function `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` on its own. To check: dashboard, **Edge Functions**, then **Secrets**. Those three should be listed. If one is missing, add it there with the value from **Project Settings**, then **API**.
3. Run `npx supabase functions deploy login --use-api --no-verify-jwt`. People calling it are not signed in yet.
4. In **Edge Functions**, confirm `admin-users` and `login` show as deployed.

### 1.4 Make the first admin

1. Open the app (after step 1.5 below) and sign up with your own mobile number like any customer. This is also go-live check 1 (section 7): if the sign-up fails, fix that before anyone else signs up.
2. In the Supabase dashboard open **SQL Editor** and run this, with your own 10-digit mobile number:

```sql
update public.profiles set role = 'admin' where phone = '<your 10-digit mobile>';
```

3. Log out and log in again. You now see the admin screens.

### 1.5 Put the website online

1. Put this code in a **private** GitHub repository before running backups (see section 2).
2. In Cloudflare, go to **Workers & Pages**, then **Create**, then **Pages**, then **Connect to Git**. Pick the repository.
3. Build command: `npm run build`. Output directory: `dist`.
4. Add these variables:
   - `VITE_SUPABASE_URL`: from Supabase, **Project Settings**, **API**, the Project URL.
   - `VITE_SUPABASE_ANON_KEY`: from the same page, the `anon` public key.
   - `NODE_VERSION`: `22`
5. Save and deploy. Your address looks like `your-project.pages.dev`.
6. If you change a variable later, redeploy. The values are built into the site.

Every push to the main branch deploys again by itself.

## 2. Daily backups

A GitHub job saves a copy of the database every day at 03:00 India time. Copies are kept for 30 days.

**The repository must be private for backups to run.** The workflow enforces `if: github.event.repository.private` and skips itself on a public repository. The backup holds every customer's details (names, phone numbers, addresses) and their password hashes. On a public repository, anyone logged in to GitHub could download workflow artifacts, and public repositories also disable scheduled jobs after 60 days without activity.

1. Make sure your GitHub repository is **Private** (Settings → Danger Zone → Change repository visibility).
2. In Supabase, click **Connect** at the top of the dashboard. Choose **Session pooler** and copy the connection string. Replace `[YOUR-PASSWORD]` with your database password. (Use the pooler one. GitHub cannot reach the direct address.)
3. In GitHub, open the repository, then **Settings**, **Secrets and variables**, **Actions**, **New repository secret**. Name it `SUPABASE_DB_URL` and paste the string.
4. Go to the **Actions** tab, pick **Database backup**, and press **Run workflow**. Run it once now to prove it works.
5. When the run turns green, open it. The backup is under **Artifacts**, named `db-YYYY-MM-DD`. Download it and unzip it to get the `.dump` file.

Check the Actions tab now and then. A red run means no backup that day.

### Restoring a backup

Restoring is risky and has not been tested on a real project. Rehearse it once (go-live check 9) before you ever need it.

Restoring over the live project overwrites what is in the database now. Everything added since the backup is lost. The backup also contains Supabase's own tables (logins, storage), so you will see errors about objects Supabase owns. Those errors are expected. With `--clean`, a failed restore can leave tables dropped. So when you can, restore into a **new, empty Supabase project** (run `db push --remote` on it first, then point the app at it) and keep the old one until the new one works.

1. Install the PostgreSQL 17 client tools on your computer (they include `pg_restore`).
2. Run:

```
pg_restore --clean --no-owner -d <url> <file>
```

`<url>` is the session pooler string of the project you are restoring into. `<file>` is the unzipped `.dump` file.

Photos in Storage are not part of the backup. Only the database is.

## 3. If the project is paused

Free Supabase projects pause after a week with no activity. The app then shows errors.

1. Open the Supabase dashboard and click your project.
2. Press **Restore project** and wait a few minutes.
3. Reload the app.

Pausing does not delete data. To avoid it, keep the app in use, or upgrade the project.

## 4. How customers install the app

Send them the website address.

- **iPhone:** open it in Safari, tap the **Share** button, then **Add to Home Screen**.
- **Android:** open it in Chrome, tap the **menu** (three dots), then **Install app** or **Add to Home screen**.

The icon then opens the app full screen. Updates arrive on their own.

To change the app's name, edit `name` and `short_name` in `vite.config.ts` (`short_name` is the label under the icon). To change the logo or icons, replace `docs/superpowers/assets/zypher-logo.jpg` (or edit `scripts/make-icons.mjs`) and run `node scripts/make-icons.mjs`.

## 5. Everyday admin tasks

- **New sign-up alert:** When a new customer signs up, a badge appears on **Customers** and a banner shows at the top of admin screens (`N new customer(s) need a group`). Tap it to assign them a group directly from their row, or tap **Dismiss**.
- **Groups and price lists:** Open **Groups** to create or rename a group, add/remove members (search by name or mobile number), and manage that group's product listings, prices, and on/off availability. A group that already has orders cannot be deleted (rename it instead).
- **Master products and shared stock:** Open **Products** to add/edit products, set the shared total stock inline, archive/activate products, and see or edit which groups each product is listed in. A product that has been ordered cannot be deleted; archive it instead (archiving removes it from every group at once).
- **See new orders:** **Orders**. Filter by status (`Pending`, `Fulfilled`, `Cancelled`), paid, refund due, group, customer, or dates, or search by customer name or phone.
- **Order for a customer:** press **+ New order**, choose the customer, then one of their groups, type the quantities and press **Place order**. It is that customer's order in every way: group prices, stock is taken, it appears under their **Your orders** as waiting for confirmation, like any new order, and either of you can cancel it as usual. Only active customers are listed.
- **Find orders to confirm:** set **Confirmation** (under **Month**) to **Not confirmed** to list the pending orders still waiting for you. They leave the list when you confirm or cancel them. **Confirmed** lists the ones you have confirmed.
- **Confirm a new order:** press **Confirm order** on it. The customer then sees **Order confirmed** under **Your orders** (until then, **Waiting for confirmation**). Nothing else changes: you can still edit it, and it can still be cancelled.
- **Delete an order:** press **Delete order** under it and confirm. It disappears for you and the customer and from all totals. Stock is not changed: to put a pending order's items back on sale, cancel it before deleting it. A copy is kept in the database table `deleted_orders`, which the app itself cannot read.
- **Mark an order paid, fulfilled or cancelled:** Open it in **Orders**. Paid, Refunded, Fulfilled and Cancelled ask for the date first; it is today's unless you change it.
- **Correct a date:** Open **Order dates** under the order. It lists when it was placed, fulfilled, cancelled, paid and refunded; change any that has happened and press **Save dates**.
- **Change what was ordered:** Open **Edit quantities** under the order. Set an item to 0 if there is none to deliver.
- **A month, or unpaid orders only:** pick a month in **Month** (it fills the date filters), or tick **Unpaid only**. Both work on Orders, By group, By customer and By product.
- **Totals:** above every order view: number of orders, revenue and money still to collect for what is on screen (cancelled orders not counted). Open **Month by month** for the same per month; tap a month to see it.
- **Cancelled orders:** hidden by default. Tick **Show cancelled orders** to list them separately; a notice appears when a hidden one still needs a refund.
- **Plan packing and delivery:** **By group** and **By customer** (orders under each group or customer, with totals, editable as in **Orders**) and **By product** (total quantity and price across all groups, expanding to a per-group breakdown and buyers).
- **Refund due:** An order that was paid and then cancelled (by either the admin or the customer) is marked **Refund due**. Arrange the refund offline, then tick **Refunded**.
- **Customers:** Open **Customers** and tap a customer to edit their name, address, mobile number (which updates their login), password, group memberships, admin role, or active state, and view their order history.

## 6. Running the tests (for developers)

The tests need Postgres running locally on port 54322 (see `docs/superpowers/plans/2026-12-08-test-environment-addendum.md`). Run them one after another, never at the same time, because they share one test database.

1. `npm run test:unit`
2. `npm run test:db`
3. `npm run test:emulator`
4. `npm run test:e2e` (needs Google Chrome; it also builds the app and tests the install files)

## 7. Go-live checks

The tests run against a local imitation of Supabase. These things could only be checked on the real one. Do them once after setup, with a throwaway customer.

1. **Do this one first, before any customer signs up.** Sign up and log in with a 10-digit mobile number. Your own sign-up in step 1.4 is the first chance, so check it there, and do not share the address until it works. A bad sign-up (taken phone, invalid phone) should show a plain error, not a crash. Supabase may say "Database error" for trigger errors.

   Why first: every login uses a hidden email made from the 10-digit phone, like `9876543210@residents.invalid`. If Supabase refuses that address, nobody can sign up. If you only find out after customers have joined, changing the ending means moving every customer's login email to the new one.

   If Supabase refuses it, change `@residents.invalid` to an ending it accepts, all in one commit, before launch. It appears in these places:
   - `src/lib/auth.ts`, in `phoneToEmail`;
   - `supabase/migrations/0001_profiles.sql`, in `handle_new_user`;
   - `supabase/migrations/0005_accounts.sql`, in `enforce_email_matches_phone` (the trigger that keeps the login email in step with the phone when `admin_set_phone` changes it);
   - `supabase/functions/admin-users/handler.ts`, in `LOGIN_DOMAIN`.

   The test data (`supabase/seed.sql`) and the tests use it too, so search the whole project for `residents.invalid`. The two triggers already exist in your database after `db push`, and editing an old migration does not run it again. So put the two changed functions (`create or replace function ...`) in a new migration file and run `npx supabase db push --remote` again. Then deploy the admin function again (step 1.3), and delete the test accounts made with the old ending in **Authentication**, **Users**.
2. Change a customer's mobile number from the admin screen, then log in with the new number. This checks the trigger on `auth.users`.
3. Admin function, end to end: change a mobile number, set a password, switch a customer off, switch them on. Each should work and the customer should be able to log in only when switched on.

   Newer Supabase projects call their keys **Publishable** and **Secret** instead of `anon` and `service_role`, and may sign logins with asymmetric JWT keys. If the admin screens get a 401 error from `admin-users`, compare the key names in **Project Settings**, **API Keys** with the three listed in step 1.3, and check the function's JWT verification setting in **Edge Functions**, `admin-users`, **Details**.
4. Upload a product photo as admin and list the product in a group. It should show up in the shop for a customer in that group, and a customer should not be able to list the photo folder or query `products`, `groups`, `group_members`, or `group_products` directly.
5. Order more than the stock. The app should say there is not enough stock. Try to delete a product that has orders, or a group that has orders. Both should refuse with advice to archive / rename instead.
6. Upload a photo taken on an iPhone (HEIC) and check it displays.
7. Confirm the migrations ran cleanly on Postgres 17: `npx supabase db push --remote` ended without errors.
8. Make the GitHub repository private, run the backup once by hand (section 2), and open the downloaded file with `pg_restore --list <file>`.
9. Rehearse a restore: create a throwaway Supabase project, run `pg_restore --clean --no-owner -d <its url> <file>` with a downloaded backup, and check the tables and logins arrive. Delete the project afterwards.
10. On your `pages.dev` address, open `/orders` directly and reload it. It should show the login page, not an error.
