"use strict";
const fs=require("node:fs");
const path=require("node:path");
const {execFileSync}=require("node:child_process");
const root=path.resolve(__dirname,"..");
const outputDir="tablereach-static";
const publicFiles=Object.freeze([
  "lib/invoice-pdf.js","index.html","restaurant-menu.html","restaurant-portal.html","staff.html","staff-join.html","qr-codes.html","admin.html",
  "admin.js","admin-sw.js","admin-icon.svg","admin.webmanifest","control-room.css","customer-greetings.js","firebase-config.js",
  "greeting-clock.js","greetings-portal.js","hotel-portal.css","menu-designs.css","ordering.js","record-history.js",
  "restaurant-menu.js","restaurant-portal.js","staff-join.js","venue-photos.js","vendor/qrcode.min.js","vendor/qrcode-LICENSE.txt"
]);
function buildPublic(){
  const config=JSON.parse(fs.readFileSync(path.join(root,"vercel.json"),"utf8"));
  if(config.outputDirectory!==outputDir||config.buildCommand!=="npm run build")throw Error("Static build and Vercel configuration differ.");
  const dest=path.join(root,outputDir);
  const stage=fs.mkdtempSync(path.join(root,".tablereach-static-"));
  try{
    for(const file of publicFiles){
      const from=path.join(root,file), to=path.join(stage,file);
      if(!fs.lstatSync(from).isFile()||fs.realpathSync(from)!==from)throw Error("Unexpected public asset: "+file);
      const body=fs.readFileSync(from);
      if(/-----BEGIN [A-Z ]*PRIVATE KEY-----|"private_key"\s*:\s*"[^"]+/.test(body.toString("utf8")))
        throw Error("Refusing to publish private credentials: "+file);
      fs.mkdirSync(path.dirname(to),{recursive:true});
      fs.writeFileSync(to,body);
    }
    if(fs.existsSync(dest)&&!fs.lstatSync(dest).isDirectory())throw Error("Static output path is not a directory.");
    fs.rmSync(dest,{recursive:true,force:true});
    fs.renameSync(stage,dest);
    console.log("Built "+publicFiles.length+" allowlisted public assets. Server functions and internal files are excluded.");
  } finally { fs.rmSync(stage,{recursive:true,force:true}); }
}
if(require.main===module){
  execFileSync(process.execPath,[path.join(__dirname,"release-preflight.js")],{stdio:"inherit"});
  buildPublic();
}
module.exports={outputDir,publicFiles};

if(require.main===module&&process.env.VERCEL_ENV==="production")execFileSync(process.execPath,[path.join(__dirname,"check-table-registry.cjs")],{stdio:"inherit",timeout:45000});
