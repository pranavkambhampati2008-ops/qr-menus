'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {workplace}=require('../lib/workplace'),{operations,day}=require('../lib/operations');
const {payroll,restock,alerts}=require('../workplace');
function fixture(){
 const docs=new Map(),owner={uid:'boss',email_verified:true},staff={uid:'staff1',staff:true,restaurantId:'a'};
 const venue={ownerUid:'boss',status:'active',subscriptionStatus:'active'};
 const db={collection:path=>query(path)};
 function doc(path){
  return {path,id:path.split('/').at(-1),collection:k=>query(path+'/'+k),firestore:db};
 }
 function query(path,filters=[]){
  return {path,filters,doc:id=>doc(path+'/'+id),where:(k,o,v)=>query(path,[...filters,[k,o,v]]),limit(){return this}};
 }
 const snap=ref=>({exists:docs.has(ref.path),id:ref.id,data:()=>docs.get(ref.path),ref});
 const tx={
  get:ref=>{
   if(!ref.filters)return snap(ref);
   return {docs:[...docs.keys()].filter(k=>k.startsWith(ref.path+'/')&&!k.slice(ref.path.length+1).includes('/')).map(k=>snap(doc(k))).filter(d=>ref.filters.every(([key,o,v])=>{
    const a=d.data()[key];return o==='=='?a===v:o==='in'?v.includes(a):o==='>'?a>v:o==='>='?a>=v:a<v;
   }))};
  },getAll:(...refs)=>refs.map(snap),create:(r,v)=>{assert.ok(!docs.has(r.path));docs.set(r.path,v)},set:(r,v,opts)=>docs.set(r.path,opts?.merge?{...docs.get(r.path),...v}:v),
  delete:r=>docs.delete(r.path),update:(r,v)=>docs.set(r.path,{...docs.get(r.path),...v})
 };
 const r=doc('restaurants/a');
 docs.set(r.path,venue);docs.set('restaurants/a/members/boss',{role:'owner'});docs.set('restaurants/a/members/staff1',{role:'staff'});
 const run=(body,user=owner)=>workplace(tx,r,user,body,venue,docs.get('restaurants/a/members/'+user.uid));
 const write=(entry,user=owner)=>run({action:user===owner?'work-write':'my-write',entry:{id:randomUUID(),...entry}},user);
 const read=(section,user=owner)=>run({action:user===owner?'work-read':'my-read',section},user);
 const operation=x=>operations(tx,r,owner,{action:'ops-write',entry:{id:randomUUID(),...x}},venue);
 const employee=async name=>operation({kind:'employee',name,display:'Employee '+name,job:'Host',status:'Active'});
 return {docs,write,read,operation,employee,staff,owner,run,venue};
}
test('monthly and hourly worksheets isolate months, closed shifts, advances and payments',async()=>{
 const {write,read,employee}=fixture();await employee('A');
 const month='2026-12';
 for(const [kind,paise] of [['rate',25000],['advancePay',5000],['wages',2000]])await write({kind,name:'A',month,basis:'Hourly',paise,reference:kind});
 const events=(await read('Payroll')).events;
 events.push({kind:'shift',name:'a',day:'2026-12-02',direction:'Out',minutes:90},{kind:'shift',name:'a',day:'2026-11-30',direction:'Out',minutes:540});
 assert.equal(payroll(events,month)[0].due,30500);
 events.push({kind:'rate',month,name:'A',basis:'Monthly',paise:100000,at:Date.now()+10});
 assert.equal(payroll(events,month)[0].due,93000);
});
test('linking scopes self-service to the employee and unlink immediately revokes access',async()=>{
 const {write,read,employee,staff,operation,run}=fixture();
 await employee('A');await employee('B');await assert.rejects(read('Personal',staff));
 await write({kind:'link',name:'A',uid:staff.uid});
 await assert.rejects(write({kind:'link',name:'B',uid:staff.uid}));
 const id=randomUUID(),other=randomUUID();
 for(const [name,key] of [['A',id],['B',other]])await operation({id:key,kind:'task',name,title:'Setup',start:Date.now()+50000});
 await write({kind:'rate',month:'2026-12',name:'A',basis:'Monthly',paise:40000});
 const self=await read('Personal',staff);assert.deepEqual(self.events.map(r=>r.id),[id]);
 await assert.rejects(write({kind:'complete',target:other},staff));await write({kind:'complete',target:id},staff);
 await write({kind:'shift',name:'B',direction:'In'},staff);
 assert.ok((await read('Personal',staff)).events.some(x=>x.kind==='shift'&&x.name==='A'));
 await assert.rejects(run({action:'work-read',section:'Payroll'},staff));
 await write({kind:'link',name:'A',uid:''});await assert.rejects(read('Personal',staff));
});
test('leave approval and shift scheduling reject conflicts in both directions',async()=>{
 const {employee,operation,write,read}=fixture();await employee('A');
 const start=Date.now()+172800000,from=day(start),id=randomUUID(),shift=randomUUID();
 await operation({kind:'schedule',id:shift,name:'A',title:'Counter',start,end:start+3600000});
 await write({kind:'leave',name:'A',id,from,until:from,reason:'Personal'});
 await assert.rejects(write({kind:'leave',name:'A',from,until:from,reason:'Other'}));
 const approve={kind:'decision',target:id,state:'Approved'};
 await assert.rejects(write(approve),/Reassign/);
 await operation({kind:'advance',state:'Cancelled',target:shift});await write(approve);
 await assert.rejects(operation({kind:'schedule',name:'A',title:'Desk',start,end:start+3600000}),/approved leave/);
 assert.ok((await read('Leave')).events.some(e=>e.state==='Approved'));
});
test('supplier partial payments are idempotent and cannot exceed the balance',async()=>{
 const {write,read}=fixture(),supplier=randomUUID(),order=randomUUID();
 await write({kind:'supplier',title:'Farm',contact:'Vendor 1',id:supplier});
 await write({kind:'purchaseOrder',target:supplier,id:order,paise:45000,due:'2026-12-19',title:'Coffee'});
 const p={kind:'supplierPayment',target:order,reference:'T1',paise:30000,id:randomUUID()};
 await write(p);await write(p);await assert.rejects(write({...p,id:randomUUID()}),/already been recorded/);await assert.rejects(write({...p,id:randomUUID(),reference:'T2'}),/exceeds/);
 await write({kind:'finish',target:order});
 const row=(await read('Suppliers')).events.find(x=>x.id===order);assert.equal(row.paid,30000);assert.equal(row.state,'Received');
});
test('checklists reset on the next India date and completed checks cannot repeat',async()=>{
 const {write,read}=fixture(),id=randomUUID();
 await write({kind:'checkItem',phase:'Opening',title:'Floors',id});
 await write({kind:'checkDone',target:id});await assert.rejects(write({kind:'checkDone',target:id}));
 const events=(await read('Checklist')).events;
 assert.equal(alerts(events,Date.now()).length,0);assert.equal(alerts(events,Date.now()+86400000).length,1);
});
test('expiry alerts include due batches and exclude closed ones',async()=>{
 const {write,read}=fixture(),id=randomUUID();
 await write({id,kind:'batch',title:'Milk',batch:'B1',expires:day(Date.now()+86400000)});
 assert.equal(alerts((await read('Alerts')).events,Date.now()).length,1);
 await write({kind:'finish',target:id});assert.equal(alerts((await read('Alerts')).events,Date.now()).length,0);
});
test('petty cash is separate from expenses, positive and limited to owner',async()=>{
 const {write,read,staff}=fixture();
 const row={kind:'petty',title:'Float',direction:'In',paise:50000};
 await write(row);await write({...row,direction:'Out',paise:500});
 await assert.rejects(write({...row,paise:-1}));await assert.rejects(write(row,staff));
 assert.equal((await read('Petty')).events.reduce((s,e)=>s+(e.direction==='In'?1:-1)*e.paise,0),49500);
});
test('reorder uses the correct stock unit and latest target',async()=>{
 const {write,read}=fixture();
 const rule={kind:'reorder',ingredient:'Milk',unit:'ml',minimum:300,targetQty:2000};await write(rule);
 await assert.rejects(write({...rule,targetQty:50}));
 const ev=(await read('Reorder')).events;
 assert.equal(restock(ev,new Map([['milk / ml',{qty:275}]]))[0].buy,1725);
 assert.equal(restock(ev,new Map([['milk / g',{qty:275}]]))[0].buy,null);
 assert.equal(restock(ev,new Map([['milk / ml',{qty:375}]]))[0].buy,0);
});
test('branch comparison omits unrelated or revoked locations and splits cash properly',async()=>{
 const {docs,venue,read}=fixture();
 for(const id of ['b','c','d'])docs.set('restaurants/'+id,{...venue,ownerUid:id==='c'?'else':'boss'});
 docs.set('restaurants/b/members/boss',{role:'owner'});
 for(const id of ['b','c','d'])docs.set('invoices/'+id,{restaurantId:id,total:60,payments:[{amount:2000,method:'cash'},{amount:4000,method:'upi'}],currency:'INR',settledAt:new Date(),paymentStatus:'paid'});
 const b=(await read('Branches')).branches;assert.equal(b.length,2);assert.equal(b[1].cash,2000);assert.equal(b[1].total,6000);
});
test('both portals include the new script and the build publishes only its browser portion',()=>{
 const fs=require('fs'),files=require('../scripts/build-public').publicFiles;
 for(const page of ['staff.html','restaurant-portal.html'])assert.match(fs.readFileSync(page,'utf8'),/src="\/workplace.js"/);
 assert.ok(files.includes('workplace.js'));assert.ok(!files.includes('lib/workplace.js'));
});

