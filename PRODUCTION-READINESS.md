# QR Menus — production readiness gate (pilot release)

Last reviewed: 2026-12-11

## Release definition

This release is a controlled pilot for a small number of independently verified restaurants. It is not a five-star hotel group / POS-integrated enterprise release. Do not accept live customer payments until all P0 gates below pass.

## P0 — blockers before any live pilot

### Platform and configuration
- [ ] Register a Firebase Web App and replace the placeholders in `firebase-config.js`.
- [ ] Enable Firebase Email/Password authentication and email verification.
- [ ] Confirm the Firestore database is provisioned in the intended region.
- [ ] Deploy `firestore.rules` to Firebase project `qr-menus-02kmp`.
- [ ] Add `FIREBASE_SERVICE_ACCOUNT` to Vercel Production and Preview environment scopes.
- [ ] Add Razorpay test credentials to Preview only; do not enable live keys until test sign-off.
- [ ] Configure a production domain, HTTPS, monitoring and a support contact.
- [ ] Confirm Firestore backups / point-in-time recovery and a tested restore procedure.

### Identity, ownership and tenant isolation
- [ ] Require verified email before a restaurant can publish a menu or receive orders.
- [ ] Manually approve restaurant ownership and legal business identity before public listing / live ordering.
- [ ] Separate account approval state from menu publication state. Restaurant signup creates a `pending` application; the Super Admin must approve it before the public menu is visible. Email verification and legal-entity verification are still required before accepting live customer orders.
- [ ] Test two unrelated restaurant accounts: each can only see and modify its own profile, menu and orders.
- [ ] Test that a manager cannot promote itself or another account to owner.
- [x] Add owner-only, expiring email-bound staff invitations and membership-based access revocation. (Code implemented; end-to-end browser acceptance test pending.)

### Order integrity
- [x] Add server-side idempotency to order creation; browser button disabling alone does not prevent duplicate orders. (Code implemented; acceptance tests pending.)
- [ ] Add API rate limiting / abuse controls.
- [x] Validate restaurant, table, item availability, quantity, price and order total on the server. (Code implemented; acceptance tests pending.)
- [x] Define order state transitions and prevent invalid state jumps. (Firestore rules and portal controls updated; emulator tests pending.)
- [ ] Add a guest order confirmation / order lookup path that does not expose other guests' data.
- [ ] Test simultaneous submissions, stale carts, sold-out items and network timeouts.

### Payments

Online payment for individual table orders is intentionally disabled in this release. The only enabled Razorpay flow is recurring subscription checkout; customer final bills are issued after staff confirms counter payment.
- [ ] Test Razorpay subscription checkout success, failure, cancellation, delayed webhook and duplicate webhook delivery in test mode.
- [ ] Configure the signed subscription webhook endpoint at `/api/billing/webhook`, set `RAZORPAY_WEBHOOK_SECRET`, subscribe to the `subscription.*` lifecycle events documented in `BILLING-SETUP.md`, and verify provider retry behaviour.
- [x] Keep online payment for individual table orders disabled in this release; staff-confirmed counter settlement is the only final-bill trigger. (Do not configure the retired one-time payment endpoints.)
- [ ] Add refund / cancellation states and reconciliation procedures before taking real payments.
- [ ] Keep counter payment as the fallback when online payment is unavailable.
- [ ] Never ask a guest to pay again until staff can confirm the previous payment state.

### Operations and observability
- [ ] Add staff alerting for new orders and an escalation path for unaccepted orders.
- [ ] Add structured logs, error monitoring, uptime checks and an incident contact.
- [ ] Add daily export / backup of orders and a documented recovery process.
- [ ] Test a full restaurant service simulation with multiple tables and concurrent orders.
- [ ] Publish support, privacy, terms, cancellation and payment/refund policies.

## P1 — strongly recommended before expanding beyond the first pilots
- Menu preview and publish workflow, audit history and rollback of price changes.
- Persistent carts and explicit price-change confirmation at checkout.
- Password reset, email verification, account recovery and session management UX.
- [x] Permanent table registry with active/inactive state, stable QR identity and plan-based active-table limits. (Cross-plan acceptance test pending.)
- GST / service-charge configuration with transparent itemised totals.
- Allergen and dietary labels with restaurant responsibility notice.
- Image upload/storage with type, size and content validation; avoid arbitrary third-party image URLs.
- Multi-language menus, accessibility review and low-bandwidth handling.
- CSV sales reports, payment reconciliation and menu-performance reports.
- [x] Owner-only staff invitation links, role management and membership-based revocation. (End-to-end acceptance test pending.)
- Guest help / call-staff workflow and order correction/cancellation policy.

