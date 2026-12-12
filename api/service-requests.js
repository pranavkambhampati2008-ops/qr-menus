const crypto = require("node:crypto");
const admin = require("../lib/firebase-admin");
const { buildBill } = require("../lib/billing");
const { acceptsGuests } = require("../lib/pilot-access");
const { protectGuest, logFailure } = require("../lib/guest-controls");
function db() {
  if (!admin.getApps().length) {
    if (process.env.FIRESTORE_EMULATOR_HOST) {
      admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || "demo-qr-menus-rules" });
    } else {
      const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
      if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT is not configured");
      admin.initializeApp({ credential: admin.cert(JSON.parse(raw)) });
    }
  }
  return admin.getFirestore();
}
function json(res,status,body){res.status(status).setHeader("Content-Type","application/json");res.setHeader("Cache-Control","no-store");res.end(JSON.stringify(body));}
function safeId(v){return typeof v==="string"&&/^[A-Za-z0-9_-]{1,40}$/.test(v);}
function digest(v){return crypto.createHash("sha256").update(v).digest("hex");}
const uncertainBillCommit = error => [4,6,10,14,"deadline-exceeded","already-exists","aborted","unavailable"].includes(error?.code);
async function confirmedBill(store, restaurantRef, tableRef, sessionRef, billRef, restaurantId, tableId, sessionId) {
 const [venue,table,visit,stored]=await store.getAll(restaurantRef,tableRef,sessionRef,billRef);
 const s=visit.data(),b=stored.data();
 if(!acceptsGuests(venue.data())||table.data()?.active!==true||
    s?.sessionId!==sessionId||s.status!=="bill_requested"||s.billId!==billRef.id||
    b?.restaurantId!==restaurantId||b.tableId!==tableId||b.tableSessionId!==sessionId||
    b.status!=="outstanding"||!Number.isSafeInteger(b.total)||b.total<1)return null;
 return {duplicate:true,billTotal:b.total};
}
module.exports=async(req,res)=>{
 if(req.method!=="POST")return json(res,405,{error:"Method not allowed"});
 try{
  const {restaurantId,tableId,type,idempotencyKey,customerPhone,whatsappConsent}=req.body||{};
  if(!safeId(restaurantId)||!safeId(tableId)||!["waiter","water","bill"].includes(type))
   return json(res,400,{error:"Invalid table or service request."});
  const consent=type==="bill"&&whatsappConsent===true;
  const phone=consent&&typeof customerPhone==="string"?customerPhone.replace(/[\s().-]/g,""):null;
  if(consent&&(!phone||!/^\+[1-9]\d{7,14}$/.test(phone)))
   return json(res,400,{error:"Enter a valid international WhatsApp number, or request the bill without WhatsApp."});
  if(typeof idempotencyKey!=="string"||!/^[A-Za-z0-9_-]{16,100}$/.test(idempotencyKey))
   return json(res,400,{error:"Refresh the menu and try again."});
  const store=db();
  if(!await protectGuest(store,req,res,json,"service",restaurantId,tableId))return;
  const restaurantRef=store.collection("restaurants").doc(restaurantId);
  const tableRef=restaurantRef.collection("tables").doc(tableId);
  const sessionRef=restaurantRef.collection("tableSessions").doc(tableId);
  const [restaurant,table,session]=await Promise.all([restaurantRef.get(),tableRef.get(),sessionRef.get()]);
  if(!acceptsGuests(restaurant.data())||!table.exists||table.data().active!==true)
   return json(res,404,{error:"This restaurant table is unavailable."});
  if(!session.exists||!session.data().sessionId||session.data().status==="closed")
   return json(res,409,{error:"Place an order before requesting table service."});
  const sessionId=session.data().sessionId;
  if(session.data().status==="bill_requested"&&type==="bill"){
   const existingBillId=digest(restaurantId+"|"+sessionId+"|final-bill");
   const existingBill=await store.collection("bills").doc(existingBillId).get();
   if(existingBill.exists)return json(res,200,{sessionId,type,billId:existingBillId,billTotal:existingBill.data().total,alreadyRequested:true});
  }
  if(session.data().status!=="open"&&type!=="bill")
   return json(res,409,{error:"The bill has already been requested. Please ask staff for help."});
  const requestId=digest(restaurantId+"|"+sessionId+"|"+type+"|"+idempotencyKey);
  const requestRef=store.collection("serviceRequests").doc(requestId);
  const existing=await requestRef.get();
  if(existing.exists)return json(res,200,{requestId,sessionId,type,alreadyRequested:true,billTotal:existing.data().billTotal||null,billId:existing.data().billId||null});
  let billTotal=null,billId=null,duplicate=false;
  if(type==="bill"){
   billId=digest(restaurantId+"|"+sessionId+"|final-bill");
   const billRef=store.collection("bills").doc(billId);
   let outcome;
   try {
    outcome=await store.runTransaction(async tx=>{
    const [freshRestaurant,freshTable,fresh,priorRequest,priorBill]=await tx.getAll(restaurantRef,tableRef,sessionRef,requestRef,billRef);
    if(!acceptsGuests(freshRestaurant.data())||freshTable.data()?.active!==true)throw new Error("TABLE_UNAVAILABLE");
    if(fresh.data()?.sessionId!==sessionId)throw new Error("BILL_ALREADY_REQUESTED");
    if (priorRequest.exists) return { duplicate: true, billTotal: priorRequest.data().billTotal };
    if (fresh.data()?.sessionId===sessionId && fresh.data()?.status==="bill_requested" && priorBill.exists) {
      return { duplicate: true, billTotal: priorBill.data().total };
    }
    if(fresh.data().status!=="open")throw new Error("BILL_ALREADY_REQUESTED");
    const orderQuery=store.collection("orders").where("tableSessionId","==",sessionId);
    const orderSnapshot=await tx.get(orderQuery);
    const orders=orderSnapshot.docs.map(d=>({id:d.id,...d.data()}));
    const bill=buildBill(orders,restaurantId);
    if(!bill.orderCount)throw new Error("NO_UNPAID_ORDERS");
    const billTotal=bill.total;
    const timestamp=admin.FieldValue.serverTimestamp();
    tx.create(billRef,{restaurantId,tableId,tableSessionId:sessionId,currency:"INR",status:"outstanding",orderCount:bill.orderCount,subtotal:bill.subtotal,total:bill.total,customerPhone:phone,whatsappConsent:consent,whatsappConsentAt:consent?timestamp:null,createdAt:timestamp});
    for(const order of bill.orders){
     tx.create(billRef.collection("orders").doc(order.orderId),{...order,createdAt:timestamp});
    }
    tx.update(sessionRef,{status:"bill_requested",billId,billRequestedAt:timestamp,billTotal,customerPhone:phone,whatsappConsent:consent,updatedAt:timestamp});
    tx.create(requestRef,{restaurantId,tableId,tableSessionId:sessionId,type,status:"open",billId,billTotal,orderCount:bill.orderCount,createdAt:timestamp});
    return { duplicate: false, billTotal };
    });
   } catch(error) {
    if(!uncertainBillCommit(error))throw error;
    // A concurrent request or lost acknowledgment can follow a successful
    // commit. Confirm the canonical bill before answering a retry, never write a second bill.
    outcome=await confirmedBill(store,restaurantRef,tableRef,sessionRef,billRef,restaurantId,tableId,sessionId).catch(()=>null);
    if(!outcome)throw Object.assign(new Error("BILL_TEMPORARILY_UNVERIFIED"),{code:error.code});
   }
   ({duplicate,billTotal}=outcome);
  }else{
   duplicate=await store.runTransaction(async tx=>{
    const [freshRestaurant,freshTable,fresh,priorRequest]=await Promise.all([
      tx.get(restaurantRef),tx.get(tableRef),tx.get(sessionRef),tx.get(requestRef)]);
    if(!acceptsGuests(freshRestaurant.data())||freshTable.data()?.active!==true)throw new Error("TABLE_UNAVAILABLE");
    if(!fresh.exists||fresh.data().sessionId!==sessionId||fresh.data().status!=="open")throw new Error("BILL_ALREADY_REQUESTED");
    if (priorRequest.exists) return true;
    tx.create(requestRef,{restaurantId,tableId,tableSessionId:sessionId,type,status:"open",createdAt:admin.FieldValue.serverTimestamp()});
    return false;
   });
  }
  return json(res,duplicate?200:201,{requestId,sessionId,type,billTotal,billId,alreadyRequested:duplicate});
 }catch(error){
  if(error.message==="BILL_TEMPORARILY_UNVERIFIED"){
   logFailure("bill_confirmation_unavailable",error);
   return json(res,503,{error:"The bill could not be confirmed. Try the same request again or ask staff for help."});
  }
  if(error.message==="BILL_ALREADY_REQUESTED")return json(res,409,{error:"A bill has already been requested for this table."});
  if(error.message==="TABLE_UNAVAILABLE")return json(res,404,{error:"This restaurant table is unavailable."});
  if(error.message==="NO_UNPAID_ORDERS")return json(res,409,{error:"There are no unpaid orders in this table visit."});
  if(error.message==="This table visit is too large for one bill. Ask staff to review it."||error.message==="An order has no valid item snapshot."||error.message==="An order contains an invalid item snapshot."||error.message==="An order total does not match its item snapshot."||error.message==="The consolidated bill total is outside the permitted range.")return json(res,409,{error:error.message});
  logFailure("service_request_failed",error);return json(res,500,{error:"We could not send the request. Please ask staff for help."});
 }
};
