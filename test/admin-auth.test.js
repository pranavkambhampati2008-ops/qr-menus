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
