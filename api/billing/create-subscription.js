"use strict";
const admin=require("../../lib/firebase-admin");
const {store,ownerContext,send,amountFor,razorpay,getPlanCatalog,getRazorpayPlan,subscriptionCycleCount}=require("../../lib/subscriptions");
const {guestPresentation}=require("../../lib/menu-presentation");
const {manualCatalog,sandboxBillingEnabled,statusOf}=require("../../lib/manual-subscriptions");
module.exports=async(req,res)=>{
 if(req.method==="GET"){
  try{
   const db=store();
   if(!sandboxBillingEnabled()){
    const plans=await manualCatalog(db);
    return send(res,200,{billingMode:"manual",plans:plans.map(p=>({id:p.id,name:p.name,baseAmount:p.amountPaise/100,
      qrLimit:p.qrLimit,billingPeriod:p.billingPeriod,billingInterval:p.billingInterval,
      showWatermark:guestPresentation({planId:p.id,subscriptionStatus:"active"}).showWatermark}))});
   }
   const plans=await getPlanCatalog(db);
   return send(res,200,{billingMode:"sandbox",plans:plans.map(plan=>{
    const amount=amountFor(plan);
    return {id:plan.id,name:plan.name,baseAmount:amount.baseRupees,qrLimit:plan.qrLimit===undefined?null:plan.qrLimit,billingPeriod:plan.billingPeriod||"monthly",billingInterval:Number(plan.billingInterval||1),gstRate:amount.gstRate,gstAmount:(amount.gstPaise/100).toFixed(2),totalAmount:amount.totalRupees,showWatermark:guestPresentation({planId:plan.id,subscriptionStatus:"active"}).showWatermark};
   })});
  }catch(error){console.error("billing_plan_catalog_failed",error);return send(res,500,{error:"Could not load subscription plans."});}
 }
 if(req.method!=="POST")return send(res,405,{error:"Method not allowed"});
 if(req.body?.action==="my-subscription"){
  try{
   const {db,restaurantId}=await ownerContext(req);
   const snapshot=await db.doc("subscriptions/"+restaurantId).get();
   const s=snapshot.data()||{};
   const summary={restaurantId,planId:s.planId||null,planName:s.planName||PLANS[s.planId]?.name||null,
    status:snapshot.exists?statusOf(s):"not_started",billingMode:s.billingMode||null,
    paymentStatus:s.paymentStatus||null,coverageStarts:s.coverageStarts||null,renewsOn:s.renewsOn||null,
    nextPlanName:s.nextPlanName||null,qrLimit:s.qrLimit===null?null:s.qrLimit};
   let invoices=null;
   try{
    const history=await db.collection("subscriptionInvoices").where("restaurantId","==",restaurantId).limit(100).get();
    invoices=history.docs.map(doc=>{
     const i=doc.data();
     return {planName:i.planName||i.planId||"TableReach plan",billingMode:i.billingMode||null,
      totalAmountPaise:i.totalAmountPaise||0,paidOn:i.paidOn||null,gstRate:i.gstRate??18,
      createdMs:i.createdAt?.toMillis?.()||0};
    }).sort((x,y)=>y.createdMs-x.createdMs);
   }catch{console.warn("subscription_history_unavailable");}
   return send(res,200,{summary,invoices});
  }catch(error){return send(res,error.status||503,{error:error.status?error.message:"Could not refresh the subscription."});}
 }
 if(!sandboxBillingEnabled())return send(res,409,{error:"Online subscription checkout is disabled. Contact TableReach to activate or renew your plan."});
 try{
  const {db,user,restaurantId}=await ownerContext(req),planId=String(req.body?.planId||"");
  const catalog=await getPlanCatalog(db),selectedPlan=catalog.find(p=>p.id===planId);
  if(!selectedPlan)return send(res,400,{error:"Choose an active subscription plan."});
  const restaurantRef=db.doc("restaurants/"+restaurantId),restaurant=await restaurantRef.get();
  if(!restaurant.exists)return send(res,404,{error:"Restaurant not found."});
  const existing=await db.doc("subscriptions/"+restaurantId).get();
  if(existing.exists){
   const previous=existing.data();
   if(previous.billingMode==="manual")return send(res,409,{error:"Manual subscriptions cannot use sandbox checkout."});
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
  const billingPeriod=plan.billingPeriod||"monthly",billingInterval=Number(plan.billingInterval||1),totalCount=subscriptionCycleCount(billingPeriod,billingInterval);
  const created=await razorpay("/subscriptions","POST",{plan_id:razorpayPlanId,total_count:totalCount,quantity:1,customer_notify:true,notes:{restaurantId,planId,ownerUid:user.uid,product:"TableReach"}});
  await db.doc("subscriptions/"+restaurantId).set({restaurantId,planId,planName:plan.name,baseAmount:amount.baseRupees,billingPeriod:plan.billingPeriod||"monthly",billingInterval:Number(plan.billingInterval||1),gstRate:amount.gstRate,gstAmountPaise:amount.gstPaise,totalAmountPaise:amount.totalPaise,qrLimit:plan.qrLimit,razorpaySubscriptionId:created.id,status:"pending",createdAt:admin.FieldValue.serverTimestamp(),updatedAt:admin.FieldValue.serverTimestamp()},{merge:true});
  await restaurantRef.set({subscriptionStatus:"pending",planId,subscriptionUpdatedAt:admin.FieldValue.serverTimestamp()},{merge:true});
  return send(res,201,{keyId:process.env.RAZORPAY_KEY_ID,subscriptionId:created.id,planId,planName:plan.name,baseAmount:amount.baseRupees,billingPeriod:plan.billingPeriod||"monthly",billingInterval:Number(plan.billingInterval||1),gstRate:amount.gstRate,gstAmount:(amount.gstPaise/100).toFixed(2),totalAmount:amount.totalRupees,currency:"INR"});
 }catch(e){return send(res,e.status||500,{error:e.message||"Could not start subscription."});}
};

