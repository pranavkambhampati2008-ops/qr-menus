"use strict";
const crypto=require("node:crypto");
const {sendEmail,buildInvoicePdf}=require("./invoice-delivery");
const DAY=86400000,IST=19800000;
function authorized(env,header){
 if(env.VERCEL_ENV!=="production"||env.QR_DEPLOYMENT_MODE!=="production"||!env.CRON_SECRET||env.CRON_SECRET.length<24||typeof header!=="string")return false;
 const a=Buffer.from(header),b=Buffer.from("Bearer "+env.CRON_SECRET);
 return a.length===b.length&&crypto.timingSafeEqual(a,b);
}
function period(now){
 const end=Math.floor((now+IST)/DAY)*DAY-IST;
 return {day:new Date(end+IST-DAY).toISOString().slice(0,10),start:new Date(end-DAY),end:new Date(end)};
}
function summary(id,day,rows){
 let gross=0,net=0;
 const items=rows.map(i=>{
  const paid=Math.round(i.total*100),base=Math.round(i.subtotal*100);
  if(i.restaurantId!==id||i.paymentStatus!=="paid"||i.currency!=="INR"||!Number.isSafeInteger(paid)||!Number.isSafeInteger(base)||paid<base||base<1)throw Error("Invalid settlement");
  gross+=paid;net+=base;
  return {name:i.invoiceNumber+" / "+i.tableId,unitPrice:i.subtotal,lineTotal:i.total};
 });
 if(!rows.length||!Number.isSafeInteger(gross))throw Error("Invalid statement");
 return {statement:true,day,invoiceNumber:"Daily-"+day,invoiceId:"daily-"+id+"-"+day,count:rows.length,
  restaurantName:rows.at(-1).restaurantName,orders:[{items}],showWatermark:rows.at(-1).showWatermark!==false,
  subtotal:net/100,total:gross/100,charges:gross===net?[]:[{name:"All bill charges",kind:"aggregate",amountPaise:gross-net}]};
}
async function run(db,now=Date.now(),send=sendEmail){
 const {day,start,end}=period(now);
 const snap=await db.collection("invoices").where("settledAt",">=",start).where("settledAt","<",end).get();
 const groups=new Map();
 for(const doc of snap.docs){
  const i=doc.data();
  if(i.paymentStatus!=="paid"||i.currency!=="INR"||!i.restaurantId)continue;
  if(!groups.has(i.restaurantId))groups.set(i.restaurantId,[]);
  groups.get(i.restaurantId).push(doc);
 }
 const result={day,sent:0,failed:0,skipped:0};
 for(const [id,docs] of groups){
  const venue=db.collection("restaurants").doc(id),ref=venue.collection("dailyStatements").doc(day);
  const restaurant=(await venue.get()).data(),to=restaurant?.email?.trim().toLowerCase();
  const rows=docs.map(d=>d.data());
  const safe=restaurant?.ownerVerifiedAt&&typeof to==="string"&&/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to)&&
   rows.every(i=>i.restaurantEmail?.trim().toLowerCase()===to);
  const reserved=await db.runTransaction(async tx=>{
   const prior=(await tx.get(ref)).data();
   if(prior)return false;
   tx.create(ref,{status:"sending",createdAt:new Date(now),count:rows.length});return true;
  });
  if(!reserved){result.skipped++;continue}
  let response={status:"destination_review"};
  if(safe){
   try{
    const invoice=summary(id,day,rows);
    response=await send({to,invoice,pdf:buildInvoicePdf(invoice)});
   }catch{response={status:"delivery_unknown"}}
  }
  const ok=response.status==="sent";
  await ref.update({status:response.status,providerId:response.providerId||null,updatedAt:new Date()});
  result[ok?"sent":"failed"]++;
  for(let index=0;index<docs.length;index+=200){
   const batch=db.batch();
   for(const doc of docs.slice(index,index+200)){
    if(doc.data().deliveryEmailStatus!=="daily_pending")continue;
    const status=ok?"daily_sent":"daily_failed";
    batch.update(doc.ref,{deliveryEmailStatus:status,statementDay:day});
    batch.set(db.collection("invoiceDeliveryOutbox").doc(doc.id),{email:{status,statementDay:day}},{merge:true});
   }
   await batch.commit();
  }
  if(groups.size>1)await new Promise(resolve=>setTimeout(resolve,550));
 }
 return result;
}
module.exports={authorized,period,summary,run};
