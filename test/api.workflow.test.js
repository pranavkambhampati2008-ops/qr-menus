"use strict";
const { before, beforeEach, after, test } = require("node:test");
const assert = require("node:assert/strict");
const admin = require("../lib/firebase-admin");

process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "demo-qr-menus-rules";
if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("Run this suite with the Firestore Emulator.");
if (!admin.getApps().length) admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT });
const db = admin.getFirestore();
const createOrder = require("../api/orders");
const createServiceRequest = require("../api/service-requests");

async function invoke(handler, body) {
  if(body.tableId)body={visitId:body.tableId+"-1",joinCode:"12345678",...body};
  const req = { method: "POST", body, socket: { remoteAddress: "127.0.0.1" } };
  const res = {
    statusCode: 200,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { this.headers[name] = value; return this; },
    end(value) { this.body = JSON.parse(value); }
  };
  await handler(req, res);
  return { status: res.statusCode, body: res.body, headers: res.headers };
}

async function clearCollection(name) {
  await db.recursiveDelete(db.collection(name));
}

before(async () => {});
beforeEach(async () => {
  for (const name of ["orders", "serviceRequests", "bills", "restaurants", "guestRateLimits", "guestOrderReceipts", "guestServiceSlots"]) await clearCollection(name);
  await db.doc("restaurants/r1").set({ name: "Test Restaurant", status: "active", subscriptionStatus: "active", ownerVerifiedAt: admin.Timestamp.now() });
  await db.doc("restaurants/r1/tables/01").set({ tableId: "01", tableNumber: 1, active: true });
  await db.doc("restaurants/r1/menuItems/dish1").set({
    name: "Test Dish", category: "Mains", price: 100, available: true
  });
  await db.doc("restaurants/r2").set({ name: "Other Restaurant", status: "active", subscriptionStatus: "active", ownerVerifiedAt: admin.Timestamp.now() });
  await db.doc("restaurants/r2/tables/01").set({ tableId: "01", tableNumber: 1, active: true });
});

after(async () => { await admin.deleteApp(admin.getApp()); });

const orderBody = (key, quantity = 1) => ({
  restaurantId: "r1", tableId: "01",
  items: [{ id: "dish1", quantity, expectedUnitPrice: 100 }],
  idempotencyKey: key
});

test("public menu exposes theme and watermark only as presentation metadata", async () => {
  const getMenu=() => invoke(createOrder,{action:"menu-info",restaurantId:"r1",tableId:"01",showWatermark:false});
  const ref=db.doc("restaurants/r1");
  await ref.update({email:"private@example.invalid",phone:"not for guests",ownerUid:"private-owner",planId:"starter",menuDesign:"noir"});
  const base=await getMenu();
  assert.equal(base.status,200);
  assert.equal(base.headers["Cache-Control"],"no-store");
  assert.deepEqual(base.body,{name:"Test Restaurant",propertyType:"Restaurant",brandColor:"#c9a84c",menuDesign:"noir",showWatermark:true});
  await ref.update({planId:"professional",menuDesign:"botanical"});
  const upgraded=await getMenu();
  assert.equal(upgraded.body.menuDesign,"botanical");
  assert.equal(upgraded.body.showWatermark,false);
  await ref.update({planId:"unrecognized",menuDesign:"unrecognized"});
  const fallback=await getMenu();
  assert.equal(fallback.body.menuDesign,"signature");
  assert.equal(fallback.body.showWatermark,true);
});

test("orders are table-validated, idempotent and grouped into one visit", async () => {
  const first = await invoke(createOrder, orderBody("order_key_00000001", 2));
  assert.equal(first.status, 201);
  const retry = await invoke(createOrder, orderBody("order_key_00000001", 2));
  assert.equal(retry.status, 200);
  assert.equal(retry.body.orderId, first.body.orderId);
  const second = await invoke(createOrder, orderBody("order_key_00000002", 1));
  assert.equal(second.status, 201);
  assert.equal(second.body.sessionId, first.body.sessionId);
  const orders = await db.collection("orders").where("tableSessionId", "==", first.body.sessionId).get();
  assert.equal(orders.size, 2);
  assert.ok(orders.docs.every(d => d.data().restaurantId === "r1"));
});

test("order endpoint rejects unknown tables and paused restaurants", async () => {
  const unknown = await invoke(createOrder, { ...orderBody("order_key_00000003"), tableId: "99" });
  assert.equal(unknown.status, 404);
  await db.doc("restaurants/r1").update({ status: "paused" });
  const paused = await invoke(createOrder, orderBody("order_key_00000004"));
  assert.equal(paused.status, 404);
});

