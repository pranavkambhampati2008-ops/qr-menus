# QR Menus: isolated staging, free database path

Keep Cloud Firestore for the pilot; app data, Firebase Auth IDs, Firestore
transactions and security rules stay on the same platform. Swapping database
providers would require a rewrite and a tested migration. Do not export, change,
or repoint live data while preparing staging.

- A separate **Spark staging Firebase project** needs Authentication
  (Email/Password), the default Firestore database in the chosen region, and a
  Web App. Its **exact** project ID must differ from `qr-menus-02kmp`.
- In the protected **qr-menus-staging** Vercel project use **Preview** scopes
  only: `QR_DEPLOYMENT_MODE=staging`, `QR_LIVE_FIREBASE_PROJECT=qr-menus-02kmp`,
  fresh `GUEST_RATE_LIMIT_KEY`, public-field-only `FIREBASE_WEB_CONFIG`,
  matching private `FIREBASE_SERVICE_ACCOUNT` and the approved HTTPS origin
  in `APP_BASE_URL`. Store secrets directly in Vercel, never in chat or Git.
- The candidate keeps the existing production project and data untouched.
  Preview refuses the live Firestore project or any credential/Web App
  mismatch. Deployment requires an explicit reviewed action, not a Git push.
  Use only emulator fixtures or new test tenants in staging.
- Do not enable Blaze, paid migration, metered add-ons or live Razorpay keys.
  Cloud Firestore's no-cost usage is limited; managed TTL/backup/restore/PITR
  are not free. Receipt delivery now signs a 15-minute link to an on-demand
  PDF, rather than requiring a paid Firebase Storage bucket. Provider tokens,
  test subscriptions, and restore verification remain separate release gates.
- Vercel Hobby is for personal/non-commercial use only. This private staging
  project does not certify eligibility for a real restaurant launch. Confirm
  a hosting plan that permits commercial use, its cost and capacity before
  any live customer release.

Official references: [Firestore billing](https://firebase.google.com/docs/firestore/pricing),
[Firebase Storage billing](https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024),
[Vercel Hobby terms](https://vercel.com/docs/plans/hobby).
