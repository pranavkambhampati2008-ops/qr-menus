const {test}=require('node:test');
const assert=require('node:assert/strict');
const {dispatchInvoice}=require('../lib/invoice-delivery');
const admin=require('../lib/firebase-admin');
Object.defineProperty(admin,'FieldValue',{value:{serverTimestamp:()=>new Date()}});
function fixture(email){
 const invoice={invoiceId:'abc',invoiceNumber:'test',restaurantName:'Test',tableId:'01',total:25,restaurantEmail:email,whatsappConsent:true};
 const box={email:{status:'not_configured'},whatsapp:{status:'not_configured'}};
 const db={collection:name=>({doc:()=>{
  const data=name==='invoices'?invoice:box;
  return {get:async()=>({exists:true,data:()=>data}),update:patch=>Object.assign(data,patch)};
 }}),runTransaction:fn=>fn({get:r=>r.get(),update:(r,x)=>r.update(x)})};
 return {db,box};
}
test('email retry sends one PDF, skips WhatsApp and protects against repeats and unknown delivery',async t=>{
 Object.assign(process.env,{RESEND_API_KEY:'mock',BILL_EMAIL_FROM:'TableReach <onboarding@resend.dev>',BILL_TEST_RECIPIENT:'owner@example.invalid'});
 const {db,box}=fixture('owner@example.invalid');
 const send=t.mock.method(globalThis,'fetch',async(url,config)=>{
  assert.equal(url,'https://api.resend.com/emails');
  const body=JSON.parse(config.body);
  assert.deepEqual(body.to,['owner@example.invalid']);
  assert.equal(Buffer.from(body.attachments[0].content,'base64').toString().slice(0,4),'%PDF');
  return {ok:true,json:async()=>({id:'accepted'})};
 });
 assert.equal((await dispatchInvoice(db,'abc','email')).email,'sent');
 await dispatchInvoice(db,'abc','email');
 box.email.status='delivery_unknown';
 await dispatchInvoice(db,'abc','email');
 assert.deepEqual(box.whatsapp,{status:'not_configured'});
 assert.equal((await dispatchInvoice(fixture('other@example.invalid').db,'abc','email')).email,'domain_required');
 assert.equal(send.mock.callCount(),1);
});