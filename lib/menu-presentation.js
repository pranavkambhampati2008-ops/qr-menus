"use strict";

const MENU_DESIGNS = Object.freeze(["signature", "botanical", "noir"]);
const WATERMARK_FREE_PLANS = Object.freeze(["professional", "premium"]);

function guestPresentation(restaurant) {
  const design = restaurant?.menuDesign;
  return {
    menuDesign: MENU_DESIGNS.includes(design) ? design : "signature",
    // The plan and subscription status are server-managed. Missing, legacy,
    // Base/Starter, or unknown plans always retain the watermark.
    showWatermark: !(restaurant?.subscriptionStatus === "active" &&
      WATERMARK_FREE_PLANS.includes(restaurant.planId))
  };
}

module.exports = { MENU_DESIGNS, guestPresentation };
