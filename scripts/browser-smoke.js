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
const handlers={"/api/orders":require("../api/orders"),"/api/service-requests":require("../api/service-requests"),"/api/bills/settle":require("../api/bills/settle")};
const safeStatic=/^\/(index\.html|restaurant-portal\.html|restaurant-portal\.js|restaurant-menu\.html|restaurant-menu\.js|staff\.html|customer-greetings\.js|greetings-portal\.js|firebase-config\.js)$/;
const server=http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,"http://localhost");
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
  res.setHeader("content-type",webConfig||url.pathname.endsWith(".js")?"application/javascript":"text/html; charset=utf-8");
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
 await db.doc("restaurants/browsersmoke").set({name:"Browser Smoke Kitchen",status:"active",subscriptionStatus:"active",ownerVerifiedAt:admin.Timestamp.now()});
 await db.doc("restaurants/browsersmoke/tables/01").set({active:true,tableNumber:1});
 await db.doc("restaurants/browsersmoke/menuItems/dish").set({name:"Rice bowl",category:"Mains",price:100,available:true});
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
  await page.goto(origin+"/restaurant-menu.html?restaurant=browsersmoke&table=01");
  await page.getByText("Rice bowl",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Add",exact:true}).click();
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
  for(const [id,value] of Object.entries({restaurantName:"Pending Smoke Kitchen",signupEmail:"fixture@qrmenus.example",signupPassword:"emulator-only-password1",contactName:"Test owner",city:"Fixture City"})) {
    await page.locator("#"+id).fill(value);
  }
  await page.locator("#signup").click();
  try { await page.getByText(/APPROVAL PENDING/).waitFor(); }
  catch (error) { console.error("Owner signup fixture:", await page.locator("#authMsg").textContent()); throw error; }
  await page.getByText(/Verification email sent/).waitFor();
  assert.equal((await db.collection("restaurants").where("name","==","Pending Smoke Kitchen").get()).docs[0].data().status,"pending");
  assert.deepEqual(pageErrors,[]);
  console.log("PASS local Chromium: mobile guest order, stale price review, receipt reload, counter bill, overdue staff alert, emulated settlement, pending owner signup and emulator verification mail.");
 }finally{await browser.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;}).finally(async()=>{server.close();await admin.deleteApp(admin.getApp());});
