"use strict";
const crypto=require("node:crypto");
const {ownerContext,send}=require("../../lib/subscriptions");
const {sandboxBillingEnabled}=require("../../lib/manual-subscriptions");
module.exports=async(req,res)=>{
 if(req.method!=="POST")return send(res,405,{error:"Method not allowed"});
 if(!sandboxBillingEnabled())return send(res,409,{error:"Online subscription checkout is disabled."});
 try{
  const {db,restaurantId}=await ownerContext(req),{subscriptionId,paymentId,signature}=req.body||{};
  if(typeof subscriptionId!=="string"||typeof paymentId!=="string"||typeof signature!=="string")return send(res,400,{error:"Missing checkout verification fields."});
  const ref=db.doc("subscriptions/"+restaurantId),snap=await ref.get();
  if(!snap.exists||snap.data().billingMode==="manual"||snap.data().razorpaySubscriptionId!==subscriptionId)return send(res,403,{error:"Subscription does not belong to this restaurant."});
  const secret=process.env.RAZORPAY_KEY_SECRET;if(!secret||!String(process.env.RAZORPAY_KEY_ID||"").startsWith("rzp_test_"))return send(res,503,{error:"Razorpay test mode is not configured."});
  const expected=crypto.createHmac("sha256",secret).update(paymentId+"|"+subscriptionId).digest("hex");
  const a=Buffer.from(expected),b=Buffer.from(signature);if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return send(res,400,{error:"Payment signature verification failed."});
  await ref.set({checkoutPaymentId:paymentId,checkoutSignatureVerified:true,checkoutVerifiedAt:require("../../lib/firebase-admin").FieldValue.serverTimestamp(),updatedAt:require("../../lib/firebase-admin").FieldValue.serverTimestamp()},{merge:true});
  // Checkout callback is not authority to activate. The verified Razorpay webhook performs activation.
  return send(res,200,{verified:true,status:"pending",message:"Checkout signature verified. Waiting for Razorpay's signed subscription webhook before enabling restaurant operations."});
 }catch(e){return send(res,e.status||500,{error:e.message||"Could not verify checkout."});}
};
