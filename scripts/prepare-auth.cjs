"use strict";
// Vercel can run CommonJS functions with require(ESM) disabled. Compile the
// installed jose package for jwks-rsa alone. Keep jose's native ESM entry for
// all other consumers and do not change Firebase's token validation.
const fs=require("node:fs");
const path=require("node:path");
const {execFileSync}=require("node:child_process");
const {createRequire}=require("node:module");
const root=path.resolve(__dirname,"..");
const check=()=>execFileSync(process.execPath,["--no-experimental-require-module","-e",
  'const auth=require("firebase-admin/auth");if(typeof auth.getAuth!=="function")throw Error("Firebase Auth unavailable")'],
  {cwd:root,stdio:"pipe"});
try{check();}catch(error){
  if(!String(error.stderr).includes("ERR_REQUIRE_ESM")||!String(error.stderr).includes("jose"))throw error;
  const jwks=createRequire(require.resolve("jwks-rsa"));
  const input=jwks.resolve("jose");
  const target=path.resolve(path.dirname(require.resolve("jwks-rsa")),"..","node_modules","jose");
  if(!target.endsWith(path.join("jwks-rsa","node_modules","jose"))||fs.existsSync(target))
    throw Error("Unexpected jwks-rsa layout");
  const npm=process.env.npm_execpath;
  if(!npm)throw Error("Run with npm ci");
  const stage=fs.mkdtempSync(path.join(root,".jose-build-"));
  try{
    const output=path.join(stage,"index.js");
    execFileSync(process.execPath,[npm,"exec","--yes","--ignore-scripts","--package=esbuild@0.25.12","--",
      "esbuild",input,"--bundle","--format=cjs","--platform=node","--target=node24","--outfile="+output],
      {cwd:root,stdio:"inherit"});
    fs.writeFileSync(path.join(stage,"package.json"),JSON.stringify({name:"jose",private:true,type:"commonjs",main:"index.js"}));
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.renameSync(stage,target);
  }finally{if(fs.existsSync(stage))fs.rmSync(stage,{recursive:true,force:true})}
  check();
}
console.log("Firebase Admin auth module loaded in strict CommonJS mode.");
