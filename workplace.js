'use strict';
(()=>{
 const day=ms=>new Date(ms+19800000).toISOString().slice(0,10);
 const money=p=>'₹'+(p/100).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
 const when=t=>new Date(t).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'});
 const byTime=(a,b)=>b.at-a.at;
 function payroll(events,month){
  const staff=new Map();
  for(const e of [...events].sort(byTime))if(e.kind==='employee'&&!staff.has(e.name))staff.set(e.name,e);
  return [...staff.values()].map(person=>{
   const records=events.filter(e=>e.name?.toUpperCase()===person.name&&(e.month===month||e.kind==='shift'&&e.day.startsWith(month)));
   const rate=records.filter(e=>e.kind==='rate').sort(byTime)[0];
   const minutes=records.filter(e=>e.kind==='shift'&&e.direction==='Out').reduce((n,e)=>n+e.minutes,0);
   const sum=k=>records.filter(e=>e.kind===k).reduce((n,e)=>n+e.paise,0);
   const advances=sum('advancePay'),paid=sum('wages'),gross=rate?(rate.basis==='Hourly'?Math.round(rate.paise*minutes/60):rate.paise):null;
   return {person,rate,minutes,advances,paid,gross,due:gross===null?null:gross-advances-paid};
  });
 }
 function restock(events,stock){
  const seen=new Set(),rows=[];
  for(const x of [...events].sort(byTime)){
   if(x.kind!=='reorder')continue;
   const id=x.ingredient+' / '+x.unit;
   if(seen.has(id))continue;seen.add(id);
   const qty=stock.get(id)?.qty;
   rows.push({id,qty,minimum:x.minimum,target:x.targetQty,buy:qty===undefined?null:qty<=x.minimum?Math.max(0,x.targetQty-Math.max(0,qty)):0});
  }
  return rows;
 }
 function alerts(events,now){
  const list=[],today=day(now);
  for(const x of events){
   if(x.kind==='batch'&&x.state==='Open'&&x.expires<=day(now+3*86400000))list.push((x.expires<today?'Past expiry · ':'Expiry · ')+x.title+' / '+x.batch+' · '+x.expires);
   if(x.kind==='task'&&x.state==='Open'&&x.start<=now)list.push('Overdue task · '+x.name+' · '+x.title);
   if(x.kind==='leave'&&x.state==='Pending')list.push('Leave request · '+x.name+' · '+x.from);
   if(x.kind==='purchaseOrder'&&x.due<=today&&x.paid<x.paise)list.push('Supplier balance · '+x.supplier+' · '+money(x.paise-x.paid));
   if(x.kind==='checkItem'&&x.state==='Active'&&x.lastDone!==today)list.push(x.phase+' · '+x.title);
  }
  return list;
 }
 if(typeof module!=='undefined'){module.exports={payroll,restock,alerts};return}
 const el=(tag,text='')=>{const e=document.createElement(tag);e.textContent=text;return e};
 const btn=(label,fn)=>{const b=el('button',label);b.type='button';b.onclick=fn;return b};
 const sections=['Payroll','Leave','Suppliers','Checklist','Expiry','Petty','Access','Reorder','Alerts','Branches'];
 const style=el('style',`
 .workplace{overflow-wrap:anywhere;min-width:0}
 .workplace article{padding:16px;border:1px solid #82938d77;border-radius:14px;margin:12px 0}
 .workplace form,.wpActions{display:flex;gap:10px;align-items:end;flex-wrap:wrap;margin:10px 0}
 .workplace label{display:grid;gap:6px;flex:1 1 150px;min-width:0;font-size:14px}
 .workplace :is(input,select){width:100%!important;box-sizing:border-box;min-width:0!important;padding:10px;border-radius:9px}
 .workplace button,.wpActions button{width:auto;max-width:100%;padding:10px 14px;margin:3px;cursor:pointer}
 .workplace output{display:block;margin:8px 0;font-weight:bold}
 .workplace h3{margin:4px 0 12px}
 .wpAlert{border:1px solid #b58435;padding:12px;border-radius:12px;margin:10px 0}
 `);
 document.head.append(style);
 function desk(user,restaurantId,root,self=false){
  let active=true,busy=false,current='',cache={},month=day(Date.now()).slice(0,7),stock=null,previous='',refreshVersion=0;
  const box=el('div'),notice=el('output'),content=el('div'),alertBox=el('div');
  box.className='workplace';notice.setAttribute('aria-live','polite');box.append(notice,content);
  const actions=(...nodes)=>{const n=el('div');n.className='wpActions';n.append(...nodes);return n};
  const add=(...nodes)=>{const card=el('article');card.append(...nodes);content.append(card);return card};
  async function api(action,extra){
   const token=await user.getIdToken();if(!active)throw Error('Workspace closed.');
   const res=await fetch('/api/bills/settle',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({restaurantId,action,...extra}),signal:AbortSignal.timeout(20000)});
   const data=await res.json();if(!res.ok)throw Error(data.error||'Could not load this section.');return data;
  }
  async function read(section){
   let after,events=[],data;
   do{
    data=await api(self?'my-read':'work-read',{section,after});
    events.push(...(data.events||[]));after=data.next;
   }while(after&&active);
   return {...data,events:events.sort(byTime)};
  }
  async function reload(){
   const v=++refreshVersion,data=await read(current);
   if(v!==refreshVersion||!active)return;
   cache=data;draw();
  }
  async function run(fn){
   if(!active||busy)return;
   busy=true;
   const navigation=self?null:root.querySelector?.('.operationTabs');
   if(navigation)navigation.inert=true;
   content.inert=true;notice.textContent='Working…';
   try{notice.textContent=(await fn())||''}catch(e){notice.textContent=e.message}
   finally{if(navigation)navigation.inert=false;content.inert=false;busy=false}
  }
  async function save(entry){
   await api(self?'my-write':'work-write',{entry});
   try{await reload()}catch{content.replaceChildren(btn('Refresh saved records',()=>run(reload)));return 'Saved. Refresh to view it.'}
   if(!self)checkAlerts().catch(()=>{});
   return 'Saved.';
  }
  function act(label,kind,params){
   const id=crypto.randomUUID();
   return btn(label,()=>run(async()=>{
    if(!confirm(label+'?'))return;
    return save({id,kind,...params});
   }));
  }
  const field=(label,type='text',value='')=>({label,type,value});
  const amount=label=>field(label,'money');
  function form(label,kind,fields,extra={},parent=content){
   const f=el('form'),controls={},id=crypto.randomUUID();
   for(const [key,spec] of Object.entries(fields)){
    const {type,value}=spec,l=el('label',spec.label),n=el(Array.isArray(type)?'select':'input');
    if(Array.isArray(type)){
     for(const item of type){const [val,title]=Array.isArray(item)?item:[item,item],o=el('option',title);o.value=val;n.append(o)}
    }else{
     n.type=type==='money'?'number':type;
     if(type==='money'){n.min='0.01';n.step='0.01'}
     if(type==='number'){n.min='1';n.step='1'}
     n.maxLength=80;
    }
    if(value)n.value=value;n.required=true;l.append(n);controls[key]=n;f.append(l);
   }
   f.append(el('button',label));
   f.onsubmit=e=>{e.preventDefault();run(async()=>{
    const data={id,kind,...extra};
    for(const [key,n] of Object.entries(controls)){
     const val=n.value.trim();data[key]=fields[key].type==='money'?Math.round(Number(val)*100):fields[key].type==='number'?Number(val):val;
    }
    if(kind==='link'&&data.uid==='unlink')data.uid='';
    if(['supplierPayment','wages','advancePay','link','rate','petty'].includes(kind)&&!confirm(label+' '+(data.paise?money(data.paise):'')+'?'))return;
    return save(data);
   })};
   parent.append(f);
  }
  const title=text=>content.append(el('h3',text));
  function draw(){
   const events=cache.events||[],today=cache.day||day(Date.now());
   content.replaceChildren();
   content.append(actions(btn('Refresh',()=>run(reload)),el('small','India time · '+today)));
   const people=new Map();
   for(const e of events)if(e.kind==='employee'&&!people.has(e.name))people.set(e.name,e);
   const employees=[...people.values()].filter(p=>p.status==='Active').map(p=>[p.name,p.display+' · '+p.name]);
   if(self){
    title('My shift · '+cache.display);
    const on=events.find(e=>e.kind==='shift')?.direction==='In';
    add(el('strong',on?'On duty':'Off duty'),act(on?'Clock out':'Clock in','shift',{direction:on?'Out':'In'}));
    for(const e of events.filter(e=>e.kind==='schedule'&&e.state==='Scheduled'&&e.end>Date.now()).sort((a,b)=>a.start-b.start))add(el('strong',e.title),el('p',when(e.start)+' – '+when(e.end)));
    for(const e of events.filter(e=>e.kind==='task'&&e.state==='Open'))add(el('strong',e.title),el('p','Due '+when(e.start)),act('Mark done','complete',{target:e.id}));
   }
   if(self||current==='Leave'){
    title('Leave requests');
    if(self||employees.length)form('Request leave','leave',{...(self?{}:{name:field('Employee',employees)}),from:field('First day','date'),until:field('Last day','date'),reason:field('Leave type',['Personal','Annual','Unpaid','Other'])});
    else content.append(el('p','Add an active employee in Employees first.'));
    for(const e of events.filter(e=>e.kind==='leave')){
     const card=add(el('strong',e.name+' · '+e.state),el('p',e.from+' to '+e.until+' · '+e.reason));
     if(!self&&e.state==='Pending')card.append(actions(act('Approve leave','decision',{target:e.id,state:'Approved'}),act('Decline leave','decision',{target:e.id,state:'Declined'})));
    }
    return;
   }
   if(current==='Access'){
    title('Link staff logins');
    content.append(el('p','Invite staff in Team access first. A linked login can see only its own roster, attendance controls, assigned tasks and leave here. Unlinking keeps its order desk access.'));
    if(!cache.people.length)content.append(el('p','Create an employee in Employees first.'));
    for(const p of cache.people){
     const login=cache.staff.find(x=>x.uid===p.uid);
     const card=add(el('strong',p.display+' · '+p.code),el('p',login?.title||'No active link'));
     const options=cache.staff.filter(x=>!cache.people.some(y=>y.uid===x.uid)).map(x=>[x.uid,x.title]);
     if(p.uid)card.append(act('Unlink login','link',{name:p.code,uid:''}));
     if(p.status==='Active'&&options.length)form('Link login','link',{uid:field('Staff login',[['','Select staff login'],...options])},{name:p.code},card);
    }
   }
   if(current==='Payroll'){
    title('Monthly pay worksheet');
    const input=el('input');input.type='month';input.value=month;input.setAttribute('aria-label','Payroll month');input.onchange=()=>{if(input.value){month=input.value;draw()}};
    content.append(input,el('p','Uses completed shifts by clock-out month. Monthly amounts are full agreed amounts. Review leave, overtime, taxes and deductions separately. Records payments made outside TableReach.'));
    const rows=payroll(events,month);
    if(!rows.length)content.append(el('p','Add staff under Employees first.'));
    for(const x of rows){
     const p=x.person,base={name:p.name,month};
     const card=add(el('strong',p.display+' · '+p.name+' · '+p.status),el('p',Math.floor(x.minutes/60)+' h '+x.minutes%60+' min · Advances '+money(x.advances)+' · Paid '+money(x.paid)),el('strong',x.rate?x.rate.basis+' '+money(x.rate.paise)+' · Gross '+money(x.gross)+' · '+(x.due<0?'Overpaid ':'Balance ')+money(Math.abs(x.due)):'Set a rate to calculate pay.'));
     if(p.status==='Active')form('Save rate','rate',{basis:field('Pay basis',['Monthly','Hourly']),paise:amount('Agreed rate')},base,card);
     const payment={reference:field('Reference'),paise:amount('Amount')};
     if(p.status==='Active')form('Record advance','advancePay',payment,base,card);
     form('Record salary paid','wages',payment,base,card);
     for(const e of events.filter(e=>e.name===p.name&&e.month===month&&e.reference))card.append(el('small',e.day+' · '+(e.kind==='wages'?'Salary':'Advance')+' · '+e.reference+' · '+money(e.paise)));
    }
   }
   if(current==='Suppliers'){
    title('Suppliers and purchases');
    form('Add supplier','supplier',{title:field('Supplier name'),contact:field('Business contact')});
    const suppliers=events.filter(x=>x.kind==='supplier'),orders=events.filter(x=>x.kind==='purchaseOrder');
    add(el('strong','Outstanding · '+money(orders.reduce((n,x)=>n+x.paise-x.paid,0))),el('p','Purchase orders stay internal. Log delivered quantities in Stock separately.'));
    for(const s of suppliers){
     const card=add(el('strong',s.title),el('p',s.contact));
     form('Create purchase order','purchaseOrder',{title:field('Items and quantities'),paise:amount('Order total'),due:field('Payment due','date')},{target:s.id},card);
     for(const o of orders.filter(x=>x.target===s.id)){
      const item=el('article');card.append(item);
      item.append(el('strong',o.title+' · '+o.state),el('p',o.due+' · Total '+money(o.paise)+' · Due '+money(o.paise-o.paid)));
      if(o.state==='Ordered')item.append(act('Mark received','finish',{target:o.id}));
      if(o.paid<o.paise)form('Record payment','supplierPayment',{paise:amount('Payment'),reference:field('Reference')},{target:o.id},item);
      for(const p of events.filter(x=>x.kind==='supplierPayment'&&x.target===o.id))item.append(el('small',p.day+' · '+p.reference+' · '+money(p.paise)));
     }
    }
   }
   if(current==='Checklist'){
    title('Daily checklists');
    form('Add recurring check','checkItem',{phase:field('When',['Opening','Closing']),title:field('What to check')});
    for(const phase of ['Opening','Closing']){
     const list=events.filter(e=>e.kind==='checkItem'&&e.phase===phase&&e.state==='Active');
     const card=add(el('strong',phase+' · '+list.filter(e=>e.lastDone===today).length+' of '+list.length+' done'));
     for(const e of list)card.append(actions(el('span',e.title),e.lastDone===today?el('strong','Done today'):act('Check off','checkDone',{target:e.id}),act('Archive','finish',{target:e.id})));
    }
   }
   if(current==='Expiry'){
    title('Batch expiry tracker');
    form('Track batch','batch',{title:field('Ingredient or product'),batch:field('Batch or shelf code'),expires:field('Expiry date','date')});
    for(const e of events.filter(e=>e.kind==='batch'&&e.state==='Open').sort((a,b)=>a.expires.localeCompare(b.expires)))add(el('strong',e.title+' · '+e.batch),el('p',e.expires+(e.expires<today?' · Past expiry':e.expires<=day(Date.now()+3*86400000)?' · Due soon':'')),act('Close batch','finish',{target:e.id}));
   }
   if(current==='Petty'){
    title('Petty cash book');
    const moves=events.filter(e=>e.kind==='petty');
    add(el('strong','Running balance '+money(moves.reduce((n,e)=>n+(e.direction==='In'?1:-1)*e.paise,0))),el('p','Record the opening float as cash in. These movements do not automatically change expenses or the cash drawer.'));
    form('Record movement','petty',{direction:field('Cash',['In','Out']),title:field('Reason or voucher'),paise:amount('Amount')});
    for(const e of moves)content.append(el('p',when(e.at)+' · '+e.title+' · '+e.direction+' '+money(e.paise)));
   }
   if(current==='Reorder'){
    title('Stock reorder list');
    content.append(el('p','Set minimum and target quantities using the same ingredient and units as Stock. Review the suggestion before placing a purchase order.'));
    form('Set reorder level','reorder',{ingredient:field('Ingredient'),unit:field('Unit',['g','ml','pieces']),minimum:field('Minimum','number'),targetQty:field('Target','number')});
    for(const x of restock(events,stock))add(el('strong',x.id+' · '+(x.buy===null?'Record stock first':x.buy?'Order '+x.buy:'Stock above minimum')),el('p','Estimated '+(x.qty??'unknown')+' · Minimum '+x.minimum+' · Target '+x.target));
   }
   if(current==='Branches'){
    title('My branches · '+today+' IST');
    const total=cache.branches.reduce((n,x)=>n+x.total,0);
    add(el('strong',cache.branches.length+' verified locations · '+money(total)),el('p','Settled invoices under this owner login. Earlier payments without invoices are excluded.'));
    for(const b of cache.branches)add(el('strong',b.name+' · '+money(b.total)),el('p',b.count+' receipts · Cash '+money(b.cash)));
   }
   if(current==='Alerts'){
    title('Owner alerts');
    content.append(el('p','Checks every two minutes while this dashboard is visible. Browser notifications are optional and depend on device support.'));
    if(window.Notification)content.append(btn('Enable alerts on this device',async()=>{
     try{const permission=await Notification.requestPermission();localStorage.setItem('tr-alerts:'+user.uid,permission==='granted'?'yes':'no');notice.textContent=permission==='granted'?'Enabled while open.':'Use the on-screen alerts.'}catch{notice.textContent='Browser notifications unavailable.'}
    }));
    const items=alerts(events,Date.now());
    if(!items.length)content.append(el('p','No pending alerts.'));
    for(const item of items)add(el('strong',item));
   }
  }
  async function checkAlerts(){
   if(!active||self||document.hidden)return;
   const data=await read('Alerts');
   if(!active)return;
   const items=alerts(data.events,Date.now()),signature=JSON.stringify(items);
   alertBox.hidden=!items.length;
   alertBox.replaceChildren(el('strong',items.length+' owner alerts · '+(items[0]||'')),el('p','Open Alerts to review.'));
   if(items.length&&previous!==signature&&window.Notification?.permission==='granted'&&localStorage.getItem('tr-alerts:'+user.uid)==='yes'){
    try{new Notification('TableReach',{body:items.length+' items need your attention. Open Owner alerts.',tag:'tr-'+restaurantId})}catch{}
   }
   previous=signature;
   if(current==='Alerts'&&!busy){cache=data;draw()}
  }
  function open(section,host,inventory){
   if(busy)return;
   current=section;stock=inventory;content.replaceChildren(btn('Retry loading',()=>run(reload)));host.replaceChildren(box);return run(reload);
  }
  let timer;
  if(self){
   root.append(btn('My shifts, tasks and leave',()=>open('Personal',root)));
  }else{
   alertBox.className='wpAlert';alertBox.hidden=true;root.append(alertBox);
   const poll=()=>checkAlerts().catch(()=>{if(active){alertBox.hidden=false;alertBox.textContent='Owner alerts unavailable. Open Alerts to retry.'}});
   timer=setInterval(poll,120000);poll();
  }
  return {open,close(){active=false;clearInterval(timer);box.remove();alertBox.remove()}};
 }
 window.TableReachWork={desk,sections};
 window.personalDesk=(user,rid,before)=>{
  if(!before)return;
  const root=el('section');before.before(root);const app=desk(user,rid,root,true);
  window.closePersonalDesk=()=>{app.close();root.remove()};
 };
})();
