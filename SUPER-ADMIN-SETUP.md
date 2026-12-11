# Super Admin Portal — setup and security notes

The Super Admin interface is served at `/admin.html` on the private preview branch. Do not merge or promote it to production without explicit approval.

## Access and persistence

- Only `pranavkambhampati2008@gmail.com` is authorised. The backend checks the exact verified email and Google sign-in provider claim on every API request.
- There is no admin registration flow and no way to add another administrator.
- Google sign-in uses Firebase LOCAL persistence, so the Google account remains signed in on this browser across restarts until the user explicitly signs out, clears browser data, revokes access, or Google/Firebase invalidates the session.
- After Google sign-in, first-time access presents a one-time screen to create a 14-digit numeric administrator PIN and confirm it. No Node.js, Python, or manual hash generation is required.
- The backend hashes the PIN with scrypt and stores only the salted hash in Firestore at `adminConfig/portalSecurity`. The setup operation is protected by the exact verified Google allowlist and a Firestore transaction; once set, it cannot be set again through the portal.
- If the server-only Vercel environment variable `ADMIN_PORTAL_SECRET_HASH` is already configured, it takes precedence and the first-time setup flow is disabled. Never commit a PIN or hash, and never put either in a `NEXT_PUBLIC_` variable.
- The PIN is kept in JavaScript memory only after entry; it is not saved in localStorage/sessionStorage and must be entered again after a page reload.
- Five incorrect PIN attempts within a 15-minute window trigger a 15-minute lockout for that administrator identity.
- The portal no longer signs the user out due to inactivity or an eight-hour timer. The user can explicitly sign out using the portal's Sign out control.
- The PIN is a shared secret, not MFA. Anyone with access to the already-authenticated laptop and the PIN may control the portal. Protect the laptop with Windows sign-in, device encryption, and a screen lock. Do not use this configuration on a shared/public computer.
- All privileged API calls verify the Firebase ID token, allowlisted identity, and PIN server-side. Admin reads/writes use Firebase Admin SDK; actions are audit logged.

## Firebase prerequisites

1. Enable Google in Firebase Authentication.
2. Ensure the allowlisted Google account is verified.
3. Add the preview host to Firebase Authentication authorised domains.
4. Identity Platform upgrade and native TOTP MFA are not required for this design.

## Vercel prerequisites

- `FIREBASE_SERVICE_ACCOUNT` must contain the Firebase service-account JSON.
- `ADMIN_PORTAL_SECRET_HASH` is optional when using the in-portal first-run setup. If you choose to provision a hash externally, add it to the Preview environment only; keep it server-side. When present, it overrides the Firestore-stored PIN hash and disables first-run setup.
- Keep Vercel preview protection enabled. Do not promote to production or attach a public domain without explicit approval.

## Current feature coverage

- Dashboard counts, restaurant approval/rejection/suspension/reactivation, subscription snapshot, recent orders, PWA install support.
- Current limits: active-subscription plan changes and manual extensions are not supported; Razorpay webhooks remain authoritative for payment status. Admin notifications, support tickets, platform-wide festival templates, and emergency global pause controls are deferred.
- The administrator activity-log viewer is implemented and displays the latest 100 logged actions. It is not yet an exportable, long-retention audit archive.
- Dashboard aggregation currently has scale limitations; order count is based on latest 100 fetched orders, and MRR is an estimate rather than reconciled accounting revenue.
- Restaurant team access uses one-time, email-bound invitation links that expire after seven days. Invitees create or sign in to their own account, verify the invited email, and accept the invitation. Owners can change roles or revoke membership; staff access checks membership in Firestore rules and bill APIs.
- Dynamic subscription plans are loaded from the Super Admin catalogue; new plans and billing frequencies appear in the restaurant portal automatically.
- Full CI and private browser testing are required before release.
