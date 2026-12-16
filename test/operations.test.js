'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {entry,operations,day}=require('../lib/operations'),{analyse}=require('../operations');
const menu=new Map([['t',{price:20,name:'Tea'}]]),policy={revision:1,rules:[{name:'Tax',kind:'percent',value:500,enabled:true}]};
const sale={kind:'sale',channel:'Delivery',items:[{id:'t',price:20,qty:2}],totalPaise:4200,revision:1,member:'c09'};
test('counter verifies current menu prices and fee revision',()=>{
 assert.equal(entry(sale,menu,policy).total,42);
 for(const patch of [{revision:0},{totalPaise:4000},{items:[...sale.items,...sale.items]},{items:[{id:'t',qty:2,price:19}]},{channel:'Unknown'}])
  assert.throws(()=>entry({...sale,...patch},menu,policy));
});
test('stock, waste, costs, loyalty and expenses use settled items only',()=>{
 const rows=[{kind:'purchase',name:'milk',unit:'ml',qty:1000,paise:6000},{kind:'recipe',dish:'t',name:'milk',unit:'ml',qty:100},{kind:'waste',name:'milk',unit:'ml',qty:50},{kind:'expense',name:'delivery',paise:200}].map((r,at)=>({...entry(r,menu,policy),at}));
 rows.push({...entry(sale,menu,policy),at:6,state:'Paid'},{...entry(sale,menu,policy),at:7,state:'Cancelled'});
 const d=analyse(rows,[{paymentStatus:'paid',currency:'INR',settledAt:{toMillis:()=>8},subtotal:20,orders:[{items:[{id:'t',name:'Tea',quantity:1}]}]}],day(0));
 assert.equal(d.stock.get('milk / ml').qty,650);assert.equal(d.cost,2100);assert.equal(d.revenue,6000);
 assert.equal(d.expense,200);assert.equal(d.unknown,0);assert.equal(d.members.get('C09'),1);
});
test('invalid entries, missing recipes, dates and shifts',()=>{
 for(const x of [{kind:'expense',name:'x',paise:-1},{kind:'booking',time:1},{kind:'shift',direction:'x',name:'1'},{kind:'recipe',dish:'bad',name:'x',qty:1,unit:'ml'}])assert.throws(()=>entry(x,menu,policy,100));
 assert.equal(analyse([{...entry(sale,menu,policy),at:5,state:'Paid'}],[],day(0)).unknown,1);
 assert.equal(day(Date.UTC(2026,0,1,18,30)),'2026-01-02');
});
function setup(){
 const docs=new Map([['menuItems/t',menu.get('t')],['privateSettings/checkout',{chargeRevision:1,chargeRules:policy.rules}]]);
 const r={id:'testplace',collection:c=>({doc:id=>c+'/'+id,where:(field,op,value)=>({field,value,where:(f,op2,upper)=>({field,value,upper})})})};
 r.firestore=r;
 const snap=k=>({data:()=>docs.get(k),exists:docs.has(k),id:k.split('/')[1]});
 const tx={get:k=>typeof k==='string'?snap(k):{docs:[...docs.keys()].filter(i=>['time','start'].includes(k.field)?docs.get(i)[k.field]>k.value&&docs.get(i)[k.field]<k.upper:k.field==='paidAt'?docs.get(i).paidAt>=k.value:docs.get(i)[k.field]===k.value).map(snap)},getAll:(...keys)=>keys.map(snap),set:(k,v)=>docs.set(k,v),create:(k,v)=>{assert.ok(!docs.has(k));docs.set(k,v)},update:(k,v)=>docs.set(k,{...docs.get(k),...v})};
 return {docs,tx,r,go:(entry,action='ops-write')=>operations(tx,r,{uid:'owner'},{action,entry:{id:randomUUID(),...entry}},{name:'Test cafe'})};
}
test('retries are idempotent, sequence and double payment are enforced',async()=>{
 const {go,docs}=setup(),id=randomUUID();await go({...sale,id});await go({...sale,id});
 await assert.rejects(go({...sale,id,channel:'Counter'}));
 const move=state=>go({kind:'advance',target:id,state,method:'Cash'});
 await assert.rejects(move('Paid'));await move('Preparing');await move('Ready');await move('Paid');
 await assert.rejects(move('Paid'));await assert.rejects(move('Cancelled'));
 assert.equal(docs.get('operationEvents/'+id).state,'Paid');
});
test('attendance rejects repeated clock-ins and exact duplicate booking slots',async()=>{
 const {go}=setup(),shift={kind:'shift',name:'Staff1',direction:'In'};
 await go(shift);await assert.rejects(go(shift));await go({...shift,direction:'Out'});
 const b={kind:'booking',time:Date.now()+3600000,name:'A',qty:3,table:'1'};
 await go(b);await assert.rejects(go({...b,name:'B'}));await go({...b,table:'2'});
});
test('published fallback contains the annual price and monthly cards',()=>{
 const fs=require('fs'),html=fs.readFileSync(require.resolve('../index.html'),'utf8');
 for(const p of ['₹399','₹699','₹999','₹6,000'])assert.ok(html.includes(p));
});

