const {test}=require('node:test');
const assert=require('node:assert/strict');
const {totals,validate,policy,reconcile}=require('../lib/charges');
const {due,share}=require('../lib/visit');
const {buildInvoicePdf}=require('../lib/invoice-pdf');
const fixed={kind:'fixed',value:1250,name:'Packing',enabled:true};
const percent={kind:'percent',value:250,name:'CGST',enabled:true};
test('one fixed fee and independent percentages rounded to paise',()=>{
 const b=totals(101,[fixed,percent,{...percent,name:'SGST'},{...fixed,name:'Other',enabled:false}]);
 assert.deepEqual(b.charges.map(x=>x.amountPaise),[1250,253,253]);
 assert.equal(b.total,118.56);
 assert.deepEqual(reconcile(b,101),b);
 assert.equal(due(b),11856);
 assert.equal(share(due(b),3),3952);
 assert.throws(()=>reconcile({...b,total:101},101));
 assert.throws(()=>reconcile({...b,charges:[fixed]},101));
 assert.equal(reconcile({total:101,subtotal:101},101).totalPaise,10100);
});
test('rule validation and session snapshots',()=>{
 for(const row of [{value:0},{value:1.33},{kind:'other'},{name:'Service charge'},{name:'Tip'},{name:' '},{kind:'percent',value:10001}])assert.throws(()=>validate([{...fixed,...row}]));
 assert.throws(()=>validate([fixed,fixed]));
 const settings={chargeRules:[{...percent}],chargeRevision:1};
 const saved=policy(settings);settings.chargeRules[0].value=1000;
 assert.equal(totals(100,saved.rules).total,102.5);
 assert.equal(totals(100,policy(settings).rules).total,110);
});
test('both charge types appear in the PDF with the correct paid amount',()=>{
 const result=buildInvoicePdf({invoiceNumber:'TEST',restaurantName:'Garden',tableId:'01',...totals(100,[fixed,percent])}).toString('ascii');
 for(const str of ['Packing','CGST','2.5%','12.50','Total paid: INR 115.00'])assert.ok(result.includes(str));
});