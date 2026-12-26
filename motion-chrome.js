// Small adapters for the existing dashboard, archive controls and native popovers.
const WorkspaceChrome = (() => {
  const motion = WorkspaceMotion;
  const active = new WeakMap();
  // Native checkboxes keep their form, keyboard and high-contrast semantics.
  document.addEventListener("input",event=>{
    const toggle=event.target;
    if (toggle.matches?.(".dash-options input[type=checkbox], .permission-toggle input[type=checkbox]") && !motion.reduced)
      toggle.dataset.squash="";
  });
  document.addEventListener("animationend",event=>{
    if (event.animationName==="motion-thumb") delete event.target.dataset.squash;
  });

  // One travelling background. Keep all buttons, input focus and hit targets stationary.
  function glide(group,from,to,previous) {
    const old = active.get(group);
    if (old) {
      from = old.node.getBoundingClientRect();
      old.stop();
    }
    if (!from?.width || !group.isConnected || motion.reduced || !to) return;
    const end = to.getBoundingClientRect(), box = group.getBoundingClientRect();
    if (!end.width || !box.width) return;
    const zoom = box.width / group.offsetWidth;
    const dx = (from.left-end.left)/zoom, dy = (from.top-end.top)/zoom;
    if (Math.abs(dx)+Math.abs(dy)<.5) return;
    const style = getComputedStyle(to), underline = group.classList.contains("register-tabs");
    const node = document.createElement("i");
    node.className = "motion-indicator";
    node.setAttribute("aria-hidden","true");
    Object.assign(node.style, {
      left:((end.left-box.left)/zoom-group.clientLeft)+"px",
      top:(((underline?end.bottom:end.top)-box.top)/zoom-group.clientTop-(underline?parseFloat(style.borderBottomWidth):0))+"px",
      width:end.width/zoom+"px", height:underline?style.borderBottomWidth:end.height/zoom+"px",
      backgroundColor:underline?style.borderBottomColor:style.backgroundColor, borderRadius:style.borderRadius
    });
    group.append(node);
    group.dataset.gliding = "";
    const duration = motion.timing.spring;
    const frames = motion.springFrames(t=>({
      transform:"translate3d("+dx*(1-t)+"px,"+dy*(1-t)+"px,0) scale("+
        (1+(from.width/end.width-1)*(1-t))+","+(underline?1:1+(from.height/end.height-1)*(1-t))+")"
    }), duration);
    const player = motion.animate(node,"glide",frames,{duration,easing:"linear"});
    const stop = ()=>{
      if (active.get(group)?.node!==node) return;
      active.delete(group);
      delete group.dataset.gliding;
      node.remove();
      player?.cancel();
    };
    active.set(group,{node,stop});
    if (player) player.finished.then(stop,stop);
    else stop();
    if (previous?.isConnected && previous!==to) {
      const start = getComputedStyle(previous).color, finish = getComputedStyle(to).color;
      motion.animate(previous,"text",[{color:finish},{color:start}],{duration:motion.timing.hover});
      motion.animate(to,"text",[{color:start},{color:finish}],{duration:motion.timing.hover});
    }
  }

  // The dashboard and forms register rebuild their headers when data arrives.
  function tabs(next) {
    const period=next.classList.contains("dash-period");
    const previous = document.querySelector(period ? "#salesWorkspace .bk-main .dash-period" : "#salesWorkspace .register-tabs");
    if (!previous) return next;
    const selected = group=>group.querySelector('button:is([aria-pressed="true"],[aria-current="true"])');
    const index = Array.from(previous.children).indexOf(selected(previous));
    if (index<0 || !selected(next)) return next;
    const restore = previous.contains(document.activeElement);
    if (next.children[index]===selected(next) && period) {
      // Preserve the moving surface across a cached or partial paint.
      if (restore) {
        const focused=document.activeElement;
        queueMicrotask(()=>{if (focused.isConnected && document.activeElement===document.body) focused.focus({preventScroll:true});});
      }
      return previous;
    }
    const from = (active.get(previous)?.node || selected(previous)).getBoundingClientRect();
    queueMicrotask(()=>{
      if (!next.isConnected) return;
      if (restore && document.activeElement===document.body) selected(next)?.focus({preventScroll:true});
      glide(next,from,selected(next),next.children[index]);
    });
    return next;
  }

  function segment(group,selector="input:checked + span") {
    const selected = ()=>group.querySelector(selector);
    let current = selected();
    return ()=>{
      const next = selected();
      if (current!==next) {
        if (!motion.reduced) glide(group,current?.getBoundingClientRect(),next,current);
        current = next;
      }
    };
  }

  // Mobile search already has an icon and an overlay. Unroll it without resizing the header.
  const searches = new WeakMap();
  function search(controls,open) {
    const field = controls?.querySelector(".bk-find"), button = field?.nextElementSibling;
    if (!button) return;
    const input = field.querySelector("input");
    const compact = !!button.offsetWidth;
    if (!compact || motion.reduced) {
      controls.classList.toggle("bk-search-open",open && compact);
      if (open) input.focus();
      else { input.blur(); if (compact) button.focus({preventScroll:true}); }
      return;
    }
    const previous = searches.get(controls);
    if (previous?.open===open || (!previous && controls.classList.contains("bk-search-open")===open)) {
      if (open) input.focus();
      return;
    }
    controls.classList.add("bk-search-open");
    if (open) { field.inert=false; input.focus({preventScroll:true}); }
    else { field.inert=true; button.focus({preventScroll:true}); }
    const area = field.getBoundingClientRect(), trigger = button.getBoundingClientRect();
    const zoom = area.width/field.offsetWidth || 1;
    const centre = trigger.left+trigger.width/2;
    const left = Math.max(0,(centre-area.left-area.height/2)/zoom);
    const right = Math.max(0,(area.right-centre-area.height/2)/zoom);
    const icon = field.querySelector("svg");
    const duration = motion.timing.spring;
    const start = previous?.progress() ?? (open?0:1);
    const end = open?1:0;
    const fraction = p=>start+(end-start)*p;
    const run = (target,frame)=>motion.animate(target,"search",motion.springFrames(t=>frame(fraction(t)),duration),{duration,easing:"linear"});
    // Clip only the paint layer. Typing and dismissal work even on the first frame.
    const surface = previous?.surface || document.createElement("span");
    if (!previous) {
      surface.className="motion-search-surface";
      surface.setAttribute("aria-hidden","true");
      field.append(surface);
    }
    const player = run(surface,t=>({
      clipPath:"inset(0 "+Math.max(0,right*(1-t))+"px 0 "+Math.max(0,left*(1-t))+"px round 99px)"
    }));
    // Keep the compact and expanded search glyphs fixed at their own RTL anchors.
    for (const content of [icon,input,field.querySelector("button")])
      run(content,t=>({opacity:Math.max(0,Math.min(1,2*t-1))}));
    const state={open,surface,progress:()=>fraction(motion.spring((player?.currentTime||0)/1000))};
    searches.set(controls,state);
    const finish=()=>{
      if (searches.get(controls)!==state) return;
      searches.delete(controls);
      surface.remove();
      controls.classList.toggle("bk-search-open",open && !!button.offsetWidth);
      field.inert=false;
    };
    if (player) player.finished.then(finish,finish);
    else finish();
  }

  // Popovers move in the top layer. Positioning must use their unscaled layout size,
  // even when the visual viewport changes during an in-flight transition.
  function bounds(el) {
    const rect = el.getBoundingClientRect();
    if (!el.hasAttribute("data-motion-pop")) return rect;
    const scale = parseFloat(getComputedStyle(el).scale) || 1;
    return {width:rect.width/scale, height:rect.height/scale};
  }
  function menu(el,trigger) {
    if (!trigger || motion.reduced || !el.matches("[popover]:popover-open")) return;
    const anchor = trigger.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    const zoom = bounds(el).width/el.offsetWidth || 1;
    const x = (anchor.left+anchor.width/2)/zoom-parseFloat(el.style.left);
    el.style.transformOrigin = Math.max(0,Math.min(el.offsetWidth,x))+"px "+(rect.top>=anchor.top ? 0 : el.offsetHeight)+"px";
    el.dataset.motionPop="";
  }

  // Retire transient panels immediately from keyboard and pointer interaction.
  // A reopened picker owns its DOM again and must not be removed by an old transition.
  const exits = new WeakMap();
  function dismiss(el,remove=()=>el.remove()) {
    if (!el) return;
    if (el.matches("[popover]:popover-open")) el.hidePopover();
    if (motion.reduced || !el.hasAttribute("data-motion-pop")) return remove();
    const fade=el.getAnimations().find(a=>a.transitionProperty==="opacity");
    if (!fade) return remove();
    exits.set(el,fade);
    el.inert=true;
    const finish=()=>{
      if (exits.get(el)!==fade) return;
      exits.delete(el);
      el.inert=false;
      if (!el.matches("[popover]:popover-open")) remove();
    };
    fade.finished.then(finish,finish);
  }
  document.addEventListener("beforetoggle",event=>{
    const el=event.target;
    if (event.newState==="open" && el.matches("[popover]:is(.shell-dropdown,.filter-menu,.register-action-list,#paperActions,#documentActions,#accountInbox,#tableChoices,#carChoices)"))
      el.dataset.motionPop="";
    if (el.hasAttribute("data-motion-pop")) {
      // A discrete exit can still be painted after native dismissal. Keep it
      // out of keyboard navigation, checkbox queries and the accessibility tree.
      if (event.newState==="closed") queueMicrotask(()=>{
        if (el.isConnected && !el.matches(":popover-open") && el.hasAttribute("popover")) {
          const fade=el.getAnimations().find(a=>a.transitionProperty==="opacity");
          if (!fade) return;
          el.setAttribute("aria-hidden","true");
          el.inert=true;
          const clear=()=>{
            if (el.matches(":popover-open") || el.getAnimations().some(a=>a.transitionProperty==="opacity")) return;
            el.removeAttribute("aria-hidden");
            el.inert=false;
          };
          fade.finished.then(clear,clear);
        }
      });
      else {el.removeAttribute("aria-hidden");el.inert=false;}
    }
    if (event.newState==="open" && exits.has(el)) {
      exits.delete(el);
      el.inert=false;
    }
  },true);
  return { tabs, segment, search, bounds, menu, dismiss };
})();
