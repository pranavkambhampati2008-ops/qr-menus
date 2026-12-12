"use strict";
const crypto=require("node:crypto");
const admin=require("./firebase-admin");
const {ownerContext}=require("./subscriptions");
const {hasVenueEntitlement,acceptsGuests,memberSessionCurrent}=require("./pilot-access");
const MAX_BYTES=128*1024,MAX_EDGE=960,MAX_IMAGES=80;
const fail=(status,message)=>Object.assign(new Error(message),{status});
const validId=value=>typeof value==="string"&&/^[A-Za-z0-9_-]{1,40}$/.test(value);
const isKey=value=>typeof value==="string"&&/^(logo|dish-[A-Za-z0-9_-]{1,40})$/.test(value);
const isVersion=value=>typeof value==="string"&&/^[a-f0-9]{24}$/.test(value);
const mediaPath=(restaurantId,key,version)=>"/api/orders?media="+key+"&restaurant="+restaurantId+"&v="+version;
function isManagedMedia(value,restaurantId,onlyKey){
 if(typeof value!=="string"||value.length>145)return false;
 const match=value.match(/^\/api\/orders\?media=(logo|dish-[A-Za-z0-9_-]{1,40})&restaurant=([A-Za-z0-9_-]{1,40})&v=([a-f0-9]{24})$/);
 return !!match&&match[2]===restaurantId&&(!onlyKey||match[1]===onlyKey);
}
// Validate a bounded 8-bit baseline/progressive JPEG and strip comments
// and APP (including EXIF/GPS) segments before storage.
function cleanJpeg(value){
 if(typeof value!=="string"||!value||value.length>Math.ceil(MAX_BYTES/3)*4||value.length%4!==0||
  !/^[A-Za-z0-9+/]+={0,2}$/.test(value))throw fail(400,"Choose a valid JPEG photo within the upload limit.");
 const source=Buffer.from(value,"base64");
 if(source.length<16||source.length>MAX_BYTES||source[0]!==255||source[1]!==216)throw fail(400,"Choose a valid JPEG photo.");
 const out=[source.subarray(0,2)];let i=2,width=0,height=0,scan=false,scans=0;
 const invalid=()=>fail(400,"This JPEG could not be processed. Try another photo.");
 while(i<source.length){
  if(source[i]!==255)throw invalid();
  const start=i;
  while(source[i]===255)i++;
  const code=source[i++];
  if(code===217){
   if(!width||!height||!scans||i!==source.length)throw invalid();
   out.push(Buffer.from([255,217]));return Buffer.concat(out);
  }
  if(code===216||code===0||code===1||(code>=208&&code<=215)||i+2>source.length)throw invalid();
  const len=source.readUInt16BE(i),end=i+len;
  if(len<2||end>source.length)throw invalid();
  if(code===192||code===194){
   if(width||len<11||source[i+2]!==8)throw invalid();
   height=source.readUInt16BE(i+3);width=source.readUInt16BE(i+5);
   const components=source[i+7];
   if(!width||!height||width>MAX_EDGE||height>MAX_EDGE||![1,3].includes(components)||len!==8+3*components)
    throw fail(400,"Use a standard photo up to "+MAX_EDGE+" pixels on each side.");
  } else if([193,195,197,198,199,201,202,203,205,206,207].includes(code))throw invalid();
  if(!((code>=224&&code<=239)||code===254))out.push(source.subarray(start,end));
  i=end;
  if(code===218){
   if(!width||len<6||++scans>16)throw invalid();
   scan=true;const pixels=i;
   while(i<source.length&&scan){
    if(source[i]!==255){i++;continue;}
    const next=source[i+1];
    if(next===0||(next>=208&&next<=215)){i+=2;continue;}
    scan=false;
   }
   if(i===pixels||i>=source.length)throw invalid();
   out.push(source.subarray(pixels,i));
  }
 }
 throw invalid();
}
function mediaTarget(body){
 if(body.purpose==="logo")return {key:"logo",itemId:null};
 if(body.purpose!=="menu"||!validId(body.itemId))throw fail(400,"Select a valid menu item.");
 return {key:"dish-"+body.itemId,itemId:body.itemId};
}
function replacement(value){
 if(value===undefined||value==="")return "";
 if(typeof value!=="string"||value.length>1024)throw fail(400,"Use a valid HTTPS image link.");
 try{
  const url=new URL(value);
  if(url.protocol==="https:"&&url.hostname&&!url.username&&!url.password)return value;
 }catch{}
 throw fail(400,"Use a valid HTTPS image link.");
}
async function changeMedia(req,body){
 const {db,user,restaurantId}=await ownerContext(req);
 if(!validId(restaurantId))throw fail(400,"This restaurant cannot use direct uploads yet.");
 const {key,itemId}=mediaTarget(body),remove=body.action==="photo-remove";
 const image=remove?null:cleanJpeg(body.jpeg);
 const version=image?crypto.createHash("sha256").update(image).digest("hex").slice(0,24):null;
 const path=remove?replacement(body.replacement):mediaPath(restaurantId,key,version);
 const venue=db.doc("restaurants/"+restaurantId),member=venue.collection("members").doc(user.uid),
  media=venue.collection("menuMedia").doc(key),ledger=venue.collection("privateSettings").doc("menuMedia");
 const item=itemId?venue.collection("menuItems").doc(itemId):null;
 const stamp=()=>admin.FieldValue.serverTimestamp();
 return db.runTransaction(async tx=>{
  const [r,m,asset,tally,dish]=await tx.getAll(venue,member,media,ledger,...(item?[item]:[]));
  const restaurant=r.data(),access=m.data();
  if(!memberSessionCurrent(access,user)||!["owner","manager"].includes(access.role))throw fail(403,"Restaurant access changed. Sign in again.");
  if(!r.exists||!hasVenueEntitlement(restaurant))throw fail(409,"Activate this restaurant and its plan before managing uploaded photos.");
  if(item&&!dish?.exists)throw fail(404,"Save the menu item before uploading its photo.");
  const count=tally.data()?.count??0;
  if(!Number.isSafeInteger(count)||count<0||(asset.exists&&count===0))throw fail(409,"Photo allowance could not be verified.");
  if(!remove&&!asset.exists&&count>=MAX_IMAGES)throw fail(409,"This restaurant has reached the "+MAX_IMAGES+"-photo limit. Remove an uploaded photo first.");
  if(remove&&asset.exists){tx.delete(media);tx.set(ledger,{count:count-1});}
  if(!remove&&(!asset.exists||asset.data().version!==version)){
   tx.set(media,{version,bytes:image,updatedAt:stamp()});
   if(!asset.exists)tx.set(ledger,{count:count+1});
  }
  if(item)tx.update(item,{imageUrl:path,updatedAt:stamp()});
  else tx.update(venue,{"publicProfile.logoUrl":path,updatedAt:stamp()});
  return {imageUrl:path};
 });
}
async function serveMedia(store,req,res,url){
 const key=url.searchParams.get("media"),restaurantId=url.searchParams.get("restaurant"),version=url.searchParams.get("v");
 const miss=()=>{res.status(404).setHeader("Cache-Control","no-store");res.end();};
 if(!isKey(key)||!validId(restaurantId)||!isVersion(version)||
    ["media","restaurant","v"].some(field=>url.searchParams.getAll(field).length!==1))return miss();
 const venue=store.doc("restaurants/"+restaurantId),asset=venue.collection("menuMedia").doc(key);
 const dish=key!=="logo"?venue.collection("menuItems").doc(key.slice(5)):null;
 const [r,p,i]=await store.getAll(venue,asset,...(dish?[dish]:[]));
 const linked=dish?i?.data()?.imageUrl:r.data()?.publicProfile?.logoUrl;
 if(!acceptsGuests(r.data())||linked!==mediaPath(restaurantId,key,version)||p.data()?.version!==version)return miss();
 const jpeg=p.data()?.bytes;
 if(!Buffer.isBuffer(jpeg)||!jpeg.length||jpeg.length>MAX_BYTES)return miss();
 const etag='"media-'+version+'"';
 res.setHeader("Cache-Control","private, max-age=300");res.setHeader("ETag",etag);
 res.setHeader("Content-Type","image/jpeg");res.setHeader("X-Content-Type-Options","nosniff");
 if(req.headers?.["if-none-match"]===etag){res.status(304).end();return;}
 res.status(200);res.end(jpeg);
}
module.exports={changeMedia,serveMedia,mediaPath,isManagedMedia,cleanJpeg};
