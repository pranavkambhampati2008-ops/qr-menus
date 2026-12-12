# TableReach release-gap improvements

## Direct dish and logo photos

An approved restaurant with a current plan can upload from the existing dish
editor and profile editor. Keep using HTTPS URLs if preferred. The portal
resizes uploads to a maximum edge of 960 px and re-encodes them as bounded
JPEG thumbnails. Original files, including EXIF/GPS metadata, are not stored.
The server validates the JPEG and limits it to 128 KiB after optimization; each
venue can use up to 80 uploaded photos, including its logo. Removing or replacing
an upload with a link through the portal releases the stored slot.

Image data is separate from menu documents and cannot be read or modified by
browser Firestore clients. The existing server checks the current tenant and
menu eligibility and returns only the linked image. Browsers may cache a
successful image response briefly. Verify projected quota use before a large
rollout; these thumbnails use the existing project's Firestore quota, not a
new Firebase Storage bucket or a paid upgrade. See [Firebase storage billing
requirements](https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024)
and [Firestore quotas](https://firebase.google.com/docs/firestore/quotas).

## Restaurant Google sign-in

Restaurant owners and managers can use the Google identity attached to their
existing Firebase account. Workspace access is always keyed by Firebase UID
and a current restaurant membership. A Google-only identity with no assigned
workspace is not enrolled or approved. Existing password and password reset
remain available; password users should complete email verification before
their first Google sign-in. Google documents its [same-email account linking
behavior](https://docs.cloud.google.com/identity-platform/docs/link-accounts),
including its behavior with unverified passwords. Verify password and Google
sign-in on the same verified test UID in the existing hosted environment
before release. Hosted OAuth is not verified by an emulator login test.

## Renewal email using the owner's existing Google account

[The owner-only Apps Script](ops/owner-renewal-google/SETUP.md) does not need
a new transactional sender domain. The production-only authenticated summary
returns a date and two counts, not restaurant names, contact details or
payment records. The existing sender-based option is separate: enabling the
Google pull path does not enable the other sender. Real delivery is off until
the approved production origin and one-time owner Google authorization have
passed a hosted check. No trigger or external subscription is installed.