test('owner dashboard renders every work section and linked self-service only shows personal records',async()=>{
 const vm=require('node:vm'),fs=require('node:fs');
 class El{
  constructor(tag){this.tag=tag;this.children=[];this.textContent='';this.value='';this.style={}}
  append(...nodes){this.children.push(...nodes)}
  before(x){this.previous=x}
  replaceChildren(...nodes){this.children=nodes}
  setAttribute(){} remove(){}
  all(){return [this,...this.children.flatMap(x=>x.all())]}
  text(){return this.all().map(n=>n.textContent).join(' ')}
 }
 const {employee,write,run,staff,owner,operation}=fixture();
 await employee('A');await write({kind:'link',name:'A',uid:staff.uid});
 await operation({kind:'task',name:'A',title:'Check patio',start:Date.now()+3600000});
 const root=new El('main'),document={createElement:t=>new El(t),head:new El('head')};
 const context={document,navigator:{onLine:true},crypto:require('crypto').webcrypto,AbortSignal,setTimeout,localStorage:{},confirm:()=>true,setInterval:()=>1,clearInterval(){}};
 context.window=context;
 context.fetch=async(path,opt)=>{
  const b=JSON.parse(opt.body),isSelf=b.action.startsWith('my-');
  const data=b.action==='settings'?{rules:[],revision:0}:b.action==='ops-read'?{events:[],bills:[]}:await run(b,isSelf?staff:owner);
  return {ok:true,json:async()=>data};
 };
 vm.createContext(context);
 for(const file of ['workplace.js','operations.js'])vm.runInContext(fs.readFileSync(file,'utf8'),context);
 const db={collection:()=>db,doc:()=>db,get:async()=>({docs:[]})};
 const wait=()=>new Promise(r=>setImmediate(r));
 const stop=context.openOperations({db,user:{uid:'boss',getIdToken:async()=>''},restaurantId:'a',root});
 await wait();
 for(const [name,title] of Object.entries({Payroll:'Monthly pay worksheet',Leave:'Leave requests',Access:'Link staff logins',Checklist:'Daily checklists',Suppliers:'Suppliers and purchases',Petty:'Petty cash book',Expiry:'Batch expiry tracker',Reorder:'Stock reorder list',Alerts:'Owner alerts',Branches:'My branches'})){
  const b=root.all().find(b=>b.tag==='button'&&b.textContent===name);
  assert.ok(b,name);await b.onclick();await wait();assert.ok(root.text().includes(title),name+' '+root.text());
 }
 stop();
 const before=new El('div');
 context.personalDesk({uid:staff.uid,getIdToken:async()=>''},'a',before);
 const personal=before.previous;await personal.all().find(x=>x.tag==='button').onclick();await wait();
 assert.ok(personal.text().includes('Check patio'),personal.text());
 assert.ok(!personal.text().includes('Payroll'));
 await personal.all().find(x=>x.textContent==='Clock in').onclick();await wait();
 assert.ok(personal.text().includes('On duty'));
 context.closePersonalDesk();
});

test('payroll rejects a duplicate reference under a second request id',async()=>{
 const {write,employee}=fixture();await employee('A');
 const row={kind:'wages',month:'2026-12',name:'A',paise:100000,reference:'TX 123'};
 await write(row);await assert.rejects(write({...row,reference:' tx  123 '}),/already been recorded/);
});
