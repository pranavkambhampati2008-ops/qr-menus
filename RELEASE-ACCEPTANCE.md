# TableReach release acceptance and rollback

**Release is not approved.** The existing GitHub repository, Vercel project,
stable alias, production Firebase project and their live settings/data are
unchanged. The candidate branch cannot auto-deploy. The build now publishes
only the allowlisted browser assets; the same 12 root `api/` functions remain.
[Vercel's output directory behavior](https://vercel.com/docs/builds/configure-a-build)
still needs confirmation in the candidate's actual hosted build.

## Acceptance matrix

“Local pass” means synthetic test evidence for the listed parts only. A hosted
test is not a pass until its record contains date and timezone, candidate SHA,
Vercel deployment ID, Firebase project ID, test/expected/actual/Pass or Fail,
redacted evidence and the rollback decision. Do not copy secrets, identity
tokens, PINs, customer records or QR bearer links into evidence.

| Acceptance item | Local test evidence | Still required on the hosted candidate |
| --- | --- | --- |
| Existing app and deployment configuration preserved | Source is a descendant of the checkpoint; original URLs, 12 API functions and Firebase app remain; automatic deployment disabled. | Confirm build uses original project and exact SHA; verify server routes, static allowlist and no alias assignment. |
| Restaurant sign-in and refresh persistence | Chromium password sign-in, refresh, reload after logout and failed workspace recovery; Google approved UID, collision and fallback use mocked auth. | With dedicated accounts, test real Google plus password, first/repeat OAuth, same UID, refresh, browser reopen and clean sign-out. Verify sign-in cannot create or select an unauthorized workspace. |
| Secure Super Admin access | Hash/session unit tests and Firestore tests; browser PIN and expired/revoked-state fixtures. | On isolated Preview enable only approved test administrator; verify sign-in, PIN, inactivity, revocation and role rejection. Do not reset or disclose the production PIN. |
| Super Admin adds, edits, suspends and reactivates restaurants | Emulator verifies approved-owner linkage, onboarding and archival/history preservation; browser covers signed-in control surfaces. | Create two fictional restaurants, update one, suspend/reactivate it and confirm the other is unaffected. Confirm soft deletion retains mock order/payment history. |
| Restaurant data isolation and Firestore rules | Emulator guest, owner, manager and staff rule checks, direct private-record denials, tenant-scoped API tests. | Verify approved rules by release ID and index status by exact project. Repeat least-privilege workflows using two fixtures and separate role accounts. |
| Menus and tables | Chromium menu and profile edits, direct dish and logo photos via QR guest view, stable table ID, label updates, registration limits and pause controls. | Check downloaded/printed QR, original legacy link syntax, inventory and photos. Re-scan the **same** printed fixture after a second Preview build. |
| Permanent QR verification | Legacy and canonical URL resolution, complete/incomplete/unknown/outage/recovery states and exact tenant/table. | Capture Android Chrome and iPhone Safari camera-open evidence while signed out; no Vercel login required on approved guest route. Test active, disabled and unknown tables. Original stable alias must remain unchanged pending explicit production approval. |
| Dine-in orders and statuses | Emulator validates catalog prices, availability and idempotency; Chromium reviews cart, places counter order, refreshes receipt, drives staff status changes and settles mock bill. | Request and submit strictly fictional orders; compare server snapshot, status/receipt and staff list. Test cancelled separately and retry after a lost response. No real orders or charges. |
| Waiter, water, bill and assistance | Emulator deduplicates open requests; Chromium checks water/assistance before order and staff accept/complete, and exercises an unpaid counter bill. | Send each from a signed-out fixture QR, confirm correct staff/table, status and duplicate handling. Bill is available only with unpaid items. |
| Festival/time greetings | Local midnight, opt-out, scoped rules and regional fixture tests. | Use fictional fixtures in two timezones/states, confirm only matching venue shows celebration; menu and service continue while it is displayed. |
| Subscriptions and renewals | Manual plan/payment/history, dates, grace, entitlement and owner queue verified; reminder gateway uses mocks and sending is disabled in Preview. | Confirm recorded versus unpaid figures, upcoming/overdue view, expiry/reactivation and no online charge. Live owner email requires separately approved stable routing, secure config, owner's MailApp consent and a verified single mail. |
| Mobile / tablet / desktop | Chromium viewport regression for guest, restaurant and Super Admin. | Verify both physical QR scanner flows and actual browsers, tablet and desktop portals, photo input and reconnect behavior. |
| Build, runtime and security | Node syntax, static artifact, private file exclusion, lockfile, emulators, rule and API tests and dependency audit. | Vercel must log a successful candidate build on original project, all functions must work, no critical error, deployed rules/indexes and scoped env preflight verified. |
| Preview pass and approval | Not run / not approved. | Record all hosted results and rollback prerequisites. Before a production deployment, obtain explicit approval for that candidate and release checklist. |

## Preview gates

1. Resolve a supported isolated **fixture-only** Firebase target and approved
   credentials without touching production Firebase. Check the target identity
   and test credentials in the platform's secret store (never chat or Git).
   No new project, key or billing change is implied by these instructions.
   The parked staging resources and their old credentials are not part of this
   candidate. The older alias is protected and is not a test of this build.
2. In the **existing Vercel project** create only an authorized separate
   protected Preview for the reviewed SHA, with test-only scope;
   `QR_DEPLOYMENT_MODE=staging` and `VERCEL_ENV=preview` must agree. Verify
   separation from the live Firebase project ID, preserve current deployments
   and stable alias, and keep billing manual, email off, and gateways unconfigured.
   Read config by name/scope only; run focused preflight privately in Preview.
   Do not weaken deployment protection or inject a bypass into a guest URL.
   If the guest route cannot be verified with normal signed-out phone browsers,
   record it as a failed release gate and agree on a safe testing surface.
3. In the isolated target verify the rules release and each composite index
   state. Check active/history order and bill queries, guest projections and
   photo blob index exclusion. The [Firestore emulator does not enforce
   compound indexes](https://firebase.google.com/docs/emulator-suite/connect_firestore);
   local green is insufficient. Verify that the candidate cannot serve private
   source files as static assets and that public menu, portal and admin routes
   still load. Capture redacted build and functional evidence.
4. Confirm the actual Vercel team plan before onboarding paying customers.
   [Vercel Hobby permits personal, non-commercial use only](https://vercel.com/docs/limits/fair-use-guidelines).
   The connector did not disclose the team's plan. Do not upgrade or move the
   project without explicit permission.

## Recovery gates for the approved release

- Record the exact last good deployment ID, production Firebase project and
  rules release/index inventory. Keep the recoverable Git checkpoint and
  release SHA. Never unlink or repoint the stable domain as a trial run.
- Firestore [managed export/import requires billing](https://firebase.google.com/docs/firestore/manage-data/export-import).
  Do not enable it automatically. An alternative requires a reviewed encrypted,
  access-scoped export with a completeness check and an isolated restore drill,
  including Firestore native types/subcollections, original stable IDs, Auth
  identity/membership mapping and retained audit/payment history. The owner
  must approve the storage destination, key holder and retention. An emulator
  export or Git checkpoint alone is **not** a live-data backup.
- Confirm backward-compatible rules, indexes and data shape before rollout.
  Vercel rollback restores code, not orders, Firebase rules, indexes or data.
  Pause on regressions, preserve transactions, and use separately approved
  restoration if needed; never bulk-delete or restore over live data as a test.
- Production approval must name the exact candidate, known-good rollback
  target, acceptance evidence and expected infrastructure/permission changes.
  A protected Preview, green CI or an older approval is not production approval.
