// Detect on a small copy. Only resample the full-resolution photograph once,
// after a bright four-sided sheet is distinguishable from its surroundings.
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
  find(image,width,height,portrait,sampleSize=360){
    const scale=Math.min(1,sampleSize/Math.max(width,height));
    const sample=document.createElement("canvas"),w=sample.width=Math.max(1,Math.round(width*scale)),h=sample.height=Math.max(1,Math.round(height*scale));
    if(Math.min(w,h)<48)return null;
    const ctx=sample.getContext("2d",{willReadFrequently:true});
    ctx.drawImage(image,0,0,w,h);
    const pixel=ctx.getImageData(0,0,w,h).data,n=w*h,light=new Uint8Array(n),hist=new Uint32Array(256);
    let total=0;
    for(let i=0;i<n;i++){
      const j=i*4,v=(54*pixel[j]+183*pixel[j+1]+19*pixel[j+2])>>8;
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
    if(white<78||!best)return null;
    const sampleAt=(x,y)=>x<0||x>=w||y<0||y>=h?null:light[Math.floor(y)*w+Math.floor(x)];
    const contrast=quad=>{
      let sides=0,score=0;
      for(let i=0;i<4;i++){
        const a=quad[i],b=quad[(i+1)%4],dx=b.x-a.x,dy=b.y-a.y,length=Math.hypot(dx,dy);
        if(length<Math.min(w,h)*.16)return 0;
        const offset=Math.max(3,Math.min(w,h)*.023),nx=-dy/length*offset,ny=dx/length*offset,values=[];
        for(let j=1;j<=9;j++){
          const x=a.x+dx*j/10,y=a.y+dy*j/10,inside=sampleAt(x+nx,y+ny),outside=sampleAt(x-nx,y-ny);
          if(inside!==null&&outside!==null)values.push(inside-outside);
        }
        values.sort((a,b)=>a-b);
        const median=values[Math.floor(values.length/2)]||0;
        if(values.length>=6&&median>=13){sides++;score+=Math.min(100,median);}
      }
      return sides>=3?score:0;
    };
    const queue=new Int32Array(n),seen=new Uint8Array(n),minCount=n*.13;
    let winner=null,bestScore=0;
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
        const quad=this.corners(boundary);
        if(!quad)continue;
        const area=this.area(quad);
        if(area<n*.17||area>n*.97||length<area*.57)continue;
        const distance=(i,j)=>Math.hypot(quad[i].x-quad[j].x,quad[i].y-quad[j].y);
        const ratio=(distance(0,1)+distance(2,3))/(distance(1,2)+distance(3,0));
        if(ratio<.44||ratio>(portrait?1.08:1.95))continue;
        let alignment=1;
        if(portrait){
          const guideWidth=Math.min(w,h*210/297),guideHeight=guideWidth*297/210;
          const cx=quad.reduce((sum,p)=>sum+p.x,0)/4,cy=quad.reduce((sum,p)=>sum+p.y,0)/4;
          const distanceFromGuide=Math.max(Math.abs(cx-w/2)/guideWidth,Math.abs(cy-h/2)/guideHeight);
          if(distanceFromGuide>.43)continue;
          alignment=1-distanceFromGuide;
        }
        const score=area*contrast(quad)*alignment;
        if(score>bestScore){bestScore=score;winner=quad;}
      }
    }
    if(!winner)return null;
    // Include a narrow margin so corner marks and signatures survive rounding.
    const cx=winner.reduce((s,p)=>s+p.x,0)/4,cy=winner.reduce((s,p)=>s+p.y,0)/4;
    return winner.map(p=>({x:Math.max(0,Math.min(width-1,(p.x+.5+(p.x-cx)*.012)*width/w)),
      y:Math.max(0,Math.min(height-1,(p.y+.5+(p.y-cy)*.012)*height/h))}));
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
  guide(camera,outline){
    const dialog=camera.dialog,video=camera.video;
    if(!dialog.open||dialog.dataset.cameraState!=="live"||document.hidden||video.readyState<2)return;
    const {videoWidth:w,videoHeight:h}=video;
    const points=this.find(video,w,h,true,224);
    const ratio=210/297,width=Math.min(w,h*ratio),height=width/ratio;
    const left=(w-width)/2,top=(h-height)/2;
    const visible=points?.every(p=>p.x>=left&&p.x<=left+width&&p.y>=top&&p.y<=top+height);
    outline.parentElement.toggleAttribute("data-paper-found",!!visible);
    if(visible)outline.setAttribute("points",points.map(p=>[(p.x-left)*100/width,(p.y-top)*100/height].join(",")).join(" "));
  }
};
