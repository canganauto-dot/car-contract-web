// Decorative motion is independent of the editors' positioning and drop decisions.
const WorkspaceTactile = (() => {
  const motion=WorkspaceMotion;
  const spring=(node,key,frame)=>motion.animate(node,key,motion.springFrames(p=>frame(1-p)),
    {duration:motion.timing.spring,easing:"linear"});

  function lift(row,start) {
    let last=start, angle=0, raised=false;
    function track(event,shift) {
      if(motion.reduced)return;
      if(!raised){
        motion.cancel(row,"lift");
        raised=true;
        row.dataset.motionLift="";
      }
      const elapsed=Math.max(12,event.timeStamp-last.timeStamp);
      const vx=(event.clientX-last.clientX)/elapsed, vy=(event.clientY-last.clientY)/elapsed;
      angle=Math.max(-2.6,Math.min(2.6,(vx+.6*vy)*2));
      row.style.setProperty("--drag-angle",angle+"deg");
      row.style.setProperty("--drag-scale",1.012+Math.min(.012,Math.hypot(vx,vy)*.006));
      if(shift!==undefined)row.style.setProperty("--drag-shift",shift+"px");
      last=event;
    }
    function release(target=row,shift=-3) {
      if(!raised)return;
      const visual=row.isConnected && getComputedStyle(row);
      const rotation=visual?parseFloat(visual.rotate)||0:angle;
      const scale=visual?parseFloat(visual.scale)||1:1.018;
      delete row.dataset.motionLift;
      row.style.removeProperty("--drag-angle");
      row.style.removeProperty("--drag-scale");
      row.style.removeProperty("--drag-shift");
      if(target&&!motion.reduced)spring(target,"lift",r=>({
        rotate:rotation*r+"deg",scale:1+(scale-1)*r,translate:"0 "+shift*r+"px"
      }));
      raised=false;
    }
    return {track,release};
  }

  // Keep the platform drag image, selection, auto-scroll and all original drop handlers.
  // A drop can rebuild the entire list, so settle the newly rendered row by its stable key.
  document.addEventListener("dragstart",event=>{
    if(motion.reduced||event.defaultPrevented||!(event.target instanceof Element))return;
    const row=event.target.closest(".dash-options > li[draggable], .book-editor-surface [data-book-key][draggable]");
    if(!row)return;
    const list=row.closest(".dash-options,.book-editor-surface");
    const key=row.dataset.widget?"data-widget":"data-book-key";
    const selector="["+key+'="'+CSS.escape(row.getAttribute(key))+'"]';
    const drag=lift(row,event), events=new AbortController(), options={signal:events.signal};
    const finish=()=>{
      events.abort();
      drag.release(list.querySelector(selector));
    };
    document.addEventListener("dragover",e=>drag.track(e),options);
    document.addEventListener("drop",finish,options);
    row.addEventListener("dragend",finish,options);
    window.addEventListener("blur",finish,options);
  });

  // The customiser redraws its rows for arrow controls as well as pointer drops.
  function reorder(list,key) {
    if(motion.reduced)return ()=>{};
    const oldTop=list.getBoundingClientRect().top;
    const before=new Map(Array.from(list.children,row=>[row.dataset.widget,row.getBoundingClientRect().top-oldTop]));
    const dragging=!!list.querySelector("[data-motion-lift]");
    return ()=>{
      const newTop=list.getBoundingClientRect().top;
      for(const row of list.children){
        if(dragging&&row.dataset.widget===key)continue;
        const rect=row.getBoundingClientRect();
        const delta=(before.get(row.dataset.widget)+newTop-rect.top)*row.offsetHeight/rect.height;
        if(Math.abs(delta)>.5)spring(row,"lift",r=>({translate:"0 "+delta*r+"px"}));
      }
    };
  }

  // HTML drag-and-drop is inconsistent on touch. Only use the existing grab icon,
  // leave the checkbox and arrow controls alone and delegate to the same move callback.
  function touchHandle(list,move) {
    list.addEventListener("pointerdown",event=>{
      const handle=event.target.closest(".dash-options > li > svg:first-child");
      if(!handle||event.pointerType==="mouse"||!event.isPrimary||event.button!==0)return;
      const row=handle.parentElement, id=event.pointerId;
      const rows=Array.from(list.children), boxes=rows.map(el=>el.getBoundingClientRect());
      const start=boxes[rows.indexOf(row)], zoom=start.height/row.offsetHeight;
      const drag=lift(row,event), events=new AbortController(), options={signal:events.signal};
      let target,shift=0;
      handle.setPointerCapture(id);
      list.addEventListener("dragstart",e=>e.preventDefault(),options);
      handle.addEventListener("pointermove",e=>{
        if(e.pointerId!==id || (!target&&Math.abs(e.clientY-event.clientY)<5))return;
        target?.classList.remove("over");
        const i=boxes.findIndex(b=>e.clientY>=b.top&&e.clientY<b.bottom&&e.clientX>=b.left&&e.clientX<=b.right);
        target=rows[i];
        if(target&&target!==row)target.classList.add("over");
        shift=Math.max(boxes[0].top-start.top,Math.min(boxes.at(-1).bottom-start.bottom,e.clientY-event.clientY));
        drag.track(e,shift/zoom);
      },options);
      const finish=e=>{
        if(e.pointerId!=null&&e.pointerId!==id)return;
        events.abort();
        target?.classList.remove("over");
        if(e.type==="pointerup"&&target&&target!==row){
          const i=rows.indexOf(target);
          move(row.dataset.widget,i,"raise");
          drag.release(list.children[i],(start.top+shift-boxes[i].top)/zoom);
        }else drag.release(row,shift/zoom);
      };
      for(const type of ["pointerup","pointercancel","lostpointercapture"])handle.addEventListener(type,finish,options);
      window.addEventListener("blur",finish,options);
    });
  }

  // Translate the scrollport, never its contents or scrollTop. The parent clips the
  // displacement without creating scrollable overflow. Native scrolling stays passive.
  let touch,pull,wheelEnd;
  function scrollport(target) {
    if(!(target instanceof Element)||motion.reduced||target.closest("input,select,textarea,dialog,[contenteditable],.filter-menu,[popover]"))return;
    const view=target.closest("#salesWorkspace > div");
    if(!view?.firstElementChild?.matches(".bk-main,.forms-register")||view.scrollHeight<=view.clientHeight)return;
    for(let node=target;node!==view;node=node.parentElement){
      if(node.scrollHeight>node.clientHeight&&/auto|scroll/.test(getComputedStyle(node).overflowY))return;
    }
    return view;
  }
  function release() {
    clearTimeout(wheelEnd);
    if(!pull)return;
    const {view,y}=pull;
    pull=null;
    view.style.removeProperty("translate");
    if(!motion.reduced)spring(view,"edge",r=>({translate:"0 "+y*r+"px"}));
  }
  function stretch(view,delta) {
    const max=view.scrollHeight-view.clientHeight, pos=view.scrollTop;
    // Negative or beyond-maximum scrollTop indicates the browser is already bouncing.
    if(motion.reduced||!view.firstElementChild?.matches(".bk-main,.forms-register")||!delta||max<=0||pos<0||pos>max+1||(delta>0?pos>1:pos<max-1)){
      release();return;
    }
    const limit=Math.min(34,view.clientHeight*.075);
    if(pull?.view!==view){
      release();
      // Invert the resistance curve if another pull interrupts the spring.
      const y=parseFloat(getComputedStyle(view).translate.split(" ")[1])||0;
      motion.cancel(view,"edge");
      pull={view,distance:Math.abs(y)<limit?3*limit*y/(limit-Math.abs(y)):0};
    }
    pull.distance+=delta;
    pull.y=limit*pull.distance/(3*limit+Math.abs(pull.distance));
    view.style.translate="0 "+pull.y+"px";
  }
  const passive={passive:true};
  document.addEventListener("wheel",e=>{
    if(touch||e.defaultPrevented||e.ctrlKey||e.shiftKey||Math.abs(e.deltaX)>=Math.abs(e.deltaY))return;
    const view=scrollport(e.target);
    if(!view)return;
    stretch(view,-e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?view.clientHeight:1));
    if(pull){
      clearTimeout(wheelEnd);
      wheelEnd=setTimeout(release,85);
    }
  },passive);
  document.addEventListener("touchstart",e=>{
    release();
    const view=e.touches.length===1&&scrollport(e.target);
    touch=view?{view,last:e.touches[0]}:null;
  },passive);
  document.addEventListener("touchmove",e=>{
    if(!touch||e.touches.length!==1)return;
    const point=e.touches[0], dx=point.clientX-touch.last.clientX,dy=point.clientY-touch.last.clientY;
    touch.last=point;
    if(Math.abs(dy)>Math.abs(dx))stretch(touch.view,dy);
  },passive);
  const reset=()=>{touch=null;release();};
  for(const type of ["touchend","touchcancel","blur","beforeprint"])window.addEventListener(type,reset,passive);
  document.addEventListener("visibilitychange",reset);
  matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change",reset);
  return {lift,reorder,touchHandle};
})();
