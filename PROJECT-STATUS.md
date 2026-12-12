# TableReach production readiness

Updated: 12 December 2026. Commercial release status: **not ready**.

This log tracks the existing TableReach application. The original repository,
hosting project, Firebase project, and published hostname are preserved.
No production deployment is approved. Published details here exclude private
security findings, live record contents, and credentials.

## Phase 1 — Technical audit

- Inspected repository history and layout, the deployed and candidate builds, guest and
  staff flows, admin, rules, Auth, subscription paths, and deployment metadata.
- Engineering baseline: [f6ed3ff](https://github.com/pranavkambhampati2008-ops/qr-menus/commit/f6ed3ff1a03acbaefbc003c632b24c26c348b720).
  The existing hostname currently points to the protected preview at [89ad14e](https://github.com/pranavkambhampati2008-ops/qr-menus/commit/89ad14e4890f43fd3b7fcd554d24778704331ac1).
  The newer existing-project preview [9c3400b](https://github.com/pranavkambhampati2008-ops/qr-menus/commit/9c3400b6d82058e0632812acc6670fcbc52ad2bc) did not move the stable hostname.
- Saved and verified a recoverable Git baseline. No app, production, rules, credentials,
  DNS, or billing writes were made. This phase changes only this status document.
- Expected: test suite green and browser fixture can order, bill, and settle using
  synthetic data. Actual: release preflight and JavaScript syntax passed; **57/57**
  tests and Chromium workflow passed using local emulators. [Prior CI](https://github.com/pranavkambhampati2008-ops/qr-menus/actions/runs/48910036584)
  also passed dependency checks. No separate lint, TypeScript, authenticated hosted,
  or physical Android/iPhone acceptance run is claimed.
- Verified QR verification drift between the app and published rules. Preserve
  existing printed links while correcting verification and retain the original
  authentication boundaries. Do not use this branch as release approval.
- Remaining: auth recovery, printed QR continuity, encrypted restore drill, complete
  guest/staff flows, manual-only billing and renewal, hosted/browser acceptance,
  and commercial-hosting eligibility.
- Next: Phase 2 small QR and session corrections, regression tests, then a review
  before any live configuration, rule, or data changes.

## Phase 2 — Critical fixes (local candidate)

- Kept the old printed root link's restaurant and table IDs and the existing
  management landing path. Invalid QR links now show an actionable error.
  Guest verification distinguishes unavailable tables from a temporary outage
  and rechecks after a restored browser page. No database gates were relaxed.
- The hotel portal now waits for Auth initialization, retries an unavailable
  workspace without signing the user out, clears restaurant state on sign-out,
  and drops late updates from an earlier account. Google provider settings are unchanged.
- Changed `index.html`, `restaurant-menu.js`, `restaurant-portal.js`,
  `greetings-portal.js`, `scripts/browser-smoke.js`,
  `test/legacy-qr-entry.test.js`, and this document.
- Tests: release preflight passed; **61 passed, 0 failed** from local Auth/Firestore
  fixtures. Chromium passed original QR routing, unknown table, temporary outage
  recovery, workspace retry, sign-out and two-tenant refresh, including the
  unchanged guest order and counter bill/staff settlement regression.
- Code: [legacy QR and guest recovery](https://github.com/pranavkambhampati2008-ops/qr-menus/commit/7734afc84b51e66255b12b7c232597fc33b4a657);
  [workspace session recovery](https://github.com/pranavkambhampati2008-ops/qr-menus/commit/a0705ab91024adb4cb5b764ce5398efd1b97ea22).
- Deployment: no Vercel app, stable alias, Firebase rules, live data, or
  credentials updated here. Original-host protected Preview acceptance, physical
  Android/iPhone scans and Google OAuth browser flow are still not verified.
  Current production is not approved. Do not reprint table QR codes as a workaround.
- Next: Phase 3 tenant and platform security hardening, without weakening live
  permissions or enabling third-party billing.

## Phase 3 — Backend and security (local candidate)

- Super Admin uses the existing Google sign-in and stored PIN, then a short-lived
  revocable server session. Both admin APIs share the check. No PIN is retained
  in the frontend or sent on subsequent data requests. No live PIN change or new secret.
- Tenant operations require explicit eligible subscription and venue states to
  add tables or grant new team access. Revocation remains available during
  suspension. Existing table identifiers are unchanged.
- After an ambiguous bill acknowledgment, return a confirmation only if the
  exact current bill was persisted; do not create a duplicate.
- Changed `admin.js`, `api/admin.js`, `api/admin/management.js`,
  `lib/admin-unlock-session.js`, `api/tables.js`, `api/team.js`,
  `firestore.rules`, `lib/pilot-access.js`, `api/service-requests.js`,
  and targeted browser, unit, rules and workflow tests.
- Preflight and **66/66** local tests passed. Before strengthening recovery,
  one earlier run returned a temporary error during a simultaneous bill request;
  the final suite passed both simultaneous requests and a simulated lost
  acknowledgment. Local Chromium also passed session expiry and sign-out with
  a mocked Google identity and API. No real hosted OAuth, live role changes, or
  security certification is claimed.
- Code: [admin and tenant authorization](https://github.com/pranavkambhampati2008-ops/qr-menus/commit/a112d1d7c155fae284cdd93c93d41bace2ec614e),
  [bill confirmation recovery](https://github.com/pranavkambhampati2008-ops/qr-menus/commit/9375bdfa167c475f7f20b27be668979bb256c224).
- Deployment: source only. Live rules, credentials, data and the stable alias
  remain unchanged. Run the existing-project protected Preview acceptance
  before approving any release. Next: Phase 4 restaurant operations.

## Phase 4 — Restaurant operations (local candidate)

- Venue staff can save state, region and timezone, and display public address,
  hours, description and logo URL. Private billing contact stays off the menu.
- The daily dashboard separates paid INR guest invoices from unpaid orders and
  platform subscription invoices. It shows totals, today's pending and completed
  orders, active tables and outstanding service requests in IST.
- Owners and managers can label a table, check database readiness, open the
  exact link, download the PNG and print. Labels don't alter the QR or ID.
  On nonproduction environments the controls label QR output test-only.
- Changed the hotel and guest portals, profile projection, table endpoints,
  Firebase rules and source index, QR asset and functional tests.
  [Restaurant operations commit](https://github.com/pranavkambhampati2008-ops/qr-menus/commit/c710a1c8009f5a4b0503471cfa3a4f3b9b8554b7).
- Preflight and **69/69** local tests passed. Chromium verified profile
  save/refresh, label and identical QR URL, PNG and print dialog entry, and
  ₹260 of eligible guest revenue excluding unpaid, SaaS and unrelated venues.
- Direct photo upload is pending: the existing Firebase Spark plan cannot
  access Cloud Storage without a billing change. Image links still work.
  Full historical pagination, live indexes and physical mobile checks are
  pending. Live Firebase, Vercel, alias, billing and credentials are unchanged.
- Next: Phase 5 platform administration with non-destructive access controls.

## Phase 5 — Platform administration (local candidate)

- The existing Super Admin console adds or edits venue records with an audit
  entry. It assigns an existing, verified first owner without activating the
  restaurant or modifying its billing contact or subscription.
- A tenant-local access reset requires the assigned owner to sign in again.
  No password is changed, no email is sent, and other accounts are unaffected.
- Archiving requires typing the venue name and resolving any open visits or
  active/pending subscriptions. Orders, table records and invoices are kept.
  Restore returns the venue to suspended, not active.
- Platform totals distinguish registered tables, active QR records, total
  orders, paid INR subscription receipts this month, renewals and overdue counts.
  Manual recording and delivery of reminders remain Phase 8.
- Changed Super Admin UI/API, tenant auth checks, rules and platform helper;
  [code commit](https://github.com/pranavkambhampati2008-ops/qr-menus/commit/4d562a9cbd5d6f6b531954beca0307f2daebd14b). Preflight, **73/73 local tests** and
  the Chromium workflow passed. A Firestore emulator test verified owner
  assignment, suspend, archive guard, restore and tenant-local access reset.
  No real owner was linked, reset or emailed; hosted provider flows remain untested.
- Live deployment, Firebase, alias and billing unchanged. Next: Phase 6 guest
  ordering and service requests.

## Phase 6 — Guest ordering and table service (local candidate)

- The guest menu now puts waiter, water, assistance and bill controls before the
  dishes. Guests can request staff help before ordering, with no account.
  The final bill still requires an unpaid order. Outstanding requests are
  deduplicated by table and type; staff can accept and complete each one.
- Menu search runs in the browser. Venues may label items vegetarian or
  non-vegetarian; old items with no explicit label are not inferred.
- Staff progression was tested from pending through served. Orders already on
  a final bill cannot be cancelled from the staff UI. Bill confirmation and
  browser sign-out addressed earlier CI contention and timing failures.
  [GitHub workflow on the exact Phase 6 candidate](https://github.com/pranavkambhampati2008-ops/qr-menus/actions/runs/48927713603) passed.
- Changed the guest, operator and staff views, ordering/service server and
  rule helpers, source indexes and local tests. [Phase 6 commit](https://github.com/pranavkambhampati2008-ops/qr-menus/commit/a51bec46627887c6570d325480ebdfc08575b20b).
- Preflight passed, **76/76** local tests passed, and Chromium verified search,
  optional diet labels, pre-order water and assistance, staff accept/complete,
  service status, order progression, receipt and counter bill settlement.
- Original hosted Preview, true mobile scans, real provider sign-in, new live
  indexes/rules and production remain unverified or unchanged.
- Next: Phase 7 local greetings and managed festival calendar, then Phase 8
  manual-only subscriptions and renewal reminders. No fees or live changes approved.

## Phase 7 — Venue-local greetings and managed festival calendar

- Inspected the existing guest banner, tenant settings, date examples, Super
  Admin session and verified-table metadata route. Preserved the property
  toggle, welcome copy and existing property calendar. Removed inaccurate
  date examples; no calendars or sample festivals were activated.
- Super Admin can create, list by date, edit, move and deactivate national,
  state/UT, region, city or restaurant entries. The dashboard defaults new
  entries to inactive. Regional and city matches are state-scoped; exact
  restaurant, city, region, state, then national is the priority order.
  A numeric priority and a fixed tie break apply within a scope.
- The guest API returns only the relevant greeting after verifying the table,
  not private sources, draft events, or venue targeting. An open menu rolls
  over using its venue timezone without a database write at midnight. It can
  receive settings edits at its next five-minute refresh. Broken greeting
  data does not block orders or table service.
- Changed `admin.html`, `admin.js`, `control-room.css`, `api/admin/management.js`,
  `api/orders.js`, `lib/festival-calendar.js`, `greeting-clock.js`,
  `customer-greetings.js`, `greetings-portal.js`, `restaurant-menu.html`,
  `restaurant-menu.js`, Firestore rules and index definitions, and
  the API, rules, date and browser test suites.
  [Code commit](https://github.com/pranavkambhampati2008-ops/qr-menus/commit/07d11bec327579c82db809a576b7d40db79aa1b5).
- Preflight and **81/81** unit, rules and API tests passed. Local Chromium
  verified legacy and canonical QR links, midnight rollover, opt-out with
  working menu/service, and the Super Admin form's create/edit/deactivate
  controls (mock admin session; emulator API tests covered authorization and data).
- No original hosting, rules, indexes, credentials or venue data were changed.
  [GitHub CI](https://github.com/pranavkambhampati2008-ops/qr-menus/actions/runs/48929211101) passed on the exact Phase 7 candidate. Real phones and hosted Preview are not yet verified. Next: Phase 8, manual subscriptions, paid records and owner renewal
  reminders. No gateway activation or automatic charges.

## Phase 8 — Manual subscriptions and owner renewal reminders

- Inspected the legacy pricing catalog, checkout/webhook, payment records,
  Super Admin authorization, dashboard revenue calculations and the shared
  server/Firestore access checks. Preserved legacy contracts, QR identifiers,
  transactions and historical context.
- The Super Admin candidate can assign Basic ₹399, Standard ₹699 or Premium
  ₹999 per month; configure table limits and grace days for new terms; enter a
  verified payment without initiating a charge; queue a tier change; extend
  the expiry, suspend or reactivate remaining coverage; and review private
  notes and payment history. Same-receipt retries do not double-book.
- Manual coverage honors the venue's billing dates in IST and blocks new
  guest orders, access and table activation after expiry plus grace. It does
  not invalidate printed QR IDs or automatically modify legacy subscriptions.
  Production defaults to manual-only checkout; historical Razorpay test
  checkout is isolated behind a Preview-only opt-in.
- The owner dashboard shows renewals due within seven days and overdue
  subscriptions. The optional email path sends counts only to the owner,
  deduplicates daily and is disabled until production release configuration.
  No real email, schedule, charge, payment provider or key was activated.
- Changed the Super Admin and property billing views, existing billing/admin
  API handlers, manual ledger and renewal helper, access rules, preflight,
  setup documentation, browser and emulator tests.
  [Code commit](https://github.com/pranavkambhampati2008-ops/qr-menus/commit/2cf5bf8d88bb75a91b1b7450c32d0f03ac35ee6c).
- Preflight, **88/88 tests**, and the full local Chromium workflow passed.
  Evidence includes bank-transfer receipt recording and deduplication using
  synthetic data, expired and scheduled access, tenant isolation, no gateway
  call, mocked reminder delivery and retry, the owner billing UI, and existing
  QR/menu/service flows. Outbound delivery against a hosted sender,
  original-project Preview and real devices are not verified.
- No production/Preview deployment, Firestore rules update, or hosting
  changes. [GitHub CI](https://github.com/pranavkambhampati2008-ops/qr-menus/actions/runs/48932297702) passed on the exact Phase 8 candidate. Hosted email delivery remains disabled.

## Phase 9 — Mobile order desk and bounded history

- Inspected the owner and staff order listeners, hotel billing history, exact
  daily counts, paid-guest-bill revenue, session cleanup and Firestore indexes.
  The old hotel listeners downloaded every order and bill on sign-in.
- The hotel and staff desks retain open work in independent feeds. Old pending
  orders and outstanding bills remain visible. History is loaded on demand in
  24-entry pages with document cursors, including a reference-order view for
  old entries without timestamps. Switching workspaces discards stale reads.
- Tenant-scoped read-only counts use an existing API route and IST day
  boundaries. Exact totals are independent of history pagination. Today's
  settled INR guest revenue still excludes unpaid orders and subscriptions.
  Staff pending alerts use the active feed rather than a duplicate listener;
  recent closed orders load when expanded. Reconnecting and narrow-screen
  states are clearer.
- Changed the restaurant and staff interfaces, hotel stylesheet, pagination
  and reporting helpers, existing orders endpoint, index manifest and tests.
  [Code commit](https://github.com/pranavkambhampati2008-ops/qr-menus/commit/aff9fd26233808e146165ec662c3b21aef56c2da).
- Preflight, **92/92** automated tests and local Chromium passed. A fixture
  with 56 orders and 61 bills showed 2 open orders and 1 outstanding bill
  before history was requested. Paging did not duplicate tied timestamps;
  an old undated record remained accessible, venue counts and paid revenue
  matched, and unrelated venue rows were excluded. The desk fit a simulated
  320 px screen. This is fixture coverage, not a hosted cost or speed measure.
- [GitHub CI](https://github.com/pranavkambhampati2008-ops/qr-menus/actions/runs/48934698170) passed on the exact Phase 9 candidate. Deployed indexes, real Android/iPhone scans and hosted sign-in are not yet verified. [Firestore's emulator does not enforce
  compound indexes](https://firebase.google.com/docs/emulator-suite/connect_firestore#how_the_cloud_firestore_emulator_differs_from_production).
  No hosting, billing, data or Firestore rules/indexes were deployed. Next:
  Phase 10 final regression and security verification.

## Requested release-gap additions — photos, renewal email, and Google login

- Inspected the Firebase Auth/account linkage, logo and dish editor fields,
  existing public menu projection, Firestore plan and owner reminder flow.
- Direct dish and logo uploads now fit the existing Firestore project without
  adding Firebase Cloud Storage or upgrading its plan. Uploads become
  size-limited JPEGs and are stored separately from the menu list. The server
  checks tenant membership and public eligibility; existing HTTPS URLs remain.
- Restaurant Google sign-in now supports the same authorized UID and
  membership used by the original workspace. A Google identity alone grants
  no role. Password access remains; verify legacy password email before
  using Google to avoid provider collision with an unverified credential.
- Added an alternative owner-only email path through the existing Google
  account, without a new sender domain. The protected production-only route
  exposes only counts and date to a dedicated credential; the owner script
  never accepts a recipient from that response. This path is not activated.
- Changed the restaurant and guest UI, existing API handlers, media, auth and
  reminder helpers, Firestore source rules/indexes, and the release checks and
  tests. [Code commit](https://github.com/pranavkambhampati2008-ops/qr-menus/commit/b4c9610f034d7afe616c17f233a3c512595fda22);
  [limits and activation notes](RELEASE-GAPS.md).
- Preflight, **100/100** emulator/unit checks, and local Chromium passed.
  The browser verified both photo types in a guest QR menu. The Google
  role/link/recovery cases and owner reminder delivery logic use fixtures and
  mocks; actual hosted OAuth and mail delivery are not verified.
- Preview and production are unchanged. Activate neither an email trigger
  nor a provider key without the authorized hosted acceptance steps.
  Next: Phase 10 exact release checks and hosted test preparation.

## Phase 10 — Final regression and security verification

- The exact photo, Google login and renewal-email candidate passed
  [GitHub CI](https://github.com/pranavkambhampati2008-ops/qr-menus/actions/runs/48936387493).
  Inspected the static publication boundary, scope config, billing route
  controls, privilege tests, emulator coverage, and original Vercel alias.
- Built a static allowlist: 26 browser assets, no private backend, test,
  rules or operations files, with the same 12 server routes. Browser tests
  read from the built output. The release check now parses the three inline
  page scripts and the Apps Script source as well as standalone JavaScript.
- Fixed an inconsistent Preview/staging mode check. The existing optional
  gateway checkout, verification and webhook now require isolated Preview
  and test credentials; the product defaults to manual billing. A synthetic
  request to each route in a mis-scoped production environment left the
  subscription and invoice ledger unchanged.
- Changed release and browser scripts, billing route guards, fixture tests,
  package/Vercel build settings, and [the acceptance and rollback runbook](RELEASE-ACCEPTANCE.md).
  [Code commit](https://github.com/pranavkambhampati2008-ops/qr-menus/commit/228792e59f533633e47a224a9a6c3067366022a3).
- Local build and syntax checks passed; **103/103** emulator/unit checks
  passed, with zero skipped. The production-dependency audit reported
  **zero advisories** at check time. Chromium completed the workflow with
  the built assets, excluded internal files, and checked the guest menu,
  restaurant portal and Super Admin at 320, 390, 768 and 1440 px.
  No test used a hosted or real restaurant record.
- **Not deployed.** The stable alias still points to the older protected
  deployment. Next: authorized fixture-only Preview on the existing
  project; confirm real Google login, deployed rules/indexes, signed-out
  QR scans on Android and iPhone, and hosted runtime logs. Confirm hosting
  plan eligibility and rehearsed data recovery before release. Production
  still requires separate explicit approval.

## Remaining phases

| Phase | Status |
| --- | --- |
| 2. Critical bugs: auth, QR, ordering, portal and deployment | Candidate verified locally; hosted pending |
| 3. Backend and security | Candidate verified locally; hosted pending |
| 4. Restaurant operations | Photo uploads and portal verified locally; hosted checks pending |
| 5. Platform administration | Candidate verified locally; hosted pending |
| 6. Guest ordering and table service | Local and GitHub checks passed; hosted pending |
| 7. Local greetings and festival calendars | Local and GitHub checks passed; hosted pending |
| 8. Manual subscriptions and renewal reminders | Local and GitHub checks passed; hosted and outbound delivery pending |
| 9. Usability and performance | Local and GitHub checks passed; hosted pending |
| 10. Final automation and security verification | Local build, audit, emulator and browser passed |
| 11. Existing-project Preview acceptance | Pending |
| 12. Release preparation and explicit approval | Pending |

Never send real payments or test orders. New subscription tier prices are
Basic ₹399, Standard ₹699 and Premium ₹999 per month; do not silently change
stored contracts or enable a payment gateway. Existing feature IDs and printed
links need compatibility review before any migration.
