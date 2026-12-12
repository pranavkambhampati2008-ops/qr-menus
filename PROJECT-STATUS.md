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

## Remaining phases

| Phase | Status |
| --- | --- |
| 2. Critical bugs: auth, QR, ordering, portal and deployment | In progress |
| 3. Backend and security | Pending |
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
