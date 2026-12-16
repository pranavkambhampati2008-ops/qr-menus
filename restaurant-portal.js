(function(){
const $=id=>document.getElementById(id);let auth,db,user,restaurantId,restaurant,editingId=null,stopItems=null,stopOrders=null,stopTables=null,items=[];
const setMsg=(id,msg)=>$(id).textContent=msg;
const menuDesigns=new Set(['signature','botanical','noir']);
if(!window.FIREBASE_CONFIG||String(window.FIREBASE_CONFIG.apiKey).startsWith('REPLACE')){setMsg('authMsg','Firebase Web App configuration is missing. Add it to firebase-config.js before using signup.');return;}
try { const app=firebase.initializeApp(window.FIREBASE_CONFIG,"restaurant-console"); auth=app.auth(); db=app.firestore(); }
catch { setMsg('authMsg','Could not initialise sign-in. Reload the page to try again.'); return; }
let workspaceEpoch=0, workspaceUid=null, enrolment=null, signingOut=false, persistenceLimited=false,itemEditorEpoch=0;
let googleReady=false, googleSigningIn=false, passwordSigningIn=false, pendingGoogle=null, googleLinking=false;
$('authView').dataset.sessionState='checking';
const authReady=Promise.resolve().then(async()=>{
 try{await auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL);}
 catch{await auth.setPersistence(firebase.auth.Auth.Persistence.SESSION);persistenceLimited=true;}
 await new Promise((resolve,reject)=>{
  auth.onAuthStateChanged(account=>{
   resolve();
   if((auth.currentUser?.uid??null)!==(account?.uid??null)||signingOut)return;
   if(account&&pendingGoogle&&normalizeEmail(account.email)!==pendingGoogle.email)pendingGoogle=null;
   syncGoogleButton();
   if(enrolment){
    if(account&&account.email?.toLowerCase()===enrolment.email)return;
    enrolment=null;
   }
   if(account)void restoreWorkspace(account);
   else resetWorkspace(null);
  },reject);
 });
});
void authReady.then(()=>{
 googleReady=typeof firebase.auth.GoogleAuthProvider==='function'&&typeof auth.signInWithPopup==='function';
 syncGoogleButton();
},()=>setMsg('authMsg','Could not prepare sign-in. Reload the page to try again.'));
function normalizeEmail(email){return typeof email==='string'?email.trim().toLowerCase():'';}
function hasProvider(account,provider){return Boolean(account?.providerData?.some(detail=>detail.providerId===provider));}
let switchUid=null;
function canSwitchAccount(){
 return Boolean(switchUid && auth.currentUser?.uid===switchUid && !restaurantId);
}
function syncGoogleButton(){
 const switching=canSwitchAccount();
 $('loginGoogle').textContent=switching?'Use another Google account':'Continue with Google';
 $('loginGoogle').disabled=!googleReady||googleSigningIn||passwordSigningIn||signingOut||Boolean(enrolment||(auth.currentUser&&!switching));
}
function recoveryAllowed(account,role){
 if(pendingGoogle&&pendingGoogle.expiresAt<=Date.now())pendingGoogle=null;
 return Boolean(pendingGoogle&&account?.emailVerified===true&&normalizeEmail(account.email)===pendingGoogle.email&&
  hasProvider(account,'password')&&!hasProvider(account,'google.com')&&['owner','manager'].includes(role));
}
function showGoogleLink(account,role){$('googleLinkPanel').hidden=!recoveryAllowed(account,role);}
$('loginGoogle').onclick=async()=>{
 if(!googleReady||(auth.currentUser&&!canSwitchAccount())||googleSigningIn||passwordSigningIn||signingOut||enrolment||$('signup').disabled)return;
 googleSigningIn=true;pendingGoogle=null;syncGoogleButton();
 $('login').disabled=true;$('signup').disabled=true;setMsg('authMsg','Opening Google sign-in…');
 try{
  const provider=new firebase.auth.GoogleAuthProvider();
  provider.setCustomParameters({prompt:'select_account'});
  // Call the popup directly from the click, after the existing persistence setup.
  // The shared auth observer restores the workspace by Firebase UID and membership only.
  const previous=auth.currentUser?.uid;
  await auth.signInWithPopup(provider);
  if(previous&&auth.currentUser?.uid===previous)void restoreWorkspace(auth.currentUser,true);
 }catch(error){
  if((auth.currentUser&&!canSwitchAccount())||signingOut)return;
  if(error?.code==='auth/account-exists-with-different-credential'){
   const email=normalizeEmail(error.email||error.customData?.email);
   let credential=null;
   try{credential=firebase.auth.GoogleAuthProvider.credentialFromError?.(error)||error.credential||null;}catch{}
   if(email&&credential?.providerId==='google.com'&&credential?.signInMethod==='google.com'){
    pendingGoogle={email,credential,expiresAt:Date.now()+5*60000};
    setMsg('authMsg','Sign in with the original password for this restaurant account. Once you are in, you can choose Connect Google.');
   }else setMsg('authMsg','Use the original sign-in method for this account. You can reset your password if needed.');
   return;
  }
  const failures={
   'auth/popup-blocked':'Your browser blocked the Google window. Allow pop-ups for this site or sign in with your password.',
   'auth/popup-closed-by-user':'Google sign-in was closed. Try again or sign in with your password.',
   'auth/cancelled-popup-request':'Google sign-in was cancelled. Try again or sign in with your password.',
   'auth/operation-not-allowed':'Google sign-in is not enabled for this site. Sign in with your password.',
   'auth/unauthorized-domain':'Google sign-in is not configured for this address. Sign in with your password.',
   'auth/network-request-failed':'Could not reach Google sign-in. Try again when connected, or use your password.'
  };
  setMsg('authMsg',failures[error?.code]||'Google sign-in did not complete. Try again or use your password.');
 }finally{googleSigningIn=false;$('login').disabled=false;$('signup').disabled=false;syncGoogleButton();}
};
$('linkGoogle').onclick=async()=>{
 const account=auth.currentUser,role=$('accountRole').textContent.toLowerCase(),current=workspaceGuard();
 if(googleLinking||!current())return;
 if(!recoveryAllowed(account,role)){
  showGoogleLink(account,role);
  setMsg('googleLinkStatus','The Google connection request expired. To try again, sign out and start with Continue with Google.');
  return;
 }
 const {credential}=pendingGoogle;
 pendingGoogle=null;googleLinking=true;const button=$('linkGoogle');button.disabled=true;
 setMsg('googleLinkStatus','Connecting Google…');
 try{
  const result=await account.linkWithCredential(credential);
  if(!current())return;
  if(result.user?.uid!==account.uid)throw Error('Unexpected account');
  setMsg('googleLinkStatus','Google is connected to this restaurant account. Your password still works.');
 }catch{
  if(current())setMsg('googleLinkStatus','Google could not be connected. Your existing password access is unchanged. Sign out and start again to retry.');
 }finally{
  googleLinking=false;button.disabled=false;
  if(current())showGoogleLink(account,role);
 }
};
function authMode(mode){const signup=mode==='signup';$('signupFields').classList.toggle('hidden',!signup);$('loginFields').classList.toggle('hidden',signup);$('authTitle').textContent=signup?'Create your restaurant account':'Welcome back';$('showSignup').classList.toggle('secondary',!signup);$('showLogin').classList.toggle('secondary',signup);setMsg('authMsg','');}
if(location.hash==='#signup')authMode('signup');
$('showSignup').onclick=()=>authMode('signup');$('showLogin').onclick=()=>authMode('login');
$('signup').onclick=async()=>{
 const button=$('signup'); let attempt=null, account=null;
 if(enrolment||signingOut||googleSigningIn||passwordSigningIn)return;
 button.disabled=true;
 try{
  await authReady;
  if(enrolment||signingOut||googleSigningIn||passwordSigningIn)return;
  if(auth.currentUser&&!hasProvider(auth.currentUser,'password'))throw Error('This sign-in is not linked to a password account. Sign out to create a restaurant account, or open your existing team invitation.');
  const name=$('restaurantName').value.trim(),email=$('signupEmail').value.trim(),password=$('signupPassword').value,
    contact=$('contactName').value.trim(),phone=$('phone').value.trim(),city=$('city').value.trim();
  if(!name||!email||(!auth.currentUser&&password.length<8)||!contact||!city)
   throw Error('Complete the required fields. New passwords must be at least 8 characters.');
  attempt={email:email.toLowerCase()}; enrolment=attempt; pendingGoogle=null; syncGoogleButton(); setMsg('authMsg','Setting up your restaurant…');
  account=auth.currentUser||(await auth.createUserWithEmailAndPassword(email,password)).user;
  const current=()=>enrolment===attempt&&auth.currentUser?.uid===account.uid;
  if(!current())return;
  if((account.email||'').toLowerCase()!==attempt.email)throw Error('Use the email of your signed-in account, or sign out first.');
  $('logout').classList.remove('hidden');
  const profile=db.collection('userProfiles').doc(account.uid);
  const existing=await profile.get({source:'server'});
  if(!current())return;
  if(!existing.exists){
   const ref=db.collection('restaurants').doc(), stamp=firebase.firestore.FieldValue.serverTimestamp(), batch=db.batch();
   batch.set(ref,{name,contactName:contact,email,phone,city,propertyType:$('propertyType').value,
    ownerUid:account.uid,status:'pending',subscriptionStatus:'inactive',brandColor:'#c9a84c',createdAt:stamp,updatedAt:stamp});
   batch.set(ref.collection('members').doc(account.uid),{uid:account.uid,email,displayName:contact,role:'owner',createdAt:stamp});
   batch.set(profile,{restaurantId:ref.id,createdAt:stamp});
   await batch.commit();
   if(!current())return;
  }
  const ready=await restoreWorkspace(account,true);
  if(ready&&ready()&&!account.emailVerified)await verifySignIn(true);
 }catch(e){
  if((!attempt||enrolment===attempt)&&(!account||auth.currentUser?.uid===account.uid)){
   setMsg('authMsg',e.message);
   if(auth.currentUser)$('logout').classList.remove('hidden');
  }
 }finally{
  if(enrolment===attempt)enrolment=null;
  button.disabled=false;syncGoogleButton();
 }
};
$('resetPassword').onclick=async()=>{
 const email=$('loginEmail').value.trim();
 if(!email){setMsg('authMsg','Enter your account email first.');return;}
 try{await auth.sendPasswordResetEmail(email);}
 catch(e){if(e.code!=='auth/user-not-found'){setMsg('authMsg','Could not request a reset. Please try again.');return;}}
 setMsg('authMsg','If this email is registered, check your inbox for a reset link.');
};
function showVerification(u){
 $('verifyPanel').classList.toggle('hidden',!u||u.emailVerified);
 setMsg('verifyAddress',u?.email||'');
 setMsg('loginAddress',u?.email||'');
}
let verificationBusy=false, lastVerification=null;
async function verifySignIn(send,quiet=false){
 const account=user,current=workspaceGuard(),button=$('resendVerification'),check=$('refreshVerification');
 if(!account||!current()||verificationBusy)return;
 verificationBusy=true;button.disabled=check.disabled=true;
 try{
  if(!quiet)setMsg('verifyMsg','Checking your sign-in email…');
  await account.reload();
  if(!current())return;
  showVerification(account);setMsg('userLabel',account.email||'');
  if(account.emailVerified){
   await account.getIdToken(true);
   if(!current())return;
   showGoogleLink(account,$('accountRole').textContent.toLowerCase());
   setMsg('verifyMsg','Sign-in email verified.'+(restaurant.status==='pending'?' Administrator approval is still pending.':''));
   return;
  }
  if(!send){
   if(!quiet)setMsg('verifyMsg','Still unverified. Open the most recent link sent to '+account.email+' and check again.');
   return;
  }
  if(!account.email)throw Error('Missing sign-in address');
  if(lastVerification?.uid===account.uid&&Date.now()-lastVerification.at<60000){
   setMsg('verifyMsg','A request was already accepted for '+account.email+'. Wait one minute before resending.');return;
  }
  const address=account.email;
  await account.sendEmailVerification();
  if(!current())return;
  lastVerification={uid:account.uid,at:Date.now()};
  setMsg('verifyMsg','Firebase accepted the verification request for '+address+'. Check Inbox and Spam, then open the newest link.');
 }catch(e){
  if(!current()||quiet)return;
  const reasons={
   'auth/too-many-requests':'Firebase has temporarily limited requests. Wait before trying again.',
   'auth/network-request-failed':'Connection failed. Check your internet and try again.',
   'auth/quota-exceeded':'The Firebase email quota is exhausted. Contact TableReach support.',
   'auth/user-token-expired':'Sign out and sign back in to refresh your session.',
   'auth/invalid-user-token':'Sign out and sign back in to refresh your session.',
   'auth/operation-not-allowed':'This verification method is disabled. Contact TableReach support.'
  };
  const code=/^auth\/[a-z-]+$/.test(e.code)?e.code:'';
  setMsg('verifyMsg',reasons[code]||('Could not complete verification'+(code?' ('+code+')':'')+'. Try again or contact TableReach support.'));
 }finally{verificationBusy=false;button.disabled=check.disabled=false;}
}
$('resendVerification').onclick=()=>verifySignIn(true);
$('refreshVerification').onclick=()=>verifySignIn(false);
window.addEventListener('focus',()=>{if(user&&!user.emailVerified&&restaurantId)void verifySignIn(false,true);});
$('login').onclick=async()=>{
 const button=$('login');
 if(enrolment||signingOut||googleSigningIn||passwordSigningIn||$('signup').disabled)return;
 passwordSigningIn=true;button.disabled=true;syncGoogleButton();
 try{
  await authReady;
  if(enrolment||signingOut||googleSigningIn)return;
  if(auth.currentUser&&!canSwitchAccount()){await restoreWorkspace(auth.currentUser,true);return;}
  if(!$('loginEmail').value.trim()||!$('loginPassword').value){
   setMsg('authMsg','Enter the email and password you used for your restaurant, or choose a Google account.');return;
  }
  setMsg('authMsg','Signing in…');
  const previous=auth.currentUser?.uid;
  await auth.signInWithEmailAndPassword($('loginEmail').value.trim(),$('loginPassword').value);
  if(previous&&auth.currentUser?.uid===previous)void restoreWorkspace(auth.currentUser,true);
  $('loginPassword').value='';
 }catch(e){if(!signingOut)setMsg('authMsg',e.code==='auth/invalid-credential'?'The restaurant email or password was not accepted. Check your email or choose Reset password.':e.message);}
 finally{passwordSigningIn=false;button.disabled=false;syncGoogleButton();}
};
$('logout').onclick=async()=>{
 if(signingOut)return;
 signingOut=true; enrolment=null; pendingGoogle=null;syncGoogleButton();
 resetWorkspace(null);
 for(const id of ['loginEmail','loginPassword','signupEmail','signupPassword','restaurantName','contactName','phone','city'])$(id).value='';
 try{
  await authReady;await auth.signOut();
  $('authView').dataset.sessionState='signed-out';
  setMsg('authMsg','Signed out.');
 }catch{
  if(auth.currentUser){signingOut=false;await restoreWorkspace(auth.currentUser,true);}
  setMsg(auth.currentUser&&!$('appView').classList.contains('hidden')?'menuMsg':'authMsg','Sign-out did not finish. Please retry.');
 }finally{signingOut=false;syncGoogleButton();}
};
function isCurrentAccount(epoch,account){
 return Boolean(account&&!signingOut&&epoch===workspaceEpoch&&workspaceUid===account.uid&&auth.currentUser?.uid===account.uid);
}
function workspaceGuard(){
 const epoch=workspaceEpoch,account=user,target=restaurantId;
 return ()=>Boolean(target&&restaurantId===target&&isCurrentAccount(epoch,account));
}
function watchWorkspace(query,next,error,options){
 const current=workspaceGuard();
 const received=value=>{if(current())next(value);}, failed=failure=>{if(current()&&error)error(failure);};
 return options?query.onSnapshot(options,received,failed):query.onSnapshot(received,failed);
}
function resetWorkspace(account){
 const epoch=++workspaceEpoch;
 switchUid=null;
 workspaceUid=account?.uid??null;
 stopWorkspaceListeners();
 user=account;restaurantId=null;restaurant=null;editingId=null;items=[];registeredTables=[];
 $('oldCategory').replaceChildren();$('knownCategories').replaceChildren();
 $('newCategory').value='';$('renameCategory').disabled=false;
 for(const id of ['shiftOrders','shiftPaid','shiftRequests'])setMsg(id,'—');
 setMsg('categoryStatus','');
 $('orderLanes').replaceChildren();
 $('orderFeedNotice').textContent='';
 $('categoryFilter').replaceChildren(new Option("All categories",""));
 $('stockFilter').value=$('dishSearch').value=$('menuCount').textContent="";
 currentSubscriptionStatus='not_started';currentPlanId=null;++itemEditorEpoch;$('itemPhoto').value='';$('logoPhoto').value='';$('saveItem').disabled=false;
 $('retryWorkspace')?.remove();
 $('appView').classList.add('hidden');$('authView').classList.remove('hidden');
 $('authView').dataset.sessionState=account?'signed-in':signingOut?'signing-out':'signed-out';
 $('logout').classList.toggle('hidden',!account);$('itemEditor').classList.add('hidden');$('verifyPanel').classList.add('hidden');
 $('googleLinkPanel').hidden=true;setMsg('googleLinkStatus','');syncGoogleButton();
 for(const id of ['profileLine','verifyMsg','verifyAddress','loginAddress','businessEmailMsg','menuList','menuMsg','itemMsg','qrMsg','qrGrid','tableRegistry','ordersList','menuLink','planOptions','subscriptionInvoices'])setMsg(id,'');
 for(const id of ['editRestaurantName','editContactName','businessEmail','editPhone','editCity','editPropertyType','editState','editRegion','editTimezone','publicAddress','publicHours','publicLogo','publicDescription','itemName','itemCategory','itemPrice','itemDietary','itemDescription','itemImage','tableEnd'])$(id).value='';
 for(const id of ['itemCount','availableCount','orderCount','tableCount'])setMsg(id,'0');
 setMsg('welcome','Your restaurant');setMsg('accountRole','');setMsg('subscriptionStatus','Loading…');
 setMsg('subscriptionNote','Loading your subscription and billing status…');
 $('menuStatus').value='pending';$('menuStatus').disabled=true;$('brandColor').value='#c9a84c';
 $('tableStart').value='1';$('generateQrs').disabled=false;$('saveProfile').disabled=false;$('saveBusinessEmail').disabled=false;
 if($('menuDesign')){$('menuDesign').value='signature';$('menuDesign').disabled=false;}
 if($('saveMenuDesign'))$('saveMenuDesign').disabled=true;
 if($('menuDesignMessage'))setMsg('menuDesignMessage','');
 setMsg('userLabel',account?.email||'');
 setMsg('authMsg',persistenceLimited?'Sign-in is available for this browser session only.':'');
 return epoch;
}
async function restoreWorkspace(account,force=false){
 if(!account||auth.currentUser?.uid!==account.uid||signingOut||(!force&&workspaceUid===account.uid))return null;
 const epoch=resetWorkspace(account), current=()=>isCurrentAccount(epoch,account);
 setMsg('authMsg','Opening your restaurant workspace…');
 try{
  const profile=await db.collection('userProfiles').doc(account.uid).get({source:'server'});
  if(!current())return null;
  const target=profile.exists?profile.data().restaurantId:null;
  if(typeof target!=='string'||!target||target.includes('/')){
   throw Object.assign(Error('No workspace'),{code:'workspace/unlinked'});
  }
  const ref=db.collection('restaurants').doc(target);
  const member=await ref.collection('members').doc(account.uid).get({source:'server'});
  if(!current())return null;
  const membership=member.data(),role=membership?.role;
  if(Number.isSafeInteger(membership?.reauthAfterSeconds)){
   const session=await account.getIdTokenResult();
   if(!current())return null;
   if(!Number.isSafeInteger(session.claims?.auth_time)||session.claims.auth_time<membership.reauthAfterSeconds){
    throw Error('This restaurant requires a fresh sign-in. Sign out, then sign back in.');
   }
  }
  if(!['owner','manager','staff'].includes(role))throw Error('Your restaurant membership could not be verified.');
  if(role==='staff'){location.replace('/staff.html');return null;}
  const snap=await ref.get({source:'server'});
  if(!current())return null;
  if(!snap.exists)throw Error('Restaurant profile was not found.');
  restaurantId=target;restaurant=snap.data();
  setMsg('accountRole',role.toUpperCase());showVerification(account);showGoogleLink(account,role);renderProfile();
  hydrateMenuDesign();listenItems();listenOrders();listenTables();mountOperations();
  if(role==='owner'&&window.openOperations){
   const tools=document.createElement('section');tools.className='card';tools.id='ops-owner';
   tools.innerHTML='<div class="eyebrow">Restaurant operations</div><h2>Counter and operations</h2><p>Choose Team for shifts and tasks. Open Reports to check the cash drawer.</p><div id="ownerOps"></div>';
   $('workspace-overview').after(tools);
   const link=document.createElement('a');link.href='#ops-owner';link.id='ownerShortcut';
   link.innerHTML='<span aria-hidden="true">↗</span>Counter &amp; team';
   document.querySelector('.property-nav a[href="#workspace-overview"]').after(link);
   stopOwnerOperations=window.openOperations({db,user:account,restaurantId,root:$('ownerOps')});
  }
  loadSubscription();window.startVisitDesk?.(db,account,restaurantId,$('billingList'),role==='owner',(date,rows)=>{legacySales={date,rows};renderReports()},count=>{counterOpen=count;renderOpenCount()});
  $('authView').classList.add('hidden');$('appView').classList.remove('hidden');
  return current;
 }catch(e){
  if(!current())return null;
  resetWorkspace(account);
  switchUid=account.uid;
  syncGoogleButton();
  if(e.code==='workspace/unlinked'){
   setMsg('authMsg','Signed in as '+(account.email||'a restaurant user')+'. This account has no linked restaurant workspace. '+(account.emailVerified?'Your sign-in email is already verified. ':'')+'Use your original restaurant login or open your team invitation.');
  }else setMsg('authMsg','You are still signed in, but your restaurant workspace could not load: '+e.message+
   (hasProvider(account,'password')?' If signup was interrupted, open Create account to finish it.':''));
  const retry=document.createElement('button');retry.id='retryWorkspace';retry.type='button';retry.textContent='Retry workspace loading';
  retry.onclick=()=>{retry.disabled=true;void restoreWorkspace(account,true);};
  $('authMsg').insertAdjacentElement('afterend',retry);
  return null;
 }
}
function renderProfileLine(){$('profileLine').textContent=[restaurant.propertyType,restaurant.city,restaurant.email,restaurant.status==='pending'?'APPROVAL PENDING · NOT PUBLICLY VISIBLE':null].filter(Boolean).join(' · ');}
function renderProfile(){renderProfileLine();$('welcome').textContent=restaurant.name;$('editRestaurantName').value=restaurant.name||'';$('editContactName').value=restaurant.contactName||'';$('businessEmail').value=restaurant.email||'';$('editPhone').value=restaurant.phone||'';$('editCity').value=restaurant.city||'';
 for(const [id,value] of Object.entries({editState:restaurant.state,editRegion:restaurant.region,editTimezone:restaurant.timezone||'Asia/Kolkata',
  publicAddress:restaurant.publicProfile?.address,publicHours:restaurant.publicProfile?.hours,publicLogo:restaurant.publicProfile?.logoUrl,
  publicDescription:restaurant.publicProfile?.description}))$(id).value=value||'';
 $('editPropertyType').value=restaurant.propertyType||'';$('brandColor').value=restaurant.brandColor||'#c9a84c';$('menuStatus').value=restaurant.status||'pending';$('menuStatus').disabled=restaurant.status==='pending';$('menuLink').textContent='Dine-in links are table-specific. Register tables and generate QR codes in the Table QR Codes section; do not share a generic menu URL for ordering.';}
const designInput=$('menuDesign'),saveDesign=$('saveMenuDesign'),designMessage=$('menuDesignMessage');
function hydrateMenuDesign(){
 if(!designInput||!saveDesign)return;
 designInput.value=menuDesigns.has(restaurant?.menuDesign)?restaurant.menuDesign:'signature';
 saveDesign.disabled=true;
 if(designMessage)designMessage.textContent='';
}
if(designInput&&saveDesign){
 designInput.addEventListener('change',()=>{
  saveDesign.disabled=!user||!restaurantId||!menuDesigns.has(designInput.value)||designInput.value===(restaurant?.menuDesign||'signature');
  if(designMessage)designMessage.textContent='';
 });
 saveDesign.addEventListener('click',async()=>{
  const selected=designInput.value,authenticatedUser=user?.uid,target=restaurantId;
  if(!authenticatedUser||!target||!menuDesigns.has(selected))return;
  saveDesign.disabled=true;designInput.disabled=true;
  if(designMessage)designMessage.textContent='Saving design…';
  try{
   await db.collection('restaurants').doc(target).update({menuDesign:selected,updatedAt:firebase.firestore.FieldValue.serverTimestamp()});
   if(user?.uid!==authenticatedUser||restaurantId!==target)return;
   restaurant.menuDesign=selected;
   if(designMessage)designMessage.textContent='Design saved. Existing table QR codes are unchanged.';
  }catch(error){
   if(user?.uid!==authenticatedUser||restaurantId!==target)return;
   if(designMessage)designMessage.textContent='Design could not be saved. Try again or contact support.';
   saveDesign.disabled=false;
  }finally{designInput.disabled=false;}
 });
}
$('renameCategory').onclick=async()=>{
 const from=$('oldCategory').value,to=$('newCategory').value.trim();
 const match=items.filter(i=>i.category===from),current=workspaceGuard(),rid=restaurantId;
 const note=value=>{if(current())setMsg('categoryStatus',value)};
 if(!current())return;
 if(!from||!to||to.length>40||to===from||!match.length)return note('Choose a category and a different name.');
 if(match.length>100)return note('More than 100 dishes. Move dishes individually before renaming this group.');
 const merge=items.some(x=>x.category===to);
 if(!confirm((merge?'Merge into ':'Rename to ')+to+' for '+match.length+' dishes in '+from+'?'))return;
 $('renameCategory').disabled=true;note('Saving category…');
 try{
  const refs=match.map(d=>db.collection('restaurants').doc(rid).collection('menuItems').doc(d.id));
  await db.runTransaction(async tx=>{
   const snapshots=await Promise.all(refs.map(r=>tx.get(r)));
   if(!current()||snapshots.some(s=>!s.exists||s.data().category!==from))throw Error('Menu changed. Check the dishes and try again.');
   for(const ref of refs)tx.update(ref,{category:to,updatedAt:firebase.firestore.FieldValue.serverTimestamp()});
  });
  if(current()){$('newCategory').value='';note('Updated '+match.length+' dishes in '+to+'.')}
 }catch(e){note(e.message||'Category change could not be confirmed. Refresh the menu.')}
 finally{if(current())$('renameCategory').disabled=false}
};
function listenItems(){stopItems=watchWorkspace(db.collection('restaurants').doc(restaurantId).collection('menuItems'),s=>{items=s.docs.map(d=>({...d.data(),id:d.id})).sort((a,b)=>(a.category||'').localeCompare(b.category||'')||(a.name||'').localeCompare(b.name||''));$('itemCount').textContent=items.length;$('availableCount').textContent=items.filter(x=>x.available!==false).length;renderItems();},e=>setMsg('menuMsg',e.message));}
for(const id of ['dishSearch','categoryFilter','stockFilter'])$(id).oninput=renderItems;
function renderItems(){
 const root=$('menuList'),select=$('categoryFilter'),previous=select.value;
 const categories=[...new Set(items.map(x=>x.category||'Other'))].sort();
 const old=$('oldCategory'),chosen=old.value;
 old.replaceChildren(new Option('Select category',''),...categories.map(c=>new Option(c,c)));
 if(categories.includes(chosen))old.value=chosen;
 $('knownCategories').replaceChildren(...categories.map(c=>new Option(c,c)));
 select.replaceChildren(new Option('All categories',''),...categories.map(c=>new Option(c,c)));
 if(categories.includes(previous))select.value=previous;
 const q=$('dishSearch').value.trim().toLowerCase(),stock=$('stockFilter').value;
 const visible=items.filter(x=>(!select.value||select.value===(x.category||'Other'))&&
   (!stock||(x.available===false?'no':'yes')===stock)&&
   [x.name,x.description,x.category].join(' ').toLowerCase().includes(q));
 $('menuCount').textContent=visible.length+' of '+items.length+' dishes · '+categories.length+' categories';
 root.replaceChildren();
 if(!visible.length){root.textContent=items.length?'No matching dishes. Adjust the filters.':'No menu items yet. Add the first dish to start building your menu.';return;}
 const groups=Object.create(null);visible.forEach(x=>(groups[x.category||'Other']??=[]).push(x));Object.entries(groups).forEach(([cat,list])=>{const h=document.createElement('h3');h.textContent=cat;h.style.color='var(--gold)';root.appendChild(h);list.forEach(x=>{const row=document.createElement('div');row.className='item';const left=document.createElement('div');const title=document.createElement('strong');title.textContent=x.name;const desc=document.createElement('div');desc.className='muted';desc.textContent=x.description||'';const meta=document.createElement('div');meta.className='muted';meta.textContent='₹'+Number(x.price).toLocaleString('en-IN')+' · '+(x.available===false?'Unavailable':'Available');left.append(title,desc,meta);const actions=document.createElement('div');actions.className='actions';const edit=document.createElement('button');edit.className='secondary';edit.textContent='Edit';edit.onclick=()=>openEditor(x);const toggle=document.createElement('button');toggle.className='secondary';toggle.textContent=x.available===false?'Make available':'Mark unavailable';toggle.onclick=async()=>{try{await db.collection('restaurants').doc(restaurantId).collection('menuItems').doc(x.id).update({available:x.available===false,updatedAt:firebase.firestore.FieldValue.serverTimestamp()});setMsg('menuMsg','Availability updated.');}catch(e){setMsg('menuMsg','Could not update availability: '+e.message);}};const del=document.createElement('button');del.className='danger';del.textContent='Delete';del.onclick=async()=>{const current=workspaceGuard(),target=restaurantId;if(!current()||!confirm('Delete '+x.name+' from the menu?'))return;try{
 if(ownPhoto(x.imageUrl,'dish-'+x.id))await photoApi({action:'photo-remove',purpose:'menu',itemId:x.id},current);
 if(!current())return;
 await db.collection('restaurants').doc(target).collection('menuItems').doc(x.id).delete();
 if(current())setMsg('menuMsg','Menu item deleted.');
 }catch(e){if(current())setMsg('menuMsg','Could not delete menu item: '+e.message);}};actions.append(edit,toggle,del);row.append(left,actions);root.appendChild(row);});});}
function openEditor(item){++itemEditorEpoch;editingId=item?.id||null;$('itemPhoto').value='';$('saveItem').disabled=false;$('itemEditorTitle').textContent=item?'Edit menu item':'Add menu item';$('itemName').value=item?.name||'';$('itemCategory').value=item?.category||'Main course';$('itemPrice').value=item?.price??'';$('itemAvailable').value=item?.available===false?'false':'true';$('itemDietary').value=['vegetarian','non_vegetarian'].includes(item?.dietary)?item.dietary:'';$('itemDescription').value=item?.description||'';$('itemImage').value=item?.imageUrl||'';$('itemEditor').classList.remove('hidden');setMsg('itemMsg','');$('itemEditor').scrollIntoView({behavior:'smooth'});}
$('newItem').onclick=()=>openEditor(null);$('cancelItem').onclick=$('cancelItem2').onclick=()=>{++itemEditorEpoch;$('itemPhoto').value='';$('itemEditor').classList.add('hidden');};
function ownPhoto(value,key){
 const prefix='/api/orders?media='+key+'&restaurant='+restaurantId+'&v=';
 return typeof value==='string'&&value.startsWith(prefix)&&/^[a-f0-9]{24}$/.test(value.slice(prefix.length));
}
function checkedImage(value,previous){
 if(!value||value===previous)return value;
 try{
  const url=new URL(value);
  if(url.protocol==='https:'&&url.hostname&&!url.username&&!url.password&&url.href.length<=1024)return url.href;
 }catch{}
 throw Error('Enter a public HTTPS image link, or choose a file.');
}
async function photoApi(body,current){
 if(!current())throw Error('The restaurant workspace changed.');
 const token=await user.getIdToken();
 if(!current())throw Error('The restaurant workspace changed.');
 const response=await fetch('/api/orders',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',
  'Authorization':'Bearer '+token},body:JSON.stringify(body)});
 const result=await response.json().catch(()=>({}));
 if(!current())throw Error('The restaurant workspace changed.');
 if(!response.ok)throw Error(result.error||'The photo could not be saved.');
 return result;
}
$('saveItem').onclick=async()=>{
 const workspace=workspaceGuard(),target=restaurantId,revision=itemEditorEpoch,key=editingId,button=$('saveItem');
 const current=()=>workspace()&&revision===itemEditorEpoch;
 if(!current()||button.disabled)return;
 const input=$('itemPhoto'),file=input.files?.[0],prior=items.find(x=>x.id===key)?.imageUrl||'';
 let saved=false;
 button.disabled=true;
 try{
  const name=$('itemName').value.trim(),category=$('itemCategory').value.trim(),price=Number($('itemPrice').value);
  if(!name||!category||!Number.isInteger(price)||price<1||price>200000)throw Error('Enter a dish name, category and whole-number price from ₹1 to ₹2,00,000.');
  const requested=file?prior:checkedImage($('itemImage').value.trim(),prior);
  const replace=key&&ownPhoto(prior,'dish-'+key)&&requested!==prior;
  const jpeg=file?await window.TableReachPhotos.jpeg(file):null;
  if(!current())return;
  const data={name,category,price,available:$('itemAvailable').value==='true',description:$('itemDescription').value.trim(),
   imageUrl:replace?prior:requested,updatedAt:firebase.firestore.FieldValue.serverTimestamp()};
  const dietary=$('itemDietary').value;
  if(dietary&&!['vegetarian','non_vegetarian'].includes(dietary))throw Error('Choose a supported dietary label.');
  if(dietary)data.dietary=dietary;else if(key)data.dietary=firebase.firestore.FieldValue.delete();
  const col=db.collection('restaurants').doc(target).collection('menuItems'),doc=key?col.doc(key):col.doc();
  if(key)await doc.update(data);else await doc.set({...data,createdAt:firebase.firestore.FieldValue.serverTimestamp()});
  if(!current())return;
  saved=true;editingId=doc.id;
  if(jpeg)await photoApi({action:'photo-put',purpose:'menu',itemId:doc.id,jpeg},current);
  else if(replace)await photoApi({action:'photo-remove',purpose:'menu',itemId:doc.id,replacement:requested},current);
  if(!current())return;
  input.value='';$('itemEditor').classList.add('hidden');setMsg('menuMsg',jpeg?'Menu item and photo saved.':'Menu saved. Your public QR menu is updating live.');
 }catch(e){if(current())setMsg('itemMsg',saved?'Menu item saved, but its photo did not change. '+e.message:e.message);}
 finally{if(current())button.disabled=false;}
};
function receiptAddress(){
 const value=$('businessEmail').value.trim();
 if(value.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(value)||value.split('@').length!==2||/[,;<>]/.test(value))throw Error('Enter one valid business email for paid bill receipts.');
 return value;
}
$('businessEmail').oninput=()=>setMsg('businessEmailMsg','');
$('saveBusinessEmail').onclick=async()=>{
 const current=workspaceGuard(),target=restaurantId,button=$('saveBusinessEmail'),profile=$('saveProfile');
 if(!current()||profile.disabled||button.disabled)return;
 button.disabled=profile.disabled=true;
 try{
  const email=receiptAddress();
  setMsg('businessEmailMsg','Saving receipt address…');
  const ref=db.collection('restaurants').doc(target);
  await ref.update({email,updatedAt:firebase.firestore.FieldValue.serverTimestamp()});
  if(!current())return;
  const saved=await ref.get({source:'server'});
  if(!current())return;
  if(saved.data()?.email!==email)throw Error('Could not confirm the new address. Reload and check the saved email.');
  restaurant.email=email;renderProfileLine();
  setMsg('businessEmailMsg','Saved '+email+' for future receipts. Your sign-in is unchanged.');
 }catch(e){
  if(current())setMsg('businessEmailMsg',e.code==='permission-denied'?'Permission denied. Check the owner or manager account and restaurant approval status.':e.message);
 }finally{if(current())button.disabled=profile.disabled=false;}
};
$('saveProfile').onclick=async()=>{
 const current=workspaceGuard(), target=restaurantId, button=$('saveProfile'),
  photo=$('logoPhoto'),file=photo.files?.[0],prior=restaurant?.publicProfile?.logoUrl||'';
 if(!current())return;
 button.disabled=true;setMsg('businessEmailMsg','');let saved=false;
 try{
  const name=$('editRestaurantName').value.trim(),contactName=$('editContactName').value.trim(),businessEmail=receiptAddress(),phone=$('editPhone').value.trim(),city=$('editCity').value.trim(),propertyType=$('editPropertyType').value.trim();
  if(!name||!contactName||!city)throw Error('Restaurant name, contact person and city are required.');
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(businessEmail))throw Error('Enter a valid business email for paid bill receipts.');
  const state=$('editState').value.trim(),region=$('editRegion').value.trim(),timezone=$('editTimezone').value.trim()||'Asia/Kolkata';
  try{new Intl.DateTimeFormat('en-IN',{timeZone:timezone});}catch{throw Error('Enter a recognised timezone such as Asia/Kolkata.');}
  const requested=file?prior:checkedImage($('publicLogo').value.trim(),prior),replace=ownPhoto(prior,'logo')&&requested!==prior;
  const publicProfile={address:$('publicAddress').value.trim(),hours:$('publicHours').value.trim(),
   description:$('publicDescription').value.trim(),logoUrl:replace?prior:requested};
  const jpeg=file?await window.TableReachPhotos.jpeg(file):null;
  if(!current())return;
  const data={name,contactName,email:businessEmail,phone,city,propertyType,state,region,timezone,publicProfile,brandColor:$('brandColor').value,status:$('menuStatus').value};
  await db.collection('restaurants').doc(target).update({...data,updatedAt:firebase.firestore.FieldValue.serverTimestamp()});
  if(!current())return;
  saved=true;Object.assign(restaurant,data);
  if(jpeg||replace){
   const result=await photoApi(jpeg?{action:'photo-put',purpose:'logo',jpeg}:{action:'photo-remove',purpose:'logo',replacement:requested},current);
   restaurant.publicProfile.logoUrl=result.imageUrl;
  }
  photo.value='';renderProfile();setMsg('menuMsg',jpeg?'Restaurant profile and logo saved.':'Restaurant profile updated.');
 }catch(error){if(current())setMsg('menuMsg',saved?'Restaurant profile saved, but its logo did not change. '+error.message:error.message);}
 finally{if(current())button.disabled=false;}
};

