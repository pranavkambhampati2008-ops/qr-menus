# TableReach subscription billing

## Current candidate: manual subscriptions

New subscriptions use Basic ₹399, Standard ₹699, or Premium ₹999 per month.
The catalog preserves the existing `starter`, `professional`, and `premium`
identifiers and the default active QR allowances. A Super Admin can change the
table limit and grace days for future paid terms without changing those prices
or existing receipts. The manual ledger records funds already received; it is
not a payment gateway or a GST tax invoice.

In Super Admin → Manual billing, select a restaurant, assign a plan and start
date, then record a confirmed payment with its receipt date, reference, method
and amount. A verified payment creates one ledger item per reference; retrying
the same receipt does not create a second item. A change to a different tier
takes effect at the next paid period. Excess active tables must be deactivated
before a downgrade; their printed QR IDs remain the same. A date extension
requires an internal note and is distinct from a payment. Existing legacy
agreements are not automatically migrated. Online checkout is disabled by
default; the prior test workflow is available only in an explicitly configured
Preview sandbox, never in Production.

### Renewals and email

The private dashboard shows upcoming renewals (within seven days) and overdue
subscriptions. Dates use India Standard Time and coverage ends at the renewal
date plus the selected grace period. The app blocks new guest orders and new
table activations after that time, even if no background job runs.

