// Presentation only. Completion, failure and cancellation are owned by the caller.
const WorkspaceLoading = (() => {
  const revealAfter=WorkspaceMotion.timing.hover/2;
  const node=(tag,name)=>{
    const item=document.createElement(tag);
    item.className=name;
    return item;
  };
  function removeAfter(element,animation){
    if(!animation)return element.remove();
    const remove=()=>element.remove();
    animation.finished.then(remove,remove);
  }

  function progress(button,label,lock){
    const bar=node("span","motion-meter"),fill=node("span","motion-fill");
    const info=node("span","motion-caption");
    bar.setAttribute("aria-hidden","true");
    bar.append(fill,info);
    // Keep the accessible progress indicator in the active modal, outside the button.
    const status=node("span","motion-status");
    status.setAttribute("role","progressbar");
    status.setAttribute("aria-label",label);
    (lock||button.parentElement).append(status);
    if(lock)lock.dataset.inlineProgress="";
    button.dataset.motionProgress="";
    button.append(bar);
    function update(done,total){
      if(!total)return;
      const value=Math.floor(100*done/total);
      status.setAttribute("aria-valuenow",value);
      bar.style.setProperty("--done",done/total);
      info.textContent=value+"%";
      bar.dataset.determinate="";
    }
    function success(){
      status.setAttribute("aria-valuenow",100);
      if(WorkspaceMotion.reduced||!button.isConnected)return;
      const {left,top,width,height}=button.getBoundingClientRect();
      if(!width||!height)return;
      // Both download dialogs close immediately. Finish at the button's previous
      // bounds without keeping the modal open or holding the operation promise.
      const check=node("span","motion-complete");
      check.setAttribute("aria-hidden","true");
      check.textContent="✓ 100%";
      Object.assign(check.style,{left:left+"px",top:top+"px",width:width+"px",height:height+"px"});
      document.body.append(check);
      removeAfter(check,WorkspaceMotion.animate(check,"complete",[
        {transform:"scale(.96,.3)",opacity:0},
        {transform:"scale(1)",opacity:1,offset:.32},
        {transform:"scale(1)",opacity:1,offset:.76},
        {transform:"scale(.98)",opacity:0}
      ],{duration:WorkspaceMotion.timing.morph}));
    }
    function end(){
      bar.remove();status.remove();delete button.dataset.motionProgress;
    }
    return {update,success,end};
  }

  // Reuse the real dashboard card and grid rules, including the employee's
  // custom order. Placeholders never contain records, controls or zero counts.
  function card(key,nested=false){
    const block=node("div",nested?"motion-widget":key==="metrics"?"motion-totals bk-sales-totals":"dash-card");
    block.dataset.skeletonCard=key;
    block.setAttribute("aria-hidden","true");
    if(key==="metrics"){
      for(let i=0;i<2;i++){
        const metric=node("span","bk-metric");
        metric.append(node("span","motion-line"),node("strong","motion-line"),node("small","motion-line"));
        block.append(metric);
      }
      return block;
    }
    if(!nested)block.append(node("h2","motion-line"));
    if(key==="ownership"){
      const meter=node("div","motion-ownership-meter");
      meter.append(node("strong","motion-line"),node("span","motion-line"),node("span","motion-line"));
      block.append(meter);
    }
    const count=key==="attention"||key==="banks"?4:3;
    for(let i=0;i<count;i++){
      const line=node("div","dash-line");
      line.append(node("i","motion-line"),node("i","motion-line"));
      if((key==="finance"||key==="attention")&&i===count-1){
        const label=node("span","motion-detail");
        label.append(node("i","motion-line"),node("small","motion-line"));
        line.firstChild.replaceWith(label);
      }
      block.append(line);
    }
    if(!nested&&["ownership","finance","banks"].includes(key))block.append(node("p","dash-note motion-line"));
    return block;
  }
  function skeleton(label,view,layout){
    const box=node("div","loading-state motion-skeleton"),caption=node("span","motion-status");
    box.dataset.skeleton=view;
    box.setAttribute("role","status");
    caption.textContent=label;
    box.append(caption);
    if(layout){
      for(const key of layout.order)if(!layout.hidden.includes(key))box.append(card(key));
    }else if(view==="ownership"||view==="banks"){
      box.append(card(view,true));
    }else if(view==="agencies"){
      const tools=node("div","agency-bar");
      tools.setAttribute("aria-hidden","true");
      for(let i=0;i<3;i++)tools.append(node("i","motion-line"));
      box.append(tools);
      for(let i=0;i<7;i++){
        const row=node("div",i?"agency-grid motion-agency-row":"agency-grid agency-head");
        row.setAttribute("aria-hidden","true");
        for(let j=0;j<7;j++)row.append(node("i","motion-line"));
        box.append(row);
      }
    }else{
      for(let i=0;i<8;i++){
        const row=node("div","motion-row");
        row.setAttribute("aria-hidden","true");
        for(let j=0;j<6;j++)row.append(node("i","motion-line"));
        box.append(row);
      }
    }
    // Don't flash placeholders on cached reads or on a single-frame operation.
    if(!WorkspaceMotion.reduced){
      box.style.opacity="0";
      requestAnimationFrame(()=>{
        if(!box.isConnected)return;
        box.style.removeProperty("opacity");
        const enter=WorkspaceMotion.animate(box,"loading",[{opacity:0},{opacity:1}],
          {duration:WorkspaceMotion.timing.hover,delay:revealAfter,fill:"backwards"});
        if(enter)box.enter=enter;
      });
    }
    return box;
  }

  function handoff(box,target){
    if(!box?.enter||!target?.isConnected||WorkspaceMotion.reduced)return false;
    const elapsed=box.enter.currentTime;
    if(!elapsed||elapsed<=revealAfter)return false;
    const opacity=box.enter.effect.getComputedTiming().progress;
    WorkspaceMotion.cancel(box,"loading");
    box.className="motion-skeleton motion-out";
    box.setAttribute("aria-hidden","true");
    box.removeAttribute("role");
    box.inert=true;
    target.append(box);
    removeAfter(box,WorkspaceMotion.animate(box,"handoff",[
      {opacity:opacity??1,filter:"blur(0)"},{opacity:0,filter:"blur(2px)"}
    ]));
    // Keep the blur on the bounded placeholder, never on an entire long archive.
    WorkspaceMotion.animate(target,"incoming",[{opacity:.7},{opacity:1}]);
    return true;
  }
  return {skeleton,handoff,progress};
})();
