"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {configIssues,inlineScripts,checkSource}=require("../scripts/release-preflight");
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
test("inline syntax check covers classic and module scripts, but not sources or data blocks",()=>{
 const scripts=inlineScripts(`<!--<script>not JavaScript</script>-->
   <script src="/loaded.js">not JavaScript</script>
   <script type="application/ld+json">{"hello":"world"}</script>
   <script type="module">export const demo = 1;</script>
   <script data-src="not-external">const valid = "hello";</script>
   <script>const broken = ;</script>`);
 assert.deepEqual(scripts.map(s=>s.module),[true,false,false]);
 assert.deepEqual(scripts.map(s=>s.line),[4,5,6]);
 assert.doesNotThrow(()=>checkSource(scripts[0].code,scripts[0].module));
 assert.doesNotThrow(()=>checkSource(scripts[1].code));
 assert.throws(()=>checkSource(scripts[2].code));
});
test("scoped preflight rejects an incorrect mode, cloud environment and live Firebase marker",()=>{
 const issues=configIssues({env:{QR_DEPLOYMENT_MODE:"preview",VERCEL_ENV:"production",QR_LIVE_FIREBASE_PROJECT:"wrong-marker"},
   browser:{projectId:"stage-fixture"},productionProject:"live-fixture",scope:"preview"});
 assert.equal(issues.filter(s=>/does not match/.test(s)).length,3);
});
