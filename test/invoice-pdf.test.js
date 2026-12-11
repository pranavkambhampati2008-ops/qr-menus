"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { buildInvoicePdf } = require("../lib/invoice-pdf");
const { normalizePhone } = require("../lib/invoice-delivery");

test("paid receipt renderer creates a valid PDF byte stream with invoice totals", () => {
  const pdf = buildInvoicePdf({
    invoiceNumber: "TR-R1-000001",
    restaurantName: "Test Restaurant",
    tableId: "01",
    paymentMethod: "upi",
    subtotal: 250,
    total: 250,
    orders: [{ items: [
      { name: "Masala Dosa", quantity: 2, unitPrice: 100, lineTotal: 200 },
      { name: "Coffee", quantity: 1, unitPrice: 50, lineTotal: 50 }
    ] }]
  });
  const content = pdf.toString("ascii");
  assert.ok(content.startsWith("%PDF-1.4"));
  assert.ok(content.includes("TR-R1-000001"));
  assert.ok(content.includes("Total paid: INR 250"));
  assert.ok(content.endsWith("%%EOF"));
});

test("WhatsApp destination must be a valid international phone number", () => {
  assert.equal(normalizePhone("+91 98765-43210"), "+919876543210");
  assert.equal(normalizePhone("9876543210"), "");
  assert.equal(normalizePhone("+0123456789"), "");
});

test("large paid bills paginate instead of truncating line items", () => {
  const items = Array.from({ length: 120 }, (_, index) => ({
    name: "Dish " + index, quantity: 1, unitPrice: 10, lineTotal: 10
  }));
  const pdf = buildInvoicePdf({
    invoiceNumber: "TR-R1-000002", restaurantName: "Test Restaurant",
    tableId: "02", paymentMethod: "cash", subtotal: 1200, total: 1200,
    orders: [{ items }]
  }).toString("ascii");
  assert.ok(pdf.includes("Dish 0"));
  assert.ok(pdf.includes("Dish 119"));
  assert.ok((pdf.match(/\\/Type \\/Page /g) || []).length >= 2);
});
