(() => {
 const send=document.getElementById('send'), feedback=document.getElementById('feedback');
 const dishes=Array.from(document.querySelectorAll('[data-price]'));
 let count=0,total=0,done=false;
 function reset(){
  count=total=0;done=false;send.disabled=true;send.textContent='Add a dish to start';
  dishes.forEach(b=>{b.textContent='+';b.disabled=false;});
  feedback.textContent='Sample only. No live orders.';
 }
 for(const b of dishes)b.onclick=()=>{
  b.textContent=String((Number(b.textContent)||0)+1);
  count++;total+=Number(b.dataset.price);send.disabled=false;
  send.textContent='Place sample order · ₹'+total;
  feedback.textContent=count+(count===1?' item':' items')+' · Demo only';
  if(count===20)dishes.forEach(d=>d.disabled=true);
 };
 send.onclick=()=>{
  if(done)return reset();
  if(!count)return;
  dishes.forEach(d=>d.disabled=true);done=true;
  feedback.textContent='Demo · Table 07 · ₹'+total;
  send.textContent='Order received! Try again ↻';
 };
 document.getElementById('reset').onclick=reset;
})();

(()=>{
 const root=document.getElementById('publicPlans');
 if(!root)return;
 function planCycle({billingPeriod,billingInterval=1}){
 const unit={daily:'day',weekly:'week',monthly:'month',yearly:'year'}[billingPeriod]||'month';
 return billingInterval===1?unit:billingInterval+' '+unit+'s';
}

 const status=document.getElementById('priceStatus');
 let sequence=0;
 async function refresh(){
  const version=++sequence, controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),8000);
  try{
   const res=await fetch('/api/billing/create-subscription',{cache:'no-store',signal:controller.signal});
   if(!res.ok)throw Error();
   const {plans}=await res.json();
   if(version!==sequence)return;
   if(!Array.isArray(plans)||plans.some(p=>!p.name||!Number.isFinite(p.baseAmount)))throw Error();
   const starting=document.getElementById('planStart');
   if(starting?.parentElement){
    const monthly=plans.filter(p=>p.billingPeriod==='monthly'&&p.billingInterval===1).sort((a,b)=>a.baseAmount-b.baseAmount)[0];
    starting.parentElement.hidden=!monthly;
    if(monthly)starting.textContent='₹'+monthly.baseAmount.toLocaleString('en-IN')+' / month';
   }
   if(status)status.textContent='';
   if(!plans.length){root.textContent='Contact TableReach for current pricing.';return;}
   root.replaceChildren(...plans.map(plan=>{
    const card=document.createElement('article'),title=document.createElement('h3');
    const price=document.createElement('b'),limit=document.createElement('p');
    title.textContent=plan.name;
    price.textContent='₹'+Number(plan.baseAmount).toLocaleString('en-IN');
    limit.textContent=plan.qrLimit===null?'Unlimited active tables':plan.qrLimit+(plan.qrLimit===1?' active table':' active tables');
    card.append(title,price,' / '+planCycle(plan),limit);
    return card;
   }));
  }catch{
   if(version!==sequence||!status)return;
   const retry=document.createElement('button');
   retry.textContent='Retry pricing';retry.onclick=refresh;
   status.replaceChildren('Showing previously published prices. Confirm current terms before subscribing.',retry);
  }finally{clearTimeout(timer)}
 }
 refresh();
 window.addEventListener('pageshow',event=>{if(event.persisted)refresh();});
})();
