"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {dayMs,nextMonth,statusOf,renewalQueue,sandboxBillingEnabled}=require("../lib/manual-subscriptions");
const {subscriptionEntitled}=require("../lib/pilot-access");
const {subscriptionMetrics}=require("../lib/platform-admin-ops");

test("manual monthly plans honor local-midnight dates and end-of-month renewal anchors",()=>{
  assert.equal(nextMonth("2027-01-31"),"2027-02-28");
  assert.equal(nextMonth("2027-02-28",31),"2027-03-31");
  assert.equal(nextMonth("2028-01-31"),"2028-02-29");
  assert.equal(nextMonth("2026-12-31"),"2027-01-31");
  assert.ok(Number.isNaN(dayMs("2026-02-30")));
  assert.equal(dayMs("2026-12-12"),Date.parse("2026-12-11T18:30:00Z"));
});
test("manual start, grace, expiry and suspension enforce the same boundaries",()=>{
  const sub={billingMode:"manual",status:"active",coverageStarts:"2026-12-12",renewsOn:"2027-01-12",graceDays:2};
  const ts=d=>({toMillis:()=>dayMs(d)});
  const venue={billingMode:"manual",subscriptionStatus:"active",subscriptionStartsAt:ts("2026-12-12"),subscriptionAccessUntil:ts("2027-01-14")};
  for(const [t,state,open] of [["2026-12-11","scheduled",false],["2026-12-12","active",true],["2027-01-12","grace",true],["2027-01-14","expired",false]]){
    assert.equal(statusOf(sub,dayMs(t)),state);assert.equal(subscriptionEntitled(venue,dayMs(t)),open);
  }
  assert.equal(subscriptionEntitled({billingMode:"manual",subscriptionStatus:"active"}),false);
  assert.equal(statusOf({...sub,status:"suspended"},dayMs("2027-01-12")),"suspended");
  assert.equal(subscriptionEntitled({subscriptionStatus:"active"}),true,"legacy terms keep prior behavior");
});
test("owner renewal reminders use a stable seven-day window; only recorded INR counts as revenue",()=>{
  const now=dayMs("2026-12-12"),venues=new Map(["up","old","future","archived","suspended"].map(x=>[x,{name:x,status:x==="archived"?"removed":"active"}]));
  const active={billingMode:"manual",status:"active",coverageStarts:"2026-11-12",graceDays:1};
  const rows=[["up","2026-12-19"],["old","2026-12-12"],["future","2026-12-20"],["archived","2026-12-13"],["suspended","2026-12-13"]]
    .map(([id,renewsOn])=>({...active,id,renewsOn,...(id==="suspended"?{status:"suspended"}:{})}));
  assert.deepEqual(renewalQueue(rows,venues,now).map(r=>[r.restaurantId,r.kind]),[["old","overdue"],["up","upcoming"]]);
  const due={...rows[1],currentPeriodEnd:new Date(dayMs("2026-12-12"))};
  const paid={status:"paid",currency:"INR",totalAmountPaise:39900,paidAt:new Date(now)};
  const summary=subscriptionMetrics([due],[paid,{...paid,status:"unpaid"},{...paid,currency:"USD"}],now);
  assert.equal(summary.overdueSubscriptions,1);
  assert.equal(summary.monthSubscriptionRevenueRupees,399);
});
test("gateway sandbox fails closed unless correctly configured in isolated Preview",()=>{
  const app={projectId:"demo-qr-menus-rules",apiKey:"fixture",authDomain:"fixture.invalid",appId:"app-fixture"};
  const env={QR_DEPLOYMENT_MODE:"staging",VERCEL_ENV:"preview",TABLEREACH_BILLING_MODE:"sandbox",
    QR_LIVE_FIREBASE_PROJECT:"qr-menus-live-fixture",FIREBASE_WEB_CONFIG:JSON.stringify(app),
    RAZORPAY_KEY_ID:"rzp_test_fixture",RAZORPAY_KEY_SECRET:"fixture-secret",RAZORPAY_WEBHOOK_SECRET:"fixture-webhook"};
  assert.equal(sandboxBillingEnabled(env),true);
  for(const override of [
    {QR_DEPLOYMENT_MODE:"production"},{QR_DEPLOYMENT_MODE:"preview"},{VERCEL_ENV:"production"},
    {VERCEL_ENV:undefined},{TABLEREACH_BILLING_MODE:"manual"},{RAZORPAY_KEY_ID:"rzp_live_fixture"},
    {RAZORPAY_KEY_SECRET:" "},{RAZORPAY_WEBHOOK_SECRET:undefined},{QR_LIVE_FIREBASE_PROJECT:app.projectId},
    {FIREBASE_WEB_CONFIG:"broken"}
  ])assert.equal(sandboxBillingEnabled({...env,...override}),false);
});

test("scheduled owner digest is opt-in, production-only and private",async()=>{
  const {cronCredentials,sendOwnerEmail}=require("../lib/renewal-notifier"),{ADMIN_EMAIL}=require("../lib/admin-auth");
  const secret="test-only-owner-cron-credential";
  const env={TABLEREACH_RENEWAL_EMAIL:"enabled",QR_DEPLOYMENT_MODE:"production",VERCEL_ENV:"production",
    CRON_SECRET:secret,RESEND_API_KEY:"test_only",BILL_EMAIL_FROM:"billing@example.invalid"};
  assert.equal(cronCredentials({}, "Bearer "+secret),404);
  assert.equal(cronCredentials({...env,VERCEL_ENV:"preview"},"Bearer "+secret),404);
  assert.equal(cronCredentials({...env,CRON_SECRET:"short"},"Bearer short"),503);
  assert.equal(cronCredentials(env,"Bearer wrong"),401);
  assert.equal(cronCredentials(env,"Bearer "+secret),200);
  await sendOwnerEmail({date:"2026-12-12",counts:{upcoming:2,overdue:1},env,fetcher:async(url,request)=>{
    assert.equal(url,"https://api.resend.com/emails");
    const body=JSON.parse(request.body);
    assert.deepEqual(body.to,[ADMIN_EMAIL]);
    assert.match(body.text,/Upcoming renewals.*2/);
    assert.match(body.text,/Overdue renewals: 1/);
    assert.equal(request.headers["Idempotency-Key"],"tablereach-renewals-2026-12-12");
    return {ok:true,json:async()=>({id:"fixture"})};
  }});
});
