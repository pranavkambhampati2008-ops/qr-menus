"use strict";
const crypto=require("node:crypto");
const admin=require("./firebase-admin");
const {PLANS,getPlanCatalog}=require("./subscriptions");
const {sandboxBillingEnabled}=require("./firebase-target");
const DAY=86400000, IST=19800000, RENEWAL_WINDOW=7*DAY;
const TERMS={
  starter:{name:"Basic"},
  professional:{name:"Standard"},
  premium:{name:"Premium"}
};
const actions=new Set(["manual-complimentary","manual-change-now","manual-plan","manual-assign","manual-payment","manual-extend","manual-suspend","manual-reactivate","manual-history"]);
const stamp=()=>admin.FieldValue.serverTimestamp();
const fail=(status,message)=>Object.assign(new Error(message),{status});
const validId=value=>typeof value==="string"&&/^[A-Za-z0-9_-]{1,100}$/.test(value);
const dayString=ms=>new Date(ms+IST).toISOString().slice(0,10);
function dayMs(date) {
  if(typeof date!=="string"||!/^20\d{2}-\d\d-\d\d$/.test(date))return NaN;
  const utc=Date.parse(date+"T00:00:00Z");
  return Number.isFinite(utc)&&new Date(utc).toISOString().slice(0,10)===date?utc-IST:NaN;
}
function nextMonth(date,anchor) {
  if(!Number.isFinite(dayMs(date)))throw fail(400,"Use a valid subscription date.");
  const [year,month,day]=date.split("-").map(Number);
  const d=Math.min(anchor||day,new Date(Date.UTC(year,month+1,0)).getUTCDate());
  return new Date(Date.UTC(year,month,d)).toISOString().slice(0,10);
}
function clean(value,max,name,required=false) {
  if(typeof value!=="string"||value.trim().length>max||/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(value)||
    (required&&!value.trim()))throw fail(400,name+" must be "+(required?"nonempty and ":"")+"no more than "+max+" characters without line breaks.");
  return value.trim();
}
function assertPlanId(id) {
  if(typeof id!=="string"||!(/^[a-z0-9][a-z0-9-]{1,39}$/).test(id))throw fail(400,"Choose an active plan.");
}
function planRecord(id,raw={},saved) {
  assertPlanId(id);
  const standard=Object.hasOwn(PLANS,id)?PLANS[id]:null;
  const plan=saved||standard;
  if(!plan||plan.active===false)throw fail(400,"Choose an active plan.");
  const {base,name,billingPeriod="monthly",billingInterval=1}=plan;
  const qrLimit=raw.qrLimit===undefined?plan.qrLimit:raw.qrLimit;
  if(typeof name!=="string"||!name.trim()||!Number.isFinite(base)||base<1||base>1000000||
    !["daily","weekly","monthly","yearly"].includes(billingPeriod)||!Number.isInteger(billingInterval)||billingInterval<1||billingInterval>12||
    (qrLimit!==null&&(!Number.isInteger(qrLimit)||qrLimit<1||qrLimit>10000)))throw fail(400,"Invalid plan settings.");
  const showWatermark=require("./menu-presentation").guestPresentation({planId:id,subscriptionStatus:"active"},raw.showWatermark??plan.showWatermark).showWatermark;
  return {id,showWatermark,name:standard?.name===name?TERMS[id].name:name,amountPaise:Math.round(base*100),billingPeriod,billingInterval,
    qrLimit,graceDays:Number.isInteger(raw.graceDays)&&raw.graceDays>=0&&raw.graceDays<=30?raw.graceDays:0};
}
async function manualCatalog(db) {
  const plans=await getPlanCatalog(db);
  if(!plans.length)return [];
  const overrides=await db.getAll(...plans.map(p=>db.doc("manualSubscriptionPlans/"+p.id)));
  return plans.flatMap((p,i)=>{
    try{return [planRecord(p.id,overrides[i].data(),p)];}
    catch(error){if(error.status!==400)throw error;return [];}
  });
}
function nextCycle(date,anchor,{billingPeriod,billingInterval}) {
  if(billingPeriod==="daily"||billingPeriod==="weekly")
    return dayString(dayMs(date)+DAY*billingInterval*(billingPeriod==="weekly"?7:1));
  const months=billingInterval*(billingPeriod==="yearly"?12:1);
  for(let i=0;i<months;i++)date=nextMonth(date,anchor);
  return date;
}
function statusOf(s,now=Date.now()) {
  if(s?.billingMode!=="manual")return s?.status||"inactive";
  if(s.status==="suspended")return "suspended";
  if(s.status!=="active")return s.status||"pending";
  const start=dayMs(s.coverageStarts),end=dayMs(s.renewsOn);
  if(!Number.isFinite(start)||!Number.isFinite(end)||!Number.isInteger(s.graceDays))return "expired";
  if(now<start)return "scheduled";
  if(now<end)return "active";
  return now<end+s.graceDays*DAY?"grace":"expired";
}
function renewalQueue(rows,venues,now=Date.now()) {
  return rows.flatMap(s=>{
    if(s.billingMode!=="manual"||s.status!=="active")return [];
    const venue=venues.get(s.id),end=dayMs(s.renewsOn);
    if(!venue||["removed","suspended","rejected"].includes(venue.status)||!Number.isFinite(end)||end>now+RENEWAL_WINDOW)return [];
    return [{restaurantId:s.id,name:venue.name||"Restaurant",planName:s.planName,nextRenewal:s.renewsOn,
      kind:end<=now?"overdue":"upcoming",subscriptionStatus:statusOf(s,now)}];
  }).sort((a,b)=>a.nextRenewal.localeCompare(b.nextRenewal)||a.restaurantId.localeCompare(b.restaurantId));
}
function venueState(sub){
  const open=sub.status==="active";
  return {billingMode:"manual",subscriptionStatus:open?"active":sub.status==="suspended"?"suspended":"inactive",
    planId:sub.planId,subscriptionStartsAt:open?admin.Timestamp.fromMillis(dayMs(sub.coverageStarts)):null,
    subscriptionAccessUntil:open?admin.Timestamp.fromMillis(dayMs(sub.renewsOn)+sub.graceDays*DAY):null,subscriptionUpdatedAt:stamp()};
}
function copyPlan(plan) {
  return {planId:plan.id,planName:plan.name,baseAmount:plan.amountPaise/100,totalAmountPaise:plan.amountPaise,
    billingInterval:plan.billingInterval,billingPeriod:plan.billingPeriod,qrLimit:plan.qrLimit,graceDays:plan.graceDays};
}
function revision(s){return Number.isSafeInteger(s?.revision)?s.revision:0;}
const paidId=(method,reference)=>"manual-"+crypto.createHash("sha256").update(JSON.stringify([method,reference.toUpperCase()])).digest("hex");

