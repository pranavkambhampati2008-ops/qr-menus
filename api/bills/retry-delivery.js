"use strict";
const admin = require("../../lib/firebase-admin");
const { dispatchInvoice } = require("../../lib/invoice-delivery");
function database() {
  if (!admin.getApps().length) {
    if (process.env.FIRESTORE_EMULATOR_HOST) admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || "demo-qr-menus-rules" });
    else {
      if (!process.env.FIREBASE_SERVICE_ACCOUNT) throw new Error("FIREBASE_SERVICE_ACCOUNT is not configured");
      admin.initializeApp({ credential: admin.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
    }
  }
  return admin.getFirestore();
}
function json(res,status,body){res.status(status).setHeader("Content-Type","application/json");res.setHeader("Cache-Control","no-store");res.end(JSON.stringify(body));}
module.exports=async(req,res)=>{
 if(req.method==="GET"){
  const daily=require("../../lib/daily-statement");
  if(!daily.authorized(process.env,req.headers?.authorization))return json(res,401,{error:"Scheduler access required."});
  try{
   const result=await daily.run(database());
   return json(res,result.failed?503:200,result);
  }catch{return json(res,503,{error:"Statement run failed."})}
 }
 if(req.method!=="POST")return json(res,405,{error:"Method not allowed"});
 try{
  const match=/^Bearer (.+)$/.exec(req.headers?.authorization||"");
  if(!match)return json(res,401,{error:"Staff sign-in is required."});
  const db=database(),user=await admin.getAuth().verifyIdToken(match[1],true);
  const restaurantId=req.body?.restaurantId||user.restaurantId;
  if(typeof restaurantId!=="string"||!/^[A-Za-z0-9_-]{1,80}$/.test(restaurantId))return json(res,403,{error:"Restaurant access required."});
  const membership=(await db.doc("restaurants/"+restaurantId+"/members/"+user.uid).get()).data();
  const {memberSessionCurrent}=require("../../lib/pilot-access");
  const staff=user.staff===true&&user.restaurantId===restaurantId&&["staff","manager"].includes(membership?.role);
  const management=["owner","manager"].includes(membership?.role);
  if(!memberSessionCurrent(membership,user)||(!staff&&!management))return json(res,403,{error:"Current restaurant access required."});
  if(req.body?.action==="recent"){
    const query=db.collection("invoices").where("restaurantId","==",restaurantId);
    let snap;
    try{snap=await query.orderBy("settledAt","desc").limit(20).get();}
    catch(err){
      if(err.code!==9&&err.code!=="failed-precondition")throw err;
      snap=await query.limit(50).get();
    }
    const rows=[];
    for(const doc of snap.docs){
      const i=doc.data();
      if(i.restaurantId!==restaurantId||i.paymentStatus!=="paid")continue;
      const {invoiceNumber,restaurantName,tableId,total,subtotal,paymentMethod,paymentStatus,orders,
        deliveryEmailStatus,deliveryWhatsAppStatus,whatsappConsent}=i;
      rows.push({id:doc.id,showWatermark:i.showWatermark!==false,charges:i.charges||[],invoiceNumber,restaurantName,tableId,total,subtotal,paymentMethod,paymentStatus,orders,
       deliveryEmailStatus,deliveryWhatsAppStatus,whatsappConsent,settledMs:i.settledAt?.toMillis?.()||0,
       restaurantEmail:management?i.restaurantEmail:undefined,customerPhone:whatsappConsent===true?i.customerPhone:undefined});
    }
    return json(res,200,{rows:rows.sort((a,b)=>b.settledMs-a.settledMs).slice(0,20)});
  }
  const channel=req.body?.channel;
  if(channel!==undefined&&!["email","whatsapp"].includes(channel))return json(res,400,{error:"Select email or WhatsApp."});
  const invoiceId=req.body?.invoiceId;
  if(typeof invoiceId!=="string"||!/^[A-Za-z0-9_-]{1,80}$/.test(invoiceId))return json(res,400,{error:"Invalid invoice."});
  const invoice=await db.collection("invoices").doc(invoiceId).get();
  if(!invoice.exists||invoice.data().restaurantId!==restaurantId||invoice.data().paymentStatus!=="paid")return json(res,404,{error:"Invoice not found."});
  if(req.body?.action==="receipt-link"){
    const bill=invoice.data();
    if(!bill.whatsappConsent||!/^\+[1-9]\d{7,14}$/.test(bill.customerPhone||""))return json(res,403,{error:"Customer consent and WhatsApp number required."});
    return json(res,200,{url:require("../../lib/receipt-link").linkFor(invoiceId)});
  }
  if(req.body?.action)return json(res,400,{error:"Unknown action."});
  const delivery=await dispatchInvoice(db,invoiceId,channel);
  return json(res,200,{success:true,delivery});
 }catch(error){
  if(["auth/argument-error","auth/id-token-expired","auth/invalid-id-token"].includes(error.code))return json(res,401,{error:"Staff session expired. Sign in again."});
  console.error("invoice_delivery_retry_failed",error);return json(res,500,{error:"Could not retry invoice delivery."});
 }
};
