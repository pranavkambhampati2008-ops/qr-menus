const admin = require("../lib/firebase-admin");
// Usage: FIREBASE_SERVICE_ACCOUNT='{"type":...}' node scripts/set-staff-claim.js staff@example.com RESTAURANT_ID
const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
const email = process.argv[2];
const restaurantId = process.argv[3];
if (!raw || !email || !restaurantId || !/^[A-Za-z0-9_-]{1,40}$/.test(restaurantId)) throw new Error('Set FIREBASE_SERVICE_ACCOUNT and provide a staff email and restaurant ID.');
admin.initializeApp({ credential: admin.cert(JSON.parse(raw)) });
(async () => { const user = await admin.getAuth().getUserByEmail(email); await admin.getAuth().setCustomUserClaims(user.uid, { ...(user.customClaims || {}), staff: true, restaurantId }); console.log('Staff claim set for', email, 'at restaurant', restaurantId); })().catch(e => { console.error(e); process.exit(1); });
