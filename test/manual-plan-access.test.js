"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm");
const {subscriptionEntitled,acceptsGuests}=require("../lib/pilot-access");
const admin={Timestamp:{fromMillis:n=>({toMillis:()=>n})},FieldValue:{serverTimestamp:()=>1}};
const ctx={module:{},require:path=>path==="./firebase-admin"?admin:require(path.startsWith("./")?"../lib/"+path.slice(2):path)};
vm.runInNewContext(fs.readFileSync(require.resolve("../lib/manual-subscriptions"),"utf8"),ctx);
const {handleManual,actions,dayMs}=ctx.module.exports;
function fixture(old,active=10){
 const venue={status:"pending",subscriptionStatus:"inactive",name:"Test"};
 const rows=new Map([["restaurants/r",venue]]);
 if(old)rows.set("subscriptions/r",old);
 let serial=0;
 const ref=path=>({path,doc:(n="auto"+(++serial))=>ref(path+"/"+n),collection:n=>ref(path+"/"+n),where:()=>({tables:true})});
 const get=r=>r.tables?{size:active}:{exists:rows.has(r.path),data:()=>rows.get(r.path)};
 const write=(r,x)=>rows.set(r.path,x);
 const db={doc:ref,collection:ref,runTransaction:fn=>fn({getAll:(...refs)=>refs.map(get),get,set:write,create:write,update:(r,x)=>write(r,{...rows.get(r.path),...x})})};
 const sub=()=>rows.get("subscriptions/r"),restaurant=()=>rows.get("restaurants/r");
 const act=(action,extras={})=>handleManual(db,{action,restaurantId:"r",planId:"premium",note:"QA",confirmed:true,revision:sub()?.revision||0,...extras},{email:"admin@example.test"},dayMs("2026-12-14"));
 return {rows,act,restaurant,sub};
}
test("complimentary month is audited, does not approve a venue, and creates no revenue",async()=>{
 const f=fixture();
 assert(actions.has("manual-complimentary")&&actions.has("manual-change-now"));
 await f.act("manual-complimentary");
 assert.equal(f.sub().renewsOn,"2027-01-14");assert.equal(f.sub().paymentStatus,"complimentary");
 assert.equal(f.sub().totalAmountPaise,0);assert.equal(f.sub().qrLimit,null);
 assert.equal(subscriptionEntitled(f.restaurant(),dayMs("2026-12-15")),true);
 assert.equal(subscriptionEntitled(f.restaurant(),dayMs("2027-01-14")),false);
 assert.equal(f.restaurant().status,"pending");assert.equal(acceptsGuests(f.restaurant()),false);
 assert.equal([...f.rows.keys()].some(k=>k.startsWith("subscriptionInvoices/")),false);
 assert.equal([...f.rows.keys()].filter(k=>k.startsWith("adminActivityLogs/")||k.includes("manualHistory/")).length,2);
 await assert.rejects(f.act("manual-complimentary"),/current coverage/);
 await assert.rejects(f.act("manual-change-now",{revision:0}),/changed/);
 await assert.rejects(f.act("manual-change-now",{planId:"starter"}),/10 active/);
 await f.act("manual-change-now",{planId:"professional"});
 assert.equal(f.sub().qrLimit,11);assert.equal(f.sub().renewsOn,"2027-01-14");
 assert.equal(f.restaurant().planId,"professional");assert.equal(f.sub().totalAmountPaise,0);
});
test("immediate switch retains paid coverage and clears pending change",async()=>{
 const f=fixture({billingMode:"manual",coverageStarts:"2026-12-01",renewsOn:"2027-01-01",status:"active",graceDays:2,totalAmountPaise:69900,planId:"professional",nextPlanId:"starter",paymentStatus:"paid"});
 await assert.rejects(f.act("manual-complimentary"),/current coverage/);
 await f.act("manual-change-now");
 assert.equal(f.sub().planId,"premium");assert.equal(f.sub().nextPlanId,null);
 assert.equal(f.sub().totalAmountPaise,69900);assert.equal(f.sub().paymentStatus,"paid");
 assert.equal(f.restaurant().subscriptionAccessUntil.toMillis(),dayMs("2027-01-03"));
});
test("a grant requires explicit review and protects suspended and gateway terms",async()=>{
 await assert.rejects(fixture().act("manual-complimentary",{confirmed:false}),/Confirm/);
 await assert.rejects(fixture().act("manual-complimentary",{note:" "}),/Private note/);
 await assert.rejects(fixture({status:"active"}).act("manual-complimentary"),/non-manual/);
 await assert.rejects(fixture({billingMode:"manual",status:"suspended"}).act("manual-complimentary"),/Reactivate/);
});
