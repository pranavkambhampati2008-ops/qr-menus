"use strict";
const crypto = require("node:crypto");
const { limiterKey } = require("./guest-controls");
const idOk = x => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const ttl=15*60;
const sign=(key,id,expires)=>crypto.createHmac("sha256",key).update("qr-paid-document/v1|"+id+"|"+expires).digest("hex");
function linkFor(invoiceId, env=process.env, now=Date.now()) {
  const key=limiterKey(env);
  let base; try { base=new URL(env.APP_BASE_URL); } catch { throw Error("Missing HTTPS receipt origin."); }
  if (!key||!idOk(invoiceId)||base.protocol!=="https:"||base.username||base.password||
      base.pathname!=="/"||base.search||base.hash) throw Error("Receipt link is not configured.");
  const until=Math.floor(now/1000)+ttl;
  const u=new URL("/api/bills/settle",base);
  u.search=new URLSearchParams({receipt:invoiceId,until:String(until),proof:sign(key,invoiceId,until)}).toString();
  return u.toString();
}
function authorized(query, env=process.env, now=Date.now()) {
  const id=query.get("receipt"),proof=query.get("proof"),raw=query.get("until");
  const end=Number(raw), current=Math.floor(now/1000),key=limiterKey(env);
  if(!key||!idOk(id)||!idOk(proof)||!Number.isSafeInteger(end)||end<=current||end-current>ttl||
     String(end)!==raw) return null;
  const expected=Buffer.from(sign(key,id,end),"hex");
  return crypto.timingSafeEqual(expected,Buffer.from(proof,"hex"))?id:null;
}
module.exports={linkFor,authorized};
