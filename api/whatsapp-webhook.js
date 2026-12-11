"use strict";
const crypto=require("node:crypto");
const admin=require("firebase-admin");
const {store}=require("../lib/subscriptions");
module.exports.config={api:{bodyParser:false}};

async function rawBody(req){
 const chunks=[];
 for await(const chunk of req)chunks.push(Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk));
 return Buffer.concat(chunks);
}
function json(res,status,body){
 res.status(status).setHeader("Content-Type","application/json");
 res.setHeader("Cache-Control","no-store");
 res.end(JSON.stringify(body));
}
function queryValue(req,key){
 const value=req.query?.[key];
 if(value!==undefined)return Array.isArray(value)?value[0]:String(value);
 const params=new URLSearchParams(String(req.url||"").split("?")[1]||"");
 return params.get(key);
}
function statusRank(status){
 return ({pending:0,sending:0,delivery_unknown:0,sent:1,failed:2,delivered:3,read:4})[status]??-1;
}
async function applyStatus(db,status){
 const messageId=String(status.id||"");
 const incoming=String(status.status||"").toLowerCase();
 if(!messageId||!["sent","delivered","read","failed"].includes(incoming))return;
 const matches=await db.collection("invoiceDeliveryOutbox").where("whatsapp.providerId","==",messageId).limit(1).get();
 if(matches.empty)return;
 const outboxRef=matches.docs[0].ref,invoiceId=matches.docs[0].id,invoiceRef=db.collection("invoices").doc(invoiceId);
 const unix=Number(status.timestamp),providerTimestamp=Number.isFinite(unix)&&unix>0?admin.firestore.Timestamp.fromMillis(unix*1000):null;
 const providerError=Array.isArray(status.errors)&&status.errors.length
  ?String(status.errors[0].title||status.errors[0].message||"WhatsApp delivery failed").slice(0,500):null;
 await db.runTransaction(async tx=>{
  const [outboxSnap,invoiceSnap]=await Promise.all([tx.get(outboxRef),tx.get(invoiceRef)]);
  if(!outboxSnap.exists)return;
  const current=outboxSnap.data().whatsapp||{};
  if(statusRank(incoming)<statusRank(current.status))return;
  const now=admin.firestore.FieldValue.serverTimestamp();
  tx.update(outboxRef,{
   "whatsapp.status":incoming,
   "whatsapp.providerStatus":incoming,
   "whatsapp.providerTimestamp":providerTimestamp,
   "whatsapp.error":providerError,
   "whatsapp.updatedAt":now,
   updatedAt:now
  });
  if(invoiceSnap.exists)tx.update(invoiceRef,{
   deliveryWhatsAppStatus:incoming,
   deliveryUpdatedAt:now,
   ...(providerError?{deliveryWhatsAppError:providerError}:{})
  });
 });
}
module.exports=async(req,res)=>{
 if(req.method==="GET"){
  const mode=queryValue(req,"hub.mode"),token=queryValue(req,"hub.verify_token"),challenge=queryValue(req,"hub.challenge");
  if(mode==="subscribe"&&process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN&&token===process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN&&challenge){
   res.status(200).setHeader("Content-Type","text/plain");res.end(challenge);return;
  }
  return res.status(403).end("Webhook verification failed.");
 }
 if(req.method!=="POST")return json(res,405,{error:"Method not allowed"});
 try{
  const raw=await rawBody(req),secret=process.env.WHATSAPP_APP_SECRET,signature=req.headers?.["x-hub-signature-256"];
  if(!secret||typeof signature!=="string"||!/^sha256=[a-f0-9]{64}$/i.test(signature))return json(res,401,{error:"Invalid webhook signature."});
  const expected="sha256="+crypto.createHmac("sha256",secret).update(raw).digest("hex");
  const supplied=Buffer.from(signature.toLowerCase()),wanted=Buffer.from(expected);
  if(supplied.length!==wanted.length||!crypto.timingSafeEqual(supplied,wanted))return json(res,401,{error:"Invalid webhook signature."});
  const payload=JSON.parse(raw.toString("utf8"));
  const statuses=[];
  for(const entry of payload.entry||[])for(const change of entry.changes||[])for(const status of change.value?.statuses||[])statuses.push(status);
  if(statuses.length){
   const db=store();
   for(const status of statuses)await applyStatus(db,status);
  }
  return json(res,200,{received:true,processed:statuses.length});
 }catch(error){
  console.error("whatsapp_status_webhook_failed",error);
  return json(res,400,{error:"Could not process WhatsApp webhook."});
 }
};
