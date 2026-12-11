# Super Admin Portal — setup and security notes

The Super Admin interface is served at `/admin.html` on the private preview branch. Do not merge or promote it to production without explicit approval.

## Access and persistence

- Only `pranavkambhampati2008@gmail.com` is authorised. The backend checks the exact verified email and Google sign-in provider claim on every API request.
- There is no admin registration flow and no way to add another administrator.
- Google sign-in uses Firebase LOCAL persistence, so the Google account remains signed in on this browser across restarts until the user explicitly signs out, clears browser data, revokes access, or Google/Firebase invalidates the session.
- After Google sign-in, an 8–12 digit numeric administrator PIN is required to unlock the portal. The PIN is kept in JavaScript memory only; it is not saved in localStorage/sessionStorage and must be entered again after a page reload.
- The server stores only a scrypt hash in `ADMIN_PORTAL_SECRET_HASH`. Generate a hash locally with Node:

  `node -e 'const c=require("node:crypto");const p=process.argv[1];if(!/^\\d{8,12}$/.test(p||""))throw Error("PIN must be 8–12 digits");const s=c.randomBytes(16).toString("hex");console.log(s+":"+c.scryptSync(p,s,64).toString("hex"))' YOUR_PIN`

- Add the output as the server-only Vercel environment variable `ADMIN_PORTAL_SECRET_HASH`. Never commit the PIN or hash, and never put it in a `NEXT_PUBLIC_` variable.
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
- Add `ADMIN_PORTAL_SECRET_HASH` to the Preview environment only; keep it server-side.
- Keep Vercel preview protection enabled. Do not promote to production or attach a public domain without explicit approval.

## Current feature coverage

- Dashboard counts, restaurant approval/rejection/suspension/reactivation, subscription snapshot, recent orders, PWA install support.
- Known gaps: payment verification, subscription extension/plan changes, notifications, support, festival administration, emergency switches, and detailed audit-log viewer.
- Dashboard aggregation currently has scale limitations; order count is based on latest 100 fetched orders, and MRR is an estimate rather than reconciled accounting revenue.
- Full CI and private browser testing are required before release.
