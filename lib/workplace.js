'use strict';
const crypto=require('node:crypto');
const {day,operations}=require('./operations');
const {hasVenueEntitlement,memberSessionCurrent}=require('./pilot-access');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
function check(ok,msg='Review the information and try again.',status=400){
 if(!ok)throw Object.assign(Error(msg),{status});
}
function label(x){check(typeof x==='string'&&x.trim()&&x.length<=80&&!/[\x00-\x1f]/.test(x));return x.trim()}
function code(x){const c=label(x).toUpperCase();check(/^[A-Z0-9_-]{1,24}$/.test(c));return c}
function amt(n){check(Number.isSafeInteger(n)&&n>0&&n<=100000000,'Enter a positive amount.');return n}
function date(x){
 check(typeof x==='string'&&/^20\d\d-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x,'Choose a valid date.');
 return x;
}
const worker=(r,name)=>r.collection('operationEmployees').doc(hash(name.toLowerCase()));
const link=(r,uid)=>r.collection('employeeLinks').doc(hash(uid));
const kinds={
 Payroll:['employee','shift','rate','advancePay','wages'],
 Leave:['employee','leave','schedule'],Suppliers:['supplier','purchaseOrder','supplierPayment'],
 Checklist:['checkItem','checkDone'],Expiry:['batch'],Petty:['petty'],Access:['employee'],
 Reorder:['reorder'],Alerts:['batch','task','leave','purchaseOrder','checkItem','checkDone']
};
function ownerAllowed(v,m,user){
 return !!(v&&m?.role==='owner'&&v.ownerUid===user.uid&&user.email_verified===true&&hasVenueEntitlement(v)&&memberSessionCurrent(m,user));
}
function safeRow(d){const {by,digest,...row}=d.data();return {...row,id:d.id}}
async function branches(tx,r,user,now){
 const db=r.firestore,all=await tx.get(db.collection('restaurants').where('ownerUid','==',user.uid));
 const results=[],start=Date.parse(day(now)+'T00:00:00+05:30');
 for(const venue of all.docs){
  const v=venue.data(),m=(await tx.get(venue.ref.collection('members').doc(user.uid))).data();
  if(!ownerAllowed(v,m,user))continue;
  const receipts=await tx.get(db.collection('invoices').where('restaurantId','==',venue.id).where('settledAt','>=',new Date(start)).where('settledAt','<',new Date(start+86400000)));
  let count=0,total=0,cash=0;
  for(const d of receipts.docs){
   const b=d.data();if(b.restaurantId!==venue.id||b.currency!=='INR'||b.paymentStatus!=='paid')continue;
   const n=Math.round(b.total*100);check(Number.isSafeInteger(n)&&n>=0,'An invoice needs review.');
   total+=n;count++;
   if(b.payments?.length){for(const p of b.payments)if(p.method==='cash')cash+=p.amount}
   else if(b.paymentMethod==='cash')cash+=n;
  }
  results.push({id:venue.id,name:v.name||venue.id,count,total,cash});
 }
 return {branches:results,day:day(now)};
}
async function workplace(tx,r,user,body,venue,member){
 const {action,section,entry:x}=body,now=Date.now(),today=day(now);
 const self=action==='my-read'||action==='my-write';
 const log=r.collection('operationEvents');
 let mine;
 if(self){
  check(member?.role==='staff'&&user.staff===true&&user.restaurantId===r.id&&memberSessionCurrent(member,user)&&hasVenueEntitlement(venue),'Staff sign-in required.',403);
  const binding=(await tx.get(link(r,user.uid))).data();
  check(binding?.code,'Ask the owner to link this login under Employees → Access.',403);
  mine=(await tx.get(worker(r,binding.code))).data();
  check(mine?.status==='Active'&&mine.uid===user.uid,'Employee link no longer active.',403);
 }else check(ownerAllowed(venue,member,user),'Verified owner required.',403);
 if(action==='work-read'||action==='my-read'){
  if(!self&&section==='Branches')return branches(tx,r,user,now);
  if(!self&&section==='Access'){
   const [staff,people]=await Promise.all([tx.get(r.collection('members').where('role','==','staff')),tx.get(r.collection('operationEmployees'))]);
   return {staff:staff.docs.map(d=>({uid:d.id,title:d.data().displayName||d.data().email||d.id})),people:people.docs.map(d=>({code:d.data().name,display:d.data().display,status:d.data().status,uid:d.data().uid||null}))};
  }
  check(self||Object.hasOwn(kinds,section),'Unknown section.');
  let q=self?log.where('name','==',mine.name):log.where('kind','in',kinds[section]);
  if(body.after){
   check(typeof body.after==='string'&&/^[a-f0-9-]{36}$/.test(body.after));
   const cur=await tx.get(log.doc(body.after));
   check(cur.exists&&(self?cur.data().name===mine.name:kinds[section].includes(cur.data().kind)));
   q=q.startAfter(cur);
  }
  const snap=await tx.get(q.limit(151)),rows=snap.docs.slice(0,150);
  const events=rows.map(safeRow).filter(x=>!self||['shift','schedule','task','leave'].includes(x.kind));
  return {events,next:snap.docs.length>150?rows[149].id:null,day:today,...(self?{name:mine.name,display:mine.display}:{})};
 }
 check(['work-write','my-write'].includes(action)&&x&&typeof x.id==='string'&&/^[a-f0-9-]{36}$/.test(x.id));
 if(self&&x.kind==='shift')return operations(tx,r,user,{action:'ops-write',entry:{id:x.id,kind:'shift',name:mine.name,direction:x.direction}},venue);
 if(self&&x.kind==='complete'){
  check(typeof x.target==='string'&&/^[a-f0-9-]{36}$/.test(x.target));
  const target=(await tx.get(log.doc(x.target))).data();
  check(target?.kind==='task'&&target.name===mine.name,'This is not your assignment.',403);
  return operations(tx,r,user,{action:'ops-write',entry:{id:x.id,kind:'advance',target:x.target,state:'Done'}},venue);
 }
 check(!self||x.kind==='leave','Only personal attendance, tasks and leave are available.',403);
 const ref=log.doc(x.id),prev=await tx.get(ref),digest=hash(JSON.stringify(x));
 if(prev.exists){check(prev.data().by===user.uid&&prev.data().digest===digest,'Request conflict.',409);return {saved:true}}
 const kind=x.kind,row={kind,day:today,at:now,by:user.uid,digest};
 let paymentKey;
 if(['wages','advancePay','supplierPayment'].includes(kind)){
  const scope=kind==='supplierPayment'?'invoice:'+label(x.target):'staff:'+code(x.name)+':'+label(x.month);
  const normalized=label(x.reference).toLowerCase().replace(/\s+/g,' ');
  paymentKey=r.collection('workPaymentRefs').doc(hash(scope+'|'+normalized));
  check(!(await tx.get(paymentKey)).exists,'That payment reference has already been recorded. Check the history.',409);
 }
 if(['rate','advancePay','wages','leave','link'].includes(kind)){
  row.name=self?mine.name:code(x.name);
  const person=worker(r,row.name),p=(await tx.get(person)).data();
  check(p&&(p.status==='Active'||['rate','wages'].includes(kind)||(kind==='link'&&!x.uid)),'Select an active employee.');
  if(kind==='link'){
   const uid=x.uid;
   check(typeof uid==='string'&&uid.length<=128&&!uid.includes('/')&&uid!=='.'&&uid!=='..');
   if(uid){
    const [login,binding]=await tx.getAll(r.collection('members').doc(uid),link(r,uid));
    check(login.data()?.role==='staff'&&(!binding.exists||binding.data().code===row.name),'Select an unlinked staff login.');
   }
   if(p.uid&&p.uid!==uid)tx.delete(link(r,p.uid));
   if(uid)tx.set(link(r,uid),{code:row.name});
   tx.update(person,{uid:uid||null});row.login=uid||null;
  }else if(kind==='leave'){
   row.from=date(x.from);row.until=date(x.until);row.reason=label(x.reason);row.state='Pending';
   check(row.from>=today&&row.until>=row.from&&Date.parse(row.until)-Date.parse(row.from)<=365*86400000,'Check leave dates.');
   const requests=await tx.get(log.where('name','==',row.name));
   check(!requests.docs.some(d=>{const b=d.data();return b.kind==='leave'&&['Approved','Pending'].includes(b.state)&&b.from<=row.until&&b.until>=row.from}),'Leave already requested for those dates.');
   tx.update(person,{lastLeave:x.id});
  }else{
   check(typeof x.month==='string'&&/^20\d\d-(0[1-9]|1[012])$/.test(x.month),'Choose the payroll month.');
   row.month=x.month;row.paise=amt(x.paise);
   if(kind==='rate'){check(['Monthly','Hourly'].includes(x.basis));row.basis=x.basis}
   else row.reference=label(x.reference);
  }
 }else if(kind==='supplier'){
  row.title=label(x.title);row.contact=label(x.contact);
 }else if(kind==='petty'){
  row.title=label(x.title);row.paise=amt(x.paise);row.direction=x.direction;
  check(['In','Out'].includes(row.direction));
 }else if(kind==='checkItem'){
  row.title=label(x.title);row.phase=x.phase;check(['Opening','Closing'].includes(x.phase));row.state='Active';
 }else if(kind==='batch'){
  row.title=label(x.title);row.batch=label(x.batch);row.expires=date(x.expires);row.state='Open';
 }else if(kind==='reorder'){
  row.ingredient=label(x.ingredient).toLowerCase();row.unit=x.unit;row.minimum=amt(x.minimum);row.targetQty=amt(x.targetQty);
  check(['ml','g','pieces'].includes(row.unit)&&row.targetQty>=row.minimum,'Target must cover the reorder level.');
 }else{
  check(typeof x.target==='string'&&/^[a-f0-9-]{36}$/.test(x.target));
  const target=log.doc(x.target),old=(await tx.get(target)).data();check(old,'Refresh this record.');row.target=x.target;
  if(kind==='decision'){
   check(old.kind==='leave'&&old.state==='Pending'&&['Approved','Declined'].includes(x.state),'Leave already processed.');
   if(x.state==='Approved'){
    const p=worker(r,old.name);await tx.get(p);
    const schedules=await tx.get(log.where('name','==',old.name));
    check(!schedules.docs.some(d=>{const a=d.data();return a.kind==='schedule'&&a.state==='Scheduled'&&day(a.start)<=old.until&&day(a.end-1)>=old.from}),'Reassign or cancel overlapping shifts before approving leave.');
    tx.update(p,{lastDecision:x.id});
   }
   row.state=x.state;tx.update(target,{state:x.state,changed:now});
  }else if(kind==='purchaseOrder'){
   check(old.kind==='supplier');row.supplier=old.title;row.title=label(x.title);row.paise=amt(x.paise);row.paid=0;row.state='Ordered';row.due=date(x.due);
  }else if(kind==='supplierPayment'){
   check(old.kind==='purchaseOrder');row.paise=amt(x.paise);row.reference=label(x.reference);
   const paid=old.paid+row.paise;check(paid<=old.paise,'Payment exceeds the remaining balance.');tx.update(target,{paid});
  }else if(kind==='checkDone'){
   check(old.kind==='checkItem'&&old.state==='Active'&&old.lastDone!==today,'Already checked or archived.');tx.update(target,{lastDone:today});
  }else if(kind==='finish'){
   check((old.kind==='checkItem'&&old.state==='Active')||(old.kind==='purchaseOrder'&&old.state==='Ordered')||(old.kind==='batch'&&old.state==='Open'));
   row.state=old.kind==='checkItem'?'Archived':old.kind==='purchaseOrder'?'Received':'Closed';
   tx.update(target,{state:row.state,changed:now});
  }else failUnknown();
 }
 if(paymentKey)tx.create(paymentKey,{record:x.id,at:now});
 tx.create(ref,row);return {saved:true};
}
function failUnknown(){check(false,'Unsupported operation.')}
module.exports={workplace,ownerAllowed};
