"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const webhook=require("../api/whatsapp-webhook");
process.env.WHATSAPP_APP_SECRET="unit-test-secret";
process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN="unit-test-verify";

async function invoke(req){
 const res={statusCode:200,headers:{},status(code){this.statusCode=code;return this;},setHeader(name,value){this.headers[name]=value;return this;},end(value){this.body=value;}};
 await webhook(req,res);return res;
}
function stream(body){return {[Symbol.asyncIterator]:async function*(){yield Buffer.from(body);}};}

test("Meta webhook verification returns the challenge only for the configured token",async()=>{
 const ok=await invoke({method:"GET",query:{"hub.mode":"subscribe","hub.verify_token":"unit-test-verify","hub.challenge":"challenge-123"}});
 assert.equal(ok.statusCode,200);assert.equal(ok.body,"challenge-123");
 const denied=await invoke({method:"GET",query:{"hub.mode":"subscribe","hub.verify_token":"wrong","hub.challenge":"challenge-123"}});
 assert.equal(denied.statusCode,403);
});

test("WhatsApp status webhook rejects missing or invalid signatures",async()=>{
 const body=JSON.stringify({entry:[]});
 const missing=await invoke({...stream(body),method:"POST",headers:{}});
 assert.equal(missing.statusCode,401);
 const invalid=await invoke({...stream(body),method:"POST",headers:{"x-hub-signature-256":"sha256="+"0".repeat(64)}});
 assert.equal(invalid.statusCode,401);
});

test("WhatsApp status webhook accepts a valid signed empty notification",async()=>{
 const body=JSON.stringify({entry:[]});
 const signature="sha256="+crypto.createHmac("sha256",process.env.WHATSAPP_APP_SECRET).update(body).digest("hex");
 const result=await invoke({...stream(body),method:"POST",headers:{"x-hub-signature-256":signature}});
 assert.equal(result.statusCode,200);assert.deepEqual(JSON.parse(result.body),{received:true,processed:0});
});
