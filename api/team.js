"use strict";
const admin = require("firebase-admin");
function database() {
  if (!admin.apps.length) {
    if (process.env.FIRESTORE_EMULATOR_HOST) admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || "demo-qr-menus-rules" });
    else {
      const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
      if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT is not configured");
      admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
    }
  }
  return admin.firestore();
}
function send(res,status,body){res.status(status).setHeader("Content-Type","application/json");res.setHeader("Cache-Control","no-store");res.end(JSON.stringify(body));}
function fail(message,status=400){return Object.assign(new Error(message),{status});}
module.exports=async(req,res)=>{
 if(req.method!=="POST")return send(res,405,{error:"Method not allowed"});
 const match=/^Bearer (.+)$/.exec(req.headers?.authorization||"");
 if(!match)return send(res,401,{error:"Sign in as the restaurant owner to manage team access."});
 try{
  const db=database(),actor=await admin.auth().verifyIdToken(match[1],true);
  const profileSnap=await db.doc("userProfiles/"+actor.uid).get();
  if(!profileSnap.exists)return send(res,403,{error:"Restaurant workspace not found."});
  const restaurantId=profileSnap.data().restaurantId;
  if(typeof restaurantId!=="string"||!/^[A-Za-z0-9_-]{1,100}$/.test(restaurantId))return send(res,403,{error:"Restaurant workspace is invalid."});
  const restaurantRef=db.doc("restaurants/"+restaurantId),ownerSnap=await restaurantRef.collection("members").doc(actor.uid).get();
  if(!ownerSnap.exists||ownerSnap.data().role!=="owner")return send(res,403,{error:"Only the restaurant owner can manage team access."});
  const body=req.body||{};
  if(body.action==="add"){
   const email=String(body.email||"").trim().toLowerCase(),displayName=String(body.displayName||"").trim().slice(0,80),role=body.role;
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!["manager","staff"].includes(role))return send(res,400,{error:"Enter a valid email and choose Manager or Staff."});
   let target;
   try{target=await admin.auth().getUserByEmail(email);}catch(error){if(error.code==="auth/user-not-found")return send(res,404,{error:"This person must create and verify a TableReach account before you can add them."});throw error;}
   if(target.uid===actor.uid)return send(res,409,{error:"The restaurant owner cannot be added as a team member."});
   if(!target.emailVerified)return send(res,409,{error:"Ask this person to verify their email address before adding them."});
   const claims=target.customClaims||{};
   if(claims.restaurantId&&claims.restaurantId!==restaurantId)return send(res,409,{error:"This account is already assigned to another restaurant."});
   const targetProfileRef=db.doc("userProfiles/"+target.uid),targetProfile=await targetProfileRef.get();
   if(targetProfile.exists&&targetProfile.data().restaurantId!==restaurantId)return send(res,409,{error:"This account is already linked to another restaurant."});
   const memberRef=restaurantRef.collection("members").doc(target.uid),existing=await memberRef.get();
   if(existing.exists)return send(res,409,{error:"This person is already on your team."});
   await admin.auth().setCustomUserClaims(target.uid,{...claims,staff:true,restaurantId});
   try{
    await db.runTransaction(async tx=>{
     const [member,profile]=await Promise.all([tx.get(memberRef),tx.get(targetProfileRef)]);
     if(member.exists)throw fail("This person is already on your team.",409);
     if(profile.exists&&profile.data().restaurantId!==restaurantId)throw fail("This account is already linked to another restaurant.",409);
     const now=admin.firestore.FieldValue.serverTimestamp();
     tx.create(memberRef,{uid:target.uid,email,displayName:displayName||target.displayName||email,role,createdAt:now,createdBy:actor.uid});
     tx.set(targetProfileRef,{restaurantId,createdAt:now},{merge:true});
    });
   }catch(error){await admin.auth().setCustomUserClaims(target.uid,claims).catch(()=>{});throw error;}
   return send(res,200,{success:true,uid:target.uid,email,role,message:"Team member added. They must sign out and back in to refresh access."});
  }
  const uid=String(body.uid||"");
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(uid)||uid===actor.uid)return send(res,400,{error:"Select a valid team member."});
  const memberRef=restaurantRef.collection("members").doc(uid),memberSnap=await memberRef.get();
  if(!memberSnap.exists||memberSnap.data().role==="owner")return send(res,404,{error:"Team member not found."});
  const target=await admin.auth().getUser(uid),claims=target.customClaims||{};
  if(body.action==="set-role"){
   if(!["manager","staff"].includes(body.role))return send(res,400,{error:"Role must be Manager or Staff."});
   await db.runTransaction(async tx=>{const fresh=await tx.get(memberRef);if(!fresh.exists||fresh.data().role==="owner")throw fail("Team member not found.",404);tx.update(memberRef,{role:body.role,updatedAt:admin.firestore.FieldValue.serverTimestamp(),updatedBy:actor.uid});});
   await admin.auth().setCustomUserClaims(uid,{...claims,staff:true,restaurantId});
   return send(res,200,{success:true,uid,role:body.role,message:"Role updated. The member must sign in again."});
  }
  if(body.action==="remove"){
   const profileRef=db.doc("userProfiles/"+uid);
   await db.runTransaction(async tx=>{const [fresh,profile]=await Promise.all([tx.get(memberRef),tx.get(profileRef)]);if(!fresh.exists||fresh.data().role==="owner")throw fail("Team member not found.",404);tx.delete(memberRef);if(profile.exists&&profile.data().restaurantId===restaurantId)tx.delete(profileRef);});
   if(claims.restaurantId===restaurantId){const next={...claims};delete next.staff;delete next.restaurantId;await admin.auth().setCustomUserClaims(uid,next);}
   return send(res,200,{success:true,uid,message:"Team access removed. Their next sign-in will no longer have access."});
  }
  return send(res,400,{error:"Unsupported team action."});
 }catch(error){
  if(["auth/argument-error","auth/id-token-expired","auth/id-token-revoked","auth/invalid-id-token"].includes(error.code))return send(res,401,{error:"Your session expired. Sign in again."});
  console.error("team_management_failed",error);return send(res,error.status||500,{error:error.message||"Could not update restaurant team."});
 }
};
