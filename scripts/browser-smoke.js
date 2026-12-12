"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const path=require("node:path");
const http=require("node:http");
const { chromium }=require("playwright-core");
const admin=require("../lib/firebase-admin");

const root=path.resolve(__dirname,"..");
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
const handlers={"/api/orders":require("../api/orders"),"/api/service-requests":require("../api/service-requests"),"/api/bills/settle":require("../api/bills/settle"),"/api/billing/create-subscription":require("../api/billing/create-subscription")};
const safeStatic=/^\/(index\.html|restaurant-portal\.html|restaurant-portal\.js|restaurant-menu\.html|restaurant-menu\.js|staff\.html|customer-greetings\.js|greetings-portal\.js|firebase-config\.js|menu-designs\.css|hotel-portal\.css|admin\.html|admin\.js|admin-sw\.js|admin-icon\.svg|admin\.webmanifest|control-room\.css)$/;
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
  if(!webConfig&&!safeStatic.test(url.pathname)){res.writeHead(404);res.end();return;}
  const type=webConfig||url.pathname.endsWith(".js")?"application/javascript":url.pathname.endsWith(".css")?"text/css":url.pathname.endsWith(".svg")?"image/svg+xml":url.pathname.endsWith(".webmanifest")?"application/manifest+json":"text/html; charset=utf-8";
  res.setHeader("content-type",type);
  if(webConfig){
    const [host,port]=firestore.split(":");
    res.end(`window.FIREBASE_CONFIG={apiKey:"emulator-test-key",authDomain:"localhost",projectId:${JSON.stringify(projectId)}};
      const originalFirebaseInit = firebase.initializeApp.bind(firebase);
      firebase.initializeApp = (...args) => {
        const app = originalFirebaseInit(...args);
        if (typeof firebase.auth === "function") firebase.auth().useEmulator(${JSON.stringify("http://"+auth)}, {disableWarnings:true});
        firebase.firestore().useEmulator(${JSON.stringify(host)}, ${Number(port)});
        return app;
      };`);
  }else res.end(await fs.readFile(path.join(root,url.pathname.slice(1))));
 }catch(e){res.statusCode=500;res.end(JSON.stringify({error:e.message}));}
});

