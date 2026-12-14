"use strict";
const {isManagedMedia}=require("./venue-media");

const sized = (value, limit) => typeof value === "string" ? value.trim().slice(0,limit) : "";
function publicLogo(value) {
  if (typeof value !== "string" || value.length > 1024) return "";
  try {
    const url=new URL(value);
    return url.protocol==="https:"&&url.hostname&&!url.username&&!url.password ? url.href : "";
  } catch { return ""; }
}
function projectPublicProfile(record,restaurantId) {
  const p=record?.publicProfile||{};
  if (!p||typeof p!=="object") return undefined;
  const candidate={logoUrl:isManagedMedia(p.logoUrl,restaurantId,"logo")?p.logoUrl:publicLogo(p.logoUrl),address:sized(p.address,240),
    hours:sized(p.hours,160),description:sized(p.description,360)};
  const cover=publicLogo(record?.coverUrl);
  if(cover)candidate.coverUrl=cover;
  return Object.values(candidate).some(Boolean) ? candidate : undefined;
}
module.exports={publicLogo,projectPublicProfile};
