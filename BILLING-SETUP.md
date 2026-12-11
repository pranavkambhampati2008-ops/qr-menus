# TableReach subscription billing — private preview

## Confirmed commercial terms
- Starter: ₹399/month + applicable GST; 7 active registered QR tables.
- Professional: ₹699/month + applicable GST; 11 active registered QR tables.
- Premium: ₹999/month + applicable GST; unlimited active registered QR tables.
- Inactive/deactivated tables do not count toward the limit.
- Registered table IDs are immutable. Table documents cannot be deleted or reassigned; deactivation preserves the QR URL.

## Test-mode environment variables
Configure these only in the Vercel **Preview** environment:
- `FIREBASE_SERVICE_ACCOUNT`: existing Firebase Admin service-account JSON (never commit or paste it into chat).
- `RAZORPAY_KEY_ID`: must begin with `rzp_test_`. The backend deliberately rejects live keys.
- `RAZORPAY_KEY_SECRET`: Razorpay test-mode key secret.
- `RAZORPAY_WEBHOOK_SECRET`: secret configured for the Razorpay test-mode webhook.
- `GST_RATE_PERCENT`: currently defaults to 18. Confirm the applicable GST classification/rate and registration/invoicing treatment before any live billing.

## Razorpay webhook configuration
Set the test-mode webhook URL to:
`https://<private-preview-domain>/api/billing/webhook`

Subscribe to:
- `subscription.activated`
- `subscription.charged`
- `subscription.pending`
- `subscription.halted`
- `subscription.cancelled`
- `subscription.paused`
- `subscription.resumed`
- `subscription.completed`

Checkout callback signature verification is not enough to activate an account. The backend only changes the subscription to active after a valid webhook signature and a matching stored Razorpay subscription ID. Duplicate webhook event IDs are ignored.

## Enforcement
- New restaurant accounts start with `subscriptionStatus: inactive`.
- Customer menu visibility, ordering, service requests, menu writes and operational updates are blocked unless the subscription is active.
- Owner/manager access to the portal, subscription status and invoice records remains available.
- Table creation and activation are server-side only; the API enforces active-table plan limits.
- Razorpay is configured with customer notifications and a 120-cycle monthly subscription (10-year maximum), so recurring collection and provider-side retry notifications are handled by Razorpay.

## Important launch blockers
1. This implementation is test-mode only. Live Razorpay keys are rejected; no live payments or production deployment are enabled.
2. Razorpay test credentials and a test webhook secret must be configured in Vercel Preview before checkout can be exercised.
3. The invoice records currently store the payment amount and a calculated GST split. They are not yet a substitute for a legally compliant GST tax invoice; production invoicing needs the seller's legal name/address/GSTIN, customer billing details, invoice numbering and tax review.
4. Super Admin now provides a read-only verified subscription invoice ledger with CSV export, QR activation/deactivation, and Razorpay end-of-cycle cancellation requests. Automated plan upgrades/downgrades, refunds and a dedicated payment-retry screen remain unimplemented.
5. Existing legacy restaurant records without a `subscriptionStatus` field remain accessible for backward compatibility. New signups are gated from the start.


## Super Admin SaaS controls (private preview)
- Subscription management reads the provider-backed subscription state and billing period. End-of-cycle cancellation is requested directly from Razorpay in test mode; the portal does not mark a subscription cancelled locally. The signed Razorpay webhook remains authoritative for the final status.
- The payment ledger displays subscription invoices written only after verified subscription webhooks. It is read-only; administrators cannot manually mark payments as paid.
- QR registry actions can deactivate or reactivate registered tables. The table document and its URL identity are never deleted or reassigned. Reactivation checks the restaurant's active subscription and the applicable plan QR limit.
- QR activation/deactivation and subscription cancellation requests are written to the administrator activity log.
- Plan upgrades/downgrades and refunds are intentionally withheld until a provider-synchronised workflow, proration rules and refund reconciliation are implemented.


## Super Admin plan catalogue

The private Super Admin portal includes a plan editor backed by Firestore `systemBillingPlans`.

- Create plans with a stable lowercase plan ID, display name, base price, QR allowance, billing period (daily, weekly, monthly or yearly), and interval (1–12).
- Edit a plan to change the terms used for future subscriptions. A changed plan invalidates its cached Razorpay Plan ID so the next checkout creates a provider plan with the updated amount and frequency.
- Existing active subscriptions are not migrated or repriced by editing a catalogue plan. Their stored amount, frequency, QR allowance and Razorpay subscription remain unchanged.
- Archive is the supported removal operation. Hard deletion is deliberately avoided to preserve historical billing references. A plan with active, pending or past-due subscriptions cannot be archived.
- The plan editor changes the catalogue and checkout behaviour; it does not yet implement automated upgrades/downgrades for existing subscribers.
