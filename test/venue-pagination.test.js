"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {pager}=require("../record-history");
const {reportDay}=require("../lib/venue-reports");
function source(rows,release){
 return {
  orderBy(field){
   let filtered=(field==="createdAt"?rows.filter(r=>r.date!==undefined):rows).slice();
   if(field==="createdAt")filtered.sort((a,b)=>b.date-a.date||b.id.localeCompare(a.id));
   else filtered.sort((a,b)=>b.id.localeCompare(a.id));
   const make=(start=0)=>({startAfter(cursor){return make(filtered.findIndex(row=>row.id===cursor.id)+1);},
    limit(n){return {async get(settings){
     assert.equal(settings.source,"server");await release?.();
     return {docs:filtered.slice(start,start+n).map(row=>({id:row.id,data:()=>row}))};
    }};}});
   return make();
  }
 };
}
test("history uses bounded document cursors with tied dates and a legacy reference view",async()=>{
 const data=[...Array.from({length:53},(_,n)=>({id:"r"+String(n).padStart(2,"0"),date:1})),{id:"legacy"}];
 let current=true,view,state;
 const p=pager({query:source(data),documentId:"__name__",current:()=>current,onRows:r=>view=r,onState:s=>state=s});
 await p.more();assert.equal(view.length,24);assert.equal(state.done,false);
 await p.more();assert.equal(view.length,48);await p.more();assert.equal(view.length,53);
 assert.equal(new Set(view.map(x=>x.id)).size,53);assert.equal(state.done,true);
 assert.equal(view.some(x=>x.id==="legacy"),false);
 p.reset("reference");await p.more();await p.more();await p.more();
 assert.equal(view.length,54);assert.ok(view.some(x=>x.id==="legacy"));assert.equal(state.done,true);
 current=false;p.dispose();await p.more();assert.equal(view.length,54);
});
test("a delayed history response cannot overwrite a switched restaurant",async()=>{
 let current=true,view=[],go;
 const hold=new Promise(resolve=>{go=resolve;});
 const p=pager({query:source([{id:"old-restaurant",date:1}],()=>hold),documentId:"id",current:()=>current,onRows:r=>view=r,onState(){}});
 const inflight=p.more();current=false;p.dispose();go();await inflight;
 assert.deepEqual(view,[]);
});
test("order report periods change on IST midnight rather than UTC or browser time",()=>{
 const before=reportDay(Date.parse("2026-12-12T18:29:59Z")),after=reportDay(Date.parse("2026-12-12T18:30:00Z"));
 assert.equal(before.end,after.start);
 assert.equal(new Date(after.start).toISOString(),"2026-12-12T18:30:00.000Z");
});
