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
4. Automated plan upgrades/downgrades, refunds, cancellation UX and a dedicated payment-retry screen are not implemented yet.
5. Existing legacy restaurant records without a `subscriptionStatus` field remain accessible for backward compatibility. New signups are gated from the start.