test('failed pricing API preserves cards and retry loads live changes',async()=>{
 const fs=require('fs'),vm=require('vm');
 const nodes={},node=()=>({children:[],append(...args){this.children.push(...args)},replaceChildren(...args){this.children=args}});
 const document={querySelectorAll:()=>[],getElementById:id=>nodes[id]??=node(),createElement:node};
 document.getElementById('publicPlans').append('fallback');
 document.getElementById('planStart').parentElement={hidden:false};
 let ok=false;
 vm.runInNewContext(fs.readFileSync(require.resolve('../sample.js'),'utf8'),{document,window:{addEventListener(){}},AbortController,setTimeout,clearTimeout,fetch:async()=>({ok,json:async()=>({plans:[{name:'Annual',baseAmount:6100,billingPeriod:'yearly',qrLimit:null}]})})});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(nodes.publicPlans.children[0],'fallback');
 ok=true;await nodes.priceStatus.children[1].onclick();
 assert.equal(nodes.publicPlans.children[0].children[1].textContent,'₹6,100');
 assert.equal(nodes.publicPlans.children[0].children[2],' / year');
 assert.equal(nodes.planStart.parentElement.hidden,true);
});
test('owner history includes earlier dine-in receipts and strips guest details',async()=>{
 let start;
 const query={where(field,op,value){if(field==='settledAt')start=value;return this},orderBy(){return this},limit(){return this}};
 const r={id:'a',collection:()=>query,firestore:{collection:()=>query}};
 const rows=[[{at:1,kind:'purchase'}],[{restaurantId:'a',customerPhone:'private',currency:'INR',paymentStatus:'paid',settledAt:{toMillis:()=>5},total:20,orders:[{items:[{name:'Tea',quantity:1,id:'t'}]}]}]];
 const result=await operations({get:async()=>({docs:rows.shift().map(x=>({data:()=>x}))})},r,{uid:'u'},{action:'ops-read',history:true});
 assert.equal(+start,1);assert.equal(result.bills[0].items[0].quantity,1);
 assert.ok(!JSON.stringify(result.bills).includes('private'));
});
test('simulated counter through kitchen and insights',async()=>{
class El{
 constructor(tag){this.tag=tag;this.children=[];this.textContent='';this.value=''}
 append(...args){this.children.push(...args)}
 replaceChildren(...args){this.children=args}
 get innerText(){return this.textContent+this.children.map(n=>n.innerText||'').join(' ')}
 querySelectorAll(t){return this.children.flatMap(c=>[...(c.tag===t?[c]:[]),...c.querySelectorAll(t)])}
 querySelector(){return this.querySelectorAll('input').find(n=>n.type==='number')}
 setAttribute(){} reportValidity(){return true} click(){this.onclick()}
}
const vm=require('vm'),fs=require('fs'),rootElement=new El('div'),document={getElementById:()=>rootElement,createElement:t=>new El(t),querySelectorAll:t=>rootElement.querySelectorAll(t)};
const context={document,navigator:{onLine:true},crypto:require('node:crypto').webcrypto,AbortSignal,setTimeout,localStorage:{getItem(k){return this[k]},setItem(k,v){this[k]=v},removeItem(k){delete this[k]}}};
context.window=context;
vm.createContext(context);vm.runInContext(fs.readFileSync(require.resolve('../operations.js'),'utf8'),context);
await vm.runInContext("\nconst root=document.getElementById('ownerOps'),events=[];\nwindow.confirm=()=>true;\nwindow.fetch=async(_,opt)=>{\n const {action,entry}=JSON.parse(opt.body);\n if(entry?.kind==='sale')events.push({...entry,at:Date.now(),subtotal:40,charges:[],items:[{id:'tea',name:'Tea',quantity:2,lineTotal:40}]});\n if(entry?.kind==='advance')events[0].state=entry.state;\n return {ok:true,json:async()=>action==='settings'?{revision:0,rules:[]}:action==='ops-read'?{events,bills:[]}:{saved:true}};\n};\nconst db={collection:()=>db,doc:()=>db,get:async()=>({docs:[{id:'tea',data:()=>({name:'Tea',price:20})}]})};\nopenOperations({db,restaurantId:'demo',root,user:{uid:'test',getIdToken:async()=>'test'}});\nconst tap=async name=>{const b=[...document.querySelectorAll('button')].find(n=>n.textContent===name);if(!b)throw Error(name+' missing '+root.innerText);b.click();await new Promise(r=>setTimeout(r,40))};\n(async()=>{await new Promise(r=>setTimeout(r,40));root.querySelectorAll('select')[1].value='tea';root.querySelector('input[type=number]').value='2';\nnavigator.onLine=false;await tap('Add dish');await tap('Create ticket');if(events.length||!root.innerText.includes('Pending'))throw Error('Draft was not held offline');navigator.onLine=true;await tap('Submit or retry');if(events.length!==1)throw Error('Wrong ticket count');for(const k of ['Kitchen','Preparing','Ready','Confirm paid','Stock','Expenses','Employees','Shifts','Bookings','Loyalty','Insights'])await tap(k);\nif(!root.innerText.includes('40.00')||events[0].state!=='Paid')throw Error(root.innerText);document.title='PASS';})().catch(e=>document.title='FAIL '+e.message);\n",context);
assert.equal(document.title,'PASS');
});
const {kitchen}=require('../lib/operations');
test('staff kitchen shows old and new tickets across the history cutoff without exposing member data',async()=>{
 const {docs,go,r,tx}=setup(),prior=randomUUID(),id=randomUUID();
 docs.set('operationEvents/'+prior,{...entry(sale,menu,policy),at:10});
 for(let i=0;i<405;i++)docs.set('operationEvents/'+i,{kind:'expense',at:i+11});
 const start=await kitchen(tx,r,{},false);
 assert.equal(start.tickets[0].id,prior);
 await go({...sale,id});
 const result=await kitchen(tx,r,{revision:start.revision},false);
 assert.equal(result.tickets.length,2);assert.ok(!JSON.stringify(result).includes('C09'));
 assert.ok(!('totalPaise' in result.tickets[1]));
 assert.equal((await kitchen(tx,r,{revision:result.revision},false)).tickets,undefined);
 await go({kind:'advance',target:id,state:'Preparing'},'kitchen-step');
 await go({kind:'advance',target:id,state:'Ready'},'kitchen-step');
 await assert.rejects(go({kind:'advance',target:id,state:'Paid',method:'Cash'},'kitchen-step'));
 await assert.rejects(go({kind:'advance',target:id,state:'Cancelled'},'kitchen-step'));
 assert.equal((await kitchen(tx,r,{},false)).tickets[1].state,'Ready');
});
test('cash settlement issues one shared invoice and leaves kitchen exactly once on retry',async()=>{
 const {docs,go,r,tx}=setup(),id=randomUUID();
 docs.set('counters/invoices',{lastNumber:9});
 await go({...sale,id});
 for(const state of ['Preparing','Ready'])await go({kind:'advance',target:id,state});
 const pay={id:randomUUID(),kind:'advance',target:id,state:'Paid',method:'Cash'};
 const receipt=await go(pay);await go(pay);
 assert.equal(receipt.invoiceNumber,'TR-TESTPLAC-000010');
 const inv=docs.get('invoices/'+receipt.invoiceId);
 assert.equal(inv.totalPaise,4200);assert.equal(inv.paymentMethod,'cash');
 assert.equal(inv.payments[0].amount,4200);assert.equal(inv.restaurantId,'testplace');
 assert.equal(docs.get('counters/invoices').lastNumber,10);
 const board=await kitchen(tx,r,{},true);
 assert.deepEqual(board.tickets,[]);assert.deepEqual(board.legacy,[]);
 assert.equal([...docs.keys()].filter(k=>k.startsWith('invoices/')).length,1);
});
test('cash breakdown includes historical pilot payments and mixed tenders once',async()=>{
 const {docs,tx,r}=setup();
 docs.set('operationEvents/legacy',{kind:'sale',state:'Paid',paidAt:Date.now(),method:'Cash',totalPaise:5000});
 const {legacy}=await kitchen(tx,r,{},true);
 assert.equal(legacy.length,1);
 const source=require('fs').readFileSync(require.resolve('../restaurant-portal.js'),'utf8');
 const totals=require('vm').runInNewContext('('+source.slice(source.indexOf('function tenderTotals'),source.indexOf('let drawer=null;'))+')');
 const split=totals([{payments:[{method:'cash',amount:2000},{method:'upi',amount:2200}]},{paymentMethod:'card',total:20}],legacy);
 assert.equal(split.cash,7000);assert.equal(split.upi,2200);assert.equal(split.card,2000);
});
test('counter receipt is excluded from recipe replay to avoid double deduction',async()=>{
 const q={where(){return this},orderBy(){return this},limit(){return this}};
 const r={id:'a',collection:()=>q,firestore:{collection:()=>q}};
 const rows=[[],[{source:'counter',restaurantId:'a',paymentStatus:'paid',currency:'INR'}]];
 const result=await operations({get:async()=>({docs:rows.shift().map(x=>({data:()=>x}))})},r,{uid:'u'},{action:'ops-read',history:true});
 assert.deepEqual(result.bills,[]);
});

