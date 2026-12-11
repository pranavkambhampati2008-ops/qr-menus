# QR Menus pilot operations checklist

The restaurant and platform owners fill in named owners, scope, evidence links,
release date, and sign-off before admitting a pilot restaurant. Do not put
customer data, phone numbers, identity documents or credentials in this file.

## Opening and service

- Assign a named shift lead and an operator reachable through the approved
  support channel. Test that channel, publish it on the pilot landing materials,
  and give staff paper order and payment confirmation instructions.
- Use protected staging and test data first. On a two-table drill, require one
  order per retry key; check order status from the original guest tab and ensure
  the other table cannot see it. Check that the three-minute desk alert appears.
  This is an in-browser alert, not a paging system; keep the order desk open.
- If the desk loses connectivity, pause new QR orders and announce counter-only
  service in person. Keep paper tickets. Before asking a guest to pay again,
  check the bill ledger and the counter payment method first.
- Where triggered, cancellation/reconciliation disputes are handled manually by
  the authorised restaurant manager. Document the reason and reference in the
  restricted incident or reconciliation log. Do not issue an automated refund
  or collect replacement payment based on a browser timeout.

## Monitoring and data continuity

- Check HTTPS uptime at the public entry point and observe Vercel 5xx/429 rates,
  guest throttling logs, Firebase errors, failed invoice jobs, and webhook
  repetitions. Route alerts to the named responder; demonstrate one alert and
  resolution on staging. Generate no synthetic real customer orders for uptime.
- Agree a tested backup and recovery method, retention, private destination,
  region, access roles, recovery time and recovery point objectives. Managed
  Firestore backup/export/PITR are billing-enabled services, not free-tier
  guarantees. If a no-cost external backup procedure is chosen, use an
  authorised, encrypted off-site export with quota and consistency checks.
  Do not call it ready until a restore is tested. Retain versioned Firestore
  rules, configuration and release commit SHA. Monitor receipt and rate-limit
  storage; managed TTL is optional and must not be enabled without cost approval.
- Before launch, restore one staged backup into a separate isolated database.
  Verify counts and relationships of sample menus, tables, orders, bills and
  receipts and verify tenants remain isolated. Document time and results.
  Never test restoration by overwriting the live database. Do not republish
  receipt or service-request contact details in test reports.

## Policy and rollout ownership

- An approved human publishes the actual support route, terms, privacy notice
  and cancellation/refund terms. Confirm where data is stored, who handles
  customer requests, retention, and that an optional receipt message is limited
  to the one paid bill. These notes are an operations checklist, not legal text.
- Verify each restaurant's authority and legal details independently, with a
  short private evidence reference. Do not enter passport, ID or tax documents
  into an approval reason.
- At cutover, deploy compatible rules, API and client after migration rehearsal
  and with ordering paused until smoke checks succeed. Use Vercel's previous
  verified artifact and the matching Firestore rules if rollback is necessary.
  If application/rules versions don't match, switch to counter only and
  reconcile in-flight guest orders first. Rollback does not undo payments,
  invoices or external messages. Never delete or replay them blindly.
