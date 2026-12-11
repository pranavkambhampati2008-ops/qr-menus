(function(){
 const $=id=>document.getElementById(id),params=new URLSearchParams(location.search);
 const restaurantId=params.get('restaurant'),tableId=params.get('table')||'',cart=new Map();
 const orderKeyName='qr-order-key:'+location.pathname+location.search,sessionKeyName='qr-table-session:'+restaurantId+':'+tableId;
 function newKey(){return window.crypto&&crypto.randomUUID?crypto.randomUUID():'req_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2)+Math.random().toString(36).slice(2);}
 function key(){try{return sessionStorage.getItem(orderKeyName)||newKey();}catch(e){return newKey();}}
 let idempotencyKey=key(),sessionId=null,db,items=[],billRequested=false;
 try{sessionId=sessionStorage.getItem(sessionKeyName);}catch(e){}
 function rotateKey(){idempotencyKey=newKey();try{sessionStorage.setItem(orderKeyName,idempotencyKey);}catch(e){}}
 try{if(!sessionStorage.getItem(orderKeyName))sessionStorage.setItem(orderKeyName,idempotencyKey);}catch(e){}
 if(!restaurantId||!tableId||!/^[A-Za-z0-9_-]{1,40}$/.test(restaurantId)||!/^[A-Za-z0-9_-]{1,40}$/.test(tableId)){$('hotelName').textContent='Table QR required';$('menu').textContent='Scan the QR code placed on your restaurant table.';return;}
 if(!window.FIREBASE_CONFIG||String(window.FIREBASE_CONFIG.apiKey).startsWith('REPLACE')){$('hotelName').textContent='Menu temporarily unavailable';return;}
 firebase.initializeApp(window.FIREBASE_CONFIG);db=firebase.firestore();$('tableLabel').textContent='DINE-IN · TABLE '+tableId.toUpperCase();
 const ref=db.collection('restaurants').doc(restaurantId);
 let stopRestaurant=null,stopMenu=null;
 // A copied or guessed restaurant URL is not enough: the table must exist and be active.
 // The printed QR contains this restaurant/table pair; all customer menu data loads only
 // after Firestore confirms that exact table is registered and active.
 ref.collection('tables').doc(tableId).get().then(tableSnap=>{
  if(!tableSnap.exists||tableSnap.data().active!==true){
   $('hotelName').textContent='Valid table QR required';
   $('menu').textContent='This table QR is not registered or has been deactivated. Please ask restaurant staff for assistance.';
   $('tableLabel').textContent='';
   ['cartButton','waiterBtn','waterBtn','billBtn'].forEach(id=>$(id).hidden=true);
   return;
  }
  stopRestaurant=ref.onSnapshot(s=>{
   if(!s.exists||s.data().status!=='active'||(s.data().subscriptionStatus&&s.data().subscriptionStatus!=='active')){
    $('hotelName').textContent='Menu currently unavailable';
    $('menu').textContent='Please contact the restaurant team.';
    ['cartButton','waiterBtn','waterBtn','billBtn'].forEach(id=>$(id).hidden=true);
    return;
   }
   const restaurant=s.data();
   $('hotelName').textContent=restaurant.name;
   $('hotelMeta').textContent=(restaurant.propertyType||'RESTAURANT').toUpperCase();
   document.documentElement.style.setProperty('--accent',restaurant.brandColor||'#c9a84c');
   document.title=restaurant.name+' · Menu';
  },()=>{
   $('hotelName').textContent='Menu temporarily unavailable';
   $('menu').textContent='We could not verify this restaurant. Please try scanning the table QR again.';
  });
  stopMenu=ref.collection('menuItems').onSnapshot(s=>{
   items=s.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>(a.category||'').localeCompare(b.category||'')||(a.name||'').localeCompare(b.name||''));
   render();
  },()=>{
   $('menu').textContent='The menu could not be loaded. Please ask restaurant staff for help.';
  });
 }).catch(()=>{
  $('hotelName').textContent='Unable to verify table QR';
  $('menu').textContent='Please check your connection or ask restaurant staff for a fresh QR code.';
  ['cartButton','waiterBtn','waterBtn','billBtn'].forEach(id=>$(id).hidden=true);
 });
 function render(){const root=$('menu');root.innerHTML='';if(!items.length){root.textContent='The restaurant is updating its menu. Please check again shortly.';return;}const groups={};items.forEach(x=>(groups[x.category||'Menu']??=[]).push(x));Object.entries(groups).forEach(([cat,list])=>{const h=document.createElement('h2');h.className='category';h.textContent=cat;root.appendChild(h);list.forEach(x=>{const row=document.createElement('article');row.className='dish';if(x.imageUrl){const im=document.createElement('img');im.src=x.imageUrl;im.alt=x.name;row.appendChild(im);}const info=document.createElement('div');info.className='dishmain';const name=document.createElement('h3');name.textContent=x.name;const desc=document.createElement('div');desc.className='desc';desc.textContent=x.description||'';info.append(name,desc);row.appendChild(info);const side=document.createElement('div');side.style.textAlign='right';const price=document.createElement('div');price.className='price';price.textContent='₹'+Number(x.price).toLocaleString('en-IN');side.appendChild(price);if(x.available!==false&&!billRequested){const add=document.createElement('button');add.className='add';add.textContent='Add';add.onclick=()=>{const a=cart.get(x.id)||{id:x.id,name:x.name,price:x.price,qty:0};if(a.qty<20)a.qty++;cart.set(x.id,a);drawCart();};side.appendChild(add);}else if(x.available===false){const sold=document.createElement('div');sold.className='sold';sold.textContent='Currently unavailable';side.appendChild(sold);}row.appendChild(side);root.appendChild(row);});});}
 function drawCart(){let count=0,total=0;for(const x of cart.values()){count+=x.qty;total+=x.qty*x.price;}$('cartButton').hidden=count===0;$('cartButton').textContent='Your order · '+count+' items · ₹'+total.toLocaleString('en-IN');$('lines').innerHTML='';for(const x of cart.values()){const line=document.createElement('div');line.className='line';const name=document.createElement('span');name.textContent=x.name+' · ₹'+x.price;const controls=document.createElement('div');controls.className='qty';const minus=document.createElement('button');minus.textContent='−';minus.onclick=()=>{x.qty--;if(x.qty<1)cart.delete(x.id);drawCart();};const q=document.createElement('b');q.textContent=x.qty;const plus=document.createElement('button');plus.textContent='+';plus.onclick=()=>{if(x.qty<20)x.qty++;drawCart();};controls.append(minus,q,plus);line.append(name,controls);$('lines').appendChild(line);} $('total').textContent='₹'+total.toLocaleString('en-IN');}
 $('cartButton').onclick=()=>{$('layer').style.display='flex';};$('close').onclick=()=>{$('layer').style.display='none';};
 $('submit').onclick=async()=>{const btn=$('submit');btn.disabled=true;btn.textContent='Submitting…';try{const r=await fetch('/api/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({restaurantId,tableId,items:[...cart.values()].map(x=>({id:x.id,quantity:x.qty})),idempotencyKey})});const data=await r.json();if(!r.ok)throw Error(data.error||'Order failed');sessionId=data.sessionId;try{sessionStorage.setItem(sessionKeyName,sessionId);}catch(e){}cart.clear();rotateKey();drawCart();$('msg').textContent='Order sent to the kitchen. Order '+data.orderId.slice(0,8)+'. You can add another order whenever you are ready.';btn.textContent='Order placed';}catch(e){$('msg').textContent=e.message;btn.disabled=false;btn.textContent='Try again';}};
 function serviceKey(type){const name='qr-service-key:'+restaurantId+':'+tableId+':'+type;try{let value=sessionStorage.getItem(name);if(!value){value=newKey();sessionStorage.setItem(name,value);}return value;}catch(e){return newKey();}}
 function clearServiceKey(type){try{sessionStorage.removeItem('qr-service-key:'+restaurantId+':'+tableId+':'+type);}catch(e){}}
 async function request(type,button){let customerPhone=null,whatsappConsent=false;if(type==='bill'){customerPhone=window.prompt('Enter your WhatsApp number with country code (example: +919876543210) to receive the final paid bill:');if(!customerPhone){$('serviceMsg').textContent='Bill request cancelled. A WhatsApp number is required for bill delivery.';return;}customerPhone=customerPhone.replace(/[\s().-]/g,'');if(/^\d{10}$/.test(customerPhone))customerPhone='+91'+customerPhone;if(!/^\+[1-9]\d{7,14}$/.test(customerPhone)){$('serviceMsg').textContent='Enter a valid WhatsApp number in international format, such as +919876543210.';return;}whatsappConsent=window.confirm('I agree to receive this table visit’s final paid bill on WhatsApp at '+customerPhone+'. The bill will be generated and sent only after staff confirms payment.');if(!whatsappConsent){$('serviceMsg').textContent='WhatsApp consent is required to request the final bill.';return;}}button.disabled=true;button.textContent='Sending…';try{const r=await fetch('/api/service-requests',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({restaurantId,tableId,type,idempotencyKey:serviceKey(type),customerPhone,whatsappConsent})});const data=await r.json();if(!r.ok)throw Error(data.error||'Request failed');clearServiceKey(type);if(type==='bill'){billRequested=true;render();$('serviceMsg').textContent='Bill requested. Current unpaid total: ₹'+Number(data.billTotal||0).toLocaleString('en-IN')+'. Staff will confirm payment; your final paid receipt will be sent to WhatsApp and the restaurant business email. Online payment is not enabled yet.';['waiterBtn','waterBtn','billBtn'].forEach(id=>$(id).disabled=true);button.textContent='Bill requested';}else{$('serviceMsg').textContent=type==='waiter'?'A waiter has been requested at your table.':'Water has been requested at your table.';button.textContent='Request sent';setTimeout(()=>{button.disabled=false;button.textContent=type==='waiter'?'Call waiter':'Request water';},4000);}}catch(e){$('serviceMsg').textContent=e.message;button.disabled=false;button.textContent=type==='waiter'?'Call waiter':type==='water'?'Request water':'Request bill';}}
 $('waiterBtn').onclick=()=>request('waiter',$('waiterBtn'));$('waterBtn').onclick=()=>request('water',$('waterBtn'));$('billBtn').onclick=()=>request('bill',$('billBtn'));drawCart();
})();