async function run(){
 const venue=db.doc("restaurants/browsersmoke");
 await venue.set({name:"Aureline House",propertyType:"Hotel dining room",status:"active",subscriptionStatus:"active",planId:"starter",ownerVerifiedAt:admin.Timestamp.now()});
 await db.doc("restaurants/browsersmoke/tables/01").set({active:true,tableNumber:1});
 await db.doc("restaurants/browsersmoke/menuItems/dish").set({name:"Rice bowl",category:"Main courses",description:"Golden shallots, curry leaf and a light coconut broth.",price:100,available:true});
 await db.doc("restaurants/browsersmoke/menuItems/paneer").set({name:"Charred paneer",category:"Small plates",description:"Tamarind glaze, lemon labneh and toasted coriander.",price:690,available:true});
 await db.doc("restaurants/browsersmoke/menuItems/tart").set({name:"Saffron custard tart",category:"Desserts",description:"Pistachio praline and a spoonful of citrus cream.",price:520,available:true});
 const captures=process.env.QR_DESIGN_SCREENSHOTS;
 if(captures)await fs.mkdir(captures,{recursive:true});
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const origin="http://127.0.0.1:"+server.address().port;
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:["--no-sandbox"]});
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:844}});
  await ctx.route(/^https?:\/\//,async route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin || url.host===firestore || url.host===auth) return route.continue();
    const sd=url.hostname==="www.gstatic.com"&&path.basename(url.pathname);
    if(sd&&/^firebase-(app|auth|firestore)-compat\.js$/.test(sd))return route.fulfill({
      path:path.join(root,"node_modules","firebase",sd),contentType:"application/javascript"
    });
    return route.abort();
  });
  const page=await ctx.newPage();
  const pageErrors=[];
  page.on("pageerror",e=>pageErrors.push(e.message));
  const menuUrl=origin+"/restaurant-menu.html?restaurant=browsersmoke&table=01";
  await page.goto(origin+"/");
  await page.waitForURL(origin+"/restaurant-portal.html");
  await page.goto(origin+"/?table=01");
  await page.getByRole("heading",{name:"Table QR link unavailable"}).waitFor();
  await page.goto(origin+"/?table=01&restaurant=browsersmoke");
  await page.waitForURL(menuUrl);
  await page.getByText("Rice bowl",{exact:true}).waitFor();
  console.log("PASS legacy printed root QR: exact venue and table preserved, incomplete link stopped, plain root opens hotel portal.");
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
  page.once("dialog",d=>d.dismiss());
  await page.locator("#billBtn").click();
  await page.getByText(/Bill requested. Current unpaid total/).waitFor();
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
  await page.getByText(/waiting at least 3 minutes/).waitFor();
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
  const ownerVenue=(await db.collection("restaurants").where("name","==","Linden Court").get()).docs[0];
  assert.equal(ownerVenue.data().status,"pending");
  await page.locator("#menuDesign").selectOption("botanical");
  await page.locator("#saveMenuDesign").click();
  await page.waitForFunction(()=>document.querySelector("#menuDesignMessage")?.textContent.includes("Design saved"));
  assert.equal((await ownerVenue.ref.get()).data().menuDesign,"botanical");
  await page.reload();
  await page.waitForFunction(()=>document.querySelector("#menuDesign")?.value==="botanical");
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
  await page.waitForFunction(()=>!firebase.auth().currentUser);
  await page.reload();
  await page.locator("#authView").waitFor({state:"visible"});
  assert.equal(await page.locator("#appView").isVisible(),false);
  assert.equal(await page.locator("#userLabel").innerText(),"");
  assert.equal(await page.locator("#editRestaurantName").inputValue(),"");
  const second=await admin.getAuth().createUser({email:"recovery@qrmenus.example",password:"emulator-only-password3",emailVerified:true});
  await page.locator("#loginEmail").fill("recovery@qrmenus.example");
  await page.locator("#loginPassword").fill("emulator-only-password3");
  await page.locator("#login").click();
  await page.locator("#retryWorkspace").waitFor();
  await page.getByText(/You are still signed in, but your restaurant workspace could not load/).waitFor();
  assert.equal(await page.evaluate(()=>firebase.auth().currentUser.email),"recovery@qrmenus.example");
  assert.equal(await page.locator("#appView").isVisible(),false);
  const recoveryVenue=db.collection("restaurants").doc("recovery");
  await recoveryVenue.set({name:"Recovery House",ownerUid:second.uid,status:"pending",subscriptionStatus:"inactive"});
  await recoveryVenue.collection("members").doc(second.uid).set({role:"owner",uid:second.uid});
  await db.collection("userProfiles").doc(second.uid).set({restaurantId:"recovery"});
  await page.locator("#retryWorkspace").click();
  await page.locator("#appView").waitFor();
  assert.equal(await page.locator("#welcome").innerText(),"Recovery House");
  assert.equal(await page.locator("#retryWorkspace").count(),0);
  assert.equal(await page.locator("#menuDesign").inputValue(),"signature");
  await page.reload();
  await page.locator("#appView").waitFor();
  assert.equal(await page.locator("#welcome").innerText(),"Recovery House");
  assert.equal(await page.locator("#userLabel").innerText(),"recovery@qrmenus.example");
  console.log("PASS workspace session: signup persistence, explicit logout clears tenant state, missing workspace preserves login, retry recovers, second tenant survives reload.");
  assert.deepEqual(pageErrors,[]);
  console.log("PASS local Chromium: three guest designs, Base watermark, Premium watermark removal, keyboard cart, stale price review, idempotent order, receipt reload, counter bill, staff settlement, pending owner signup, and persisted hotel menu design.");
 }finally{await browser.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;}).finally(async()=>{server.close();await admin.deleteApp(admin.getApp());});