A source-only daily email job is available behind opt-in configuration. It
sends the platform owner counts only, not customer contact details or payment
references. It uses one deduplicated digest per IST day and does not send if
nothing is due. No schedule, provider or key has been enabled for this candidate.
Before production activation, verify the approved existing sender and hosting
plan, supply a strong `CRON_SECRET` via the secure hosting settings, and
configure the approved scheduler to make an authenticated GET to
`/api/admin/management?renewalDigest=1` once daily. The production-only toggle
`TABLEREACH_RENEWAL_EMAIL` remains disabled until that is specifically verified.
Check receipt and job logs before considering this acceptance gate complete.
The linked [Vercel cron documentation](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs)
and [Resend idempotency guidance](https://resend.com/docs/dashboard/emails/idempotency-keys)
describe the provider-side authentication and duplicate protection used by this design.

## Legacy Preview notes

The following historical instructions describe the preserved Razorpay test
workflow and guest bill settlement. The old subscription prices, checkout and
statuses are legacy references, not the current manual subscription workflow.
Use `TABLEREACH_BILLING_MODE=sandbox` only in an isolated, approved Preview. Checkout creation, verification and the
legacy provider webhook require `QR_DEPLOYMENT_MODE=staging`,
`VERCEL_ENV=preview`, and complete test-only credentials. Production defaults
to the manual ledger; do not configure or activate a gateway for this release.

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


## Staff-confirmed bill settlement and final invoice foundation

The customer bill request remains an **outstanding bill snapshot** only. It does not issue a final invoice or trigger any delivery.

Staff now confirms the amount received and selects the payment method in the staff dashboard. The dashboard calls `POST /api/bills/settle` with the signed-in Firebase ID token. The server verifies the staff custom claims and restaurant assignment, checks that the bill belongs to the restaurant and the active table session, reconciles every immutable bill line against its source order, and rejects missing, cancelled, already-paid, or mismatched orders.

A successful settlement transaction:
- Marks the bill settled and the table session closed.
- Marks the included orders paid.
- Allocates a restaurant-specific sequential invoice number.
- Creates one immutable invoice record keyed by the bill ID.
- Creates one delivery-outbox record keyed by the same invoice ID.

Repeated requests return the existing invoice instead of creating another. Direct client writes to settle bills or close bill-requested sessions are denied by Firestore rules. The Admin SDK endpoint is the sole settlement path.

### Delivery status: not yet activated

The settlement foundation does **not** yet generate a PDF or send WhatsApp/email. The outbox deliberately records delivery as blocked/pending until the following are implemented and configured:
- A PDF renderer and secure private document storage.
- A transactional email provider and verified restaurant business email.
- WhatsApp Business Cloud API credentials, an approved message template where required, a valid customer phone number in E.164 format, and explicit customer consent.
- A customer phone/consent capture flow and restaurant invoice-delivery settings.
- Retry and provider-webhook handling that updates the existing outbox record without issuing a second invoice.

Do not tell customers that a bill has been sent until both delivery channels have actually confirmed their respective send outcomes. Missing credentials or destinations must remain visible as delivery failures/configuration gaps; they must never be treated as successful sends.


## Final paid-bill PDF delivery configuration

The customer bill-request flow collects an international-format WhatsApp number and explicit consent. The customer is told that the final receipt is sent only after staff confirms payment. The number and consent timestamp are attached to the outstanding bill snapshot; no final invoice or message is created at request time.

On successful staff settlement, the server creates the invoice once, renders a PDF payment receipt, then attempts both configured delivery channels. The PDF is a payment receipt, not a GST tax invoice. Tax classification, GSTIN, seller address and other statutory invoice fields have not been validated.

### Required Vercel Preview environment variables

Configure these only in the **Preview** environment. Never commit credentials:

- `FIREBASE_SERVICE_ACCOUNT`: existing Firebase Admin service account.
- `FIREBASE_STORAGE_BUCKET`: Firebase Storage bucket name, for example the bucket shown in Firebase project settings. The service account needs permission to create/read objects.
- `RESEND_API_KEY`: Resend API key.
- `BILL_EMAIL_FROM`: sender address verified in Resend, e.g. `TableReach Receipts <receipts@your-verified-domain>`.
- `WHATSAPP_ACCESS_TOKEN`: Meta WhatsApp Cloud API access token.
- `WHATSAPP_PHONE_NUMBER_ID`: WhatsApp Business phone-number ID.
- `WHATSAPP_BILL_TEMPLATE_NAME`: approved WhatsApp template name.
- `WHATSAPP_BILL_TEMPLATE_LANGUAGE`: approved template language code; defaults to `en`.
- `WHATSAPP_API_VERSION`: Graph API version; defaults to `v21.0`.

The WhatsApp template must be approved by Meta and configured with a **document header** plus two body placeholders: invoice number and total paid. This is a business-initiated template message because submitting a bill request through the web menu does not itself open a WhatsApp customer-service conversation. Do not replace it with an unapproved free-form message.

### Delivery and retries

- Email uses the same PDF as an attachment. Resend receives a stable idempotency key derived from the invoice ID.
- WhatsApp uses a short, unguessable Firebase Storage download token URL in the approved document-header template.
- Delivery states are tracked independently for email and WhatsApp in `invoiceDeliveryOutbox/{invoiceId}`.
- Staff can retry failed or unconfigured channels from the staff desk. A sent channel is not resent when retrying the other channel.
- A network timeout with an ambiguous provider outcome is marked `delivery_unknown` and is deliberately not retried automatically; check provider logs before manually resolving it. This avoids blindly sending duplicate customer messages.
- Delivery credentials are optional for the private preview. Without them, the invoice is still generated after payment, while the relevant channel remains marked unconfigured. No UI should claim delivery succeeded unless the provider accepted the message.
- The restaurant business email is editable in the Restaurant Portal under **Business email for paid bill receipts**. It uses the restaurant's registered business email field.

## WhatsApp paid-receipt status webhook

For WhatsApp Cloud API delivery status updates, set the Meta webhook callback to:
`https://<private-preview-domain>/api/whatsapp-webhook`

Configure:
- `WHATSAPP_APP_SECRET`: Meta App Secret used to validate `X-Hub-Signature-256`.
- `WHATSAPP_WEBHOOK_VERIFY_TOKEN`: private verification token used during Meta's GET challenge.
- Subscribe the WhatsApp webhook to message status events.

The endpoint updates the existing invoice outbox and invoice record for `sent`, `delivered`, `read`, and `failed` statuses. It ignores out-of-order status downgrades. Provider acceptance (`sent`) is not proof that the customer read the message.

## Existing Google account alternative for owner-only reminders

The optional [standalone owner renewal script](ops/owner-renewal-google/SETUP.md)
can use the owner's existing Google account instead of a verified transactional
sender domain. It requests only an outbound fetch and send-only mail scope.
It cannot read the owner's inbox or send to recipients supplied by the venue.
The existing release must have an approved, directly reachable production
origin plus a dedicated count-only secret. Hosted activation, owner OAuth
approval and delivery verification are still required. No script or trigger is
installed by this repository.
