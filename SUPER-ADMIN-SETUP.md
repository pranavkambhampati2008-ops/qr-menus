# Super Admin Portal — setup and security notes

The Super Admin interface is served at `/admin.html`. It is a private preview feature on `feature/super-admin-portal`; do not merge or promote it to production without an explicit release decision.

## Access model

- One allowlisted identity: `pranavkambhampati2008@gmail.com`.
- Google Sign-In is the authentication provider; the backend requires that exact verified email and the Google provider claim.
- Admin registration and additional admin accounts are disabled. Other Google accounts may authenticate with Firebase, but the Super Admin API rejects them.
- A separate high-entropy admin passphrase is required on every admin API request. The server stores only a scrypt hash in `ADMIN_PORTAL_SECRET_HASH`; the browser keeps the passphrase in memory only and clears it on sign-out/page reload.
- Generate a hash locally with Node.js:
  ```js
  const crypto = require("node:crypto");
  const salt = crypto.randomBytes(16).toString("hex");
  const passphrase = process.argv[2];
  if (!passphrase || passphrase.length < 16) throw new Error("Use a unique passphrase of at least 16 characters");
  crypto.scrypt(passphrase, salt, 64, (err, key) => {
    if (err) throw err;
    console.log(salt + ":" + key.toString("hex"));
  });
  ```
  Save that snippet as a local file such as `make-admin-hash.js`, run `node make-admin-hash.js "YOUR-UNIQUE-LONG-PASSPHRASE"`, then add the printed value to Vercel as the server-only environment variable `ADMIN_PORTAL_SECRET_HASH`. Do not commit the passphrase or hash to Git, browser code, or Firebase config. Rotate it by generating and setting a new hash.
- The API verifies Firebase ID tokens server-side, requires authentication age under eight hours, and maintains a 30-minute inactivity window in Firestore.
- The browser uses session-only Firebase persistence and signs out after 30 minutes inactivity or eight hours maximum. The API independently enforces these limits.
- All privileged reads and writes go through `/api/admin` using Firebase Admin SDK. The client never writes approval status or audit records directly.
- Restaurant decisions are written to `adminActivityLogs`.

## Firebase prerequisites

1. In Firebase Authentication, enable Google as a sign-in provider.
2. Ensure the allowlisted Google account above is verified and can sign in to this Firebase project.
3. Add the deployed host to Firebase Authentication's authorised domains.
4. Confirm the Firebase Web App config in `firebase-config.js` is the intended project config.
5. Identity Platform upgrade and Firebase TOTP MFA are **not required** for this single-account-plus-passphrase design.

## Vercel prerequisites

- The API requires `FIREBASE_SERVICE_ACCOUNT` containing the Firebase service-account JSON.
- Add `ADMIN_PORTAL_SECRET_HASH` as a server-only Vercel environment variable for the private preview environment. Never expose either secret in client-side variables.
- Keep the preview project's Vercel SSO protection enabled.
- This feature branch is not a production promotion. Do not disable preview protection or attach a public production domain.

## Current feature coverage

- Dashboard counts: restaurants by status, active paid subscriptions, active table QR codes, recent order count, estimated MRR, recorded invoice revenue.
- Restaurant queue: search, approve, reject with reason, suspend with reason, reactivate.
- Subscription snapshot and recent order table.
- PWA manifest and standalone desktop install experience.

## Known limitations before production

- Dashboard reads whole restaurant, subscription, and invoice collections and counts all table documents; replace with maintained aggregate documents/pagination before scale.
- Order count currently represents the latest 100 orders fetched, not lifetime orders.
- MRR is estimated from active subscription base amounts; it is not a reconciled accounting ledger.
- Payment verification, subscription extension, plan changes, notifications, support tickets, festival administration, platform emergency switches, and detailed audit-log viewer are not yet implemented.
- The passphrase is a shared secret, not phishing-resistant MFA. Use a unique random passphrase, retain Vercel preview SSO protection, enable Google account 2-Step Verification, and rotate the passphrase if exposed.
- Run the full CI suite and perform private browser testing before considering a release.
