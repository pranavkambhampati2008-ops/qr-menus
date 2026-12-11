(function(){
"use strict";
const $=id=>document.getElementById(id),ADMIN_EMAIL="pranavkambhampati2008@gmail.com",ISSUER="TableReach Admin";
let auth,user,totpSecret,resolver,latestData,idleTimer,hardTimer,activityBound=false;
if(!window.FIREBASE_CONFIG){$("loginMsg").textContent="Firebase configuration is missing.";return;}
firebase.initializeApp(window.FIREBASE_CONFIG);auth=firebase.auth();
const provider=new firebase.auth.GoogleAuthProvider();
provider.setCustomParameters({prompt:"select_account"});
function show(id){["loginPanel","mfaPanel","challengePanel","dashboard"].forEach(x=>$(x).classList.toggle("hidden",x!==id));}
function msg(id,text){$(id).textContent=text||"";}
function isTotpUser(u){return u.multiFactor.enrolledFactors.some(x=>x.factorId==="totp");}
async function signIn(){
 msg("loginMsg","Opening Google sign-in…");
 try{await auth.setPersistence(firebase.auth.Auth.Persistence.SESSION);await auth.signInWithPopup(provider);}
 catch(e){
  if(e.code==="auth/multi-factor-auth-required"){
   resolver=e.resolver;show("challengePanel");msg("challengeMsg","Enter your authenticator code.");
  }else msg("loginMsg",e.message);
 }
}
$("googleSignIn").onclick=signIn;
auth.onAuthStateChanged(async u=>{
 user=u;
 if(!u){clearTimeout(idleTimer);clearTimeout(hardTimer);sessionStorage.removeItem("tr_admin_last_activity");show("loginPanel");$("signOut").classList.add("hidden");$("adminIdentity").textContent="Private control centre";return;}
 $("signOut").classList.remove("hidden");
 if((u.email||"").toLowerCase()!==ADMIN_EMAIL||!u.emailVerified){msg("loginMsg","This Google account is not the authorised administrator.");await auth.signOut();return;}
 $("adminIdentity").textContent=u.email;
 if(!isTotpUser(u)){await beginTotpEnrollment(u);return;}
 const tokenResult=await u.getIdTokenResult(true);
 if(tokenResult.claims.firebase?.sign_in_second_factor!=="totp"){await auth.signOut();show("loginPanel");msg("loginMsg","A fresh Google Authenticator verification is required. Sign in again.");return;}
 startSessionLimits(Number(tokenResult.claims.auth_time||0));
 try{await loadDashboard();}catch(e){show("loginPanel");msg("loginMsg",e.message);}
});
$("signOut").onclick=()=>{clearTimeout(idleTimer);clearTimeout(hardTimer);auth.signOut();};
async function beginTotpEnrollment(u){
 show("mfaPanel");msg("mfaMsg","Preparing your authenticator setup…");
 try{
  const session=await u.multiFactor.getSession();
  totpSecret=await firebase.auth.TotpMultiFactorGenerator.generateSecret(session);
  const url=totpSecret.generateQrCodeUrl(u.email,ISSUER);
  $("totpQr").innerHTML="";new QRCode($("totpQr"),{text:url,width:190,height:190});
  $("manualKey").textContent="Manual setup key: "+totpSecret.secretKey;
  msg("mfaMsg","Scan the QR in Google Authenticator. Then enter its current six-digit code.");
 }catch(e){msg("mfaMsg","Could not start authenticator setup: "+e.message);}
}
$("enrolTotp").onclick=async()=>{
 try{
  const code=$("totpCode").value.trim();if(!/^\d{6}$/.test(code))throw Error("Enter the six-digit code.");
  const assertion=firebase.auth.TotpMultiFactorGenerator.assertionForEnrollment(totpSecret,code);
  await user.multiFactor.enroll(assertion,"Google Authenticator");
  msg("mfaMsg","Authenticator enrolled. Sign in again so Firebase can verify the second factor.");
  await auth.signOut();show("loginPanel");msg("loginMsg","Authenticator setup is complete. Sign in again and enter your Google Authenticator code.");
 }catch(e){msg("mfaMsg",e.message);}
};
$("verifyTotp").onclick=async()=>{
 try{
  const code=$("challengeCode").value.trim();if(!/^\d{6}$/.test(code))throw Error("Enter the six-digit code.");
  const hint=resolver.hints.find(x=>x.factorId==="totp");if(!hint)throw Error("No enrolled authenticator was found.");
  const assertion=firebase.auth.TotpMultiFactorGenerator.assertionForSignIn(hint.uid,code);
  await resolver.resolveSignIn(assertion);resolver=null;
 }catch(e){msg("challengeMsg",e.message);}
};
function startSessionLimits(authTime){
 clearTimeout(idleTimer);clearTimeout(hardTimer);
 const now=Date.now(),last=Number(sessionStorage.getItem("tr_admin_last_activity")||0);
 const expire=()=>{sessionStorage.removeItem("tr_admin_last_activity");clearTimeout(idleTimer);clearTimeout(hardTimer);auth.signOut();};
 if(last&&now-last>30*60*1000){expire();return;}
 const resetIdle=()=>{sessionStorage.setItem("tr_admin_last_activity",String(Date.now()));clearTimeout(idleTimer);idleTimer=setTimeout(expire,30*60*1000);};
 if(!activityBound){["pointerdown","keydown","touchstart"].forEach(event=>window.addEventListener(event,resetIdle,{passive:true}));activityBound=true;}
 resetIdle();
 const remaining=8*60*60*1000-Math.max(0,Date.now()/1000-authTime)*1000;
 hardTimer=setTimeout(expire,Math.max(0,remaining));
}
;