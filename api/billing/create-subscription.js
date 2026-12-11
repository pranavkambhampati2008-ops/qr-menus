"use strict";
const admin=require("firebase-admin");
const {PLANS,ownerContext,send,amountFor,razorpay,getRazorpayPlan}=require("../../lib/subscriptions");
module.exports=async(req,res)=>{
 if(req.method!=="POST")return send(res,405,{error:"Method not allowed"});
 try{
  const {db,user,restaurantId}=await ownerContext(req),planId=String(req.body?.planId||"");
  if(!PLANS[planId])return send(res,400,{error:"Choose Starter, Professional or Premium."});
  const restaurantRef=db.doc("restaurants/"+restaurantId),restaurant=await restaurantRef.get();
  if(!restaurant.exists)return send(res,404,{error:"Restaurant not found."});
  const existing=await db.doc("subscriptions/"+restaurantId).get();
  if(existing.exists&&existing.data().status==="active")return send(res,409,{error:"Your subscription is already active. Automated plan changes are not available yet."});
  const {plan,razorpayPlanId}=await getRazorpayPlan(db,planId),amount=amountFor(plan);
  const created=await razorpay("/subscriptions","POST",{plan_id:razorpayPlanId,total_count:120,quantity:1,customer_notify:true,notes:{restaurantId,planId,ownerUid:user.uid,product:"TableReach"}});
  await db.doc("subscriptions/"+restaurantId).set({restaurantId,planId,planName:plan.name,baseAmount:amount.baseRupees,gstRate:amount.gstRate,gstAmountPaise:amount.gstPaise,totalAmountPaise:amount.totalPaise,qrLimit:plan.qrLimit,razorpaySubscriptionId:created.id,status:"pending",createdAt:admin.firestore.FieldValue.serverTimestamp(),updatedAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
  await restaurantRef.set({subscriptionStatus:"pending",planId,subscriptionUpdatedAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
  return send(res,201,{keyId:process.env.RAZORPAY_KEY_ID,subscriptionId:created.id,planId,planName:plan.name,baseAmount:amount.baseRupees,gstRate:amount.gstRate,gstAmount:(amount.gstPaise/100).toFixed(2),totalAmount:amount.totalRupees,currency:"INR"});
 }catch(e){return send(res,e.status||500,{error:e.message||"Could not start subscription."});}
};
