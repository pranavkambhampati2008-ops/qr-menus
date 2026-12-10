# QR Menus — dine-in ordering setup

## What is included
- Self-service restaurant signup and login at `/restaurant-portal.html`; new restaurant profiles are created in `pending` status.
- Tenant-separated restaurant profiles, owner memberships and menu item collections.
- Restaurant managers can edit dish names, categories, descriptions, INR prices, image URLs and availability.
- Live customer menu at `/restaurant-menu.html?restaurant=RESTAURANT_ID&table=01`; Firestore listeners publish menu/profile edits to open customer menus in real time.
- Restaurant-specific table QR generator in the restaurant portal; each QR is registered as an active table before the code is shown.
- Customer flow is order-first: no payment choice at order submission. Multiple orders during one table visit are grouped into one table session.
- Customers can request a waiter, request water, and request one consolidated final bill after ordering.
- Server-side item/price validation, Firestore order persistence and idempotency keys for duplicate submissions.
- Staff order desk at `/staff.html` with live orders, waiter/water/bill requests, and a manual table-session close action after staff confirms settlement.
- Firestore rules with tenant-scoped access to registered tables, table sessions and service requests.
- Online payment is deliberately disabled in this workflow; Razorpay must not be enabled until the revised flow has passed acceptance testing.

## Important deployment boundary
This branch is still under implementation and has not passed end-to-end testing. Do not use it for real customer orders or payments. No production deployment is authorised. No Firebase or Razorpay secrets belong in GitHub. The public Firebase Web API key is not a server secret; the service-account JSON and Razorpay secret are.

## Automated checks
Run `npm install`, `npm test`, `npm run test:rules` and `npm run test:api`. The two emulator commands start a local Firestore Emulator and test security rules plus the order → multi-order table session → consolidated bill flow. GitHub Actions runs these checks on pushes to `work/functional-mvp-hardening`. Emulator tests do not replace a controlled acceptance test against the configured Firebase project.

## 1. Firebase project setup
1. Open Firebase Console for project `qr-menus-02kmp`.
2. In Project settings, create/register a Web app if one does not already exist. Copy its Web config into `firebase-config.js` (replace the placeholder `apiKey` and `appId`; confirm the auth domain and project ID).
3. Enable **Authentication → Email/Password** (Google sign-in may also remain enabled; the current portal login uses Email/Password).
4. Create a Firestore database if one does not exist.
5. From the repository root, run `npx firebase-tools login` and then `npx firebase-tools deploy --only firestore:rules` (the `.firebaserc` and `firebase.json` files target `qr-menus-02kmp`).
6. In Google Cloud/Firebase service accounts, create a service-account key and store the complete JSON as the Vercel environment variable `FIREBASE_SERVICE_ACCOUNT` for Production and Preview. Never commit this JSON.

## 2. Payments — intentionally deferred
The revised customer workflow does not offer payment at order submission and does not initiate Razorpay Checkout. Customers request one consolidated bill; staff confirms settlement and closes the table session. Keep Razorpay credentials and payment endpoints inactive until the complete order → service request → final bill flow has passed emulator and end-to-end acceptance tests.

## 3. Create staff access
1. Create the staff user's Email/Password account in Firebase Authentication.
2. Run the following locally with the service-account JSON in your shell environment:
   `FIREBASE_SERVICE_ACCOUNT='(service-account JSON)' node scripts/set-staff-claim.js staff@example.com RESTAURANT_ID`
3. Staff signs in at `https://YOUR-DOMAIN/staff.html`. The staff claim must include the exact restaurant ID. Staff can only read and update orders for that assigned restaurant. Re-run the script to change a staff member's assignment.

## 4. Table QR format
After signing in to `/restaurant-portal.html`, use the table QR generator. It registers each table at `restaurants/{restaurantId}/tables/{tableId}` before generating its QR. Batches are limited to 50 tables. Each QR opens `/restaurant-menu.html?restaurant={restaurantId}&table={tableId}`. Print and place one unique QR at each table. The API rejects unknown or inactive table IDs.

## 5. Vercel environment variables
| Variable | Required | Purpose |
|---|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | Yes | Firebase Admin server credential JSON |
| `RAZORPAY_KEY_ID` | Online payments | Razorpay public checkout key ID |
| `RAZORPAY_KEY_SECRET` | Online payments | Server-side order creation and signature verification |\n| `RAZORPAY_WEBHOOK_SECRET` | Online payments | Verifies Razorpay webhook signatures; use the secret configured for the webhook endpoint |

