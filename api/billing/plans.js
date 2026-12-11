"use strict";
const {store,send,getPlanCatalog,amountFor}=require("../../lib/subscriptions");
module.exports=async(req,res)=>{
 if(req.method!=="GET")return send(res,405,{error:"Method not allowed"});
 try{
  const db=store(),plans=await getPlanCatalog(db);
  return send(res,200,{plans:plans.map(plan=>{
   const amount=amountFor(plan);
   return {id:plan.id,name:plan.name,baseAmount:amount.baseRupees,qrLimit:plan.qrLimit===undefined?null:plan.qrLimit,billingPeriod:plan.billingPeriod||"monthly",billingInterval:Number(plan.billingInterval||1),gstRate:amount.gstRate,gstAmount:(amount.gstPaise/100).toFixed(2),totalAmount:amount.totalRupees};
  })});
 }catch(error){console.error("billing_plan_catalog_failed",error);return send(res,500,{error:"Could not load subscription plans."});}
};
