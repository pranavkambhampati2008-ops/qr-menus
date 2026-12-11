(function(){
"use strict";
const $=id=>document.getElementById(id),ADMIN_EMAIL="pranavkambhampati2008@gmail.com",ISSUER="TableReach Admin";
let auth,user,totpSecret,resolver,latestData,idleTimer,hardTimer;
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
 if(!u){show("loginPanel");$("signOut").classList.add("hidden");$("adminIdentity").textContent="Private control centre";return;}
 $("signOut").classList.remove("hidden");
 if((u.email||"").toLowerCase()!==ADMIN_EMAIL||!u.emailVerified){msg("loginMsg","This Google account is not the authorised administrator.");await auth.signOut();return;}
 $("adminIdentity").textContent=u.email;
 if(!isTotpUser(u)){await beginTotpEnrollment(u);return;}
 const tokenResult=await u.getIdTokenResult(true);
 if(tokenResult.claims.firebase?.sign_in_second_factor!=="totp"){await auth.signOut();show("loginPanel");msg("loginMsg","A fresh Google Authenticator verification is required. Sign in again.");return;}
 startSessionLimits();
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
function startSessionLimits(){
 clearTimeout(idleTimer);clearTimeout(hardTimer);
 const expire=()=>auth.signOut();
 const resetIdle=()=>{clearTimeout(idleTimer);idleTimer=setTimeout(expire,30*60*1000);};
 ["pointerdown","keydown","touchstart"].forEach(event=>window.addEventListener(event,resetIdle,{passive:true}));
 resetIdle();hardTimer=setTimeout(expire,8*60*60*1000);
}
async function api(method="GET",body){
 const token=await auth.currentUser.getIdToken();
 const response=await fetch("/api/admin",{method,headers:{"Authorization":"Bearer "+token,"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined,cache:"no-store"});
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw Error(data.error||"Admin request failed.");
 return data;
}
function date(value){if(!value)return "—";const d=value.seconds?new Date(value.seconds*1000):new Date(value);return Number.isNaN(d.getTime())?"—":d.toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"});}
function money(n){return "₹"+Number(n||0).toLocaleString("en-IN",{maximumFractionDigits:2});}
function badge(status){const span=document.createElement("span");span.className="badge "+String(status).toLowerCase();span.textContent=status||"unknown";return span;}
function cell(row,value){const td=document.createElement("td");if(value instanceof Node)td.append(value);else td.textContent=value??"—";row.append(td);return td;}
async function loadDashboard(){
 show("dashboard");msg("restaurantMsg","Loading platform data…");
 latestData=await api();renderStats(latestData.stats);renderRestaurants();renderSubscriptions();renderOrders();msg("restaurantMsg","");
}
function renderStats(s){
 const items=[["Restaurants",s.total],["Active",s.active],["Pending approval",s.pending],["Rejected",s.rejected],["Suspended",s.suspended],["Paid subscriptions",s.paidSubscriptions],["Active QR codes",s.totalQrCodes],["Orders (recent 100)",s.totalOrders],["Estimated MRR",money(s.mrr)],["Recorded invoice revenue",money(s.recordedRevenueRupees)]];
 $("stats").innerHTML="";items.forEach(([label,value])=>{const box=document.createElement("div");box.className="stat";const b=document.createElement("b");b.textContent=value??0;const span=document.createElement("span");span.textContent=label;box.append(b,span);$("stats").append(box);});
}
function renderRestaurants(){
 const q=$("search").value.trim().toLowerCase(),rows=latestData.restaurants.filter(r=>[r.name,r.city,r.state,r.email,r.contactName,r.status].join(" ").toLowerCase().includes(q));
 $("restaurantRows").innerHTML="";
 rows.forEach(r=>{
  const tr=document.createElement("tr"),location=[r.city,r.state].filter(Boolean).join(", ");
  cell(tr,r.name+"\n"+r.id);cell(tr,location);cell(tr,(r.contactName||"")+"\n"+r.email+"\n"+r.phone);cell(tr,badge(r.status));cell(tr,r.subscriptionStatus+(r.planId?" · "+r.planId:""));cell(tr,date(r.createdAt));
  const td=cell(tr,""),actions=document.createElement("div");actions.className="actions";
  const add=(label,action,cls)=>{const b=document.createElement("button");b.textContent=label;if(cls)b.className=cls;b.onclick=()=>performAction(r,action);actions.append(b);};
  if(r.status==="pending"){add("Approve","approve","good");add("Reject","reject","danger");}
  if(r.status==="active")add("Suspend","suspend","danger");
  if(["paused","suspended"].includes(r.status))add("Reactivate","reactivate","good");
  td.append(actions);$("restaurantRows").append(tr);
 });
 if(!rows.length){const tr=document.createElement("tr");cell(tr,"No matching restaurants.");$("restaurantRows").append(tr);}
}
async function performAction(r,action){
 let reason="";
 if(["reject","suspend"].includes(action)){reason=prompt("Enter the reason for "+action+"ing "+r.name+":");if(reason===null)return;if(reason.trim().length<3){alert("A reason of at least 3 characters is required.");return;}}
 if(!confirm("Confirm "+action+" for "+r.name+"?"))return;
 try{await api("POST",{action,restaurantId:r.id,reason});await loadDashboard();}
 catch(e){msg("restaurantMsg",e.message);}
}
function renderSubscriptions(){
 $("subscriptionRows").innerHTML="";
 latestData.subscriptions.forEach(s=>{const tr=document.createElement("tr");cell(tr,s.id);cell(tr,s.planName||s.planId||"—");cell(tr,badge(s.status));cell(tr,date(s.currentPeriodEnd));$("subscriptionRows").append(tr);});
 if(!latestData.subscriptions.length){const tr=document.createElement("tr");cell(tr,"No subscription records yet.");$("subscriptionRows").append(tr);}
}
function renderOrders(){
 $("orderRows").innerHTML="";
 latestData.recentOrders.forEach(o=>{const tr=document.createElement("tr");cell(tr,o.id);cell(tr,o.restaurantName);cell(tr,money(o.total));cell(tr,badge(o.status));cell(tr,date(o.createdAt));$("orderRows").append(tr);});
 if(!latestData.recentOrders.length){const tr=document.createElement("tr");cell(tr,"No orders recorded yet.");$("orderRows").append(tr);}
}
$("search").addEventListener("input",()=>latestData&&renderRestaurants());
$("refresh").onclick=async()=>{try{await loadDashboard();}catch(e){msg("restaurantMsg",e.message);}};
if("serviceWorker" in navigator){navigator.serviceWorker.register("/admin-sw.js").catch(()=>{});}
})();