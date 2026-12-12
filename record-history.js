(function(root,factory){
  if(typeof module==="object"&&module.exports)module.exports=factory();
  else root.TableReachRecordHistory=factory();
})(globalThis,()=>{
  const PAGE=24;
  function pager({query,documentId,current,onRows,onState,pageSize=PAGE}){
    let mode="recent",cursor=null,loaded=false,busy=false,done=false,revision=0,rows=new Map();
    function state(error=false){onState({busy,done,error,loaded,count:rows.size,mode});}
    async function more(){
      if(!current()||busy||done)return;
      const read=revision;
      busy=true;state();
      try{
        let ref=query.orderBy(mode==="recent"?"createdAt":documentId,"desc");
        if(cursor)ref=ref.startAfter(cursor);
        const items=(await ref.limit(pageSize+1).get({source:"server"})).docs;
        if(!current()||revision!==read)return;
        for(const d of items.slice(0,pageSize))rows.set(d.id,{...d.data(),id:d.id});
        if(items.length)cursor=items[Math.min(items.length,pageSize)-1];
        done=items.length<=pageSize;loaded=true;
        onRows([...rows.values()]);
      }catch{
        if(current()&&revision===read){busy=false;state(true);}
        return;
      }
      if(current()&&revision===read){busy=false;state();}
    }
    function reset(value="recent"){
      ++revision;mode=value==="reference"?"reference":"recent";cursor=null;loaded=false;busy=false;done=false;rows=new Map();
      if(current()){onRows([]);state();}
    }
    return {more,reset,dispose(){++revision;}};
  }
  return {pager,PAGE};
});
