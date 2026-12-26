// Keep the original confirmation available to people who cannot sustain a press.
// Both paths submit the same dialog, after its existing permission and revision checks.
const DeleteMotion = (() => {
  const duration = 1500;
  const mask = fraction => "inset(0 "+(100 - 100*fraction)+"% 0 0)";

  function bind(dialog, accept) {
    const hold = document.createElement("button"), fill = document.createElement("span");
    hold.type = "button";
    hold.className = "delete-hold";
    hold.textContent = "اضغط مطوّلًا للحذف · ١٫٥ ث";
    fill.textContent = hold.textContent;
    fill.setAttribute("aria-hidden", "true");
    hold.append(fill);

    const label = accept.textContent, next = accept.nextSibling;
    const primary = accept.classList.contains("primary");
    accept.before(hold);
    accept.parentNode.append(accept);
    accept.classList.remove("primary");
    accept.classList.add("delete-alternative");
    if(label === "تأكيد" || label === "حذف") accept.textContent = "تأكيد الحذف بنقرة";
    accept.setAttribute("aria-description", "تأكيد الحذف دون ضغط مطوّل");

    const listeners = new AbortController(), options = {signal:listeners.signal};
    let active = null;
    function stop(reverse = true) {
      if(!active) return;
      const {timer,start} = active;
      active = null;
      clearTimeout(timer);
      delete hold.dataset.holding;
      WorkspaceMotion.cancel(fill,"hold");
      if(reverse){
        const amount = Math.min(1,(performance.now()-start)/duration);
        WorkspaceMotion.animate(fill,"hold",[
          {clipPath:mask(amount)}, {clipPath:mask(0)}
        ],{duration:WorkspaceMotion.timing.hover});
      }
    }
    function start(id) {
      if(active || !dialog.open || dialog.inert || accept.disabled) return;
      hold.focus({preventScroll:true});
      hold.dataset.holding = "";
      WorkspaceMotion.animate(fill,"hold",[
        {clipPath:mask(0)}, {clipPath:mask(1)}
      ],{duration,easing:"linear",fill:"forwards"});
      active = {id,start:performance.now()};
      const finish = () => {
        if(!active || active.id !== id) return;
        const left = duration - (performance.now()-active.start);
        if(left>0){active.timer=setTimeout(finish,left);return;}
        stop(false);
        if(dialog.open && !dialog.inert && !document.hidden && document.activeElement===hold
          && hold.isConnected && !accept.disabled) accept.click();
      };
      active.timer = setTimeout(finish,duration);
    }

    const cancel = () => stop();
    hold.addEventListener("pointerdown", event => {
      if(event.isPrimary && event.button===0){
        hold.setPointerCapture(event.pointerId);
        start(event.pointerId);
      }
    },options);
    hold.addEventListener("pointermove", event => {
      if(event.pointerId!==active?.id) return;
      const box=hold.getBoundingClientRect();
      if(event.clientX<box.left || event.clientX>box.right || event.clientY<box.top || event.clientY>box.bottom) cancel();
    },options);
    for(const name of ["pointerup","pointercancel","lostpointercapture"])
      hold.addEventListener(name,event=>{if(event.pointerId===active?.id) cancel();},options);
    hold.addEventListener("contextmenu",event=>event.preventDefault(),options);
    hold.addEventListener("keydown",event=>{
      if(event.key!==" " && event.key!=="Enter") return;
      event.preventDefault();
      if(!event.repeat) start(event.key);
    },options);
    hold.addEventListener("keyup",event=>{if(event.key===active?.id) cancel();},options);
    hold.addEventListener("blur",cancel,options);
    window.addEventListener("blur",cancel,options);
    document.addEventListener("visibilitychange",cancel,options);
    dialog.addEventListener("cancel",cancel,options);
    dialog.addEventListener("close",()=>{
      stop(false);
      listeners.abort();
      WorkspaceMotion.cancel(fill,"hold");
      hold.remove();
      accept.classList.remove("delete-alternative");
      accept.classList.toggle("primary",primary);
      accept.removeAttribute("aria-description");
      accept.textContent = label;
      if(next) next.before(accept);
    },{once:true});
  }
  return {bind};
})();
