// Detect on a small copy. Only resample the full-resolution photograph once,
// after a four-sided sheet is distinguishable from its surroundings.
const DocumentScan={
  cross(a,b,c){return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);},
  area(poly){
    return Math.abs(poly.reduce((sum,a,i)=>{const b=poly[(i+1)%poly.length];return sum+a.x*b.y-b.x*a.y;},0))/2;
  },
  corners(points){
    points.sort((a,b)=>a.x-b.x||a.y-b.y);
    const half=sequence=>{
      const chain=[];
      for(const p of sequence){
        while(chain.length>1&&this.cross(chain.at(-2),chain.at(-1),p)<=0)chain.pop();
        chain.push(p);
      }
      chain.pop();return chain;
    };
    const hull=half(points).concat(half(points.reverse()));
    const area=this.area(hull);
    if(hull.length<4||!area)return null;
    // Removing the smallest corner first leaves the intersections of the long sides.
    while(hull.length>4){
      let least=Infinity,drop=0;
      for(let i=0;i<hull.length;i++){
        const bend=this.cross(hull[(i+hull.length-1)%hull.length],hull[i],hull[(i+1)%hull.length]);
        if(bend<least){least=bend;drop=i;}
      }
      hull.splice(drop,1);
    }
    if(this.area(hull)<area*.90)return null;
    const start=hull.reduce((i,p,j)=>p.x+p.y<hull[i].x+hull[i].y?j:i,0);
    return hull.slice(start).concat(hull.slice(0,start));
  },
  // Sample perpendicular to each side. Vote for long straight transitions
  // instead of assuming the whole sheet is brighter than the table.
  edgeLines(light,w,h,vertical,far){
    const across=vertical?w:h,along=vertical?h:w,step=vertical?1:w,stride=vertical?w:1;
    const rays=[],stepAlong=Math.max(2,Math.floor(along/56));
    const sign=far?-1:1,dir=sign*step;
    for(let v=3;v<along-3;v+=stepAlong){
      const candidates=[];
      for(let i=3;i<across*.55;i++){
        const x=far?across-1-i:i,k=x*step+v*stride;
        // Measure a step between pixels, with most weight on the two
        // adjacent samples. Keep opposite transitions separate: the dark
        // start of a printed frame may be only a few pixels from the sheet.
        const delta=(4*(light[k]-light[k-dir])+2*(light[k+dir]-light[k-2*dir])+light[k+2*dir]-light[k-3*dir])/7;
        const diff=Math.abs(delta);
        if(diff<4)continue;
        const u=x-sign*.5,last=candidates.at(-1);
        if(last&&last.delta*delta>0&&Math.abs(last.u-u)<=2){
          if(last.diff<diff)Object.assign(last,{u,diff,delta});
        }else candidates.push({u,diff,delta,v:v-along/2});
      }
      for(let i=0;i<candidates.length;i++){
        const p=candidates[i],depth=(far?across-1-p.u:p.u)/across;
        p.order=i;
        p.weight=Math.min(1,p.diff/8)*(1-depth*.85);
      }
      // Keep the first faint outer edge even when there are dark text lines.
      if(candidates.length>7)candidates.splice(2,candidates.length-2,...candidates.slice(2).sort((a,b)=>b.weight-a.weight).slice(0,5));
      rays.push(candidates);
    }
    const points=rays.flat(),lines=[];
    const tolerance=Math.max(2.5,along*.012),bins=new Float32Array(Math.ceil(across/tolerance)+2);
    // Give the first visible transition its own vote. Closely spaced table
    // rules otherwise crowd a pale outer page out of all the top bins.
    for(let rank=0;rank<4&&points.length>=rays.length*.24;rank++){
      let best=0,m=0,b=0;
      for(let i=-26;i<=26;i++){
        const slope=i*.025;
        bins.fill(0);
        for(const p of points){
          if(!p.weight||(rank<2&&rank!==p.order))continue;
          const x=(p.u-slope*p.v)/tolerance;
          if(x<0||x>bins.length-2)continue;
          const j=Math.floor(x);
          bins[j]+=(1-(x-j))*p.weight;bins[j+1]+=(x-j)*p.weight;
        }
        for(let j=0;j<bins.length;j++)if(bins[j]>best){best=bins[j];b=j*tolerance;m=slope;}
      }
      if(best<rays.length*.095){if(rank<2)continue;break;}
      let support=0;
      for(let pass=0;pass<3;pass++){
        let sx=0,sy=0,sxx=0,sxy=0,sum=0;support=0;
        const limit=tolerance*(pass===0?1.2:pass===1?.9:.62);
        for(const ray of rays){
          let chosen,err=limit;
          for(const p of ray){
            if(!p.weight||(rank<2&&rank!==p.order))continue;
            const dist=Math.abs(p.u-m*p.v-b);
            if(dist<err){chosen=p;err=dist;}
          }
          if(!chosen)continue;
          const {v,u,weight}=chosen;support++;
          sx+=v*weight;sy+=u*weight;sxx+=v*v*weight;sxy+=v*u*weight;sum+=weight;
        }
        const denom=sxx*sum-sx*sx;
        if(denom<1)break;
        m=(sxy*sum-sx*sy)/denom;b=(sy-m*sx)/sum;
      }
      if(support>=rays.length*.24&&Math.abs(m)<.75)lines.push({m,b:b-m*along/2});
      else if(rank<2)continue;
      for(const p of points)if(Math.abs(p.u-m*p.v-b)<1.35*tolerance)p.weight=0;
    }
    return lines;
  },
  edgeQuads(light,w,h,consider){
    const sides=[true,false].flatMap(vertical=>[false,true].map(far=>this.edgeLines(light,w,h,vertical,far)));
    const corner=(v,u)=>{
      const x=(v.b+v.m*u.b)/(1-v.m*u.m);
      return {x,y:u.m*x+u.b};
    };
    for(const l of sides[0])for(const r of sides[1])for(const t of sides[2])for(const b of sides[3])
      consider([corner(l,t),corner(r,t),corner(r,b),corner(l,b)]);
  },
  find(image,width,height,portrait,sampleSize=412){
    if(!width||!height)return null;
    // The portrait view is a centre crop of the camera sensor. Keep a little
    // context outside the guides, including when the sensor is landscape.
    const sw=portrait?Math.min(width,height*.94):width,sh=portrait?Math.min(height,width*1.85):height;
    const sx=(width-sw)/2,sy=(height-sh)/2,scale=Math.min(1,sampleSize/Math.max(sw,sh));
    const w=Math.round(sw*scale),h=Math.round(sh*scale);
    if(Math.min(w,h)<48)return null;
    const sample=this.sample??=document.createElement("canvas");
    if(sample.width!==w||sample.height!==h){sample.width=w;sample.height=h;}
    const ctx=sample.getContext("2d",{willReadFrequently:true});
    ctx.fillStyle="#fff";ctx.fillRect(0,0,w,h);ctx.drawImage(image,sx,sy,sw,sh,0,0,w,h);
    const pixel=ctx.getImageData(0,0,w,h).data,n=w*h,light=new Uint8Array(n),hist=new Uint32Array(256);
    let total=0;
    for(let i=0;i<n;i++){
      // A neutral sheet and a coloured desk can have identical luminance.
      const j=i*4,r=pixel[j],g=pixel[j+1],b=pixel[j+2],chroma=Math.max(r,g,b)-Math.min(r,g,b);
      const v=Math.max(0,((54*r+183*g+19*b)>>8)-Math.min(42,chroma>>1));
      light[i]=v;hist[v]++;total+=v;
    }
    let weight=0,sum=0,best=0,threshold=0,white=0;
    for(let v=0;v<255;v++){
      weight+=hist[v];sum+=v*hist[v];
      if(weight<n*.90)white=v;
      if(!weight||weight===n)continue;
      const diff=sum/weight-(total-sum)/(n-weight),score=weight*(n-weight)*diff*diff;
      if(score>best){best=score;threshold=v;}
    }
    if(white<45||!best)return null;
    const sampleAt=(x,y)=>x<0||x>=w||y<0||y>=h?null:light[Math.floor(y)*w+Math.floor(x)];
    // A paper edge separates two surfaces. An ink rule has essentially
    // the same surface on both sides, even when its local contrast is high.
    const support=(quad,shortSide)=>{
      const near=Math.max(2.5,shortSide*.014),far=Math.max(near*2.5,shortSide*.05);
      let sides=0,totalHits=0,extensions=0;
      for(let i=0;i<4;i++){
        const a=quad[i],b=quad[(i+1)%4],dx=b.x-a.x,dy=b.y-a.y,length=Math.hypot(dx,dy);
        if(length<Math.min(w,h)*.16)return 0;
        const nx=-dy/length,ny=dx/length;
        let hits=0;
        for(let j=1;j<=21;j++){
          const x=a.x+dx*j/22,y=a.y+dy*j/22;
          const inside=sampleAt(x+nx*near,y+ny*near),outside=sampleAt(x-nx*near,y-ny*near);
          if(inside===null||outside===null||Math.abs(inside-outside)<5)continue;
          const edge=inside-outside;
          // Probe beyond a thick frame, allowing for ink and shadow. Require
          // the transition to persist rather than rewarding its darkness.
          const inner=Math.max(inside,sampleAt(x+nx*far,y+ny*far),sampleAt(x+nx*far*1.42,y+ny*far*1.42));
          const outer=Math.max(outside,sampleAt(x-nx*far,y-ny*far)??outside,sampleAt(x-nx*far*1.42,y-ny*far*1.42)??outside);
          const step=inner-outer;
          if(step*edge>0&&Math.abs(step)>=Math.max(4,Math.abs(edge)*.25))hits++;
        }
        // A desk edge that continues past an alleged corner does not
        // belong to that corner. Avoid mixing a mat edge and a paper edge.
        for(const end of [-1,1]){
          let through=0;
          for(const pct of [.048,.08,.115]){
            const fraction=(end<0?0:1)+end*pct;
            const x=a.x+dx*fraction,y=a.y+dy*fraction;
            const u=sampleAt(x+nx*near,y+ny*near),v=sampleAt(x-nx*near,y-ny*near);
            if(u!==null&&v!==null&&Math.abs(u-v)>=7)through++;
          }
          if(through>=2)extensions++;
        }
        if(hits>=10)sides++;
        if(i+1-sides>1)return 0;
        totalHits+=hits;
      }
      if(sides<3||totalHits<46)return 0;
      return (.8+.2*totalHits/84)*(sides===4?1:.74)*Math.pow(.76,extensions);
    };
    const queue=new Int32Array(n),seen=new Uint8Array(n),minCount=n*.13;
    let winner=null,bestScore=0;
    const consider=(quad,count=n)=>{
      if(!quad||quad.some((p,i)=>!Number.isFinite(p.x+p.y)||p.x<0||p.y<0||p.x>=w||p.y>=h||
          this.cross(p,quad[(i+1)%4],quad[(i+2)%4])<=0))return;
      const area=this.area(quad);
      if(area<n*.13||area>n*.985||count<area*.53)return;
      const dist=(i,j)=>Math.hypot(quad[i].x-quad[j].x,quad[i].y-quad[j].y);
      const wide=(dist(0,1)+dist(2,3))/2,tall=(dist(1,2)+dist(3,0))/2,ratio=wide/tall;
      if(ratio<.39||ratio>(portrait?1.12:2.1))return;
      const cx=quad.reduce((sum,p)=>sum+p.x,0)/4,cy=quad.reduce((sum,p)=>sum+p.y,0)/4;
      const offset=Math.max(Math.abs(cx/w-.5),Math.abs(cy/h-.5));
      if(portrait&&offset>.32)return;
      // Rank credible outlines by sheet area and A4 proportions. A heavy
      // internal table must never win merely because its ink is darker.
      const shape=portrait?ratio:Math.min(ratio,1/ratio);
      const error=Math.log(shape/(210/297));
      const geometric=area*(1-offset*.16)/(1+10*error*error);
      if(geometric<=bestScore)return;
      const confidence=support(quad,Math.min(wide,tall));
      if(!confidence)return;
      const score=geometric*confidence;
      if(score>bestScore){bestScore=score;winner=quad;}
    };
    this.edgeQuads(light,w,h,consider);
    for(const cut of new Set([threshold,Math.max(threshold,white-38),white-19])){
      seen.fill(0);
      for(let seed=0;seed<n;seed++){
        if(seen[seed]||light[seed]<=cut)continue;
        let length=1,head=0;queue[0]=seed;seen[seed]=1;
        const visit=i=>{if(!seen[i]&&light[i]>cut){seen[i]=1;queue[length++]=i;}};
        while(head<length){
          const i=queue[head++],x=i%w;
          if(x)visit(i-1);
          if(x+1<w)visit(i+1);
          if(i>=w)visit(i-w);
          if(i+w<n)visit(i+w);
        }
        if(length<minCount||length>n*.97)continue;
        const left=new Int16Array(h).fill(w),right=new Int16Array(h).fill(-1);
        for(let j=0;j<length;j++){
          const x=queue[j]%w,y=Math.floor(queue[j]/w);left[y]=Math.min(left[y],x);right[y]=Math.max(right[y],x);
        }
        const boundary=[];
        for(let y=0;y<h;y++)if(left[y]<=right[y])boundary.push({x:left[y],y},{x:right[y],y});
        consider(this.corners(boundary),length);
      }
    }
    if(!winner)return null;
    // Include a narrow margin so corner marks and signatures survive rounding.
    const cx=winner.reduce((s,p)=>s+p.x,0)/4,cy=winner.reduce((s,p)=>s+p.y,0)/4;
    return winner.map(p=>({x:Math.max(0,Math.min(width-1,sx+(p.x+.5+(p.x-cx)*.009)*sw/w)),
      y:Math.max(0,Math.min(height-1,sy+(p.y+.5+(p.y-cy)*.009)*sh/h))}));
  },
  rectify(image,corners,portrait=false){
    const [a,b,c,d]=corners,dist=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y);
    const wide=(dist(a,b)+dist(d,c))/2,tall=(dist(a,d)+dist(b,c))/2;
    const ratio=!portrait&&wide>tall*1.15?297/210:210/297;
    const h=Math.max(2,Math.round(Math.min(2340,2340/ratio,Math.max(tall,wide/ratio)))),w=Math.max(2,Math.round(h*ratio));
    const left=Math.floor(Math.min(...corners.map(p=>p.x))),top=Math.floor(Math.min(...corners.map(p=>p.y)));
    const cw=Math.ceil(Math.max(...corners.map(p=>p.x)))-left+1,ch=Math.ceil(Math.max(...corners.map(p=>p.y)))-top+1;
    const scale=Math.min(1,2600/Math.max(cw,ch)),source=document.createElement("canvas");
    const sw=source.width=Math.max(2,Math.round(cw*scale)),sh=source.height=Math.max(2,Math.round(ch*scale));
    const ctx=source.getContext("2d",{willReadFrequently:true});
    ctx.fillStyle="#fff";ctx.fillRect(0,0,sw,sh);ctx.drawImage(image,left,top,cw,ch,0,0,sw,sh);
    const pixels=ctx.getImageData(0,0,sw,sh).data,output=document.createElement("canvas");
    source.width=source.height=0;
    output.width=w;output.height=h;
    const out=output.getContext("2d"),frame=out.createImageData(w,h),data=frame.data;
    // Unit square to photographed quadrilateral, using inverse mapping to avoid holes.
    const dx=b.x-c.x,ex=d.x-c.x,dy=b.y-c.y,ey=d.y-c.y;
    const px=a.x-b.x+c.x-d.x,py=a.y-b.y+c.y-d.y,det=dx*ey-ex*dy;
    if(Math.abs(det)<1)return null;
    const g=(px*ey-ex*py)/det,k=(dx*py-px*dy)/det;
    const ax=(b.x-a.x+g*b.x)/(w-1),ay=(b.y-a.y+g*b.y)/(w-1),dg=g/(w-1);
    const bx=d.x-a.x+k*d.x,by=d.y-a.y+k*d.y;
    for(let y=0,i=0;y<h;y++){
      const v=y/(h-1);let xx=a.x+bx*v,yy=a.y+by*v,z=1+k*v;
      for(let x=0;x<w;x++,xx+=ax,yy+=ay,z+=dg,i+=4){
        const sx=Math.max(0,Math.min(sw-1.001,(xx/z-left)*sw/cw)),sy=Math.max(0,Math.min(sh-1.001,(yy/z-top)*sh/ch));
        const lo=Math.floor(sx),row=Math.floor(sy),fx=sx-lo,fy=sy-row,j=4*(row*sw+lo),below=j+4*sw;
        for(let channel=0;channel<3;channel++){
          const u=j+channel,t=below+channel;
          data[i+channel]=(pixels[u]+fx*(pixels[u+4]-pixels[u]))*(1-fy)+(pixels[t]+fx*(pixels[t+4]-pixels[t]))*fy;
        }
        data[i+3]=255;
      }
    }
    out.putImageData(frame,0,0);return output;
  },
  page(image,width,height,portrait=false){
    const corners=this.find(image,width,height,portrait);
    return corners&&this.rectify(image,corners,portrait);
  },
  // The camera video uses object-fit:cover. Convert through its displayed
  // rectangle rather than assuming that the sensor itself has A4 proportions.
  viewport(video){
    const w=video.videoWidth,h=video.videoHeight,box=video.getBoundingClientRect();
    const ratio=box.width&&box.height?box.width/box.height:210/297;
    const width=Math.min(w,h*ratio),height=width/ratio;
    return {w,h,width,height,left:(w-width)/2,top:(h-height)/2};
  },
  clearGuide(outline){
    outline.parentElement.removeAttribute("data-paper-found");
    outline.removeAttribute("points");
  },
  // Read the four points that are actually drawn, synchronously at shutter
  // time. No new border search may move them during JPEG preparation.
  captureGuide(camera,outline,canvas){
    const view=this.viewport(camera.video);
    const found=outline.parentElement.hasAttribute("data-paper-found")&&outline.points.numberOfItems===4;
    const source=found?Array.from(outline.points):[{x:0,y:0},{x:100,y:0},{x:100,y:100},{x:0,y:100}];
    const corners=source.map(p=>({
      x:Math.min(canvas.width-1,(view.left+view.width*p.x/100)*canvas.width/view.w),
      y:Math.min(canvas.height-1,(view.top+view.height*p.y/100)*canvas.height/view.h)
    }));
    return {corners,review:!found};
  },
  guide(camera,outline){
    const {dialog,video}=camera;
    if(!dialog.open||dialog.dataset.cameraState!=="live"||document.hidden||video.readyState<2)
      return this.clearGuide(outline);
    const {w,h,width,height,left,top}=this.viewport(video);
    const detected=this.find(video,w,h,true,256);
    if(!detected)return this.clearGuide(outline);
    const points=detected.map(p=>({x:(p.x-left)*100/width,y:(p.y-top)*100/height}));
    // A small allowance for the safety margin around the detected paper.
    if(points.some(p=>p.x< -1||p.x>101||p.y< -1||p.y>101))return this.clearGuide(outline);
    const clamp=v=>Math.max(0,Math.min(100,v));
    const prior=outline.points;
    const polygon=points.map(({x,y},i)=>{
      if(prior.numberOfItems===4){
        const old=prior.getItem(i);
        // Smooth small hand tremors only. Follow deliberate moves immediately.
        if(Math.hypot(x-old.x,y-old.y)<1.6){x=old.x*.55+x*.45;y=old.y*.55+y*.45;}
      }
      return clamp(x)+","+clamp(y);
    });
    outline.setAttribute("points",polygon.join(" "));
    outline.parentElement.setAttribute("data-paper-found","");
  }
};
