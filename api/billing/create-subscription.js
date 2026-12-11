"use strict";
const admin=require("firebase-admin");
const {store,ownerContext,send,amountFor,razorpay,getPlanCatalog,getRazorpayPlan}=require("../../lib/subscriptions");
module.exports=async(req,res)=>{
 if(req.method==="GET"){
  try{
   const db=store(),plans=await getPlanCatalog(db);
   return send(res,200,{plans:plans.map(plan=>{
    const amount=amountFor(plan);
    return {id:plan.id,name:plan.name,baseAmount:amount.baseRupees,qrLimit:plan.qrLimit===undefined?null:plan.qrLimit,billingPeriod:plan.billingPeriod||"monthly",billingInterval:Number(plan.billingInterval||1),gstRate:amount.gstRate,gstAmount:(amount.gstPaise/100).toFixed(2),totalAmount:amount.totalRupees};
   })});
  }catch(error){console.error("billing_plan_catalog_failed",error);return send(res,500,{error:"Could not load subscription plans."});}
 }
 if(req.method!=="POST")return send(res,405,{error:"Method not allowed"});
 try{
  const {db,user,restaurantId}=await ownerContext(req),planId=String(req.body?.planId||"");
  const catalog=await getPlanCatalog(db),selectedPlan=catalog.find(p=>p.id===planId);
  if(!selectedPlan)return send(res,400,{error:"Choose an active subscription plan."});
  const restaurantRef=db.doc("restaurants/"+restaurantId),restaurant=await restaurantRef.get();
  if(!restaurant.exists)return send(res,404,{error:"Restaurant not found."});
  const existing=await db.doc("subscriptions/"+restaurantId).get();
  if(existing.exists){
   const previous=existing.data();
   if(previous.status==="active")return send(res,409,{error:"Your subscription is already active. Automated plan changes are not available yet."});
   if(previous.status==="pending"&&previous.razorpaySubscriptionId&&previous.planId===planId){
    const baseAmount=Number(previous.baseAmount||previous.baseRupees||selectedPlan.base),gstRate=Number(previous.gstRate??18),gstAmountPaise=Number(previous.gstAmountPaise||0),totalAmountPaise=Number(previous.totalAmountPaise||0);
    return send(res,200,{keyId:process.env.RAZORPAY_KEY_ID,subscriptionId:previous.razorpaySubscriptionId,planId,planName:previous.planName||selectedPlan.name,baseAmount,billingPeriod:previous.billingPeriod||"monthly",billingInterval:Number(previous.billingInterval||1),gstRate,gstAmount:(gstAmountPaise/100).toFixed(2),totalAmount:(totalAmountPaise/100).toFixed(2),currency:"INR"});
   }
   if(previous.status==="pending"&&previous.planId!==planId)return send(res,409,{error:"A checkout is already pending for a different plan. Finish or cancel that checkout before selecting another plan."});
   if(previous.status==="past_due")return send(res,409,{error:"Razorpay is retrying the existing subscription payment. Wait for its status update before starting another subscription."});
   if(previous.status==="suspended"&&!["halted","cancelled","paused","completed"].includes(previous.razorpayStatus))return send(res,409,{error:"The previous Razorpay subscription has not reached a terminal state. Contact support before creating another subscription."});
  }
  const {plan,razorpayPlanId}=await getRazorpayPlan(db,planId),amount=amountFor(plan);
  const billingPeriod=plan.billingPeriod||"monthly",billingInterval=Number(plan.billingInterval||1),cyclesPerYear={daily:365,weekly:52,monthly:12,yearly:1}[billingPeriod]||12,totalCount=Math.max(1,Math.floor(10*cyclesPerYear/billingInterval));
  const created=await razorpay("/subscriptions","POST",{plan_id:razorpayPlanId,total_count:totalCount,quantity:1,customer_notify:true,notes:{restaurantId,planId,ownerUid:user.uid,product:"TableReach"}});
  await db.doc("subscriptions/"+restaurantId).set({restaurantId,planId,planName:plan.name,baseAmount:amount.baseRupees,billingPeriod:plan.billingPeriod||"monthly",billingInterval:Number(plan.billingInterval||1),gstRate:amount.gstRate,gstAmountPaise:amount.gstPaise,totalAmountPaise:amount.totalPaise,qrLimit:plan.qrLimit,razorpaySubscriptionId:created.id,status:"pending",createdAt:admin.firestore.FieldValue.serverTimestamp(),updatedAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
  await restaurantRef.set({subscriptionStatus:"pending",planId,subscriptionUpdatedAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
  return send(res,201,{keyId:process.env.RAZORPAY_KEY_ID,subscriptionId:created.id,planId,planName:plan.name,baseAmount:amount.baseRupees,billingPeriod:plan.billingPeriod||"monthly",billingInterval:Number(plan.billingInterval||1),gstRate:amount.gstRate,gstAmount:(amount.gstPaise/100).toFixed(2),totalAmount:amount.totalRupees,currency:"INR"});
 }catch(e){return send(res,e.status||500,{error:e.message||"Could not start subscription."});}
};
