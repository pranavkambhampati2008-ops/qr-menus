"use strict";
const crypto=require("node:crypto");
const admin=require("./firebase-admin");
const {ADMIN_EMAIL}=require("./admin-auth");
const {renewalQueue}=require("./manual-subscriptions");
const DAILY_APP="renewalDigestRuns",IST=19800000;
const dayKey=now=>new Date(now+IST).toISOString().slice(0,10);
function cronCredentials(env,header){
  if(env.TABLEREACH_RENEWAL_EMAIL!=="enabled"||env.QR_DEPLOYMENT_MODE!=="production"||env.VERCEL_ENV!=="production")return 404;
  const secret=env.CRON_SECRET;
  if(typeof secret!=="string"||secret.length<24||!env.RESEND_API_KEY||!env.BILL_EMAIL_FROM)return 503;
  if(typeof header!=="string"||header.length>256)return 401;
  const expected=Buffer.from("Bearer "+secret),actual=Buffer.from(header);
  return expected.length===actual.length&&crypto.timingSafeEqual(expected,actual)?200:401;
}
function summaryCredentials(env,header){
  if(env.TABLEREACH_RENEWAL_EMAIL!=="google-pull"||env.QR_DEPLOYMENT_MODE!=="production"||env.VERCEL_ENV!=="production")return 404;
  const secret=env.RENEWAL_SUMMARY_SECRET;
  if(typeof secret!=="string"||!/^([a-f0-9]{64})$/i.test(secret))return 503;
  if(typeof header!=="string"||header.length>256)return 401;
  const expected=Buffer.from("Bearer "+secret),actual=Buffer.from(header);
  return expected.length===actual.length&&crypto.timingSafeEqual(expected,actual)?200:401;
}
async function readOwnerSummary(db,now=Date.now()){
  const [subs,venues]=await Promise.all([db.collection("subscriptions").where("billingMode","==","manual").get(),
    db.collection("restaurants").get()]);
  const queue=renewalQueue(subs.docs.map(doc=>({id:doc.id,...doc.data()})),new Map(venues.docs.map(doc=>[doc.id,doc.data()])),now);
  return {date:dayKey(now),upcoming:queue.filter(n=>n.kind==="upcoming").length,overdue:queue.filter(n=>n.kind==="overdue").length};
}
async function sendOwnerEmail({date,counts,env,fetcher=fetch}){
  const response=await fetcher("https://api.resend.com/emails",{
    method:"POST",signal:AbortSignal.timeout(8000),
    headers:{Authorization:"Bearer "+env.RESEND_API_KEY,"Content-Type":"application/json","Idempotency-Key":"tablereach-renewals-"+date},
    body:JSON.stringify({
      from:env.BILL_EMAIL_FROM,to:[ADMIN_EMAIL],subject:"TableReach renewal reminders · "+date,
      text:"Upcoming renewals (within 7 days): "+counts.upcoming+"\nOverdue renewals: "+counts.overdue+
        "\n\nSign in to the existing TableReach Super Admin Portal to review the private renewal list."
    })
  });
  const body=await response.json().catch(()=>({}));
  if(!response.ok||typeof body.id!=="string"||!body.id)throw new Error("Owner reminder provider did not confirm acceptance.");
}
async function runOwnerDigest(db,{now=Date.now(),env=process.env,send=sendOwnerEmail}={}){
  const date=dayKey(now),ref=db.doc(DAILY_APP+"/"+date),startedAt=admin.Timestamp.fromMillis(now),claimId=crypto.randomUUID();
  const already=await ref.get();
  if(["sent","empty"].includes(already.data()?.status))return {status:already.data().status,alreadyHandled:true};
  let computed;
  if(!already.exists){
    const {upcoming,overdue}=await readOwnerSummary(db,now);
    computed={upcoming,overdue};
  }
  const claim=await db.runTransaction(async tx=>{
    const old=(await tx.get(ref)).data();
    if(["sent","empty"].includes(old?.status))return {status:old.status};
    if(old?.status==="sending"&&old.startedAt?.toMillis?.()>now-60000)return {status:"sending"};
    const counts=old?.counts||computed;
    if(!counts)return {status:"unknown"};
    if(!counts.upcoming&&!counts.overdue){
      tx.set(ref,{status:"empty",counts,startedAt});return {status:"empty"};
    }
    tx.set(ref,{status:"sending",counts,startedAt,claimId});return {status:"claimed",counts};
  });
  if(claim.status!=="claimed")return {status:claim.status,alreadyHandled:true};
  async function mark(patch){
    await db.runTransaction(async tx=>{
      if((await tx.get(ref)).data()?.claimId===claimId)tx.update(ref,patch);
    });
  }
  try{
    await send({date,counts:claim.counts,env});
    await mark({status:"sent",sentAt:admin.FieldValue.serverTimestamp()});
    return {status:"sent"};
  }catch {
    // Retries during this IST day reuse the exact same provider key and counts.
    await mark({status:"retryable",lastAttemptAt:admin.FieldValue.serverTimestamp()});
    return {status:"retryable"};
  }
}
module.exports={cronCredentials,summaryCredentials,readOwnerSummary,runOwnerDigest,sendOwnerEmail};