test('reservations prevent overlaps, allow adjacent slots and release a cancellation',async()=>{
 const {go}=setup();
 const first={id:randomUUID(),kind:'booking',name:'BB',qty:2,table:'Bay  2',time:Date.now()+3600000,duration:60};
 await go(first);
 const second={...first,id:randomUUID(),name:'AB',table:'bay 2',time:first.time+30*60000};
 await assert.rejects(go(second),/already reserved/);
 await go({...second,id:randomUUID(),time:first.time+60*60000});
 await go({kind:'advance',target:first.id,state:'Cancelled'});
 await go({...second,duration:30});
 await assert.rejects(go({...second,id:randomUUID(),duration:-15}));
});
test('a physical count corrects stock and recipe removal stops deductions',()=>{
 const rows=[{kind:'purchase',name:'milk',unit:'ml',qty:500,paise:4000},
 {kind:'recipe',dish:'t',name:'milk',unit:'ml',qty:100},
 {kind:'count',name:'milk',unit:'ml',qty:440,reason:'Closing check'},
 {kind:'recipe',dish:'t',name:'milk',unit:'ml',qty:0}].map((x,at)=>({...entry(x,menu,policy),at}));
 rows.push({...entry(sale,menu,policy),at:10,state:'Paid'});
 const result=analyse(rows,[],day(0));
 assert.equal(result.stock.get('milk / ml').qty,440);
 assert.equal(result.unknown,1);
 assert.throws(()=>entry({kind:'count',name:'milk',unit:'ml',qty:-2,reason:'Audit'},menu,policy));
});
test('owner history follows snapshot cursors past 400 events with matching times',async()=>{
 const docs=Array.from({length:451},(_,i)=>({id:String(i),exists:true,data:()=>({at:1,kind:'expense',paise:100,by:'sensitive'})}));
 const log={doc:id=>docs[+id],orderBy(){let start=0;return {startAfter(d){start=+d.id+1;return this},limit(n){return {docs:docs.slice(start,start+n)}}}}};
 const tx={get:async ref=>ref},r={collection:()=>log};
 const rows=[];let after;
 do{
 const result=await operations(tx,r,{}, {action:'ops-read',section:'Insights',after});
 rows.push(...result.events);after=result.next;
 }while(after);
 assert.equal(new Set(rows.map(d=>d.id)).size,451);
 assert.ok(rows.every(d=>!d.by));
});
test('receipt cursor must belong to the same venue',async()=>{
 const ref={where(){return this},orderBy(){return this},doc(){return {exists:true,data:()=>({restaurantId:'elsewhere'})}}};
 const r={id:'abc',collection:()=>ref,firestore:{collection:()=>ref}};
 await assert.rejects(operations({get:async d=>d},r,{}, {action:'ops-read',section:'Stock',receipts:true,from:10,after:'abc'}),/Records changed/);
});
test('kitchen notes are validated and remain visible on the shared ticket',async()=>{
 const {go,tx,r}=setup();
 await go({...sale,note:'No sugar'});
 const result=await kitchen(tx,r,{},false);
 assert.equal(result.tickets[0].note,'No sugar');
 assert.throws(()=>entry({...sale,note:'x'.repeat(66)},menu,policy));
});

