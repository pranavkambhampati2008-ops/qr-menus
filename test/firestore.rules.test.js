"use strict";
const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { initializeTestEnvironment, assertSucceeds, assertFails } = require("@firebase/rules-unit-testing");
const { doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, Timestamp, serverTimestamp } = require("firebase/firestore");

let env;
const projectId = "demo-qr-menus-rules";

before(async () => {
  env = await initializeTestEnvironment({
    projectId,
    firestore: { rules: fs.readFileSync("firestore.rules", "utf8") }
  });
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, "restaurants/r1"), { name: "Test Restaurant", status: "active", ownerUid: "owner1", ownerVerifiedAt: Timestamp.now(), subscriptionStatus: "active" });
    await setDoc(doc(db, "restaurants/r1/members/owner1"), { uid: "owner1", role: "owner" });
    await setDoc(doc(db, "restaurants/r1/members/staff1"), { uid: "staff1", email: "staff1@example.com", role: "staff" });
    await setDoc(doc(db, "restaurants/r2"), { name: "Other Restaurant", status: "active", ownerVerifiedAt: Timestamp.now(), subscriptionStatus: "active" });
    await setDoc(doc(db, "restaurants/r2/members/staff2"), { uid: "staff2", email: "staff2@example.com", role: "staff" });
    await setDoc(doc(db, "restaurants/r1/tables/01"), { tableId: "01", tableNumber: 1, active: true });
    await setDoc(doc(db, "restaurants/r1/tables/02"), { tableId: "02", tableNumber: 2, active: false });
    await setDoc(doc(db, "restaurants/r3"), { name: "Paused Restaurant", status: "paused", subscriptionStatus: "active" });
    await setDoc(doc(db, "restaurants/r3/tables/01"), { tableId: "01", tableNumber: 1, active: true });
    await setDoc(doc(db, "restaurants/r4"), { name: "Unpaid Restaurant", status: "active", subscriptionStatus: "inactive" });
    await setDoc(doc(db, "restaurants/r4/tables/01"), { tableId: "01", tableNumber: 1, active: true });
    await setDoc(doc(db, "serviceRequests/request1"), { restaurantId: "r1", tableId: "01", type: "water", status: "open" });
    await setDoc(doc(db, "serviceRequests/request2"), { restaurantId: "r2", tableId: "09", type: "waiter", status: "open" });
    await setDoc(doc(db, "bills/bill1"), { restaurantId: "r1", tableId: "01", tableSessionId: "01-1", status: "outstanding", total: 250 });
    await setDoc(doc(db, "bills/bill1/orders/order1"), { orderId: "order1", total: 250, items: [] });
    await setDoc(doc(db, "restaurants/r1/tableSessions/01"), { restaurantId: "r1", tableId: "01", sessionId: "01-1", billId: "bill1", status: "bill_requested", billTotal: 250 });
  });
});

after(async () => { if (env) await env.cleanup(); });

const staffDb = () => env.authenticatedContext("staff1", { staff: true, restaurantId: "r1" }).firestore();
const otherStaffDb = () => env.authenticatedContext("staff2", { staff: true, restaurantId: "r2" }).firestore();
const ownerDb = () => env.authenticatedContext("owner1").firestore();
const guestDb = () => env.unauthenticatedContext().firestore();

test("restaurant managers can change only to a supported design; plans and watermark aren't client-writable", async () => {
  await env.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), "restaurants/r1/members/manager1"), {uid:"manager1", role:"manager"});
  });
  const manager=env.authenticatedContext("manager1").firestore();
  await assertSucceeds(updateDoc(doc(ownerDb(),"restaurants/r1"),{menuDesign:"botanical"}));
  await assertSucceeds(updateDoc(doc(manager,"restaurants/r1"),{menuDesign:"noir"}));
  await assertFails(updateDoc(doc(manager,"restaurants/r1"),{menuDesign:"external"}));
  await assertFails(updateDoc(doc(manager,"restaurants/r1"),{menuDesign:null}));
  await assertFails(updateDoc(doc(manager,"restaurants/r1"),{menuDesign:"signature",planId:"premium"}));
  await assertFails(updateDoc(doc(manager,"restaurants/r1"),{showWatermark:false}));
  await assertFails(updateDoc(doc(staffDb(),"restaurants/r1"),{menuDesign:"signature"}));
  await assertFails(updateDoc(doc(manager,"restaurants/r2"),{menuDesign:"signature"}));
  await assertFails(getDoc(doc(guestDb(),"restaurants/r1")));
});

