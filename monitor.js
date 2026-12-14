// Restricted production telemetry. Never include URL parameters, credentials, free text or customer records.
(()=>{
 'use strict';
 if(location.hostname!=='qr-menus-private-preview.vercel.app'||navigator.globalPrivacyControl||navigator.doNotTrack==='1')return;
 const pages=new Map([['/','home'],['/index.html','home'],['/restaurant-portal.html','management'],
   ['/admin.html','admin'],['/staff.html','staff'],['/restaurant-menu.html','menu']]);
 const page=pages.get(location.pathname);
 if(!page||page==='home'&&location.search)return;
 function send(url,body,type){
  try{fetch(url,{method:'POST',body,headers:{'Content-Type':type},credentials:'omit',referrerPolicy:'no-referrer',keepalive:true}).catch(()=>{});}catch{}
 }
 const known=new Set(['TypeError','ReferenceError','RangeError','SyntaxError','URIError','AbortError']);
 const seen=new Set();
 function report(kind,err,line){
  try{
   const name=known.has(err?.name)?err.name:'Error';
   const code=[page,kind,name,Number.isSafeInteger(line)?line:0].join('.');
   if(seen.has(code)||seen.size>=4)return;
   seen.add(code);
   const event_id=crypto.randomUUID().replaceAll('-','');
   const dsn='https://b483dec0eb04f0215d25c4b30b414a08@o4512600496078848.ingest.de.sentry.io/4512600514691152';
   const event={event_id,timestamp:Date.now()/1000,platform:'javascript',environment:'production',level:'error',
    message:'TableReach '+code,fingerprint:[code],tags:{page,kind},exception:{values:[{type:name,value:code}]}};
   send('https://o4512600496078848.ingest.de.sentry.io/api/4512600514691152/envelope/',
    [JSON.stringify({event_id,dsn}),JSON.stringify({type:'event'}),JSON.stringify(event)].join('\n')+'\n','text/plain');
  }catch{}
 }
 window.addEventListener('error',e=>report('script',e.error,e.lineno));
 window.addEventListener('unhandledrejection',e=>report('promise',e.reason,0));
 if(page!=='home')return;
 function track(name){
  const payload={website:'1b0ae424-7c0e-4986-b2cb-b1c86af67063',hostname:location.hostname,url:'/',title:'TableReach'};
  if(name)payload.name=name;
  send('https://gateway.umami.is/api/send',JSON.stringify({type:'event',payload}),'application/json');
 }
 track();
 document.addEventListener('click',e=>{
  const a=e.target.closest?.('a,button');if(!a)return;
  const link=a.getAttribute('href')||'';
  if(link==='/restaurant-portal.html#signup')track('signup-click');
  else if(link==='#plans')track('pricing-click');
  else if(link.startsWith('tel:')||link.startsWith('mailto:'))track('contact-click');
  else if(a.id==='send'&&a.textContent.startsWith('Place sample order'))track('demo-order');
 },true);
})();
