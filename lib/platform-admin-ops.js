"use strict";
const {statusOf}=require("./manual-subscriptions");
const IST=330*60_000,DAY=24*60*60_000;
function instant(value) {
  if (typeof value?.toMillis==="function") return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (typeof value==="string"&&/^\d{4}-\d\d-\d\dT/.test(value)) return Date.parse(value);
  return NaN;
}
function subscriptionMetrics(subscriptions,invoices,now=Date.now()) {
  const local=new Date(now+IST);
  const year=local.getUTCFullYear(),month=local.getUTCMonth();
  const start=Date.UTC(year,month,1)-IST,end=Date.UTC(year,month+1,1)-IST;
  let upcomingRenewals=0,overdueSubscriptions=0,monthlyPaise=0,recordedPaise=0;
  for(const sub of subscriptions){
    const endAt=instant(sub.currentPeriodEnd);
    const status=statusOf(sub,now);
    if(status==="past_due" || (sub.billingMode==="manual"&&["grace","expired"].includes(status))
      || (status==="active"&&Number.isFinite(endAt)&&endAt<=now)) overdueSubscriptions++;
    else if(status==="active"&&Number.isFinite(endAt)&&endAt>now&&endAt<=now+7*DAY) upcomingRenewals++;
  }
  for(const row of invoices){
    if(row.status!=="paid"||row.currency!=="INR"||!Number.isSafeInteger(row.totalAmountPaise)||row.totalAmountPaise<0)continue;
    recordedPaise+=row.totalAmountPaise;
    const at=instant(row.paidAt??row.createdAt);
    if(at>=start&&at<end)monthlyPaise+=row.totalAmountPaise;
  }
  return {upcomingRenewals,overdueSubscriptions,monthSubscriptionRevenueRupees:monthlyPaise/100,
    recordedRevenueRupees:recordedPaise/100};
}

const fail=(status,message)=>Object.assign(new Error(message),{status});
function checkArchive({restaurant,subscription,openVisits,confirmationName,restore=false}) {
  if(!restaurant)throw fail(404,"Restaurant not found.");
  if(typeof confirmationName!=="string"||!restaurant.name||confirmationName.trim()!==restaurant.name.trim()){
    throw fail(409,"Type the current restaurant name to confirm this action.");
  }
  if(restore){
    if(restaurant.status!=="removed")throw fail(409,"Only archived restaurants can be restored.");
    return "suspended";
  }
  if(restaurant.status==="removed")return "removed";
  if(["active","pending","past_due"].includes(subscription?.status)||restaurant.subscriptionStatus==="active"){
    throw fail(409,"Resolve the existing subscription before archiving this restaurant.");
  }
  if(openVisits)throw fail(409,"Close open table visits and outstanding bills before archiving.");
  return "removed";
}
function checkOwnerAssignment({venue,profile,member,existingOwners,otherVenues,account}){
  if(!venue)throw fail(404,"Restaurant not found.");
  if(!["pending","suspended"].includes(venue.status))throw fail(409,"Only pending or suspended restaurants can receive a first owner.");
  if(!account?.uid||account.disabled||account.emailVerified!==true||!account.email)throw fail(409,"The account must be enabled and its email verified.");
  if(venue.ownerUid&&venue.ownerUid!==account.uid)throw fail(409,"A different owner is already linked. Existing ownership was not changed.");
  if(otherVenues||(profile&&profile.restaurantId!==venue.id))throw fail(409,"This account is already linked to a different restaurant.");
  if(member&&member.role!=="owner")throw fail(409,"This account already has a different role at this restaurant.");
  if(existingOwners.some(uid=>uid!==account.uid))throw fail(409,"Another owner membership already exists. Review the venue's access records.");
  return {alreadyAssigned:venue.ownerUid===account.uid&&Boolean(profile)&&Boolean(member)};
}
module.exports={checkArchive,checkOwnerAssignment,subscriptionMetrics};