test("customers can verify active public QR tables without signing in", async () => {
  await assertSucceeds(getDoc(doc(guestDb(), "restaurants/r1/tables/01")));
  await assertFails(getDoc(doc(guestDb(), "restaurants/r1/tables/02")));
  await assertFails(getDoc(doc(guestDb(), "restaurants/r3/tables/01")));
  await assertFails(getDoc(doc(guestDb(), "restaurants/r4/tables/01")));
});

test("table registration is server-only; clients cannot bypass QR plan limits", async () => {
  await assertFails(setDoc(doc(ownerDb(), "restaurants/r1/tables/02"), {
    tableId: "02", tableNumber: 2, active: true
  }));
  await assertFails(setDoc(doc(guestDb(), "restaurants/r1/tables/03"), {
    tableId: "03", tableNumber: 3, active: true
  }));
});

test("assigned staff can read only their restaurant service requests", async () => {
  await assertSucceeds(getDoc(doc(staffDb(), "serviceRequests/request1")));
  await assertFails(getDoc(doc(staffDb(), "serviceRequests/request2")));
  await assertFails(getDoc(doc(otherStaffDb(), "serviceRequests/request1")));
});

test("assigned staff can mark a request handled; guests cannot", async () => {
  await assertSucceeds(updateDoc(doc(staffDb(), "serviceRequests/request1"), {
    status: "handled", handledAt: new Date()
  }));
  await assertFails(updateDoc(doc(guestDb(), "serviceRequests/request2"), {
    status: "handled", handledAt: new Date()
  }));
});

test("bill snapshot is readable by assigned staff but cannot be created or edited by clients", async () => {
  await assertSucceeds(getDoc(doc(staffDb(), "bills/bill1")));
  await assertSucceeds(getDoc(doc(staffDb(), "bills/bill1/orders/order1")));
  await assertFails(setDoc(doc(staffDb(), "bills/fake"), { restaurantId: "r1", total: 1 }));
  await assertFails(updateDoc(doc(staffDb(), "bills/bill1"), { total: 1 }));
});

test("staff cannot settle a bill or close its table session directly from the browser", async () => {
  const db = staffDb();
  const batch = writeBatch(db);
  batch.update(doc(db, "bills/bill1"), { status: "settled", settledAt: new Date() });
  batch.update(doc(db, "restaurants/r1/tableSessions/01"), {
    status: "closed", closedAt: new Date(), updatedAt: new Date()
  });
  await assertFails(batch.commit());
  await assertFails(updateDoc(doc(db, "bills/bill1"), {
    status: "settled", settledAt: new Date()
  }));
});

test("staff cannot close a table session without settling its bill", async () => {
  await env.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), "bills/bill2"), {
      restaurantId: "r1", tableId: "02", tableSessionId: "02-1", status: "outstanding", total: 100
    });
    await setDoc(doc(context.firestore(), "restaurants/r1/tableSessions/02"), {
      restaurantId: "r1", tableId: "02", sessionId: "02-1", billId: "bill2", status: "bill_requested"
    });
  });
  await assertFails(updateDoc(doc(staffDb(), "restaurants/r1/tableSessions/02"), {
    status: "closed", closedAt: new Date(), updatedAt: new Date()
  }));
});

test("restaurant owner can manage greeting settings; guests can only read the public settings", async () => {
  const settings = {
    enabled: true, stateCode: "TS", region: "Hyderabad", timezone: "Asia/Kolkata",
    timeMessages: { morning: "Good morning", afternoon: "Good afternoon", evening: "Good evening" },
    festivals: [{ date: "2026-12-25", scope: "national", name: "Christmas", message: "Merry Christmas" }]
  };
  await assertSucceeds(setDoc(doc(ownerDb(), "restaurants/r1/greetingSettings/public"), settings));
  await assertSucceeds(getDoc(doc(guestDb(), "restaurants/r1/greetingSettings/public")));
  await assertFails(setDoc(doc(guestDb(), "restaurants/r1/greetingSettings/public"), settings));
});

