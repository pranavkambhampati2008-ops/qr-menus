"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ADMIN_EMAIL, isSuperAdminToken } = require("../lib/admin-auth");

test("only the allowlisted verified Google account with TOTP is a super admin", () => {
  const valid = {
    email: ADMIN_EMAIL, email_verified: true,
    firebase: { sign_in_provider: "google.com", sign_in_second_factor: "totp" }
  };
  assert.equal(isSuperAdminToken(valid), true);
  assert.equal(isSuperAdminToken({ ...valid, email: "other@example.com" }), false);
  assert.equal(isSuperAdminToken({ ...valid, email_verified: false }), false);
  assert.equal(isSuperAdminToken({ ...valid, firebase: { sign_in_provider: "password", sign_in_second_factor: "totp" } }), false);
  assert.equal(isSuperAdminToken({ ...valid, firebase: { sign_in_provider: "google.com" } }), false);
  assert.equal(isSuperAdminToken(null), false);
});
