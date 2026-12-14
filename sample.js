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
