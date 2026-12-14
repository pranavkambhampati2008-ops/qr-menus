"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {profilePatch,dishPatch,version}=require("../lib/admin-venue");
const base={name:" Hotel ",email:"BOOK@example.org"};
test("profile allowlist protects entitlement and owner",()=>{
  for(const key of ["ownerUid","status","subscriptionStatus","ownerVerifiedAt","role","publicProfile","__proto__"])
    assert.throws(()=>profilePatch({...base,[key]:"x"}));
});
test("preserve managed logo, trim contact fields and preserve untouched hours",()=>{
  const logoUrl="/api/orders?media=logo";
  const p=profilePatch({...base,logoUrl,address:" Lobby "},{publicProfile:{logoUrl,hours:"10–20"}});
  assert.equal(p.publicProfile.hours,"10–20");
  assert.equal(p.publicProfile.address,"Lobby");
  assert.equal(p.email,"book@example.org");
  assert.equal(p.publicProfile.logoUrl,logoUrl);
});
test("reject invalid media, email and long fields",()=>{
  for(const coverUrl of ["http://example.org","javascript:alert(1)","https://u:p@example.org","/relative"])
    assert.throws(()=>profilePatch({...base,coverUrl}));
  for(const email of ["","x@@a.com","a@b","bad email@example.org"])assert.throws(()=>profilePatch({...base,email}));
  assert.throws(()=>profilePatch({...base,address:"a".repeat(241)}));
});
test("menu prices, bounds and versions",()=>{
  const d={name:"Dosa",category:"Breakfast",available:true,price:100};
  assert.deepEqual(dishPatch({...d,ownerUid:"x"}),{...d,description:""});
  for(const price of [0,1.5,"100",-1,200001])assert.throws(()=>dishPatch({...d,price}));
  assert.notEqual(version({updateTime:{seconds:1,nanoseconds:1}}),version({updateTime:{seconds:1,nanoseconds:2}}));
});
