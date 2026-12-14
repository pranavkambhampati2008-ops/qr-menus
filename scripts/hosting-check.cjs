"use strict";
async function check(){
 const account=JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
 if(account.project_id!=="qr-menus-02kmp")throw Error();
 const {GoogleAuth}=require("google-auth-library");
 const client=await new GoogleAuth({credentials:account,scopes:["https://www.googleapis.com/auth/firebase.hosting"]}).getClient();
 const url="https://firebasehosting.googleapis.com/v1beta1/projects/"+account.project_id+"/sites";
 const {data}=await client.request({url,timeout:12000});
 console.log("Hosting check: existing sites",data.sites?.length||0);
 for(const site of ["tablereach","tablereach-india"]){
  try{
   await client.request({url:url+"?validateOnly=true&siteId="+site,method:"POST",data:{},timeout:10000});
   console.log("Hosting check: available",site);break;
  }catch(e){console.log("Hosting check: validation",site,e.response?.status||0,e.response?.data?.error?.status||"unknown");}
 }
}
check().catch(e=>console.log("Hosting check: unavailable",e.response?.status||0,e.response?.data?.error?.errors?.[0]?.reason||e.response?.data?.error?.details?.[0]?.reason||e.code||"unknown"));