test("final bill snapshots every unpaid order once and locks further ordering", async () => {
  const first = await invoke(createOrder, orderBody("order_key_00000005", 2));
  const second = await invoke(createOrder, orderBody("order_key_00000006", 1));
  const sessionId = first.body.sessionId;
  await db.collection("orders").doc("paid-order").set({
    restaurantId: "r1", tableId: "01", tableSessionId: sessionId,
    paymentStatus: "paid", status: "completed", total: 999,
    items: [{ id: "dish1", name: "Test Dish", quantity: 1, unitPrice: 999, lineTotal: 999 }]
  });
  await db.collection("orders").doc("cancelled-order").set({
    restaurantId: "r1", tableId: "01", tableSessionId: sessionId,
    paymentStatus: "unpaid", status: "cancelled", total: 888,
    items: [{ id: "dish1", name: "Test Dish", quantity: 1, unitPrice: 888, lineTotal: 888 }]
  });
  await db.collection("orders").doc("other-tenant-order").set({
    restaurantId: "r2", tableId: "01", tableSessionId: sessionId,
    paymentStatus: "unpaid", status: "new", total: 777,
    items: [{ id: "dish1", name: "Test Dish", quantity: 1, unitPrice: 777, lineTotal: 777 }]
  });

  const bill = await invoke(createServiceRequest, {
    restaurantId: "r1", tableId: "01", type: "bill", customerPhone: "+919876543210", whatsappConsent: true, idempotencyKey: "bill_key_000000001"
  });
  assert.equal(bill.status, 201);
  assert.equal(bill.body.billTotal, 300);
  assert.ok(bill.body.billId);
  const billDoc = await db.collection("bills").doc(bill.body.billId).get();
  assert.equal(billDoc.data().status, "outstanding");
  assert.equal((await db.collection("invoices").doc(bill.body.billId).get()).exists, false, "a bill request must not issue a final invoice");
  assert.equal(billDoc.data().orderCount, 2);
  assert.equal(billDoc.data().total, 300);
  const snapshotOrders = await billDoc.ref.collection("orders").get();
  assert.equal(snapshotOrders.size, 2);
  assert.deepEqual(new Set(snapshotOrders.docs.map(d => d.id)), new Set([first.body.orderId, second.body.orderId]));

  const session = await db.doc("restaurants/r1/tableSessions/01").get();
  assert.equal(session.data().status, "bill_requested");
  assert.equal(session.data().billId, bill.body.billId);

  const blockedOrder = await invoke(createOrder, orderBody("order_key_00000007"));
  assert.equal(blockedOrder.status, 409);

  const retrySameKey = await invoke(createServiceRequest, {
    restaurantId: "r1", tableId: "01", type: "bill", customerPhone: "+919876543210", whatsappConsent: true, idempotencyKey: "bill_key_000000001"
  });
  assert.equal(retrySameKey.status, 200);
  assert.equal(retrySameKey.body.billId, bill.body.billId);

  const retryAfterRefresh = await invoke(createServiceRequest, {
    restaurantId: "r1", tableId: "01", type: "bill", customerPhone: "+919876543210", whatsappConsent: true, idempotencyKey: "bill_key_000000002"
  });
  assert.equal(retryAfterRefresh.status, 200);
  assert.equal(retryAfterRefresh.body.alreadyRequested, true);
  assert.equal(retryAfterRefresh.body.billTotal, 300);
});

test("waiter request is idempotent and table service remains available after bill request", async () => {
  await invoke(createOrder, orderBody("order_key_00000008"));
  const requestBody = { restaurantId: "r1", tableId: "01", type: "waiter", idempotencyKey: "waiter_key_0000001" };
  const first = await invoke(createServiceRequest, requestBody);
  assert.equal(first.status, 201);
  const retry = await invoke(createServiceRequest, requestBody);
  assert.equal(retry.status, 200);
  assert.equal(retry.body.alreadyRequested, true);
  await invoke(createServiceRequest, {
    restaurantId: "r1", tableId: "01", type: "bill", customerPhone: "+919876543210", whatsappConsent: true, idempotencyKey: "bill_key_000000003"
  });
  const afterBill = await invoke(createServiceRequest, {
    restaurantId: "r1", tableId: "01", type: "water", idempotencyKey: "water_key_0000001"
  });
  assert.equal(afterBill.status, 201);
  assert.equal(afterBill.body.type,"water");
  assert.equal((await db.collection("bills").get()).size,1);
});

test("registered tables can request service before ordering without duplicate open tickets",async()=>{
 const ask=(type,key)=>invoke(createServiceRequest,{restaurantId:"r1",tableId:"01",type,idempotencyKey:key});
 for(const type of ["water","waiter","assistance"]){
  const first=await ask(type,"request_prelunch_0001");
  assert.equal(first.status,201,JSON.stringify(first.body));
  assert.equal(first.body.sessionId,null);
  const second=await ask(type,"request_prelunch_0002");
  assert.equal(second.status,200);assert.equal(second.body.requestId,first.body.requestId);
  if(type==="assistance"){
   await db.doc("serviceRequests/"+first.body.requestId).update({status:"accepted"});
   const accepted=await ask(type,"request_prelunch_0003");
   assert.equal(accepted.body.requestId,first.body.requestId);
   await db.doc("serviceRequests/"+first.body.requestId).update({status:"handled"});
   const fresh=await ask(type,"request_prelunch_0004");
   assert.equal(fresh.status,201);assert.notEqual(fresh.body.requestId,first.body.requestId);
  }
 }
 assert.equal((await ask("bill","request_prelunch_0004")).status,409);
 assert.equal((await db.collection("restaurants/r1/tableSessions").get()).size,0);
});

test("inactive subscription blocks new orders and table service", async () => {
  await db.doc("restaurants/r1").update({ subscriptionStatus: "inactive" });
  const blockedOrder = await invoke(createOrder, orderBody("order_key_00000009"));
  assert.equal(blockedOrder.status, 404);
  await db.doc("restaurants/r1/tableSessions/01").set({
    restaurantId: "r1", tableId: "01", sessionId: "01-1", sequence: 1, status: "open"
  });
  const blockedRequest = await invoke(createServiceRequest, {
    restaurantId: "r1", tableId: "01", type: "waiter", idempotencyKey: "waiter_key_0000009"
  });
  assert.equal(blockedRequest.status, 404);
});

