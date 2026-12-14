"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const test=require("node:test");
const base=path.resolve(__dirname,"..");
const source=fs.readFileSync(path.join(base,"restaurant-portal.js"),"utf8");
const html=fs.readFileSync(path.join(base,"restaurant-portal.html"),"utf8");
const next=()=>new Promise(resolve=>setImmediate(resolve));
async function fixture(){
 const nodes=new Map(),actors=new Map(),events=[];let listener,passwordUser,popupAction;
 function newElement(id=''){
  const css=new Set(['appView','logout','itemEditor','verifyPanel'].includes(id)?['hidden']:[]);
  const e={value:'',textContent:'',style:{},dataset:{},hidden:id==='googleLinkPanel',disabled:id==='loginGoogle',
   classList:{add:c=>css.add(c),remove:c=>css.delete(c),contains:c=>css.has(c),toggle(c,on){if(on)css.add(c);else css.delete(c);}},
   add(){},append(){},appendChild(){},prepend(){},after(){},before(){},setAttribute(){},insertBefore(){},insertAdjacentElement(){},replaceChildren(){},
   querySelector:s=>nodes.get(s.slice(1)),querySelectorAll:()=>[],remove(){if(id)nodes.delete(id);},addEventListener(){}};
  Object.defineProperty(e,'id',{get:()=>id,set:value=>{id=value;nodes.set(id,e);}});
  Object.defineProperty(e,'innerHTML',{set:value=>{for(const match of value.matchAll(/\bid="([^"]+)"/g))if(!nodes.has(match[1]))newElement(match[1]);}});
  if(id)nodes.set(id,e);return e;
 }
 for(const match of html.matchAll(/\bid="([^"]+)"/g))newElement(match[1]);
 function emit(account){auth.currentUser=account;listener(account);}
 const auth={currentUser:null,setPersistence:async mode=>events.push(mode),onAuthStateChanged(cb){events.push('observer');listener=cb;cb(auth.currentUser);},
  async signInWithPopup(provider){events.push(['popup',provider.options]);return popupAction();},
  async signInWithEmailAndPassword(){events.push('password');emit(passwordUser);},async signOut(){emit(null);},
  async createUserWithEmailAndPassword(){events.push('create');throw Error('Unexpected owner enrolment');}};
 const snapshot=data=>({exists:Boolean(data),data:()=>data});
 function ref(p){return {doc:n=>ref(p+'/'+n),collection:n=>ref(p+'/'+n),where:()=>ref(p),orderBy:()=>ref(p),limit:()=>ref(p),onSnapshot:()=>()=>{},
  get:async()=>{events.push(['read',p]);const [collection,id,child,uid]=p.split('/');const actor=actors.get(auth.currentUser?.uid);if(!actor?.tenant)return snapshot(null);
   if(collection==='userProfiles'&&id===auth.currentUser.uid)return snapshot({restaurantId:actor.tenant});
   if(collection==='restaurants'&&id===actor.tenant&&child==='members'&&uid===auth.currentUser.uid)return snapshot({role:actor.role});
   if(collection==='restaurants'&&id===actor.tenant)return snapshot({name:id,status:'active'});
   return snapshot(null);
  }};}
 class GoogleAuthProvider{setCustomParameters(x){this.options=x;}static credentialFromError(error){return error.credential;}}
 const authFn=()=>auth;Object.assign(authFn,{Auth:{Persistence:{LOCAL:'LOCAL',SESSION:'SESSION'}},GoogleAuthProvider});
 const firestore=()=>({collection:ref});firestore.FieldValue={serverTimestamp:()=>0};firestore.FieldPath={documentId:()=>"id"};
 vm.runInNewContext(source,{document:{addEventListener(){},getElementById:id=>nodes.get(id),createElement:()=>newElement(),head:newElement(),querySelectorAll:()=>[]},
  firebase:{initializeApp(){},auth:authFn,firestore},window:{addEventListener(){},removeEventListener(){},TableReachRecordHistory:{pager:()=>({reset(){},async more(){},dispose(){}})},FIREBASE_CONFIG:{apiKey:'fixture'}},fetch:async()=>({ok:true,json:async()=>({plans:[]})}),
  location:{origin:'http://localhost',replace:x=>events.push(['location',x])},Option:function(){},AbortController,setTimeout,clearTimeout,setInterval:()=>1,clearInterval(){},console});
 await next();
 const user=(uid,email,tenant,role,provider)=>{const account={uid,email,emailVerified:true,providerData:[{providerId:provider}],
  async linkWithCredential(){events.push(['linked',uid]);this.providerData.push({providerId:'google.com'});return {user:this};}};
  actors.set(uid,{tenant,role});return account;};
 return {events,user,emit,n:id=>nodes.get(id),setPassword:u=>{passwordUser=u;nodes.get('loginEmail').value=u.email;nodes.get('loginPassword').value='fixture';},setPopup:f=>popupAction=f};
}
for(const method of ['password','google.com']){
 test('a saved unlinked account can switch to the restaurant via '+method,async()=>{
  const f=await fixture();
  f.emit(f.user('saved','old@example.test',null,null,'google.com'));await next();
  assert.equal(f.n('loginGoogle').disabled,false);
  assert.match(f.n('loginGoogle').textContent,/another Google/);
  const owner=f.user('real','owner@example.test','Original Dining','owner',method);
  if(method==='password'){
   f.setPassword(owner);await f.n('login').onclick();assert(f.events.includes('password'));
  }else{
   f.setPopup(()=>f.emit(owner));await f.n('loginGoogle').onclick();
  }
  await next();
  assert.equal(f.n('welcome').textContent,'Original Dining',f.n('authMsg').textContent);
  assert.equal(f.n('accountRole').textContent,'OWNER');
  assert(!f.events.includes('create'));
 });
}
test('admin uses a separate Firebase session from restaurant management',()=>{
 const admin=fs.readFileSync(path.join(base,'admin.js'),'utf8');
 assert.match(admin,/firebase\.initializeApp\(window\.FIREBASE_CONFIG, "platform-admin"\)/);
 assert.match(admin,/auth = adminApp\.auth\(\)/);
 assert.match(source,/firebase\.initializeApp\(window\.FIREBASE_CONFIG\)/);
});
const collision={code:'auth/account-exists-with-different-credential',email:'owner@example.test',credential:{providerId:'google.com',signInMethod:'google.com'}};
test('Google signs in an existing manager through the same UID workspace and persistence',async()=>{
 const f=await fixture();const manager=f.user('manager-google','mgr@example.test','Verified Dining','manager','google.com');
 f.setPopup(()=>{f.emit(manager);return {user:manager};});await f.n('loginGoogle').onclick();await next();
 assert.deepEqual(f.events.slice(0,2),['LOCAL','observer']);assert.equal(f.n('welcome').textContent,'Verified Dining',f.n('authMsg').textContent);
 assert.equal(f.n('accountRole').textContent,'MANAGER');assert.equal(f.n('appView').classList.contains('hidden'),false);
 assert(f.events.some(x=>x[1]==='userProfiles/manager-google'));assert(!f.events.includes('create'));
});
test('an uninvited Google identity opens no tenant and cannot enrol through existing password signup',async()=>{
 const f=await fixture();const stranger=f.user('unknown-google','owner@example.test',null,null,'google.com');
 f.setPopup(()=>{f.emit(stranger);return {user:stranger};});await f.n('loginGoogle').onclick();await next();
 assert.equal(f.n('appView').classList.contains('hidden'),true);assert.match(f.n('authMsg').textContent,/no linked restaurant workspace/);
 await f.n('signup').onclick();assert.match(f.n('authMsg').textContent,/Sign out to create/);
 assert.deepEqual(f.events.filter(x=>x[0]==='read').map(x=>x[1]),['userProfiles/unknown-google']);assert(!f.events.includes('create'));
});
test('password collision recovers only into the same verified account with an extra explicit choice',async()=>{
 const f=await fixture();const owner=f.user('existing-owner','owner@example.test','Existing Tenant','owner','password');
 f.setPopup(async()=>{throw collision;});await f.n('loginGoogle').onclick();assert.match(f.n('authMsg').textContent,/original password/);
 f.setPassword(owner);await f.n('login').onclick();await next();assert.equal(f.n('googleLinkPanel').hidden,false,f.n('authMsg').textContent);
 assert(!f.events.some(x=>x[0]==='linked'));await f.n('linkGoogle').onclick();
 assert(f.events.some(x=>x[0]==='linked'&&x[1]==='existing-owner'));assert.match(f.n('googleLinkStatus').textContent,/password still works/);
 await f.n('logout').onclick();assert.equal(f.n('googleLinkPanel').hidden,true);assert.equal(f.n('loginGoogle').disabled,false);
});
test('collision credential cannot connect to another tenant account and a blocked popup preserves password fallback',async()=>{
 const f=await fixture();const other=f.user('owner-b','other@example.test','Tenant B','owner','password');
 f.setPopup(async()=>{throw collision;});await f.n('loginGoogle').onclick();f.setPassword(other);
 await f.n('login').onclick();await next();assert.equal(f.n('googleLinkPanel').hidden,true);await f.n('linkGoogle').onclick();
 assert(!f.events.some(x=>x[0]==='linked'));await f.n('logout').onclick();
 f.setPopup(async()=>{throw {code:'auth/popup-blocked'};});await f.n('loginGoogle').onclick();assert.match(f.n('authMsg').textContent,/blocked/);
 assert.equal(f.n('login').disabled,false);
});
