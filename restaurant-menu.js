(function(){
 const $=id=>document.getElementById(id),params=new URLSearchParams(location.search);
 const restaurantId=params.get('restaurant'),tableId=params.get('table')||'',cart=new Map();
 const orderKeyName='qr-order-key:'+location.pathname+location.search,sessionKeyName='qr-table-session:'+restaurantId+':'+tableId;
 function newKey(){return Array.from(window.crypto.getRandomValues(new Uint8Array(24)),b=>b.toString(16).padStart(2,'0')).join('');}
 function key(){try{return sessionStorage.getItem(orderKeyName)||newKey();}catch(e){return newKey();}}
 const receiptKeyName='qr-order-receipt:'+restaurantId+':'+tableId;
 const cartKeyName='qr-order-cart:'+restaurantId+':'+tableId;
 let idempotencyKey=key(),sessionId=null,db,items=[],billRequested=false,submitting=false,receipt=null;
 try{
  receipt=JSON.parse(sessionStorage.getItem(receiptKeyName)||'null');
  for(const line of JSON.parse(sessionStorage.getItem(cartKeyName)||'[]')){
   if(line&&typeof line.id==='string'&&Number.isInteger(line.qty)&&line.qty>0&&Number.isInteger(line.price))cart.set(line.id,line);
  }
 }catch(e){}
 try{sessionId=sessionStorage.getItem(sessionKeyName);}catch(e){}
 function rotateKey(){idempotencyKey=newKey();try{sessionStorage.setItem(orderKeyName,idempotencyKey);}catch(e){}}
 try{if(!sessionStorage.getItem(orderKeyName))sessionStorage.setItem(orderKeyName,idempotencyKey);}catch(e){}
 if(!restaurantId||!tableId||!/^[A-Za-z0-9_-]{1,40}$/.test(restaurantId)||!/^[A-Za-z0-9_-]{1,40}$/.test(tableId)){$('hotelName').textContent='Table QR required';$('menu').textContent='Scan the QR code placed on your restaurant table.';return;}
 if(!window.FIREBASE_CONFIG||String(window.FIREBASE_CONFIG.apiKey).startsWith('REPLACE')){$('hotelName').textContent='Menu temporarily unavailable';return;}
 firebase.initializeApp(window.FIREBASE_CONFIG);db=firebase.firestore();$('tableLabel').textContent='DINE-IN · TABLE '+tableId.toUpperCase();
 const ref=db.collection('restaurants').doc(restaurantId);
 let stopMenu=null,menuReady=false;
 async function validateTable(){
  try{
   const response=await fetch('/api/orders',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action:'menu-info',restaurantId,tableId})});
   const restaurant=await response.json();
   if(!response.ok)throw Error(restaurant.error||'This table QR is unavailable.');
   menuReady=true;
   $('hotelName').textContent=restaurant.name;
   $('hotelMeta').textContent=restaurant.propertyType.toUpperCase();
   document.documentElement.style.setProperty('--accent',restaurant.brandColor);
   document.title=restaurant.name+' · Menu';
   ['waiterBtn','waterBtn','billBtn'].forEach(id=>$(id).hidden=false);
   drawCart();
   if(!stopMenu)stopMenu=ref.collection('menuItems').onSnapshot(s=>{
    if(!menuReady)return;
    items=s.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>(a.category||'').localeCompare(b.category||'')||(a.name||'').localeCompare(b.name||''));
    render();
   },()=>{
    $('menu').textContent='The menu could not be loaded. Please ask restaurant staff for help.';
    menuReady=false;drawCart();
    if(stopMenu){stopMenu();stopMenu=null;}
   });
  }catch(e){
   $('hotelName').textContent='Menu temporarily unavailable';
   $('menu').textContent='Please scan the table QR again or ask restaurant staff for help.';
   menuReady=false;
   if(stopMenu){stopMenu();stopMenu=null;}
   ['waiterBtn','waterBtn','billBtn'].forEach(id=>$(id).hidden=true);
   drawCart();
  }
 }
 ['waiterBtn','waterBtn','billBtn'].forEach(id=>$(id).hidden=true);
 validateTable();
 const tableStatusTimer=setInterval(()=>{if(document.visibilityState==='visible')validateTable();},60000);
 window.addEventListener('pagehide',()=>{clearInterval(tableStatusTimer);if(stopMenu)stopMenu();},{once:true});
 function render(){const root=$('menu');root.innerHTML='';if(!items.length){root.textContent='The restaurant is updating its menu. Please check again shortly.';return;}const groups={};items.forEach(x=>(groups[x.category||'Menu']??=[]).push(x));Object.entries(groups).forEach(([cat,list])=>{const h=document.createElement('h2');h.className='category';h.textContent=cat;root.appendChild(h);list.forEach(x=>{const row=document.createElement('article');row.className='dish';if(x.imageUrl){const im=document.createElement('img');im.src=x.imageUrl;im.alt=x.name;row.appendChild(im);}const info=document.createElement('div');info.className='dishmain';const name=document.createElement('h3');name.textContent=x.name;const desc=document.createElement('div');desc.className='desc';desc.textContent=x.description||'';info.append(name,desc);row.appendChild(info);const side=document.createElement('div');side.style.textAlign='right';const price=document.createElement('div');price.className='price';price.textContent='₹'+Number(x.price).toLocaleString('en-IN');side.appendChild(price);if(x.available!==false&&!billRequested){const add=document.createElement('button');add.className='add';add.textContent='Add';add.onclick=()=>{if(submitting)return;const a=cart.get(x.id)||{id:x.id,name:x.name,price:x.price,qty:0};if(a.qty<20)a.qty++;cart.set(x.id,a);drawCart();};side.appendChild(add);}else if(x.available===false){const sold=document.createElement('div');sold.className='sold';sold.textContent='Currently unavailable';side.appendChild(sold);}row.appendChild(side);root.appendChild(row);});});}
 function drawCart(){try{sessionStorage.setItem(cartKeyName,JSON.stringify([...cart.values()]));}catch(e){}$('submit').disabled=!menuReady||submitting||billRequested||cart.size===0;let count=0,total=0;for(const x of cart.values()){count+=x.qty;total+=x.qty*x.price;}$('cartButton').hidden=!menuReady||count===0;$('cartButton').textContent='Your order · '+count+' items · ₹'+total.toLocaleString('en-IN');$('lines').innerHTML='';for(const x of cart.values()){const line=document.createElement('div');line.className='line';const name=document.createElement('span');name.textContent=x.name+' · ₹'+x.price;const controls=document.createElement('div');controls.className='qty';const minus=document.createElement('button');minus.textContent='−';minus.onclick=()=>{if(submitting)return;x.qty--;if(x.qty<1)cart.delete(x.id);drawCart();};const q=document.createElement('b');q.textContent=x.qty;const plus=document.createElement('button');plus.textContent='+';plus.onclick=()=>{if(submitting)return;if(x.qty<20)x.qty++;drawCart();};controls.append(minus,q,plus);line.append(name,controls);$('lines').appendChild(line);} $('total').textContent='₹'+total.toLocaleString('en-IN');}
 $('cartButton').onclick=()=>{$('layer').style.display='flex';};$('close').onclick=()=>{$('layer').style.display='none';};
 const statusLabels={new:'Sent',accepted:'Accepted',preparing:'Preparing',ready:'Ready',completed:'Completed',cancelled:'Cancelled'};
 function showReceipt(data){
  if(!receipt)return;
  $('receiptPanel').hidden=false;
  $('receiptStatus').textContent='Order '+receipt.orderId.slice(0,8)+' · '+(statusLabels[data.status]||'Received')+' · '+(data.paymentStatus==='paid'?'Paid':'Not yet paid');
 }
 $('refreshOrder').onclick=async()=>{
  if(!receipt)return;
  const button=$('refreshOrder');button.disabled=true;
  try{
   const result=await fetch('/api/orders',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action:'status',orderId:receipt.orderId,receiptToken:receipt.receiptToken})});
   const data=await result.json();if(!result.ok)throw Error(data.error||'Could not check this order.');
   showReceipt(data);
  }catch(e){$('receiptStatus').textContent=e.message;}
  finally{button.disabled=false;}
 };
 if(receipt&&typeof receipt.orderId==='string'&&receipt.receiptToken){showReceipt(receipt);$('refreshOrder').click();}
 async function refreshCartPrices(){
  const col=ref.collection('menuItems');
  const snapshots=await Promise.all([...cart.keys()].map(id=>col.doc(id).get({source:'server'})));
  for(const snap of snapshots){
   const item=snap.exists?snap.data():null;
   if(!item||item.available===false){cart.delete(snap.id);continue;}
   const line=cart.get(snap.id);
   if(line){line.price=item.price;line.name=item.name;}
  }
  drawCart();
 }
 $('submit').onclick=async()=>{
  if(!menuReady||submitting||billRequested||!cart.size)return;
  const btn=$('submit');submitting=true;drawCart();btn.textContent='Submitting…';
  try{
   const r=await fetch('/api/orders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    restaurantId,tableId,items:[...cart.values()].map(x=>({id:x.id,quantity:x.qty,expectedUnitPrice:x.price})),idempotencyKey})});
   const data=await r.json();
   if(!r.ok){
    if(['ITEM_UNAVAILABLE','PRICE_CHANGED'].includes(data.code)){
     await refreshCartPrices();
     throw Error('The menu changed. Review the updated items and total, then submit again if you still want to order.');
    }
    throw Error(data.error||'Order failed');
   }
   sessionId=data.sessionId;
   if(data.receiptToken){receipt={orderId:data.orderId,receiptToken:data.receiptToken,status:data.status,paymentStatus:data.paymentStatus};showReceipt(data);}
   try{
    sessionStorage.setItem(sessionKeyName,sessionId);
    if(data.receiptToken)sessionStorage.setItem(receiptKeyName,JSON.stringify(receipt));
   }catch(e){}
   cart.clear();rotateKey();
   $('msg').textContent='Order '+data.orderId.slice(0,8)+' received. Use Your last order to check its status.';
   btn.textContent='Place order';
  }catch(e){$('msg').textContent=e.message;btn.textContent='Place order';}
  finally{submitting=false;drawCart();}
 };
 function serviceKey(type){const name='qr-service-key:'+restaurantId+':'+tableId+':'+type;try{let value=sessionStorage.getItem(name);if(!value){value=newKey();sessionStorage.setItem(name,value);}return value;}catch(e){return newKey();}}
 function clearServiceKey(type){try{sessionStorage.removeItem('qr-service-key:'+restaurantId+':'+tableId+':'+type);}catch(e){}}
 async function request(type,button){let customerPhone=null,whatsappConsent=false;if(type==='bill'&&window.confirm('Would you like the final paid receipt on WhatsApp? You can press Cancel to request the bill without a message.')){
 customerPhone=window.prompt('WhatsApp number with country code (example: +919876543210):');
 if(customerPhone){
  customerPhone=customerPhone.replace(/[\s().-]/g,'');
  if(/^\d{10}$/.test(customerPhone))customerPhone='+91'+customerPhone;
  if(!/^\+[1-9]\d{7,14}$/.test(customerPhone)){$('serviceMsg').textContent='Enter a valid international number, or choose no WhatsApp.';return;}
  whatsappConsent=window.confirm('Send this table visit’s final paid receipt to '+customerPhone+' after payment?');
  if(!whatsappConsent)customerPhone=null;
 }
}button.disabled=true;button.textContent='Sending…';try{const r=await fetch('/api/service-requests',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({restaurantId,tableId,type,idempotencyKey:serviceKey(type),customerPhone,whatsappConsent})});const data=await r.json();if(!r.ok)throw Error(data.error||'Request failed');clearServiceKey(type);if(type==='bill'){billRequested=true;render();$('serviceMsg').textContent='Bill requested. Current unpaid total: ₹'+Number(data.billTotal||0).toLocaleString('en-IN')+'. Staff will bring your final bill. Online payment is not enabled yet.';['waiterBtn','waterBtn','billBtn'].forEach(id=>$(id).disabled=true);button.textContent='Bill requested';}else{$('serviceMsg').textContent=type==='waiter'?'A waiter has been requested at your table.':'Water has been requested at your table.';button.textContent='Request sent';setTimeout(()=>{button.disabled=false;button.textContent=type==='waiter'?'Call waiter':'Request water';},4000);}}catch(e){$('serviceMsg').textContent=e.message;button.disabled=false;button.textContent=type==='waiter'?'Call waiter':type==='water'?'Request water':'Request bill';}}
 $('waiterBtn').onclick=()=>request('waiter',$('waiterBtn'));$('waterBtn').onclick=()=>request('water',$('waterBtn'));$('billBtn').onclick=()=>request('bill',$('billBtn'));drawCart();
})();