test("retry retrieves original receipt even after table visit closes and menu price changes", async () => {
  const body = orderBody("closed_visit_retry_00000001");
  const first = await invoke(createOrder, body);
  assert.equal(first.status, 201);
  await db.doc("restaurants/r1/tableSessions/01").update({ status: "closed" });
  await db.doc("restaurants/r1/menuItems/dish1").update({ price: 120 });
  const retry = await invoke(createOrder, body);
  assert.equal(retry.status, 200);
  assert.equal(retry.body.receiptToken, first.body.receiptToken);
  assert.equal(retry.body.orderId, first.body.orderId);
  assert.equal((await db.collection("orders").get()).size, 1);
});
test("normal concurrent repeat submits create one order with one stable receipt", async () => {
  const body = orderBody("concurrent_submit_000001");
  const replies = await Promise.all([invoke(createOrder, body), invoke(createOrder, body)]);
  assert.deepEqual(replies.map(x => x.status).sort(), [200, 201]);
  assert.equal(replies[0].body.receiptToken, replies[1].body.receiptToken);
  assert.equal((await db.collection("orders").get()).size, 1);
});
test("stale customer-visible price is rejected before creating an order", async () => {
  const body = orderBody("price_confirmation_000001");
  await db.doc("restaurants/r1/menuItems/dish1").update({price: 125});
  const first = await invoke(createOrder, body);
  assert.equal(first.status, 409);
  assert.equal(first.body.code, "PRICE_CHANGED");
  assert.equal((await db.collection("orders").get()).size, 0);
  body.items[0].expectedUnitPrice = 125;
  const reviewed = await invoke(createOrder, body);
  assert.equal(reviewed.status, 201);
  assert.equal(reviewed.body.total, 125);
});
test("guest receipt returns only safe order fields and stops working at expiration", async () => {
  const created = await invoke(createOrder, orderBody("receipt_lifecycle_000001"));
  const { orderId, receiptToken } = created.body;
  const body = { action: "status", orderId, receiptToken };
  await db.collection("orders").doc(orderId).update({status:"ready"});
  const seen = await invoke(createOrder, body);
  assert.equal(seen.status, 200);
  assert.deepEqual(Object.keys(seen.body).sort(), ["currency","orderId","paymentStatus","status","total"].sort());
  assert.equal(seen.body.status, "ready");
  await db.collection("guestOrderReceipts").doc(orderId).update({ expiresAt: new Date(0) });
  assert.equal((await invoke(createOrder, body)).status, 404);
});
test("active subscription without recorded verified ownership does not open guest ordering", async () => {
  await db.doc("restaurants/r1").update({ ownerVerifiedAt: admin.FieldValue.delete() });
  const denied = await invoke(createOrder, orderBody("needs_verified_owner_0001"));
  assert.equal(denied.status, 404);
});
test("a shared table budget has a hard atomic limit across separate requests", async () => {
  const { checkGuestLimit } = require("../lib/guest-controls");
  const now = 1_800_000_000_000;
  const request = { socket: { remoteAddress: "127.0.0.1" } };
  const all = await Promise.all(Array.from({ length: 13 }, () => checkGuestLimit(db, request, "order", "r1", "01", now)));
  assert.equal(all.filter(result => result.allowed).length, 12);
  assert.equal((await checkGuestLimit(db, request, "order", "r1", "01", now)).allowed, false);
  assert.equal((await checkGuestLimit(db, request, "order", "r1", "01", now + 60_000)).allowed, true);
});

test("simultaneous legitimate bill requests yield a single bill and usable confirmations", async () => {
  await invoke(createOrder, orderBody("visit_concurrent_bill_001"));
  const p = { restaurantId: "r1", tableId: "01", type: "bill", customerPhone: "+919876543210", whatsappConsent: true };
  const results = await Promise.all([
    invoke(createServiceRequest, {...p,idempotencyKey:"simultaneous_bill_001"}),
    invoke(createServiceRequest, {...p,idempotencyKey:"simultaneous_bill_002"})
  ]);
  assert.deepEqual(results.map(x => x.status).sort(),[200,201]);
  assert.equal(results[0].body.billId,results[1].body.billId);
  assert.equal((await db.collection("bills").get()).size,1);
});

test("a bill committed before a lost response is confirmed without another write", async () => {
  const created=await invoke(createOrder,orderBody("order_before_bill_retry_1"));
  assert.equal(created.status,201);
  const runTransaction=db.runTransaction, injectedStatus=3;
  db.runTransaction=async function(...args){
    const result=await runTransaction.apply(this,args);
    if(result?.duplicate===false&&result.billTotal===100)throw Object.assign(new Error("Synthetic lost commit response"),{code:injectedStatus});
    return result;
  };
  try{
    const q={restaurantId:"r1",tableId:"01",type:"bill",idempotencyKey:"bill_ack_recovery_001"};
    const response=await invoke(createServiceRequest,q);
    assert.equal(response.status,200);
    assert.equal(response.body.alreadyRequested,true);
    assert.equal(response.body.billTotal,100);
    assert.equal((await db.collection("bills").get()).size,1);
    assert.equal((await invoke(createServiceRequest,q)).body.billId,response.body.billId);
  }finally{db.runTransaction=runTransaction;}
});

test("public restaurant details expose only the guest-facing projection", async()=>{
  const privateValues={contactName:"Private contact",email:"private-table@example.test",phone:"Private phone"};
  await db.doc("restaurants/r1").update({...privateValues,publicProfile:{
    address:"Lobby level",hours:"12:00–22:00",description:"Regional dining",logoUrl:"https://img.example.test/brand.png",internalReference:"do not expose"
  }});
  const r=await invoke(createOrder,{action:"menu-info",restaurantId:"r1",tableId:"01"});
  assert.equal(r.status,200);
  assert.deepEqual(r.body.publicProfile,{address:"Lobby level",hours:"12:00–22:00",description:"Regional dining",logoUrl:"https://img.example.test/brand.png"});
  for(const key of Object.keys(privateValues))assert.equal(r.body[key],undefined);
});

test("a guest can request a counter bill without providing a phone or WhatsApp consent", async () => {
  const created = await invoke(createOrder, orderBody("counter_only_order_0001"));
  assert.equal(created.status, 201);
  const result = await invoke(createServiceRequest, {restaurantId:"r1",tableId:"01",type:"bill",idempotencyKey:"counter_only_bill_00001"});
  assert.equal(result.status,201);
  const bill=(await db.collection("bills").doc(result.body.billId).get()).data();
  assert.equal(bill.customerPhone,null);
  assert.equal(bill.whatsappConsent,false);
});

