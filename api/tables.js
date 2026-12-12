"use strict";
const admin=require("../lib/firebase-admin");
const {hasVenueEntitlement}=require("../lib/pilot-access");
const {PLANS,ownerContext,send,getPlanCatalog}=require("../lib/subscriptions");
module.exports=async(req,res)=>{
 if(req.method!=="POST")return send(res,405,{error:"Method not allowed"});
 try{
  const {db,restaurantId,user}=await ownerContext(req),body=req.body||{},action=body.action;
  const restaurantRef=db.doc("restaurants/"+restaurantId),subRef=db.doc("subscriptions/"+restaurantId);
  const planCatalog=await getPlanCatalog(db,{includeArchived:true});
  const result=await db.runTransaction(async tx=>{
   const [restaurantSnap,subSnap]=await Promise.all([tx.get(restaurantRef),tx.get(subRef)]);
   if(!restaurantSnap.exists)throw Object.assign(new Error("Restaurant not found."),{status:404});
   const restaurant=restaurantSnap.data(),sub=subSnap.exists?subSnap.data():null;
   if(!(action==="setActive"&&body.active===false)&&!hasVenueEntitlement(restaurant))throw Object.assign(new Error("An approved restaurant and active subscription are required to activate or register QR tables."),{status:402});
   const planId=sub?.planId||restaurant.planId||"starter",plan=planCatalog.find(item=>item.id===planId)||PLANS[planId]||PLANS.starter;
   const limit=sub&&sub.qrLimit!==undefined?sub.qrLimit:plan.qrLimit;
   if(!(action==="setActive"&&body.active===false)&&limit!==null&&(!Number.isSafeInteger(limit)||limit<0))throw Object.assign(new Error("The table allowance is not configured. Contact TableReach support."),{status:409});
   const tableCol=restaurantRef.collection("tables");
   const activeQuery=tableCol.where("active","==",true),activeSnap=await tx.get(activeQuery);
   if(action==="register"){
    const nums=body.tableNumbers;
    if(!Array.isArray(nums)||!nums.length||nums.length>50||nums.some(n=>!Number.isInteger(n)||n<1||n>999)||new Set(nums).size!==nums.length)throw Object.assign(new Error("Choose 1–50 unique table numbers from 1 to 999."),{status:400});
    const refs=nums.map(n=>tableCol.doc(String(n).padStart(2,"0")));
    const existing=await Promise.all(refs.map(ref=>tx.get(ref)));
    const newTables=refs.map((ref,i)=>({ref,n:nums[i]})).filter((x,i)=>!existing[i].exists);
    if(limit!==null&&activeSnap.size+newTables.length>limit)throw Object.assign(new Error("Your "+plan.name+" plan allows "+limit+" active QR tables. You currently have "+activeSnap.size+" active tables."),{status:409});
    const now=admin.FieldValue.serverTimestamp();
    newTables.forEach(({ref,n})=>tx.create(ref,{tableId:ref.id,tableNumber:n,active:true,createdAt:now,updatedAt:now,createdBy:user.uid}));
    return {created:newTables.length,activeCount:activeSnap.size+newTables.length};
   }
   if(action==="setActive"){
    const tableId=String(body.tableId||"");if(!/^[0-9]{2,3}$/.test(tableId)||typeof body.active!=="boolean")throw Object.assign(new Error("Invalid table update."),{status:400});
    const tableRef=tableCol.doc(tableId),tableSnap=await tx.get(tableRef);
    if(!tableSnap.exists)throw Object.assign(new Error("Registered table not found."),{status:404});
    if(body.active&&!tableSnap.data().active&&limit!==null&&activeSnap.size>=limit)throw Object.assign(new Error("Your "+plan.name+" plan is already at its "+limit+" active QR limit."),{status:409});
    const wasActive=tableSnap.data().active===true;
    if(wasActive!==body.active)tx.update(tableRef,{active:body.active,updatedAt:admin.FieldValue.serverTimestamp()});
    return {active:body.active,activeCount:activeSnap.size+(body.active?1:0)-(wasActive?1:0)};
   }
   throw Object.assign(new Error("Unknown table action."),{status:400});
  });
  return send(res,200,{ok:true,...result});
 }catch(e){return send(res,e.status||500,{error:e.message||"Could not update table registry."});}
};
