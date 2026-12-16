(()=>{
 const el=(tag,txt='')=>{const e=document.createElement(tag);e.textContent=txt;return e};
 const money=n=>'₹'+(n/100).toFixed(2);
 let stop=()=>{};
 window.stopVisitDesk=()=>stop();
 window.startVisitDesk=(db,user,restaurantId,anchor,owner,onLegacy,onCount)=>{
  stop();
  const root=el('section'),tables=el('div'),bills=el('div'),notice=el('p'),venue=db.collection('restaurants').doc(restaurantId),unsub=[];
  anchor.before(root);root.className='visitDesk';notice.setAttribute('role','status');
  let current=true,rows=[],sessions=new Map();
  const timer=setInterval(draw,30000);
  stop=()=>{current=false;clearInterval(timer);unsub.forEach(f=>f());root.remove()};
  async function call(data,path='/api/bills/settle'){
   const token=await user.getIdToken();if(!current)throw Error('Session ended.');
   const r=await fetch(path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({restaurantId,...data}),signal:AbortSignal.timeout(20000)});
   const result=await r.json();if(!r.ok)throw Error(result.error||'Please refresh.');return result;
  }
  function button(label,fn){
   const b=el('button',label);b.type='button';b.onclick=async()=>{if(!current)return;b.disabled=true;
    try{const result=await fn();if(result)notice.textContent=result}
    catch(e){notice.textContent=e.message}finally{b.disabled=false}};
   return b;
  }
  // Both staff and management already mount this desk. Only the kitchen projection crosses roles.
  const lane=el('section'),list=el('div'),live=el('p'),heading=el('h3','Counter kitchen'),actionNote=el('p');
  lane.className='visitDesk';lane.id='counterKitchen';live.setAttribute('role','status');
  lane.append(heading,live,actionNote,list);
  const queueAnchor=document.getElementById('orderLanes')||document.getElementById('orders')||anchor;
  queueAnchor.before(lane);
  let revision,day,reading=false,again=false,tickets=[],lastMinute=-1;
  function paint(){
   heading.textContent='Counter kitchen · '+tickets.length+' open';
   list.replaceChildren();
   if(!tickets.length)list.append(el('p','No open counter, takeaway or delivery tickets.'));
   for(const t of tickets){
    const wait=Math.max(0,Math.floor((Date.now()-t.at)/60000));
    const card=el('article');
    card.style.cssText='padding:14px;border:1px solid #779b9366;border-radius:14px;margin:10px 0';
    card.append(el('strong',t.channel+' · '+t.id.slice(0,8)+' · '+t.state),
     el('p',t.items.map(i=>i.quantity+' × '+i.name).join(' / ')),el('strong',t.note||''),
     el('small',(wait>=15&&t.state!=='Ready'?'Check delay · ':'')+wait+' min since order'));
    if(t.state!=='Ready'){
     const next=t.state==='New'?'Preparing':'Ready';
     card.append(button(next==='Ready'?'Mark ready':'Start preparing',async()=>{
      try{
       await call({action:'kitchen-step',entry:{id:crypto.randomUUID(),kind:'advance',target:t.id,state:next}});
       if(current)actionNote.textContent=t.id.slice(0,8)+' · '+next;
      }catch(e){if(current)actionNote.textContent=e.message}
      finally{await sync()}
     }));
    }else{
     card.append(el('p','Ready for collection · Confirm payment at the counter.'));
     if(owner)card.append(button('Open checkout',()=>window.focusCounterPayment?.(t.id)));
    }
    list.append(card);
   }
  }
  async function sync(){
   if(!current||document.hidden)return;
   if(reading){again=true;return}
   reading=true;
   try{
    const result=await call({action:'kitchen-list',revision,day});
    if(!current)return;
    if(result.tickets){
     tickets=result.tickets;revision=result.revision;
     window.counterQueueChanged?.(restaurantId,revision);
    }
    if(result.legacy)onLegacy?.(result.day,result.legacy);
    day=result.day;
    const minute=Math.floor(Date.now()/60000);
    if(result.tickets||minute!==lastMinute){paint();lastMinute=minute}
    live.textContent='Checked '+new Date().toLocaleTimeString('en-IN')+' · Auto-refresh every 15 seconds';
    list.inert=false;onCount?.(tickets.length);
   }catch(e){if(current){onCount?.(null);list.inert=true;live.textContent='Kitchen out of date · '+e.message}}
   finally{reading=false;if(again){again=false;sync()}}
  }
  lane.append(button('Refresh kitchen',sync));
  const poll=setInterval(sync,15000);
  document.addEventListener('visibilitychange',sync);window.refreshCounterKitchen=sync;
  unsub.push(()=>{clearInterval(poll);document.removeEventListener('visibilitychange',sync);lane.remove();if(window.refreshCounterKitchen===sync)delete window.refreshCounterKitchen});
  sync();
  async function counter(tableId,session){
   const [info,menu]=await Promise.all([
    call({action:'menu-info',visitInfo:true,tableId},'/api/orders'),
    venue.collection('menuItems').get()
   ]);
   if(!current)return;
   if(info.visit.id!==(session?.sessionId||info.visit.id)||info.visit.state!==(session?'open':'available')||info.visit.idle)
    throw Error('Table changed. Reopen the table.');
   const joinCode=session?.joinCode||String(10000000+crypto.getRandomValues(new Uint32Array(1))[0]%90000000);
   const context={restaurantId,tableId,visitId:info.visit.id,joinCode};
   const panel=el('dialog'),search=el('input'),catalog=el('div'),lines=el('div'),message=el('p');
   panel.style.cssText='width:min(580px,90vw);max-height:88dvh;border:0;border-radius:20px;padding:20px;color:#123931;background:white';
   catalog.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:6px;max-height:32vh;overflow:auto;margin:12px 0';
   search.placeholder='Search dishes';search.type='search';search.setAttribute('aria-label',search.placeholder);
   message.setAttribute('role','status');
   const products=menu.docs.map(d=>({...d.data(),id:d.id})).filter(p=>p.available!==false&&Number.isSafeInteger(p.price)&&p.price>0);
   const cart=new Map();
   let pending=null,busy=false,hasOrder=!!session;
   function control(label,fn){
    const b=el('button',label);b.type='button';b.onclick=()=>{if(current&&!busy)return fn()};return b;
   }
   function change(p,by){
    if(pending)return;
    const qty=(cart.get(p)||0)+by;
    if(qty>20||(!cart.has(p)&&cart.size>=30)){message.textContent='Maximum 20 per dish and 30 dishes per order.';return}
    if(qty>0)cart.set(p,qty);else cart.delete(p);
    message.textContent='';drawCart();
   }
   search.oninput=()=>{
    catalog.replaceChildren();
    for(const p of products.filter(p=>p.name.toLowerCase().includes(search.value.trim().toLowerCase())))
     catalog.append(control(p.name+' · '+money(p.price*100),()=>change(p,1)));
    if(!catalog.childElementCount)catalog.append(el('p','No matching dishes.'));
   };
   const submit=control('Send order',()=>send(false)),bill=control('Request bill',()=>send(true));
   const ticket=el('section'),print=control('Print last kitchen ticket',()=>{
    const paper=window.open('','_blank','width=400,height=600');
    if(!paper){message.textContent='Allow pop-ups to print a kitchen ticket.';return}
    paper.opener=null;
    const style=el('style','@page{margin:3mm} body{font:14px monospace;margin:0;overflow-wrap:anywhere} p{border-top:1px dashed;padding-top:6px}');
    paper.document.head.append(style);paper.document.body.append(ticket.cloneNode(true));
    paper.focus();paper.print();
   });
   print.hidden=true;
   const close=control('Close',()=>panel.close());
   function drawCart(){
    lines.replaceChildren();let subtotal=0;
    for(const [p,q] of cart){
     subtotal+=q*p.price;
     const row=el('p');row.append(control('−',()=>change(p,-1)),el('span',' '+q+' × '+p.name+' '),control('+',()=>change(p,1)),el('strong',' '+money(q*p.price*100)));lines.append(row);
    }
    lines.append(el('h3','New items · '+money(subtotal*100)));
    submit.disabled=busy||!cart.size;bill.disabled=busy||cart.size>0||!hasOrder;
    submit.textContent=pending&&!pending.type?'Retry order':'Send order';
    bill.textContent=pending?.type?'Retry bill':'Request bill';
    close.disabled=busy;
   }
   async function send(final){
    if(final&&!pending&&!confirm('Request the combined bill for table '+tableId+'? This stops further orders.'))return;
    pending??={...context,idempotencyKey:crypto.randomUUID(),...(final?{type:'bill'}:{
     chargeRevision:info.policy.revision,items:[...cart].map(([p,quantity])=>({id:p.id,quantity,expectedUnitPrice:p.price}))
    })};
    busy=true;drawCart();message.textContent='Sending…';
    try{
     const result=await call(pending,final?'/api/service-requests':'/api/orders');
     if(!current)return;
     pending=null;
     if(final){panel.close();notice.textContent='Table '+tableId+' · Bill requested. Review in Payments to check.';return}
     ticket.replaceChildren(el('h2','Kitchen · Table '+tableId),el('strong','Order '+result.orderId.slice(0,10)),
      el('p',new Date().toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST'));
     for(const [product,qty] of cart)ticket.append(el('p',qty+' × '+product.name));
     print.hidden=false;
     hasOrder=true;cart.clear();message.textContent='Order recorded. Group code '+joinCode;
    }catch(e){message.textContent=e.message+' Check the table before starting another order. Retry uses the same request.'}
    finally{busy=false;drawCart()}
   }
   panel.oncancel=e=>{if(busy)e.preventDefault()};
   panel.onclose=()=>panel.remove();
   panel.append(el('h2','Table '+tableId+' · Take order'),search,catalog,lines,
    el('p','Table charges apply once to the combined bill.'),message,submit,bill,print,close);
   root.append(panel);search.oninput();drawCart();panel.showModal();search.focus();
  }
  if(owner){
   const panel=el('details'),upi=el('input'),ad=el('input'),u=el('label','Merchant UPI ID'),a=el('label','10-second advertisement');
   upi.placeholder='merchant@bank';ad.placeholder='Leave blank for TableReach promotion';ad.maxLength=120;
   u.append(upi);a.append(ad);
   const save=button('Save guest settings',async()=>{
    if(!confirm('Confirm the displayed ad and payment destination: '+(upi.value.trim()||'counter only')+'? Verify the merchant ID with your bank first.'))return;
    await call({action:'configure',upi:upi.value.trim(),ad:ad.value.trim()});return 'Guest settings saved.';
   });
   save.disabled=upi.disabled=ad.disabled=true;
   panel.append(el('summary','UPI & scan advertisement'),el('p','An empty UPI ID keeps counter payment only. Verify every transfer in your bank before confirming it.'),u,a,save);
   const fees=el('details'),list=el('div'),example=el('div'),feedback=el('p'),entries=[];
   let revision=0;
   feedback.setAttribute('role','status');
   function read(){
    return entries.map(({name,type,amount,enabled})=>{
     if(!name.value.trim()||!/^\d+(\.\d{1,2})?$/.test(amount.value)||Number(amount.value)<=0)throw Error('Enter a name and a positive amount with up to two decimals.');
     return {name:name.value.trim(),kind:type.value,value:Math.round(Number(amount.value)*100),enabled:enabled.checked};
    });
   }
   function preview(){
    example.replaceChildren(el('strong','Example · ₹1,000.00 subtotal'));
    let sum=100000;
    try{
     for(const r of read().filter(r=>r.enabled)){
      const n=r.kind==='percent'?Math.round(1000*r.value/100):r.value;
      sum+=n;example.append(el('p',r.name+' · '+money(n)));
     }
     example.append(el('strong','Example total · '+money(sum)));
    }catch(e){example.append(el('p',e.message))}
   }
   function row(r={}){
    if(entries.length>=10){feedback.textContent='Up to 10 charges per restaurant.';return}
    const card=el('fieldset'),name=el('input'),type=el('select'),amount=el('input'),enabled=el('input');
    card.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,140px),1fr));gap:12px;align-items:end;border:1px solid #9a8b7059;border-radius:12px;padding:12px;margin:14px 0;min-width:0';
    name.maxLength=36;name.value=r.name||'';name.placeholder='e.g. CGST';
    for(const [v,t] of [['percent','Percentage (%)'],['fixed','Fixed (₹)']]){
     const o=el('option',t);o.value=v;type.append(o);
    }
    type.value=r.kind||'percent';amount.type='number';amount.min='0.01';amount.step='0.01';amount.placeholder='0.00';
    if(r.value)amount.value=(r.value/100).toFixed(2);
    enabled.type='checkbox';enabled.checked=r.enabled??true;enabled.style.cssText='width:20px;min-height:20px;vertical-align:middle;margin-left:10px';
    const entry={name,type,amount,enabled};entries.push(entry);
    for(const [title,control] of [['Charge name',name],['Type',type],['Rate or amount',amount],['Enabled',enabled]]){
     const label=el('label',title);label.append(control);card.append(label);
    }
    card.append(button('Remove',()=>{entries.splice(entries.indexOf(entry),1);card.remove();preview()}));
    list.append(card);preview();
   }
   list.oninput=()=>{feedback.textContent='Unsaved changes';preview()};
   const add=button('Add charge',()=>row()),apply=button('Save bill charges',async()=>{
    try{
     const rules=read();
     if(!confirm('Apply '+rules.filter(r=>r.enabled).length+' enabled charges once per new table visit? Existing visits keep their original rates.'))return;
     const saved=await call({action:'save-charges',revision,rules});revision=saved.revision;
     feedback.textContent='Saved for new visits.';
    }catch(e){feedback.textContent=e.message}
   });
   add.disabled=apply.disabled=true;
   fees.append(el('summary','Bill charges · Fixed & percentage'),el('p','Enabled charges appear before ordering and apply once per bill. Each percentage uses the item subtotal. Only add lawful, disclosed amounts that are not already included in prices. No automatic service charges or tips.'),list,add,example,apply,feedback);
   root.append(fees,panel);
   call({action:'settings'}).then(s=>{revision=s.revision||0;(s.rules||[]).forEach(row);preview();add.disabled=apply.disabled=false;upi.value=s.upi;ad.value=s.ad;save.disabled=upi.disabled=ad.disabled=false}).catch(e=>notice.textContent=e.message);
  }
  tables.className=bills.className='visitGrid';
  root.append(el('h3','Table visits'),el('p','Give the group code only to diners at the same visit. Start a new visit between groups. Idle visits pause orders after 30 minutes.'),tables,el('h3','Payments to check'),notice,bills);
  const deliveryLabel=state=>({
   daily_pending:'Scheduled in daily statement',daily_sent:'Daily statement accepted by provider',daily_failed:'Daily statement needs review',
   sent:'Accepted by provider',delivered:'Delivered',pending:'Pending',sending:'Sending',
   delivery_unknown:'Unconfirmed. Check the provider before retrying.',failed:'Failed',
   domain_required:'Sending domain required',skipped_no_consent:'Customer did not opt in',
   missing_destination:'Missing contact details',not_configured:'Automatic delivery unavailable'
  }[state]||'Awaiting status');
  const receipts=el('div');receipts.className='visitGrid';
  root.append(el('h3','Paid receipts & delivery'),el('p','Owner email combines settled bills once per day after midnight IST. Individual PDFs are available here.'),receipts);
  const endpoint='/api/bills/retry-delivery';
  function renderReceipts(snapshot){
   const docs=snapshot.docs.filter(d=>d.data().paymentStatus==='paid')
    .sort((a,b)=>b.data().settledAt?.toMillis()-a.data().settledAt?.toMillis());
   receipts.replaceChildren();
   if(!docs.length)receipts.textContent='No paid receipts yet.';
   for(const d of docs){
    const inv=d.data(),card=el('article'),msg=el('p'),email=inv.deliveryEmailStatus,wa=inv.deliveryWhatsAppStatus;
    msg.setAttribute('role','status');
    card.append(el('strong',inv.invoiceNumber+' · Table '+inv.tableId),el('p','Paid '+money(inv.total*100)),
     el('p','Owner email · '+deliveryLabel(email)),el('p','Customer WhatsApp · '+deliveryLabel(wa)));
    if(inv.restaurantEmail&&['not_configured','failed','domain_required'].includes(email)){
     card.append(button('Retry owner email',async()=>{
      if(!confirm('Email the receipt '+inv.invoiceNumber+' to '+inv.restaurantEmail+'?'))return;
      try{
       const result=await call({invoiceId:d.id,channel:'email'},endpoint);
       msg.textContent='Owner email · '+deliveryLabel(result.delivery.email);
       if(useServer)await loadReceipts();
       return msg.textContent;
      }catch(err){msg.textContent=err.message;throw err}
     }));
    }
    if(inv.whatsappConsent===true&&/^\+[1-9]\d{7,14}$/.test(inv.customerPhone||'')&&
       !['sent','delivered','sending','delivery_unknown'].includes(wa)){
     card.append(button('Prepare WhatsApp copy',async()=>{
      if(!confirm('Prepare a private PDF link for the customer number ending '+inv.customerPhone.slice(-4)+'? It expires in 15 minutes.'))return;
      try{
       const result=await call({invoiceId:d.id,action:'receipt-link'},endpoint);
       if(!current||!card.isConnected)return;
       const link=el('a','Open WhatsApp and review');
       link.href='https://wa.me/'+inv.customerPhone.slice(1)+'?text='+encodeURIComponent('Payment receipt '+inv.invoiceNumber+' · '+money(inv.total*100)+' paid. Download within 15 minutes: '+result.url);
       link.target='_blank';link.rel='noopener noreferrer';link.referrerPolicy='no-referrer';
       msg.replaceChildren(link,el('p','Check the recipient and press Send in WhatsApp. Automatic status stays separate.'));
       setTimeout(()=>link.remove(),900000);
      }catch(err){msg.textContent=err.message;throw err}
     }));
    }
    card.append(msg);window.addPaidReceiptActions?.(card,inv,()=>current);receipts.append(card);
   }
  }
  let useServer=false,loading=false;
  async function loadReceipts(){
   if(!current||loading)return;
   loading=true;
   try{
    const {rows}=await call({action:'recent'},endpoint);
    if(current)renderReceipts({docs:rows.map(row=>({id:row.id,data:()=>row}))});
   }catch(error){if(current)receipts.textContent='Receipt list unavailable. '+error.message}
   finally{loading=false}
  }
  root.append(button('Refresh paid receipts',loadReceipts));
  const ledger=db.collection('invoices').where('restaurantId','==',restaurantId);
  unsub.push(ledger.orderBy('settledAt','desc').limit(20).onSnapshot(renderReceipts,()=>{
   if(!current)return;
   useServer=true;
   void loadReceipts();
  }));
  function draw(){
   tables.replaceChildren();
   for(const d of rows){
    const s=sessions.get(d.id),open=s&&s.status!=='closed',late=open&&s.status==='open'&&Date.now()-s.updatedAt?.toMillis()>=1800000;
    const card=el('article'),label=!open?(s&&!s.turnedOver?'Paid · Available':'Available'):late?'Idle · Review':s.status==='open'?'Occupied':'Bill requested';
    card.append(el('strong','Table '+d.id),el('p',label));
    if(!open||(!late&&s.status==='open'))card.append(button('Take order',()=>counter(d.id,open?s:null)));
    if(open){
     const data={tableId:d.id,visitId:s.sessionId};
     if(s.joinCode)card.append(el('p','Code '+s.joinCode));
     if(late)card.append(button('Resume',async()=>{await call({...data,action:'resume'});return 'Visit resumed.'}));
     card.append(button('New visit',async()=>{
      if(!confirm('Close visit '+s.sessionId+'? Outstanding orders will stay on a separate unpaid bill.'))return;
      await call({...data,action:'turnover'});return 'Ready for the next group.';
     }));
    }
    tables.append(card);
   }
  }
  const failed=()=>notice.textContent='Live updates interrupted. Refresh before confirming payment.';
  unsub.push(venue.collection('tables').onSnapshot(s=>{rows=s.docs.filter(d=>d.data().active);draw()},failed),
   venue.collection('tableSessions').onSnapshot(s=>{sessions=new Map(s.docs.map(d=>[d.id,d.data()]));draw()},failed),
   db.collection('bills').where('restaurantId','==',restaurantId).where('status','==','outstanding').onSnapshot(snapshot=>{
    bills.replaceChildren();if(snapshot.empty)bills.textContent='No outstanding payments.';
    for(const d of snapshot.docs){
     const b=d.data(),c=b.claim,card=el('article'),remaining=(b.totalPaise??Math.round(b.total*100))-(b.paidPaise||0),amount=c?.amount||remaining;
     card.append(el('strong',(b.detached?'Earlier visit ':'Visit ')+b.tableSessionId),el('p','Due '+money(remaining)+' of '+money(b.total*100)));
     if(b.charges?.length){
      card.append(el('p','Items · ₹'+b.subtotal));
      for(const r of b.charges)card.append(el('p',r.name+(r.kind==='percent'?' '+r.value/100+'%':'')+' · '+money(r.amountPaise)));
     }
     const data={billId:d.id,version:b.version||0,claimId:c?.id};
     const method=el('select');method.setAttribute('aria-label','Payment method');
     for(const v of c?['upi']:['cash','card','upi','other']){const option=el('option',v.toUpperCase());option.value=v;method.append(option)}
     if(c)card.append(el('p','Payment pending · '+money(amount)+' to '+c.upi+' · '+c.id),button('Release unpaid attempt',async()=>{
      if(!confirm('Check the bank first. Release only if the transfer did not arrive and is not processing.'))return;
      await call({...data,action:'release'});return 'Attempt released. Balance unchanged.';
     }));
     card.append(method,button('Confirm '+money(amount),async()=>{
      if(!confirm('Have you verified receipt of '+money(amount)+' by '+method.value.toUpperCase()+' for visit '+b.tableSessionId+'?'))return;
      const result=await call({...data,paymentMethod:method.value});
      if(!result.partial&&useServer)await loadReceipts();
      return result.partial?'Share recorded. Balance '+money(result.remaining):'Paid · '+result.invoiceNumber+' · Email — '+deliveryLabel(result.delivery?.email)+' · WhatsApp — '+deliveryLabel(result.delivery?.whatsapp);
     }));
     bills.append(card);
    }
   },failed));
 };
})();