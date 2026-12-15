(()=>{
 const el=(tag,txt='')=>{const e=document.createElement(tag);e.textContent=txt;return e};
 const money=n=>'₹'+(n/100).toFixed(2);
 let stop=()=>{};
 window.stopVisitDesk=()=>stop();
 window.startVisitDesk=(db,user,restaurantId,anchor,owner)=>{
  stop();
  const root=el('section'),tables=el('div'),bills=el('div'),notice=el('p'),venue=db.collection('restaurants').doc(restaurantId),unsub=[];
  anchor.before(root);root.className='visitDesk';notice.setAttribute('role','status');
  let current=true,rows=[],sessions=new Map();
  const timer=setInterval(draw,30000);
  stop=()=>{current=false;clearInterval(timer);unsub.forEach(f=>f());root.remove()};
  async function call(data){
   const token=await user.getIdToken();if(!current)throw Error('Session ended.');
   const r=await fetch('/api/bills/settle',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({restaurantId,...data})});
   const result=await r.json();if(!r.ok)throw Error(result.error||'Please refresh.');return result;
  }
  function button(label,fn){
   const b=el('button',label);b.type='button';b.onclick=async()=>{if(!current)return;b.disabled=true;
    try{const result=await fn();if(result)notice.textContent=result}
    catch(e){notice.textContent=e.message}finally{b.disabled=false}};
   return b;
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
   root.append(panel);
   call({action:'settings'}).then(s=>{upi.value=s.upi;ad.value=s.ad;save.disabled=upi.disabled=ad.disabled=false}).catch(e=>notice.textContent=e.message);
  }
  tables.className=bills.className='visitGrid';
  root.append(el('h3','Table visits'),el('p','Give the group code only to diners at the same visit. Start a new visit between groups. Idle visits pause orders after 30 minutes.'),tables,el('h3','Payments to check'),notice,bills);
  function draw(){
   tables.replaceChildren();
   for(const d of rows){
    const s=sessions.get(d.id),open=s&&s.status!=='closed',late=open&&s.status==='open'&&Date.now()-s.updatedAt?.toMillis()>=1800000;
    const card=el('article'),label=!open?(s&&!s.turnedOver?'Paid · Available':'Available'):late?'Idle · Review':s.status==='open'?'Occupied':'Bill requested';
    card.append(el('strong','Table '+d.id),el('p',label));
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
     const b=d.data(),c=b.claim,card=el('article'),remaining=b.total*100-(b.paidPaise||0),amount=c?.amount||remaining;
     card.append(el('strong',(b.detached?'Earlier visit ':'Visit ')+b.tableSessionId),el('p','Due '+money(remaining)+' of '+money(b.total*100)));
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
      return result.partial?'Share recorded. Balance '+money(result.remaining):'Paid · '+result.invoiceNumber;
     }));
     bills.append(card);
    }
   },failed));
 };
})();