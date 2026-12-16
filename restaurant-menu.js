(function(){
 const $=id=>document.getElementById(id),params=new URLSearchParams(location.search);
 const restaurantId=params.get('restaurant'),tableId=params.get('table')||'',cart=new Map();
 const validId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,40}$/.test(value);
 const validLink=params.getAll('restaurant').length===1&&params.getAll('table').length===1&&validId(restaurantId)&&validId(tableId);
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
 if(!validLink){$('hotelName').textContent='Table QR required';$('menu').textContent='This table link is incomplete or invalid. Scan the QR code on your table, or ask restaurant staff for help.';return;}
 const serviceButtons=['waiterBtn','waterBtn','helpBtn','billBtn'];
 function setServiceVisible(ready){$('tableService').hidden=!ready;serviceButtons.forEach(id=>$(id).hidden=!ready);}
 setServiceVisible(false);
 try{
  const config=window.FIREBASE_CONFIG;
  if(!config||typeof config.apiKey!=='string'||!config.apiKey||config.apiKey.startsWith('REPLACE')||!window.firebase)throw Error();
  firebase.initializeApp(config);db=firebase.firestore();
 }catch{
  $('hotelName').textContent='Menu temporarily unavailable';
  $('menu').textContent='The menu connection did not load. Refresh this page or ask restaurant staff for help.';
  return;
 }
 $('tableLabel').textContent='DINE-IN · TABLE '+tableId.toUpperCase();
 const ref=db.collection('restaurants').doc(restaurantId);
 const menuDesigns=new Set(['signature','botanical','noir']);
 const categoryNav=$('menuCategoryNav');
 const searchWrap=$('menuSearchWrap'),searchInput=$('menuSearch'),searchStatus=$('menuSearchCount');
 const searchText=value=>String(value??'').normalize('NFKC').toLocaleLowerCase();
 const dietaryLabels=new Map([['vegetarian','Vegetarian'],['non_vegetarian','Non-vegetarian']]);
 searchInput.addEventListener('input',()=>{if(active&&menuReady)render();});
 function applyPresentation(restaurant){
  document.documentElement.dataset.menuDesign=menuDesigns.has(restaurant?.menuDesign)?restaurant.menuDesign:'signature';
  const watermark=$('planWatermark');
  if(watermark)watermark.hidden=restaurant?.showWatermark===false;
  if(/^#[0-9a-f]{6}$/i.test(restaurant?.brandColor||''))document.documentElement.style.setProperty('--merchant-accent',restaurant.brandColor);
  else document.documentElement.style.removeProperty('--merchant-accent');
 }
 function applyPublicProfile(profile) {
  const cover=$('guestCover');
  cover.hidden=true;
  try{
    const url=new URL(profile?.coverUrl);
    if(url.protocol==="https:"&&!url.username&&!url.password){
      cover.onerror=()=>{cover.hidden=true};
      if(cover.src!==url.href)cover.src=url.href;
      cover.hidden=cover.complete&&!cover.naturalWidth;
    }else cover.removeAttribute('src');
  }catch{cover.removeAttribute('src')}
  const logo=$('guestLogo'); let safeLogo="";
  try{
   if(profile?.logoUrl){
    const u=new URL(profile.logoUrl,location.origin);
    const managed=u.origin===location.origin&&u.pathname==='/api/orders'&&u.searchParams.get('media')==='logo'&&u.searchParams.get('restaurant')===restaurantId;
    if((managed||u.protocol==='https:')&&!u.username&&!u.password)safeLogo=u.href;
   }
  }catch{}
  if(safeLogo){if(logo.src!==safeLogo)logo.src=safeLogo;logo.hidden=false;}
  else{logo.removeAttribute('src');logo.hidden=true;}
  for(const [id,value] of Object.entries({guestDescription:profile?.description,guestAddress:profile?.address,
   guestHours:profile?.hours?'Hours: '+profile.hours:''})){
   const el=$(id);el.textContent=typeof value==='string'?value:'';el.hidden=!el.textContent;
  }
  $('guestProperty').hidden=!safeLogo&&!profile?.description&&!profile?.address&&!profile?.hours;
 }
 $('guestLogo').addEventListener('error',()=>{$('guestLogo').hidden=true;});
 let stopMenu=null,menuReady=false,checking=null,active=true,tableStatusTimer=null,greetingReadAt=null;
 function clearGreeting(){greetingReadAt=null;window.TableReachGuestGreeting?.set(null);}
 function stopMenuListener(){if(stopMenu){stopMenu();stopMenu=null;}}
 function hideBill(){
  billVersion++;
  $('receiptPanel').hidden=true;
  $('receiptStatus').textContent='';
  $('checkoutBox').replaceChildren();
  $('visitBox').replaceChildren();
 }
 function unavailable(kind){
  hideBill();
  const linkClosed=kind==='table',limited=kind==='limited';
  $('hotelName').textContent=linkClosed?'Table QR unavailable':'Menu temporarily unavailable';
  $('hotelMeta').textContent='Restaurant menu';
  $('menu').textContent=linkClosed?'This table link is not active. Check the QR code on your table or ask restaurant staff.':
    limited?'The menu is getting many requests. Wait a minute and try again.':
      'The menu could not connect. Refresh this page or ask restaurant staff for help.';
  if(categoryNav)categoryNav.hidden=true;
  searchWrap.hidden=true;searchStatus.textContent='';
  applyPresentation(null);applyPublicProfile(null);clearGreeting();
  menuReady=false; stopMenuListener(); setServiceVisible(false); drawCart();
 }
 let policy={rules:[],revision:0};
 const chargeText=r=>r.name+' · '+(r.kind==='percent'?r.value/100+'%':'₹'+(r.value/100).toFixed(2));
 const chargeNote=document.createElement('p');
 $('visitBox').before(chargeNote);

 let visitId='',joinCode= '',payerKey=newKey(),ended=false;
 const node=(tag,txt)=>{const el=document.createElement(tag);el.textContent=txt;return el};
 function arrive(r){
  const d=$('arrival');
  $('arrivalName').textContent=r.name;
  $('arrivalTable').textContent='Table '+tableId+' · Menu opens in 10 seconds';
  $('adCopy').textContent=r.ad||'Discover QR dining with TableReach';
  d.oncancel=event=>event.preventDefault();
  if(d.showModal)d.showModal();else d.setAttribute('open','');
  setTimeout(()=>{if(d.close)d.close();d.remove()},10000);
 }
 function saveVisit(){
  try{sessionStorage.setItem(sessionKeyName+':access',JSON.stringify({visitId,joinCode,payerKey}))}catch{}
 }
 function showVisit(){
  $('visitBox').replaceChildren(node('strong','Group code · '+joinCode),node('p','Share only with diners joining your bill.'));
 }
 function askCode(){
  const box=$('visitBox'),input=node('input',''),button=node('button','Join visit');
  input.inputMode='numeric';input.placeholder='8-digit visit code';input.maxLength=8;
  input.setAttribute('aria-label','Group visit code');button.className='add';button.type='button';
  button.onclick=()=>{if(!/^\d{8}$/.test(input.value))return input.focus();joinCode=input.value;saveVisit();showVisit();$('serviceMsg').textContent='Try your request again with this code.';if(billRequested)checkout()};
  box.replaceChildren(node('p','An existing group is here. Ask them for their code or ask staff for a new visit.'),input,button);
 }
 function bindVisit(r){
  policy=r.policy||{rules:[],revision:0};
  chargeNote.textContent=policy.rules.length?'Once per table bill · '+policy.rules.map(chargeText).join(' + ')+'. Percentages apply to the item subtotal.':'';

  const v=r.visit;if(!v)return false;
  if(visitId&&v.id!==visitId){
   ended=true;cart.clear();rotateKey();receipt=null;joinCode='';sessionId=null;
   try{for(const k of [sessionKeyName,sessionKeyName+':access',receiptKeyName])sessionStorage.removeItem(k)}catch{}
   if(cartOpen)closeCart();
   unavailable('ended');
   $('menu').textContent='This visit has ended. Scan the table QR again for a new visit.';return false;
  }
  if(!visitId){ 
   visitId=v.id;
   let previous;try{previous=JSON.parse(sessionStorage.getItem(sessionKeyName+':access'))}catch{}
   if(previous?.visitId===visitId){joinCode=previous.joinCode;payerKey=previous.payerKey}
   else{cart.clear();rotateKey();receipt=null;$('receiptStatus').textContent='';try{sessionStorage.removeItem(receiptKeyName)}catch{}}
   if(v.state==='available'&&!joinCode){joinCode=String(10000000+crypto.getRandomValues(new Uint32Array(1))[0]%90000000);saveVisit()}
   arrive(r);
   if(v.state!=='available'){if(joinCode)showVisit();else askCode()}
  }
  if(v.idle)$('serviceMsg').textContent='Visit paused after 30 minutes. Ask staff to resume or request the bill.';
  if(v.state==='bill_requested'&&!billRequested){billRequested=true;render();$('billBtn').textContent='View bill';if(joinCode)checkout()}
  return true;
 }
 let billVersion=0;
 async function checkout(action='checkout',extra={}){
  const version=++billVersion,box=$('checkoutBox');box.textContent='Checking bill…';
  box.tabIndex=-1;box.style.cssText='padding:18px;margin:12px 0;border-radius:16px;border:1px solid currentColor;text-align:left;scroll-margin-top:80px';
  const refresh=node('button','Refresh bill');refresh.onclick=()=>checkout();
  try{
   const response=await fetch('/api/service-requests',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({restaurantId,tableId,visitId,joinCode,action,payerKey,...extra})});
   const b=await response.json();if(ended||version!==billVersion)return;
   if(response.status===403)askCode();
   if(!response.ok)throw Error(b.error||'Ask staff for your bill.');
   const money=n=>'₹'+(n/100).toFixed(2);
   box.replaceChildren(node('h3','Balance '+money(b.remaining)),node('p','Combined bill ₹'+b.total+' · Table '+tableId));
   const details=node('div','');
   details.style.cssText='padding:8px 0;border-block:1px solid currentColor;margin:14px 0';
   for(const item of b.items||[]){
    const line=node('p','');line.style.cssText='display:flex;justify-content:space-between;gap:12px;margin:8px 0';
    line.append(node('span',item.quantity+' × '+item.name+' @ ₹'+item.unitPrice),node('strong',money(item.lineTotal*100)));
    details.append(line);
   }
   box.append(details);
   if(b.charges?.length){
    box.append(node('p','Items · ₹'+Number(b.subtotal).toFixed(2)));
    for(const r of b.charges)box.append(node('p',r.name+(r.kind==='percent'?' '+r.value/100+'%':'')+' · '+money(r.amountPaise)));
   }
   box.append(node('h3','Total · '+money(Math.round(b.total*100))));
   if(b.remaining<Math.round(b.total*100))box.append(node('p','Already paid · '+money(Math.round(b.total*100)-b.remaining)));
   const download=node('button','Download bill (PDF)');
   download.type='button';
   download.onclick=()=>{
    if(ended||version!==billVersion)return;
    try{
     const bytes=buildInvoicePdf({restaurantName:b.name,tableId,invoiceNumber:'Bill summary',settledMs:viewedAt,
      orders:[{items:b.items}],subtotal:b.subtotal??b.total,total:b.total,charges:b.charges,
      paymentStatus:'outstanding',remaining:b.remaining,showWatermark:!$('planWatermark')?.hidden});
     const url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
     const link=node('a','Open PDF');link.href=url;link.download='TableReach-bill-'+viewedAt+'.pdf';
     document.body.append(link);link.click();link.remove();
     setTimeout(()=>URL.revokeObjectURL(url),60000);
    }catch{download.textContent='PDF unavailable. Try refreshing the bill.'}
   };
   const viewedAt=Date.now();
   box.append(download,node('p','This is a bill summary. Refresh after a partial payment. Save before your visit closes.'));
   if(b.pending){
    if(b.reference){
     const params={pa:b.upi,pn:b.name,tr:b.reference,am:(b.amount/100).toFixed(2),cu:'INR',tn:'Table '+tableId};
     const link=node('a','Open UPI · '+money(b.amount));
     link.href='upi://pay?'+Object.entries(params).map(([k,v])=>k+'='+encodeURIComponent(v)).join('&');
     link.onclick=()=>setTimeout(()=>link.remove(),50);
     box.append(node('p','Pay '+b.upi+' · '+b.reference),link,node('p','Check the payee in your app. If already sent, do not pay again. Ask staff to verify the transfer.'));
    }else box.append(node('p','Another diner is paying. Wait for staff confirmation.'));
   }else{
    box.append(node('p','Pay at the counter with staff.'));
    if(b.upi){
     const select=node('select','');select.setAttribute('aria-label','Split bill');
     for(let i=1;i<=Math.min(20,b.remaining);i++){if(b.sharesLeft&&b.sharesLeft!==i)continue;
      const option=node('option',i===1?'Full balance':i+' shares · next '+money(Math.ceil(b.remaining/i)));option.value=i;select.append(option)}
     const pay=node('button','Prepare UPI payment');
     pay.onclick=()=>checkout('reserve',{shares:Number(select.value),version:b.version,upi:b.upi});
     box.append(node('p','Or pay '+b.upi+' by UPI. Split payments are verified one at a time.'),select,pay);
    }
   }
  }catch(error){if(ended||version!==billVersion)return;box.textContent=error.message}
  if(!ended){box.append(refresh);if(!$('arrival')?.open){box.focus({preventScroll:true});box.scrollIntoView({block:'start'})}}
 }

 function validateTable(){
  if(!active||checking||ended)return;
  const check=new AbortController();checking=check;
  const includeGreeting=greetingReadAt===null||Date.now()-greetingReadAt>=5*60000;
  const timeout=setTimeout(()=>check.abort(),10000);
  (async()=>{
   try{
    const response=await fetch('/api/orders',{method:'POST',signal:check.signal,headers:{'Content-Type':'application/json'},
     body:JSON.stringify({action:'menu-info',restaurantId,tableId,visitInfo:true,includeGreeting})});
    if(!active||checking!==check)return;
    if(!response.ok){unavailable(response.status===404?'table':response.status===429?'limited':'connection');return;}
    const restaurant=await response.json();
    if(!active||checking!==check)return;
    if(typeof restaurant?.name!=='string'||typeof restaurant?.propertyType!=='string'){unavailable('connection');return;}
    const restoring=!menuReady,knownVisit=!!visitId;
    if(!bindVisit(restaurant))return;
    menuReady=true;
    if(restoring){
     if(knownVisit&&restaurant.visit.state!=='available'){if(joinCode)showVisit();else askCode()}
     if(receipt?.orderId&&receipt.receiptToken&&sessionId===visitId){showReceipt(receipt);$('refreshOrder').click()}
     if(billRequested&&joinCode&&!$('checkoutBox').textContent)checkout();
    }
    $('hotelName').textContent=restaurant.name;
    $('tableLabel').textContent='DINE-IN · TABLE '+tableId.toUpperCase()+(restaurant.tableLabel?' · '+restaurant.tableLabel:'');
    $('hotelMeta').textContent=restaurant.propertyType.toUpperCase();
    applyPresentation(restaurant);applyPublicProfile(restaurant.publicProfile);
    if(includeGreeting){greetingReadAt=Date.now();window.TableReachGuestGreeting?.set(restaurant.greeting||null);}
    document.title=restaurant.name+' · Menu';
    setServiceVisible(true);
    drawCart();
    if(!stopMenu)stopMenu=ref.collection('menuItems').onSnapshot(s=>{
     if(!active||!menuReady)return;
     items=s.docs.map(d=>({...d.data(),id:d.id})).sort((a,b)=>(a.category||'').localeCompare(b.category||'')||(a.name||'').localeCompare(b.name||''));
     render();
    },()=>{if(active)unavailable('connection');});
   }catch{
    if(active&&checking===check)unavailable('connection');
   }finally{
    clearTimeout(timeout);
    if(checking===check)checking=null;
   }
  })();
 }
 function startMenuChecks(){
  if(tableStatusTimer!==null)return;
  active=true; validateTable();
  tableStatusTimer=setInterval(()=>{if(document.visibilityState==='visible')validateTable();},60000);
 }
 startMenuChecks();
 window.addEventListener('pagehide',()=>{
  active=false;hideBill();clearInterval(tableStatusTimer);tableStatusTimer=null;
  if(checking){checking.abort();checking=null;}stopMenuListener();
  menuReady=false;clearGreeting();setServiceVisible(false);drawCart();
 });
 window.addEventListener('pageshow',event=>{if(event.persisted)startMenuChecks();});
 function render(){
  const root=$('menu');root.replaceChildren();
  if(categoryNav){categoryNav.replaceChildren();categoryNav.hidden=true;}
  searchWrap.hidden=!items.length;searchStatus.textContent='';
  if(!items.length){root.textContent='The restaurant is updating its menu. Please check again shortly.';return;}
  const terms=searchText(searchInput.value).trim().split(/\s+/).filter(Boolean);
  const matching=terms.length?items.filter(item=>{
   const text=[item.name,item.category,item.description].map(searchText).join(' ');
   return terms.every(term=>text.includes(term));
  }):items;
  if(terms.length)searchStatus.textContent=matching.length?
   matching.length+(matching.length===1?' matching dish':' matching dishes'):'No dishes match your search.';
  const groups=new Map();
  for(const item of matching){const cat=item.category||'Menu';if(!groups.has(cat))groups.set(cat,[]);groups.get(cat).push(item);}
  let index=0;
  for(const [cat,list] of groups){
   const section=document.createElement('section');section.className='menu-category';
   const heading=document.createElement('h2');heading.className='category';heading.textContent=cat;heading.id='menu-section-'+(++index);
   section.setAttribute('aria-labelledby',heading.id);
   if(categoryNav){const link=document.createElement('a');link.href='#'+heading.id;link.textContent=cat;categoryNav.append(link);}
   const dishes=document.createElement('div');dishes.className='menu-dishes';
   for(const x of list){
    const row=document.createElement('article');row.className='dish';
    if(x.imageUrl){
     try{
      const source=new URL(x.imageUrl,location.origin);
      const sameOrigin=source.origin===location.origin;
      const isManaged=sameOrigin&&source.pathname==='/api/orders'&&source.searchParams.has('media');
      const linkOk=!isManaged||(source.searchParams.get('restaurant')===restaurantId&&source.searchParams.get('media')==='dish-'+x.id);
      if(linkOk&&!source.username&&!source.password&&(source.protocol==='https:'||sameOrigin)){
       const image=document.createElement('img');image.className='dish-image';image.loading='lazy';image.decoding='async';image.referrerPolicy='no-referrer';image.alt='';
       image.addEventListener('error',()=>image.remove(),{once:true});image.src=source.href;row.append(image);
      }
     }catch(e){}
    }
    const info=document.createElement('div');info.className='dishmain';
    const name=document.createElement('h3');name.textContent=x.name;info.append(name);
    const dietary=dietaryLabels.get(x.dietary);
    if(dietary){const badge=document.createElement('span');badge.className='dietary-tag';badge.dataset.dietary=x.dietary;badge.textContent=dietary;info.append(badge);}
    if(x.description){const description=document.createElement('div');description.className='desc';description.textContent=x.description;info.append(description);}
    const side=document.createElement('div');side.className='dishside';
    const price=document.createElement('div');price.className='price';price.textContent='₹'+Number(x.price).toLocaleString('en-IN');side.append(price);
    if(x.available!==false&&!billRequested){
     const button=document.createElement('button');button.type='button';button.className='add';button.textContent='Add';button.title='Add '+x.name;
     button.onclick=()=>{if(submitting)return;const line=cart.get(x.id)||{id:x.id,name:x.name,price:x.price,qty:0};if(line.qty<20)line.qty++;cart.set(x.id,line);drawCart();};side.append(button);
    }else if(x.available===false){const sold=document.createElement('div');sold.className='sold';sold.textContent='Currently unavailable';side.append(sold);}
    row.append(info,side);dishes.append(row);
   }
   section.append(heading,dishes);root.append(section);
  }
  if(categoryNav)categoryNav.hidden=groups.size<2;
 }
 function drawCart(){try{sessionStorage.setItem(cartKeyName,JSON.stringify([...cart.values()]));}catch(e){}$('submit').disabled=!menuReady||submitting||billRequested||cart.size===0;let count=0,total=0;for(const x of cart.values()){count+=x.qty;total+=x.qty*x.price;}$('cartButton').hidden=!menuReady||count===0;$('cartButton').textContent='Your order · '+count+(count===1?' item':' items')+' · ₹'+total.toLocaleString('en-IN');$('lines').innerHTML='';for(const x of cart.values()){const line=document.createElement('div');line.className='line';const name=document.createElement('span');name.textContent=x.name+' · ₹'+x.price;const controls=document.createElement('div');controls.className='qty';const minus=document.createElement('button');minus.textContent='−';minus.onclick=()=>{if(submitting)return;x.qty--;if(x.qty<1)cart.delete(x.id);drawCart();};const q=document.createElement('b');q.textContent=x.qty;const plus=document.createElement('button');plus.textContent='+';plus.onclick=()=>{if(submitting)return;if(x.qty<20)x.qty++;drawCart();};controls.append(minus,q,plus);line.append(name,controls);$('lines').appendChild(line);} if(total&&chargeNote.textContent)$('lines').append(node('p','Items only. '+chargeNote.textContent));
 $('total').textContent='₹'+total.toLocaleString('en-IN');}
 const closeButton=$('close'),cartButton=$('cartButton'),layer=$('layer');
 let cartOpen=false;
 function closeCart(){cartOpen=false;layer.style.display='none';cartButton.setAttribute('aria-expanded','false');if(!cartButton.hidden)cartButton.focus();}
 cartButton.onclick=()=>{cartOpen=true;layer.style.display='flex';cartButton.setAttribute('aria-expanded','true');closeButton.focus();};
 closeButton.onclick=closeCart;
 layer.addEventListener('click',event=>{if(event.target===layer)closeCart();});
 layer.addEventListener('keydown',event=>{
  if(!cartOpen)return;
  if(event.key==='Escape'){event.preventDefault();closeCart();return;}
  if(event.key!=='Tab')return;
  const buttons=[...layer.querySelectorAll('button:not([disabled]):not([hidden]),a[href],input:not([disabled]),select:not([disabled])')].filter(el=>el.getClientRects().length>0);
  const first=buttons[0],last=buttons.at(-1);
  if(!first)return;
  if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
  else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
 });
 const statusLabels={new:'Pending',accepted:'Accepted',preparing:'Preparing',ready:'Ready',completed:'Served',cancelled:'Cancelled'};
 function showReceipt(data){
  if(!receipt||!active||ended||!menuReady)return;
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
    restaurantId,tableId,visitId,joinCode,chargeRevision:policy.revision,items:[...cart.values()].map(x=>({id:x.id,quantity:x.qty,expectedUnitPrice:x.price})),idempotencyKey})});
   const data=await r.json();if(ended)return;
   if(!r.ok){
    if(data.code==='CHARGES_CHANGED')validateTable();
    if(r.status===403){askCode();$('visitBox').scrollIntoView()}
    if(['ITEM_UNAVAILABLE','PRICE_CHANGED'].includes(data.code)){
     await refreshCartPrices();
     throw Error('The menu changed. Review the updated items and total, then submit again if you still want to order.');
    }
    throw Error(data.error||'Order failed');
   }
   sessionId=data.sessionId;showVisit();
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
 function serviceKey(type){const name='qr-service-key:'+restaurantId+':'+visitId+':'+type;try{let value=sessionStorage.getItem(name);if(!value){value=newKey();sessionStorage.setItem(name,value);}return value;}catch(e){return newKey();}}
 function clearServiceKey(type){try{sessionStorage.removeItem('qr-service-key:'+restaurantId+':'+visitId+':'+type);}catch(e){}}
 const serviceLabels={waiter:'Call waiter',water:'Request water',assistance:'Request assistance',bill:'Request final bill'};
 const serviceNouns={waiter:'Waiter',water:'Water',assistance:'Assistance'};
 async function request(type,button){if(!menuReady||(type==='bill'&&billRequested))return;button.disabled=true;button.textContent='Sending…';try{const r=await fetch('/api/service-requests',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({restaurantId,tableId,visitId,joinCode,type,idempotencyKey:serviceKey(type)})});const data=await r.json();if(ended||!active||!menuReady)return;if(r.status===403)askCode();if(!r.ok)throw Error(data.error||'Request failed');clearServiceKey(type);if(type==='bill'){billRequested=true;render();$('serviceMsg').textContent='Bill requested. Download your copy before the visit closes.';checkout();button.textContent='View bill';button.disabled=false;}else{$('serviceMsg').textContent=data.alreadyRequested?serviceNouns[type]+' is already requested for your table.':serviceNouns[type]+' requested for your table.';button.textContent='Request sent';setTimeout(()=>{button.disabled=false;button.textContent=serviceLabels[type];},3000);}}catch(e){$('serviceMsg').textContent=e.message;button.disabled=false;button.textContent=serviceLabels[type];}}
 $('waiterBtn').onclick=()=>request('waiter',$('waiterBtn'));$('waterBtn').onclick=()=>request('water',$('waterBtn'));$('helpBtn').onclick=()=>request('assistance',$('helpBtn'));$('billBtn').onclick=()=>billRequested?checkout():request('bill',$('billBtn'));drawCart();
})();
