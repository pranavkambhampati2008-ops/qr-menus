"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildBill } = require("../lib/billing");

const order = (overrides = {}) => ({
  id: "order-1",
  restaurantId: "restaurant-a",
  status: "new",
  paymentStatus: "unpaid",
  total: 250,
  items: [
    { id: "dish-1", name: "Paneer Tikka", quantity: 2, unitPrice: 100, lineTotal: 200 },
    { id: "dish-2", name: "Lassi", quantity: 1, unitPrice: 50, lineTotal: 50 }
  ],
  ...overrides
});

test("builds one consolidated bill from multiple unpaid orders", () => {
  const result = buildBill([
    order(),
    order({ id: "order-2", total: 50, items: [{ id: "dish-3", name: "Tea", quantity: 1, unitPrice: 50, lineTotal: 50 }] })
  ], "restaurant-a");
  assert.equal(result.orderCount, 2);
  assert.equal(result.subtotal, 300);
  assert.equal(result.total, 300);
  assert.equal(result.orders.length, 2);
});

test("excludes paid, cancelled and other-restaurant orders", () => {
  const result = buildBill([
    order(),
    order({ id: "paid", paymentStatus: "paid" }),
    order({ id: "cancelled", status: "cancelled" }),
    order({ id: "other", restaurantId: "restaurant-b" })
  ], "restaurant-a");
  assert.equal(result.orderCount, 1);
  assert.equal(result.total, 250);
  assert.deepEqual(result.orders.map(x => x.orderId), ["order-1"]);
});

test("returns an empty bill when no unpaid orders remain", () => {
  assert.deepEqual(buildBill([order({ paymentStatus: "paid" })], "restaurant-a"),
    { orderCount: 0, subtotal: 0, total: 0, orders: [] });
});

test("rejects an order whose total does not match its item snapshot", () => {
  assert.throws(() => buildBill([order({ total: 999 })], "restaurant-a"), /does not match/);
});

test("rejects malformed item snapshots", () => {
  assert.throws(() => buildBill([order({ items: [{ name: "Tea", quantity: 1, unitPrice: 20, lineTotal: 10 }] })], "restaurant-a"), /invalid item snapshot/);
});

test("rejects excessive order count or item count", () => {
  const manyOrders = Array.from({ length: 101 }, (_, i) => order({ id: "order-" + i }));
  assert.throws(() => buildBill(manyOrders, "restaurant-a"), /too large/);
});

test("rejects an empty restaurant identifier", () => {
  assert.throws(() => buildBill([], ""), /restaurant and order list/);
});