test("signed provider events identify retries, preserve newer state, and reconcile one captured payment", async () => {
  const { createHmac } = require("node:crypto");
  const { Readable } = require("node:stream");
  const webhook = require("../api/billing/webhook");
  const secret = "isolated-emulator-webhook-fixture";
  const sandbox={RAZORPAY_WEBHOOK_SECRET:secret,RAZORPAY_KEY_ID:"rzp_test_fixture",RAZORPAY_KEY_SECRET:"test-secret",TABLEREACH_BILLING_MODE:"sandbox",
    VERCEL_ENV:"preview",QR_DEPLOYMENT_MODE:"staging",QR_LIVE_FIREBASE_PROJECT:"live-fixture",
    FIREBASE_WEB_CONFIG:JSON.stringify({projectId:"demo-qr-menus-rules",apiKey:"fixture",authDomain:"localhost",appId:"fixture"})};
  const saved=new Map(Object.keys(sandbox).map(key=>[key,process.env[key]]));
  Object.assign(process.env,sandbox);
  await db.doc("subscriptions/r1").set({razorpaySubscriptionId:"sub_test_correct",status:"pending",planId:"starter",gstRate:18});
  async function provider(eventId,event,created,payment,expected=200) {
    const bytes = Buffer.from(JSON.stringify({event,created_at:created,payload:{
      subscription:{entity:{id:"sub_test_correct",notes:{restaurantId:"r1"}}},
      ...(payment?{payment:{entity:{id:"pay_test_fixture",amount:47082,status:"captured",currency:"INR"}}}:{})
    }}));
    const req=Readable.from([bytes]);
    req.method="POST";req.headers={"x-razorpay-event-id":eventId,"x-razorpay-signature":createHmac("sha256",secret).update(bytes).digest("hex")};
    const res={status(n){this.statusCode=n;return this;},setHeader(){return this;},end(value){this.body=JSON.parse(value);}};
    await webhook(req,res);
    assert.equal(res.statusCode,expected);
    return res.body;
  }
  try{
    process.env.VERCEL_ENV="production";
    await provider("emulator_disabled","subscription.charged",1_800_000_020,true,404);
    assert.equal((await invoke(require("../api/billing/verify-checkout"),{})).status,409);
    assert.equal((await invoke(require("../api/billing/create-subscription"),{})).status,409);
    assert.equal((await db.doc("subscriptions/r1").get()).data().status,"pending");
    assert.equal((await db.collection("subscriptionInvoices").get()).size,0);
    process.env.VERCEL_ENV="preview";
    await provider("emulator_cancel","subscription.cancelled",1_800_000_010);
    const laterDelivery=await provider("emulator_charge","subscription.charged",1_800_000_005,true);
    assert.equal(laterDelivery.stale,true);
    assert.equal((await provider("emulator_charge","subscription.charged",1_800_000_005,true)).duplicate,true);
    await provider("emulator_payment_repeat","subscription.charged",1_800_000_005,true);
    assert.equal((await db.doc("subscriptions/r1").get()).data().status,"suspended");
    assert.equal((await db.doc("restaurants/r1").get()).data().subscriptionStatus,"suspended");
    assert.equal((await db.collection("subscriptionInvoices").get()).size,1);
  }finally{
    for(const [key,value] of saved)if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
});

test("public menu metadata is a narrow projection for a valid table", async () => {
  await db.doc("restaurants/r1").update({ownerUid:"private-owner",phone:"+919000000000",email:"private@example.com"});
  const shown=await invoke(createOrder,{action:"menu-info",restaurantId:"r1",tableId:"01"});
  assert.equal(shown.status,200);
  assert.deepEqual(Object.keys(shown.body).sort(),["brandColor","menuDesign","name","propertyType","showWatermark"]);
  assert.equal((await invoke(createOrder,{action:"menu-info",restaurantId:"r1",tableId:"99"})).status,404);
});

test("platform admin links a verified first owner, archives safely and preserves the venue history",async()=>{
  const handler=require("../api/admin"),{ADMIN_EMAIL}=require("../lib/admin-auth");
  const {issueSession}=require("../lib/admin-unlock-session");
  const identity={uid:"platform-fixture",auth_time:1701000100,email:ADMIN_EMAIL,email_verified:true,
    firebase:{sign_in_provider:"google.com"}};
  const apiSession=await issueSession(db,identity),auth=admin.getAuth();
  const oldVerify=auth.verifyIdToken,oldEmail=auth.getUserByEmail,oldAccount=auth.getUser;
  const owner={uid:"admin-assigned-venue-owner",email:"venue-owner@example.invalid",emailVerified:true};
  const other={uid:"admin-elsewhere-owner",email:"assigned-elsewhere@example.invalid",emailVerified:true};
  let checkedRevocation=false;
  auth.verifyIdToken=async(_token,revocation)=>{checkedRevocation=revocation;return identity;};
  auth.getUserByEmail=async email=>email===owner.email?owner:email===other.email?other:null;
  auth.getUser=async uid=>uid===owner.uid?owner:null;
  const call=async(method,body)=>{
    const res={statusCode:200,status(code){this.statusCode=code;return this;},setHeader(){},
      end(data){this.body=JSON.parse(data);}};
    await handler({method,headers:{authorization:"Bearer fixture-identity","x-admin-session":apiSession.sessionToken},body},res);
    return res;
  };
  const businessEmail="billing-only@example.invalid",name="Garden Hotel";
  try{
    await db.doc("userProfiles/"+other.uid).set({restaurantId:"r2"});
    const added=await call("POST",{action:"add-restaurant",fields:{name,email:businessEmail}});
    assert.equal(added.statusCode,201,JSON.stringify(added.body));
    const restaurantId=added.body.restaurantId;
    const venue=db.doc("restaurants/"+restaurantId);
    const listing=await call("GET");
    const version=listing.body.restaurants.find(r=>r.id===restaurantId).version;
    const edit={action:"edit-restaurant",restaurantId,version,fields:{name,email:businessEmail,address:"Lobby",hours:"10–18"}};
    auth.verifyIdToken=async()=>({...identity,email:"manager@example.invalid"});
    assert.equal((await call("POST",edit)).statusCode,403);
    auth.verifyIdToken=async()=>identity;
    assert.equal((await call("POST",edit)).statusCode,200);
    assert.equal((await call("POST",edit)).statusCode,409);
    assert.equal((await venue.get()).get("publicProfile.address"),"Lobby");
    const dish={action:"save-dish",restaurantId,fields:{name:"Tea",category:"Drinks",price:25,available:true}};
    const created=await call("POST",dish);
    assert.equal(created.statusCode,200);
    const detail=await call("POST",{action:"venue-detail",restaurantId});
    const row=detail.body.menu.find(x=>x.id===created.body.itemId);
    const change={...dish,itemId:row.id,version:row.version,fields:{...dish.fields,price:35}};
    assert.equal((await call("POST",change)).statusCode,200);
    assert.equal((await call("POST",change)).statusCode,409);
    assert.equal((await venue.collection("menuItems").doc(row.id).get()).get("price"),35);
    const assign={action:"assign-first-owner",restaurantId,ownerEmail:owner.email,reason:"Synthetic review reference",ownershipConfirmed:true};
    assert.equal((await call("POST",{...assign,ownerEmail:other.email})).statusCode,409);
    const assigned=await call("POST",assign);
    assert.equal(assigned.statusCode,200,JSON.stringify(assigned.body));
    assert.equal((await call("POST",assign)).body.alreadyAssigned,true);
    const linked=(await venue.get()).data();
    assert.equal(linked.status,"pending");assert.equal(linked.subscriptionStatus,"inactive");
    assert.equal(linked.ownerUid,owner.uid);assert.equal(linked.email,businessEmail);
    assert.equal((await venue.collection("members").doc(owner.uid).get()).data().role,"owner");
    const reset=await call("POST",{action:"reset-owner-access",restaurantId,confirmationName:name,reason:"Synthetic owner reauthentication"});
    assert.equal(reset.statusCode,200,JSON.stringify(reset.body));
    const refreshedMember=(await venue.collection("members").doc(owner.uid).get()).data();
    assert.equal(refreshedMember.role,"owner");
    assert.ok(refreshedMember.reauthAfterSeconds>=Math.floor(Date.now()/1000));
    assert.equal((await venue.get()).data().status,"pending");
    assert.equal((await call("POST",{action:"approve",restaurantId,reason:"Synthetic review reference",ownershipConfirmed:true})).statusCode,200);
    assert.equal((await call("POST",{action:"suspend",restaurantId,reason:"Synthetic suspension"})).statusCode,200);
    const visit=venue.collection("tableSessions").doc("01");
    await visit.set({status:"open",sessionId:"01-1"});
    const archive={action:"remove-restaurant",restaurantId,reason:"Synthetic archive",confirmationName:name};
    assert.equal((await call("POST",archive)).statusCode,409);
    await visit.update({status:"closed"});
    const archived=await call("POST",archive);
    assert.equal(archived.statusCode,200,JSON.stringify(archived.body));
    assert.equal((await visit.get()).exists,true);
    assert.equal((await venue.collection("members").doc(owner.uid).get()).exists,true);
    const restored=await call("POST",{...archive,action:"restore-restaurant",reason:"Synthetic restore"});
    assert.equal(restored.statusCode,200,JSON.stringify(restored.body));
    assert.equal(restored.body.status,"suspended");
    assert.equal((await venue.get()).data().subscriptionStatus,"inactive");
    const platform=await call("GET");
    assert.equal(platform.statusCode,200,JSON.stringify(platform.body));
    assert.equal(typeof platform.body.stats.totalOrders,"number");
    assert.equal(checkedRevocation,true);
  }finally{
    auth.verifyIdToken=oldVerify;auth.getUserByEmail=oldEmail;auth.getUser=oldAccount;
    await db.doc("userProfiles/"+owner.uid).delete();await db.doc("userProfiles/"+other.uid).delete();
    await db.doc("adminUnlockSessions/"+identity.uid).delete();
  }
});

test("festival administration requires a verified Super Admin session; verified tables get only eligible greetings",async()=>{
  const {randomUUID}=require("node:crypto");
  const {localClock,nextDate}=require("../greeting-clock");
  const handler=require("../api/admin/management");
  const {ADMIN_EMAIL}=require("../lib/admin-auth");
  const {issueSession}=require("../lib/admin-unlock-session");
  const identity={uid:"festival-admin-fixture",auth_time:1701000109,email:ADMIN_EMAIL,email_verified:true,
    firebase:{sign_in_provider:"google.com"}};
  const auth=admin.getAuth(),verify=auth.verifyIdToken;
  const date=localClock("Asia/Kolkata").date,tomorrow=nextDate(date);
  await db.doc("festivalCalendar/"+date).delete();await db.doc("festivalCalendar/"+tomorrow).delete();
  auth.verifyIdToken=async token=>token==="owner-admin"?identity:{...identity,email:"venue-owner@example.invalid"};
  const live=await issueSession(db,identity);
  const call=async(body,token="owner-admin",useSession=true)=>{
    const res={statusCode:200,status(n){this.statusCode=n;return this;},setHeader(){},end(a){this.body=JSON.parse(a);}};
    await handler({method:"POST",headers:{authorization:"Bearer "+token,...(useSession?{"x-admin-session":live.sessionToken}:{})},body},res);
    return res;
  };
  const base={action:"save-festival",id:randomUUID(),version:0,date,name:"Test day",message:"Across all properties",
    source:"Private fixture reference",scope:"national",active:true,priority:100};
  const region={...base,id:randomUUID(),scope:"region",stateCodes:["TG"],regions:["Central"],message:"Eligible regional greeting",priority:1};
  const property={...base,id:randomUUID(),scope:"restaurant",restaurantIds:["r1"],message:"Property celebration",priority:0};
  const getMenu=(restaurantId,tableId="01")=>invoke(createOrder,{action:"menu-info",restaurantId,tableId,includeGreeting:true});
  try{
    assert.equal((await call(region,"venue-owner")).statusCode,403);
    assert.equal((await call(region,"owner-admin",false)).statusCode,401);
    assert.equal((await call({...region,date:"2026-02-30"})).statusCode,400);
    assert.equal((await call({...property,restaurantIds:["not-a-venue"]})).statusCode,400);
    for(const payload of [base,region,property]) {
      const saved=await call(payload);assert.equal(saved.statusCode,200,JSON.stringify(saved.body));
      assert.equal(saved.body.festival.version,1);
    }
    assert.equal((await call({action:"list-festivals",date})).body.festivals.length,3);
    assert.equal((await call(property)).statusCode,409);
    await db.doc("restaurants/r1").update({state:"Telangana",region:"Central",city:"Hyderabad",timezone:"Asia/Kolkata"});
    await db.doc("restaurants/r2").update({state:"Andhra Pradesh",region:"Central"});
    const first=await getMenu("r1"),other=await getMenu("r2");
    assert.equal(first.body.greeting.messages[date],"Property celebration");
    assert.equal(other.body.greeting.messages[date],"Across all properties");
    assert.ok(!JSON.stringify(first.body).includes("Private fixture reference"));
    assert.ok(!JSON.stringify(first.body).includes(property.id));
    const moved=await call({...property,version:1,previousDate:date,date:tomorrow});
    assert.equal(moved.statusCode,200,JSON.stringify(moved.body));
    const projected=(await getMenu("r1")).body.greeting;
    assert.deepEqual(projected.messages,{[date]:"Eligible regional greeting",[tomorrow]:"Property celebration"});
    const disabled=await call({...property,version:2,previousDate:tomorrow,date:tomorrow,active:false});
    assert.equal(disabled.statusCode,200);
    assert.equal((await getMenu("r1")).body.greeting.messages[tomorrow],undefined);
    const bad=await getMenu("r1","00");
    assert.equal(bad.status,404);
    assert.equal(bad.body.greeting,undefined);
    await db.doc("restaurants/r1/greetingSettings/public").set({enabled:false});
    const off=await getMenu("r1");
    assert.equal(off.status,200);assert.equal(off.body.greeting,null);
  }finally{
    auth.verifyIdToken=verify;
    await db.doc("adminUnlockSessions/"+identity.uid).delete();
    await db.doc("festivalCalendar/"+date).delete();await db.doc("festivalCalendar/"+tomorrow).delete();
  }
});

test("manual billing records confirmed receipts once, retains original QR IDs, and will not modify legacy accounts",async()=>{
  const {randomUUID}=require("node:crypto");
  const handler=require("../api/admin/management"), checkout=require("../api/billing/create-subscription");
  const {ADMIN_EMAIL}=require("../lib/admin-auth"), {issueSession}=require("../lib/admin-unlock-session");
  const {localClock}=require("../greeting-clock"),{dayMs,nextMonth}=require("../lib/manual-subscriptions");
  const now=Date.now(),today=localClock("Asia/Kolkata",now).date,previous=localClock("Asia/Kolkata",now-86400000).date;
  const identity={uid:"manual-admin-fixture",auth_time:1701001102,email:ADMIN_EMAIL,email_verified:true,firebase:{sign_in_provider:"google.com"}};
  const apiSession=await issueSession(db,identity),auth=admin.getAuth(),verify=auth.verifyIdToken;
  auth.verifyIdToken=async token=>token==="admin"?identity:{...identity,email:"restaurant@example.invalid"};
  const call=async(body,token="admin")=>{
    const res={statusCode:200,status(code){this.statusCode=code;return this;},setHeader(){},end(data){this.body=JSON.parse(data);}};
    await handler({method:body?"POST":"GET",headers:{authorization:"Bearer "+token,"x-admin-session":apiSession.sessionToken},body},res);
    return res;
  };
  const venue=db.doc("restaurants/r2"),sub=db.doc("subscriptions/r2"),legacy=db.doc("subscriptions/r1"),reference="fixture-"+randomUUID();
  try{
    await db.recursiveDelete(sub);
    await venue.update({subscriptionStatus:"inactive"});
    await legacy.set({razorpaySubscriptionId:"sub_fixture",status:"active",planId:"professional",baseAmount:699});
    assert.equal((await invoke(checkout,{planId:"starter"})).status,409);
    assert.equal((await call({action:"cancel-subscription",restaurantId:"r1"})).statusCode,409);
    const assignment={action:"manual-assign",restaurantId:"r2",revision:0,planId:"starter",startOn:previous};
    assert.equal((await call(assignment,"wrong-user")).statusCode,403);
    assert.equal((await call({...assignment,restaurantId:"r1"})).statusCode,409);
    assert.equal((await call({action:"manual-plan",planId:"starter",qrLimit:4,graceDays:3})).body.plan.amountPaise,39900);
    const assigned=await call(assignment);assert.equal(assigned.statusCode,200,JSON.stringify(assigned.body));
    assert.equal(assigned.body.status,"pending");
    assert.equal((await invoke(createOrder,{action:"menu-info",restaurantId:"r2",tableId:"01"})).status,404);
    const payment={action:"manual-payment",restaurantId:"r2",revision:1,amountPaise:39900,method:"bank",reference,paidOn:previous,confirmed:true,note:"Fixture, funds confirmed offline"};
    assert.equal((await call({...payment,amountPaise:100})).statusCode,409);
    assert.equal((await call({...payment,confirmed:false})).statusCode,400);
    const paid=await call(payment);
    assert.equal(paid.statusCode,200,JSON.stringify(paid.body));
    const replay=await call(payment);assert.equal(replay.statusCode,200);assert.equal(replay.body.duplicate,true);
    assert.equal(replay.body.paymentId,paid.body.paymentId);
    assert.equal((await call({...payment,restaurantId:"r1"})).statusCode,409);
    const invoice=(await db.doc("subscriptionInvoices/"+paid.body.paymentId).get()).data();
    assert.equal(invoice.status,"paid");assert.equal(invoice.totalAmountPaise,39900);assert.equal(invoice.paidOn,previous);
    assert.equal(invoice.reference,undefined);
    assert.equal((await sub.get()).data().renewsOn,nextMonth(previous));
    assert.equal((await venue.get()).data().subscriptionStatus,"active");
    assert.equal((await invoke(createOrder,{action:"menu-info",restaurantId:"r2",tableId:"01"})).status,200);
    const savedDashboard=await call();assert.equal(savedDashboard.statusCode,200);
    assert.equal(savedDashboard.body.subscriptions.find(r=>r.id==="r2").billingMode,"manual");
    const switchPlan=await call({...assignment,planId:"professional",revision:2});
    assert.equal(switchPlan.statusCode,200);
    assert.equal((await sub.get()).data().nextPlanName,"Standard");
    assert.equal((await call({...payment,revision:3,reference:"cannot-charge-"+reference,amountPaise:69900})).statusCode,409);
    assert.equal((await call({action:"manual-suspend",restaurantId:"r2",revision:3,note:"Fixture suspension"})).statusCode,200);
    assert.equal((await invoke(createOrder,{action:"menu-info",restaurantId:"r2",tableId:"01"})).status,404);
    assert.equal((await call({action:"manual-reactivate",restaurantId:"r2",revision:4,note:"Fixture restore"})).statusCode,200);
    const expiry=nextMonth(nextMonth(today));
    assert.equal((await call({action:"manual-extend",restaurantId:"r2",revision:5,renewsOn:expiry,note:"Fixture extension"})).statusCode,200);
    assert.equal((await sub.get()).data().renewsOn,expiry);
    const history=await call({action:"manual-history",restaurantId:"r2"});
    assert.equal(history.statusCode,200);assert.equal(history.body.history.length,6);
    assert.ok(history.body.history.some(r=>r.reference===reference));
    assert.equal((await legacy.get()).data().razorpaySubscriptionId,"sub_fixture");
    assert.equal((await db.doc("restaurants/r2/tables/01").get()).exists,true);
    assert.equal((await venue.get()).data().subscriptionAccessUntil.toMillis(),dayMs(expiry)+3*86400000);
  }finally{
    auth.verifyIdToken=verify;
    await db.doc("adminUnlockSessions/"+identity.uid).delete();
    const rows=await db.collection("subscriptionInvoices").where("restaurantId","==","r2").get();
    await Promise.all(rows.docs.map(d=>d.ref.delete()));
    await db.recursiveDelete(sub);await legacy.delete();await db.doc("manualSubscriptionPlans/starter").delete();
  }
});

test("owner reminders claim a single synthetic daily digest and reuse its counts after a failure",async()=>{
  const {runOwnerDigest}=require("../lib/renewal-notifier"),{dayMs}=require("../lib/manual-subscriptions");
  const now=dayMs("2034-05-12")+480*60000,ref=db.doc("renewalDigestRuns/2034-05-12"),sub=db.doc("subscriptions/r2");
  try{
    await ref.delete();
    await sub.set({billingMode:"manual",status:"active",planName:"Basic",coverageStarts:"2034-04-10",renewsOn:"2034-05-10",graceDays:5});
    const sender=async()=>{throw Error("Synthetic provider outage");};
    const attempt=await runOwnerDigest(db,{now,send:sender});
    assert.equal(attempt.status,"retryable");
    await sub.update({renewsOn:"2034-06-12"});
    let n=0;
    const send=async({date,counts})=>{
      ++n;assert.equal(date,"2034-05-12");assert.deepEqual(counts,{upcoming:0,overdue:1});
    };
    assert.equal((await runOwnerDigest(db,{now,send})).status,"sent");
    assert.equal((await runOwnerDigest(db,{now,send})).alreadyHandled,true);
    assert.equal(n,1);
  }finally{await ref.delete();await sub.delete();}
});

test("venue order report counts all records, rejects foreign profiles and excludes old/undated rows from today's totals",async()=>{
  const {reportDay}=require("../lib/venue-reports");
  const {start,end}=reportDay();
  const owner={uid:"report-fixture",auth_time:1701511122};
  const auth=admin.getAuth(),verify=auth.verifyIdToken;
  auth.verifyIdToken=async token=>token==="owner"?owner:{uid:"unknown-profile",auth_time:1701511122};
  const profile=db.doc("userProfiles/"+owner.uid), member=db.doc("restaurants/r1/members/"+owner.uid);
  const batch=db.batch();
  batch.set(profile,{restaurantId:"r1"});batch.set(member,{role:"manager",uid:owner.uid});
  const fixtures=[
    ["first","r1","new",start],["last","r1","completed",end-1],["canceled","r1","cancelled",start+12],
    ["before","r1","new",start-1],["after","r1","completed",end],["undated","r1","completed",null],
    ["foreign","r2","new",start]
  ];
  for(const [id,restaurantId,status,createdAt] of fixtures)batch.set(db.doc("orders/"+id),
    {restaurantId,status,...(createdAt===null?{}:{createdAt:admin.Timestamp.fromMillis(createdAt)})});
  await batch.commit();
  const call=async(token)=>{
    const res={statusCode:200,status(code){this.statusCode=code;return this;},setHeader(){},end(a){this.body=JSON.parse(a);}};
    await createOrder({method:"POST",headers:token?{authorization:"Bearer "+token}:{},
      body:{action:"venue-report",restaurantId:"r2"}},res);
    return res;
  };
  try{
    assert.equal((await call(null)).statusCode,401);
    assert.equal((await call("other")).statusCode,403);
    const result=await call("owner");
    assert.equal(result.statusCode,200,JSON.stringify(result.body));
    assert.deepEqual(result.body,{dayStart:start,total:6,today:3,pending:1,completed:1});
    await member.update({role:"staff"});
    assert.equal((await call("owner")).statusCode,403);
  }finally{auth.verifyIdToken=verify;await profile.delete();}
});

test("direct photo upload stores only bounded JPEGs in the owner's verified venue",async()=>{
  const {cleanJpeg}=require("../lib/venue-media");
  const sample=Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAGAAYDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCOiiivlz6I/9k=","base64");
  const metadata=Buffer.from("private GPS marker for test");
  const header=Buffer.alloc(4);header[0]=255;header[1]=225;header.writeUInt16BE(metadata.length+2,2);
  const jpeg=Buffer.concat([sample.subarray(0,2),header,metadata,sample.subarray(2)]).toString("base64");
  assert.equal(cleanJpeg(jpeg).includes(metadata),false);
  assert.throws(()=>cleanJpeg(Buffer.from("<svg/>").toString("base64")),{status:400});
  assert.throws(()=>cleanJpeg(Buffer.alloc(150000).toString("base64")),{status:400});
  const auth=admin.getAuth(),verify=auth.verifyIdToken,owner={uid:"media-manager",auth_time:1701511000};
  auth.verifyIdToken=async token=>token==="owner"?owner:{uid:"media-stranger",auth_time:1701511000};
  await db.doc("userProfiles/"+owner.uid).set({restaurantId:"r1"});
  const member=db.doc("restaurants/r1/members/"+owner.uid);await member.set({role:"manager",uid:owner.uid});
  await db.doc("restaurants/r2/menuItems/foreign").set({name:"Foreign dish",available:true});
  const call=async(method,url,body,token,headers={})=>{
    const res={statusCode:200,headers:{},status(n){this.statusCode=n;return this;},setHeader(k,v){this.headers[k]=v;return this;},end(b){this.body=typeof b==="string"?JSON.parse(b):b;}};
    await createOrder({method,url,body,headers:token?{authorization:"Bearer "+token,...headers}:headers},res);
    return res;
  };
  const put={action:"photo-put",purpose:"menu",itemId:"dish1",restaurantId:"r2",jpeg};
  try{
    assert.equal((await call("POST","/",put)).statusCode,401);
    assert.equal((await call("POST","/",put,"stranger")).statusCode,403);
    assert.equal((await call("POST","/",{...put,itemId:"foreign"},"owner")).statusCode,404);
    const uploaded=await call("POST","/",put,"owner");
    assert.equal(uploaded.statusCode,200,JSON.stringify(uploaded.body));
    assert.match(uploaded.body.imageUrl,/restaurant=r1/);
    const image=await call("GET",uploaded.body.imageUrl);
    assert.equal(image.statusCode,200);assert.equal(image.headers["Content-Type"],"image/jpeg");
    assert.equal(image.headers["X-Content-Type-Options"],"nosniff");assert.ok(image.body.equals(cleanJpeg(jpeg)));
    assert.equal((await call("GET",uploaded.body.imageUrl,undefined,undefined,{"if-none-match":image.headers.ETag})).statusCode,304);
    assert.equal((await call("GET",uploaded.body.imageUrl.replace("restaurant=r1","restaurant=r2"))).statusCode,404);
    const logo=await call("POST","/",{...put,purpose:"logo"},"owner");assert.equal(logo.statusCode,200);
    const menu=await invoke(createOrder,{action:"menu-info",restaurantId:"r1",tableId:"01"});
    assert.equal(menu.body.publicProfile.logoUrl,logo.body.imageUrl);
    await db.doc("restaurants/r1").update({status:"paused"});
    assert.equal((await call("GET",uploaded.body.imageUrl)).statusCode,404);
    await db.doc("restaurants/r1").update({status:"active"});
    const removed=await call("POST","/",{...put,action:"photo-remove",replacement:"https://example.com/dish.png"},"owner");
    assert.equal(removed.statusCode,200);
    assert.equal((await call("GET",uploaded.body.imageUrl)).statusCode,404);
    assert.equal((await db.doc("restaurants/r1/menuItems/dish1").get()).data().imageUrl,"https://example.com/dish.png");
    assert.equal((await db.doc("restaurants/r1/privateSettings/menuMedia").get()).data().count,1);
    await db.doc("restaurants/r1/privateSettings/menuMedia").set({count:80});
    assert.equal((await call("POST","/",put,"owner")).statusCode,409);
  }finally{auth.verifyIdToken=verify;await db.doc("userProfiles/"+owner.uid).delete();}
});

test("Google owner renewal pull is production-only and returns counts, never tenant or payment data",async()=>{
  const {summaryCredentials,readOwnerSummary,cronCredentials}=require("../lib/renewal-notifier");
  const {dayMs}=require("../lib/manual-subscriptions"),key="ab".repeat(32);
  const env={TABLEREACH_RENEWAL_EMAIL:"google-pull",QR_DEPLOYMENT_MODE:"production",VERCEL_ENV:"production",RENEWAL_SUMMARY_SECRET:key};
  assert.equal(summaryCredentials(env,"Bearer "+key),200);
  assert.equal(summaryCredentials(env,"Bearer wrong"),401);
  assert.equal(summaryCredentials({...env,VERCEL_ENV:"preview"},"Bearer "+key),404);
  assert.equal(summaryCredentials({...env,RENEWAL_SUMMARY_SECRET:"short"},"Bearer short"),503);
  assert.equal(cronCredentials(env,"Bearer "+key),404);
  const ref=db.doc("subscriptions/r1");
  try{
    await ref.set({billingMode:"manual",status:"active",planName:"Fixture tier",coverageStarts:"2035-03-01",renewsOn:"2035-03-20",graceDays:2,
     providerReceipt:"this private field must never leave the server"});
    assert.deepEqual(await readOwnerSummary(db,dayMs("2035-03-18")),{date:"2035-03-18",upcoming:1,overdue:0});
    assert.deepEqual(await readOwnerSummary(db,dayMs("2035-03-21")),{date:"2035-03-21",upcoming:0,overdue:1});
  }finally{await ref.delete();}
});

test("verified public table displays only its own bounded dining label",async()=>{
 const table=db.doc("restaurants/r1/tables/01");
 const read=()=>invoke(createOrder,{action:"menu-info",restaurantId:"r1",tableId:"01"});
 await table.update({displayLabel:"Garden terrace",updatedBy:"operator-private"});
 const result=await read();
 assert.equal(result.body.tableLabel,"Garden terrace");
 assert(!JSON.stringify(result.body).includes("operator-private"));
 await table.update({displayLabel:"a".repeat(61)});
 assert.equal((await read()).body.tableLabel,undefined);
 await table.update({displayLabel:admin.FieldValue.delete(),updatedBy:admin.FieldValue.delete()});
});
