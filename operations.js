'use strict';
(()=>{
 const day=ms=>new Date(ms+19800000).toISOString().slice(0,10);
 const money=p=>'₹'+(p/100).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
 function analyse(events,receipts,today){
  const stock=new Map(),recipes=new Map(),members=new Map(),sales=new Map();
  let revenue=0,expense=0,cost=0,unknown=0;
  function ingredient(x){
   const id=x.name+' / '+x.unit;
   if(!stock.has(id))stock.set(id,{qty:0,rate:null});
   return stock.get(id);
  }
  const timeline=events.map(x=>({...x,t:x.paidAt||x.at}));
  for(const r of receipts)if(r.paymentStatus==='paid'&&r.currency==='INR')timeline.push({kind:'sale',state:'Paid',t:r.settledAt.toMillis(),items:r.orders.flatMap(o=>o.items),subtotal:r.subtotal??r.total});
  for(const x of timeline.sort((a,b)=>a.t-b.t)){
   const now=day(x.t)===today;
   if(x.kind==='purchase'){
    const i=ingredient(x),old=Math.max(0,i.qty);
    i.rate=old&&i.rate===null?null:(old*(i.rate||0)+x.paise)/(old+x.qty);i.qty+=x.qty;
   }
   if(x.kind==='count'){const i=ingredient(x);i.qty=x.qty;if(x.qty===0)i.rate=null}
   if(x.kind==='waste'){const i=ingredient(x);i.qty-=x.qty;if(now&&i.rate!==null&&i.qty>=0)cost+=Math.round(i.rate*x.qty);else if(now)unknown++}
   if(x.kind==='expense'&&now)expense+=x.paise;
   if(x.kind==='recipe'){
    if(!recipes.has(x.dish))recipes.set(x.dish,new Map());
    if(x.qty===0)recipes.get(x.dish).delete(x.name);
    else recipes.get(x.dish).set(x.name,{item:ingredient(x),qty:x.qty});
   }
   if(x.kind!=='sale'||x.state!=='Paid')continue;
   if(x.member)members.set(x.member,(members.get(x.member)||0)+1);
   if(now)revenue+=Math.round(x.subtotal*100);
   for(const p of x.items){
    if(now)sales.set(p.name,(sales.get(p.name)||0)+p.quantity);
    const recipe=recipes.get(p.id);
    if(!recipe?.size){if(now)unknown++;continue}
    for(const {item,qty} of recipe.values()){
     item.qty-=qty*p.quantity;
     if(now&&item.rate!==null&&item.qty>=0)cost+=Math.round(item.rate*qty*p.quantity);
     else if(now)unknown++;
    }
   }
  }
  return {stock,members,sales,revenue,expense,cost,unknown};
 }
 if(typeof module!=='undefined'){module.exports={analyse,day};return}
 const el=(tag,text='')=>{const n=document.createElement(tag);n.textContent=text;return n};
 const button=(label,fn)=>{const n=el('button',label);n.type='button';n.onclick=fn;return n};
 const option=(name,id=name)=>{const o=el('option',name);o.value=id;return o};
 const select=values=>{const s=el('select');for(const x of values)s.append(option(x));return s};
 const field=(name,type='text')=>{const i=el('input');i.type=type;i.placeholder=name;i.required=true;i.maxLength=64;i.setAttribute('aria-label',name);if(type==='number'){i.min='1';i.max='100000000'}return i};
 function printTicket(x,venue){
  const w=window.open('','_blank','width=400,height=650');
  if(!w)throw Error('Allow pop-ups to print.');
  w.opener=null;
  const body=w.document.body;body.style.cssText='font:14px monospace;overflow-wrap:anywhere';
  body.append(el('h2',venue),el('strong',x.channel+' / '+x.id.slice(0,8)),el('p',new Date(x.at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST'));
  if(x.note)body.append(el('strong',x.note));
  for(const p of x.items)body.append(el('p',p.quantity+' × '+p.name+'  '+money(p.lineTotal*100)));
  for(const c of x.charges)body.append(el('p',c.name+' '+money(c.amountPaise)));
  body.append(el('h3',money(x.totalPaise)),el('strong',x.state==='Paid'?'Paid · '+x.method:'Kitchen ticket · Payment pending'),el('p','Order summary · Not a tax invoice'));
  w.focus();w.print();
 }
 window.openOperations=({db,user,restaurantId,root})=>{
  let bills=null,active=true,menu=[],events=[],limited=false,policy,tab='Counter',busy=false;
  const methods=new Map(),basket=new Map();
  window.focusCounterPayment=id=>run(async()=>{
   tab='Counter';await refresh();
   const card=document.getElementById('checkout-'+id);
   if(!card)return 'Ticket already closed or unavailable. Check Reports before taking payment.';
   card.scrollIntoView({block:'center'});card.querySelector('select')?.focus({preventScroll:true});
   return 'Verify the payment method and amount before confirming.';
  });
  let channelChoice='Counter',memberCode='',noteText='';
  let queueRevision,loadedTab;
  window.counterQueueChanged=(venue,revision)=>{
   if(!active||venue!==restaurantId||queueRevision===revision)return;
   queueRevision=revision;
   if(busy||!policy)return;
   if(tab==='Kitchen')run(refresh);
   else if(tab==='Counter')status.textContent='Kitchen updated. Refresh tickets before confirming payment.';
  };
  const key='tr-counter:'+user.uid+':'+restaurantId+':';
  const msg=el('p'),tabs=el('div'),view=el('div'),status=el('small');
  msg.setAttribute('role','status');
  root.replaceChildren(tabs,msg,status,view);
  const row=(...nodes)=>{const n=el('div');n.className='tr-row';n.append(...nodes);return n};
  const group=(...nodes)=>{const n=el('article');n.append(...nodes);view.append(n);return n};
  const css=el('style','#ownerOps article{padding:16px;margin:10px 0;border:1px solid #78958766;border-radius:14px}#ownerOps .tr-row,#ownerOps>div:first-child{display:flex;flex-wrap:wrap;gap:9px;align-items:center;margin:8px 0}#ownerOps :is(input,select){width:auto;max-width:100%;min-width:0;flex:1 1 130px}#ownerOps button{width:auto;padding:10px 14px}#ownerOps button[aria-pressed=false]{background:transparent;color:inherit;border:1px solid #79978f}#ownerOps small{display:block;line-height:1.5}#ownerOps{overflow-wrap:anywhere}');
  root.append(css);
  const tools=window.TableReachWork,work=tools?.desk(user,restaurantId,root);
  const extraTabs=tools?.sections||[];
  async function api(action,entry,page={}){
   const token=await user.getIdToken();if(!active)throw Error('Workspace changed.');
   const r=await fetch('/api/bills/settle',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({restaurantId,action,entry,...page,history:['Insights','Stock'].includes(tab)}),signal:AbortSignal.timeout(16000)});
   const data=await r.json();
   if(!r.ok)throw Error(data.error||'Unable to load operations.');
   return data;
  }
  async function run(fn){
   if(busy||!active)return;
   busy=true;view.inert=tabs.inert=true;msg.textContent='Working…';
   try{const result=await fn();if(active)msg.textContent=result||''}
   catch(e){msg.textContent=e.message+(e.name==='TimeoutError'||e.name==='TypeError'?' · Refresh and check saved records before retrying.':'')}
   finally{busy=false;view.inert=tabs.inert=false}
  }
  async function history(section){
   if(['Counter','Kitchen'].includes(section))return api('ops-read',undefined,{section});
   let after=null,start,events=[],bills=[];
   const more=()=>{if(!active||section!==tab)throw Error('Workspace changed.')};
   do{
    more();
    const page=await api('ops-read',undefined,{section:section==='Reorder'?'Stock':section,after});
    events.push(...page.events);
    start=page.start;after=page.next;
    if(after)msg.textContent='Loading records · '+events.length;
   }while(after);
   events.sort((a,b)=>b.at-a.at);
   if(['Stock','Insights','Reorder'].includes(section)){
    const from=Math.min(start,events.at(-1)?.at||start);
    do{
     more();
     const page=await api('ops-read',undefined,{section:section==='Reorder'?'Stock':section,receipts:true,from,after});
     bills.push(...page.bills);after=page.next;
     if(after)msg.textContent='Loading table receipts · '+bills.length;
    }while(after);
   }
   return {events,bills,limited:false};
  }
  async function refresh(){
   if(extraTabs.includes(tab)&&tab!=='Reorder'){loadedTab=tab;return draw()}
   const needsMenu=!policy||tab==='Counter'||tab==='Stock';
   const [result,settings,items]=await Promise.all([history(tab),needsMenu?api('settings'):policy,needsMenu?db.collection('restaurants').doc(restaurantId).collection('menuItems').get():null]);
   if(!active)return;
   loadedTab=tab;events=result.events;bills=result.bills||null;limited=result.limited;policy=settings;
   if(items)menu=items.docs.map(d=>({...d.data(),id:d.id})).filter(p=>p.available!==false);
   return draw();
  }
  async function save(entry){
   if(!navigator.onLine)throw Error('Offline. Reconnect before submitting.');
   const r=await api('ops-write',entry);
   if(!r.saved)throw Error('Check the record before retrying.');
   if(['sale','advance'].includes(entry.kind))window.refreshCounterKitchen?.();
   if(entry.kind==='sale')localStorage.removeItem(key+entry.id);
   try{await refresh()}catch{view.replaceChildren();return 'Saved. Refresh before continuing.'}
   return entry.state==='Paid'?entry.method+' confirmed · '+(r.invoiceNumber||entry.target.slice(0,8)):entry.kind==='sale'?'Sent to kitchen · '+entry.id.slice(0,8):'Saved.';
  }
  function form(title,kind,fields,extra=()=>({})){
   const f=el('form'),id=crypto.randomUUID();
   let submitted;
   for(const [name,n] of Object.entries(fields)){
    const l=el('label',name+' ');l.append(n);f.append(l);
   }
   f.className='tr-row';f.append(el('button',title));
   f.onsubmit=e=>{e.preventDefault();run(async()=>{
    const data={kind,id,...extra()};
    for(const [k,n] of Object.entries(fields))data[n.name||k]=n.value.trim();
    if(data.paise)data.paise=Math.round(Number(data.paise)*100);
    if(data.qty)data.qty=Number(data.qty);
    if(data.duration)data.duration=Number(data.duration);
    for(const k of ['time','start','end'])if(data[k])data[k]=Date.parse(data[k]+':00+05:30');
    submitted=data;return save(submitted);
   })};
   return group(el('strong',title),f);
  }
  const named=(n,k)=>{n.name=k;return n};
  const price=()=>{const n=field('₹','number');n.min=n.step='0.01';return named(n,'paise')};
  const qty=(min=1)=>{const n=named(field('Quantity','number'),'qty');n.min=String(min);return n};
  const name=()=>named(field('Short label'),'name');
  function products(){
   const s=el('select');s.required=true;s.append(option('Choose dish',''));
   for(const p of menu)s.append(option(p.name+' · '+money(p.price*100),p.id));
   return s;
  }
  function counter(){
   const cart=basket,dish=products(),count=qty(),channel=select(['Counter','Takeaway','Delivery']),member=field('Member code (optional)'),lines=el('div');
   const note=field('Kitchen note (optional)');
   note.required=false;note.value=noteText;note.oninput=()=>noteText=note.value;
   channel.value=channelChoice;channel.onchange=()=>channelChoice=channel.value;
   member.value=memberCode;member.oninput=()=>memberCode=member.value;
   count.value=1;count.max=100;member.required=false;
   const add=button('Add dish',()=>{
    const p=menu.find(p=>p.id===dish.value);
    if(!p||!count.reportValidity())return;
    const existing=[...cart.keys()].find(i=>i.id===p.id);
    if(existing&&existing.price!==p.price){msg.textContent='Dish price changed. Remove the older line before adding it again.';return}
    const q=(cart.get(existing)||0)+Number(count.value);
    if(q>100||(!cart.has(p)&&cart.size>=30)){msg.textContent='Maximum 30 dishes and 100 of each.';return}
    cart.set(existing||p,q);render();
   });
   group(el('h3','New order'),row(channel,member),row(dish,count,add),row(note),lines,el('small','Offline drafts stay on this browser until submitted. Verify payment separately. No customer names or phone numbers in member codes.'));
   render();
   function render(){
    lines.replaceChildren();let subtotal=0;
    const items=[];
    for(const [p,q] of cart){
     items.push({id:p.id,qty:q,price:p.price});
     subtotal+=p.price*q;
     lines.append(row(el('span',q+' × '+p.name+' · '+money(p.price*q*100)),button('Remove',()=>{cart.delete(p);render()})));
    }
    if(!items.length)return;
    let totalPaise=subtotal*100;
    for(const r of policy.rules.filter(c=>c.enabled)){
     const value=r.kind==='fixed'?r.value:Math.round(subtotal*r.value/100);totalPaise+=value;
     lines.append(el('p',r.name+' · '+money(value)));
    }
    lines.append(el('h3',money(totalPaise)),button('Create ticket',()=>run(async()=>{
     const entry={id:crypto.randomUUID(),savedAt:Date.now(),kind:'sale',note:note.value.trim(),channel:channel.value,member:member.value.trim(),items,totalPaise,revision:policy.revision};
     localStorage.setItem(key+entry.id,JSON.stringify(entry));cart.clear();noteText='';memberCode='';channelChoice='Counter';draw();
     if(!navigator.onLine)return 'Draft saved on this device. Review and submit after reconnecting.';
     return save(entry);
    })));
   }
   for(const k of Object.keys(localStorage).filter(k=>k.startsWith(key))){
    let draft;try{draft=JSON.parse(localStorage.getItem(k))}catch{continue}
    if(!draft||k!==key+draft.id||draft.kind!=='sale'||!Array.isArray(draft.items))continue;
    if(events.some(x=>x.kind==='sale'&&x.id===draft.id)){localStorage.removeItem(k);continue}
    group(el('strong','Pending · '+draft.channel+' · '+money(draft.totalPaise)),el('small',draft.savedAt?new Date(draft.savedAt).toLocaleString('en-IN'):'Saved on this device'),el('p',draft.note||''),el('p',draft.items.map(i=>i.qty+' × '+(menu.find(p=>p.id===i.id)?.name||i.id)).join(', ')),
     row(button('Submit or retry',()=>run(()=>save(draft))),button('Discard draft',()=>{if(confirm('Check the kitchen list first. This only clears the local copy.')){localStorage.removeItem(k);draw()}})));
   }
  }
  function transition(x,state,method){
   return button(state==='Paid'?'Confirm paid':state==='Cancelled'?'Cancel':state==='Done'?'Mark done':state,()=>run(async()=>{
    if(['Cancelled','Paid'].includes(state)&&!confirm(state==='Paid'?'Verified receipt of '+money(x.totalPaise)+' via '+method.value+'?':'Cancel this record?'))return;
    return save({id:crypto.randomUUID(),kind:'advance',target:x.id,state,method:method?.value});
   }));
  }
  function employees(){
   const directory=new Map(),clock=new Map(),minutes=new Map();
   const now=Date.now(),month=day(now).slice(0,7);
   const format=ms=>new Date(ms).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'});
   for(const e of events){
    const code=e.name.toUpperCase();
    if(e.kind==='employee'&&(!directory.has(code)||directory.get(code).version<e.version))directory.set(code,e);
    if(e.kind==='shift'){
     if(!clock.has(code))clock.set(code,e);
     if(e.direction==='Out'&&e.day.startsWith(month))minutes.set(code,(minutes.get(code)||0)+(e.minutes||0));
    }
   }
   const activeStaff=[...directory.values()].filter(e=>e.status==='Active');
   const jobs=events.filter(e=>e.kind==='task'&&e.state==='Open').sort((a,b)=>a.start-b.start);
   const shifts=events.filter(e=>e.kind==='schedule'&&e.state==='Scheduled'&&e.end>now).sort((a,b)=>a.start-b.start);
   group(el('h3',activeStaff.length+' active · '+activeStaff.filter(e=>clock.get(e.name)?.direction==='In').length+' on duty'),
    el('p',jobs.filter(e=>e.start<now).length+' overdue tasks · '+shifts.filter(e=>day(e.start)===day(now)).length+' remaining shifts starting today'),
    el('small','Owner-managed roster · India time. Use Team access separately to invite a login or revoke access. No employee notifications are sent.'));
   const edit=(worker=null)=>{
    const code=name(),display=named(field('Display name'),'display'),job=named(field('Job title'),'job'),status=named(select(['Active','Inactive']),'status');
    if(worker){code.value=worker.name;code.readOnly=true;display.value=worker.display;job.value=worker.job;status.value=worker.status}
    const record=form(worker?'Save employee':'Add employee','employee',{'Staff code':code,Name:display,Role:job,Status:status},()=>worker?{version:worker.version}:{});
    if(worker){record.append(button('Close editor',()=>record.remove()));record.scrollIntoView({block:'center'});display.focus()}
   };
   edit();
   if(activeStaff.length){
    const picker=()=>{
     const input=named(el('select'),'name');input.required=true;input.append(option('Select employee',''));
     for(const e of activeStaff)input.append(option(e.display+' · '+e.name,e.name));
     return input;
    };
    const when=key=>named(field('India time','datetime-local'),key);
    form('Schedule shift','schedule',{Employee:picker(),Duty:named(field('Station or responsibility'),'title'),Start:when('start'),End:when('end')});
    form('Assign task','task',{Employee:picker(),Task:named(field('Task description'),'title'),Due:when('start')});
   }
   const who=e=>(directory.get(e.name)?.display||e.name)+' · '+e.name;
   view.append(el('h3','Team directory'));
   for(const e of directory.values()){
    const present=clock.get(e.name)?.direction==='In',time=minutes.get(e.name)||0;
    const card=group(el('strong',who(e)+' · '+e.job),el('p',e.status==='Inactive'?'Inactive':present?'On duty since '+format(clock.get(e.name).at):'Off duty'),
      el('small',Math.floor(time/60)+' h '+time%60+' min in shifts closed this month'));
    const actions=row(button('Edit',()=>edit(e)));
    if(e.status==='Active')actions.append(button(present?'Clock out':'Clock in',()=>run(()=>save({id:crypto.randomUUID(),kind:'shift',name:e.name,direction:present?'Out':'In'}))));
    card.append(actions);
   }
   view.append(el('h3','Current and upcoming shifts'));
   for(const x of shifts){
    const warning=directory.get(x.name)?.status!=='Active'?'Reassign inactive employee':x.start<=now&&clock.get(x.name)?.direction!=='In'?'Check attendance':'';
    group(el('strong',who(x)+' · '+x.title),el('p',format(x.start)+' – '+format(x.end)),el('strong',warning),row(transition(x,'Cancelled')));
   }
   view.append(el('h3','Open tasks'));
   for(const x of jobs)group(el('strong',x.title),el('p',who(x)+' · '+(x.start<now?'Overdue · ':'Due · ')+format(x.start)),row(transition(x,'Done'),transition(x,'Cancelled')));
   const done=events.filter(x=>x.kind==='task'&&x.state==='Done').sort((a,b)=>b.changed-a.changed);
   if(done.length)view.append(el('h3','Recently completed'));
   for(const x of done.slice(0,10))view.append(el('p',format(x.changed)+' · '+who(x)+' · '+x.title));
  }
  function draw(){
   if(!active)return;
   tabs.replaceChildren();view.replaceChildren();
   const sections=[['Service',['Counter','Kitchen','Bookings','Loyalty']],['Team',['Employees','Access','Shifts','Leave','Payroll']],['Supplies',['Stock','Suppliers','Reorder','Expiry']],['Office',['Expenses','Petty','Checklist','Insights','Alerts','Branches']]];
   const allowed=new Set(['Counter','Kitchen','Stock','Expenses','Employees','Shifts','Bookings','Loyalty','Insights',...extraTabs]);
   tabs.className='operationTabs';
   const categories=row(),menus=[];
   categories.className='operationCategories';
   tabs.append(categories);
   function reveal(index){
    menus.forEach(({line,trigger},i)=>{
     line.hidden=i!==index;
     trigger.setAttribute('aria-expanded',String(i===index));
    });
   }
   for(const [category,choices] of sections){
    const line=row(),index=menus.length;
    line.className='operationChoices';line.id='ownerGroup'+index;
    const trigger=button(category,()=>reveal(index));
    trigger.setAttribute('aria-controls',line.id);
    categories.append(trigger);menus.push({line,trigger});
    for(const name of choices.filter(key=>allowed.has(key))){
    const b=button(name,()=>{if(name==='Counter'&&!navigator.onLine&&policy){tab=name;events=[];draw();return}tab=name;msg.textContent='';return run(async()=>{try{await refresh()}catch(error){tab=loadedTab||'Counter';throw error}})});b.setAttribute('aria-pressed',String(name===tab));line.append(b);
    }
    tabs.append(line);
   }
   reveal(Math.max(0,sections.findIndex(([,choices])=>choices.includes(tab))));
   const refreshButton=button('Refresh',()=>run(refresh));
   refreshButton.className='operationRefresh';tabs.append(refreshButton);
   status.textContent=(limited?'Latest 400 records only. ':'')+'Updated '+new Date().toLocaleTimeString()+' · Refresh for changes from other devices.';
   const data=analyse(events,(bills||[]).map(b=>({paymentStatus:'paid',currency:'INR',settledAt:{toMillis:()=>b.time},subtotal:b.subtotal,orders:[{items:b.items}]})),day(Date.now()));
   if(extraTabs.includes(tab)){return work.open(tab,view,data.stock)}
   if(tab==='Counter')counter();
   if(tab==='Kitchen'||tab==='Counter'){
    const open=events.filter(x=>x.kind==='sale'&&!['Paid','Cancelled'].includes(x.state)).sort((a,b)=>a.at-b.at);
    const settled=events.filter(x=>x.kind==='sale'&&x.state==='Paid').sort((a,b)=>b.paidAt-a.paidAt);
    const orders=tab==='Kitchen'?open:open.concat(settled.slice(0,20));
    if(tab==='Kitchen')group(el('strong',open.length+' open · '+open.filter(x=>x.state==='Ready').length+' ready for collection'));
    if(!orders.length)group(el('p','No counter, takeaway or delivery tickets here yet.'));
    for(const x of orders){
     const state=x.state||'New',method=select(['Cash','UPI','Card']);
     method.value=methods.get(x.id)||'Cash';
     method.onchange=()=>methods.set(x.id,method.value);
     const controls=row(button('Print',()=>run(()=>printTicket(x,'TableReach'))));
     if(state==='New')controls.append(transition(x,'Preparing'));
     if(state==='Preparing')controls.append(transition(x,'Ready'));
     if(state==='Ready')controls.append(method,transition(x,'Paid',method));
     if(state!=='Paid')controls.append(transition(x,'Cancelled'));
     const ticketCard=group(el('strong',x.channel+' · '+x.id.slice(0,8)+' · '+state+(x.method?' by '+x.method+' · '+(x.invoiceNumber||'Earlier payment'):'')+' · '+money(x.totalPaise)),el('p',x.items.map(p=>p.quantity+' × '+p.name).join(' / ')),el('strong',x.note||''),el('small',new Date(x.at).toLocaleString('en-IN')),controls);
     if(state==='Ready')ticketCard.id='checkout-'+x.id;
    }
   }
   if(tab==='Stock'){
    const ingredient=(min=1)=>({Ingredient:name(),Quantity:qty(min),Unit:named(select(['g','ml','pieces']),'unit')});
    form('Receive stock','purchase',{...ingredient(),'Total cost':price()});
    form('Record waste','waste',ingredient());
    form('Record physical count','count',{...ingredient(0),Reason:named(field('Reason for count'),'reason')});
    form('Set ingredient per serving','recipe',{Dish:named(products(),'dish'),...ingredient(0)});
    group(el('small','A physical count resets the quantity on hand. Enter 0 in a recipe to remove an ingredient from future sales. Use the same unit for purchases and recipes. Estimates include settled dine-in receipts and paid counter tickets since the first stock record.'));
    if(limited||!bills){group(el('strong','Stock estimate withheld because the loaded history is incomplete.'));return}
    for(const [k,i] of data.stock)group(el('strong',k+' · '+i.qty+' estimated'),el('p',i.qty<=0?'Check stock before accepting orders.':i.rate===null?'Unit cost unknown.':'Average per unit · '+money(i.rate)));
    group(el('strong','Recent stock activity'));
    for(const x of events.filter(x=>['purchase','waste','count','recipe'].includes(x.kind)).slice(0,30))view.append(el('p',x.day+' · '+(x.title||x.kind)+' · '+x.name+' '+x.qty+' '+x.unit+(x.reason?' · '+x.reason:'')));
   }
   if(tab==='Expenses'){
    form('Record expense','expense',{Category:name(),Amount:price()});
    group(el('strong','Today · '+money(data.expense)));
    view.append(el('small','Record operating expenses here. Ingredients are costed separately.'));
    for(const x of events.filter(x=>x.kind==='expense'))view.append(el('p',x.day+' · '+x.name+' · '+money(x.paise)));
   }
   if(tab==='Employees')employees();
   if(tab==='Shifts'){
    form('Log shift','shift',{'Staff code':name(),Action:named(select(['In','Out']),'direction')});
    const latest=new Map();
    for(const x of events)if(!latest.has(x.name.toLowerCase()))latest.set(x.name.toLowerCase(),x);
    group(el('strong','On shift now'),el('p',[...latest.values()].filter(x=>x.direction==='In').map(x=>x.name).join(', ')||'Nobody clocked in'));
    for(const x of events.filter(x=>x.kind==='shift'))view.append(el('p',x.name+' · '+x.direction+' · '+new Date(x.at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST'+(x.minutes!=null?' · '+x.minutes+' min':'')));
   }
   if(tab==='Bookings'){
    const duration=named(select(['30','60','90','120','150','180','240']),'duration');duration.value='90';
    form('Reserve table','booking',{'Booking code':name(),Table:named(field('Table label'),'table'),Guests:qty(),'Arrival (IST)':named(field('Arrival','datetime-local'),'time'),'Minutes':duration});
    const now=Date.now(),past=x=>x.state==='Cancelled'||x.time+(x.duration||90)*60000<now;
    for(const x of events.filter(x=>x.kind==='booking').sort((a,b)=>Number(past(a))-Number(past(b))||(past(a)?b.time-a.time:a.time-b.time))){
     const panel=group(el('strong',x.name+' · Table '+x.table+' · '+x.qty+' guests'),el('p',new Date(x.time).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST · '+(x.duration||90)+' min · '+(x.state||'Booked')));
     if(!x.state)panel.append(row(transition(x,'Seated'),transition(x,'Cancelled')));
    }
   }
   if(tab==='Insights'){
    group(el('h3','Today · India time'),el('p','Item sales '+money(data.revenue)+' · Recorded expenses '+money(data.expense)+' · Known ingredient and waste cost '+money(data.cost)),
     el('strong',limited||data.unknown||!bills?'Incomplete costs or sales. Estimate withheld.':'Estimated balance '+money(data.revenue-data.expense-data.cost)),
     el('small','Uses loaded receipts and paid counter tickets. Excludes taxes, fees and unrecorded costs. Check recipe coverage and opening stock before relying on estimates.'));
    if(limited||!bills){group(el('strong','History incomplete. Totals above are partial.'));return}
    for(const [k,i] of data.stock)if(i.qty<=0)view.append(el('p','Review stock · '+k+' · '+i.qty));
    for(const [name,q] of [...data.sales].sort((a,b)=>b[1]-a[1]))view.append(el('p',name+' · '+q+' sold'));
   }
   if(tab==='Loyalty'){
    group(el('h3','Loyalty · '+data.members.size+' members'),el('small','Each paid counter, takeaway or delivery ticket with a member code counts as one visit. Use the same code each time.'));
    const search=field('Find a member'),results=el('div');search.type='search';search.required=false;
    search.oninput=()=>{
     results.replaceChildren();
     for(const [member,n] of [...data.members].sort((a,b)=>b[1]-a[1]))if(member.includes(search.value.trim().toUpperCase()))results.append(el('p',member+' · '+n+' visits'));
    };
    view.append(search,results);search.oninput();
   }
  }
  const updateNetwork=()=>{
   if(!active)return;
   if(!navigator.onLine){msg.textContent='Offline · Orders save as drafts on this device. Payment and kitchen updates require a connection.';return}
   if(Object.keys(localStorage).some(k=>k.startsWith(key)))msg.textContent='Connected · Review your saved drafts under Counter before submitting.';
   else msg.textContent='Connected · Refresh for current orders.';
  };
  window.addEventListener?.('online',updateNetwork);
  window.addEventListener?.('offline',updateNetwork);
  tabs.append(button('Retry loading',()=>run(refresh)));
  run(refresh);
  return ()=>{active=false;work?.close();window.removeEventListener?.('online',updateNetwork);window.removeEventListener?.('offline',updateNetwork);delete window.counterQueueChanged;delete window.focusCounterPayment;root.replaceChildren()};
 };
})();