test("staff claims alone do not grant access after restaurant membership is removed", async () => {
  await env.withSecurityRulesDisabled(async context => {
    await context.firestore().doc("restaurants/r1/members/staff1").delete();
  });
  await assertFails(getDoc(doc(staffDb(), "serviceRequests/request1")));
});

test("first-time owner creates the pending, unpaid workspace and its two links together", async () => {
  const owner = env.authenticatedContext("new-owner").firestore();
  const batch = writeBatch(owner);
  batch.set(doc(owner,"restaurants/new-r"),{ownerUid:"new-owner", name:"New kitchen", status:"pending",subscriptionStatus:"inactive"});
  batch.set(doc(owner,"restaurants/new-r/members/new-owner"),{uid:"new-owner",role:"owner",email:"new-owner@example.com"});
  batch.set(doc(owner,"userProfiles/new-owner"),{restaurantId:"new-r"});
  await assertSucceeds(batch.commit());
  await assertSucceeds(getDoc(doc(owner,"restaurants/new-r")));
  await assertFails(getDoc(doc(guestDb(),"restaurants/new-r")));
});
test("old active records need explicit pilot approval before guest reads", async () => {
  await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(),"restaurants/legacy"),
    {name:"Legacy",status:"active",subscriptionStatus:"active"}));
  await assertFails(getDoc(doc(guestDb(),"restaurants/legacy")));
});
test("private receipt and throttle records are not client-accessible", async () => {
  await env.withSecurityRulesDisabled(async ctx => {
    await setDoc(doc(ctx.firestore(),"guestOrderReceipts/fixture"),{token:"non-production-fixture"});
    await setDoc(doc(ctx.firestore(),"guestRateLimits/fixture"),{count:1});
  });
  await assertFails(getDoc(doc(guestDb(),"guestOrderReceipts/fixture")));
  await assertFails(getDoc(doc(ownerDb(),"guestRateLimits/fixture")));
});

test("private restaurant identity is member-only while the eligible table stays guest-readable", async () => {
  await assertFails(getDoc(doc(guestDb(),"restaurants/r1")));
  await assertSucceeds(getDoc(doc(ownerDb(),"restaurants/r1")));
  await assertSucceeds(getDoc(doc(guestDb(),"restaurants/r1/tables/01")));
});


test("suspended and unentitled legacy venues cannot add access while owners may remove it", async () => {
  await env.withSecurityRulesDisabled(async c => {
    const db=c.firestore();
    for(const [id,fields] of [
      ["access-suspended",{status:"suspended",subscriptionStatus:"active"}],
      ["access-legacy",{status:"active"}]
    ]){
      await setDoc(doc(db,"restaurants/"+id),{...fields,name:"Fixture",ownerUid:"access-owner"});
      await setDoc(doc(db,"restaurants/"+id+"/members/access-owner"),{uid:"access-owner",role:"owner"});
      await setDoc(doc(db,"restaurants/"+id+"/members/staff-access"),{uid:"staff-access",role:"staff",email:"fixture@example.test"});
    }
  });
  const owner=env.authenticatedContext("access-owner").firestore();
  for(const id of ["access-suspended","access-legacy"]){
    const member=doc(owner,"restaurants/"+id+"/members/staff-access");
    await assertFails(updateDoc(member,{role:"manager"}));
    await assertSucceeds(deleteDoc(member));
  }
});


