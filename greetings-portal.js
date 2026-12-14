(function(){
 const app=document.getElementById('appView');if(!app||!window.firebase)return;
 const card=document.createElement('section');card.className='card hidden';card.id='greetingSettingsCard';
 card.innerHTML='<div class="eyebrow">Customer experience</div><h2>Welcome & festival greetings</h2><p class="muted">Set a fallback location and timezone. The saved restaurant profile takes precedence. Platform and property festival messages override time-of-day greetings.</p><div class="grid"><label>State / UT code<input id="gState" maxlength="3" placeholder="e.g. TS"></label><label>District / city / region<input id="gRegion" maxlength="80" placeholder="e.g. Hyderabad"></label><label class="wide">Restaurant timezone (IANA)<input id="gTimezone" value="Asia/Kolkata" placeholder="Asia/Kolkata"></label><label class="wide">Enable greetings<select id="gEnabled"><option value="true">Enabled</option><option value="false">Disabled</option></select></label><label>Morning message<input id="gMorning" maxlength="160" value="Good morning! Welcome."></label><label>Afternoon message<input id="gAfternoon" maxlength="160" value="Good afternoon! Welcome."></label><label>Evening message<input id="gEvening" maxlength="160" value="Good evening! Welcome."></label><label class="wide">Festival calendar (one per line)<textarea id="gFestivals" rows="7" placeholder="YYYY-MM-DD|region|Region name|Event name|Welcome message"></textarea></label><div class="wide muted">Format: YYYY-MM-DD|national|Name|Message OR YYYY-MM-DD|state|STATE_CODE|Name|Message OR YYYY-MM-DD|region|Region name|Name|Message. Dates are exact for that year; no automatic lunar-date prediction is used.</div><div class="wide"><button id="saveGreetings">Save greeting settings</button><div id="greetingMsg" class="msg"></div></div></div>';
 const anchor=app.querySelector('.card');if(anchor)anchor.after(card);else app.appendChild(card);
 const $=id=>document.getElementById(id);let db,auth;
 try{const portal=firebase.app("restaurant-console");db=portal.firestore();auth=portal.auth();}catch(e){$('greetingMsg').textContent='Firebase is not ready.';return;}
 let activeRestaurant=null,workspaceEpoch=0;
 function clearGreetingWorkspace(){
  activeRestaurant=null;card.classList.add('hidden');
  for(const [id,value] of Object.entries({gState:'',gRegion:'',gTimezone:'Asia/Kolkata',
   gEnabled:'true',gMorning:'Good morning! Welcome.',gAfternoon:'Good afternoon! Welcome.',
   gEvening:'Good evening! Welcome.',gFestivals:''}))$(id).value=value;
  $('saveGreetings').disabled=false;$('greetingMsg').textContent='';
 }
 auth.onAuthStateChanged(async account=>{
  const epoch=++workspaceEpoch;clearGreetingWorkspace();
  if(!account)return;
  const current=()=>epoch===workspaceEpoch&&auth.currentUser?.uid===account.uid;
  try{
   const profile=await db.collection('userProfiles').doc(account.uid).get({source:'server'});
   if(!current()||!profile.exists)return;
   const rid=profile.data().restaurantId;
   if(typeof rid!=='string'||!rid||rid.includes('/'))return;
   const ref=db.collection('restaurants').doc(rid);
   const member=await ref.collection('members').doc(account.uid).get({source:'server'});
   if(!current()||!member.exists||!['owner','manager'].includes(member.data().role))return;
   const snap=await ref.collection('greetingSettings').doc('public').get({source:'server'});
   if(!current())return;
   activeRestaurant=rid;card.classList.remove('hidden');
   if(!snap.exists)return;
   const c=snap.data();$('gState').value=c.stateCode||'';$('gRegion').value=c.region||'';$('gTimezone').value=c.timezone||'Asia/Kolkata';$('gEnabled').value=c.enabled===false?'false':'true';
   $('gMorning').value=c.timeMessages?.morning||'Good morning! Welcome.';$('gAfternoon').value=c.timeMessages?.afternoon||'Good afternoon! Welcome.';$('gEvening').value=c.timeMessages?.evening||'Good evening! Welcome.';
   $('gFestivals').value=(c.festivals||[]).map(f=>f.scope==='national'?[f.date,'national',f.name,f.message].join('|'):f.scope==='state'?[f.date,'state',f.stateCode,f.name,f.message].join('|'):[f.date,'region',f.region,f.name,f.message].join('|')).join('\n');
  }catch(e){if(current())$('greetingMsg').textContent='Could not load greeting settings: '+e.message;}
 });
 $('saveGreetings').onclick=async()=>{
  const rid=activeRestaurant,epoch=workspaceEpoch,uid=auth.currentUser?.uid;
  const current=()=>rid&&uid&&rid===activeRestaurant&&epoch===workspaceEpoch&&uid===auth.currentUser?.uid;
  if(!current())return;
  try{
  const timezone=$('gTimezone').value.trim();try{new Intl.DateTimeFormat('en',{timeZone:timezone});}catch(e){throw Error('Enter a valid IANA timezone, for example Asia/Kolkata.');}
  const stateCode=$('gState').value.trim().toUpperCase(),region=$('gRegion').value.trim();if(stateCode&&!/^[A-Z]{2,3}$/.test(stateCode))throw Error('Use a 2–3 letter state/UT code, for example TS or AP.');
  const festivals=[];for(const [index,line] of $('gFestivals').value.split(/\r?\n/).entries()){if(!line.trim())continue;const p=line.split('|').map(x=>x.trim());let f;
   if(p[1]==='national'&&p.length===4)f={date:p[0],scope:'national',name:p[2],message:p[3]};
   else if(p[1]==='state'&&p.length===5)f={date:p[0],scope:'state',stateCode:p[2].toUpperCase(),name:p[3],message:p[4]};
   else if(p[1]==='region'&&p.length===5)f={date:p[0],scope:'region',region:p[2],name:p[3],message:p[4]};
   else throw Error('Festival line '+(index+1)+' has the wrong format.');
   const date=new Date(f.date+'T00:00:00Z');if(!/^20\d{2}-\d{2}-\d{2}$/.test(f.date)||!Number.isFinite(date.valueOf())||date.toISOString().slice(0,10)!==f.date||!f.name||f.name.length>80||!f.message||f.message.length>160)throw Error('Festival line '+(index+1)+' needs a valid YYYY-MM-DD date, name and message.');
   if(festivals.length>=100)throw Error('Maximum 100 festival dates per calendar.');
   festivals.push(f);
  }
  $('saveGreetings').disabled=true;
  await db.collection('restaurants').doc(rid).collection('greetingSettings').doc('public').set({enabled:$('gEnabled').value==='true',stateCode,region,timezone,timeMessages:{morning:$('gMorning').value.trim(),afternoon:$('gAfternoon').value.trim(),evening:$('gEvening').value.trim()},festivals,updatedAt:firebase.firestore.FieldValue.serverTimestamp()});
  if(current())$('greetingMsg').textContent='Greeting settings saved. Newly opened menus reflect them immediately; open menus refresh within about five minutes.';
 }catch(e){if(current())$('greetingMsg').textContent=e.message;}finally{if(current())$('saveGreetings').disabled=false;}};
})();