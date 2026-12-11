# Super Admin Portal — setup and security notes

The Super Admin interface is served at `/admin.html`. It is a private preview feature on `feature/super-admin-portal`; do not merge or promote it to production without an explicit release decision.

## Access model

- One allowlisted identity: `pranavkambhampati2008@gmail.com`.
- Google Sign-In is the first factor.
- Firebase Authentication TOTP MFA is the second factor; use Google Authenticator.
- The API verifies Firebase ID tokens server-side, requires the exact email, verified email, Google as the first provider, a `totp` second-factor claim, an authentication age under eight hours, and a server-tracked inactivity window of 30 minutes.
- The browser uses session-only persistence and signs out after 30 minutes of inactivity or eight hours maximum. The API independently enforces the 30-minute inactivity window and eight-hour absolute authentication lifetime.
- No admin signup or client-side admin privilege is available.
- All privileged reads and writes go through `/api/admin` using Firebase Admin SDK. The client never writes approval status or audit records directly.
- Restaurant decisions are written to `adminActivityLogs`.

## Firebase prerequisites (not configured by this code commit)

1. In Firebase Authentication, enable Google as a sign-in provider.
2. Enable Firebase Authentication with Identity Platform and enable TOTP MFA for the project. TOTP MFA requires Identity Platform; enabling the provider is a project-level configuration step.
3. Ensure the Google account above is verified and can sign in to this Firebase project.
4. Add the deployed host to Firebase Authentication's authorised domains.
5. Confirm the Firebase Web App config in `firebase-config.js` is the intended project config.

## Vercel prerequisites

- The API requires the existing `FIREBASE_SERVICE_ACCOUNT` environment variable containing the Firebase service-account JSON.
- Keep the value server-side only. Never add it to `firebase-config.js`, browser code, Git, or client build variables.
- The preview project currently has Vercel SSO protection enabled for all deployments. Preserve that protection.
- This feature branch is not a production promotion. Do not disable preview protection or attach a public production domain.

## Current feature coverage

- Dashboard counts: restaurants by status, active paid subscriptions, active table QR codes, recent order count, estimated MRR, recorded invoice revenue.
- Restaurant queue: search, approve, reject with reason, suspend with reason, reactivate.
- Subscription snapshot and recent order table.
- PWA manifest and standalone desktop install experience.

## Known limitations before production

- Dashboard reads whole restaurant, subscription, and invoice collections and counts all table documents; this is an MVP aggregation strategy and should be replaced with maintained aggregate documents/pagination before scale.
- Order count currently represents the latest 100 orders fetched, not lifetime orders.
- MRR is estimated from active subscription base amounts; it is not a reconciled accounting ledger.
- Payment verification, subscription extension, plan changes, notifications, support tickets, festival administration, platform emergency switches, and detailed audit-log viewer are not yet implemented.
- TOTP enrollment cannot work until the Firebase project-level Identity Platform configuration is enabled and verified.
- Run the full CI suite and perform private browser testing before considering a release.
