# QR Menus / TableReach: controlled-pilot release gate

This branch prepares the application for a limited pilot. **Do not accept live
orders or charges until staging acceptance and the release owner sign-off below.**
A green CI run proves the repository checks passed; it does not prove that
Firebase, provider credentials, backups, or monitoring are configured.

## What the release candidate changes

- Pending-owner registration atomically creates the restaurant, owner membership
  and user profile. Firebase email verification and password reset are available
  in the portal. No online ordering is enabled by signup.
- Super Admin approval requires an enabled, verified Firebase Auth owner and a
  manual legal-ownership review reference. The same check is used for older
  restaurants and reactivation. Public operations require **active** status,
  **active** subscription, and a server-written owner verification timestamp.
- Order processing confirms displayed prices and availability inside the order
  transaction. Idempotent retries for new orders work across closed visits and
  return the original order. A guest can review the last order in the same
  browser tab using a private, expiring receipt. Receipt status contains no
  phone, table, staff or customer details. No receipt token is placed in a URL.
  A guest menu returns only public presentation fields; it does not reveal the
  underlying restaurant workspace or its owner/contact records.
- The guest menu offers Signature, Botanical and Noir; owners and managers
  change the presentation without regenerating printed table QR codes. The
  Base/Starter watermark is server-derived. The hotel and admin portals have
  distinct interfaces without changing their authentication boundaries. See
  [PREMIUM-DESIGN-PILOT.md](PREMIUM-DESIGN-PILOT.md) for design acceptance.
- Guest ordering and table service have shared, transactional rate budgets. The
  staff desk flags new orders and identifies orders unaccepted for three minutes.
  Counter billing works without a phone or WhatsApp consent. If consent is given,
  a paid-receipt PDF is rendered from Firestore behind a 15-minute signed,
  no-cache link, with no Firebase Storage bucket dependency.
  Signed test subscription webhooks use provider event IDs, tolerate delayed
  delivery, and reconcile duplicate capture notices to one invoice.
- The lockfile pins dependencies and CI runs a repository preflight, production
  dependency audit and emulator suites. The branch uses Node.js 24.x
  (at least 24.12) and stays within the current 12-function Vercel Hobby limit.

## Run the local checks (no production account)

```sh
npm ci
npm run release:check
npm run test:all
# Before the browser test, install Chromium in the Playwright cache or use
# CHROMIUM_PATH with a local compatible Chromium executable.
npx playwright-core install chromium
npm run test:browser
```

Firebase emulator tests need Java 21. They use an isolated `demo-` project.
Browser smoke intercepts external scripts and routes all Firebase operations
to local Auth and Firestore. It does not send real email or invoke payment or
receipt delivery providers. If available, test the target staging browser
separately; the local smoke test is not mobile Safari or network acceptance.

## Operator rollout (staging first)

1. **Freeze the deployment target.** Create/identify a separate staging Firebase
   project, Web App, Auth and Firestore. Give the staging build its own Web App
   config, database and service credential. Use FIREBASE_WEB_CONFIG for the
   allowlisted public browser config; require it to match the service account.
   The staging setup refuses the live Firebase project. Verify the existing
   production Web App config without overwriting it with staging values.
   Use managed secret fields, not checked-in files or chat. Set Node.js 24.x in
   the intended Vercel project and use environment scopes that match the project.
2. **Review migration before publishing rules or code.** Back up the current
   Firestore data and rules. Inventory active restaurants lacking
   `ownerVerifiedAt`; they will no longer expose public menus or accept new
   guest requests. In the updated Super Admin portal, use **Verify owner** only
   after confirming legal ownership and a verified Firebase Auth account. Do not
   bulk-mark old tenants as verified. If pending registration was interrupted
   before this release, let the existing account finish signup, then reconcile
   any orphan pending record before removal. Drain existing table visits before
   switching the order API and client together. The legacy dedupe bridge applies
   to the current unclosed visit only.
3. **Set release secrets and retention.** Copy names from `.env.example` into
   the staging scopes. Generate `GUEST_RATE_LIMIT_KEY` as 32 cryptographically
   random bytes, hex-encoded, and keep it stable for that environment. Ensure
   Vercel's system environment variables are exposed so the server can recognise
   the platform-managed client IP header. Test the real staging proxy, including
   shared restaurant Wi-Fi. Receipt access expires in code. Managed Firestore
   TTL, managed backup/PITR and Cloud Storage require billing and are not
   dependencies of this release. Rate-limit records reuse one slot per subject.
   Monitor storage; approve any separate expiry cleanup procedure before deleting
   anything. Do not enable paid services just to complete this checklist.
   Configure and test the
   authorised domain for Firebase email verification and password reset.
4. **Run configuration checks without printing values.** In an authorised
   environment with the correct Web App config and scopes, run
   `npm run release:check -- --scope=preview`. For final production configuration
   review use `--scope=production` with the intended production Web App config.
   A passing check validates configuration shape and project consistency, not
   credentials, provider delivery, DNS or permissions. Keep subscription
   checkout on Razorpay **test keys**; this build deliberately rejects live keys.
   Configure the test subscription events and signing secret for
   `/api/billing/webhook`; never mix keys or webhooks from different modes.
5. **Run actual staging acceptance and record evidence.** Use two unrelated
   restaurant tenants and a staff invite; test approval, verified owner sign-in,
   role revocation, public QR and live menu updates, stale pricing, duplicate
   sends, a simultaneous two-table service run, order escalation, a phone-free
   counter bill, and one staff-confirmed simulated settlement. Check Razorpay
   test subscriptions for successful/failed/cancelled checkouts, payment
   reconciliation, delayed and duplicate signed webhook events. Test the
   verified receipt sender, signed PDF route (including expiry) and approved
   Meta template with authorised test recipients. The protected preview is not
   a public document-service origin for Meta; test signed delivery separately
   on an approved isolated host before commercial launch. Test current Android
   Chrome and iOS Safari, slow network, reload, restaurant suspension, invalid
   table and provider outage. No real payments and no sending to real guests.
6. **Approve operations.** Record DNS/TLS checks, status and alerts, support
   contact, privacy/terms and cancellation/refund policy owner sign-off,
   backup schedule and a completed restore drill. Use `PILOT-OPERATIONS.md`.
   Publish only after the release owner authorises the rollout and every
   applicable check is recorded. Subscription live billing requires a separate
   implementation decision and release approval.

## Explicitly outside this pilot

Individual table orders are paid at the counter. No online table-order
checkout, automated refund, tax compliance sign-off, POS integration, or
enterprise hotel features are part of this release. A migration or a deployment
is an operator action; local tests do not perform either.
