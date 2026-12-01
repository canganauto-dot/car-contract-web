// Keep the sheet coordinate system independent of the scrollable window around it.
class ArchiveViewport {
  constructor(body,signal){
    this.body=body;
    this.zoom=$("viewZoom");
    this.factor=1;
    this.zoom.value="1";
    this.zoom.hidden=false;
    body.dataset.sheets="";
    body.scrollTo(0,0);
    this.fit();
    const resize=new ResizeObserver(()=>this.fit());
    resize.observe(body);
    this.zoom.addEventListener("change",()=>this.scale(Number(this.zoom.value),this.center()),{signal});
    const pair=event=>{
      const [a,b]=event.touches;
      return {x:(a.clientX+b.clientX)/2,y:(a.clientY+b.clientY)/2,d:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)};
    };
    let pinch=null;
    body.addEventListener("touchstart",event=>{
      if(event.touches.length!==2){pinch=null;return;}
      const p=pair(event);
      pinch={point:p,anchor:this.anchor(p),factor:this.factor};
      if(event.cancelable)event.preventDefault();
    },{passive:false,signal});
    body.addEventListener("touchmove",event=>{
      if(!pinch||event.touches.length!==2)return;
      if(event.cancelable)event.preventDefault();
      const p=pair(event);
      this.scale(pinch.factor*p.d/Math.max(1,pinch.point.d),p,pinch.anchor);
    },{passive:false,signal});
    for(const type of ["touchend","touchcancel"])body.addEventListener(type,()=>{pinch=null;},{signal});
    body.addEventListener("wheel",event=>{
      if(!event.ctrlKey)return;
      event.preventDefault();
      this.scale(this.factor*Math.exp(-Math.max(-200,Math.min(200,event.deltaY))*.008),{x:event.clientX,y:event.clientY});
    },{passive:false,signal});
    signal.addEventListener("abort",()=>{
      resize.disconnect();this.custom?.remove();this.zoom.hidden=true;
      delete body.dataset.sheets;body.style.removeProperty("--archive-page-zoom");
    },{once:true});
  }
  fit(){
    const body=this.body,css=getComputedStyle(body);
    const width=body.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight);
    if(width<=0)return;
    this.fitZoom=Math.min(1,width/(210*MM));
    body.style.setProperty("--archive-page-zoom",this.fitZoom*this.factor);
  }
  center(){
    const r=this.body.getBoundingClientRect();
    return {x:r.left+r.width/2,y:r.top+r.height/2};
  }
  anchor(point){
    const page=document.elementFromPoint(point.x,point.y)?.closest(".paper")||this.body.querySelector(".paper");
    if(!page||!this.body.contains(page))return null;
    const r=page.getBoundingClientRect();
    return {page,x:(point.x-r.left)/r.width,y:(point.y-r.top)/r.height};
  }
  scale(next,point,anchor=this.anchor(point)){
    this.factor=Math.min(4,Math.max(1,next));
    this.fit();
    if(anchor){
      const r=anchor.page.getBoundingClientRect(),bodyRect=this.body.getBoundingClientRect();
      const units=bodyRect.width/this.body.offsetWidth||1;
      this.body.scrollBy((r.left+r.width*anchor.x-point.x)/units,(r.top+r.height*anchor.y-point.y)/units);
    }
    const value=String(this.factor);
    const exact=[...this.zoom.options].some(o=>o!==this.custom&&o.value===value);
    if(!exact){
      this.custom??=new Option();
      this.custom.value=value;this.custom.textContent=Math.round(this.factor*100)+"٪";
      if(!this.custom.isConnected)this.zoom.add(this.custom);
    }else this.custom?.remove();
    this.zoom.value=value;
  }
  // Reserve every page's place up front. Only nearby scans need a bitmap.
  async scans(blob,signal){
    const reader=await ArchiveOutput.reader();
    signal.throwIfAborted();
    const job=reader.getDocument({data:await blob.arrayBuffer(),isEvalSupported:false,useSystemFonts:true});
    const release=()=>{observer?.disconnect();void job.destroy().catch(()=>{});};
    let observer;
    if(signal.aborted){release();signal.throwIfAborted();}
    signal.addEventListener("abort",release,{once:true});
    try{
      const pdf=await job.promise,first=await pdf.getPage(1),size=first.getViewport({scale:1});
      signal.throwIfAborted();
      const sheets=Array.from({length:pdf.numPages},(_,i)=>{
        const sheet=document.createElement("article");
        sheet.className="paper archive-scan";sheet.dataset.scanPage=i+1;
        sheet.style.setProperty("--scan-ratio",size.width+"/"+size.height);
        return sheet;
      });
      const nearby=new Set([sheets[0]]),pending=new WeakSet();
      const render=async sheet=>{
        const page=await pdf.getPage(Number(sheet.dataset.scanPage));
        signal.throwIfAborted();
        const base=page.getViewport({scale:1}),view=page.getViewport({scale:Math.min(2000/base.width,2600/base.height)});
        const canvas=document.createElement("canvas");
        canvas.width=Math.ceil(view.width);canvas.height=Math.ceil(view.height);
        try{
          await page.render({canvasContext:canvas.getContext("2d"),viewport:view}).promise;
          signal.throwIfAborted();
          sheet.style.setProperty("--scan-ratio",base.width+"/"+base.height);
          if(nearby.has(sheet))sheet.replaceChildren(canvas);
        }finally{page.cleanup();}
      };
      this.body.append(...sheets);
      await render(sheets[0]);
      observer=new IntersectionObserver(entries=>{
        for(const {target,isIntersecting} of entries){
          if(!isIntersecting){
            nearby.delete(target);target.replaceChildren();
            continue;
          }
          nearby.add(target);
          if(target.firstChild||pending.has(target))continue;
          pending.add(target);
          render(target).catch(()=>{
            if(signal.aborted||!nearby.has(target))return;
            const retry=document.createElement("button");retry.textContent="إعادة تحميل الصفحة";
            retry.onclick=()=>{retry.remove();observer.unobserve(target);observer.observe(target);};
            target.replaceChildren(retry);
          }).finally(()=>pending.delete(target));
        }
      },{root:this.body,rootMargin:"100% 0px"});
      for(const sheet of sheets)observer.observe(sheet);
    }catch(e){signal.removeEventListener("abort",release);release();throw e;}
  }
}