## P2 — enterprise hotel roadmap
- Hotel group / multi-property / multi-outlet hierarchy.
- Outlet-specific menus, schedules, pricing, taxes and permissions.
- POS/PMS integration, kitchen display / printer integration and webhooks.
- SSO, audit exports, vendor security pack, SLA, support rota and incident reporting.
- Custom domains, brand templates, procurement and legal onboarding.
- Advanced analytics, inventory / recipe costing and revenue reporting.

## Minimum acceptance test matrix

1. New owner signup, login, logout, email verification and password reset.
2. Owner creates a restaurant, adds dishes, edits prices, pauses/publishes menu.
3. Public QR displays the right restaurant/table; updates appear on an already-open menu.
4. Two tenants are isolated in both browser reads and direct Firestore/API attempts.
5. Sold-out item, stale price, invalid item ID, excessive quantity and excessive total are rejected.
6. Counter order appears exactly once in the correct restaurant dashboard.
7. Online payment success is reconciled exactly once; failed/cancelled/duplicate callbacks do not create paid orders.
8. Unauthorized users cannot read orders, alter menu data, change ownership or change payment state.
9. Mobile Safari/Chrome, Android Chrome, poor network, reload and back-button flows are checked.
10. Backup restore, monitoring alert and manual restaurant fallback procedure are demonstrated.

## Engineering hardening update — 2026-12-10

Work completed on branch `work/functional-mvp-hardening` (not deployed):
- Order API now requires a client idempotency key, reserves a deterministic order document, rejects key reuse with a different cart and reuses an existing Razorpay order where available.
- Customer ordering clients retain the same idempotency key across retries and rotate it only after a confirmed order.
- Payment verification now checks a captured payment against the stored amount, currency and Razorpay order ID, then reconciles the order in a Firestore transaction.

- Staff custom claims now include a restaurant ID; staff order queries and Firestore permissions are scoped to that restaurant.
- Firestore order status updates now follow the allowed sequence: new → accepted → preparing → ready → completed, with cancellation permitted before completion.
- Restaurant portal and staff controls now expose only the next valid order actions.

These are code changes, not verified production controls. The branch has not been deployed, Firebase rules have not been deployed, and no payment or end-to-end tests have been run against the live Firebase/Razorpay projects.

## Remaining release blockers
- Firebase Web App configuration is still placeholder in the repository; Firebase Authentication and Firestore setup must be confirmed.
- Firebase rules must be deployed and tested with two independent restaurant accounts and assigned staff accounts.
- Razorpay webhook URL and `RAZORPAY_WEBHOOK_SECRET` still need to be configured in the provider dashboard / Vercel; the endpoint code alone does not activate webhook delivery.
- Vercel must receive the Firebase service account and Razorpay test credentials in the correct environment scopes; configure `RAZORPAY_WEBHOOK_SECRET` and the webhook subscription before payment tests.
- Signup still activates a restaurant immediately. Manual business verification / approval is an operational requirement before accepting a pilot restaurant; do not interpret account creation as verified ownership.
- API rate limiting / abuse controls, customer-safe order status lookup, backup/restore evidence, monitoring, privacy/terms/refund policies and a full service simulation remain outstanding.
- Do not merge, deploy or accept real customer orders until the acceptance matrix below passes.

## Known current release limitations
- Firebase Web configuration is still placeholder in the repository.
- Vercel environment-variable configuration has not been re-verified during this branch review; verify all required variables in the target project and deployment scopes before testing.
- Firebase service-account and Razorpay credentials are therefore not configured in the inspected Vercel project.
- Razorpay webhook endpoint code exists, but webhook delivery and its signing secret are not configured until the provider dashboard and Vercel environment are updated.
- Signup currently creates an active restaurant immediately; legal business / hotel ownership is not verified.
- No staff invitation UI, multi-outlet support, POS/PMS integration, GST/service-charge engine, refunds, inventory, audit log or SLA operations.
- Do not merge this branch into production or accept live orders until the P0 gates pass.
