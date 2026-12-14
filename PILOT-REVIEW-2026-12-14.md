# TableReach pilot review · 14 December 2026

**Decision — hold the 20-restaurant rollout.** The changes are on work/pilot-admin-corrections. Production approval remains outstanding. No domain, hosted restaurant records, deployed Firebase rules or credentials were changed. The branch contains a proposed rules revision.

## Baseline and diagnosis

The named work/functional-mvp-hardening branch is 146 commits ahead of main but lacks admin.html and api/admin.js. The starting snapshot for this branch is 607413886bb7a5e783ec390d5c3f2df36760fbc5 on work/qr-pilot-staging, a direct descendant 192 commits further ahead. The audit covered branch differences, application entry points, auth and role checks, API handlers, rules, indexes, tests, build and deployment settings. Live Firebase data, deployed rules, IAM, backups and historical access logs were unavailable for verification.

Static web pages use Firebase Auth and Firestore listeners for restaurant operations. Vercel functions handle privileged writes, orders, guest requests, invitations, subscriptions and settlement. Server-managed menu photos use restricted Firestore records. Customer URLs retain restaurant and table IDs. The allowlisted build emits 26 assets and leaves 12 functions on the server.

The former admin editor and endpoint only accepted name, email, contact, phone, city and state. No admin path saved hours, address or menu edits. Admin access checks a verified allowlisted Google identity and a PIN session bound to UID and authentication time. A restaurant owner role does not grant platform access. The admin handler uses the server SDK. Relaxing client rules would not repair missing server credentials.

The latest observed qr-menus-staging preview ran f6ed3ff1, an older revision. Its listed Preview variables lacked FIREBASE_SERVICE_ACCOUNT. The deployed admin handler requires it on cold start. The separate private preview lists a service account but has branch-specific settings and no listed APP_BASE_URL. No credentials were decrypted or transferred. A 30-minute log query returned no matching admin error group. The original incident cannot be attributed to a particular UID, deployment or request without a reproduction.

## Changes and limits

- Super Admin now has status search and filtering, real status counts, recent registrations, IST order totals and a restaurant details dialog. It shows staff roles, table controls, the latest 20 dated orders and up to 30 activity entries. The latter currently reads all matching events before trimming. Paginate high-volume reads before scaling.
- Profile changes and dish saves use the existing authenticated endpoint, explicit field checks, atomic activity records and update-time conflict checks. Reload old admin tabs before editing. The profile editor uses existing publicProfile fields and propertyType. The optional new top-level coverUrl holds an HTTPS link. It requires no backfill. Admin creation supports the same fields. Only public image links should be used. Verify media cleanup after replacing a managed logo.
- Menu prices are whole rupees. Categories remain dish attributes. Staff and order lists are read-only in details. Table activation uses the plan limit and approved status. Archive is reversible and preserves history. No hard delete or QR regeneration was added.
- Restaurant tools now filter by dish, category, availability and live order stage. Guest pages display the optional cover. The existing menu designs, QR routing, cart, team, reports and service desk remain. There is no standalone customer directory or support ticket system. The admin dashboard prioritises five portfolio totals and restaurant actions, with expandable billing metrics and mobile account cards. The restaurant workspace links directly to open orders, service requests and settled receipts. Category changes use a Firestore transaction on up to 100 loaded dishes with a conflict check. Guest pages show the validated table label alongside its durable ID. Full device and operational acceptance remains open.
- Proposed rules reserve staff creation and role changes for the team endpoint, while retaining first-owner enrolment in one batch and owner revocation. The team endpoint rechecks owner access in the transaction, rejects mismatched profiles or claims, requires fresh sign-in on a changed role and stops generating invitations if the project URL is absent. Validate with two tenants before deploying these rules.
- Static preflight shares the billing scope validator without loading Firebase. The SDK bridge resolves its official modules on demand. Existing scope and credential validation remains. CI includes the new branch and isolated browser checks. Automatic deployment is disabled for the branch.

