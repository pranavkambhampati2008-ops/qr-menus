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
