(function(){
 const params=new URLSearchParams(location.search),rid=params.get('restaurant');
 const banner=document.getElementById('greetingBanner');
 if(!banner||!rid||!window.firebase||!window.FIREBASE_CONFIG)return;
 try{const db=firebase.firestore(),ref=db.collection('restaurants').doc(rid).collection('greetingSettings').doc('public');
  ref.onSnapshot(s=>{if(!s.exists){banner.hidden=true;return;}const cfg=s.data()||{};if(cfg.enabled===false){banner.hidden=true;return;}
   const zone=cfg.timezone||'Asia/Kolkata';let parts;
   try{parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts(new Date());}
   catch(e){banner.hidden=true;return;}
   const val=t=>parts.find(p=>p.type===t)?.value||'',today=val('year')+'-'+val('month')+'-'+val('day'),hour=Number(val('hour'));
   const state=String(cfg.stateCode||'').trim().toUpperCase(),region=String(cfg.region||'').trim().toLowerCase();
   const festivals=Array.isArray(cfg.festivals)?cfg.festivals:[];
   const match=festivals.find(f=>{if(!f||f.date!==today)return false;const scope=String(f.scope||'').toLowerCase();if(scope==='national')return true;if(scope==='state')return String(f.stateCode||'').trim().toUpperCase()===state&&!!state;if(scope==='region')return String(f.region||'').trim().toLowerCase()===region&&!!region;return false;});
   let message='';
   if(match)message=String(match.message||('Happy '+(match.name||'festival')+'!'));
   else{const slot=hour>=5&&hour<12?'morning':hour>=12&&hour<17?'afternoon':'evening';const defaults={morning:'Good morning! Welcome.',afternoon:'Good afternoon! Welcome.',evening:'Good evening! Welcome.'};message=(cfg.timeMessages&&cfg.timeMessages[slot])||defaults[slot];}
   banner.textContent=message;banner.hidden=!message;
  },()=>{banner.hidden=true;});
 }catch(e){banner.hidden=true;}
})();