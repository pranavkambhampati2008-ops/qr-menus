"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ADMIN_EMAIL, isSuperAdminToken } = require("../lib/admin-auth");

test("only the allowlisted verified Google account is a super admin", () => {
  const valid = { email: ADMIN_EMAIL, email_verified: true, firebase: { sign_in_provider: "google.com" } };
  assert.equal(isSuperAdminToken(valid), true);
  assert.equal(isSuperAdminToken({ ...valid, email: "other@example.com" }), false);
  assert.equal(isSuperAdminToken({ ...valid, email_verified: false }), false);
  assert.equal(isSuperAdminToken({ ...valid, firebase: { sign_in_provider: "password" } }), false);
  assert.equal(isSuperAdminToken({ ...valid, firebase: {} }), false);
  assert.equal(isSuperAdminToken(null), false);
});

test("admin property editor accepts ordinary business emails and rejects malformed addresses", () => {
  const { isValidRestaurantEmail } = require("../api/admin");
  assert.equal(isValidRestaurantEmail("reservations@example.invalid"), true);
  assert.equal(isValidRestaurantEmail("front.desk+ops@hotel.example.invalid"), true);
  for (const value of ["", "@example.invalid", "front desk@example.invalid", "desk@hotel", "desk@@hotel.invalid", undefined]) {
    assert.equal(isValidRestaurantEmail(value), false);
  }
});

test("admin session hashes the credential and enforces idle and absolute expiry", () => {
  const {buildSession,sessionAllowed,IDLE_MS,ABSOLUTE_MS}=require("../lib/admin-unlock-session");
  const now=1_800_000_000_000, id={uid:"owner-fixture",auth_time:1_799_999_999}, raw="A".repeat(43);
  const session=buildSession(id,raw,now);
  assert.equal(sessionAllowed(session,raw,id,now),true);
  assert.equal(session.tokenHash.length,64);
  assert.equal(JSON.stringify(session).includes(raw),false);
  assert.equal(sessionAllowed(session,raw,id,now+IDLE_MS-1),true);
  assert.equal(sessionAllowed(session,raw,id,now+IDLE_MS),false);
  assert.equal(sessionAllowed({...session,lastSeenMs:now+ABSOLUTE_MS-1},raw,id,now+ABSOLUTE_MS),false);
  assert.equal(sessionAllowed(session,raw,{...id,auth_time:id.auth_time+1},now),false);
});

test("admin API session can be revoked without deleting a newer unlock", async () => {
  const {issueSession,verifySession,endSession}=require("../lib/admin-unlock-session");
  const docs=new Map(), id={uid:"owner-fixture",auth_time:1_799_999_999};
  const store={
    collection: name=>({doc:key=>({id:name+"/"+key,set:async data=>docs.set(name+"/"+key,data)})}),
    runTransaction: async fn=>fn({
      get: async ref=>({data:()=>docs.get(ref.id)}),
      update: (ref,changes)=>docs.set(ref.id,{...docs.get(ref.id),...changes}),
      delete: ref=>docs.delete(ref.id)
    })
  };
  const a=await issueSession(store,id);
  assert.equal((await verifySession(store,id,a.sessionToken)).uid,id.uid);
  const b=await issueSession(store,id);
  assert.notEqual(b.sessionToken,a.sessionToken);
  await endSession(store,id,a.sessionToken);
  assert.equal((await verifySession(store,id,b.sessionToken)).uid,id.uid);
  await endSession(store,id,b.sessionToken);
  await assert.rejects(verifySession(store,id,b.sessionToken),{status:401,code:"ADMIN_UNLOCK_REQUIRED"});
});