async function handleManual(db,body,token,now=Date.now()){
  const {action,restaurantId}=body, today=dayString(now);
  if(action==="manual-plan"){
    assertPlanId(body.planId);
    if((body.qrLimit!==null&&(!Number.isInteger(body.qrLimit)||body.qrLimit<1||body.qrLimit>999))||
     !Number.isInteger(body.graceDays)||body.graceDays<0||body.graceDays>30)throw fail(400,"Use a table limit from 1–999 (or unlimited) and 0–30 grace days.");
    if(body.showWatermark!==undefined&&typeof body.showWatermark!=="boolean")throw fail(400,"Choose a watermark setting.");
    const fields={qrLimit:body.qrLimit,graceDays:body.graceDays,...(body.showWatermark===undefined?{}:{showWatermark:body.showWatermark})};
    const plan=planRecord(body.planId,fields,(await db.doc("systemBillingPlans/"+body.planId).get()).data());
    const batch=db.batch();batch.set(db.doc("manualSubscriptionPlans/"+body.planId),{...fields,updatedAt:stamp()},{merge:true});
    batch.create(db.collection("adminActivityLogs").doc(),{action,...fields,planId:body.planId,adminEmail:token.email,createdAt:stamp()});
    await batch.commit();return {plan};
  }
  if(!validId(restaurantId))throw fail(400,"Select an existing restaurant.");
  const venue=db.doc("restaurants/"+restaurantId),sub=db.doc("subscriptions/"+restaurantId),history=sub.collection("manualHistory");
  if(action==="manual-history"){
    const rows=await history.orderBy("createdAt","desc").limit(100).get();
    return {history:rows.docs.map(d=>({...d.data(),createdAt:d.data().createdAt?.toDate?.().toISOString()||null}))};
  }
  const memo=clean(body.note??"",250,"Private note",["manual-complimentary","manual-change-now","manual-extend","manual-suspend","manual-reactivate"].includes(action));
  const audit=db.collection("adminActivityLogs").doc(),operation=history.doc();
  let payment=null;
  if(action==="manual-payment"){
    if(body.confirmed!==true||!["bank","upi","cash","other"].includes(body.method))throw fail(400,"Confirm that the payment was already received and select its recorded method.");
    const ref=clean(body.reference,80,"Receipt reference",true);
    if(!/^[a-z0-9][a-z0-9 ._/-]{2,79}$/i.test(ref))throw fail(400,"Use a payment receipt reference of 3–80 characters, not payment credentials.");
    if(!Number.isFinite(dayMs(body.paidOn))||body.paidOn>today)throw fail(400,"Select the actual payment date, no later than today.");
    payment={ref:db.doc("subscriptionInvoices/"+paidId(body.method,ref)),method:body.method,reference:ref,paidOn:body.paidOn};
  }
  return db.runTransaction(async tx=>{
    const [v,s,receipt]=await tx.getAll(venue,sub,...(payment?[payment.ref]:[]));
    if(!v.exists||["removed","rejected"].includes(v.data().status))throw fail(404,"Restaurant is unavailable.");
    const old=s.data();
    if(receipt?.exists){
      const prior=receipt.data();
      if(prior.restaurantId!==restaurantId||prior.paidOn!==payment.paidOn||prior.totalAmountPaise!==body.amountPaise)
        throw fail(409,"That payment reference is already recorded.");
      return {duplicate:true,paymentId:receipt.id,status:statusOf(old,now),revision:revision(old)};
    }
    if((s.exists&&old.billingMode!=="manual")||(!s.exists&&v.data().subscriptionStatus==="active"))throw fail(409,"Existing non-manual terms are preserved. Review them separately before migrating.");
    if(body.revision!==revision(old))throw fail(409,"Subscription changed. Reload its latest details and retry.");
    if(!old&&!["manual-assign","manual-complimentary"].includes(action))throw fail(409,"Assign a manual plan before managing the subscription.");
    if(old?.status==="suspended"&&!["manual-reactivate","manual-payment"].includes(action))throw fail(409,"Reactivate or record a renewal before changing these terms.");
    const immediate=["manual-complimentary","manual-change-now"].includes(action);
    const planId=immediate||action==="manual-assign"?body.planId:old?.nextPlanId||old?.planId;
    const plan=await (async()=>{
      if(!immediate&&!["manual-assign","manual-payment"].includes(action))return null;
      assertPlanId(planId);
      const [config,saved]=await tx.getAll(db.doc("manualSubscriptionPlans/"+planId),db.doc("systemBillingPlans/"+planId));
      return planRecord(planId,config.data(),saved.data());
    })();
    let patch, event={action,restaurantId,note:memo,createdAt:stamp()};
    if(immediate){
      const grant=action==="manual-complimentary";
      if(body.confirmed!==true)throw fail(400,"Confirm the selected plan and restaurant.");
      if(v.data().status==="suspended")throw fail(409,"Review the restaurant suspension before changing its plan.");
      if(grant&&old&&!["pending","expired"].includes(statusOf(old,now)))throw fail(409,"Use Change plan now for current coverage. Paid and scheduled terms are preserved.");
      if(!grant&&statusOf(old,now)!=="active")throw fail(409,"Change plan now requires current manual coverage.");
      const tables=await tx.get(venue.collection("tables").where("active","==",true));
      if(plan.qrLimit!==null&&tables.size>plan.qrLimit)throw fail(409,"This plan allows "+plan.qrLimit+" tables. You have "+tables.size+" active tables. Choose a larger plan or deactivate excess tables.");
      event.previousPlanId=old?.planId||null;
      event.previousRenewal=old?.renewsOn||null;
      event.previousQueuedPlan=old?.nextPlanId||null;
      patch={planId:plan.id,planName:plan.name,qrLimit:plan.qrLimit,nextPlanId:null,nextPlanName:null};
      if(grant){
        const anchorDay=Number(today.slice(-2)),renewsOn=nextMonth(today,anchorDay);
        patch={...copyPlan(plan),...patch,status:"active",paymentStatus:"complimentary",graceDays:0,
          totalAmountPaise:0,baseAmount:0,coverageStarts:today,startOn:today,anchorDay,renewsOn,
          currentPeriodStart:admin.Timestamp.fromMillis(dayMs(today)),currentPeriodEnd:admin.Timestamp.fromMillis(dayMs(renewsOn))};
      }
    }else if(action==="manual-assign"){
      if(old&&old.status!=="pending"){
        patch={nextPlanId:plan.id,nextPlanName:plan.name};
      }else{
        if(!Number.isFinite(dayMs(body.startOn)))throw fail(400,"Select a valid subscription start date.");
        patch={...copyPlan(plan),status:"pending",startOn:body.startOn,nextPlanId:null,nextPlanName:null};
      }
    }else if(action==="manual-payment"){
      if(body.amountPaise!==plan.amountPaise)throw fail(409,"Recorded amount must exactly match the selected plan.");
      const priorEnd=Number.isFinite(dayMs(old.renewsOn))?old.renewsOn:null;
      const changing=old.nextPlanId&&old.nextPlanId!==old.planId;
      if(changing&&priorEnd&&priorEnd>today)throw fail(409,"A queued plan change starts at the current renewal date. Record that plan's payment on or after that date.");
      if(!old.renewsOn&&old.startOn<today&&dayMs(today)-dayMs(old.startOn)>31*DAY)throw fail(409,"Set a current subscription start date before recording the first payment.");
      const periodStart=priorEnd?(priorEnd>=today?priorEnd:today):old.startOn;
      const continuous=priorEnd&&priorEnd>=today&&!changing;
      const anchor=continuous&&old.anchorDay?old.anchorDay:Number(periodStart.slice(-2)),renewsOn=nextCycle(periodStart,anchor,plan);
      const paidCoverageStarts=continuous?old.coverageStarts:periodStart;
      // Check capacity against the registered QR tables rather than disabling existing printed IDs.
      const active=await tx.get(venue.collection("tables").where("active","==",true));
      if(plan.qrLimit!==null&&active.size>plan.qrLimit)throw fail(409,"Deactivate excess QR tables before downgrading; registered QR identities are kept.");
      patch={...copyPlan(plan),status:old.status==="suspended"?"suspended":"active",paymentStatus:"paid",coverageStarts:paidCoverageStarts,
        startOn:old.startOn||periodStart,anchorDay:anchor,renewsOn,nextPlanId:null,nextPlanName:null,
        currentPeriodStart:admin.Timestamp.fromMillis(dayMs(periodStart)),currentPeriodEnd:admin.Timestamp.fromMillis(dayMs(renewsOn)),
        lastPaidAt:admin.Timestamp.fromMillis(dayMs(payment.paidOn))};
      tx.create(payment.ref,{billingMode:"manual",restaurantId,planId:plan.id,planName:plan.name,currency:"INR",status:"paid",
        totalAmountPaise:plan.amountPaise,baseAmountPaise:plan.amountPaise,paidOn:payment.paidOn,paidAt:patch.lastPaidAt,
        paymentId:payment.ref.id,periodStart,renewsOn,createdAt:stamp()});
      event={...event,reference:payment.reference,method:payment.method,paidOn:payment.paidOn,amountPaise:plan.amountPaise,paymentId:payment.ref.id};
    }else if(action==="manual-extend"){
      const end=dayMs(body.renewsOn), current=dayMs(old.renewsOn);
      if(old.status!=="active"||!Number.isFinite(end)||!Number.isFinite(current)||end<=current||end<=now||end>now+366*DAY)
        throw fail(400,"Select a later expiry date within one year. This does not record a payment.");
      patch={renewsOn:body.renewsOn,currentPeriodEnd:admin.Timestamp.fromMillis(end),anchorDay:Number(body.renewsOn.slice(-2))};
    }else if(action==="manual-suspend"){
      if(old.status!=="active")throw fail(409,"Only an active or expired manual subscription can be suspended.");
      patch={status:"suspended"};
    }else if(action==="manual-reactivate"){
      const end=dayMs(old.renewsOn);
      if(old.status!=="suspended"||!Number.isFinite(end)||end+old.graceDays*DAY<=now)throw fail(409,"Record a new payment before restoring expired coverage.");
      patch={status:"active"};
    }else throw fail(400,"Unknown manual billing action.");
    const next={...(old||{}),...patch,billingMode:"manual",restaurantId,revision:revision(old)+1};
    tx.set(sub,{...next,createdAt:old?.createdAt||stamp(),updatedAt:stamp()});
    tx.update(venue,venueState(next));
    tx.create(operation,{...event,planId:next.planId,planName:next.planName,startOn:next.startOn??null,renewsOn:next.renewsOn??null,status:next.status});
    tx.create(audit,{action,restaurantId,restaurantName:v.data().name||"",planId:next.planId,planName:next.planName,
      newStatus:next.status,adminEmail:token.email,createdAt:stamp()});
    return {status:statusOf(next,now),revision:next.revision,...(payment?{paymentId:payment.ref.id}:{})};
  });
}
module.exports={sandboxBillingEnabled,actions,handleManual,manualCatalog,statusOf,renewalQueue,dayMs,nextMonth};
