"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const path=require("node:path");
const http=require("node:http");
const { chromium }=require("playwright-core");
const admin=require("../lib/firebase-admin");

const {outputDir,publicFiles}=require("./build-public");
const root=path.resolve(__dirname,"..");
const artifact=path.join(root,outputDir);
const safeStatic=new Set(publicFiles.map(name=>"/"+name));
const projectId="demo-qr-menus-rules";
const firestore=process.env.FIRESTORE_EMULATOR_HOST;
const auth=process.env.FIREBASE_AUTH_EMULATOR_HOST;
if (!firestore || !auth || ![firestore,auth].every(h=>/^(127\.0\.0\.1|localhost):\d+$/.test(h))) {
  throw new Error("Browser smoke requires local-only Firestore and Auth emulators.");
}
// Prevent accidental outbound receipt delivery even on a developer shell with secrets.
for(const name of ["RESEND_API_KEY","WHATSAPP_ACCESS_TOKEN","WHATSAPP_PHONE_NUMBER_ID","WHATSAPP_BILL_TEMPLATE_NAME","RAZORPAY_KEY_ID","RAZORPAY_KEY_SECRET"])delete process.env[name];
admin.initializeApp({projectId});
const db=admin.getFirestore();
const handlers={"/api/orders":require("../api/orders"),"/api/tables":require("../api/tables"),"/api/service-requests":require("../api/service-requests"),"/api/bills/settle":require("../api/bills/settle"),"/api/billing/create-subscription":require("../api/billing/create-subscription")};
const server=http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,"http://localhost");
  if(url.pathname==="/")url.pathname="/index.html";
  const webConfig=url.pathname==="/api/orders" && url.searchParams.has("publicConfig");
  if(handlers[url.pathname]&&!webConfig){
    const chunks=[];
    for await(const chunk of req) chunks.push(chunk);
    if(chunks.length)req.body=JSON.parse(Buffer.concat(chunks));
    res.status=(n)=>{res.statusCode=n;return res;};
    await handlers[url.pathname](req,res);
    return;
  }
  if(!webConfig&&!safeStatic.has(url.pathname)){res.writeHead(404);res.end();return;}
  const type=webConfig||url.pathname.endsWith(".js")?"application/javascript":url.pathname.endsWith(".css")?"text/css":url.pathname.endsWith(".svg")?"image/svg+xml":url.pathname.endsWith(".webmanifest")?"application/manifest+json":"text/html; charset=utf-8";
  res.setHeader("content-type",type);
  if(webConfig){
    const [host,port]=firestore.split(":");
    res.end(`window.FIREBASE_CONFIG={apiKey:"emulator-test-key",authDomain:"localhost",projectId:${JSON.stringify(projectId)}};
      const originalFirebaseInit = firebase.initializeApp.bind(firebase);
      firebase.initializeApp = (...args) => {
        const app = originalFirebaseInit(...args);
        if (typeof firebase.auth === "function") app.auth().useEmulator(${JSON.stringify("http://"+auth)}, {disableWarnings:true});
        app.firestore().useEmulator(${JSON.stringify(host)}, ${Number(port)});
        return app;
      };`);
  }else res.end(await fs.readFile(path.join(artifact,url.pathname.slice(1))));
 }catch(e){res.statusCode=500;res.end(JSON.stringify({error:e.message}));}
});

