"use strict";
function requireValid(ok,message){
 if(!ok)throw Object.assign(Error(message),{status:400});
}
// Fixed amounts are paise. Percentages are basis points (2.50% = 250).
function validate(rows){
 requireValid(Array.isArray(rows)&&rows.length<=10,"Use up to 10 charges.");
 const names=new Set();
 return rows.map(row=>{
  const name=typeof row?.name==="string"?row.name.trim().replace(/ +/g," "):"";
  requireValid(/^[A-Za-z0-9][A-Za-z0-9 &()./-]{0,35}$/.test(name),"Use a short charge name in English, up to 36 characters.");
  const key=name.toLowerCase().replace(/[^a-z0-9]/g,"");
  requireValid(!names.has(key),"Each charge needs a different name.");
  names.add(key);
  requireValid(!/servicecharge|servicefee|gratuity|staffwelfare|^service$|^tips?$|^tipcharge|^tipfee|conveniencefee|^subtotal$|^total$|^paid$/.test(key),"Do not add automatic service fees, tips or misleading charges.");
  const {kind,value,enabled}=row;
  requireValid(["fixed","percent"].includes(kind)&&typeof enabled==="boolean","Choose a valid charge type and status.");
  requireValid(Number.isSafeInteger(value)&&value>0&&value<=(kind==="percent"?10000:10000000),"Use a positive amount up to INR 100,000 or 100%.");
  return {name,kind,value,enabled};
 });
}
function policy(settings){
 return {revision:settings?.chargeRevision||0,rules:validate(settings?.chargeRules||[]).filter(r=>r.enabled)};
}
function totals(subtotal,rules=[]){
 requireValid(Number.isSafeInteger(subtotal)&&subtotal>0&&subtotal<=1000000,"Invalid bill subtotal.");
 let totalPaise=subtotal*100;
 const charges=validate(rules).filter(row=>row.enabled).map(row=>{
  const amountPaise=row.kind==="fixed"?row.value:Math.round(subtotal*row.value/100);
  totalPaise+=amountPaise;
  return {...row,amountPaise};
 });
 return {subtotal,charges,totalPaise,total:totalPaise/100};
}
function reconcile(bill,subtotal){
 try{
  const result=totals(subtotal,bill.charges);
  if(result.total===bill.total&&subtotal===bill.subtotal&&
     (bill.totalPaise===result.totalPaise||(!bill.charges&&bill.totalPaise===undefined))&&
     result.charges.length===(bill.charges||[]).length&&
     result.charges.every((r,i)=>r.amountPaise===bill.charges[i].amountPaise))return result;
 }catch{}
 throw Error("BILL_TOTAL_MISMATCH");
}
module.exports={validate,policy,totals,reconcile};