const crypto = require("node:crypto");
const admin = require("firebase-admin");
function db() {
  if (!admin.apps.length) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT is not configured");
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
  }
  return admin.firestore();
}
function json(res,status,body){res.status(status).setHeader("Content-Type","application/json");res.setHeader("Cache-Control","no-store");res.end(JSON.stringify(body));}
function safeId(v){return typeof v==="string"&&/^[A-Za-z0-9_-]{1,40}$/.test(v);}
function digest(v){return crypto.createHash("sha256").update(v).digest("hex");}
module.exports=async(req,res)=>{
 if(req.method!=="POST")return json(res,405,{error:"Method not allowed"});
 try{
  const {restaurantId,tableId,type,idempotencyKey}=req.body||{};
  if(!safeId(restaurantId)||!safeId(tableId)||!["waiter","water","bill"].includes(type))
   return json(res,400,{error:"Invalid table or service request."});
  if(typeof idempotencyKey!=="string"||!/^[A-Za-z0-9_-]{16,100}$/.test(idempotencyKey))
   return json(res,400,{error:"Refresh the menu and try again."});
  const store=db(), restaurantRef=store.collection("restaurants").doc(restaurantId);
  const tableRef=restaurantRef.collection("tables").doc(tableId);
  const sessionRef=restaurantRef.collection("tableSessions").doc(tableId);
  const [restaurant,table,session]=await Promise.all([restaurantRef.get(),tableRef.get(),sessionRef.get()]);
  if(!restaurant.exists||restaurant.data().status!=="active"||!table.exists||table.data().active!==true)
   return json(res,404,{error:"This restaurant table is unavailable."});
  if(!session.exists||!session.data().sessionId||session.data().status==="closed")
   return json(res,409,{error:"Place an order before requesting table service."});
  const sessionId=session.data().sessionId;
  if(session.data().status!=="open"&&type!=="bill")
   return json(res,409,{error:"The bill has already been requested. Please ask staff for help."});
  const requestId=digest(restaurantId+"|"+sessionId+"|"+type+"|"+idempotencyKey);
  const requestRef=store.collection("serviceRequests").doc(requestId);
  const existing=await requestRef.get();
  if(existing.exists)return json(res,200,{requestId,sessionId,type,alreadyRequested:true,billTotal:existing.data().billTotal||null});
  let billTotal=null;
  if(type==="bill"){
   await store.runTransaction(async tx=>{
    const fresh=await tx.get(sessionRef);
    if(!fresh.exists||fresh.data().sessionId!==sessionId||fresh.data().status!=="open")throw new Error("BILL_ALREADY_REQUESTED");
    const orderQuery=store.collection("orders").where("tableSessionId","==",sessionId);
    const orders=await tx.get(orderQuery);
    const unpaid=orders.docs.filter(d=>d.data().restaurantId===restaurantId&&d.data().paymentStatus!=="paid"&&d.data().status!=="cancelled");
    if(!unpaid.length)throw new Error("NO_UNPAID_ORDERS");
    billTotal=unpaid.reduce((sum,d)=>sum+Number(d.data().total||0),0);
    tx.update(sessionRef,{status:"bill_requested",billRequestedAt:admin.firestore.FieldValue.serverTimestamp(),billTotal,updatedAt:admin.firestore.FieldValue.serverTimestamp()});
    tx.create(requestRef,{restaurantId,tableId,tableSessionId:sessionId,type,status:"open",billTotal,orderCount:unpaid.length,createdAt:admin.firestore.FieldValue.serverTimestamp()});
   });
  }else{
   await requestRef.create({restaurantId,tableId,tableSessionId:sessionId,type,status:"open",createdAt:admin.firestore.FieldValue.serverTimestamp()});
  }
  return json(res,201,{requestId,sessionId,type,billTotal});
 }catch(error){
  if(error.message==="BILL_ALREADY_REQUESTED")return json(res,409,{error:"A bill has already been requested for this table."});
  if(error.message==="NO_UNPAID_ORDERS")return json(res,409,{error:"There are no unpaid orders in this table visit."});
  console.error("service_request_failed",error);return json(res,500,{error:"We could not send the request. Please ask staff for help."});
 }
};
