// Perspective correction runs only after the user applies a manual crop.
const DocumentScan={
  cross(a,b,c){return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);},
  rectify(image,corners){
    const [a,b,c,d]=corners,dist=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y);
    const wide=(dist(a,b)+dist(d,c))/2,tall=(dist(a,d)+dist(b,c))/2;
    const ratio=210/297;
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
  }
};
