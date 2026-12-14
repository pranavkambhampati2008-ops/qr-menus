"use strict";
// Isolated rendering and form-contract checks. No live Firebase or provider requests.
const {chromium}=require("playwright-core");
const {ADMIN_EMAIL}=require("../lib/admin-auth");
const assert=require("node:assert/strict"),path=require("node:path");
async function check(browser,width){
 const page=await browser.newPage({viewport:{width,height:844},serviceWorkers:"block"});
 page.setDefaultTimeout(5000);
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 const row={id:"fixture",version:"1.1",name:"Test kitchen",status:"active",email:"test@example.org",ownerAssigned:true};
 const menu=[];let saves=0;
 await page.route("**/*",async route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin!=="https://venue.invalid")return route.fulfill({body:"",contentType:"application/javascript"});
  if(["/admin.html","/admin.js","/control-room.css","/vendor/qrcode.min.js"].includes(u.pathname))
    return route.fulfill({path:path.join(__dirname,"..",u.pathname.slice(1))});
  if(u.pathname==="/api/orders")return route.fulfill({contentType:"application/javascript",body:
    'window.FIREBASE_CONFIG={};const account={uid:"fixture",email:'+JSON.stringify(ADMIN_EMAIL)+',emailVerified:true,getIdToken:async()=>"fixture"};const auth={currentUser:account,onAuthStateChanged:cb=>queueMicrotask(()=>cb(account))};window.firebase={initializeApp(){return this;},auth:()=>auth};firebase.auth.GoogleAuthProvider=class{setCustomParameters(){}};'});
  const body=req.postDataJSON()||{};
  const ok=json=>route.fulfill({json});
  if(body.action==="pin-status")return ok({configured:true});
  if(body.action==="unlock-session")return ok({sessionToken:"x".repeat(43),expiresAtMs:Date.now()+3600000,idleMs:900000});
  if(u.pathname==="/api/admin/management")return ok({subscriptions:[],manualPlans:[],planCatalog:[],qrCodes:[["fixture","02"],["second","01"],["fixture","01"]].map(([restaurantId,id])=>({restaurantId,id,restaurantName:"Test kitchen",tableNumber:Number(id),active:true})),invoices:[],renewals:[]});
  if(body.action==="venue-detail")return ok({menu,tables:[],staff:[],orders:[],activity:[]});
  if(body.action==="save-dish"){
    menu.push({...body.fields,id:"dish",version:"1.2"});return ok({success:true,itemId:"dish"});
  }
  if(body.action==="edit-restaurant"){
    assert.equal(body.restaurantId,row.id);assert.equal(body.version,row.version);
    assert.equal(body.fields.hours,"10 to 6");saves++;
    Object.assign(row,body.fields);return ok({success:true,restaurantId:row.id});
  }
  if(u.pathname==="/api/admin")return ok({restaurants:[row],stats:{total:1,active:1,today:0},subscriptions:[],activityLogs:[],recentOrders:[]});
  return route.fulfill({body:""});
 });
 await page.goto("https://venue.invalid/admin.html");
 await page.locator("#secretMsg").filter({hasText:"verified"}).waitFor();
 await page.fill("#adminSecretInput","0".repeat(14));await page.click("#unlockAdmin");
 await page.locator("#restaurantRows button").first().waitFor();
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 const groups=page.locator("#qrRows details");
 await groups.first().waitFor();
 assert.equal(await groups.count(),2);
 assert.equal(await page.locator("#qrRows canvas").count(),0);
 for(const [rid,num] of [["fixture",2],["second",1]]){
   const group=page.locator('#qrRows details[data-restaurant="'+rid+'"]');
   await group.locator("summary").click();
   await group.locator("canvas").first().waitFor();
   assert.equal(await group.locator("canvas").count(),num);
   assert.equal(await page.locator("#qrRows details[open]").count(),1);
   const urls=await group.locator("a").evaluateAll(links=>links.map(a=>a.href));
   assert.deepEqual(urls,Array.from({length:num},(_,i)=>"https://venue.invalid/restaurant-menu.html?restaurant="+rid+"&table=0"+(i+1)));
 }
 await page.selectOption("#venueFilter","paused");
 assert.equal(await page.locator("#restaurantRows button").count(),0);
 await page.selectOption("#venueFilter","active");
 const details=page.locator("#restaurantRows").getByRole("button",{name:"Details",exact:true});
 await details.click();await page.click("#editVenue");
 await page.fill('#restaurantEditor [name="hours"]',"10 to 6");
 await page.click("#saveRestaurantEditor");
 await page.locator("#restaurantMsg").filter({hasText:"details updated"}).waitFor();
 assert.equal(saves,1);
 await details.click();await page.click("#newDish");
 for(const [field,value] of Object.entries({dish:"Tea",price:"35",category:"Drinks"}))await page.fill('#dishForm [name="'+field+'"]',value);
 await page.click("#dishSave");
 await page.locator(".venueLine").filter({hasText:"Tea"}).waitFor();
 assert.equal(menu[0].price,35);
 assert.deepEqual(errors,[]);
 console.log("PASS admin profile and dish forms at",width);
 await page.close();
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.TEST_CHROMIUM_PATH||undefined});
 try{for(const width of [390,1440])await check(browser,width)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
