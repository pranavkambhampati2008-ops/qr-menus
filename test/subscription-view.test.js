"use strict";
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const src=fs.readFileSync(require.resolve('../api/billing/create-subscription'),'utf8');
function run(allowed=true){
 const deps={ownerContext:async()=>{
  if(!allowed)throw Object.assign(Error('Sign in'),{status:401});
  return {restaurantId:'mine',db:{
   doc(key){assert.equal(key,'subscriptions/mine');return {get:async()=>({exists:true,data:()=>({planId:'premium',planName:'Premium',status:'active',privateNote:'restricted',qrLimit:null})})};},
   collection(name){assert.equal(name,'subscriptionInvoices');return {where(key,op,id){
    assert.equal(id,'mine');return {limit:()=>({get:async()=>({docs:[{data:()=>({totalAmountPaise:39900,reference:'restricted'})}]})})};
   }};}
  }};
 },statusOf:s=>s.status,send:(_,code,body)=>({code,body})};
 const ctx={module:{},require:()=>deps};vm.runInNewContext(src,ctx);
 return ctx.module.exports({method:'POST',body:{restaurantId:'other',action:'my-subscription'}},{});
}
test('billing summary uses authenticated membership and omits private references',async()=>{
 const r=await run();assert.equal(r.code,200);assert.equal(r.body.summary.planName,'Premium');
 assert.equal(r.body.summary.status,'active');assert.doesNotMatch(JSON.stringify(r),/restricted/);
 assert.equal((await run(false)).code,401);
});