let registeredTables=[];
function listenTables(){
 if(stopTables)stopTables();
 stopTables=watchWorkspace(db.collection('restaurants').doc(restaurantId).collection('tables'),s=>{
  registeredTables=s.docs.map(d=>({...d.data(),id:d.id})).sort((a,b)=>(a.tableNumber||0)-(b.tableNumber||0));
  const active=registeredTables.filter(t=>t.active===true).length;
  $('tableCount').textContent=active;
  reportActive=s.metadata?.fromCache?null:active;renderReports();
  renderTableRegistry();
 },e=>{reportActive=null;renderReports();setMsg('qrMsg','Table registry unavailable: '+e.message);},{includeMetadataChanges:true});
}
function guestBlockers(venue,now=Date.now()){
 const issues=[];
 if(String(venue?.status).trim().toLowerCase()!=='active')issues.push(venue?.status==='paused'?'publish the paused menu':'ask Super Admin to review restaurant status');
 if(!venue?.ownerVerifiedAt?.toMillis||venue.status!=='active')issues.push('verify the owner email and confirm ownership in Super Admin');
 if(venue?.subscriptionStatus!=='active'||(venue.billingMode==='manual'&&!(venue.subscriptionStartsAt?.toMillis?.()<=now&&venue.subscriptionAccessUntil?.toMillis?.()>now)))issues.push('activate the restaurant subscription');
 return issues;
}
function renderTableRegistry(){
 const root=$('tableRegistry');if(!root)return;root.innerHTML='';
 if(!registeredTables.length){root.textContent='No tables registered yet.';return;}
 const issues=guestBlockers(restaurant);
 if(issues.length){
  const note=document.createElement('p');note.setAttribute('role','status');
  note.textContent='Guest scans are unavailable for this restaurant. Before printing, '+issues.join(', ')+'. Existing QR links stay the same. Refresh after approval.';
  root.append(note);
 }
 registeredTables.forEach(t=>{
  const row=document.createElement('div');row.className='ops-row';
  const info=document.createElement('div'),name=document.createElement('strong'),meta=document.createElement('small');
  name.textContent='Table '+String(t.tableNumber||t.id).padStart(2,'0');
  if(typeof t.displayLabel==='string'&&t.displayLabel)name.textContent+=' · '+t.displayLabel;
  meta.textContent=t.active?(issues.length?'Registered · Guest access unavailable':'Active · QR remains permanent'):'Deactivated · QR remains registered';
  info.append(name,meta);
  const actions=document.createElement('div');actions.className='actions';
  const toggle=document.createElement('button');toggle.className='secondary';toggle.textContent=t.active?'Deactivate':'Reactivate';
  toggle.onclick=async()=>{
   if(t.active&&!confirm('Deactivate Table '+t.tableId+'? Its printed QR will remain the same but customers will not be able to order until reactivated.'))return;
   toggle.disabled=true;
   try{const token=await user.getIdToken();const response=await fetch('/api/tables',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify({action:'setActive',tableId:t.tableId,active:!t.active})});const data=await response.json();if(!response.ok)throw Error(data.error||'Table update failed');setMsg('qrMsg','Table '+t.tableId+' '+(t.active?'deactivated':'reactivated')+'. Its QR identity has not changed.');}
   catch(e){setMsg('qrMsg','Could not update table: '+e.message);toggle.disabled=false;}
  };
  const print=document.createElement('button');print.type='button';print.className='secondary';print.textContent='Table details & QR';
  print.onclick=async()=>{
   const current=workspaceGuard(),account=user;if(!current())return;
   print.disabled=true;setMsg('qrMsg','Checking the registered table…');
   try{
    const table=await tableDetailsRequest(account,current,{action:'inspect',tableId:t.id});
    if(!table||!current())return;
    renderQrCard(table.tableId,table.tableNumber,false,table);
    setMsg('qrMsg','Table details loaded. Check the guest link before use.');
   }catch(e){if(current())setMsg('qrMsg','Could not check the registered table: '+e.message);}
   finally{if(current())print.disabled=false;}
  };
  actions.append(toggle,print);row.append(info,actions);root.appendChild(row);
 });
}
async function tableDetailsRequest(account,current,fields){
 const token=await account.getIdToken();if(!current())return null;
 const response=await fetch('/api/tables',{method:'POST',cache:'no-store',headers:{
  'Content-Type':'application/json','Authorization':'Bearer '+token
 },body:JSON.stringify(fields)});
 const data=await response.json().catch(()=>null);
 if(!response.ok||data?.table?.tableId!==fields.tableId)throw Error(data?.error||'Table details are unavailable. Try again.');
 return data.table;
}
function appendTableVerification(card,title,table,url,isPublished){
 if(!table)return;
 const copy={inactive:'Inactive. Reactivate the same table before guest use.',paused:'Menu paused. Publish it before guest use.',
  approval_required:'Restaurant approval is incomplete. Contact your TableReach administrator.',
  subscription_inactive:'An active subscription is required for guest use.',
  eligible:'Registry eligible. Confirm with a signed-out phone scan before use.'};
 const verify=document.createElement('p');verify.className='muted';verify.textContent=copy[table.verification]||'Guest eligibility could not be confirmed.';
 const open=document.createElement('a');open.href=url;open.target='_blank';open.rel='noopener noreferrer';open.textContent=isPublished?'Open guest link in new tab':'Open test link in new tab';
 const form=document.createElement('form'),caption=document.createElement('label'),input=document.createElement('input'),save=document.createElement('button');
 const tableTitle=title.textContent;
 const showLabel=value=>{title.textContent=value?tableTitle+' · '+value:tableTitle;input.value=value||'';};
 input.type='text';input.maxLength=60;input.autocomplete='off';
 caption.append('Public table label (optional)',input);
 save.type='submit';save.className='secondary';save.textContent='Save table label';
 form.append(caption,save);showLabel(table.displayLabel);card.append(verify,open,form);
 form.onsubmit=async event=>{
  event.preventDefault();const current=workspaceGuard(),account=user;if(!current())return;
  input.disabled=true;save.disabled=true;
  try{
   const updated=await tableDetailsRequest(account,current,{action:'setLabel',tableId:table.tableId,displayLabel:input.value});
   if(!updated||!current()||!card.isConnected)return;
   showLabel(updated.displayLabel);verify.textContent=copy[updated.verification]||verify.textContent;
   setMsg('qrMsg','Public label saved. The table ID and QR link did not change.');
  }catch(e){if(current()&&card.isConnected)setMsg('qrMsg','Could not save the public label: '+e.message);}
  finally{if(card.isConnected){input.disabled=false;save.disabled=false;}}
 };
}
let printTarget=null;
window.addEventListener('afterprint',()=>{
 printTarget?.classList.remove('qr-print-target');printTarget=null;document.body.classList.remove('qr-printing');
});
function renderQrCard(tableId,tableNumber,append=false,verified=null){
 const root=$('qrGrid');if(!append)root.replaceChildren();
 const configured=window.TABLE_QR_ORIGIN,isPublished=typeof configured==='string'&&configured.startsWith('https://');
 const target=new URL('/restaurant-menu.html',isPublished?configured:location.origin);
 target.searchParams.set('restaurant',restaurantId);target.searchParams.set('table',tableId);
 const url=target.href,card=document.createElement('div'),title=document.createElement('h4'),
  preview=document.createElement('div'),link=document.createElement('a'),note=document.createElement('p'),print=document.createElement('button');
 card.className='qr';title.textContent='Table '+String(tableNumber||tableId).padStart(2,'0');
 note.className='qr-print-note';note.textContent=isPublished?'Scan to open the dining menu':'TEST ONLY · This link is not for guest service.';
 link.textContent=isPublished?'Download QR image':'Download test QR image';link.download=(isPublished?'':'test-')+'table-'+tableId+'-qr.png';link.hidden=true;
 print.type='button';print.className='secondary';print.textContent=isPublished?'Print QR':'Print test QR';print.hidden=true;
 card.append(title,preview,note,link,print);appendTableVerification(card,title,verified,url,isPublished);root.appendChild(card);
 try{
  if(typeof QRCode==='undefined')throw Error();
  const source=document.createElement('div');
  new QRCode(source,{text:url,width:480,height:480,correctLevel:QRCode.CorrectLevel.H});
  const canvas=source.querySelector('canvas');if(!canvas?.width)throw Error();
  const printable=document.createElement('canvas'),quiet=Math.ceil(canvas.width*4/21);
  printable.width=canvas.width+2*quiet;printable.height=canvas.height+2*quiet;
  const ctx=printable.getContext('2d');if(!ctx)throw Error();
  ctx.fillStyle='#fff';ctx.fillRect(0,0,printable.width,printable.height);ctx.drawImage(canvas,quiet,quiet);
  const png=printable.toDataURL('image/png');if(!png.startsWith('data:image/png;base64,'))throw Error();
  const picture=document.createElement('img');picture.src=png;picture.alt='QR code for Table '+tableId;preview.append(picture);
  link.href=png;link.hidden=false;print.hidden=false;
  print.onclick=()=>{
   printTarget?.classList.remove('qr-print-target');printTarget=card;
   card.classList.add('qr-print-target');document.body.classList.add('qr-printing');window.print();
  };
 }catch{preview.textContent='The QR image could not be prepared. Reload and try again.';}
}
const openOrderStatuses=['awaiting_payment','new','accepted','preparing','ready'];
const orderLabels={awaiting_payment:'Awaiting payment',new:'Pending',accepted:'Accepted',preparing:'Preparing',ready:'Ready',completed:'Served',cancelled:'Cancelled'};
const newest=(a,b)=>(b.createdAt?.toMillis?.()||0)-(a.createdAt?.toMillis?.()||0)||(a.id<b.id?-1:a.id>b.id?1:0);
let stopOrderHistory=null,stopBillHistory=null;
let tableOpen=null,counterOpen=null;
function renderOpenCount(){
 setMsg('shiftOrders',tableOpen===null||counterOpen===null?'—':String(tableOpen+counterOpen));
}
function listenOrders(){
 tableOpen=counterOpen=null;
 let lane="";
 function showQueue(rows,cached){
  const controls=$('orderLanes');
  controls.replaceChildren();
  for(const state of ["",...openOrderStatuses]){
   const b=document.createElement("button");
   b.type="button";b.className="secondary";
   b.setAttribute("aria-pressed",String(lane===state));
   b.textContent=(orderLabels[state]||"All open tables")+" · "+(state?rows.filter(x=>x.status===state).length:rows.length);
   b.onclick=()=>{lane=state;showQueue(rows,cached)};
   controls.append(b);
  }
  const subset=lane?rows.filter(x=>x.status===lane):rows;
  renderOrders($("ordersList"),subset,true,cached);
  if(lane&&!subset.length&&!cached)setMsg('ordersList','No orders in this stage.');
 }
 const orders=db.collection('orders').where('restaurantId','==',restaurantId);
 stopOrders=watchWorkspace(orders.where('status','in',openOrderStatuses),snapshot=>{
  const cached=snapshot.metadata.fromCache;
  setMsg('orderFeedNotice',cached?'Reconnecting. Showing last available open orders.':'');
  tableOpen=cached?null:snapshot.size;renderOpenCount();
  showQueue(snapshot.docs.map(d=>({...d.data(),id:d.id})).sort(newest),cached);
  if(!cached)queueOrderReport();
 },()=>{
  tableOpen=null;renderOpenCount();
  setMsg('orderFeedNotice','Open orders could not connect. Reopen the workspace to try again.');
  $('orderLanes').replaceChildren();$('ordersList').replaceChildren();
 },{includeMetadataChanges:true});
 stopOrderHistory=mountHistory($('ordersHistory'),orders,'Order history',(root,rows)=>renderOrders(root,rows,false));
}
function renderOrders(root,orders,isOpen,cached=false){
 root.replaceChildren();
 if(!orders.length){
  const empty=document.createElement('p');empty.className='ops-empty';
  empty.textContent=isOpen?(cached?'Waiting for an online update.':'No open table orders right now.'):'No matching orders.';
  root.append(empty);return;
 }
 for(const o of orders){
  const row=document.createElement('article');row.className='ops-row order-record';row.dataset.recordId=o.id;
  const left=document.createElement('div'),name=document.createElement('strong'),items=document.createElement('small'),state=document.createElement('small');
  name.textContent='Table '+o.tableId+' · '+o.id.slice(0,8);
  items.textContent=(o.items||[]).map(i=>i.quantity+' × '+i.name).join(', ')+' · ₹'+Number(o.total||0).toLocaleString('en-IN');
  state.textContent=(orderLabels[o.status]||'Unknown status')+' · '+(o.paymentStatus||'Unknown payment status')+
   ' · '+(o.createdAt?.toDate?.().toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})||'Date unavailable');
  left.append(name,items,state);row.append(left);
  const allowed={new:['accepted','cancelled'],accepted:['preparing','cancelled'],preparing:['ready','cancelled'],ready:['completed','cancelled']}[o.status];
  if(isOpen&&allowed?.length){
   const select=document.createElement('select');select.setAttribute('aria-label','Update order status for table '+o.tableId);
   select.add(new Option(orderLabels[o.status],o.status));
   for(const value of allowed)select.add(new Option(orderLabels[value],value));
   select.disabled=cached;
   select.onchange=async()=>{
    const current=workspaceGuard();if(!current()||select.disabled)return;
    select.disabled=true;
    try{
     await db.collection('orders').doc(o.id).update({status:select.value,updatedAt:firebase.firestore.FieldValue.serverTimestamp()});
     if(current())queueOrderReport();
    }catch{
     if(current()){
      setMsg('orderFeedNotice','The order status was not changed. Check the connection and try again.');
      select.value=o.status;select.disabled=false;
     }
    }
   };
   row.append(select);
  }
  root.append(row);
 }
}
function mountHistory(host,query,title,renderer){
 const current=workspaceGuard(),label=document.createElement('label'),select=document.createElement('select'),
   heading=document.createElement('h3'),bar=document.createElement('div'),more=document.createElement('button'),
   reset=document.createElement('button'),notice=document.createElement('p'),list=document.createElement('div');
 host.replaceChildren();host.className='record-history';
 heading.textContent=title;bar.className='record-history__controls';
 label.textContent='Sort '+title.toLowerCase();
 select.add(new Option('Recent dated records','recent'));select.add(new Option('All records by reference (includes undated)','reference'));
 label.append(select);
 more.type=reset.type='button';more.className=reset.className='secondary';
 reset.textContent='Refresh history';reset.hidden=true;
 notice.className='msg';notice.setAttribute('role','status');
 list.className='ops-list history-records';list.setAttribute('aria-label',title+' records');
 bar.append(label,more,reset);host.append(heading,bar,notice,list);
 const pager=window.TableReachRecordHistory.pager({query,documentId:firebase.firestore.FieldPath.documentId(),current,
   onRows:rows=>renderer(list,rows),onState:state=>{
    more.disabled=state.busy||state.done;select.disabled=state.busy;reset.hidden=!state.loaded;reset.disabled=state.busy;
    more.textContent=state.busy?'Loading…':state.error?'Retry history':state.loaded?'Load more':'Load history';
    notice.textContent=state.error?'History could not be verified. Your active queue is separate.':
      state.loaded?state.count+' record'+(state.count===1?'':'s')+' loaded'+(state.done?' · End of results.':'.'):
      'History is fetched only when you open it.';
   }});
 more.onclick=()=>void pager.more();
 reset.onclick=()=>{pager.reset(select.value);void pager.more();};
 select.onchange=()=>{pager.reset(select.value);void pager.more();};
 pager.reset();
 list.replaceChildren();
 return ()=>{pager.dispose();host.replaceChildren();};
}
$('generateQrs').onclick=async()=>{
 if(typeof QRCode==='undefined'){setMsg('qrMsg','QR generator library did not load. Refresh and try again.');return;}
 const start=Number($('tableStart').value),end=Number($('tableEnd').value);
 if(!Number.isInteger(start)||!Number.isInteger(end)||start<1||end>999||end<start||end-start>49){setMsg('qrMsg','Choose a valid table range (up to 50 tables at once).');return;}
 const button=$('generateQrs');button.disabled=true;setMsg('qrMsg','Checking permanent table identities and active QR allowance…');
 try{
  const numbers=Array.from({length:end-start+1},(_,i)=>start+i),token=await user.getIdToken();
  const response=await fetch('/api/tables',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify({action:'register',tableNumbers:numbers})});
  const data=await response.json();if(!response.ok)throw Error(data.error||'Table registration failed');
  // Existing records are never overwritten or reactivated by QR regeneration.
  $('qrGrid').innerHTML='';
  for(let n=start;n<=end;n++){const id=String(n).padStart(2,'0');renderQrCard(id,n,true);}
  setMsg('qrMsg','QR generation complete. Existing table IDs and URLs were preserved; '+data.created+' new table(s) registered. Active tables: '+data.activeCount+'.');
 }catch(e){setMsg('qrMsg','Could not register or generate QR codes: '+e.message);}
 finally{button.disabled=false;}
};
$('copyMenu').onclick=()=>{document.getElementById('generateQrs').scrollIntoView({behavior:'smooth',block:'center'});setMsg('menuMsg','Generate a separate QR code for each registered table. Each QR opens the correct dine-in ordering page.');};

