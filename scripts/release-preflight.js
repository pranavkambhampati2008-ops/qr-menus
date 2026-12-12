"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { targetConfig } = require("../lib/firebase-target");
const { sandboxBillingEnabled } = require("../lib/manual-subscriptions");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const ROOT = path.resolve(__dirname, "..");
const truth = value => typeof value === "string" && value.trim().length > 0;
const LAUNCH_KEYS = [
  "APP_BASE_URL", "FIREBASE_SERVICE_ACCOUNT", "FIREBASE_WEB_CONFIG", "QR_DEPLOYMENT_MODE", "QR_LIVE_FIREBASE_PROJECT", "GUEST_RATE_LIMIT_KEY"
];
const PROVIDER_KEYS=[
  ["RESEND_API_KEY", "BILL_EMAIL_FROM"],
  ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_BILL_TEMPLATE_NAME", "WHATSAPP_APP_SECRET", "WHATSAPP_WEBHOOK_VERIFY_TOKEN"]
];
function walk(folder) {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap(dir => {
    const target = path.join(folder,dir.name);
    return dir.isDirectory() ? walk(target) : [target];
  });
}
function configIssues({ env, browser, productionProject, scope }) {
  const issues=[];
  if (!["preview","production"].includes(scope)) return ["Use --scope=preview or --scope=production."];
  for (const key of LAUNCH_KEYS) if (!truth(env[key])) issues.push(key+" is not set.");
  if (env.QR_DEPLOYMENT_MODE !== (scope==="preview" ? "staging" : "production")) issues.push("Firebase release mode does not match the requested deployment scope.");
  if (env.VERCEL_ENV && env.VERCEL_ENV!==scope) issues.push("Vercel environment does not match the requested deployment scope.");
  if (truth(env.QR_LIVE_FIREBASE_PROJECT) && env.QR_LIVE_FIREBASE_PROJECT!==productionProject) issues.push("The live Firebase project marker does not match this repository.");
  if(env.TABLEREACH_BILLING_MODE==="sandbox"){
    if(scope!=="preview"||!sandboxBillingEnabled({...env,VERCEL_ENV:env.VERCEL_ENV||scope}))issues.push("Sandbox billing requires an isolated Preview and test credentials.");
    for(const key of ["RAZORPAY_KEY_ID","RAZORPAY_KEY_SECRET","RAZORPAY_WEBHOOK_SECRET"]){
      if(!truth(env[key]))issues.push(key+" is not set for the sandbox.");
    }
  }
  if(env.TABLEREACH_RENEWAL_EMAIL==="google-pull"){
    if(scope!=="production")issues.push("Keep the owner renewal summary disabled in Preview.");
    if(!/^[a-f0-9]{64}$/i.test(env.RENEWAL_SUMMARY_SECRET||""))issues.push("Set a 32-byte random owner renewal summary secret as hex.");
  }
  if(env.TABLEREACH_RENEWAL_EMAIL==="enabled"){
    if(scope!=="production")issues.push("Keep outbound renewal reminders disabled in Preview.");
    if(typeof env.CRON_SECRET!=="string"||env.CRON_SECRET.length<24)issues.push("Set a strong CRON_SECRET for the renewal job.");
    if(!truth(env.RESEND_API_KEY)||!truth(env.BILL_EMAIL_FROM))issues.push("Renewal email requires a configured and verified sender.");
  }
  if(truth(env.TABLEREACH_BILLING_MODE)&&!["manual","sandbox"].includes(env.TABLEREACH_BILLING_MODE))issues.push("Choose a supported billing mode.");
  for(const group of PROVIDER_KEYS)if(group.some(k=>truth(env[k])))for(const key of group){
    if(!truth(env[key]))issues.push(key+" is missing from a partially configured receipt delivery channel.");
  }
  if (env.FIRESTORE_EMULATOR_HOST || env.FIREBASE_AUTH_EMULATOR_HOST) issues.push("Remove emulator environment variables.");
  if (truth(env.APP_BASE_URL)) {
    try {
      const u=new URL(env.APP_BASE_URL);
      if (u.protocol!=="https:"||u.username||u.password||!u.hostname.includes(".")||u.pathname!=="/"||u.search||u.hash) throw Error();
    } catch { issues.push("APP_BASE_URL must be a public HTTPS origin with no path or credentials."); }
  }
  if (truth(env.GUEST_RATE_LIMIT_KEY)&&!/^[a-f0-9]{64}$/i.test(env.GUEST_RATE_LIMIT_KEY)) issues.push("GUEST_RATE_LIMIT_KEY must be 32 random bytes written as 64 hex characters.");
  if (scope==="preview"&&browser.projectId===productionProject) issues.push("This browser config points at production. Use a separate staging Firebase Web App.");
  if (scope==="production"&&browser.projectId!==productionProject) issues.push("Set the approved production Firebase Web App before a production rollout.");
  if (truth(env.FIREBASE_SERVICE_ACCOUNT)) {
    try {
      const a=JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
      if (a.type!=="service_account"||!truth(a.client_email)||!truth(a.project_id)) throw Error();
      crypto.createPrivateKey(a.private_key);
      if (a.project_id!==browser.projectId) issues.push("The Firebase service account and Web App project IDs differ.");
    } catch { issues.push("FIREBASE_SERVICE_ACCOUNT is not a valid service-account JSON credential."); }
  }
  if (truth(env.RAZORPAY_KEY_ID)) {
    if (!/^rzp_test_/.test(env.RAZORPAY_KEY_ID)) issues.push("This release accepts Razorpay test keys only.");
  }
  if(env.ALLOW_LIVE_SUBSCRIPTIONS==="1") issues.push("This pilot build cannot allow live subscriptions.");
  return issues;
}
function inlineScripts(html){
  const scripts=[];
  const types=new Set(["","module","text/javascript","application/javascript","text/ecmascript","application/ecmascript"]);
  const script=/<script\b((?:"[^"]*"|'[^']*'|[^"'<>])*)>([\s\S]*?)<\/script\s*>/gi;
  for(const m of html.replace(/<!--([\s\S]*?)-->/g,s=>s.replace(/[^\n]/g," ")).matchAll(script)){
    const attrs=new Map(Array.from(m[1].matchAll(/(?:^|\s)([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g),
      a=>[a[1].toLowerCase(),a[2]??a[3]??a[4]??""]));
    const type=(attrs.get("type")||"").trim().toLowerCase();
    if(!attrs.has("src") && types.has(type) && m[2].trim())scripts.push({code:m[2],module:type==="module",line:html.slice(0,m.index).split("\n").length});
  }
  return scripts;
}
function checkSource(source,module=false){
  execFileSync(process.execPath,["--check",...(module?["--input-type=module"]:[]),"-"],{input:source,stdio:"pipe"});
}
function main(){
  const issues=[];
  const [major,minor]=process.versions.node.split(".").map(Number);
  if (major!==24||minor<12) issues.push("Use Node.js 24.12 or later within major 24.");
  if(!fs.existsSync(path.join(ROOT,"package-lock.json"))) issues.push("The dependency lockfile is missing.");
  const endpoints=walk(path.join(ROOT,"api")).filter(p=>p.endsWith(".js"));
  if(endpoints.length>12) issues.push("Vercel Hobby allows at most 12 functions in this repository layout.");
  for(const file of [...fs.readdirSync(ROOT).filter(n=>n.endsWith(".js")).map(n=>path.join(ROOT,n)),
    ...["api","lib","scripts","test"].flatMap(folder=>walk(path.join(ROOT,folder)).filter(p=>p.endsWith(".js")))]){
    try{execFileSync(process.execPath,["--check",file],{stdio:"pipe"});}
    catch{issues.push("JavaScript syntax check failed: "+path.relative(ROOT,file));}
  }
  let inlineCount=0;
  for(const name of fs.readdirSync(ROOT).filter(n=>n.endsWith(".html"))){
    for(const script of inlineScripts(fs.readFileSync(path.join(ROOT,name),"utf8"))){
      ++inlineCount;
      try{checkSource(script.code,script.module);}
      catch{issues.push("Inline JavaScript syntax check failed: "+name+":"+script.line);}
    }
  }
  for(const file of walk(path.join(ROOT,"ops")).filter(p=>p.endsWith(".gs"))){
    try{checkSource(fs.readFileSync(file,"utf8"));}
    catch{issues.push("Apps Script syntax check failed: "+path.relative(ROOT,file));}
  }
  const scopeArg=process.argv.find(s=>s.startsWith("--scope="));
  if(scopeArg){
    const scope=scopeArg.split("=")[1];
    const fix=JSON.parse(fs.readFileSync(path.join(ROOT,".firebaserc"),"utf8"));
    let web={};
    try{web=targetConfig(process.env);}catch(error){issues.push(error.message);}
    issues.push(...configIssues({env:process.env,browser:web,productionProject:fix.projects.default,scope}));
  }
  console.log(JSON.stringify({ repositoryChecks: issues.length ? "blocked" : "passed", apiFunctions:endpoints.length,inlineScripts:inlineCount,
    configuration:scopeArg ? "checked for presence and scope only" : "not checked (pass --scope=preview or --scope=production)",
    providerChecks:"not performed",issues},null,2));
  if(issues.length)process.exitCode=1;
}
if(require.main===module)main();
module.exports={configIssues,inlineScripts,checkSource};
