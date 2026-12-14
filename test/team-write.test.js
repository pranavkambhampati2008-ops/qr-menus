"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
test("team changes validate the owner, account and restaurant again before saving",async t=>{
 const documents=new Map([
  ["restaurants/a",{status:"active",subscriptionStatus:"active"}],
  ["restaurants/a/members/owner",{role:"owner"}],
  ["restaurants/a/members/person",{role:"staff"}],
  ["userProfiles/owner",{restaurantId:"a"}],["userProfiles/person",{restaurantId:"b"}]
 ]);
 const actor={uid:"owner",auth_time:10};
 let target={},claims=null,reset=false;
 const doc=path=>({path,collection:key=>({doc:id=>doc(path+"/"+key+"/"+id)}),
  get:async()=>({exists:documents.has(path),data:()=>documents.get(path)})});
 const db={doc,runTransaction:async cb=>{
  if(reset)documents.set("restaurants/a/members/owner",{role:"owner",reauthAfterSeconds:11});
  return cb({get:r=>r.get(),update:(r,data)=>documents.set(r.path,{...documents.get(r.path),...data}),delete:r=>documents.delete(r.path)});
 }};
 const adapter=require.resolve("../lib/firebase-admin"),prior=require.cache[adapter];
 require.cache[adapter]={exports:{getApps:()=>[1],getFirestore:()=>db,FieldValue:{serverTimestamp:()=>1},
  getAuth:()=>({verifyIdToken:async()=>actor,getUser:async()=>target,setCustomUserClaims:async(uid,data)=>{claims=data}})}};
 t.after(()=>{if(prior)require.cache[adapter]=prior;else delete require.cache[adapter]});
 const handler=require("../api/team");
 async function invoke(action="set-role"){
  const res={status(n){this.code=n;return this},setHeader(){},end(){}};
  await handler({method:"POST",headers:{authorization:"Bearer fixture"},body:{action,uid:"person",role:"manager"}},res);
  return res.code;
 }
 assert.equal(await invoke(),409);
 documents.set("userProfiles/person",{restaurantId:"a"});
 target={customClaims:{restaurantId:"b"}};
 assert.equal(await invoke(),409);
 target={};reset=true;
 assert.equal(await invoke(),403);
 assert.equal(claims,null);
 assert.equal(documents.get("restaurants/a/members/person").role,"staff");
 reset=false;actor.auth_time=12;
 assert.equal(await invoke(),200);
 assert.equal(claims.restaurantId,"a");
 assert.equal(documents.get("restaurants/a/members/person").role,"manager");
 assert(Number.isSafeInteger(documents.get("restaurants/a/members/person").reauthAfterSeconds));
 target={customClaims:claims};
 assert.equal(await invoke("remove"),200);
 assert(!documents.has("restaurants/a/members/person"));
 assert(!documents.has("userProfiles/person"));
 assert.deepEqual(claims,{});
});
