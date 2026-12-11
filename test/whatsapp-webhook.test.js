"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { validSignature } = require("../api/webhooks/whatsapp");

test("WhatsApp webhook signature must match the raw payload HMAC", () => {
  const secret = "test-app-secret";
  const raw = Buffer.from(JSON.stringify({ entry: [{ changes: [] }] }));
  const signature = "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex");
  assert.equal(validSignature(raw, signature, secret), true);
  assert.equal(validSignature(raw, signature, "wrong-secret"), false);
  assert.equal(validSignature(raw, "sha256=" + "0".repeat(64), secret), false);
});
