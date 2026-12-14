"use strict";
// Exercise the real handler and session verifier without a network or credentials.
// Firestore transactions, concurrency and rule enforcement still need the emulator.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {ADMIN_EMAIL}=require("../lib/admin-auth");
const {buildSession}=require("../lib/admin-unlock-session");
test("admin write requires verified identity, matching session and current revision",async t=>{
 const id={uid:"fixture",email:ADMIN_EMAIL,email_verified:true,auth_time:1701000000,firebase:{sign_in_provider:"google.com"}};
 const key="x".repeat(43),documents=new Map([
  ["adminUnlockSessions/fixture",buildSession(id,key,Date.now())],
  ["restaurants/venue",{name:"Before",ownerUid:"owner",status:"pending",email:"contact@example.org"}]
 ]);
 const db={
  collection:path=>({doc:(name="auto")=>({path:path+"/"+name})}),
  async runTransaction(callback){
   const writes=[];
   const result=await callback({
    get:async ref=>({exists:documents.has(ref.path),data:()=>documents.get(ref.path),updateTime:{seconds:11,nanoseconds:85}}),
    update:(ref,data)=>writes.push([ref.path,{...documents.get(ref.path),...data}]),
    create:(ref,data)=>writes.push([ref.path,data])
   });
   for(const [path,value]of writes)documents.set(path,value);
   return result;
  }
 };
 let identity=id;
 const adapter=require.resolve("../lib/firebase-admin");
 const prior=require.cache[adapter];
 require.cache[adapter]={exports:{getApps:()=>[{}],getFirestore:()=>db,FieldValue:{serverTimestamp:()=>1},
  getAuth:()=>({verifyIdToken:async(token,revocation)=>{assert.equal(revocation,true);return identity;}})}};
 t.after(()=>{if(prior)require.cache[adapter]=prior;else delete require.cache[adapter]});
 const handler=require("../api/admin");
 const payload={action:"edit-restaurant",restaurantId:"venue",version:"11.85",fields:{name:"After",email:"contact@example.org",hours:"10 to 6"}};
 async function invoke(body=payload,session=key,bearer="Bearer fixture"){
  const res={status(code){this.code=code;return this},setHeader(){},end(data){this.body=JSON.parse(data)}};
  await handler({method:"POST",headers:{authorization:bearer,"x-admin-session":session},body},res);
  return res.code;
 }
 assert.equal(await invoke(payload,key,""),401);
 identity={...id,email:"manager@example.org"};
 assert.equal(await invoke(),403);
 identity={...id,uid:"other"};
 assert.equal(await invoke(),401);
 identity=id;
 assert.equal(await invoke(payload,""),401);
 assert.equal(await invoke({...payload,version:"11.84"}),409);
 assert.equal(await invoke({...payload,fields:{...payload.fields,ownerUid:"changed"}}),400);
 assert.equal(documents.get("restaurants/venue").name,"Before");
 assert.equal(await invoke(),200);
 const saved=documents.get("restaurants/venue");
 assert.equal(saved.name,"After");
 assert.equal(saved.publicProfile.hours,"10 to 6");
 assert.equal(saved.ownerUid,"owner");
 assert.equal(saved.status,"pending");
 assert.equal(documents.get("adminActivityLogs/auto").action,"restaurant-updated");
});
