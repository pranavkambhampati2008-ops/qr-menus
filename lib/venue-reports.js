"use strict";
const {ownerContext}=require("./subscriptions");
const {memberSessionCurrent}=require("./pilot-access");
const IST=330*60000,DAY=24*60*60000;
const pending=["awaiting_payment","new","accepted","preparing","ready"];
function reportDay(now=Date.now()){
  const local=new Date(now+IST);
  const start=Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate())-IST;
  return {start,end:start+DAY};
}
async function readVenueReport(req,now=Date.now()){
  const {db,user,restaurantId}=await ownerContext(req),{start,end}=reportDay(now);
  const all=db.collection("orders").where("restaurantId","==",restaurantId);
  const today=all.where("createdAt",">=",new Date(start)).where("createdAt","<",new Date(end));
  const member=db.doc("restaurants/"+restaurantId+"/members/"+user.uid);
  return db.runTransaction(async tx=>{
    const access=(await tx.get(member)).data();
    if(!memberSessionCurrent(access,user)||!["owner","manager"].includes(access.role)){
      throw Object.assign(new Error("Restaurant access changed. Sign in again."),{status:403});
    }
    const counts=await Promise.all([all,today,today.where("status","in",pending),today.where("status","==","completed")]
      .map(q=>tx.get(q.count())));
    return {dayStart:start,total:counts[0].data().count,today:counts[1].data().count,
      pending:counts[2].data().count,completed:counts[3].data().count};
  },{readOnly:true});
}
module.exports={readVenueReport,reportDay};
