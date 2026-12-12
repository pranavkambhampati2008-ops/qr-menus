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

## Remaining phases

| Phase | Status |
| --- | --- |
| 2. Critical bugs: auth, QR, ordering, portal and deployment | Candidate verified locally; hosted pending |
| 3. Backend and security | Next |
| 4. Restaurant operations | Pending |
| 5. Platform administration | Pending |
| 6. Guest ordering and table service | Pending |
| 7. Local greetings and festival calendars | Pending |
| 8. Manual subscriptions and renewal reminders | Pending |
| 9. Usability and performance | Pending |
| 10. Final automation and security verification | Pending |
| 11. Existing-project Preview acceptance | Pending |
| 12. Release preparation and explicit approval | Pending |

Never send real payments or test orders. New subscription tier prices are
Basic ₹399, Standard ₹699 and Premium ₹999 per month; do not silently change
stored contracts or enable a payment gateway. Existing feature IDs and printed
links need compatibility review before any migration.
