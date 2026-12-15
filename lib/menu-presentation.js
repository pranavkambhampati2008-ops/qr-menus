"use strict";

const MENU_DESIGNS = Object.freeze(["signature", "botanical", "noir"]);
const WATERMARK_FREE_PLANS = Object.freeze(["professional", "premium"]);

async function readPresentation(db,restaurant,tx){
 const id=restaurant?.planId;
 if(typeof id!=="string"||!/^[a-z0-9][a-z0-9-]{1,39}$/.test(id))return guestPresentation(restaurant);
 const refs=["manualSubscriptionPlans","systemBillingPlans"].map(name=>db.collection(name).doc(id));
 const [manual,catalog]=await (tx||db).getAll(...refs);
 const selected=restaurant.billingMode==="manual"||process.env.QR_DEPLOYMENT_MODE==="production"?manual.data()?.showWatermark:undefined;
 return guestPresentation(restaurant,selected??catalog.data()?.showWatermark);
}
function guestPresentation(restaurant,override) {
  const design = restaurant?.menuDesign;
  return {
    menuDesign: MENU_DESIGNS.includes(design) ? design : "signature",
    showWatermark: restaurant?.subscriptionStatus!=="active" ||
      (typeof override==="boolean"?override:!WATERMARK_FREE_PLANS.includes(restaurant.planId))
  };
}

module.exports = { MENU_DESIGNS, guestPresentation, readPresentation };
