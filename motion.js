// Screen-only animation primitives. UI state is committed before visual feedback begins.
const WorkspaceMotion = (() => {
  const media = matchMedia("(prefers-reduced-motion: reduce)");
  const printing = matchMedia("print");
  const ease = "cubic-bezier(0.22, 1, 0.36, 1)";
  const timing = { hover:170, menu:210, standard:280, spring:350, morph:420 };
  const root = document.documentElement.style;
  root.setProperty("--motion-ease", ease);
  for (const [role,ms] of Object.entries(timing)) root.setProperty("--motion-"+role, ms+"ms");

  // Closed-form unit step response. Sample once per animation, never integrate on the UI thread.
  const stiffness=450, damping=30, mass=.85;
  const decay=damping/(2*mass), omega=Math.sqrt(stiffness/mass-decay*decay);
  const spring = t => 1-Math.exp(-decay*t)*(Math.cos(omega*t)+decay/omega*Math.sin(omega*t));
  function springFrames(frame, duration=timing.spring, response=duration) {
    const count=Math.ceil(duration/(1000/120));
    return Array.from({length:count+1}, (_,i)=>frame(i===count ? 1 : spring(i*response/count/1000)));
  }
  if (CSS.supports("transition-timing-function","linear(0,1)")) {
    const response=springFrames(t=>t.toFixed(4));
    root.setProperty("--motion-response","linear("+response.join(",")+")");
  }

  const channels=new WeakMap(), running=new Set();
  const reduced=()=>media.matches || document.hidden || printing.matches;
  function cancel(element,key) {
    channels.get(element)?.get(key)?.cancel();
  }
  function animate(element,key,frames,options={}) {
    cancel(element,key);
    if (!element?.isConnected || !element.animate || reduced()) return null;
    if (!channels.has(element)) channels.set(element,new Map());
    const group=channels.get(element);
    const player=element.animate(frames,{duration:timing.standard,easing:ease,...options});
    group.set(key,player);
    running.add(player);
    const done=()=>{
      running.delete(player);
      if (group.get(key)===player) group.delete(key);
    };
    player.finished.then(done,done);
    return player;
  }
  const stop=()=>{for (const player of running) player.cancel();};
  media.addEventListener("change",()=>{if (media.matches) stop();});
  document.addEventListener("visibilitychange",()=>{if (document.hidden) stop();});
  window.addEventListener("beforeprint",stop);
  return {get reduced(){return reduced();}, timing, spring, springFrames, animate, cancel};
})();
