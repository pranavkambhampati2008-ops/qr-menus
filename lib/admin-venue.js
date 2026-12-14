"use strict";
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status})};
const limits={name:120,email:254,phone:60,contactName:120,city:120,state:120,propertyType:60,
  address:240,hours:160,description:360,logoUrl:1024,coverUrl:1024};
const publicKeys=["address","hours","description","logoUrl"];
function profilePatch(fields,current={}) {
  if(!fields||typeof fields!=="object"||Array.isArray(fields))fail("Enter restaurant details.");
  const result={};
  for(const [key,value] of Object.entries(fields)){
    if(!Object.hasOwn(limits,key)||typeof value!=="string"||value.trim().length>limits[key])
      fail("Unknown or invalid restaurant field.");
    const v=value.trim();
    if(key.endsWith("Url")&&v&&!(key==="logoUrl"&&v===current.publicProfile?.logoUrl)){
      let u;
      try{u=new URL(v)}catch{}
      if(!u||!/^https:\/\/\S+$/.test(v)||u.username||u.password)fail("Use a public HTTPS image link.");
    }
    if(publicKeys.includes(key)){
      result.publicProfile??={address:"",hours:"",description:"",logoUrl:"",...current.publicProfile};
      result.publicProfile[key]=v;
    }else result[key]=key==="email"?v.toLowerCase():v;
  }
  if(!result.name||!/^\S+@[^\s@]+\.[^\s@]+$/.test(result.email||"")||result.email.split("@").length!==2)
    fail("Restaurant name and a valid email are required.");
  return result;
}
function dishPatch(fields){
  const {name,category,price,available,description=""}=fields||{};
  if(typeof name!=="string"||!name.trim()||name.trim().length>80||
     typeof category!=="string"||!category.trim()||category.trim().length>40||
     !Number.isSafeInteger(price)||price<1||price>200000||typeof available!=="boolean"||
     typeof description!=="string"||description.length>240)fail("Check dish details and whole rupee price.");
  return {name:name.trim(),category:category.trim(),price,description:description.trim(),available};
}
const version=s=>s.updateTime.seconds+"."+s.updateTime.nanoseconds;
async function manageVenue(db,body,token,stamp){
  const {action,restaurantId,itemId,fields}=body;
  const venue=db.collection("restaurants").doc(restaurantId);
  if(action==="venue-detail"){
    const snap=await venue.get();
    if(!snap.exists)fail("Restaurant not found.",404);
    const [menu,staff,tables,orders,events]=await Promise.all([
      venue.collection("menuItems").get(),venue.collection("members").get(),venue.collection("tables").get(),
      db.collection("orders").where("restaurantId","==",restaurantId).orderBy("createdAt","desc").limit(20).get(),
      db.collection("adminActivityLogs").where("restaurantId","==",restaurantId).get()
    ]);
    const rows=(s,keys)=>s.docs.map(d=>({id:d.id,version:version(d),
      ...Object.fromEntries(keys.map(k=>[k,d.get(k)??null]))}));
    return {menu:rows(menu,["name","price","description","category","available"]),
      staff:rows(staff,["displayName","email","role"]),tables:rows(tables,["tableNumber","active"]),
      orders:rows(orders,["status","total","createdAt"]),
      activity:rows(events,["action","createdAt"]).sort((a,b)=>(b.createdAt?.seconds||0)-(a.createdAt?.seconds||0)).slice(0,30)};
  }
  if(action!=="save-dish"||itemId!==undefined&&!/^[a-zA-Z0-9_-]{1,40}$/.test(typeof itemId==="string"?itemId:""))
    fail("Invalid menu action.");
  const patch=dishPatch(fields),items=venue.collection("menuItems"),item=itemId?items.doc(itemId):items.doc();
  await db.runTransaction(async tx=>{
    const s=await tx.get(venue);
    if(!s.exists||s.get("status")==="removed")fail("Restaurant unavailable.",409);
    if(itemId){
      const prior=await tx.get(item);
      if(!prior.exists||version(prior)!==body.version)fail("Menu changed. Reopen the restaurant.",409);
      tx.update(item,{...patch,updatedAt:stamp()});
    }else tx.create(item,{...patch,imageUrl:"",createdAt:stamp(),updatedAt:stamp()});
    tx.create(db.collection("adminActivityLogs").doc(),{restaurantId,restaurantName:s.get("name")||"",
      action:itemId?"dish-updated":"dish-created",itemId:item.id,adminEmail:token.email,createdAt:stamp()});
  });
  return {success:true,itemId:item.id};
}
module.exports={manageVenue,profilePatch,dishPatch,version};
