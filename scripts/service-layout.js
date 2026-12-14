"use strict";
const assert=require("node:assert/strict"),path=require("node:path");
const {chromium}=require("playwright-core"),{publicFiles}=require("./build-public");
// Offline UI fixtures only, never exported to the static build.
function fixture(){
 window.FIREBASE_CONFIG={apiKey:"fixture"};
 const user={uid:"owner",email:"owner@example.invalid",emailVerified:true,getIdToken:async()=>"fixture",providerData:[]};
 const auth={currentUser:user,setPersistence:async()=>{},onAuthStateChanged(cb){queueMicrotask(()=>cb(user))}};
 const dish={name:"Tea",category:"Drinks",description:"Fresh ginger",price:45,available:true};
 const snap=(data,id)=>({exists:true,id,data:()=>data});
 function ref(p){
  return {path:p,where(){return this},orderBy(){return this},limit(){return this},
   collection:key=>ref(p+"/"+key),doc:key=>ref(p+"/"+key),
   get:async()=>p.startsWith("userProfiles/")?snap({restaurantId:"garden"}):p.endsWith("/members/owner")?snap({role:"owner"}):
    p==="restaurants/garden"?snap({name:"Garden",status:"active"}):p.endsWith("/tea")?snap(dish,"tea"):{exists:false,data:()=>null,docs:[],size:0},
   onSnapshot(...args){
    const cb=args.find(f=>typeof f==="function");
    const rows=p.endsWith("/menuItems")?[snap(dish,"tea")]:p.endsWith("/tables")?[snap({tableNumber:7,tableId:"07",displayLabel:"Patio",active:true},"07")]:[];
    queueMicrotask(()=>cb({docs:rows,size:rows.length,metadata:{fromCache:false},data:()=>null,exists:false}));
    return ()=>{};
   }};
 }
 const firestore=()=>({collection:ref,runTransaction:async fn=>fn({get:r=>r.get(),update:(r,data)=>{window.lastChange=[r.path,data.category]}})});
 firestore.FieldValue={serverTimestamp:()=>0};firestore.FieldPath={documentId:()=>"id"};
 window.firebase={initializeApp(){return this;},app(){return this;},auth:Object.assign(()=>auth,{Auth:{Persistence:{LOCAL:"LOCAL",SESSION:"SESSION"}}}),firestore};
}
async function check(browser,width){
 const page=await browser.newPage({viewport:{width,height:844},serviceWorkers:"block"});
 page.setDefaultTimeout(5000);
 const errors=[],requests=[],base="https://venue.invalid/";
 page.on("pageerror",e=>errors.push(e.message));
 page.on("dialog",d=>d.message().includes("Rename to")?d.accept():d.dismiss());
 await page.route("**/*",async route=>{
  const req=route.request(),url=new URL(req.url()),file=url.pathname.slice(1);
  if(url.origin+"/"!==base)return route.fulfill({body:"",contentType:"application/javascript"});
  if(publicFiles.includes(file))return route.fulfill({path:path.resolve(__dirname,"..",file)});
  if(url.searchParams.has("publicConfig"))return route.fulfill({contentType:"application/javascript",body:"("+fixture.toString()+")()"});
  const data=req.postDataJSON()||{};
  if(data.action==="menu-info")return route.fulfill({json:{name:"Garden",tableLabel:"Patio",propertyType:"Cafe"}});
  if(data.items||file==="api/service-requests")requests.push(data);
  return route.fulfill({json:{orderId:"order123",sessionId:"visit",plans:[],total:45}});
 });
 const visible=(selector,hasText)=>page.locator(selector).filter({hasText}).waitFor();
 try{
  await page.goto(base+"restaurant-portal.html");
  await visible("#menuList","Tea");await visible("#tableRegistry","Patio");
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.fill("#dishSearch","nonexistent");assert.match(await page.innerText("#menuList"),/No matching/);
  await page.fill("#dishSearch","");await page.click("#categoryDesk summary");
  await page.selectOption("#oldCategory","Drinks");await page.fill("#newCategory","Tea");
  await page.click("#renameCategory");await visible("#categoryStatus","Updated 1");
  assert.deepEqual(await page.evaluate(()=>window.lastChange),["restaurants/garden/menuItems/tea","Tea"]);
  await page.goto(base+"restaurant-menu.html?restaurant=garden&table=07");
  await visible("#tableLabel","07 · Patio");
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.fill("#menuSearch","ginger");await page.click("#menu .add");await page.click("#cartButton");
  await page.click("#submit");await visible("#msg","received");await page.click("#close");
  for(const key of ["water","waiter","help","bill"]){
    await page.click("#"+key+"Btn");await visible("#"+key+"Btn",/Request sent|Bill requested/);
  }
  assert.deepEqual(requests[0].items,[{id:"tea",quantity:1,expectedUnitPrice:45}]);
  assert.deepEqual(requests.slice(1).map(x=>x.type),["water","waiter","assistance","bill"]);
  assert(requests.every(x=>x.restaurantId==="garden"&&x.tableId==="07"));
  assert.deepEqual(errors,[]);
  console.log("PASS restaurant menu, category, table and customer order/service forms",width);
 }catch(e){console.error(errors,await page.locator("#authMsg,#categoryStatus,#serviceMsg").allTextContents());throw e}
 finally{await page.close()}
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.TEST_CHROMIUM_PATH||undefined});
 try{for(const width of [390,1440])await check(browser,width)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
