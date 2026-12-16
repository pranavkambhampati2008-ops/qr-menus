"use strict";
const crypto=require("node:crypto");
const {buildBill}=require("./billing");
const {acceptsGuests,hasVenueEntitlement,memberSessionCurrent}=require("./pilot-access");
const stamp=()=>require("./firebase-admin").FieldValue.serverTimestamp();
const hash=s=>crypto.createHash("sha256").update(s).digest("hex");
function check(ok,message="Table changed. Refresh and review.",status=409){
 if(!ok)throw Object.assign(Error(message),{status});
}
function visit(table,s){
 const active=s&&s.status!=="closed";
 return {id:active?s.sessionId:table+"-"+((s?.sequence||0)+1),state:active?s.status:"available",
 idle:!!(active&&s.status==="open"&&Date.now()-(s.updatedAt?.toMillis?.()??Date.now())>=1800000)};
}
function guard(input,s,order=false){
 const v=visit(input.tableId,s);
 check(input.visitId===v.id,"Visit ended. Scan again for a new visit.");
 if(v.state!=="available"&&s.joinCode)check(input.joinCode===s.joinCode,"Enter your group's visit code or ask staff for a new visit.",403);
 if(order){
  check(!v.idle,"Visit paused after 30 minutes. Ask staff to resume it.");
  check(typeof input.joinCode==="string"&&/^\d{8}$/.test(input.joinCode),"Refresh to start your visit.");
 }
}
function due(b){
 const n=(b.totalPaise??Math.round(b.total*100))-(b.paidPaise||0);
 check(Number.isSafeInteger(n)&&n>0);return n;
}
function share(n,count){
 check(Number.isInteger(count)&&count>=1&&count<=Math.min(20,n),"Invalid split.",400);
 return Math.ceil(n/count);
}
function payment(b,input,uid){
 const remaining=due(b),c=b.claim;
 check((input.version??0)===(b.version||0),"Review the updated balance.");
 if(c)check(input.claimId===c.id&&input.paymentMethod==="upi","Check the pending UPI payment first.");
 const amount=c?.amount||remaining;
 check(amount>0&&amount<=remaining&&Number.isSafeInteger(amount));
 return {paidPaise:(b.paidPaise||0)+amount,claim:null,version:(b.version||0)+1,
 payments:[...(b.payments||[]),{amount,method:input.paymentMethod,by:uid,at:Date.now(),reference:c?.id||null}]};
}
async function checkout(db,input){
 const {restaurantId,tableId,action,payerKey}=input;
 check(typeof payerKey==="string"&&/^[a-f0-9]{48}$/.test(payerKey),"Refresh the menu.",400);
 const r=db.collection("restaurants").doc(restaurantId);
 return db.runTransaction(async tx=>{
  const [venue,table,session,settings]=await tx.getAll(r,r.collection("tables").doc(tableId),r.collection("tableSessions").doc(tableId),r.collection("privateSettings").doc("checkout"));
  check(acceptsGuests(venue.data())&&table.data()?.active===true,"Menu unavailable.",404);
  const s=session.data();guard(input,s);
  check(s?.status==="bill_requested","Request your bill first.");
  const ref=db.collection("bills").doc(s.billId),b=(await tx.get(ref)).data();
  check(b?.restaurantId===restaurantId&&b.tableSessionId===s.sessionId&&b.tableId===tableId&&b.status==="outstanding"&&!b.detached);
  const lines=await tx.get(ref.collection("orders"));
  const items=lines.docs.flatMap(d=>(d.data().items||[]).map(({name,quantity,unitPrice,lineTotal})=>({name,quantity,unitPrice,lineTotal})));
  const remaining=due(b),upi=settings.data()?.upi||"",key=hash(payerKey);
  let c=b.claim;
  if(action==="reserve"&&!c){
   check(input.version===(b.version||0)&&upi&&upi===input.upi,"Details changed. Refresh your bill.");
   const shares=b.sharesLeft||input.shares;
   c={id:crypto.randomBytes(12).toString("hex"),amount:share(remaining,shares),key,upi,shares,at:Date.now()};
   tx.update(ref,{claim:c,version:(b.version||0)+1});
  }
  return {items,name:venue.data().name,total:b.total,subtotal:b.subtotal,charges:b.charges||[],remaining,version:b.version||0,upi:c?c.upi:upi,
   sharesLeft:b.sharesLeft||0,pending:!!c,...(c?.key===key?{reference:c.id,amount:c.amount}:{})};
 });
}
async function operate(db,req){
 const {restaurantId,action,tableId,visitId,upi,ad,billId,claimId}=req.body;
 const user=await require("./subscriptions").authUser(req);
 check(typeof restaurantId==="string"&&/^[\w-]{1,80}$/.test(restaurantId),"Invalid restaurant.",400);
 const r=db.collection("restaurants").doc(restaurantId);
 return db.runTransaction(async tx=>{
  const [venue,member]=await tx.getAll(r,r.collection("members").doc(user.uid));
  const m=member.data(),v=venue.data();
  check(hasVenueEntitlement(v)&&memberSessionCurrent(m,user)&&(["owner","manager"].includes(m.role)||(m.role==="staff"&&user.staff===true&&user.restaurantId===restaurantId)),"Team access required.",403);
  if(['work-read','work-write','my-read','my-write'].includes(action))return require('./workplace').workplace(tx,r,user,req.body,v,m);
  if(action==="kitchen-list")return require("./operations").kitchen(tx,r,req.body,m.role!=="staff");
  if(action==="kitchen-step"){
   check(req.body.entry?.kind==="advance"&&["Preparing","Ready"].includes(req.body.entry?.state),"Kitchen stages only.",403);
   return require("./operations").operations(tx,r,user,req.body,v);
  }
  if(["ops-read","ops-write"].includes(action)){
   check(m.role==="owner"&&v.ownerUid===user.uid&&user.email_verified===true,"Verified owner required.",403);
   return require("./operations").operations(tx,r,user,req.body,v);
  }
  if(["settings","configure","save-charges"].includes(action)){
   check(m.role==="owner"&&v.ownerUid===user.uid&&user.email_verified===true,"Verified owner required.",403);
   const ref=r.collection("privateSettings").doc("checkout"),old=(await tx.get(ref)).data()||{};
   if(action==="settings")return {upi:old.upi||"",ad:old.ad||"",rules:old.chargeRules||[],revision:old.chargeRevision||0};
   if(action==="save-charges"){
    check((old.chargeRevision||0)===req.body.revision,"Settings changed. Refresh and review charges.");
    const rules=require("./charges").validate(req.body.rules),revision=req.body.revision+1;
    tx.set(ref,{chargeRules:rules,chargeRevision:revision,updatedBy:user.uid,updatedAt:stamp()},{merge:true});
    tx.create(r.collection("checkoutAudit").doc(),{action,by:user.uid,at:stamp(),rules,revision});
    return {rules,revision};
   }
   check(typeof upi==="string"&&(!upi||/^[a-zA-Z0-9][a-zA-Z0-9._-]{1,99}@[a-zA-Z0-9]{2,64}$/.test(upi)),"Check the merchant UPI ID.",400);
   check(typeof ad==="string"&&ad.length<=120&&!/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(ad),"Use one line of up to 120 characters.",400);
   tx.set(ref,{upi,ad,updatedAt:stamp(),updatedBy:user.uid},{merge:true});
   tx.create(r.collection("checkoutAudit").doc(),{by:user.uid,at:stamp(),previous:old.upi||"",upi});
   return {saved:true};
  }
  if(action==="release"){
   check(typeof billId==="string"&&/^[a-f0-9]{64}$/.test(billId));
   const ref=db.collection("bills").doc(billId),b=(await tx.get(ref)).data();
   check(b?.restaurantId===restaurantId&&b.status==="outstanding"&&b.claim&&b.claim.id===claimId);
   tx.create(ref.collection("released").doc(claimId),{...b.claim,by:user.uid,releasedAt:stamp()});
   tx.update(ref,{claim:null,version:b.version+1});return {released:true};
  }
  check(typeof tableId==="string"&&/^[\w-]{1,40}$/.test(tableId));
  const session=r.collection("tableSessions").doc(tableId),s=(await tx.get(session)).data();
  check(s&&s.sessionId===visitId&&["open","bill_requested"].includes(s.status));
  if(action==="resume"&&s.status==="open"){tx.update(session,{updatedAt:stamp(),resumedBy:user.uid});return {resumed:true};}
  check(action==="turnover");
  const id=hash(restaurantId+"|"+visitId+"|final-bill"),ref=db.collection("bills").doc(id);
  if(s.status==="bill_requested"){
   const b=(await tx.get(ref)).data();
   check(s.billId===id&&b?.restaurantId===restaurantId&&b.tableSessionId===visitId&&b.status==="outstanding"&&!b.claim,"Resolve any pending payment before changing visits.");
   const lines=await tx.get(ref.collection("orders"));
   check(lines.size===b.orderCount&&lines.size>0);
   for(const line of lines.docs)tx.update(db.collection("orders").doc(line.id),{paymentStatus:"billed",updatedAt:stamp()});
   tx.update(ref,{detached:true,detachedBy:user.uid,detachedAt:stamp()});
  }else{
   const rows=await tx.get(db.collection("orders").where("tableSessionId","==",visitId));
   const bill=buildBill(rows.docs.map(d=>({...d.data(),id:d.id})),restaurantId);
   if(bill.orderCount){
    tx.create(ref,{restaurantId,tableId,tableSessionId:visitId,currency:"INR",status:"outstanding",orderCount:bill.orderCount,...require("./charges").totals(bill.subtotal,s.chargeRules),detached:true,detachedBy:user.uid,createdAt:stamp()});
    for(const order of bill.orders){
     tx.create(ref.collection("orders").doc(order.orderId),{...order,createdAt:stamp()});
     tx.update(db.collection("orders").doc(order.orderId),{paymentStatus:"billed",updatedAt:stamp()});
    }
   }
  }
  tx.update(session,{status:"closed",turnedOver:true,closedBy:user.uid,closedAt:stamp(),updatedAt:stamp()});
  return {closed:true};
 });
}
module.exports={visit,guard,due,share,payment,checkout,operate,check};