let stopSubscription=null,stopInvoices=null,subscriptionBound=false,currentSubscriptionStatus='not_started',currentPlanId=null,billingMode='manual';
function applyPlanAvailability(){
 const root=$('planOptions');if(!root)return;
 root.querySelectorAll('button[id^="subscribe_"]').forEach(button=>{
  const id=button.id.slice('subscribe_'.length);
  if(currentSubscriptionStatus==='active'){button.disabled=true;button.textContent=id===currentPlanId?'Current plan':'Plan changes unavailable';}
  else if(currentSubscriptionStatus==='pending'&&id!==currentPlanId){button.disabled=true;button.textContent='Checkout already pending';}
  else if(currentSubscriptionStatus==='past_due'){button.disabled=true;button.textContent='Payment retry pending';}
  else{button.disabled=false;button.textContent='Choose '+(button.dataset.planName||id);}
 });
}
function planCycle({billingPeriod,billingInterval=1}){
 const unit={daily:'day',weekly:'week',monthly:'month',yearly:'year'}[billingPeriod]||'month';
 return billingInterval===1?unit:billingInterval+' '+unit+'s';
}
async function loadPlanOptions(){
 const root=$('planOptions'),current=workspaceGuard();if(!root||!current())return;root.innerHTML='<p class="muted">Loading plans…</p>';
 try{
  const response=await fetch('/api/billing/create-subscription',{cache:'no-store'}),data=await response.json();
  if(!current())return;
  if(!response.ok)throw Error(data.error||'Could not load plans.');
  root.innerHTML='';billingMode=data.billingMode==='sandbox'?'sandbox':'manual';
  if(!data.plans.length){root.textContent='No subscription plans are currently available. Contact TableReach support.';return;}
  data.plans.forEach(plan=>{
   const card=document.createElement('div');card.className='stat';
   const title=document.createElement('span');title.className='eyebrow';title.textContent=plan.id==='starter'?plan.name+' · Base plan':plan.name;
   const price=document.createElement('b');price.textContent='₹'+Number(plan.baseAmount).toLocaleString('en-IN');
   const cycle=document.createElement('span');cycle.style.fontSize='13px';cycle.textContent=' / '+planCycle(plan);
   price.appendChild(cycle);
   const allowance=document.createElement('span');allowance.className='muted';allowance.textContent=(plan.qrLimit===null?'Unlimited active QR codes':plan.qrLimit+' active QR codes')+(billingMode==='sandbox'?' · GST '+plan.gstRate+'% extra':'');
   const total=document.createElement('span');total.className='muted';total.textContent='Total per cycle: ₹'+Number(plan.totalAmount).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
   const branding=document.createElement('span');branding.className='muted';branding.textContent=plan.showWatermark===false?'Guest menus without a TableReach watermark':'Guest menus with a TableReach watermark';
   const button=document.createElement('button');button.id='subscribe_'+plan.id;button.dataset.planName=plan.name;button.style.marginTop='12px';button.textContent='Choose '+plan.name;button.onclick=()=>startSubscription(plan.id);
   card.append(title,price,allowance,branding);if(billingMode==='sandbox')card.append(total,button);root.appendChild(card);
  });
  applyPlanAvailability();
 }catch(error){if(current())root.textContent='Subscription plans unavailable: '+error.message;}
}
function loadSubscription(){
 stopSubscription?.();
 const current=workspaceGuard(),account=user,rid=restaurantId,button=$('refreshSubscription');
 let running=false,stopped=false;
 const ready=()=>!stopped&&current();
 function render(data){
  const status=data.status||'not_started';
  currentSubscriptionStatus=status;currentPlanId=data.planId||null;applyPlanAvailability();
  const name=data.planName||({starter:'Basic',professional:'Standard',premium:'Premium'})[data.planId]||'No plan selected';
  setMsg('subscriptionStatus',name+' · '+String(status).replace(/_/g,' ').toUpperCase());
  const parts=[data.paymentStatus==='complimentary'?'Complimentary access.':status==='pending'?'Awaiting payment confirmation.':status==='not_started'?'Contact TableReach to activate a plan.':''];
  if(data.renewsOn)parts.push('Renewal date '+data.renewsOn+' (IST).');
  if(data.qrLimit!==undefined)parts.push(data.qrLimit===null?'Unlimited active tables.':data.qrLimit+' active tables allowed.');
  if(data.nextPlanName)parts.push('Next plan: '+data.nextPlanName+'.');
  setMsg('subscriptionNote',parts.filter(Boolean).join(' '));
 }
 async function refresh(){
  if(running||!ready())return;
  running=true;if(button)button.disabled=true;
  try{
   const token=await account.getIdToken();if(!ready())return;
   const response=await fetch('/api/billing/create-subscription',{method:'POST',cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({action:'my-subscription'})});
   const {summary,invoices,error}=await response.json();if(!ready())return;
   if(!response.ok||summary?.restaurantId!==rid)throw Error(error||'Unable to verify plan.');
   render(summary);
   const root=$('subscriptionInvoices');root.replaceChildren();
   if(!invoices){root.textContent='Invoice history could not be refreshed.';return;}
   if(!invoices.length){root.textContent='No subscription invoices yet.';return;}
   for(const inv of invoices){
    const row=document.createElement('div');row.className='ops-row';
    const title=document.createElement('strong'),meta=document.createElement('small');
    title.textContent=inv.planName+' · ₹'+(inv.totalAmountPaise/100).toFixed(2);
    meta.textContent=inv.billingMode==='manual'?'Payment recorded · '+(inv.paidOn||'Date pending'):'Paid · GST '+inv.gstRate+'% · '+(inv.createdMs?new Date(inv.createdMs).toLocaleDateString('en-IN'):'Date pending');
    row.append(title,meta);root.append(row);
   }
  }catch{
   if(ready())setMsg('subscriptionNote','Showing the last known restaurant plan. Refresh to confirm the latest billing details.');
  }finally{running=false;if(button&&ready())button.disabled=false;}
 }
 render({planId:restaurant.planId,status:restaurant.subscriptionStatus});
 if(button)button.onclick=()=>{void refresh();void loadPlanOptions();};
 const onVisible=()=>{if(!document.hidden)void refresh();};
 document.addEventListener('visibilitychange',onVisible);
 stopSubscription=()=>{stopped=true;document.removeEventListener?.('visibilitychange',onVisible);if(button)button.onclick=null;};
 void refresh();loadPlanOptions();
}

