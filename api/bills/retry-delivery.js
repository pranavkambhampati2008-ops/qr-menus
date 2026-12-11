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
 if(req.method!=="POST")return json(res,405,{error:"Method not allowed"});
 try{
  const match=/^Bearer (.+)$/.exec(req.headers?.authorization||"");
  if(!match)return json(res,401,{error:"Staff sign-in is required."});
  const db=database(),user=await admin.getAuth().verifyIdToken(match[1],true);
  if(user.staff!==true||typeof user.restaurantId!=="string")return json(res,403,{error:"This account cannot retry invoice delivery."});
  const membership=await db.doc("restaurants/"+user.restaurantId+"/members/"+user.uid).get();
  if(!membership.exists||!["staff","manager"].includes(membership.data().role))return json(res,403,{error:"Your restaurant team access has been removed or is inactive."});
  const invoiceId=req.body?.invoiceId;
  if(typeof invoiceId!=="string"||!/^[A-Za-z0-9_-]{1,80}$/.test(invoiceId))return json(res,400,{error:"Invalid invoice."});
  const invoice=await db.collection("invoices").doc(invoiceId).get();
  if(!invoice.exists||invoice.data().restaurantId!==user.restaurantId)return json(res,404,{error:"Invoice not found."});
  const delivery=await dispatchInvoice(db,invoiceId);
  return json(res,200,{success:true,delivery});
 }catch(error){
  if(["auth/argument-error","auth/id-token-expired","auth/invalid-id-token"].includes(error.code))return json(res,401,{error:"Staff session expired. Sign in again."});
  console.error("invoice_delivery_retry_failed",error);return json(res,500,{error:"Could not retry invoice delivery."});
 }
};
