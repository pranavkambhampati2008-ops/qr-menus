"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {configIssues}=require("../scripts/release-preflight");
test("release checks identify missing values and never echo credentials",()=>{
 const bad="not-a-private-key-secret-fixture";
 const issues=configIssues({env:{FIREBASE_SERVICE_ACCOUNT:bad,APP_BASE_URL:"http://example.com"},browser:{projectId:"demo"},productionProject:"demo",scope:"preview"});
 assert.ok(issues.some(x=>x.includes("GUEST_RATE_LIMIT_KEY")));
 assert.ok(issues.some(x=>x.includes("separate staging Firebase")));
 assert.ok(issues.some(x=>x.includes("public HTTPS")));
 assert.ok(issues.some(x=>x.includes("valid service-account JSON")));
 assert.ok(!JSON.stringify(issues).includes(bad));
});
test("preview recommends only test keys even if live flag was accidentally supplied",()=>{
 const issues=configIssues({env:{RAZORPAY_KEY_ID:"rzp_live_test_fixture",ALLOW_LIVE_SUBSCRIPTIONS:"1"},browser:{projectId:"demo"},productionProject:"production",scope:"preview"});
 assert.ok(issues.some(x=>x.includes("test keys only")));
 assert.ok(issues.some(x=>x.includes("cannot allow live")));
});