After adding or changing environment variables, redeploy the project. The repository's Git integration should deploy the connected branch automatically.

## Restaurant portal and multi-tenant data model

1. Restaurant owners register with email/password and create a restaurant profile.
2. Each restaurant is stored at `restaurants/{restaurantId}`.
3. Owner membership is stored at `restaurants/{restaurantId}/members/{uid}`; the signed-in user's restaurant mapping is stored at `userProfiles/{uid}`.
4. Menu items live at `restaurants/{restaurantId}/menuItems/{itemId}`. The public menu subscribes to Firestore snapshots, so profile and menu edits appear without changing the QR destination.
5. Table QRs point to `/restaurant-menu.html?restaurant={restaurantId}&table={tableId}`.
6. Registered tables live at `restaurants/{restaurantId}/tables/{tableId}`. The active visit is tracked at `restaurants/{restaurantId}/tableSessions/{tableId}`. Each order stores that visit's `tableSessionId`, plus a server-calculated item price/name snapshot in `orders`.\n7. Waiter, water and bill requests are stored in the top-level `serviceRequests` collection with `restaurantId`, `tableId` and `tableSessionId`. A bill request locks the visit against further orders and aggregates its unpaid orders. Staff must confirm settlement before closing the visit.

The Firestore rules separate restaurant data by membership. Public users can read only active restaurant profiles and menu items; authenticated restaurant members can access their own workspace and orders. New signups are created with `status: pending`; owners cannot change a pending profile to active. An operator must verify the business and change the restaurant document's `status` to `active` using a trusted Firebase Admin/Console workflow. The owner can then pause or resume an already-approved listing. Menu writes are restricted to owner/manager roles. Order status updates are restricted to restaurant members. Admin SDK operations bypass Firestore rules and must remain server-side.

## Current commercial-product boundaries
- This is an MVP partner portal, not yet a hotel-chain enterprise console.
- Signup does not verify legal business ownership or star classification. All new restaurants remain hidden in `pending` until an operator manually verifies the business and approves it; do not approve pilot hotels without checking ownership and business details.
- Multi-outlet groups, manager invitations, approval workflows, audit history, POS/PMS integrations, custom domains, GST/service-charge configuration and SLA monitoring remain later releases.
- Keep a manual onboarding path for 4- and 5-star hotel procurement teams; they often require vendor registration, security review and operational sign-off.

## Data model
Orders are stored in the top-level Firestore collection `orders`. Each document contains a server-calculated item snapshot, table ID, table-session ID, INR total, unpaid payment status, order status, and timestamps. Customer browsers cannot read or write order documents directly. Server endpoints use Firebase Admin; staff access is controlled by the `staff: true` custom claim and exact `restaurantId`.

Registered tables are stored at `restaurants/{restaurantId}/tables/{tableId}`. The current visit for each table is stored at `restaurants/{restaurantId}/tableSessions/{tableId}`; each order in that visit shares its `tableSessionId`. Waiter, water and bill requests are stored in the top-level `serviceRequests` collection. A final-bill request aggregates unpaid, non-cancelled orders for that restaurant and table visit, then locks the session against new orders. Staff must verify that settlement occurred before closing the session. Taxes, discounts and service charges are not yet calculated. The consolidated bill header is stored at `bills/{billId}` and immutable per-order item snapshots are stored under `bills/{billId}/orders/{orderId}`. The staff dashboard can inspect the itemisation; its settlement action atomically marks the bill settled and closes the table session. Firestore rules reject client-created/edited bill snapshots and reject session closure unless the bill is settled. This is a manual settlement confirmation, not an online payment.

## Current scope and limitations
- Dine-in only; no delivery or takeaway.
- One configured restaurant ID (`aurum-demo`) and the existing sample AURUM menu/prices. Replace these with the restaurant's approved live menu before launch.
- GST, service charge, discounts, inventory deductions, kitchen printer integration, customer phone collection and refund workflows are not included yet. The signed payment-capture webhook is implemented but must still be configured and tested.
- Table-specific QRs must be generated from the restaurant portal so the corresponding table registry records exist. Directly hand-constructed QR URLs for unregistered tables are rejected.
- Do not accept real customer payments until the Firebase and Razorpay setup and end-to-end test checklist are complete.
