'use strict';
const crypto=require('node:crypto');
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status})};
function verify(ok,message='Review the details.'){if(!ok)fail(message)}
const key=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(x);
function label(x){
 verify(typeof x==='string'&&x.trim()&&x.length<=64&&!/[\x00-\x1f]/.test(x));
 return x.trim();
}
function amount(n,max=100000000){
 verify(Number.isSafeInteger(n)&&n>0&&n<=max,'Enter a positive amount within the limit.');
 return n;
}
function choice(value,options){verify(options.includes(value));return value}
const day=ms=>new Date(ms+19800000).toISOString().slice(0,10);
function entry(x,menu,policy,now){
 const kind=x.kind;
 switch(kind){
 case 'expense':return {kind,name:label(x.name),paise:amount(x.paise)};
 case 'purchase':case 'waste':case 'count':case 'recipe':{
  const item={kind,name:label(x.name).toLowerCase(),unit:choice(x.unit,['g','ml','pieces']),qty:(kind==='count'||kind==='recipe')&&x.qty===0?0:amount(x.qty)};
  if(kind==='count')item.reason=label(x.reason);
  if(kind==='purchase')item.paise=amount(x.paise);
  if(kind==='recipe'){
   verify(key(x.dish)&&menu.has(x.dish),'Choose a menu item.');
   item.dish=x.dish;item.title=menu.get(x.dish).name;
  }
  return item;
 }
 case 'employee':{
  const name=label(x.name).toUpperCase();
  verify(/^[A-Z0-9_-]{1,24}$/.test(name),'Use a short staff code with letters, numbers, hyphens or underscores.');
  return {kind,name,display:label(x.display),job:label(x.job),status:choice(x.status,['Active','Inactive'])};
 }
 case 'schedule':case 'task':{
  const start=x.start;
  verify(Number.isSafeInteger(start)&&start>now&&start<=now+366*86400000,'Choose a future time within one year.');
  const base={kind,name:label(x.name).toUpperCase(),start,title:label(x.title)};
  if(kind==='task')return {...base,state:'Open'};
  verify(Number.isSafeInteger(x.end)&&x.end>start&&x.end-start<=86400000,'Choose an end after the start, within 24 hours.');
  return {...base,end:x.end,state:'Scheduled'};
 }
 case 'shift':return {kind,name:label(x.name),direction:choice(x.direction,['In','Out'])};
 case 'booking':verify(Number.isSafeInteger(x.time)&&x.time>now&&x.time<=now+366*86400000,'Choose a future date within a year.');
  return {kind,name:label(x.name),time:x.time,duration:choice(x.duration??90,[30,60,90,120,150,180,240]),qty:amount(x.qty,300),table:label(x.table).replace(/\s+/g,' ')};
 case 'sale':{
  verify(Array.isArray(x.items)&&x.items.length&&x.items.length<=30,'Choose 1 to 30 dishes.');
  const seen=new Set();
  const items=x.items.map(line=>{
   const p=menu.get(line.id);
   verify(p&&p.available!==false&&Number.isSafeInteger(p.price)&&p.price===line.price&&!seen.has(line.id),'Menu changed. Review the order.');
   seen.add(line.id);
   const quantity=amount(line.qty,100);
   return {id:line.id,name:p.name,quantity,unitPrice:p.price,lineTotal:p.price*quantity};
  });
  const subtotal=items.reduce((s,l)=>s+l.lineTotal,0);
  const priced=require('./charges').totals(subtotal,policy.rules);
  verify(priced.totalPaise===x.totalPaise&&policy.revision===x.revision,'Charges changed. Review the order.');
  return {kind,note:x.note?label(x.note):'',channel:choice(x.channel,['Takeaway','Delivery','Counter']),member:x.member?label(x.member).toUpperCase():'',items,...priced};
 }
 default:fail('Unknown entry.');
 }
}
// A compact venue-local index keeps open tickets independent of the 400-event history.
async function openIndex(tx,r){
 const ref=r.collection('counters').doc('openTickets');
 const saved=(await tx.get(ref)).data();
 if(saved)return {ref,...saved};
 const old=await tx.get(r.collection('operationEvents').where('kind','==','sale'));
 const ids=old.docs.filter(d=>!['Paid','Cancelled'].includes(d.data().state)).map(d=>d.id);
 return {ref,ids,revision:0};
}
async function kitchen(tx,r,input,manager){
 const {ref,ids,revision}=await openIndex(tx,r);
 const result={revision,day:day(Date.now())};
 const log=r.collection('operationEvents');
 if(!revision||revision!==input.revision){
  const rows=ids.length?await tx.getAll(...ids.map(id=>log.doc(id))):[];
  result.tickets=rows.filter(d=>d.exists&&d.data().kind==='sale'&&!['Cancelled','Paid'].includes(d.data().state)).map(d=>{
   const x=d.data();
   return {id:d.id,state:x.state||'New',at:x.at,channel:x.channel,note:x.note||'',
    items:x.items.map(({name,quantity})=>({name,quantity})),...(manager?{totalPaise:x.totalPaise}:{})};
  }).sort((a,b)=>a.at-b.at);
 }
 if(manager&&input.day!==result.day){
  const start=Date.parse(result.day+'T00:00:00+05:30');
  const rows=await tx.get(log.where('paidAt','>=',start));
  result.legacy=rows.docs.map(d=>d.data()).filter(x=>x.kind==='sale'&&x.state==='Paid'&&!x.invoiceId&&day(x.paidAt)===result.day)
   .map(x=>({method:x.method,amount:x.totalPaise}));
 }
 if(!revision){result.revision=1;tx.set(ref,{ids,revision:1})}
 return result;
}
async function invoice(tx,r,user,venue,id,sale,method,now){
 const invoiceId='pos_'+crypto.createHash('sha256').update(r.id+'|'+id).digest('hex');
 const ref=r.firestore.collection('invoices').doc(invoiceId);
 const counter=r.collection('counters').doc('invoices');
 const [existing,sequence]=await tx.getAll(ref,counter);
 verify(!existing.exists,'Receipt exists. Refresh before continuing.');
 const last=sequence.data()?.lastNumber??0;
 verify(Number.isSafeInteger(last)&&last>=0,'Invalid receipt sequence.');
 const number='TR-'+r.id.toUpperCase().slice(0,8)+'-'+String(last+1).padStart(6,'0');
 const total=sale.items.reduce((sum,p)=>sum+p.unitPrice*p.quantity,0);
 verify(total===sale.subtotal&&sale.items.every(p=>p.lineTotal===p.quantity*p.unitPrice)&&
  total*100+sale.charges.reduce((sum,c)=>sum+c.amountPaise,0)===sale.totalPaise&&
  Math.round(sale.total*100)===sale.totalPaise,'Ticket totals do not match. Review before accepting payment.');
 const at=new Date(now),paymentMethod=method.toLowerCase();
 const {showWatermark}=await require('./menu-presentation').readPresentation(r.firestore,venue,tx);
 tx.set(counter,{lastNumber:last+1,updatedAt:at},{merge:true});
 tx.create(ref,{invoiceId,invoiceNumber:number,restaurantId:r.id,restaurantName:venue.name||'Restaurant',
  restaurantEmail:venue.email||'',showWatermark,source:'counter',counterTicket:id,tableId:sale.channel,
  currency:'INR',subtotal:sale.subtotal,charges:sale.charges,total:sale.total,totalPaise:sale.totalPaise,
  orderCount:1,orders:[{orderId:id,items:sale.items,total:sale.subtotal}],paymentStatus:'paid',paymentMethod,
  payments:[{method:paymentMethod,amount:sale.totalPaise,by:user.uid,at:now,reference:null}],
  settledBy:user.uid,settledAt:at,createdAt:at,deliveryEmailStatus:venue.email?'daily_pending':'missing_destination'});
 return {invoiceId,invoiceNumber:number};
}
// Snapshot cursors retain equal timestamps and are resolved in the authenticated venue.
async function historyPage(tx,r,log,input,now){
 const kind=choice(input.section,['Bookings','Expenses','Shifts','Stock','Insights','Loyalty','Employees']);
 const filter={Employees:['employee','task','schedule','shift'],Bookings:'booking',Expenses:'expense',Shifts:'shift',Loyalty:'sale'}[kind];
 const receipts=input.receipts===true;
 verify(!receipts||kind==='Stock'||kind==='Insights');
 const source=receipts?r.firestore.collection('invoices'):log;
 let query;
 if(receipts){
  const from=input.from;
  verify(Number.isSafeInteger(from)&&from>0&&from<=now);
  query=source.where('restaurantId','==',r.id).where('settledAt','>=',new Date(from)).orderBy('settledAt','desc');
 }else query=filter?log.where('kind',Array.isArray(filter)?'in':'==',filter):log.orderBy('at','desc');
 if(input.after){
  verify(key(input.after));
  const cursor=await tx.get(source.doc(input.after));
  verify(cursor.exists&&(!receipts||cursor.data().restaurantId===r.id)&&(!filter||[filter].flat().includes(cursor.data().kind)),'Records changed. Refresh and try again.');
  query=query.startAfter(cursor);
 }
 const size=receipts?50:200;
 const page=await tx.get(query.limit(size+1)),docs=page.docs.slice(0,size);
 const next=page.docs.length>size?docs.at(-1).id:null;
 if(receipts){
  const bills=[];
  for(const d of docs){
   const b=d.data();
   if(b.restaurantId!==r.id||b.source==='counter'||b.paymentStatus!=='paid'||b.currency!=='INR')continue;
   bills.push({time:b.settledAt.toMillis(),subtotal:b.subtotal??b.total,items:b.orders.flatMap(o=>o.items.map(i=>({id:i.id||'',name:i.name,quantity:i.quantity})))});
  }
  return {bills,next};
 }
 const events=docs.map(d=>{const {digest,by,...row}=d.data();return {...row,id:d.id}});
 return {events:events.filter(x=>['sale','recipe','count','waste','purchase','expense','shift','task','schedule','employee','booking'].includes(x.kind)),next,start:Date.parse(day(now)+'T00:00:00+05:30')};
}
async function operations(tx,r,user,input,venue){
 const log=r.collection('operationEvents'),now=Date.now();
 if(input.action==='ops-read'){
  if(input.section==='Counter'||input.section==='Kitchen'){
   const {ids}=await openIndex(tx,r);
   const active=ids.length?await tx.getAll(...ids.map(id=>log.doc(id))):[];
   const recent=input.section==='Counter'?(await tx.get(log.orderBy('paidAt','desc').limit(20))).docs:[];
   return {events:[...active,...recent].filter(d=>d.exists&&d.data().kind==='sale').map(d=>{
    const {by,digest,...sale}=d.data();return {...sale,id:d.id};
   }),limited:false};
  }
  if(input.section)return historyPage(tx,r,log,input,now);
  const q=await tx.get(log.orderBy('at','desc').limit(401));
  const events=q.docs.slice(0,400).map(d=>({...d.data(),id:d.id}));
  if(input.history!==true){
   const {ids}=await openIndex(tx,r);
   const missing=ids.filter(id=>!events.some(x=>x.id===id));
   if(missing.length)for(const d of await tx.getAll(...missing.map(id=>log.doc(id))))if(d.exists)events.push({...d.data(),id:d.id});
   return {events,limited:q.docs.length>400};
  }
  const start=Math.min(Date.parse(day(now)+'T00:00:00+05:30'),events.at(-1)?.at||now);
  const receipts=await tx.get(r.firestore.collection('invoices').where('restaurantId','==',r.id)
    .where('settledAt','>=',new Date(start)).orderBy('settledAt','desc').limit(401));
  const bills=receipts.docs.slice(0,400).map(d=>d.data()).filter(b=>b.restaurantId===r.id&&b.source!=='counter'&&b.paymentStatus==='paid'&&b.currency==='INR')
   .map(b=>({time:b.settledAt.toMillis(),subtotal:b.subtotal??b.total,
    items:b.orders.flatMap(o=>o.items.map(i=>({id:i.id||'',name:i.name,quantity:i.quantity})))}));
  return {events,bills,limited:q.docs.length>400||receipts.docs.length>400};
 }
 const x=input.entry;
 verify(x&&typeof x==='object'&&typeof x.id==='string'&&/^[a-f0-9-]{36}$/.test(x.id));
 const ref=log.doc(x.id),old=await tx.get(ref);
 const digest=crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
 if(old.exists){
  if(old.data().digest!==digest||old.data().by!==user.uid)fail('Request conflict.',409);
  return {saved:true,id:x.id};
 }
 let row,queue,receipt;
 if(x.kind==='advance'){
  verify(key(x.target));
  const target=log.doc(x.target),prev=(await tx.get(target)).data();
  verify(prev&&['sale','booking','task','schedule'].includes(prev.kind),'Record unavailable.');
  if(input.action==='kitchen-step')verify(prev.kind==='sale'&&['Preparing','Ready'].includes(x.state),'Kitchen stage required.');
  if(prev.kind==='sale')queue=await openIndex(tx,r);
  const next=prev.kind==='task'?{Open:['Done','Cancelled']}:prev.kind==='schedule'?{Scheduled:['Cancelled']}:prev.kind==='booking'?{Booked:['Seated','Cancelled']}:
   {New:['Preparing','Cancelled'],Preparing:['Ready','Cancelled'],Ready:['Paid','Cancelled']};
  const state=prev.state||(prev.kind==='booking'?'Booked':'New');
  verify(Object.hasOwn(next,state)&&next[state].includes(x.state),'Status changed. Refresh first.');
  row={kind:'advance',target:x.target,state:x.state};
  if(x.state==='Paid')row.method=choice(x.method,['Cash','UPI','Card']);
  if(row.method)receipt=await invoice(tx,r,user,venue,x.target,prev,row.method,now);
  tx.update(target,{state:x.state,changed:now,...receipt,...(row.method?{method:row.method,paidAt:now}:{})});
 }else{
  const menu=new Map();let policy;
  if(x.kind==='recipe'||x.kind==='sale'){
   const ids=x.kind==='recipe'?[x.dish]:Array.isArray(x.items)?x.items.map(l=>l?.id):[];
   verify(ids.length>0&&ids.length<=30&&ids.every(key));
   const docs=await tx.getAll(...ids.map(id=>r.collection('menuItems').doc(id)));
   for(const d of docs)if(d.exists)menu.set(d.id,d.data());
   if(x.kind==='sale')policy=require('./charges').policy((await tx.get(r.collection('privateSettings').doc('checkout'))).data());
  }
  row=entry(x,menu,policy,now);
  if(x.kind==='sale'){queue=await openIndex(tx,r);row.state='New';queue.ids.push(x.id)}
  if(['shift','employee','task','schedule'].includes(row.kind)){
   const hash=crypto.createHash('sha256').update(row.name.toLowerCase()).digest('hex');
   const worker=r.collection('operationEmployees').doc(hash);
   const employee=(await tx.get(worker)).data();
   if(row.kind==='employee'){
    verify(!employee||x.version===employee.version,'That staff code is already used or has changed. Refresh and edit the existing record.');
    if(row.status==='Inactive'){
     const clock=await tx.get(r.collection('operationShifts').doc(hash));
     verify(clock.data()?.direction!=='In','Clock this employee out first.');
    }
    row.version=(employee?.version||0)+1;
    tx.set(worker,{...row,updatedAt:now},{merge:true});
   }else if(row.kind!=='shift'){
    verify(employee?.status==='Active','Choose an active employee.');
    if(row.kind==='schedule'){
     const absences=await tx.get(log.where('name','==',row.name));
     verify(!absences.docs.some(d=>{const a=d.data();return a.kind==='leave'&&a.state==='Approved'&&day(row.start)<=a.until&&day(row.end-1)>=a.from}),'Employee has approved leave on this date.');
     const scheduled=await tx.get(log.where('start','>',row.start-86400000).where('start','<',row.end));
     verify(!scheduled.docs.some(d=>{
      const x=d.data();
      return x.kind==='schedule'&&x.name===row.name&&x.state!=='Cancelled'&&x.end>row.start;
     }),'This employee has an overlapping shift.');
     tx.update(worker,{lastSchedule:x.id});
    }
   }else verify(!employee||employee.status==='Active'||row.direction==='Out','This employee is inactive.');
  }
  if(x.kind==='shift'){
   const clock=r.collection('operationShifts').doc(crypto.createHash('sha256').update(row.name.toLowerCase()).digest('hex'));
   const previous=(await tx.get(clock)).data();
   verify((previous?.direction||'Out')!==row.direction,'Check the last clock entry.');
   if(row.direction==='Out'){row.startedAt=previous.at;row.minutes=Math.round((now-previous.at)/60000)}
   tx.set(clock,{at:now,direction:row.direction});
  }
  if(x.kind==='booking'){
   const lock=r.collection('operationBookingLocks').doc(crypto.createHash('sha256').update(row.table.toLowerCase()).digest('hex'));
   await tx.get(lock);
   const booked=await tx.get(log.where('time','>',row.time-240*60000).where('time','<',row.time+row.duration*60000));
   verify(!booked.docs.some(d=>{
    const b=d.data();
    return b.table.trim().replace(/\s+/g,' ').toLowerCase()===row.table.toLowerCase()&&b.state!=='Cancelled'&&b.time+(b.duration||90)*60000>row.time;
   }),'This table is already reserved during that time.');
   tx.set(lock,{last:x.id});
  }
 }
 if(queue){
  const ids=['Paid','Cancelled'].includes(x.state)&&x.kind==='advance'?queue.ids.filter(i=>i!==x.target):queue.ids;
  tx.set(queue.ref,{ids,revision:queue.revision+1});
 }
 tx.create(ref,{...row,at:now,day:day(now),by:user.uid,digest});
 return {saved:true,id:x.id,...receipt};
}
module.exports={operations,entry,day,kitchen};
