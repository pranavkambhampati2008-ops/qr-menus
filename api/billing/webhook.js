"use strict";
const crypto=require("node:crypto");
const admin=require("firebase-admin");
const {store,send}=require("../../lib/subscriptions");
module.exports.config={api:{bodyParser:false}};
async function rawBody(req){const chunks=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));return Buffer.concat(chunks);}
module.exports=async(req,res)=>{
 if(req.method!=="POST")return send(res,405,{error:"Method not allowed"});
 try{
  const raw=await rawBody(req),secret=process.env.RAZORPAY_WEBHOOK_SECRET,signature=req.headers["x-razorpay-signature"];
  if(!secret||!signature)return send(res,503,{error:"Webhook verification is not configured."});
  const expected=crypto.createHmac("sha256",secret).update(raw).digest("hex"),a=Buffer.from(expected),b=Buffer.from(String(signature));
  if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return send(res,400,{error:"Invalid webhook signature."});
  const event=JSON.parse(raw.toString("utf8")),eventId=event.id;
  const entity=event.payload?.subscription?.entity,payment=event.payload?.payment?.entity;
  if(!eventId||!entity?.id)return send(res,400,{error:"Malformed subscription event."});
  const db=store(),notes=entity.notes||{},restaurantId=notes.restaurantId;
  if(!restaurantId)return send(res,200,{received:true,ignored:true});
  const subRef=db.doc("subscriptions/"+restaurantId),restaurantRef=db.doc("restaurants/"+restaurantId),eventRef=db.doc("razorpayWebhookEvents/"+eventId);
  const subSnap=await subRef.get();if(!subSnap.exists||subSnap.data().razorpaySubscriptionId!==entity.id)return send(res,200,{received:true,ignored:true});
  const statusMap={"subscription.activated":"active","subscription.charged":"active","subscription.resumed":"active","subscription.pending":"past_due","subscription.halted":"suspended","subscription.cancelled":"suspended","subscription.paused":"suspended","subscription.completed":"suspended"};
  const nextStatus=statusMap[event.event];if(!nextStatus)return send(res,200,{received:true,ignored:true});
  await db.runTransaction(async tx=>{
   const [seen,current]=await Promise.all([tx.get(eventRef),tx.get(subRef)]);
   if(seen.exists)return;
   if(!current.exists||current.data().razorpaySubscriptionId!==entity.id){tx.create(eventRef,{ignored:true,createdAt:admin.firestore.FieldValue.serverTimestamp()});return;}
   const periodStart=entity.current_start?new Date(entity.current_start*1000):null,periodEnd=entity.current_end?new Date(entity.current_end*1000):null;
   const patch={status:nextStatus,razorpayStatus:entity.status||null,updatedAt:admin.firestore.FieldValue.serverTimestamp(),lastWebhookEvent:event.event};
   if(periodStart)patch.currentPeriodStart=periodStart;if(periodEnd)patch.currentPeriodEnd=periodEnd;
   if(payment?.id)patch.lastPaymentId=payment.id;
   tx.set(subRef,patch,{merge:true});
   tx.set(restaurantRef,{subscriptionStatus:nextStatus,planId:current.data().planId,subscriptionUpdatedAt:admin.firestore.FieldValue.serverTimestamp()},{merge:true});
   tx.create(eventRef,{event:event.event,subscriptionId:entity.id,receivedAt:admin.firestore.FieldValue.serverTimestamp()});
   if(event.event==="subscription.charged"&&payment?.id){
    const invoiceRef=db.doc("subscriptionInvoices/"+eventId),amountPaise=Number(payment.amount||current.data().totalAmountPaise||0),gstRate=Number(current.data().gstRate||18),basePaise=Math.round(amountPaise/(1+gstRate/100)),gstPaise=amountPaise-basePaise;
    tx.create(invoiceRef,{restaurantId,subscriptionId:entity.id,paymentId:payment.id,planId:current.data().planId,planName:current.data().planName,currency:"INR",baseAmountPaise:basePaise,gstRate,gstAmountPaise:gstPaise,totalAmountPaise:amountPaise,status:"paid",createdAt:admin.firestore.FieldValue.serverTimestamp()});
   }
  });
  return send(res,200,{received:true});
 }catch(e){console.error("razorpay_subscription_webhook_failed",e.message);return send(res,500,{error:"Webhook processing failed."});}
};
