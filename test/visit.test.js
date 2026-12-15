const {test}=require('node:test'),assert=require('node:assert/strict');
const {visit,guard,due,share,payment,checkout}=require('../lib/visit');
const s={sessionId:'01-1',sequence:1,joinCode:'12345678',status:'open'};
const body={tableId:'01',restaurantId:'r',visitId:'01-1',joinCode:s.joinCode};
test('same visit accepts ten orders and rejects another group and expired tabs',()=>{
 for(let i=0;i<10;i++)guard(body,s,true);
 assert.throws(()=>guard({...body,joinCode:'11111111'},s,true),/group/);
 assert.throws(()=>guard(body,{...s,updatedAt:{toMillis:()=>0}},true),/paused/);
 assert.throws(()=>guard(body,{...s,status:'closed'}),/ended/);
 assert.equal(visit('01',{...s,status:'closed'}).id,'01-2');
});
test('splits and concurrent settlement',()=>{
 let b={total:100},amounts=[];
 for(let i=3;i;i--){
 const amount=share(due(b),i);amounts.push(amount);
 b.claim={amount,id:'id'+i};
 const input={paymentMethod:'upi',claimId:b.claim.id,version:b.version||0};
 assert.throws(()=>payment(b,{...input,paymentMethod:'cash'},'staff'));
 Object.assign(b,payment(b,input,'staff'));
 assert.throws(()=>payment(b,input,'staff'));
 }
 assert.deepEqual(amounts,[3334,3333,3333]);assert.equal(b.paidPaise,10000);
 assert.throws(()=>share(100,0));assert.throws(()=>share(100,21));
});
test('only the reserving device receives a payment reference',async()=>{
 const b={...body,tableSessionId:s.sessionId,status:'outstanding',total:50};
 const snap=value=>({data:()=>value});
 const db={collection:()=>db,doc:()=>db,runTransaction:fn=>fn({
 getAll:async()=>[{name:'cafe',status:'active',subscriptionStatus:'active',ownerVerifiedAt:{toMillis:()=>1}},{active:true},{...s,status:'bill_requested',billId:'id'},{upi:'cafe@bank'}].map(snap),
 get:async ref=>ref===db?{...snap(b),docs:[snap({items:[{name:"Dosa",quantity:1,unitPrice:50,lineTotal:50}]})]}:snap(b),update:(_,changes)=>Object.assign(b,changes)})};
 const req={...body,action:'reserve',shares:2,version:0,upi:'cafe@bank',payerKey:'a'.repeat(48)};
 const first=await checkout(db,req);assert.equal(first.amount,2500);assert.equal(first.items[0].name,"Dosa");
 const second=await checkout(db,{...req,payerKey:'b'.repeat(48)});assert.equal(second.pending,true);assert.equal(second.reference,undefined);
 assert.equal((await checkout(db,req)).reference,first.reference);
});