"use strict";
// Read-only deployment diagnostic. No restaurant IDs, customer or owner details in logs.
const admin=require("../lib/firebase-admin");
const {acceptsGuests,subscriptionEntitled}=require("../lib/pilot-access");
const {printedQrOrigin}=require("../lib/firebase-target");
async function audit(){
 if(process.env.VERCEL_ENV!=="production"||process.env.QR_LIVE_FIREBASE_PROJECT!=="qr-menus-02kmp")return;
 const app=admin.initializeApp({credential:admin.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT))});
 try{
 const db=admin.getFirestore(app);
 const venues=await db.collection("restaurants").select("status","ownerVerifiedAt","ownerUid","billingMode","subscriptionStatus","subscriptionStartsAt","subscriptionAccessUntil").get();
 const tables=await db.collectionGroup("tables").select("active","tableNumber").get();
 const counts={venues:venues.size,tables:tables.size,origin:!!printedQrOrigin(),eligible:0,inactive:0,missingVenue:0,invalidId:0,pausedOrPending:0,noSubscription:0,needsOwnerReview:0,ownerAuthVerified:0,ownerMembership:0,nonCanonical:0};
 const records=new Map(venues.docs.map(v=>[v.ref.path,v.data()]));
 const review=new Set();
 for(const t of tables.docs){
  const ref=t.ref.parent.parent,r=records.get(ref?.path),row=t.data();
  if(!r){counts.missingVenue++;continue;}
  if(![ref.id,t.id].every(x=>/^[A-Za-z0-9_-]{1,40}$/.test(x))){counts.invalidId++;continue;}
  if(Number.isInteger(row.tableNumber)&&t.id!==String(row.tableNumber).padStart(2,"0"))counts.nonCanonical++;
  if(row.active!==true){counts.inactive++;continue;}
  if(acceptsGuests(r)){counts.eligible++;continue;}
  if(r.status!=="active")counts.pausedOrPending++;
  if(!subscriptionEntitled(r))counts.noSubscription++;
  if(typeof r.ownerVerifiedAt?.toMillis!=="function"){counts.needsOwnerReview++;review.add(ref.path);}
 }
 for(const path of review){
  const uid=records.get(path).ownerUid;
  if(!uid||typeof uid!=="string"||uid.includes("/"))continue;
  const member=await db.doc(path+"/members/"+uid).get();
  if(member.data()?.role==="owner")counts.ownerMembership++;
  try{const owner=await admin.getAuth(app).getUser(uid);if(owner.emailVerified&&!owner.disabled)counts.ownerAuthVerified++;}catch{}
 }
 console.log("QR_REGISTRY_SUMMARY",JSON.stringify({...counts,reviewVenues:review.size}));
 }finally{await admin.deleteApp(app);}
}
audit().catch(e=>{console.warn("QR_REGISTRY_CHECK_FAILED",Number.isInteger(e.code)?e.code:"unavailable");process.exitCode=1});