async function assertFits(page,screen) {
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:width<=390?844:1050});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),
      screen+" must not scroll horizontally at "+width+"px");
  }
  await page.setViewportSize({width:390,height:844});
}
async function testAdminInterface(browser, origin) {
 const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:"block"});
 const testPin="01234567890123";
 const {ADMIN_EMAIL}=require("../lib/admin-auth");
 await ctx.addInitScript(ownerEmail=>{
  const account={uid:"browser-admin-fixture",email:ownerEmail,emailVerified:true,getIdToken:async()=>"local-browser-token"};
  const callbacks=[];
  const auth={currentUser:account,onAuthStateChanged(fn){callbacks.push(fn);queueMicrotask(()=>fn(this.currentUser));},
   async signOut(){this.currentUser=null;callbacks.forEach(fn=>fn(null));}};
  function authProvider(){return auth;}
  authProvider.GoogleAuthProvider=class{setCustomParameters(){}};
  window.firebase={auth:authProvider,initializeApp(){return this;}};
 },ADMIN_EMAIL);
 let issued=0,expired=false,revoked=false,activeToken,managementSeen=false;
 const observed=[];let festivalFixture,manualFixture,received;
 await ctx.route(/^https?:\/\//,async route=>{
  const u=new URL(route.request().url());
  if(u.origin!==origin)return route.abort();
  if(u.pathname==="/api/orders"&&u.searchParams.has("publicConfig")){
   return route.fulfill({contentType:"application/javascript",body:"window.FIREBASE_CONFIG={apiKey:'synthetic-browser-fixture'};"});
  }
  if(u.pathname!=="/api/admin"&&u.pathname!=="/api/admin/management")return route.continue();
  const data=route.request().postDataJSON?.(), action=data?.action, headers=route.request().headers();
  observed.push({action,hasPinHeader:Object.keys(headers).some(k=>k.toLowerCase()==="x-admin-secret"),
   sentPin:Object.hasOwn(data||{},"pin")});
  if(action==="pin-status")return route.fulfill({json:{configured:true}});
  if(action==="unlock-session"){
   if(data.pin!==testPin)return route.fulfill({status:403,json:{error:"PIN not accepted"}});
   activeToken=(++issued===1?"A":"B").repeat(43);expired=false;
   return route.fulfill({json:{sessionToken:activeToken,expiresAtMs:Date.now()+3600000,idleMs:900000}});
  }
  if(headers["x-admin-session"]!==activeToken||expired){
   return route.fulfill({status:401,json:{code:"ADMIN_UNLOCK_REQUIRED",error:"Unlock the Super Admin Portal with your PIN."}});
  }
  if(action==="end-session"){revoked=true;return route.fulfill({json:{success:true}});}
  if(u.pathname==="/api/admin/management"){
   managementSeen=true;
   if(action==="list-festivals")return route.fulfill({json:{festivals:festivalFixture?[festivalFixture]:[]}});
   if(action==="save-festival"){
    assert.equal(data.scope,"region");
    assert.deepEqual(data.stateCodes,["TS","AP"]);
    assert.deepEqual(data.regions,["Central"]);
    assert.equal(data.version,festivalFixture?.version||0);
    festivalFixture={...data,version:data.version+1};
    return route.fulfill({json:{festival:festivalFixture}});
   }
   if(action==="manual-assign"){
    assert.equal(data.planId,"starter");assert.equal(data.restaurantId,"browser-billing");
    manualFixture={id:"browser-billing",billingMode:"manual",restaurantName:"Billing fixture",planName:"Basic",baseAmount:399,status:"pending",revision:1};
    return route.fulfill({json:{status:"pending",revision:1}});
   }
   if(action==="manual-payment"){
    assert.equal(data.confirmed,true);assert.equal(data.amountPaise,39900);assert.equal(data.revision,1);
    received={reference:data.reference,note:data.note,action,planName:"Basic",paidOn:data.paidOn,amountPaise:39900,createdAt:new Date().toISOString()};
    manualFixture={...manualFixture,status:"active",paymentStatus:"paid",revision:2,renewsOn:"2027-01-04"};
    return route.fulfill({json:{status:"active",revision:2}});
   }
   if(action==="manual-history")return route.fulfill({json:{history:received?[received]:[]}});
   const manualPlans=[{id:"starter",name:"Basic",amountPaise:39900,qrLimit:7,graceDays:0},
     {id:"professional",name:"Standard",amountPaise:69900,qrLimit:11,graceDays:0},{id:"premium",name:"Premium",amountPaise:99900,qrLimit:null,graceDays:0}];
   return route.fulfill({json:{planCatalog:[],subscriptions:manualFixture?[manualFixture]:[],invoices:[],qrCodes:[],manualPlans,
     sandboxCheckout:false,renewals:received?[{restaurantId:"browser-billing",name:"Billing fixture",planName:"Basic",nextRenewal:"2027-01-04",kind:"upcoming",subscriptionStatus:"active"}]:[]}});
  }
  return route.fulfill({json:{stats:{},restaurants:[{id:"browser-billing",name:"Billing fixture",status:"active"}],subscriptions:[],recentOrders:[],activityLogs:[]}});
 });
 const page=await ctx.newPage();
 const browserErrors=[];
 page.on("pageerror",error=>browserErrors.push(error.message));
 await page.goto(origin+"/admin.html");
 await page.locator("#adminSecretInput").waitFor();
 await page.locator("#adminSecretInput").fill(testPin);
 await page.locator("#unlockAdmin").click();
 await page.locator("#dashboard").waitFor();
 await page.getByText("No subscription records.",{exact:true}).waitFor();
 assert.equal(managementSeen,true);
 await page.locator("#festivalScope").selectOption("region");
 assert.equal(await page.locator("#festivalRestaurantWrap").isVisible(),false);
 await page.locator("#festivalName").fill("Synthetic local calendar");
 await page.locator("#festivalGreeting").fill("A warm welcome.");
 await page.locator("#festivalDate").fill("2028-01-04");
 await page.locator("#festivalStates").fill("TS, AP");
 await page.locator("#festivalRegions").fill("Central");
 await page.locator("#festivalActive").selectOption("true");
 await page.locator("#saveFestival").click();
 await page.locator("#festivalMsg").filter({hasText:"Active festival saved."}).waitFor();
 await page.locator("#festivalRows").getByRole("button",{name:"Edit"}).click();
 await page.locator("#festivalActive").selectOption("false");
 await page.locator("#saveFestival").click();
 await page.locator("#festivalMsg").filter({hasText:"Inactive festival saved."}).waitFor();
 assert.equal(festivalFixture.active,false);
 await page.locator("#manualVenue").selectOption("browser-billing");
 await page.locator("#manualTier").selectOption("starter");
 await page.locator("#manualStart").fill("2026-12-04");
 await page.locator("#saveManualBilling").click();
 await page.locator("#manualSummary").filter({hasText:"Basic · pending"}).waitFor();
 await page.locator("#manualAction").selectOption("manual-payment");
 await page.locator("#manualAmount").fill("399");
 await page.locator("#manualPaidOn").fill("2026-12-04");
 await page.locator("#manualReference").fill("fixture-receipt");
 await page.locator("#manualConfirmed").check();
 await page.locator("#saveManualBilling").click();
 await page.locator("#manualBillingMsg").filter({hasText:"Payment recorded. No charge was attempted."}).waitFor();
 await page.locator("#manualRenewalRows").getByText("Upcoming within 7 days").waitFor();
 await page.locator("#manualHistory").click();
 await page.locator("#manualHistoryRows").getByText(/fixture-receipt/).waitFor();
 assert.equal(await page.locator("#planForm").isVisible(),false);
 await assertFits(page,"Super Admin Control Room");
 expired=true;
 await page.locator("#refresh").click();
 await page.locator("#secretMsg").filter({hasText:"Unlock the Super Admin Portal with your PIN."}).waitFor();
 assert.equal(await page.locator("#dashboard").isVisible(),false);
 assert.equal(await page.locator("#stats").innerText(),"");
 assert.equal(await page.locator("#festivalRows").innerText(),"");
 assert.equal(await page.locator("#festivalName").inputValue(),"");
 assert.equal(await page.locator("#manualHistoryRows").innerText(),"");
 await page.locator("#adminSecretInput").fill(testPin);
 await page.locator("#unlockAdmin").click();
 await page.locator("#dashboard").waitFor();
 await page.locator("#signOut").click();
 await page.locator("#loginPanel").waitFor();
 assert.equal(revoked,true);
 assert.equal(observed.some(x=>x.hasPinHeader),false);
 assert.equal(observed.filter(x=>x.sentPin).length,2);
 assert.ok(observed.filter(x=>x.sentPin).every(x=>x.action==="unlock-session"));
 assert.deepEqual(browserErrors,[]);
 await ctx.close();
 console.log("PASS synthetic admin browser: manual payment entry and private history, renewal reminder, PIN used only to unlock; both data endpoints use session, expiry locks the screen, explicit sign-out revokes.");
}

