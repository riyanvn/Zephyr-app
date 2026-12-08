# Community Order App: Design v2 (groups, phone login, new order states)

Date: 2026-12-08
Status: draft for approval
Supersedes the parts of `2026-12-08-order-app-design.md` named below. Everything not mentioned there still stands (privacy rules, stock rules, PWA, hosting, backups, testing approach).

## 1. Why v2

The owner sells perishables. What can be delivered on a given day differs by delivery group, so stock, products and prices must be managed per group, and customers must only see and order what their group offers. The owner also wants simpler sign-up (no apartment, no username) and clearer order states.

## 2. Decisions from the owner

- **Groups.** The admin creates and names groups and adds or removes customers. Customers never choose groups themselves. A customer can be in several groups; when ordering they pick which group they are ordering from.
- **Products per group.** Each group has its own product list with its own prices, stock and shown/hidden switch. The same item sold to two groups is two product entries.
- **Sign-up:** name, phone number, password, optional address. No apartment, no username.
- **Login:** phone number and password. Names are for display only and need not be unique.
- **Order states:** status is pending, fulfilled or cancelled; separate paid and refunded flags on the admin side.
- **Customer cancellation:** a customer can cancel any pending order, paid or not. A paid order cancelled by either side shows "Refund due" to admins until they tick Refunded.
- **New sign-up alert:** the admin sees an in-app alert for new customers so they can be added to a group.
- **Orders by group:** the admin can view and filter orders by group, on top of the existing filters.

## 3. Changes to v1

### 3.1 Accounts (replaces v1 7.1 sign-up and login)

- Sign-up collects full name (required), phone (required), password (required, min 6), address (optional, free text).
- **Phone format (my call):** Indian mobile numbers. Accept 10 digits, optionally typed with `+91`, `91` or `0` in front and with spaces or dashes; store as 10 digits. Reject anything else with "Enter a 10-digit mobile number". Phone is unique: "An account with this number already exists".
- The internal login identifier is derived from the phone (`<10 digits>@residents.invalid`) and never shown, as the username was in v1. Changing a customer's phone (admin only) changes their login.
- Removed: username, apartment, the username-availability check (replaced by a phone-availability check), apartment normalisation.
- Admin can edit a customer's name, phone and address, set a new password, switch the account off or on, and make or remove admins (unchanged rules: last admin, no self-deactivation).
- Customers still cannot edit their own details. **(My call, unchanged from v1.)**

### 3.2 Groups (new)

- A group has a name (unique, case-insensitive) and members.
- Admin screens: list groups with member and product counts; create, rename; add members (search by name or phone) and remove members; see a group's products and orders.
- **Deleting a group (my call):** allowed only while it has no orders. Otherwise rename it instead.
- **Removing a member (my call):** their past and pending orders stay as they are; they just can't place new orders in that group.
- A customer in no group can log in but sees "You'll be able to order once we've added you to a group."

### 3.3 Products (replaces v1 7.2)

- Every product belongs to exactly one group and has: name, price, optional description and photo, stock, shown/hidden.
- Customers see only shown products of groups they belong to. Members of other groups cannot see or order them by any route.
- Admin Products screen starts with a group picker, then shows that group's list with inline stock, price and shown controls, add and edit, as in v1.
- Products that have been ordered are hidden, not deleted (unchanged).

### 3.4 Orders (replaces v1 7.3 and parts of 7.4)

- Each order belongs to one group. Every item in an order must be a shown product of that group, and the customer must be a current member of it.
- Statuses: **pending, fulfilled, cancelled** ("completed" is renamed "fulfilled").
- Customer cancellation: any **pending** order, paid or not. The confirmation is the same on every order, so it never reveals payment: "Cancel this order? If you've already paid, we'll arrange your refund." **(My wording.)**
- A customer removed from a group can still cancel their own pending orders in it. **(My call.)**
- When an admin moves a cancelled order back to pending or fulfilled, only stock is re-checked (v1 rule 4), not membership or shown status: this is an admin override. **(My call.)**
- Admin side, per order: Status (pending / fulfilled / cancelled), Paid (yes/no), and Refunded (yes/no) shown only when the order is paid and cancelled. "Refund due" badge and filter as in v1.
- Stock rules from v1 7.4 apply within the order's group (stock lives on the group's product).
- Residents still never see paid or refunded. They see status only; after a paid order is cancelled they see "Cancelled".

### 3.5 Customer screens

- If the customer is in more than one group, the products page opens with a group switcher at the top (last used group remembered on the device). With one group, no switcher.
- The cart belongs to one group. Switching group with items in the cart asks "Switch group? Your cart will be emptied." **(My call.)**
- My orders shows each order's group name.

### 3.6 Admin screens

- Tabs: **Orders | By group | By product | Products | Customers | Groups**. "By apartment" is replaced by "By group".
- Filters on every order view add **Group**; the apartment filter is removed. Orders list shows group, customer name and phone.
- By group: orders grouped under each group with item lists and totals (cancelled orders listed, not counted, as in v1).
- By product: products are per group, so rows are grouped by group, then product, with buyers listed.
- **New sign-up alert:** a badge with a count on the Customers tab (and a banner at the top of admin screens) listing customers who need a group: non-admin, active accounts in no group that the admin hasn't dismissed. Tapping it opens the list with an "Add to group" action. A customer leaves the list when added to a group or when the admin taps "Dismiss". Adding a customer to a group clears any earlier dismissal, so a customer later removed from their last group appears again. Admins never appear. **(My calls: in-app only, no push or email, since the app sends no messages.)**

## 4. Anti-goals added

- A customer can see or order products of a group they are not in, by any route.
- An order mixes products from more than one group.
- A product's stock is changed by an order in a different group.

## 5. Existing data

Nothing has been deployed and there is no live data, so the schema can be reshaped freely: migrations may be rewritten rather than layered, and test seeds replaced.

## 6. Left to the builder

- Group switcher style; how members are picked (search box is fine at this scale).
- Exact layout of the alert banner and badge.

## 7. Out of scope (could come later)

- Copying a product list from one group to another.
- Customer-editable profile.
- Push notifications.
