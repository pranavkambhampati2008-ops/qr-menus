"use strict";
const admin=require("./firebase-admin");
const crypto=require("node:crypto");
const {memberSessionCurrent}=require("./pilot-access");
const PLANS={
 starter:{name:"Starter",base:399,qrLimit:7,billingPeriod:"monthly",billingInterval:1,active:true},
 professional:{name:"Professional",base:699,qrLimit:11,billingPeriod:"monthly",billingInterval:1,active:true},
 premium:{name:"Premium",base:999,qrLimit:null,billingPeriod:"monthly",billingInterval:1,active:true}
};
function store(){
 if(!admin.getApps().length){
  if(process.env.FIRESTORE_EMULATOR_HOST)admin.initializeApp({projectId:process.env.GCLOUD_PROJECT||"demo-qr-menus-rules"});
  else {const raw=process.env.FIREBASE_SERVICE_ACCOUNT;if(!raw)throw new Error("FIREBASE_SERVICE_ACCOUNT is not configured");admin.initializeApp({credential:admin.cert(JSON.parse(raw))});}
 }
 return admin.getFirestore();
}
function send(res,status,body){res.status(status).setHeader("Content-Type","application/json");res.setHeader("Cache-Control","no-store");res.end(JSON.stringify(body));}
async function authUser(req){
 const header=req.headers?.authorization||"";
 if(!header.startsWith("Bearer "))throw Object.assign(new Error("Sign in to continue."),{status:401});
 try{return await admin.getAuth().verifyIdToken(header.slice(7),true);}
 catch(error){
  if(["auth/argument-error","auth/invalid-id-token","auth/id-token-expired","auth/id-token-revoked","auth/user-disabled"].includes(error.code)){
   throw Object.assign(new Error("Your sign-in is no longer valid. Sign in again."),{status:401});
  }
  throw error;
 }
}
async function ownerContext(req){
 const db=store(),user=await authUser(req),profile=await db.doc("userProfiles/"+user.uid).get();
 if(!profile.exists)throw Object.assign(new Error("Restaurant workspace not found."),{status:403});
 const restaurantId=profile.data().restaurantId,member=await db.doc("restaurants/"+restaurantId+"/members/"+user.uid).get();
 if(member.exists&&!memberSessionCurrent(member.data(),user))throw Object.assign(new Error("Sign out and sign back in to restore restaurant access."),{status:401});
 if(!member.exists||!["owner","manager"].includes(member.data().role))throw Object.assign(new Error("Only restaurant owners or managers can manage subscriptions."),{status:403});
 return {db,user,restaurantId,role:member.data().role};
}
function subscriptionCycleCount(period="monthly",interval=1){
 const cyclesPerYear={daily:365,weekly:52,monthly:12,yearly:1}[period]||12;
 const count=Math.floor(10*cyclesPerYear/Number(interval||1));
 return Math.max(1,Number.isFinite(count)?count:120);
}
function gstRate(){const n=Number(process.env.GST_RATE_PERCENT||18);if(!Number.isFinite(n)||n<0||n>100)throw new Error("Invalid GST_RATE_PERCENT");return n;}
function amountFor(plan){const rate=gstRate(),tax=Math.round(plan.base*rate)/100;return {baseRupees:plan.base,gstRate:rate,gstPaise:Math.round(plan.base*100*rate/100),totalPaise:Math.round(plan.base*100*(1+rate/100)),totalRupees:(plan.base*(1+rate/100)).toFixed(2)};}
async function razorpay(path,method,body){
 const key=process.env.RAZORPAY_KEY_ID,secret=process.env.RAZORPAY_KEY_SECRET;
 if(!key||!secret||!key.startsWith("rzp_test_"))throw new Error("Razorpay test-mode credentials are not configured. Live keys are deliberately rejected in this build.");
 const response=await fetch("https://api.razorpay.com/v1"+path,{method,headers:{Authorization:"Basic "+Buffer.from(key+":"+secret).toString("base64"),"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(data.error?.description||"Razorpay request failed.");
 return data;
}
async function getPlanCatalog(db, options={}){
 const snap=await db.collection("systemBillingPlans").get();
 const plans=new Map(Object.entries(PLANS).map(([id,p])=>[id,{id,...p}]));
 snap.docs.forEach(doc=>{const data=doc.data();plans.set(doc.id,{id:doc.id,...data});});
 const rows=[...plans.values()];
 return options.includeArchived?rows:rows.filter(p=>p.active!==false);
}
async function getRazorpayPlan(db,planKey){
 const plan=(await getPlanCatalog(db,{includeArchived:true})).find(p=>p.id===planKey);
 if(!plan||plan.active===false)throw Object.assign(new Error("This plan is unavailable. Choose an active subscription plan."),{status:400});
 const ref=db.doc("systemBillingPlans/"+planKey),snap=await ref.get();
 if(snap.exists&&snap.data().razorpayPlanId)return {plan,razorpayPlanId:snap.data().razorpayPlanId};
 const amount=amountFor(plan),period=plan.billingPeriod||"monthly",interval=Number(plan.billingInterval||1);
 const created=await razorpay("/plans","POST",{period,interval,item:{name:"TableReach "+plan.name+" subscription",amount:amount.totalPaise,currency:"INR",description:"TableReach "+plan.name+" plan. Base ₹"+plan.base+" plus "+amount.gstRate+"% GST."}});
 await ref.set({planId:planKey,razorpayPlanId:created.id,baseRupees:plan.base,qrLimit:plan.qrLimit,gstRate:amount.gstRate,totalPaise:amount.totalPaise,billingPeriod:period,billingInterval:interval,active:plan.active!==false,updatedAt:admin.FieldValue.serverTimestamp()},{merge:true});
 return {plan,razorpayPlanId:created.id};
}
module.exports={PLANS,store,send,authUser,ownerContext,gstRate,amountFor,subscriptionCycleCount,razorpay,getPlanCatalog,getRazorpayPlan};
