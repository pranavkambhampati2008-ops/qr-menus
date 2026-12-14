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

 async function refresh(){
  try{
   const res=await fetch('/api/billing/create-subscription',{cache:'no-store'});
   if(!res.ok)throw Error();
   const {plans}=await res.json();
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
   const retry=document.createElement('button');
   retry.textContent='Retry pricing';retry.onclick=refresh;
   root.replaceChildren('Pricing is temporarily unavailable.',retry);
  }
 }
 refresh();
 window.addEventListener('pageshow',event=>{if(event.persisted)refresh();});
})();
