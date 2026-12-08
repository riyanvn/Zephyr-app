# Community Orders

A small web app for a residential community. Residents sign up with a username, browse products, and place orders. The admin sees every order, marks them paid, manages stock and products, and looks after residents. Payment happens offline. The app only records it.

Residents can install it on their phone like an app. It runs on free plans: Supabase (database, logins, photos) and Cloudflare Pages (the website). Nothing in it sends email.

You need accounts on Supabase, Cloudflare and GitHub, plus Node.js 22 on your computer.

## 1. One-time setup

### 1.1 Create the database

1. Go to supabase.com and create a new project on the **Free** plan. Choose a region near your residents. Save the database password somewhere safe.
2. On your computer, open a terminal in this folder and run `npm install`.
3. Run `npx supabase login`. A browser opens. Approve it.
4. Run `npx supabase link --project-ref <ref>`. The ref is the 20 letters in your project's dashboard URL. If asked, enter the database password.
5. Run `npx supabase db push --remote`. This creates all tables, rules and the photo storage.

Never run `db push` with `--include-seed`. The file `supabase/seed.sql` holds fake test data and is only for tests. A normal `db push` does not run it (the CLI's help lists the seed as an extra flag, `--include-seed`). Leave that flag alone.

### 1.2 Login settings

In the Supabase dashboard, go to **Authentication**, then **Sign In / Providers**.

1. Under **User Signups**, switch **Allow new users to sign up** on.
2. Under **Email**, switch **Confirm email** off. Residents have no real email address, so nobody could confirm.
3. "Secure email change" can stay as it is. It makes no difference here, because the admin function confirms changes itself.

### 1.3 Deploy the admin function

This function lets the admin set a resident's username and password.

1. Run `npx supabase functions deploy admin-users --use-api`. The `--use-api` part means Docker is not needed.
2. Set no secrets. Supabase gives every function `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` on its own. To check: dashboard, **Edge Functions**, then **Secrets**. Those three should be listed. If one is missing, add it there with the value from **Project Settings**, then **API**.
3. In **Edge Functions**, confirm `admin-users` shows as deployed.

### 1.4 Make the first admin

1. Open the app (after step 1.5 below) and sign up with your own username like any resident. This is also go-live check 1 (section 7): if the sign-up fails, fix that before anyone else signs up.
2. In the Supabase dashboard open **SQL Editor** and run this, with your own username:

```sql
update public.profiles set role = 'admin' where username = '<your username>';
```

3. Log out and log in again. You now see the admin screens.

### 1.5 Put the website online

1. Put this code in a **private** GitHub repository. It must not be public (see section 2).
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

**The repository must be private.** The backup holds every resident's details and their password hashes. On a public repository, anyone logged in to GitHub can download the backup files. Public repositories also switch off scheduled jobs after 60 days without activity.

1. In Supabase, click **Connect** at the top of the dashboard. Choose **Session pooler** and copy the connection string. Replace `[YOUR-PASSWORD]` with your database password. (Use the pooler one. GitHub cannot reach the direct address.)
2. In GitHub, open the repository, then **Settings**, **Secrets and variables**, **Actions**, **New repository secret**. Name it `SUPABASE_DB_URL` and paste the string.
3. Go to the **Actions** tab, pick **Database backup**, and press **Run workflow**. Run it once now to prove it works.
4. When the run turns green, open it. The backup is under **Artifacts**, named `db-YYYY-MM-DD`. Download it and unzip it to get the `.dump` file.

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

## 4. How residents install the app

Send them the website address.

- **iPhone:** open it in Safari, tap the **Share** button, then **Add to Home Screen**.
- **Android:** open it in Chrome, tap the **menu** (three dots), then **Install app** or **Add to Home screen**.

The icon then opens the app full screen. Updates arrive on their own.

To change the app's name, edit `name` and `short_name` in `vite.config.ts` (`short_name` is the label under the icon). To change the icon, edit `scripts/make-icons.mjs` and run `node scripts/make-icons.mjs`.

## 5. Everyday admin tasks

- See new orders: **Orders**. Filter by status, paid, apartment or dates.
- Mark an order paid, completed or cancelled: open it in **Orders**.
- Plan packing and delivery: **By apartment** and **By product**.
- Add a product, change a price, set stock, hide a product: **Products**. A product that has been ordered cannot be deleted. Hide it instead.
- Reset a password, change a username, switch a resident off or on: **Residents**, tap the resident. Tell them the new password yourself.
- Refund due: an order that was paid and then cancelled is marked **Refund due**. Pay it back offline, then tick refunded.

## 6. Running the tests (for developers)

The tests need Postgres running locally on port 54322 (see `docs/superpowers/plans/2026-12-08-test-environment-addendum.md`). Run them one after another, never at the same time, because they share one test database.

1. `npm run test:unit`
2. `npm run test:db`
3. `npm run test:emulator`
4. `npm run test:e2e` (needs Google Chrome; it also builds the app and tests the install files)

## 7. Go-live checks

The tests run against a local imitation of Supabase. These things could only be checked on the real one. Do them once after setup, with a throwaway resident.

1. **Do this one first, before any resident signs up.** Sign up and log in with a username. Your own sign-up in step 1.4 is the first chance, so check it there, and do not share the address until it works. A bad sign-up (taken username, bad apartment) should show a plain error, not a crash. Supabase may say "Database error" for these.

   Why first: every login uses a hidden email made from the username, like `meera@residents.invalid`. If Supabase refuses that address, nobody can sign up. If you only find out after residents have joined, changing the ending means moving every resident's login email to the new one.

   If Supabase refuses it, change `@residents.invalid` to an ending it accepts, all in one commit, before launch. It appears in these places:
   - `src/lib/auth.ts`, in `usernameToEmail`;
   - `supabase/migrations/0001_profiles.sql`, in the sign-up trigger `handle_new_user`;
   - `supabase/migrations/0005_accounts.sql`, in `enforce_email_matches_username` (the trigger that keeps the login email in step with the username when `admin_set_username` changes it);
   - `supabase/functions/admin-users/handler.ts`, in `USERNAME_DOMAIN`.

   The test data (`supabase/seed.sql`) and the tests use it too, so search the whole project for `residents.invalid`. The two triggers already exist in your database after `db push`, and editing an old migration does not run it again. So put the two changed functions (`create or replace function ...`) in a new migration file and run `npx supabase db push --remote` again. Then deploy the admin function again (step 1.3), and delete the test accounts made with the old ending in **Authentication**, **Users**.
2. Change a resident's username from the admin screen, then log in with the new name. This checks the trigger on `auth.users`.
3. Admin function, end to end: change a username, set a password, switch a resident off, switch them on. Each should work and the resident should be able to log in only when switched on.

   Newer Supabase projects call their keys **Publishable** and **Secret** instead of `anon` and `service_role`, and may sign logins with asymmetric JWT keys. If the admin screens get a 401 error from `admin-users`, compare the key names in **Project Settings**, **API Keys** with the three listed in step 1.3, and check the function's JWT verification setting in **Edge Functions**, `admin-users`, **Details**.
4. Upload a product photo as admin. It should show up in the shop for a logged-out visitor, and a resident should not be able to list the photo folder.
5. Order more than the stock. The app should say there is not enough stock. Try to delete a product that has orders. It should refuse.
6. Upload a photo taken on an iPhone (HEIC) and check it displays.
7. Confirm the migrations ran cleanly on Postgres 17: `npx supabase db push --remote` ended without errors.
8. Run the backup once by hand (section 2) and open the downloaded file with `pg_restore --list <file>`.
9. Rehearse a restore: create a throwaway Supabase project, run `pg_restore --clean --no-owner -d <its url> <file>` with a downloaded backup, and check the tables and logins arrive. Delete the project afterwards.
10. On your `pages.dev` address, open `/orders` directly and reload it. It should show the login page, not an error.