test('cashier reads open tickets and recent receipts without reading the full event history',async()=>{
 const {tx,r,go}=setup();
 await go(sale);
 const collection=r.collection;
 r.collection=name=>({...collection(name),orderBy(field,direction){assert.equal(field,'paidAt');assert.equal(direction,'desc');return {limit:n=>{assert.equal(n,20);return {docs:[]}}}}});
 const get=tx.get;
 tx.get=q=>q.docs?q:get(q);
 for(const section of ['Kitchen','Counter']){
  const result=await operations(tx,r,{}, {action:'ops-read',section});
  assert.equal(result.events.length,1);
  assert.equal(result.events[0].channel,'Delivery');
  assert.ok(!('digest' in result.events[0]));
 }
});
test('stock shortage prevents a confident profit estimate',()=>{
 const items=[{at:1,kind:'purchase',qty:5,unit:'g',name:'tea',paise:50},{at:2,kind:'recipe',dish:'t',name:'tea',qty:5,unit:'g'},{...entry(sale,menu,policy),at:3,state:'Paid'}];
 assert.equal(analyse(items,[],day(0)).unknown,1);
});

test('directory, active employee checks, attendance and editing preserve separate account access',async()=>{
 const {go,docs}=setup();
 const person={kind:'employee',name:'c01',display:'Kiran',job:'Barista',status:'Active'};
 await go(person);
 await assert.rejects(go(person));
 await go({kind:'shift',name:'C01',direction:'In'});
 await assert.rejects(go({...person,version:1,status:'Inactive'}),/Clock/);
 await go({kind:'shift',name:'C01',direction:'Out'});
 await go({...person,version:1,status:'Inactive'});
 await assert.rejects(go({kind:'shift',name:'C01',direction:'In'}),/inactive/);
 await assert.rejects(go({...person,version:1}),/changed/);
 assert.ok(![...docs.keys()].some(k=>k.startsWith('members/')||k.startsWith('userProfiles/')));
});
test('employee shifts can cross midnight, cannot overlap and can be cancelled',async()=>{
 const {go}=setup();
 const first={id:randomUUID(),kind:'schedule',name:'aa',title:'Kitchen',start:Date.parse(day(Date.now()+86400000)+'T23:00:00+05:30')};
 first.end=first.start+3*3600000;
 await assert.rejects(go(first),/active employee/);
 await go({kind:'employee',name:'AA',display:'Sim',job:'Cook',status:'Active'});
 await go(first);
 const next={...first,id:randomUUID(),start:first.start+3600000};
 await assert.rejects(go(next),/overlapping/);
 await go({kind:'advance',target:first.id,state:'Cancelled'});
 await go(next);
 await assert.rejects(go({...first,id:randomUUID(),end:first.start}));
});
test('assigned tasks can only be completed once',async()=>{
 const {go,docs}=setup();
 await go({kind:'employee',name:'AA',display:'Sam',job:'Host',status:'Active'});
 const id=randomUUID();
 await go({kind:'task',id,name:'aa',title:'Prepare terrace',start:Date.now()+60000});
 await assert.rejects(go({kind:'advance',target:id,state:'Done'},'kitchen-step'));
 await go({kind:'advance',target:id,state:'Done'});
 assert.equal(docs.get('operationEvents/'+id).state,'Done');
 await assert.rejects(go({kind:'advance',target:id,state:'Done'}));
});
test('drawer uses paise, handles removals and rejects missing or invalid counted cash',()=>{
 const src=require('fs').readFileSync(require.resolve('../restaurant-portal.js'),'utf8');
 const calc=require('vm').runInNewContext('('+src.slice(src.indexOf('function drawerDifference'),src.indexOf('function cashCheck('))+')');
 assert.equal(calc(10005,['50','10','5','155.05']).difference,0);
 assert.equal(calc(25000,['50','','10','280']).difference,-1000);
 assert.equal(calc(10000,['','','','105']).difference,500);
 assert.equal(calc(5000,['','','','']),null);assert.equal(calc(5000,['','','','-1']),null);
});
test('homepage explains all operations tabs, payments and offline limits',()=>{
 const page=require('fs').readFileSync(require.resolve('../index.html'),'utf8');
 for(const text of ['Employees','Shifts','Bookings','Loyalty','Insights','kitchen notes','cash','UPI','physical count','draft','Team access'])assert.ok(page.includes(text),text);
});
