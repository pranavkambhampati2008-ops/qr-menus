# TableReach | Premium hospitality pilot

## Show the experience in three minutes

1. Scan an active table QR for a **synthetic** restaurant. Open the menu, jump to a course, add a dish and review the cart. The same menu and QR work with **Signature** (ivory editorial), **Botanical** (sage resort) and **Noir** (dark dinner service).
2. In the hotel portal, open **Menu Studio → Choose your menu design**. Save a different design as an owner or manager and rescan the original QR. No reprint is required. The Base offer is the existing Starter plan; it includes a discreet **Powered by TableReach** watermark. Active Professional and Premium hide it. Missing or unrecognized plan IDs keep it. Prices and plan limits did not change.
3. Show the hotel workspace for menu availability, service requests, tables and billing. Show the super-admin control centre separately, using a synthetic account and sanitized sample records, never as a restaurant login. Keep the platform account, data and PIN private.

The optional browser fixture captures are real application screens using disposable local emulator data. They are useful for a design pitch, not evidence of a live restaurant, accounting integration, provider delivery, or completed rollout. To capture: `QR_DESIGN_SCREENSHOTS=/path/to/folder npm run test:browser` (only local Auth/Firestore).

## Deploy without replacing existing QR codes

- Work from the staging branch and matching staging Firebase project. Apply the tested `firestore.rules` **to staging first**; without the new owner/manager rule, all design saves are denied. A missing design is backward-compatible and uses Signature. No bulk data migration is needed for designs. Do not use application runtime keys to manage Firebase IAM or deploy rules.
- Deploy as a protected Vercel **Preview**, with the same-project browser configuration, service secret, rate-limit key and approved preview origin. Close the loop by changing a design in the real staging portal, opening the existing QR on a second browser, and exercising the guest, hotel and administrator workflows with test records. Check Base and upgrade watermark states, small mobile screens, and sign-out.
- Before a commercial release, complete the hosting-plan, credentials, backups/restore, provider acceptance and operational sign-off gates in [PRODUCTION-READINESS.md](PRODUCTION-READINESS.md). Verify the release retains the established public origin so printed QR links keep working. This build deliberately keeps provider checkout in test mode. Do not change DNS, accept live payments or promote a build merely because the UI passes.
- If necessary, roll back the app to its prior verified artifact. Keep the validated, backward-compatible rules unless a rules incident requires an approved rules rollback. Preserve existing restaurant data and QR IDs.
