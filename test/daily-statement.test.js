const {test}=require('node:test'),assert=require('node:assert/strict');
const {authorized,period,summary,run}=require('../lib/daily-statement');
const {guestPresentation}=require('../lib/menu-presentation');
const {buildInvoicePdf}=require('../lib/invoice-pdf');
const now=Date.parse("2026-12-15T19:00:00Z");
const i={restaurantId:"one",restaurantName:"Cafe",restaurantEmail:"owner@example.invalid",invoiceNumber:"A",tableId:"01",total:102.5,subtotal:100,paymentStatus:"paid",currency:"INR",deliveryEmailStatus:'daily_pending',showWatermark:false};
test('IST calendar day and authenticated production only',()=>{
 const w=period(now);
 assert.equal(w.day,"2026-12-15");
 assert.equal(w.start.toISOString(),"2026-12-14T18:30:00.000Z");
 assert.equal(w.end.toISOString(),"2026-12-15T18:30:00.000Z");
 const env={VERCEL_ENV:"production",QR_DEPLOYMENT_MODE:"production",CRON_SECRET:"a".repeat(40)};
 assert.equal(authorized(env,"Bearer "+env.CRON_SECRET),true);
 assert.equal(authorized(env,"Bearer invalid"),false);
 assert.equal(authorized({...env,VERCEL_ENV:'preview'},"Bearer "+env.CRON_SECRET),false);
});
test('statement combines actual settlement totals for only one venue',()=>{
 const s=summary("one","2026-12-15",[i,{...i,invoiceNumber:"B"}]);
 assert.equal(s.total,205);assert.equal(s.charges[0].amountPaise,500);
 assert.throws(()=>summary("other","2026-12-15",[i]));
 assert.doesNotMatch(buildInvoicePdf(s).toString('ascii'),/TableReach/);
});
test('admin overrides apply to active plans, client overrides ignored',()=>{
 for(const planId of ['starter','premium','custom']){
  const r={planId,subscriptionStatus:'active'};
  for(const value of [true,false])assert.equal(guestPresentation(r,value).showWatermark,value);
  assert.equal(guestPresentation({...r,subscriptionStatus:'paused'},false).showWatermark,true);
 }
});
test('two invoices and a repeated cron yield one email, changed destination blocked',async()=>{
 let prior,calls=0;
 const db={collection:()=>db,doc:()=>db,where:()=>db,get:async()=>({docs:[{data:()=>i},{data:()=>i}],data:()=>({email:i.restaurantEmail,ownerVerifiedAt:true})}),
 runTransaction:fn=>fn({get:async()=>({data:()=>prior}),create:(_,v)=>prior=v}),update:async v=>Object.assign(prior,v),
 batch:()=>({update(){},set(){},commit:async()=>{}})};
 const send=async({invoice})=>{calls++;assert.equal(invoice.count,2);return {status:'sent'}};
 assert.equal((await run(db,now,send)).sent,1);
 assert.equal((await run(db,now,send)).skipped,1);
 prior=null;db.get=async()=>({docs:[{data:()=>i}],data:()=>({email:"different@example.invalid",ownerVerifiedAt:true})});
 assert.equal((await run(db,now,send)).failed,1);assert.equal(calls,1);
});