async function startSubscription(planId){
 const button=$('subscribe_'+planId);if(button)button.disabled=true;
 try{
  if(billingMode!=='sandbox')throw Error('Online subscription checkout is disabled.');
  if(typeof Razorpay==='undefined')await new Promise((resolve,reject)=>{
   const script=document.createElement('script');script.src='https://checkout.razorpay.com/v1/checkout.js';
   script.onload=resolve;script.onerror=()=>reject(Error('Test checkout did not load.'));document.head.append(script);
  });
  const token=await user.getIdToken(),response=await fetch('/api/billing/create-subscription',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify({planId})});
  const data=await response.json();if(!response.ok)throw Error(data.error||'Could not start checkout.');
  const checkout=new Razorpay({key:data.keyId,subscription_id:data.subscriptionId,name:'TableReach',description:data.planName+' subscription',prefill:{name:restaurant.contactName||'',email:restaurant.email||''},notes:{restaurantId,planId},theme:{color:'#d9b46c'},handler:async result=>{
   try{const verify=await fetch('/api/billing/verify-checkout',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify({subscriptionId:data.subscriptionId,paymentId:result.razorpay_payment_id,signature:result.razorpay_signature})});const verified=await verify.json();if(!verify.ok)throw Error(verified.error||'Verification failed');$('subscriptionNote').textContent='Checkout signature verified. Waiting for Razorpay webhook confirmation before enabling service.';}catch(e){$('subscriptionNote').textContent='Checkout completed but verification needs attention: '+e.message;}
  },modal:{ondismiss:()=>{$('subscriptionNote').textContent='Checkout closed. No activation is assumed until a verified Razorpay webhook arrives.';}}});
  checkout.open();
  $('subscriptionNote').textContent='Razorpay test checkout opened. Base price ₹'+data.baseAmount+' + GST '+data.gstRate+'% (₹'+data.gstAmount+') = ₹'+data.totalAmount+' per '+(data.billingInterval>1?data.billingInterval+' ':'')+(data.billingPeriod||'month')+'.';
 }catch(e){$('subscriptionNote').textContent=e.message;}
 finally{if(button)button.disabled=false;}
}

