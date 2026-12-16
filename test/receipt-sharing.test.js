"use strict";
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../lib/invoice-pdf'),'utf8');
const {buildInvoicePdf}=require('../lib/invoice-pdf');
const invoice={invoiceNumber:'TR-A-17',restaurantName:'Sample',paymentMethod:'cash',paymentStatus:'paid',tableId:'01',total:100,subtotal:100,
 orders:[{items:Array.from({length:100},(_,i)=>({name:'Dish '+i,quantity:1,lineTotal:1,unitPrice:1}))}]};
test('long receipts retain the last item and total on all platforms',()=>{
 const pdf=buildInvoicePdf(invoice),body=pdf.toString('ascii');
 assert.match(body,/\/Count 3/);assert.match(body,/Dish 99/);assert.match(body,/Total paid: INR 100/);
 const context={window:{},TextEncoder};vm.runInNewContext(source,context);
 assert.deepEqual(Buffer.from(context.buildInvoicePdf(invoice)),pdf);
});
test('manual share requires a paid invoice, a current workspace and a user click',async()=>{
 let current=false,shared=0;
 const node=()=>({children:[],isConnected:true,setAttribute(){},append(...nodes){this.children.push(...nodes)}});
 const ctx={TextEncoder,window:{},document:{createElement:node},File:class{},navigator:{canShare:()=>true,share:async()=>{shared++;}}};
 vm.runInNewContext(source,ctx);const root=node();
 ctx.window.addPaidReceiptActions(root,{...invoice,paymentStatus:'pending'},()=>true);
 assert.equal(root.children.length,0);
 ctx.window.addPaidReceiptActions(root,invoice,()=>current);
 const button=root.children[0].children[1];assert.equal(button.textContent,'Share PDF');
 await button.onclick();assert.equal(shared,0);current=true;await button.onclick();assert.equal(shared,1);
});
test('QR diagnostics distinguish venue eligibility from registration',()=>{
 const script=fs.readFileSync(require.resolve('../restaurant-portal.js'),'utf8');
 const check=vm.runInNewContext('('+script.slice(script.indexOf('function guestBlockers('),script.indexOf('function renderTableRegistry('))+')');
 assert.equal(check({status:'pending'}).length,3);
 const venue={status:'active',ownerVerifiedAt:{toMillis:()=>1},subscriptionStatus:'active'};
 assert.equal(check(venue).length,0);
 assert.equal(check({...venue,billingMode:'manual'}).length,1);
});

test('guest bill accounts for partial settlement without claiming payment',()=>{
 const bill={...invoice,paymentStatus:'outstanding',remaining:6525};
 const pdf=buildInvoicePdf(bill).toString('ascii');
 assert.match(pdf,/Balance due: INR 65.25/);
 assert.match(pdf,/Received: INR 34.75/);
 assert.match(pdf,/Bill total: INR 100.00/);
 assert.match(pdf,/Not proof of payment/);
 assert.doesNotMatch(pdf,/P A I D|Total paid|Payment method/);
 assert.match(pdf,/Dish 99/);
});
test('guest menu loads PDF support and never asks for phone details',()=>{
 const html=fs.readFileSync(require.resolve('../restaurant-menu.html'),'utf8');
 const js=fs.readFileSync(require.resolve('../restaurant-menu.js'),'utf8');
 assert.ok(html.includes('/lib/invoice-pdf.js')&&html.indexOf('/lib/invoice-pdf.js')<html.indexOf('/restaurant-menu.js'));
 assert.doesNotMatch(js,/whatsapp|customerPhone/i);
 assert.match(js,/Download bill/);
});
test('desk retries the identical order and bills only after successful submission',async()=>{
 const src=fs.readFileSync(require.resolve('../table-desk.js'),'utf8');
 const nodes=[],calls=[];
 const el=(tag,textContent='')=>{
  const x={tag,textContent,value:'',style:{},append(){},replaceChildren(){},setAttribute(){},showModal(){},focus(){},close(){},childElementCount:1};
  nodes.push(x);return x;
 };
 const get=name=>nodes.find(n=>n.textContent===name);
 const call=async data=>{
  if(data.action==='menu-info')return {visit:{id:'01-1',state:'available'},policy:{revision:3}};
  calls.push(JSON.stringify(data));
  if(calls.length===1)throw Error('Network error');
  return {orderId:'abcdef1234567890'};
 };
 const fn=vm.runInNewContext('('+src.slice(src.indexOf('async function counter'),src.indexOf('  if(owner){'))+')',{
  el,call,crypto:require('node:crypto').webcrypto,current:true,restaurantId:'venue',money:String,root:el(),notice:el(),confirm:()=>true,
  venue:{collection:()=>({get:async()=>({docs:[{id:'tea',data:()=>({name:'Tea',price:20})}]})})}
 });
 await fn('01',null);
 get('Tea · 2000').onclick();
 assert.equal(get('Request bill').disabled,true);
 await get('Send order').onclick();
 await get('Retry order').onclick();
 assert.equal(calls[0],calls[1]);
 assert.equal(JSON.parse(calls[1]).items[0].expectedUnitPrice,20);
 assert.equal(get('Print last kitchen ticket').hidden,false);
 assert.equal(get('Request bill').disabled,false);
 await get('Request bill').onclick();
 assert.equal(JSON.parse(calls[2]).type,'bill');
 assert.equal(JSON.parse(calls[2]).joinCode,JSON.parse(calls[0]).joinCode);
});
