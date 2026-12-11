"use strict";
const { before, beforeEach, after, test } = require("node:test");
const assert = require("node:assert/strict");
const admin = require("firebase-admin");

process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "demo-qr-menus-rules";
if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("Run this suite with the Firestore Emulator.");
if (!admin.apps.length) admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT });
const db = admin.firestore();
const createOrder = require("../api/orders");
const createServiceRequest = require("../api/service-requests");

async function invoke(handler, body) {
  const req = { method: "POST", body };
  const res = {
    statusCode: 200,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { this.headers[name] = value; return this; },
    end(value) { this.body = JSON.parse(value); }
  };
  await handler(req, res);
  return { status: res.statusCode, body: res.body };
}

async function clearCollection(name) {
  await db.recursiveDelete(db.collection(name));
}

before(async () => {});
beforeEach(async () => {
  for (const name of ["orders", "serviceRequests", "bills", "restaurants"]) await clearCollection(name);
  await db.doc("restaurants/r1").set({ name: "Test Restaurant", status: "active" });
  await db.doc("restaurants/r1/tables/01").set({ tableId: "01", tableNumber: 1, active: true });
  await db.doc("restaurants/r1/menuItems/dish1").set({
    name: "Test Dish", category: "Mains", price: 100, available: true
  });
  await db.doc("restaurants/r2").set({ name: "Other Restaurant", status: "active" });
  await db.doc("restaurants/r2/tables/01").set({ tableId: "01", tableNumber: 1, active: true });
});

after(async () => { await admin.app().delete(); });

const orderBody = (key, quantity = 1) => ({
  restaurantId: "r1", tableId: "01",
  items: [{ id: "dish1", quantity }],
  idempotencyKey: key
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

test("bill request requires explicit WhatsApp consent and a valid destination", async () => {
  await invoke(createOrder, orderBody("order_key_00000010"));
  const missingConsent = await invoke(createServiceRequest, {
    restaurantId: "r1", tableId: "01", type: "bill", idempotencyKey: "bill_key_000000010"
  });
  assert.equal(missingConsent.status, 400);
  const invalidPhone = await invoke(createServiceRequest, {
    restaurantId: "r1", tableId: "01", type: "bill", customerPhone: "12345",
    whatsappConsent: true, idempotencyKey: "bill_key_000000011"
  });
  assert.equal(invalidPhone.status, 400);
  assert.equal((await db.collection("bills").get()).size, 0);
  const session = await db.doc("restaurants/r1/tableSessions/01").get();
  assert.equal(session.data().status, "open");
});

test("waiter request is idempotent and cannot be added after bill request", async () => {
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
  assert.equal(afterBill.status, 409);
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