let stopRequests=null,stopBills=null,stopMembers=null,operationMounted=false;
let stopOwnerOperations;
function stopWorkspaceListeners(){stopOwnerOperations?.();stopOwnerOperations=null;document.getElementById('ownerShortcut')?.remove();document.getElementById('ops-owner')?.remove();window.stopVisitDesk?.();stopReports();[stopItems,stopOrders,stopTables,stopSubscription,stopInvoices,stopRequests,stopBills,stopMembers,stopOrderHistory,stopBillHistory].forEach(stop=>{if(typeof stop==='function')stop();});stopItems=stopOrders=stopTables=stopSubscription=stopInvoices=stopRequests=stopBills=stopMembers=stopOrderHistory=stopBillHistory=null;document.querySelectorAll('.workspace-nav,#tableReachOpsStyle,#ops-service,#ops-billing,#ops-team,#ops-reports').forEach(node=>node.remove());operationMounted=false;}
function mountOperations(){
 if(operationMounted)return;operationMounted=true;
 const nav=document.createElement('nav');nav.className='workspace-nav';
 nav.innerHTML='<a href="#ops-service">Service desk</a><a href="#ops-billing">Billing</a><a href="#ops-team">Team</a><a href="#ops-reports">Reports</a><a href="#greetingSettingsCard">Greetings</a>';
 const style=document.createElement('style');style.id='tableReachOpsStyle';style.textContent='.workspace-nav{position:sticky;top:0;z-index:5;display:flex;gap:8px;overflow:auto;padding:10px;background:#0d151e;border:1px solid var(--line);border-radius:12px}.workspace-nav a{white-space:nowrap;text-decoration:none;color:#f1d39b;border:1px solid #34485a;border-radius:8px;padding:8px 12px;font-size:12px;font-weight:700}.workspace-nav a:hover{background:#203346}.ops-list{display:grid;gap:9px}.ops-row{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:12px 0;border-bottom:1px solid var(--line)}.ops-row:last-child{border:0}.ops-row small{display:block;color:var(--muted)}.ops-empty{color:var(--muted);padding:12px 0}';
 document.head.appendChild(style);$('appView').prepend(nav);
 const cards=[
  ['ops-service','Service desk','Live waiter, water, assistance and bill requests','serviceRequestsList'],
  ['ops-billing','Billing & payments','Outstanding consolidated bills and settlement tracking','billingList'],
  ['ops-team','Team access','Restaurant members and role assignments','teamList'],
  ['ops-reports','Daily service snapshot','Orders, active tables, open requests and paid guest bills','reportsList']
 ];
 cards.forEach(([id,title,desc,body])=>{const section=document.createElement('section');section.className='card';section.id=id;section.innerHTML='<div class="eyebrow">Restaurant operations</div><h2>'+title+'</h2><p class="muted">'+desc+'</p><div id="'+body+'" class="ops-list"><div class="ops-empty">Loading…</div></div>'; if(id==='ops-reports')$('workspace-overview').after(section);else $('appView').appendChild(section);});
 const teamSection=$('ops-team'),teamForm=document.createElement('form');teamForm.id='teamInviteForm';teamForm.className='grid';teamForm.style.margin='14px 0';
 teamForm.innerHTML='<label>Team member email<input id="teamEmail" type="email" required placeholder="staff@example.com"></label><label>Display name<input id="teamDisplayName" maxlength="80" placeholder="Name"></label><label>Role<select id="teamRole"><option value="staff">Staff</option><option value="manager">Manager</option></select></label><div style="align-self:end"><button type="submit" id="addTeamMember">Create invitation link</button></div><p class="muted wide">Create a one-time invitation link for this email. Share it directly with the employee. They create their own account and verify the invited email. Links expire after 7 days.</p><div id="teamInviteResult" class="wide hidden"><input id="teamInviteUrl" readonly aria-label="Team invitation link"><button type="button" class="secondary" id="copyTeamInvite">Copy invitation link</button></div><div id="teamMsg" class="msg wide"></div>';
 teamSection.insertBefore(teamForm,teamSection.querySelector('#teamList'));
 if($('accountRole').textContent!=='OWNER')teamForm.classList.add('hidden');
 teamForm.onsubmit=async event=>{event.preventDefault();const button=$('addTeamMember');button.disabled=true;$('teamInviteResult').classList.add('hidden');setMsg('teamMsg','Creating a secure invitation…');try{const result=await teamApi({action:'invite',email:$('teamEmail').value.trim(),displayName:$('teamDisplayName').value.trim(),role:$('teamRole').value});$('teamInviteUrl').value=result.inviteUrl;$('teamInviteResult').classList.remove('hidden');setMsg('teamMsg','Invitation created for '+result.email+'. It expires in '+result.expiresInDays+' days. Share the link with that person.');}catch(error){setMsg('teamMsg',error.message);}finally{button.disabled=false;}};
 $('copyTeamInvite').onclick=async()=>{try{await navigator.clipboard.writeText($('teamInviteUrl').value);setMsg('teamMsg','Invitation link copied.');}catch(e){$('teamInviteUrl').select();setMsg('teamMsg','Select and copy the invitation link.');}};
 listenServiceDesk();listenBilling();listenTeam();listenReports();
}
function listenServiceDesk(){
 if(stopRequests)stopRequests();
 stopRequests=watchWorkspace(db.collection('serviceRequests').where('restaurantId','==',restaurantId).where('status','in',['open','accepted']),s=>{
  reportOpen=s.metadata?.fromCache?null:s.size;renderReports();
  const docs=s.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>(b.createdAt?.toMillis?.()||0)-(a.createdAt?.toMillis?.()||0));
  const root=$('serviceRequestsList');root.innerHTML='';
  const open=docs.filter(x=>x.status==='open'||x.status==='accepted');
  if(!open.length){root.innerHTML='<div class="ops-empty">No outstanding service requests.</div>';return;}
  open.forEach(x=>{
   const row=document.createElement('div');row.className='ops-row';
   const info=document.createElement('div');const strong=document.createElement('strong');strong.textContent=(x.type||'Service').toUpperCase()+' · TABLE '+x.tableId;
   const small=document.createElement('small');small.textContent=(x.status==='accepted'?'Accepted':'New')+' · '+(x.createdAt?.toDate?.().toLocaleString('en-IN')||'Just now')+(x.billTotal!=null?' · ₹'+Number(x.billTotal).toLocaleString('en-IN'):'');
   info.append(strong,small);
   const actions=document.createElement('div');actions.className='actions';
   for(const [status,label,stamp] of (x.status==='open'?
    [['accepted','Accept request','acceptedAt'],['handled','Mark completed','handledAt']]:
    [['handled','Mark completed','handledAt']])){
    const b=document.createElement('button');b.type='button';b.textContent=label;
    b.onclick=async()=>{const current=workspaceGuard();if(!current())return;b.disabled=true;try{
     await db.collection('serviceRequests').doc(x.id).update({status,[stamp]:firebase.firestore.FieldValue.serverTimestamp()});
    }catch{if(current()){setMsg('menuMsg','Could not update this service request. Refresh and check its status.');b.disabled=false;}}};
    actions.append(b);
   }
   row.append(info,actions);root.appendChild(row);
  });
 },e=>{reportOpen=null;renderReports();$('serviceRequestsList').textContent='Service desk unavailable: '+e.message;},{includeMetadataChanges:true});
}
function renderBills(root,rows,active){
 root.replaceChildren();
 if(!rows.length){
  const p=document.createElement('p');p.className='ops-empty';p.textContent=active?'No outstanding bills.':'No matching bills.';root.append(p);return;
 }
 for(const x of rows){
  const row=document.createElement('div');row.className='ops-row order-record';row.dataset.recordId=x.id;
  const info=document.createElement('div'),strong=document.createElement('strong'),small=document.createElement('small');
  strong.textContent='Table '+x.tableId+' · ₹'+Number(x.total||0).toLocaleString('en-IN');
  small.textContent=(x.status||'unknown').toUpperCase()+' · '+(x.orderCount||0)+' orders · '+
    (x.createdAt?.toDate?.().toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})||'Date unavailable');
  info.append(strong,small);row.append(info);
  if(active){
   const link=document.createElement('a');link.href='/staff.html';link.textContent='Open Staff Order Desk';row.append(link);
  }
  root.append(row);
 }
}
function listenBilling(){
 if(stopBills)stopBills();
 const query=db.collection('bills').where('restaurantId','==',restaurantId),root=$('billingList'),section=$('ops-billing'),
  notice=document.createElement('p'),history=document.createElement('div');
 notice.className='msg';notice.setAttribute('role','status');root.before(notice);section.append(history);
 stopBillHistory=mountHistory(history,query,'Bill history',(host,rows)=>renderBills(host,rows,false));
 stopBills=watchWorkspace(query.where('status','==','outstanding'),snapshot=>{
  notice.textContent=snapshot.metadata.fromCache?'Reconnecting. Showing last available outstanding bills.':'';
  renderBills(root,snapshot.docs.map(d=>({...d.data(),id:d.id})).sort(newest),true);
 },()=>{notice.textContent='Outstanding bills could not connect.';root.replaceChildren();},{includeMetadataChanges:true});
}
async function teamApi(body){
 const token=await user.getIdToken();
 const response=await fetch('/api/team',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify(body)});
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(data.error||'Team request failed.');
 return data;
}
function listenTeam(){
 if(stopMembers)stopMembers();
 stopMembers=watchWorkspace(db.collection('restaurants').doc(restaurantId).collection('members'),s=>{
  const root=$('teamList');root.innerHTML='';
  if(!s.size){root.innerHTML='<div class="ops-empty">No team members found.</div>';return;}
  s.docs.forEach(d=>{
   const m=d.data(),row=document.createElement('div');row.className='ops-row';const info=document.createElement('div');const strong=document.createElement('strong');strong.textContent=m.displayName||m.email||d.id;const small=document.createElement('small');small.textContent=(m.email||'')+' · '+(m.role||'staff').toUpperCase();info.append(strong,small);row.append(info);
   if(($('accountRole').textContent==='OWNER')&&m.role!=='owner'){
    const select=document.createElement('select');select.style.maxWidth='150px';['manager','staff'].forEach(role=>{const option=document.createElement('option');option.value=role;option.textContent=role[0].toUpperCase()+role.slice(1);select.appendChild(option);});select.value=m.role||'staff';select.onchange=async()=>{select.disabled=true;try{await teamApi({action:'set-role',uid:d.id,role:select.value});setMsg('teamMsg','Role updated. The member must sign in again.');}catch(e){setMsg('teamMsg',e.message);select.value=m.role||'staff';}finally{select.disabled=false;}};
    const remove=document.createElement('button');remove.className='danger';remove.textContent='Remove';remove.onclick=async()=>{if(!confirm('Remove '+(m.email||m.displayName||'this member')+' from this restaurant?'))return;remove.disabled=true;try{await teamApi({action:'remove',uid:d.id});setMsg('teamMsg','Team access removed.');}catch(e){setMsg('teamMsg',e.message);remove.disabled=false;}};row.append(select,remove);
   }root.appendChild(row);
  });
 },e=>{$('teamList').textContent='Team directory unavailable: '+e.message;});
}
const istOffset=330*60*1000,reportDayLength=24*60*60*1000;
const reportInr=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2});
let reportDay=null,reportOrders=null,reportPaid=null,reportOpen=null,reportActive=null,stopPaidInvoices=null,reportClock=null;
let orderReportTimer=null,orderReportRequest=null,reportStartAt=0,reportDirty=false;
function istDay(now=Date.now()){
 const local=new Date(now+istOffset);
 const start=Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate())-istOffset;
 return {start,end:start+reportDayLength};
}
let dailyReceipts=[],legacySales=null;
function tenderTotals(receipts,legacy){
 const amounts={cash:0,upi:0,card:0,other:0};
 function add(method,value){
  const k=String(method).toLowerCase();
  if(Number.isSafeInteger(value)&&value>=0)amounts[['cash','upi','card'].includes(k)?k:'other']+=value;
 }
 for(const r of receipts){
  if(r.payments?.length)for(const p of r.payments)add(p.method,p.amount);
  else add(r.paymentMethod,Math.round(r.total*100));
 }
 for(const p of legacy)add(p.method,p.amount);
 return amounts;
}
let drawer=null;
function drawerDifference(cash,inputs){
 const values=inputs.map(x=>x===''?0:Math.round(Number(x)*100));
 if(inputs[3]===''||values.some((x,i)=>!Number.isSafeInteger(x)||x<0||!/^\d*(?:\.\d{1,2})?$/.test(inputs[i])))return null;
 const expected=cash+values[0]+values[1]-values[2];
 return {expected,difference:values[3]-expected};
}
function cashCheck(date,cash){
 if(!drawer||drawer.date!==date){
  const node=document.createElement('article');node.className='card';
  node.innerHTML='<h3>Cash drawer check</h3><p>Enter today’s cash movements in rupees. Include all cash removed, even if recorded as an expense. This calculator does not save entries.</p><div class="grid"></div><p role="status"></p>';
  const fields=['Opening cash','Other cash added','Cash removed','Counted cash'].map(label=>{
   const l=document.createElement('label'),i=document.createElement('input');l.textContent=label;i.type='number';i.min='0';i.step='0.01';i.inputMode='decimal';l.append(i);node.querySelector('.grid').append(l);return i;
  });
  drawer={date,node,fields,cash};
  node.oninput=()=>{
   const result=drawerDifference(drawer.cash,fields.map(x=>x.value));
   node.lastElementChild.textContent=result?'Expected '+reportInr.format(result.expected/100)+' · '+(result.difference===0?'Balanced':(result.difference>0?'Over by ':'Short by ')+reportInr.format(Math.abs(result.difference)/100)):'Enter counted cash to compare with collected cash of '+reportInr.format(drawer.cash/100)+'.';
  };
 }
 drawer.cash=cash;drawer.node.oninput();return drawer.node;
}
function renderReports(){
 setMsg('shiftRequests',String(reportOpen??'—'));
 const date=reportDay&&new Date(reportDay.start+istOffset).toISOString().slice(0,10);
 const legacy=legacySales?.date===date?legacySales.rows:[];
 const prior=legacy.reduce((sum,p)=>sum+p.amount,0);
 const gross=reportPaid==null?null:(Math.round(reportPaid*100)+prior)/100;
 const tender=tenderTotals(dailyReceipts,legacy);
 setMsg('shiftPaid',gross==null?'—':reportInr.format(gross));
 setMsg('orderCount',String(reportOrders?.total??'—'));
 const root=$('reportsList');if(!root)return;
 const label=reportDay?new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeZone:'Asia/Kolkata'}).format(new Date(reportDay.start))+' (IST)':'Today (IST)';
 const values=[['Recorded table orders',reportOrders?.total],['Table orders placed today',reportOrders?.today],
  ['Pending from today',reportOrders?.pending],['Completed from today',reportOrders?.completed],
  ['Active QR tables',reportActive],['Outstanding service requests',reportOpen],
  ['Paid venue revenue today',gross===null?null:reportInr.format(gross)],
  ['Cash collected',gross===null?null:reportInr.format(tender.cash/100)],
  ['UPI collected',gross===null?null:reportInr.format(tender.upi/100)],
  ['Card collected',gross===null?null:reportInr.format(tender.card/100)],
  ['Other payments',gross===null?null:reportInr.format(tender.other/100)],
  ['Paid counter, delivery and takeaway tickets',gross===null?null:dailyReceipts.filter(i=>i.source==='counter').length+legacy.length],
  ['Earlier payments without invoices',legacySales?.date===date?reportInr.format(prior/100):null]];
 const note=document.createElement('p');note.className='muted';note.textContent=label+' · Collected amounts include settled table and counter sales. Earlier payments without invoices are included here only, outside invoice statements. A dash means the figure is not verified yet.';
 root.replaceChildren(note);
 for(const [key,value] of values){
  const row=document.createElement('div');row.className='ops-row';
  const title=document.createElement('strong');title.textContent=key;
  const result=document.createElement('b');result.textContent=String(value??'—');
  row.append(title,result);root.appendChild(row);
 }
 if(reportPaid!==null&&legacySales?.date===date)root.append(cashCheck(date,tender.cash));
 if(reportPaid!==null&&dailyReceipts.length){
  const current=workspaceGuard(),group=document.createElement('div'),heading=document.createElement('h3');
  heading.textContent='Paid receipts today';group.append(heading);
  for(const invoice of dailyReceipts){
   const card=document.createElement('article'),title=document.createElement('strong');
   title.textContent=invoice.invoiceNumber+' · '+(invoice.source==='counter'?invoice.tableId+' '+invoice.counterTicket.slice(0,8):'Table '+invoice.tableId)+' · '+String(invoice.paymentMethod||'').toUpperCase()+' · '+reportInr.format(invoice.total);
   card.append(title);window.addPaidReceiptActions?.(card,invoice,current);group.append(card);
  }
  root.append(group);
 }
}
function alignReportDay(){
 const day=istDay();if(reportDay?.start===day.start)return;
 if(stopPaidInvoices)stopPaidInvoices();
 reportDay=day;reportPaid=null;reportOrders=null;
 stopPaidInvoices=watchWorkspace(db.collection('invoices').where('restaurantId','==',restaurantId)
  .where('settledAt','>=',new Date(day.start)).where('settledAt','<',new Date(day.end)),snapshot=>{
  if(reportDay!==day)return;
  if(snapshot.metadata?.fromCache){reportPaid=null;renderReports();return;}
  let total=0;
  for(const doc of snapshot.docs){
   const row=doc.data();if(row.paymentStatus!=='paid'||row.currency!=='INR')continue;
   const paise=Math.round(row.total*100);
   if(!Number.isSafeInteger(paise)||row.total<0||paise/100!==row.total||!Number.isSafeInteger(total+paise)){
    reportPaid=null;renderReports();return;
   }
   total+=paise;
  }
  dailyReceipts=snapshot.docs.map(doc=>doc.data()).filter(i=>i.paymentStatus==='paid'&&i.currency==='INR')
   .sort((a,b)=>(b.settledAt?.toMillis?.()||0)-(a.settledAt?.toMillis?.()||0));
  reportPaid=total/100;renderReports();
 },()=>{if(reportDay===day){reportPaid=null;renderReports();}},{includeMetadataChanges:true});
 renderReports();
}
function queueOrderReport(){
 if(!restaurantId||!reportDay||document.hidden)return;
 reportDirty=true;
 if(orderReportTimer!==null||orderReportRequest)return;
 const current=workspaceGuard();
 orderReportTimer=setTimeout(()=>{
  orderReportTimer=null;if(current())void refreshOrderReport(current);
 },Math.max(120,3000-(Date.now()-reportStartAt)));
}
async function refreshOrderReport(current){
 if(!current()||document.hidden||orderReportRequest)return;
 const request=new AbortController(),day=reportDay, account=user;
 orderReportRequest=request;reportDirty=false;reportStartAt=Date.now();
 const timeout=setTimeout(()=>request.abort(),9000);
 try{
  const token=await account.getIdToken();if(!current()||request!==orderReportRequest)return;
  const res=await fetch('/api/orders',{method:'POST',signal:request.signal,cache:'no-store',headers:{
    'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify({action:'venue-report'})});
  if(!res.ok)throw Error();
  const data=await res.json();
  if(current()&&request===orderReportRequest&&reportDay===day){
   const valid=data?.dayStart===day.start&&['total','today','pending','completed'].every(key=>Number.isSafeInteger(data[key])&&data[key]>=0);
   reportOrders=valid?data:null;renderReports();
  }
 }catch{if(current()&&request===orderReportRequest&&reportDay===day){reportOrders=null;renderReports();}}
 finally{
  clearTimeout(timeout);
  if(request===orderReportRequest){orderReportRequest=null;if(current()&&reportDirty)queueOrderReport();}
 }
}
function resumeReports(){
 if(!restaurantId||!reportClock||document.hidden)return;
 alignReportDay();queueOrderReport();
}
document.addEventListener('visibilitychange',resumeReports);
window.addEventListener('online',resumeReports);
function listenReports(){
 alignReportDay();const current=workspaceGuard();
 reportClock=setInterval(()=>{if(current())resumeReports();},45000);
 queueOrderReport();renderReports();
}
function stopReports(){
 if(stopPaidInvoices)stopPaidInvoices();
 clearInterval(reportClock);clearTimeout(orderReportTimer);orderReportRequest?.abort();
 stopPaidInvoices=reportClock=orderReportTimer=orderReportRequest=null;reportStartAt=0;reportDirty=false;
 drawer=null;dailyReceipts=[];legacySales=null;reportDay=null;reportOrders=null;reportPaid=null;reportOpen=null;reportActive=null;
}

})();
