"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
function run(pathname,search="",hostname="qr-menus-private-preview.vercel.app",navigator={}){
 const events={},calls=[],target={addEventListener:(name,fn)=>{events[name]=fn}};
 vm.runInNewContext(fs.readFileSync(require.resolve("../monitor.js"),"utf8"),{window:target,document:target,location:{hostname,pathname,search},navigator,crypto:require("node:crypto"),fetch:async(url,options)=>calls.push({url,...options})});
 return {events,calls};
}
test("only the public homepage sends analytics and no personal fields are transmitted",()=>{
 const {events,calls}=run("/");
 events.click({target:{closest:()=>({getAttribute:()=>"mailto:private@example.test"})}});
 assert.equal(calls.length,2);assert.equal(JSON.parse(calls[1].body).payload.name,"contact-click");
 assert(!JSON.stringify(calls).includes("private@example.test"));
 for(const c of calls){assert.equal(c.credentials,"omit");assert.equal(c.referrerPolicy,"no-referrer");}
 assert.equal(run("/","?restaurant=secret").calls.length,0);
 assert.equal(run("/","","preview.vercel.app").calls.length,0);
 assert.equal(run("/","",undefined,{globalPrivacyControl:true}).calls.length,0);
});
test("reports are deduplicated and omit raw exceptions and private URLs",()=>{
 const {events,calls}=run("/restaurant-portal.html","?token=secret");
 assert.equal(calls.length,0);
 for(let i=0;i<5;i++)events.error({error:new TypeError("private@example.test"),lineno:48});
 assert.equal(calls.length,1);assert(!/private@example|secret/.test(JSON.stringify(calls)));
 const parts=calls[0].body.trim().split("\n").map(x=>JSON.parse(x));
 assert.equal(parts[0].event_id,parts[2].event_id);assert.equal(parts[2].tags.page,"management");
});
