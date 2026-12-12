"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {greeting,localClock,nextDate}=require("../greeting-clock");
const {findFestival,normalizedEvent,validDate,venueTimezone,stateKey}=require("../lib/festival-calendar");

test("venue greeting changes at lunch, evening and local midnight, not UTC midnight",()=>{
  const now=iso=>Date.parse(iso);
  const tz="Asia/Kolkata", preset={timezone:tz,messages:{"2026-12-13":"A local celebration."}};
  assert.equal(greeting(preset,now("2026-12-12T06:29:59Z")),"Good morning! Welcome.");
  assert.equal(greeting(preset,now("2026-12-12T06:30:00Z")),"Good afternoon! Welcome.");
  assert.equal(greeting(preset,now("2026-12-12T11:30:00Z")),"Good evening! Welcome.");
  assert.equal(greeting(preset,now("2026-12-12T18:29:59Z")),"Good evening! Welcome.");
  assert.equal(greeting(preset,now("2026-12-12T18:30:00Z")),"A local celebration.");
  assert.equal(localClock("America/Los_Angeles",now("2026-12-12T18:30:00Z")).date,"2026-12-12");
  assert.equal(greeting(null,now("2026-12-12T18:30:00Z")),"");
  assert.equal(nextDate("2026-12-31"),"2027-01-01");
  assert.equal(venueTimezone({timezone:"invalid"},{timezone:"Europe/London"}),"Europe/London");
  assert.equal(venueTimezone({timezone:"Asia/Tokyo"},{timezone:"Asia/Kolkata"}),"Asia/Tokyo");
});

test("festival validation rejects impossible dates, unscoped geography and excessive fields",()=>{
  const input={id:randomUUID(),date:"2028-02-29",scope:"region",stateCodes:["TS","TG","Kerala"],regions:[" Coastal   Town "],
    name:"Fixture",message:"Fixture welcome",status:"unused",priority:4,active:true};
  const saved=normalizedEvent(input);
  assert.deepEqual(saved.stateCodes,["TS","KL"]);
  assert.deepEqual(saved.regions,["coastal town"]);
  assert.equal(stateKey("TELANGANA"),"TS");
  assert.equal(stateKey("Not a state"),"");
  assert.equal(validDate("2027-02-29"),false);
  for(const fields of [{date:"2027-02-29"},{stateCodes:[]},{stateCodes:["unlisted"]},{priority:101},
    {regions:Array(21).fill("region")},{scope:["national"]},{message:"line\nbreak"},{id:"------------------"}]){
    assert.throws(()=>normalizedEvent({...input,...fields}),{status:400});
  }
});

test("restaurant, city, region, state and national form deterministic location precedence",()=>{
  const date="2026-12-13",venue={id:"r1",state:"TS",region:"central",locality:"hyderabad"};
  const row=(scope,options)=>({scope,id:randomUUID(),date,priority:0,active:true,message:scope,...options});
  const entries=[row("national",{priority:100}),row("state",{stateCodes:["TS","GA"]}),
    row("region",{stateCodes:["TS"],regions:["central"]}),row("local",{stateCodes:["TS"],localities:["hyderabad"]}),
    row("restaurant",{restaurantIds:["r1"]}),row("restaurant",{priority:100,active:false,restaurantIds:["r1"]})];
  const select=(location,list=entries)=>findFestival(date,list,[],location);
  assert.equal(select(venue),"restaurant");assert.equal(select(venue,entries.toReversed()),"restaurant");
  assert.equal(select({...venue,id:"r2"}),"local");
  assert.equal(select({...venue,id:"r2",locality:"another city"}),"region");
  assert.equal(select({...venue,id:"r2",state:"GA"}),"state");
  assert.equal(select({...venue,id:"r2",state:"AP"}),"national");
  assert.equal(select({...venue,id:"r2",state:"",region:""}),"national");
  assert.equal(select(venue,[]),undefined);
  const contenders=[row("region",{id:"b",stateCodes:["TS"],regions:["central"],priority:13,message:"second"}),
    row("region",{id:"a",stateCodes:["TS"],regions:["central"],priority:13,message:"first"}),
    row("region",{id:"c",stateCodes:["TS"],regions:["central"],priority:12,message:"lower priority"})];
  assert.equal(select(venue,contenders),"first");assert.equal(select(venue,contenders.toReversed()),"first");
  assert.equal(findFestival(date,[],[{date,scope:"region",region:"Central",name:"Custom",message:"Legacy welcome."}],venue),"Legacy welcome.");
});
