"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { acceptsGuests, hasVenueEntitlement, lookupVerifiedOwner } = require("../lib/pilot-access");
const { clientAddress, limiterKey } = require("../lib/guest-controls");

test("only a verified, subscribed and active restaurant is open to guests", () => {
  const verified = { status: "active", subscriptionStatus: "active", ownerVerifiedAt: { toMillis: () => 1 } };
  assert.equal(acceptsGuests(verified), true);
  assert.equal(acceptsGuests({ ...verified, ownerVerifiedAt: null }), false);
  assert.equal(acceptsGuests({ ...verified, subscriptionStatus: "inactive" }), false);
});
test("only an approved venue with explicit active subscription may add operations", () => {
  assert.equal(hasVenueEntitlement({status:"active",subscriptionStatus:"active"}),true);
  assert.equal(hasVenueEntitlement({status:"paused",subscriptionStatus:"active"}),true);
  for (const status of ["pending","suspended","archived"]) {
    assert.equal(hasVenueEntitlement({status,subscriptionStatus:"active"}),false);
  }
  assert.equal(hasVenueEntitlement({status:"active"}),false);
  assert.equal(hasVenueEntitlement({status:"active",subscriptionStatus:"past_due"}),false);
});
test("owner approval reads Firebase Auth and requires an enabled verified account", async () => {
  const good = { uid: "owner1", email: "owner1@example.com", emailVerified: true };
  assert.deepEqual(await lookupVerifiedOwner({ getUser: async () => good }, { ownerUid: "owner1" }), good);
  await assert.rejects(lookupVerifiedOwner({ getUser: async () => ({ ...good, disabled: true }) }, { ownerUid: "owner1" }), { status: 409 });
  await assert.rejects(lookupVerifiedOwner({ getUser: async () => ({ ...good, emailVerified: false }) }, { ownerUid: "owner1" }), { status: 409 });
});
test("guest rate limit identity uses local socket or a single verified proxy header", () => {
  assert.equal(clientAddress({socket:{remoteAddress:"::ffff:192.0.2.2"}, headers:{"x-forwarded-for":"192.0.2.1"}},{}), "192.0.2.2");
  assert.equal(clientAddress({headers:{"x-forwarded-for":"192.0.2.1"}},{VERCEL:"1"}), "192.0.2.1");
  assert.equal(clientAddress({headers:{"x-forwarded-for":"192.0.2.1, 192.0.2.2"}},{VERCEL:"1"}), null);
  assert.equal(limiterKey({VERCEL:"1"}), null);
});

test("a staged build serves only approved public Firebase fields and cannot join production", () => {
 const {targetConfig,validateAccount}=require("../lib/firebase-target");
 const live="qr-menus-02kmp";
 const staging="qr-staging-only";
 const app={projectId:staging,apiKey:"public_fixture",appId:"fixture-app",authDomain:"staging.example",private_key:"excluded"};
 const e={FIREBASE_WEB_CONFIG:JSON.stringify(app), QR_DEPLOYMENT_MODE:"staging",QR_LIVE_FIREBASE_PROJECT:live,VERCEL_ENV:"preview",VERCEL:"1"};
 assert.equal(targetConfig(e).projectId,staging);
 assert.equal(targetConfig(e).private_key,undefined);
 assert.throws(()=>validateAccount({project_id:live},e),/does not match/);
 assert.throws(()=>targetConfig({...e,FIREBASE_WEB_CONFIG:JSON.stringify({...app,projectId:live})}),/isolated/);
 assert.throws(()=>targetConfig({...e,VERCEL_ENV:"production"}),/isolated/);
 assert.throws(()=>targetConfig({...e,QR_DEPLOYMENT_MODE:"production"}),/approved production/);
});


test("only approved production scope can publish a stable QR origin",()=>{
  const {printedQrOrigin}=require("../lib/firebase-target");
  const env={QR_DEPLOYMENT_MODE:"production",VERCEL_ENV:"production",APP_BASE_URL:"https://restaurant.example.test/"};
  assert.equal(printedQrOrigin(env),"https://restaurant.example.test");
  assert.equal(printedQrOrigin({...env,VERCEL_ENV:"preview"}),null);
  assert.equal(printedQrOrigin({...env,QR_DEPLOYMENT_MODE:"staging"}),null);
  assert.equal(printedQrOrigin({...env,APP_BASE_URL:"https://restaurant.example.test/path"}),null);
});
