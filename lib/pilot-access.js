"use strict";

function subscriptionEntitled(restaurant, now=Date.now()) {
  if (restaurant?.subscriptionStatus !== "active") return false;
  if (restaurant.billingMode !== "manual") return true;
  const start=restaurant.subscriptionStartsAt?.toMillis?.(),until=restaurant.subscriptionAccessUntil?.toMillis?.();
  return Number.isFinite(start)&&Number.isFinite(until)&&start<=now&&now<until;
}

// Only a trusted administrator can issue approval after checking ownership and
// the owner's Firebase Auth record. Old restaurants must be reviewed explicitly.
function acceptsGuests(restaurant) {
  return Boolean(restaurant && restaurant.status === "active" &&
    subscriptionEntitled(restaurant) &&
    typeof restaurant.ownerVerifiedAt?.toMillis === "function");
}

// A venue may pause its guest menu without losing operational access. An
// unapproved, suspended, or legacy record without explicit entitlement may
// not activate new tables or grant staff permissions.
function hasVenueEntitlement(restaurant) {
  return Boolean(restaurant && ["active", "paused"].includes(restaurant.status) &&
    subscriptionEntitled(restaurant));
}

function memberSessionCurrent(member, identity) {
  if (!member) return false;
  if (!Object.hasOwn(member, "reauthAfterSeconds")) return true;
  return Number.isSafeInteger(member.reauthAfterSeconds) && Number.isSafeInteger(identity?.auth_time) &&
    identity.auth_time >= member.reauthAfterSeconds;
}

async function lookupVerifiedOwner(auth, restaurant) {
  try {
    if (!restaurant.ownerUid) throw Object.assign(new Error("Assign a verified owner account before approval."), {status:409});
    const owner = await auth.getUser(restaurant.ownerUid);
    if (owner.emailVerified === true && !owner.disabled && owner.email) return owner;
  } catch (error) {
    if (!["auth/user-not-found", "auth/invalid-email", "auth/invalid-uid"].includes(error.code)) throw error;
  }
  const error = new Error("The restaurant owner must sign up and verify their email before approval.");
  error.status = 409;
  throw error;
}
module.exports = { subscriptionEntitled, acceptsGuests, hasVenueEntitlement, memberSessionCurrent, lookupVerifiedOwner };