test("owner profile edits allow bounded public details without changing tenant ownership",async()=>{
  const ref=doc(ownerDb(),"restaurants/r1");
  const publicProfile={address:"Lobby level",hours:"12:00–22:00",description:"Regional dining",logoUrl:"https://img.example.test/logo.png"};
  await assertSucceeds(updateDoc(ref,{state:"Telangana",region:"Central",timezone:"Asia/Kolkata",publicProfile}));
  await assertFails(updateDoc(ref,{publicProfile:{...publicProfile,internalNotes:"Do not publish"}}));
  await assertFails(updateDoc(ref,{publicProfile:{...publicProfile,description:"A".repeat(361)}}));
  await assertFails(getDoc(doc(guestDb(),"restaurants/r1")));
});


test("a restaurant owner access reset requires a fresh sign-in for that venue",async()=>{
  await env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    await setDoc(doc(db,"restaurants/reset-fixture"),{name:"Reset fixture",ownerUid:"reset-owner",status:"active",subscriptionStatus:"active"});
    await setDoc(doc(db,"restaurants/reset-fixture/members/reset-owner"),{uid:"reset-owner",role:"owner",reauthAfterSeconds:201});
  });
  const old=env.authenticatedContext("reset-owner",{auth_time:200}).firestore();
  const fresh=env.authenticatedContext("reset-owner",{auth_time:205}).firestore();
  await assertFails(getDoc(doc(old,"restaurants/reset-fixture")));
  await assertSucceeds(getDoc(doc(fresh,"restaurants/reset-fixture")));
  assert.equal((await getDoc(doc(fresh,"restaurants/reset-fixture"))).data().ownerUid,"reset-owner");
});


test("the assigned staff desk accepts and completes a service request",async()=>{
 await env.withSecurityRulesDisabled(async ctx=>{
  await setDoc(doc(ctx.firestore(),"restaurants/r1/members/service-staff"),{uid:"service-staff",role:"staff"});
  await setDoc(doc(ctx.firestore(),"serviceRequests/accept-fixture"),{restaurantId:"r1",tableId:"01",type:"assistance",status:"open"});
 });
 const staff=env.authenticatedContext("service-staff").firestore();
 const ref=doc(staff,"serviceRequests/accept-fixture");
 await assertSucceeds(updateDoc(ref,{status:"accepted",acceptedAt:serverTimestamp()}));
 await assertSucceeds(updateDoc(ref,{status:"handled",handledAt:serverTimestamp()}));
 await assertFails(updateDoc(ref,{status:"accepted",acceptedAt:serverTimestamp()}));
});


test("a table order with an outstanding final bill cannot be cancelled from staff UI",async()=>{
 await env.withSecurityRulesDisabled(async ctx=>{
  const db=ctx.firestore();
  await setDoc(doc(db,"restaurants/r1/members/bill-operator"),{uid:"bill-operator",role:"staff"});
  await setDoc(doc(db,"orders/billed-order"),{restaurantId:"r1",tableId:"01",tableSessionId:"01-1",status:"ready",paymentStatus:"unpaid"});
  await setDoc(doc(db,"orders/open-order"),{restaurantId:"r1",tableId:"03",tableSessionId:"03-1",status:"ready",paymentStatus:"unpaid"});
  await setDoc(doc(db,"restaurants/r1/tableSessions/03"),{sessionId:"03-1",status:"open"});
 });
 const service=env.authenticatedContext("bill-operator").firestore();
 await assertFails(updateDoc(doc(service,"orders/billed-order"),{status:"cancelled",updatedAt:serverTimestamp()}));
 await assertSucceeds(updateDoc(doc(service,"orders/billed-order"),{status:"completed",updatedAt:serverTimestamp()}));
 await assertSucceeds(updateDoc(doc(service,"orders/open-order"),{status:"cancelled",updatedAt:serverTimestamp()}));
});

test("platform festival calendar cannot be read or edited directly by any browser role",async()=>{
  const path="festivalCalendar/2026-12-13";
  await env.withSecurityRulesDisabled(x=>setDoc(doc(x.firestore(),path),{entries:{}}));
  for(const db of [guestDb(),staffDb(),ownerDb(),env.authenticatedContext("owner-admin",{admin:true}).firestore()]){
    await assertFails(getDoc(doc(db,path)));
    await assertFails(setDoc(doc(db,path),{entries:{}}));
  }
});

