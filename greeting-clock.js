/* Shared by the menu and API. Calendar dates are specific to a venue timezone. */
(function(root,factory){
  if(typeof module==="object"&&module.exports) module.exports=factory();
  else root.TableReachGreetingClock=factory();
})(globalThis,()=>{
  const defaults={morning:"Good morning! Welcome.",afternoon:"Good afternoon! Welcome.",evening:"Good evening! Welcome."};
  function formatter(zone){
    return new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",hourCycle:"h23"});
  }
  function localClock(zone, now=Date.now()){
    const p=Object.fromEntries(formatter(zone).formatToParts(now).map(({type,value})=>[type,value]));
    const hour=Number(p.hour);
    return {date:p.year+"-"+p.month+"-"+p.day,slot:hour>=5&&hour<12?"morning":hour>=12&&hour<17?"afternoon":"evening"};
  }
  function nextDate(date){
    const next=new Date(date+"T00:00:00Z");
    next.setUTCDate(next.getUTCDate()+1);
    return next.toISOString().slice(0,10);
  }
  function greeting(config, now=Date.now()){
    if(!config?.timezone)return "";
    const {date,slot}=localClock(config.timezone,now);
    return config.messages?.[date]||config.timeMessages?.[slot]||defaults[slot];
  }
  return {localClock,nextDate,greeting,defaults};
});