## Evidence and acceptance

Local Node 24.24 ran 61 tests in 17 test files, all passing. The first receipt check failed to import the unavailable Firebase SDK before the lazy-loading change. The rerun passed. The local static build ran through node scripts/build-public.js. The release configuration and provider checks are separate. The browser fixture used Edge with intercepted requests at 390 × 844 and 1440 × 844. The separate restaurant and customer browser checks used the same widths. Both verified menu search, category rename, table identity, a cart order and all four service request payloads. No live provider was contacted by those tests. These are UI contract checks. Only the emulator suites and hosted tests can establish persisted results and rules behaviour.

| Acceptance area | Evidence | Still required |
| --- | --- | --- |
| Admin login, logout and session duration | Identity and session tests, simulated unlock | Real Google, PIN, refresh, revocation and sign-out |
| Add, edit, deactivate, reactivate, delete | Mock endpoint confirms edit, denial, stale write rejection and audit log | Emulator create, approve, suspend, archive and restore, then staging readback |
| Manager login and isolation | Simulated Google and wrong-account checks | Direct database and API isolation with two test tenants, removed staff and expired accounts |
| Menu creation and edits | Browser submitted a new dish and hours, field validators passed | Verify persistence, availability, images and category edits from both portals |
| Tables, QR generation and mapping | Legacy URL and ambiguous query tests passed | Print and scan two tables per tenant, verify disabled and wrong-table cases |
| Orders, status changes, waiter, water and bills | Fixture order and four service form submissions passed | Place orders, verify totals, retries, status transitions, service completion and settlement |
| Staff roles and reports | Owner reset, mismatched tenant, role change, removal and pagination tested with fixtures | Invite, change role, revoke and verify access on a second device |
| Mobile and desktop | Both widths passed for admin, restaurant and guest browser fixtures | Real devices, customer cart and restaurant service flow, keyboard and console checks |

## Before release

1. Configure an isolated staging service account through the existing Vercel project's Preview settings only. Verify the service account and web app project IDs match each other and differ from live. Confirm the actual deployed revision, authorized Google domains, verified admin identity and server permissions. Avoid sending secrets in chat.
2. Run npm ci, npm audit --omit=dev --audit-level=high, npm run test:all, node scripts/admin-layout.js, node scripts/service-layout.js and npm run test:browser with Java, Firebase emulators and Chromium. Run node scripts/release-preflight.js --scope=preview with the intended configuration. The local environment lacks npm, Java and emulator dependencies. A temporary isolated runner was provisioned with dependencies but did not receive the application source. No emulator pass is claimed. No GitHub Actions run was visible for the first two implementation commits.
3. Verify rules and indexes in staging. Record tenant, role, action, HTTP result and server readback for every outstanding row. Use synthetic records only. Confirm dashboard counts match orders and recorded receipts. Verify the pilot workload at 20 restaurants and review read costs and error rates.
4. Confirm a recoverable backup and rehearse a restore into a separate database. Monitor admin failures, guest order failures, permission errors, duplicate tickets and billing discrepancies. Do not record tokens, PINs or personal data in logs. Stop onboarding on any tenant leak or incorrect table routing.
5. Obtain explicit production approval after acceptance. Record the current good deployment ID and rules revision before any release. Run the production-scoped preflight with the intended environment. Keep the existing project and domains.

## Rollback

For a preview regression, withdraw the candidate and reopen the previous verified preview. For an approved production rollout, pause new orders if integrity is in doubt, restore the previously verified deployment in the same Vercel project and verify login, a known QR and order visibility. Keep frontend and API revisions together. If the candidate rules were deployed, review the previous rules for access regressions before reverting. Keep staff access changes disabled during rollback and recheck tenant separation. Preserve orders and logs, reconcile in-flight writes by ID, and never restore a database over live orders without a separate approved recovery plan.
