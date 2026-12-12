"use strict";
const admin=require("./firebase-admin");
const {localClock,nextDate,defaults}=require("../greeting-clock");
const MAX_PER_DATE=36;
const calendar="festivalCalendar";
const ranks={national:1,state:2,region:3,local:4,restaurant:5};
const unsafe=/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
const validId=value=>typeof value==="string"&&/^[a-zA-Z0-9_-]{1,100}$/.test(value);
const eventId=value=>typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const text=(value,max)=>typeof value==="string"&&!unsafe.test(value)?value.trim().slice(0,max):"";
const key=value=>text(value,80).normalize("NFKC").toLowerCase().replace(/\s+/g," ");
const codes=[
 ["AN","Andaman and Nicobar Islands"],["AP","Andhra Pradesh"],["AR","Arunachal Pradesh"],["AS","Assam"],["BR","Bihar"],
 ["CH","Chandigarh"],["CG","Chhattisgarh","CT"],["DH","Dadra and Nagar Haveli and Daman and Diu","DN","DD"],["DL","Delhi","New Delhi"],
 ["GA","Goa"],["GJ","Gujarat"],["HR","Haryana"],["HP","Himachal Pradesh"],["JK","Jammu and Kashmir"],["JH","Jharkhand"],
 ["KA","Karnataka"],["KL","Kerala"],["LA","Ladakh"],["LD","Lakshadweep"],["MP","Madhya Pradesh"],["MH","Maharashtra"],
 ["MN","Manipur"],["ML","Meghalaya"],["MZ","Mizoram"],["NL","Nagaland"],["OD","Odisha","OR","Orissa"],["PY","Puducherry","Pondicherry"],
 ["PB","Punjab"],["RJ","Rajasthan"],["SK","Sikkim"],["TN","Tamil Nadu"],["TS","Telangana","TG"],["TR","Tripura"],
 ["UP","Uttar Pradesh"],["UK","Uttarakhand","UT","Uttaranchal"],["WB","West Bengal"]
];
const states=new Map(codes.flatMap(([code,...entries])=>[code,...entries].map(x=>[key(x),code])));
const stateKey=value=>states.get(key(value))||"";
const validDate=value=>{
  if(typeof value!=="string"||!/^20\d{2}-\d{2}-\d{2}$/.test(value))return false;
  const date=new Date(value+"T00:00:00Z");
  return Number.isFinite(date.valueOf())&&date.toISOString().slice(0,10)===value;
};
function error(status,message){return Object.assign(new Error(message),{status});}
function strictText(value,max,label,optional=false){
  if(typeof value!=="string"||unsafe.test(value)||value.trim().length>max||(!optional&&!value.trim())){
    throw error(400,label+" must "+(optional?"contain at most ":"contain 1–")+max+" characters without line breaks.");
  }
  return value.trim();
}
function scopeList(values,normalize,label){
  if(!Array.isArray(values)||values.length<1||values.length>20)throw error(400,"Enter 1–20 "+label+".");
  const list=values.map(normalize);
  if(list.some(x=>!x))throw error(400,"Check the "+label+" in this festival entry.");
  return Array.from(new Set(list));
}
function normalizedEvent(body){
  const {id,date,scope,active,priority}=body;
  if(!eventId(id)||!validDate(date)||typeof scope!=="string"||!Object.hasOwn(ranks,scope)||typeof active!=="boolean"||
    !Number.isInteger(priority)||priority<0||priority>100){
    throw error(400,"Use a real calendar date, a valid scope and a priority from 0 to 100.");
  }
  const entry={id,date,scope,active,priority,name:strictText(body.name,80,"Name"),
    message:strictText(body.message,160,"Greeting"), source:strictText(body.source??"",200,"Date source",true)};
  if(scope==="restaurant") {
    entry.restaurantIds=scopeList(body.restaurantIds,x=>validId(x)?x:"","restaurant IDs");
  }else if(scope!=="national"){
    entry.stateCodes=scopeList(body.stateCodes,stateKey,"Indian state or UT codes");
    if(scope==="region")entry.regions=scopeList(body.regions,x=>key(strictText(x,80,"Region")),"regions");
    if(scope==="local")entry.localities=scopeList(body.localities,x=>key(strictText(x,80,"City or locality")),"cities or localities");
  }
  return entry;
}
const items=snap=>snap.data()?.entries||{};
async function listFestivals(db,date){
  if(!validDate(date))throw error(400,"Select a valid calendar date.");
  return Object.values(items(await db.collection(calendar).doc(date).get()))
    .sort((a,b)=>b.priority-a.priority||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
}
async function saveFestival(db,body,token){
  const record=normalizedEvent(body);
  const expected=body.version;
  if(!Number.isSafeInteger(expected)||expected<0||(expected>0?!validDate(body.previousDate):!!body.previousDate)){
    throw error(400,"Reload the festival before editing it.");
  }
  const col=db.collection(calendar), dest=col.doc(record.date), prior=expected?col.doc(body.previousDate):dest;
  const log=db.collection("adminActivityLogs").doc();
  return db.runTransaction(async tx=>{
    const refs=[prior,...(prior.path===dest.path?[]:[dest]),...(record.restaurantIds||[]).map(r=>db.collection("restaurants").doc(r))];
    const [previousSnap,...extra]=await tx.getAll(...refs);
    const destSnap=prior.path===dest.path?previousSnap:extra.shift();
    if(extra.some(s=>!s.exists||s.data().status==="archived"))throw error(400,"A selected restaurant does not exist or is archived.");
    const previous={...items(previousSnap)}, target=destSnap===previousSnap?previous:{...items(destSnap)};
    const old=previous[record.id];
    if((old?.version||0)!==expected||(expected>0&&!old)||(target!==previous&&target[record.id])){
      throw error(409,"This festival changed after you opened it. Reload the date and try again.");
    }
    if(!target[record.id]&&Object.keys(target).length>=MAX_PER_DATE)throw error(409,"This date already has "+MAX_PER_DATE+" festival entries.");
    if(previous!==target){
      delete previous[record.id];
      tx.set(prior,{entries:previous});
    }
    const saved={...record,version:expected+1};
    target[record.id]=saved;
    tx.set(dest,{entries:target});
    tx.create(log,{action:old?"festival-updated":"festival-added",festivalId:record.id,date:record.date,
      active:record.active,adminEmail:token.email,createdAt:admin.FieldValue.serverTimestamp()});
    return saved;
  });
}
function venueTimezone(r,cfg){
  for(const zone of [r?.timezone,cfg?.timezone,"Asia/Kolkata"]){
    if(typeof zone!=="string"||!zone||zone.length>80)continue;
    try{localClock(zone);return zone;}catch{ /* preserve valid legacy fallback */ }
  }
}
function matchPlatform(entry,location){
  if(entry?.active!==true)return false;
  if(entry.scope==="restaurant")return entry.restaurantIds?.includes(location.id);
  if(entry.scope==="national")return true;
  if(!location.state||!entry.stateCodes?.includes(location.state))return false;
  if(entry.scope==="state")return true;
  if(entry.scope==="region")return !!location.region&&entry.regions?.includes(location.region);
  return entry.scope==="local"&&!!location.locality&&entry.localities?.includes(location.locality);
}
function findFestival(date,platform,legacy,location){
  const choices=[];
  for(const entry of platform){
    if(entry?.date!==date||!Object.hasOwn(ranks,entry.scope)||!matchPlatform(entry,location))continue;
    const copy=text(entry.message,160);
    if(copy)choices.push({copy,rank:ranks[entry.scope],priority:entry.priority,platform:1,key:entry.id});
  }
  // Legacy entries are already stored with a single property. Keep their scope and location filter;
  // a formerly visible regional greeting only ever reaches that property's own table.
  for(const entry of Array.isArray(legacy)?legacy.slice(0,100):[]){
    if(entry?.date!==date||entry.active===false)continue;
    const fits=entry.scope==="national"||(entry.scope==="state"&&!!location.state&&stateKey(entry.stateCode)===location.state)||
      (entry.scope==="region"&&!!location.region&&key(entry.region)===location.region);
    const copy=text(entry.message,160), name=text(entry.name,80);
    if(fits&&name&&copy)choices.push({copy,rank:ranks[entry.scope],priority:0,platform:0,key:name+"|"+copy});
  }
  return choices.sort((a,b)=>b.rank-a.rank||b.priority-a.priority||b.platform-a.platform||
    (a.key===b.key?0:a.key<b.key?-1:1))[0]?.copy;
}
async function guestGreeting(db,venueRef,venue,now=Date.now()){
  const cfg=(await venueRef.collection("greetingSettings").doc("public").get()).data()||{};
  if(cfg.enabled===false)return null;
  const timezone=venueTimezone(venue,cfg),today=localClock(timezone,now).date,tomorrow=nextDate(today);
  const location={id:venueRef.id,state:stateKey(venue.state)||stateKey(cfg.stateCode),
    region:key(venue.region)||key(cfg.region),locality:key(venue.city)};
  const messages={},col=db.collection(calendar);
  let slots=[];
  try {slots=await db.getAll(col.doc(today),col.doc(tomorrow));}
  catch {console.warn("festival_calendar_unavailable");}
  for(const [i,date] of [today,tomorrow].entries()){
    const copy=findFestival(date,slots[i]?Object.values(items(slots[i])):[],cfg.festivals,location);
    if(copy)messages[date]=copy;
  }
  const timeMessages=Object.fromEntries(Object.keys(defaults).map(slot=>[slot,text(cfg.timeMessages?.[slot],160)||defaults[slot]]));
  return {timezone,timeMessages,messages};
}
module.exports={listFestivals,saveFestival,guestGreeting,findFestival,normalizedEvent,validDate,venueTimezone,stateKey};
