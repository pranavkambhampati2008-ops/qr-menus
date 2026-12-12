(function(){
  const banner=document.getElementById("greetingBanner"),clock=window.TableReachGreetingClock;
  if(!banner||!clock)return;
  let config=null,timer=null;
  function render(){
    clearTimeout(timer);timer=null;
    let message="";
    try{if(config)message=clock.greeting(config);}catch{ /* The menu remains usable. */ }
    if(banner.textContent!==message)banner.textContent=message;
    banner.hidden=!message;
    if(config&&!document.hidden)timer=setTimeout(render,60000-Date.now()%60000+30);
  }
  document.addEventListener("visibilitychange",render);
  window.TableReachGuestGreeting={set(next){config=next;render();}};
})();