test("manual plan boundaries block expired/scheduled guest access and cannot be edited directly",async()=>{
  const venue="restaurants/manual-venue",now=Date.now();
  await env.withSecurityRulesDisabled(async context=>{
    const db=context.firestore();
    await setDoc(doc(db,venue),{name:"Test manual",status:"active",ownerUid:"manual-owner",ownerVerifiedAt:Timestamp.now(),
      subscriptionStatus:"active",billingMode:"manual",subscriptionStartsAt:Timestamp.fromMillis(now-60000),
      subscriptionAccessUntil:Timestamp.fromMillis(now-1000)});
    await setDoc(doc(db,venue+"/members/manual-owner"),{uid:"manual-owner",role:"owner"});
    await setDoc(doc(db,venue+"/tables/01"),{tableId:"01",active:true});
    await setDoc(doc(db,"subscriptions/manual-venue/manualHistory/test"),{note:"fixture"});
  });
  const owner=env.authenticatedContext("manual-owner").firestore();
  await assertFails(getDoc(doc(guestDb(),venue+"/tables/01")));
  await assertFails(getDoc(doc(owner,"subscriptions/manual-venue/manualHistory/test")));
  await assertFails(setDoc(doc(owner,"manualSubscriptionPlans/starter"),{qrLimit:999}));
  await assertFails(updateDoc(doc(owner,venue),{subscriptionAccessUntil:Timestamp.fromMillis(now+60000)}));
  await env.withSecurityRulesDisabled(async context=>{
    await updateDoc(doc(context.firestore(),venue),{subscriptionAccessUntil:Timestamp.fromMillis(now+60000)});
  });
  await assertSucceeds(getDoc(doc(guestDb(),venue+"/tables/01")));
  await env.withSecurityRulesDisabled(async context=>{
    await updateDoc(doc(context.firestore(),venue),{subscriptionStartsAt:Timestamp.fromMillis(now+10000),subscriptionAccessUntil:Timestamp.fromMillis(now+60000)});
  });
  await assertFails(getDoc(doc(guestDb(),venue+"/tables/01")));
});

test("restaurant photo data can only be accessed by the server",async()=>{
  const asset="restaurants/r1/menuMedia/fixture",quota="restaurants/r1/privateSettings/menuMedia";
  await env.withSecurityRulesDisabled(async context=>{
    for(const path of [asset,quota])await setDoc(doc(context.firestore(),path),{fixture:true});
  });
  for(const db of [guestDb(),ownerDb(),staffDb(),otherStaffDb()]){
    for(const path of [asset,quota]){
      await assertFails(getDoc(doc(db,path)));
      await assertFails(setDoc(doc(db,path),{fixture:false}));
    }
  }
});

test("only the trusted team endpoint can add, promote or redirect staff",async()=>{
 const db=env.authenticatedContext("access-test-owner").firestore();
 await env.withSecurityRulesDisabled(async c=>{
  const store=c.firestore();
  await setDoc(doc(store,"restaurants/team-test"),{ownerUid:"access-test-owner",status:"active",subscriptionStatus:"active"});
  await setDoc(doc(store,"restaurants/team-test/members/access-test-owner"),{uid:"access-test-owner",role:"owner"});
  await setDoc(doc(store,"restaurants/team-test/members/worker"),{uid:"worker",role:"staff"});
  await setDoc(doc(store,"userProfiles/other-worker"),{restaurantId:"r2"});
  await setDoc(doc(store,"orders/private-other"),{restaurantId:"r2",status:"new"});
 });
 await assertFails(setDoc(doc(db,"restaurants/team-test/members/other-worker"),{uid:"other-worker",role:"manager",email:"other@example.invalid"}));
 await assertFails(updateDoc(doc(db,"restaurants/team-test/members/worker"),{role:"manager"}));
 for(const path of ["restaurants/r2","restaurants/r2/members/staff2","orders/private-other","userProfiles/other-worker"])
  await assertFails(getDoc(doc(db,path)));
 await assertFails(updateDoc(doc(db,"orders/private-other"),{status:"accepted"}));
 await assertSucceeds(deleteDoc(doc(db,"restaurants/team-test/members/worker")));
});
