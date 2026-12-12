"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { MENU_DESIGNS, guestPresentation } = require("../lib/menu-presentation");

test("the three supported restaurant menu designs are projected verbatim", () => {
  assert.deepEqual(MENU_DESIGNS, ["signature", "botanical", "noir"]);
  for (const menuDesign of MENU_DESIGNS) {
    assert.equal(guestPresentation({ menuDesign }).menuDesign, menuDesign);
  }
  for (const menuDesign of [undefined, null, "__proto__", "external", {}, "SIGNATURE"]) {
    assert.equal(guestPresentation({ menuDesign }).menuDesign, "signature");
  }
});

test("only explicitly eligible active upgrades omit the guest watermark", () => {
  for (const planId of ["professional", "premium"]) {
    assert.equal(guestPresentation({ planId, subscriptionStatus:"active" }).showWatermark, false);
    for (const subscriptionStatus of ["pending", "suspended", "past_due", undefined]) {
      assert.equal(guestPresentation({ planId, subscriptionStatus }).showWatermark, true);
    }
  }
  for (const planId of ["starter", "base", "custom", undefined]) {
    assert.equal(guestPresentation({ planId, subscriptionStatus:"active", showWatermark:false }).showWatermark, true);
  }
});
