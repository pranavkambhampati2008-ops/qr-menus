"use strict";
const admin=require("../lib/firebase-admin");
const crypto=require("node:crypto");
const {hasVenueEntitlement,memberSessionCurrent}=require("../lib/pilot-access");
function database(){
 if(!admin.getApps().length){
  if(process.env.FIRESTORE_EMULATOR_HOST)admin.initializeApp({projectId:process.env.GCLOUD_PROJECT||"demo-qr-menus-rules"});
  else{const raw=process.env.FIREBASE_SERVICE_ACCOUNT;if(!raw)throw new Error("FIREBASE_SERVICE_ACCOUNT is not configured");admin.initializeApp({credential:admin.cert(JSON.parse(raw))});}
 }
 return admin.getFirestore();
}
function send(res,status,body){res.status(status).setHeader("Content-Type","application/json");res.setHeader("Cache-Control","no-store");res.end(JSON.stringify(body));}
function fail(message,status=400){return Object.assign(new Error(message),{status});}
function requireVenueEntitlement(venue){
 if(!hasVenueEntitlement(venue))throw fail("This restaurant needs approval and an active subscription before it can grant team access.",402);
}
function digest(value){return crypto.createHash("sha256").update(value).digest("hex");}
module.exports=async(req,res)=>{
 if(req.method!=="POST")return send(res,405,{error:"Method not allowed"});
 const match=/^Bearer (.+)$/.exec(req.headers?.authorization||"");
 if(!match)return send(res,401,{error:"Sign in as the restaurant owner or invited team member."});
 try{
  const db=database(),actor=await admin.getAuth().verifyIdToken(match[1],true),body=req.body||{};
  if(body.action==="accept-invite"){
   if(actor.email_verified!==true||typeof actor.email!=="string")return send(res,403,{error:"Verify your email address before accepting this invitation."});
   const inviteToken=String(body.inviteToken||"");
   if(!/^[A-Za-z0-9_-]{40,60}$/.test(inviteToken))return send(res,400,{error:"Invitation link is invalid or incomplete."});
   const inviteRef=db.doc("teamInvites/"+digest(inviteToken)),inviteSnap=await inviteRef.get();
   if(!inviteSnap.exists)return send(res,404,{error:"This invitation has expired, already been used, or is invalid."});
   const invite=inviteSnap.data(),restaurantId=invite.restaurantId;
   if(typeof restaurantId!=="string"||!/^[A-Za-z0-9_-]{1,100}$/.test(restaurantId)||
      invite.status!=="pending"||!["manager","staff"].includes(invite.role))return send(res,409,{error:"This invitation is no longer valid."});
   if(String(actor.email).toLowerCase()!==String(invite.email).toLowerCase())return send(res,403,{error:"Sign in with the exact email address this invitation was sent to."});
   if(!invite.expiresAt||invite.expiresAt.toMillis()<=Date.now())return send(res,410,{error:"This invitation has expired. Ask the restaurant owner for a new link."});
   const venueRef=db.doc("restaurants/"+restaurantId),profileRef=db.doc("userProfiles/"+actor.uid),memberRef=venueRef.collection("members").doc(actor.uid);
   const [profile,member,venue]=await Promise.all([profileRef.get(),memberRef.get(),venueRef.get()]);
   requireVenueEntitlement(venue.data());
   if(profile.exists&&profile.data().restaurantId!==restaurantId)return send(res,409,{error:"This account is already linked to another restaurant."});
   if(member.exists)return send(res,409,{error:"This account is already a member of the restaurant."});
   const authUser=await admin.getAuth().getUser(actor.uid),previousClaims=authUser.customClaims||{};
   if(previousClaims.restaurantId&&previousClaims.restaurantId!==restaurantId)return send(res,409,{error:"This account is already assigned to another restaurant."});
   await admin.getAuth().setCustomUserClaims(actor.uid,{...previousClaims,staff:true,restaurantId});
   try{
    await db.runTransaction(async tx=>{
     const [freshInvite,freshProfile,freshMember,freshVenue]=await Promise.all([tx.get(inviteRef),tx.get(profileRef),tx.get(memberRef),tx.get(venueRef)]);
     requireVenueEntitlement(freshVenue.data());
     if(!freshInvite.exists)throw fail("This invitation has already been used.",409);
     if(freshInvite.data().restaurantId!==restaurantId||freshInvite.data().status!=="pending"||
        freshInvite.data().role!==invite.role)throw fail("This invitation changed. Ask for a new one.",409);
     if(freshInvite.data().expiresAt.toMillis()<=Date.now())throw fail("This invitation has expired.",410);
     if(freshInvite.data().email.toLowerCase()!==String(actor.email).toLowerCase())throw fail("Invitation email does not match this account.",403);
     if(freshProfile.exists&&freshProfile.data().restaurantId!==restaurantId)throw fail("This account is already linked to another restaurant.",409);
     if(freshMember.exists)throw fail("This account is already a member of the restaurant.",409);
     const now=admin.FieldValue.serverTimestamp();
     tx.create(memberRef,{uid:actor.uid,email:actor.email,displayName:freshInvite.data().displayName||authUser.displayName||actor.email,role:freshInvite.data().role,createdAt:now,invitedBy:freshInvite.data().createdBy});
     tx.set(profileRef,{restaurantId,createdAt:now},{merge:true});
     tx.delete(inviteRef);
    });
   }catch(error){await admin.getAuth().setCustomUserClaims(actor.uid,previousClaims).catch(()=>{});throw error;}
   return send(res,200,{success:true,restaurantId,role:invite.role,message:"Invitation accepted. Your restaurant access is ready."});
  }

  const profileSnap=await db.doc("userProfiles/"+actor.uid).get();
  if(!profileSnap.exists)return send(res,403,{error:"Restaurant workspace not found."});
  const restaurantId=profileSnap.data().restaurantId;
  if(typeof restaurantId!=="string"||!/^[A-Za-z0-9_-]{1,100}$/.test(restaurantId))return send(res,403,{error:"Restaurant workspace is invalid."});
  const restaurantRef=db.doc("restaurants/"+restaurantId),ownerSnap=await restaurantRef.collection("members").doc(actor.uid).get();
  if(ownerSnap.exists&&!memberSessionCurrent(ownerSnap.data(),actor))return send(res,401,{error:"Sign out and sign back in to restore restaurant access."});
  if(!ownerSnap.exists||ownerSnap.data().role!=="owner")return send(res,403,{error:"Only the restaurant owner can manage team access."});

  async function verifyOwner(tx){
   const fresh=await tx.get(restaurantRef.collection("members").doc(actor.uid));
   if(!fresh.exists||fresh.data().role!=="owner"||!memberSessionCurrent(fresh.data(),actor))
    throw fail("Owner access changed. Sign in again.",403);
  }
  if(body.action==="invite"){
   const base=String(process.env.APP_BASE_URL||"").trim().replace(/\/$/,"");
   let origin;
   try{origin=new URL(base)}catch{}
   if(!origin||origin.protocol!=="https:"||origin.origin!==base||origin.username||origin.password)
    return send(res,503,{error:"The team invitation address is not configured for this deployment."});
   requireVenueEntitlement((await restaurantRef.get()).data());
   const email=String(body.email||"").trim().toLowerCase(),displayName=String(body.displayName||"").trim().slice(0,80),role=body.role;
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!["manager","staff"].includes(role))return send(res,400,{error:"Enter a valid email and choose Manager or Staff."});
   const existingUsers=await admin.getAuth().getUserByEmail(email).catch(error=>error.code==="auth/user-not-found"?null:Promise.reject(error));
   if(existingUsers){
    if(existingUsers.uid===actor.uid)return send(res,409,{error:"The restaurant owner cannot be invited as a team member."});
    const existingProfile=await db.doc("userProfiles/"+existingUsers.uid).get();
    if(existingProfile.exists&&existingProfile.data().restaurantId!==restaurantId)return send(res,409,{error:"This account is already linked to another restaurant."});
    if((existingUsers.customClaims||{}).restaurantId&&(existingUsers.customClaims||{}).restaurantId!==restaurantId)return send(res,409,{error:"This account is already assigned to another restaurant."});
    if(await restaurantRef.collection("members").doc(existingUsers.uid).get().then(s=>s.exists))return send(res,409,{error:"This person is already on your team."});
   }
   const token=crypto.randomBytes(32).toString("base64url"),inviteRef=db.doc("teamInvites/"+digest(token));
   await db.runTransaction(async tx=>{
    await verifyOwner(tx);
    requireVenueEntitlement((await tx.get(restaurantRef)).data());
    tx.create(inviteRef,{restaurantId,email,displayName,role,createdBy:actor.uid,status:"pending",createdAt:admin.FieldValue.serverTimestamp(),expiresAt:admin.Timestamp.fromMillis(Date.now()+7*24*60*60*1000)});
   });
   return send(res,200,{success:true,email,role,expiresInDays:7,inviteUrl:base+"/staff-join.html?invite="+encodeURIComponent(token)+"&email="+encodeURIComponent(email)});
  }

  const uid=String(body.uid||"");
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(uid)||uid===actor.uid)return send(res,400,{error:"Select a valid team member."});
  const memberRef=restaurantRef.collection("members").doc(uid),memberSnap=await memberRef.get();
  if(!memberSnap.exists||memberSnap.data().role==="owner")return send(res,404,{error:"Team member not found."});
  const target=await admin.getAuth().getUser(uid),claims=target.customClaims||{};
  if(body.action==="set-role"){
   if(!["manager","staff"].includes(body.role))return send(res,400,{error:"Role must be Manager or Staff."});
   if(claims.restaurantId&&claims.restaurantId!==restaurantId)throw fail("The member belongs to another venue.",409);
   await db.runTransaction(async tx=>{
    await verifyOwner(tx);
    const [fresh,venue,profile]=await Promise.all([tx.get(memberRef),tx.get(restaurantRef),tx.get(db.doc("userProfiles/"+uid))]);
    requireVenueEntitlement(venue.data());
    if(!fresh.exists||fresh.data().role==="owner")throw fail("Team member not found.",404);
    if(profile.data()?.restaurantId!==restaurantId)throw fail("Member profile does not match this restaurant.",409);
    tx.update(memberRef,{role:body.role,updatedAt:admin.FieldValue.serverTimestamp(),updatedBy:actor.uid,
      reauthAfterSeconds:Math.floor(Date.now()/1000)+1});
   });
   await admin.getAuth().setCustomUserClaims(uid,{...claims,staff:true,restaurantId});
   return send(res,200,{success:true,uid,role:body.role,message:"Role updated. The member must sign in again."});
  }
  if(body.action==="remove"){
   const profileRef=db.doc("userProfiles/"+uid);
   await db.runTransaction(async tx=>{await verifyOwner(tx);const [fresh,profile]=await Promise.all([tx.get(memberRef),tx.get(profileRef)]);if(!fresh.exists||fresh.data().role==="owner")throw fail("Team member not found.",404);tx.delete(memberRef);if(profile.exists&&profile.data().restaurantId===restaurantId)tx.delete(profileRef);});
   if(claims.restaurantId===restaurantId){const next={...claims};delete next.staff;delete next.restaurantId;await admin.getAuth().setCustomUserClaims(uid,next);}
   return send(res,200,{success:true,uid,message:"Team access removed. Their next sign-in will no longer have access."});
  }
  return send(res,400,{error:"Unsupported team action."});
 }catch(error){
  if(["auth/argument-error","auth/id-token-expired","auth/id-token-revoked","auth/invalid-id-token"].includes(error.code))return send(res,401,{error:"Your session expired. Sign in again."});
  if(!error.status)console.error("team_management_failed",error.code||"internal");
  return send(res,error.status||500,{error:error.status?error.message:"Could not update restaurant team."});
 }
};
