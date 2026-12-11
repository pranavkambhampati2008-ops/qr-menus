"use strict";

// Only a trusted administrator can issue approval after checking ownership and
// the owner's Firebase Auth record. Old restaurants must be reviewed explicitly.
function acceptsGuests(restaurant) {
  return Boolean(restaurant && restaurant.status === "active" &&
    restaurant.subscriptionStatus === "active" &&
    typeof restaurant.ownerVerifiedAt?.toMillis === "function");
}

async function lookupVerifiedOwner(auth, restaurant) {
  try {
    const owner = restaurant.ownerUid ? await auth.getUser(restaurant.ownerUid) :
      await auth.getUserByEmail(String(restaurant.email || "").trim());
    if (owner.emailVerified === true && !owner.disabled && owner.email) return owner;
  } catch (error) {
    if (!["auth/user-not-found", "auth/invalid-email", "auth/invalid-uid"].includes(error.code)) throw error;
  }
  const error = new Error("The restaurant owner must sign up and verify their email before approval.");
  error.status = 409;
  throw error;
}
module.exports = { acceptsGuests, lookupVerifiedOwner };