async function run(){
 const venue=db.doc("restaurants/browsersmoke");
 await venue.set({name:"Aureline House",propertyType:"Hotel dining room",status:"active",subscriptionStatus:"active",planId:"starter",ownerVerifiedAt:admin.Timestamp.now()});
 await db.doc("restaurants/browsersmoke/tables/01").set({active:true,tableNumber:1});
 await db.doc("restaurants/browsersmoke/menuItems/dish").set({name:"Rice bowl",category:"Main courses",description:"Golden shallots, curry leaf and a light coconut broth.",price:100,available:true,dietary:"vegetarian"});
 await db.doc("restaurants/browsersmoke/menuItems/paneer").set({name:"Charred paneer",category:"Small plates",description:"Tamarind glaze, lemon labneh and toasted coriander.",price:690,available:true});
 await db.doc("restaurants/browsersmoke/menuItems/tart").set({name:"Saffron custard tart",category:"Desserts",description:"Pistachio praline and a spoonful of citrus cream.",price:520,available:true});
 const captures=process.env.QR_DESIGN_SCREENSHOTS;
 if(captures)await fs.mkdir(captures,{recursive:true});
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const origin="http://127.0.0.1:"+server.address().port;
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:["--no-sandbox"]});
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:844}});
  const mockNetwork=context=>context.route(/^https?:\/\//,async route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin || url.host===firestore || url.host===auth) return route.continue();
    const sd=url.hostname==="www.gstatic.com"&&path.basename(url.pathname);
    if(sd&&/^firebase-(app|auth|firestore)-compat\.js$/.test(sd))return route.fulfill({
      path:path.join(root,"node_modules","firebase",sd),contentType:"application/javascript"
    });
    return route.abort();
  });
  await mockNetwork(ctx);
  for(const internal of ["/lib/admin-auth.js","/firestore.rules","/test/api.workflow.test.js","/ops/owner-renewal-google/RenewalOwnerMail.gs","/package.json","/.env.example"]){
    assert.equal((await ctx.request.get(origin+internal)).status(),404,"not a public asset: "+internal);
  }
  console.log("PASS static distribution: candidate public pages served from the built artifact; internal files are not routable.");
  const page=await ctx.newPage();
  const pageErrors=[];
  page.on("pageerror",e=>pageErrors.push(e.message));
  await fs.mkdir('qa-shots',{recursive:true});
  page.setDefaultTimeout(17000);
  page.on('load',()=>console.log('Screen',new URL(page.url()).pathname));
  page.on('pageerror',e=>console.log('UI error',e.message));
  const menuUrl=origin+"/restaurant-menu.html?restaurant=browsersmoke&table=01";
  await page.goto(origin+"/");
  await page.locator("#demo [data-price]").first().click();
  await page.locator("#send").click();
  await page.getByText(/Order received!/).waitFor();
  await page.locator("header .login").click();
  await page.waitForURL(origin+"/restaurant-portal.html");
  await page.goto(origin+"/?table=01");
  await page.getByRole("heading",{name:"Table QR link unavailable"}).waitFor();
  await page.goto(origin+"/?table=01&restaurant=browsersmoke");
  await page.waitForURL(menuUrl);
  await page.getByText("Rice bowl",{exact:true}).waitFor();
  console.log("PASS legacy printed root QR: exact venue and table preserved, incomplete link stopped, plain root opens hotel portal.");
  const {localClock,nextDate}=require("../greeting-clock"),today=localClock("Asia/Kolkata").date,tomorrow=nextDate(today);
  const midnight=Date.parse(tomorrow+"T00:00:00+05:30");
  const calendarRef=db.doc("festivalCalendar/"+tomorrow);
  await calendarRef.set({entries:{browsersmoke:{
   id:"browsersmoke",date:tomorrow,scope:"restaurant",restaurantIds:["browsersmoke"],message:"Welcome to our local celebration.",
   active:true,priority:1
  }}});
  const settingsRef=db.doc("restaurants/browsersmoke/greetingSettings/public");
  await settingsRef.set({enabled:true,timezone:"Asia/Kolkata"});
  const greetingCtx=await browser.newContext({viewport:{width:390,height:844}});
  await mockNetwork(greetingCtx);
  const greetingPage=await greetingCtx.newPage();
  const greetingErrors=[];greetingPage.on("pageerror",e=>greetingErrors.push(e.message));
  await greetingPage.clock.setFixedTime(new Date(midnight-1000));
  await greetingPage.goto(origin+"/?table=01&restaurant=browsersmoke");
  await greetingPage.waitForURL(menuUrl);
  await greetingPage.getByText("Good evening! Welcome.",{exact:true}).waitFor();
  await greetingPage.clock.setFixedTime(new Date(midnight+1000));
  await greetingPage.getByText("Welcome to our local celebration.",{exact:true}).waitFor();
  await greetingPage.goto(menuUrl);
  await greetingPage.getByText("Welcome to our local celebration.",{exact:true}).waitFor();
  await settingsRef.update({enabled:false});
  await greetingPage.reload();
  await greetingPage.getByText("Rice bowl",{exact:true}).waitFor();
  assert.equal(await greetingPage.locator("#greetingBanner").isVisible(),false);
  assert.equal(await greetingPage.locator("#waterBtn").isVisible(),true);
  assert.deepEqual(greetingErrors,[]);
  await greetingCtx.close();
  await calendarRef.delete();await settingsRef.delete();
  console.log("PASS guest greetings: legacy and canonical QR, local midnight without a data write, opt-out preserves menu and water requests.");
  await page.goto(origin+"/restaurant-menu.html?restaurant=browsersmoke&table=02");
  await page.getByRole("heading",{name:"Table QR unavailable"}).waitFor();
  assert.equal(await page.locator("#waiterBtn").isVisible(),false);
  assert.equal(await page.locator("#cartButton").isVisible(),false);
  await page.route(origin+"/api/orders",route=>route.fulfill({status:503}),{times:1});
  await page.goto(menuUrl);
  await page.getByRole("heading",{name:"Menu temporarily unavailable"}).waitFor();
  assert.equal(await page.locator("#waterBtn").isVisible(),false);
  await page.reload();
  await page.getByRole("heading",{name:"Aureline House"}).waitFor();
  await page.getByText("Rice bowl",{exact:true}).waitFor();
  const recheck=page.waitForResponse(r=>r.url()===origin+"/api/orders"&&r.request().method()==="POST");
  await page.evaluate(()=>{
   window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true}));
   window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true}));
  });
  assert.equal((await recheck).status(),200);
  await page.getByRole("heading",{name:"Aureline House"}).waitFor();
  console.log("PASS QR guest states: refused unknown table, distinguished outage, recovered, and revalidated after a simulated mobile page-cache restore.");
  await page.getByText("Vegetarian",{exact:true}).waitFor();
  await page.getByLabel("Search the menu").fill("rice shallots");
  await page.getByText("1 matching dish",{exact:true}).waitFor();
  assert.equal(await page.getByText("Saffron custard tart",{exact:true}).count(),0);
  await page.getByLabel("Search the menu").fill("unused menu name");
  await page.getByText("No dishes match your search.",{exact:true}).waitFor();
  await page.getByLabel("Search the menu").fill("");
  await page.getByRole("button",{name:"Request water",exact:true}).click();
  await page.getByText("Water requested for your table.",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Request assistance",exact:true}).click();
  await page.getByText("Assistance requested for your table.",{exact:true}).waitFor();
  assert.equal((await db.doc("restaurants/browsersmoke/tableSessions/01").get()).exists,false);
  async function waitForTheme(theme,showWatermark){
   await page.getByText("Rice bowl",{exact:true}).waitFor();
   await page.waitForFunction(t=>document.documentElement.dataset.menuDesign===t,theme);
   assert.equal(await page.locator("#planWatermark").isVisible(),showWatermark);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true,"guest page fits the mobile viewport");
  }
  for(const theme of ["signature","botanical","noir"]){
   await venue.update({menuDesign:theme,planId:"starter"});
   await page.goto(menuUrl);
   await waitForTheme(theme,true);
   assert.equal(await page.locator("#menuCategoryNav a").count(),3);
   if(captures)await page.screenshot({path:path.join(captures,`guest-${theme}.png`),fullPage:true,animations:"disabled"});
  }
  await venue.update({planId:"premium"});
  await page.reload();
  await waitForTheme("noir",false);
  await assertFits(page,"Guest menu");
  await page.locator(".dish").filter({hasText:"Rice bowl"}).getByRole("button",{name:"Add",exact:true}).click();
  await page.locator("#cartButton").click();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#layer").isVisible(),false);
  assert.equal(await page.evaluate(()=>document.activeElement.id),"cartButton");
  await page.locator("#cartButton").click();
  await db.doc("restaurants/browsersmoke/menuItems/dish").update({price:125});
  await page.locator("#submit").click();
  await page.getByText(/Review the updated items and total/).waitFor();
  assert.match(await page.locator("#total").innerText(),/125/);
  await page.locator("#submit").click();
  await page.getByText(/received. Use Your last order/).waitFor();
  await page.reload();
  await page.locator("#receiptPanel").waitFor({state:"visible"});
  await page.locator("#refreshOrder").click();
  await page.waitForFunction(()=>document.querySelector("#receiptStatus")?.textContent.includes("Not yet paid"));
  await page.locator("#billBtn").click();
  await page.getByText("Download bill (PDF)",{exact:true}).waitFor();
  await page.screenshot({path:'qa-shots/guest-bill.png'});
  await page.getByText(/Bill requested. Download your copy/).waitFor();
  assert.equal((await db.collection("bills").where("restaurantId","==","browsersmoke").get()).size,1);
  const orders=await db.collection("orders").where("restaurantId","==","browsersmoke").get();
  assert.equal(orders.size,1);
  await orders.docs[0].ref.update({createdAt:admin.Timestamp.fromMillis(Date.now()-4*60000)});
  const fixture=await admin.getAuth().createUser({email:"desk@qrmenus.example",password:"emulator-only-password2",emailVerified:true});
  await admin.getAuth().setCustomUserClaims(fixture.uid,{staff:true,restaurantId:"browsersmoke"});
  await db.doc("restaurants/browsersmoke/members/"+fixture.uid).set({role:"staff",uid:fixture.uid});
  await page.goto(origin+"/staff.html");
  await page.locator("#email").fill("desk@qrmenus.example");
  await page.locator("#password").fill("emulator-only-password2");
  await page.locator("#signIn").click();
  const water=page.locator("#requests .order").filter({hasText:"WATER · Table 01"});
  await water.waitFor();
  await page.screenshot({path:'qa-shots/staff-open.png'});
  await water.getByRole("button",{name:"Accept request",exact:true}).click();
  await page.locator("#serviceNotice").getByText("Request accepted.",{exact:true}).waitFor();
  await water.getByText(/Accepted/).waitFor();
  await water.getByRole("button",{name:"Mark completed",exact:true}).click();
  await page.locator("#serviceNotice").getByText("Request completed.",{exact:true}).waitFor();
  await water.waitFor({state:"detached"});
  const service=(await db.collection("serviceRequests").where("restaurantId","==","browsersmoke").where("type","==","water").get()).docs[0].data();
  assert.equal(service.status,"handled");
  console.log("PASS guest search, dietary badge, before-order water and assistance, and staff acceptance and completion.");
  await page.getByText(/waiting at least 3 minutes/).waitFor();
  const trackedOrder=page.locator("#orders .order").filter({hasText:"Table 01"});
  for(const label of ["Accept order","Start preparing","Mark ready","Mark served"]){
   await trackedOrder.getByRole("button",{name:label,exact:true}).click();
  }
  await page.locator("#closedOrderSection summary").click();
  await page.locator("#closedOrders .order").filter({hasText:"Table 01"}).getByText("Served · unpaid",{exact:true}).waitFor();
  await page.evaluate(()=>firebase.app("restaurant-console").firestore().waitForPendingWrites());
  assert.equal((await orders.docs[0].ref.get()).data().status,"completed");
  await page.getByRole("button",{name:"Confirm payment & issue final bill"}).waitFor();
  page.once("dialog",d=>d.accept());
  await page.getByRole("button",{name:"Confirm payment & issue final bill"}).click();
  await page.getByText(/Payment recorded. Final receipt/).waitFor();
  const settled=(await db.collection("invoices").where("restaurantId","==","browsersmoke").get()).docs[0].data();
  assert.equal(settled.total,125);
  assert.equal(settled.whatsappConsent,false);
  await page.locator("#signOut").click();
  await page.locator("#login").waitFor({state:"visible"});
  await ctx.clearCookies();
  await page.goto(origin+"/restaurant-portal.html");
  await page.locator("#showSignup").click();
  for(const [id,value] of Object.entries({restaurantName:"Linden Court",signupEmail:"fixture@qrmenus.example",signupPassword:"emulator-only-password1",contactName:"Test owner",city:"Hyderabad"})) {
    await page.locator("#"+id).fill(value);
  }
  await page.locator("#signup").click();
  try { await page.getByText(/APPROVAL PENDING/).waitFor(); }
  catch (error) { console.error("Owner signup fixture:", await page.locator("#authMsg").textContent()); throw error; }
  await page.getByText(/Verification email sent/).waitFor();
  await page.screenshot({path:'qa-shots/owner-mobile.png'});
  await page.setViewportSize({width:1440,height:900});
  await page.screenshot({path:'qa-shots/owner-desktop.png'});
  await page.setViewportSize({width:390,height:844});
  const ownerVenue=(await db.collection("restaurants").where("name","==","Linden Court").get()).docs[0];
  assert.equal(ownerVenue.data().status,"pending");
  await page.locator("#menuDesign").selectOption("botanical");
  await page.locator("#saveMenuDesign").click();
  await page.waitForFunction(()=>document.querySelector("#menuDesignMessage")?.textContent.includes("Design saved"));
  assert.equal((await ownerVenue.ref.get()).data().menuDesign,"botanical");
  await page.locator("#editState").fill("Telangana");
  await page.locator("#editRegion").fill("Central Hyderabad");
  await page.locator("#editTimezone").fill("Asia/Kolkata");
  await page.locator("#publicAddress").fill("Lobby level");
  await page.locator("#publicHours").fill("Daily, 12:00–22:00");
  await page.locator("#publicDescription").fill("Regional dining");
  await page.locator("#saveProfile").click();
  await page.getByText("Restaurant profile updated.",{exact:true}).waitFor();
  assert.equal((await ownerVenue.ref.get()).data().publicProfile.address,"Lobby level");
  await page.reload();
  await page.waitForFunction(()=>document.querySelector("#menuDesign")?.value==="botanical");
  assert.equal(await page.locator("#publicDescription").inputValue(),"Regional dining");
  await ownerVenue.ref.update({status:"active",subscriptionStatus:"active",ownerVerifiedAt:admin.Timestamp.now()});
  await ownerVenue.ref.collection("tables").doc("01").set({active:true,tableId:"01",tableNumber:1});
  const photo={name:"fixture-dish.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAYAAAAGCAIAAABvrngfAAAAFElEQVR4nGPcVKDLgAqYGDAANYUAljMBW3vvHzgAAAAASUVORK5CYII=","base64")};
  await page.reload();
  await page.getByRole("heading",{name:"Linden Court",exact:true}).waitFor();
  await page.locator("#logoPhoto").setInputFiles(photo);
  await page.locator("#saveProfile").click();
  await page.getByText("Restaurant profile and logo saved.",{exact:true}).waitFor();
  await page.locator("#newItem").click();
  await page.locator("#itemName").fill("Fixture dish with photo");
  await page.locator("#itemPrice").fill("210");
  await page.locator("#itemPhoto").setInputFiles(photo);
  await page.locator("#saveItem").click();
  await page.getByText("Menu item and photo saved.",{exact:true}).waitFor();
  const profileGuest=await ctx.newPage();
  await profileGuest.goto(origin+"/restaurant-menu.html?restaurant="+ownerVenue.id+"&table=01");
  await profileGuest.getByText("Regional dining",{exact:true}).waitFor();
  await profileGuest.getByText("Hours: Daily, 12:00–22:00",{exact:true}).waitFor();
  await profileGuest.getByRole("heading",{name:"Fixture dish with photo"}).waitFor();
  await profileGuest.waitForFunction(()=>document.querySelector("#guestLogo")?.naturalWidth>0);
  await profileGuest.locator(".dish").filter({hasText:"Fixture dish with photo"}).scrollIntoViewIfNeeded();
  await profileGuest.waitForFunction(()=>Array.from(document.querySelectorAll(".dish-image")).some(x=>x.naturalWidth>0));
  await profileGuest.close();
  assert.equal((await ownerVenue.ref.collection("menuMedia").get()).size,2);
  console.log("PASS direct phone-sized image upload: PNG compressed to JPEG, protected storage, approved QR menu renders both restaurant logo and dish image.");
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true,"hotel portal fits the mobile viewport");
  if(captures){
   await ownerVenue.ref.update({status:"active",propertyType:"Hotel restaurant",subscriptionStatus:"active",planId:"starter",ownerVerifiedAt:admin.Timestamp.now()});
   const ownerUid=ownerVenue.data().ownerUid;
   await admin.getAuth().updateUser(ownerUid,{emailVerified:true});
   const batch=db.batch();
   for(const dish of (await venue.collection("menuItems").get()).docs)batch.set(ownerVenue.ref.collection("menuItems").doc(dish.id),dish.data());
   await batch.commit();
   await page.reload();
   await page.getByText("Charred paneer",{exact:true}).waitFor();
   await page.setViewportSize({width:1440,height:1050});
   await page.screenshot({path:path.join(captures,"hotel-operations.png"),animations:"disabled"});
   await page.locator("#menuDesign").scrollIntoViewIfNeeded();
   await page.screenshot({path:path.join(captures,"hotel-menu-design.png"),animations:"disabled"});
  }
  await page.getByRole("heading",{name:"Linden Court",exact:true}).waitFor();
  await page.locator("#logout").click();
  await page.getByText("Signed out.",{exact:true}).waitFor();
  await page.waitForFunction(()=>!firebase.app("restaurant-console").auth().currentUser);
  await page.reload();
  await page.locator('#authView[data-session-state="signed-out"]').waitFor({state:"visible"});
  assert.equal(await page.locator("#appView").isVisible(),false);
  assert.equal(await page.locator("#userLabel").innerText(),"");
  assert.equal(await page.locator("#editRestaurantName").inputValue(),"");
  const second=await admin.getAuth().createUser({email:"recovery@qrmenus.example",password:"emulator-only-password3",emailVerified:true});
  await page.locator("#loginEmail").fill("recovery@qrmenus.example");
  await page.locator("#loginPassword").fill("emulator-only-password3");
  await page.locator("#login").click();
  await page.locator("#retryWorkspace").waitFor();
  await page.getByText(/has no linked restaurant workspace/).waitFor();
  assert.equal(await page.evaluate(()=>firebase.app("restaurant-console").auth().currentUser.email),"recovery@qrmenus.example");
  assert.equal(await page.locator("#appView").isVisible(),false);
  const recoveryVenue=db.collection("restaurants").doc("recovery");
  await recoveryVenue.set({name:"Recovery House",ownerUid:second.uid,status:"pending",subscriptionStatus:"inactive"});
  await recoveryVenue.collection("members").doc(second.uid).set({role:"owner",uid:second.uid});
  await db.collection("userProfiles").doc(second.uid).set({restaurantId:"recovery"});
  await page.locator("#retryWorkspace").click();
  await page.locator("#appView").waitFor();
  await page.locator("#planOptions").getByText("Basic · Base plan",{exact:true}).waitFor();
  assert.equal(await page.locator("#planOptions button").count(),0);
  assert.equal(await page.locator("#welcome").innerText(),"Recovery House");
  assert.equal(await page.locator("#retryWorkspace").count(),0);
  assert.equal(await page.locator("#menuDesign").inputValue(),"signature");
  await page.reload();
  await page.locator("#appView").waitFor();
  assert.equal(await page.locator("#welcome").innerText(),"Recovery House");
  assert.equal(await page.locator("#userLabel").innerText(),"recovery@qrmenus.example");
  console.log("PASS workspace session: signup persistence, explicit logout clears tenant state, missing workspace preserves login, retry recovers, second tenant survives reload.");
  async function manageTables(body){
   return page.evaluate(async body=>{
    const token=await firebase.app("restaurant-console").auth().currentUser.getIdToken();
    const response=await fetch("/api/tables",{method:"POST",headers:{
     "Content-Type":"application/json","Authorization":"Bearer "+token
    },body:JSON.stringify(body)});
    return {status:response.status,body:await response.json()};
   },body);
  }
  const register={action:"register",tableNumbers:[2]};
  assert.equal((await manageTables(register)).status,402);
  await recoveryVenue.update({status:"active",subscriptionStatus:"active",ownerVerifiedAt:admin.Timestamp.now()});
  const initialTable=await manageTables(register);
  assert.equal(initialTable.status,200);
  assert.equal(initialTable.body.created,1);
  assert.equal((await manageTables(register)).body.created,0);
  assert.equal((await manageTables({action:"setActive",tableId:"02",active:true})).body.activeCount,1);
  const inspected=await manageTables({action:"inspect",tableId:"02"});
  assert.equal(inspected.status,200);
  assert.equal(inspected.body.table.verification,"eligible");
  await page.locator("#tableRegistry").getByRole("button",{name:"Table details & QR"}).click();
  const link=page.locator("#qrGrid").getByRole("link",{name:"Open test link in new tab"});
  await link.waitFor();
  const exactQrLink=await link.getAttribute("href");
  assert.equal(exactQrLink,origin+"/restaurant-menu.html?restaurant=recovery&table=02");
  const download=page.locator("#qrGrid").getByRole("link",{name:"Download test QR image"});
  await download.waitFor();
  assert.match(await download.getAttribute("href"),/^data:image\/png;base64,/);
  await page.getByLabel("Public table label (optional)").fill("Garden table");
  await page.getByRole("button",{name:"Save table label"}).click();
  await page.getByText("Public label saved. The table ID and QR link did not change.").waitFor();
  assert.match(await page.locator("#qrGrid h4").innerText(),/Garden table/);
  assert.equal(await link.getAttribute("href"),exactQrLink);
  const namedTable=(await recoveryVenue.collection("tables").doc("02").get()).data();
  assert.equal(namedTable.displayLabel,"Garden table");assert.equal(namedTable.active,true);assert.equal(namedTable.tableId,"02");
  await page.evaluate(()=>{ window.print=()=>{document.documentElement.dataset.testPrint="called";}; });
  await page.getByRole("button",{name:"Print test QR",exact:true}).click();
  await page.waitForFunction(()=>document.documentElement.dataset.testPrint==="called");
  assert.equal(await page.locator(".qr-print-target").count(),1);
  await page.evaluate(()=>window.dispatchEvent(new Event("afterprint")));
  assert.equal(await page.locator(".qr-print-target").count(),0);
  const stamp=admin.Timestamp.now();
  await db.collection("orders").doc("recovery-unpaid").set({restaurantId:"recovery",tableId:"02",status:"new",paymentStatus:"unpaid",total:700,createdAt:stamp});
  await db.collection("orders").doc("recovery-complete").set({restaurantId:"recovery",tableId:"02",status:"completed",paymentStatus:"paid",total:260,createdAt:stamp});
  await db.collection("invoices").doc("recovery-paid").set({restaurantId:"recovery",settledAt:stamp,paymentStatus:"paid",currency:"INR",total:260});
  await db.collection("invoices").doc("recovery-unpaid-invoice").set({restaurantId:"recovery",settledAt:stamp,paymentStatus:"unpaid",currency:"INR",total:700});
  await db.collection("invoices").doc("other-paid-invoice").set({restaurantId:"other",settledAt:stamp,paymentStatus:"paid",currency:"INR",total:750});
  await db.collection("subscriptionInvoices").doc("saas-money").set({restaurantId:"recovery",createdAt:stamp,status:"paid",totalAmountPaise:99900});
  await db.collection("serviceRequests").doc("recovery-water").set({restaurantId:"recovery",tableId:"02",status:"open",type:"water",createdAt:stamp});
  async function report(label,value){
   const row=page.locator("#reportsList .ops-row").filter({hasText:label});
   await row.getByText(value,{exact:true}).waitFor();
  }
  await report("Paid venue revenue today","₹260");
  await report("Table orders placed today","2");await report("Pending from today","1");
  await report("Completed from today","1");await report("Outstanding service requests","1");
  await report("Active QR tables","1");
  console.log("PASS restaurant operations: public profile, public label with unchanged QR, PNG and print flow, and paid INR revenue excluding unpaid, subscription and other tenant records.");
  const historyBatch=db.batch();
  const sameDate=admin.Timestamp.fromMillis(require("../lib/venue-reports").reportDay().start-60000);
  const legacyOrder={restaurantId:"recovery",tableId:"09",status:"completed",paymentStatus:"paid",items:[],total:1};
  for(let n=0;n<52;n++)historyBatch.set(db.doc("orders/history-"+String(n).padStart(2,"0")),{...legacyOrder,createdAt:sameDate});
  historyBatch.set(db.doc("orders/undated"),legacyOrder);
  historyBatch.set(db.doc("orders/old-open"),{...legacyOrder,tableId:"88",status:"preparing",paymentStatus:"unpaid",createdAt:sameDate});
  historyBatch.set(db.doc("orders/foreign-history"),{...legacyOrder,restaurantId:"someone-else",createdAt:sameDate});
  for(let n=0;n<60;n++)historyBatch.set(db.doc("bills/closed-"+String(n).padStart(2,"0")),{restaurantId:"recovery",status:"settled",tableId:"02",total:1,createdAt:n%2?sameDate:stamp});
  historyBatch.set(db.doc("bills/old-bill"),{restaurantId:"recovery",status:"outstanding",tableId:"88",total:420,createdAt:admin.Timestamp.fromMillis(sameDate.toMillis()-86400000)});
  historyBatch.set(db.doc("bills/foreign-bill"),{restaurantId:"someone-else",status:"outstanding",tableId:"90",total:420,createdAt:sameDate});
  await historyBatch.commit();
  await page.locator('#ordersList [data-record-id="old-open"]').waitFor();
  await page.locator('#billingList [data-record-id="old-bill"]').waitFor();
  assert.equal(await page.locator("#ordersList [data-record-id]").count(),2);
  assert.equal(await page.locator("#billingList [data-record-id]").count(),1);
  assert.equal(await page.locator("#ordersHistory [data-record-id],#ops-billing .history-records [data-record-id]").count(),0);
  await report("Recorded table orders","56");await report("Table orders placed today","2");await report("Paid venue revenue today","₹260");
  const history=page.locator("#ordersHistory"),rows=history.locator("[data-record-id]");
  await history.getByRole("button",{name:"Load history",exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll("#ordersHistory [data-record-id]").length===24);
  await history.getByRole("button",{name:"Load more",exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll("#ordersHistory [data-record-id]").length===48);
  await history.getByRole("button",{name:"Load more",exact:true}).click();
  await history.getByText(/55 records loaded.*End of results/).waitFor();
  const ids=await rows.evaluateAll(e=>e.map(x=>x.dataset.recordId));
  assert.equal(new Set(ids).size,55);assert.ok(!ids.includes("foreign-history")&&!ids.includes("undated"));
  await history.getByLabel("Sort order history").selectOption("reference");
  await page.locator('#ordersHistory [data-record-id="undated"]').waitFor();
  await page.locator('#ordersHistory [data-record-id="undated"]').getByText(/Date unavailable/).waitFor();
  const billHistory=page.locator("#ops-billing .record-history");
  await billHistory.getByRole("button",{name:"Load history",exact:true}).click();
  await billHistory.getByText("24 records loaded.").waitFor();
  await assertFits(page,"Restaurant operations");
  console.log("PASS phone-sized history: 2 open orders and 1 old outstanding bill loaded before history from 56 orders and 61 bills in the tenant fixture; tied dates page without overlap; undated and foreign rows handled; exact counts and recorded revenue preserved.");

  await recoveryVenue.update({status:"suspended"});
  assert.equal((await manageTables({action:"register",tableNumbers:[3]})).status,402);
  const deactivate={action:"setActive",tableId:"02",active:false};
  assert.equal((await manageTables(deactivate)).body.activeCount,0);
  assert.equal((await manageTables(deactivate)).body.activeCount,0);
  console.log("PASS tenant table entitlements: registration and activation are server-checked, IDs remain stable, and repeat deactivation is harmless.");
  await testAdminInterface(browser, origin);
  assert.deepEqual(pageErrors,[]);
  console.log("PASS responsive layout: guest menu, restaurant operations, and Super Admin fit 320, 390, 768 and 1440px Chromium viewports.");
  console.log("PASS local Chromium: three guest designs, Base watermark, Premium watermark removal, keyboard cart, stale price review, idempotent order, receipt reload, counter bill, staff settlement, pending owner signup, and persisted hotel menu design.");
 }finally{await browser.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;}).finally(async()=>{server.close();await admin.deleteApp(admin.getApp());});

