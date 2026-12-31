// Shared local scanner for signed pages and form attachments.
// Inline the vision engine so offline copies need no server or extra imports.
const DocumentScan = (() => {
  const captureSide=4000, maxSide=3200, quality=.50;

  // Pure image processing. No DOM dependencies. Also runs in a dedicated worker.
  function createVision() {
    'use strict';
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const cross = (a,b,c) => (b.x-a.x)*(c.y-a.y) - (b.y-a.y)*(c.x-a.x);
    const area = q => (cross(q[0],q[1],q[2]) + cross(q[0],q[2],q[3])) / 2;
    const point = (x,y) => ({x,y});
    function valid(q,w,h,allowOutside=false) {
      const mx=allowOutside?w*0.18:0,my=allowOutside?h*0.18:0;
      return Array.isArray(q) && q.length === 4 && q.every((a,i) => {
        const b=q[(i+1)%4], c=q[(i+2)%4];
        return a && b && c && Number.isFinite(a.x) && Number.isFinite(a.y) &&
          a.x>=-mx && a.y>=-my && a.x<=w-1+mx && a.y<=h-1+my &&
          dist(a,b)>Math.min(w,h)*0.035 && cross(a,b,c)>0.11*dist(a,b)*dist(b,c);
      }) && area(q)>w*h*0.008;
    }
    function ordered(q) {
      const x=q.reduce((t,p)=>t+p.x,0)/4, y=q.reduce((t,p)=>t+p.y,0)/4;
      q.sort((a,b)=>Math.atan2(a.y-y,a.x-x)-Math.atan2(b.y-y,b.x-x));
      // Prefer the orientation with the two most horizontal edges left-to-right and right-to-left.
      let best=0, start=0;
      for(let i=0;i<4;i++) {
        const a=q[i], b=q[(i+1)%4], c=q[(i+2)%4], d=q[(i+3)%4];
        const v=(b.x-a.x)/dist(a,b) + (c.x-d.x)/dist(c,d) +
                (c.y-b.y)/dist(b,c) + (d.y-a.y)/dist(a,d);
        if(v>best) {best=v; start=i;}
      }
      return q.slice(start).concat(q.slice(0,start));
    }

    // Map the unit square onto the source quadrilateral. For each output pixel
    // we sample the original, so even the far end of the page has no holes.
    function homography([a,b,c,d]) {
      const dx=b.x-c.x, ex=d.x-c.x, dy=b.y-c.y, ey=d.y-c.y;
      const rx=a.x-b.x+c.x-d.x, ry=a.y-b.y+c.y-d.y;
      const determinant=dx*ey-ex*dy;
      if(Math.abs(determinant)<1e-8) throw Error('Invalid corners');
      const g=(rx*ey-ex*ry)/determinant, k=(dx*ry-rx*dy)/determinant;
      return [b.x-a.x+g*b.x,d.x-a.x+k*d.x,a.x,
              b.y-a.y+g*b.y,d.y-a.y+k*d.y,a.y,g,k,1];
    }
    function project(m,u,v) {
      const s=1/(m[6]*u+m[7]*v+m[8]);
      return point((m[0]*u+m[1]*v+m[2])*s,(m[3]*u+m[4]*v+m[5])*s);
    }
    function aspect(q,w,h,focal) {
      const [a,b,,c,d,,g,k]=homography(q);
      const ax=a-g*(w-1)/2, ay=c-g*(h-1)/2;
      const bx=b-k*(w-1)/2, by=d-k*(h-1)/2;
      const span=Math.max(w,h);
      // For a rectangular page the two columns in camera coordinates are perpendicular.
      // With only one finite vanishing point focal length is underdetermined.
      const f2=-(ax*bx+ay*by)/(g*k);
      const inferred=Math.abs(g*k)>0.003 && f2>0.15*span*span && f2<4*span*span;
      const f=focal>0 ? focal : inferred ? Math.sqrt(f2) : 0.86*span;
      return clamp(Math.hypot(ax,ay,g*f)/Math.hypot(bx,by,k*f),0.16,6.25);
    }
    function size(q,w,h,opt={}) {
      if(!valid(q,w,h,opt.allowOutside)) throw Error('Invalid corners');
      const paper=opt.paper || 'a4';
      const fixed={a4:210/297, 'a4-wide':297/210, letter:8.5/11, 'letter-wide':11/8.5};
      let ratio=paper==='auto' ? aspect(q,w,h,opt.focal) : fixed[paper];
      if(typeof paper==='number') ratio=paper;
      if(!Number.isFinite(ratio) || ratio<0.1 || ratio>10) throw Error('Invalid aspect ratio');
      const width=Math.max(dist(q[0],q[1]),dist(q[2],q[3]));
      const height=Math.max(dist(q[1],q[2]),dist(q[3],q[0]));
      const limit=clamp(opt.maxSide||3200,64,4096);
      const oh=Math.min(limit,limit/ratio,Math.sqrt(7000000/ratio),Math.max(width/ratio,height));
      return {width:Math.max(2,Math.round(oh*ratio)),height:Math.max(2,Math.round(oh)),ratio};
    }
    function warp(img,q,opt={}) {
      const {width:w,height:h,data:src}=img;
      if(opt.refine && valid(q,w,h)){
        // Only correct preview rounding and slight edge drift. A much
        // stronger stroke further in can be the printed frame.
        const fitted=snapToEdges(img,q);
        const tolerance=Math.max(2,Math.max(w,h)/384);
        if(fitted.every((v,i)=>dist(v,q[i])<=tolerance))q=fitted;
      }
      const {width,height,ratio}=size(q,w,h,opt);
      const m=homography(q), data=new Uint8ClampedArray(width*height*4);
      const guides=opt.guides;
      // Without a reliable sheet boundary, fit the entire photograph onto
      // the output page. Its contents must keep their relative positions
      // and proportions, even when the camera was held horizontally.
      const keepFrame=!guides && !opt.inset && q.every(({x,y},i)=>
        Math.abs(x-(i===1 || i===2?w-1:0))<.001 &&
        Math.abs(y-(i>1?h-1:0))<.001);
      const fit=Math.min(width/w,height/h);
      const x0=keepFrame?Math.max(0,Math.floor((width-Math.max(2,w*fit))/2)):0;
      const y0=keepFrame?Math.max(0,Math.floor((height-Math.max(2,h*fit))/2)):0;
      const spans=(opt.allowOutside||guides||x0||y0)?new Int32Array(height*2):null;
      const inset=keepFrame?0:clamp(opt.inset||0,0,0.05);
      const du=(1-2*inset)/(width-1-2*x0), dv=(1-2*inset)/(height-1-2*y0);
      let pos=0,guideIndex=0;
      for(let y=0;y<height;y++) {
        if(spans)spans[2*y]=width;
        if(y<y0 || y>=height-y0){
          data.fill(255,pos,pos+4*width);pos+=4*width;continue;
        }
        const v=(y-y0)*dv+inset, sx=m[1]*v+m[2],sy=m[4]*v+m[5],sz=m[7]*v+1;
        let upper,lower,mix;
        if(guides){
          while(guideIndex<guides.length-2 && v>guides[guideIndex+1].v)guideIndex++;
          upper=guides[guideIndex];lower=guides[guideIndex+1];
          mix=(v-upper.v)/(lower.v-upper.v);
        }
        if(x0){data.fill(255,pos,pos+4*x0);pos+=4*x0;}
        for(let x=x0;x<width-x0;x++) {
          const u=(x-x0)*du+inset, z=1/(m[6]*u+sz);
          const px=(m[0]*u+sx)*z;
          let py=(m[3]*u+sy)*z;
          if(guides){
            const s=u*(upper.delta.length-1),j=Math.min(s|0,upper.delta.length-2),f=s-j;
            const a=upper.delta[j]*(1-f)+upper.delta[j+1]*f;
            const b=lower.delta[j]*(1-f)+lower.delta[j+1]*f;
            py+=(a*(1-mix)+b*mix)*(h-1);
          }
          if(spans && (px< -0.5 || py< -0.5 || px>w-0.5 || py>h-0.5)){
            data[pos++]=255;data[pos++]=255;data[pos++]=255;data[pos++]=255;
            continue;
          }
          if(spans){spans[2*y]=Math.min(spans[2*y],x);spans[2*y+1]=x+1;}
          const fx=clamp(px,0,w-1.00001), fy=clamp(py,0,h-1.00001);
          const ix=fx|0, iy=fy|0, dx=fx-ix, dy=fy-iy;
          const a=(iy*w+ix)*4,b=a+w*4;
          const aa=(1-dy)*(1-dx), ab=(1-dy)*dx, ba=dy*(1-dx), bb=dy*dx;
          for(let c=0;c<3;c++) data[pos++]=src[a+c]*aa+src[a+4+c]*ab+src[b+c]*ba+src[b+4+c]*bb;
          data[pos++]=255;
        }
        if(x0){data.fill(255,pos,pos+4*x0);pos+=4*x0;}
      }
      return {data,width,height,ratio,spans,corners:q};
    }

    // Estimate paper exposure on the source, excluding off-camera padding.
    // Avoid letting a few bright reflections set the exposure of the page.
    function exposure({width:w,height:h,data:p,spans}){
      const hist=new Uint32Array(256),step=Math.max(1,Math.floor(Math.min(w,h)/110));
      let n=0;
      for(let y=0;y<h;y+=step){
        const end=spans?spans[y*2+1]:w;
        for(let x=spans?spans[y*2]:0;x<end;x+=step){
          const i=(y*w+x)*4;
          hist[(77*p[i]+150*p[i+1]+29*p[i+2])>>8]++;n++;
        }
      }
      let v=255,above=0;
      while(v && (above+=hist[v])<n*.18)v--;
      return v;
    }

    // Filter in camera space *before* lifting the shadows. A small range
    // kernel rejects pixels across ink edges. Only three unmodified rows
    // are needed, even on a multi-megapixel phone image.
    function reduceGrain({width:w,height:h,data:p,spans},level){
      const stride=w*4,prev=new Uint8ClampedArray(stride*3),weight=new Float32Array(256);
      const radius=clamp(level*.23,7,13);
      for(let i=0;i<weight.length;i++)weight[i]=Math.max(0,1-(i/radius)**2);
      const save=(y,slot)=>prev.set(p.subarray(y*stride,(y+1)*stride),slot*stride);
      save(0,0);
      if(h>1)save(1,1);
      for(let y=1;y<h-1;y++){
        save(y+1,(y+1)%3);
        const mid=(y%3)*stride;
        const left=Math.max(1,spans?spans[y*2]:0),right=Math.min(w-1,spans?spans[y*2+1]:w);
        for(let x=left;x<right;x++){
          const o=x*4,k=mid+o,idx=y*stride+o;
          const r=prev[k],g=prev[k+1],b=prev[k+2],l=(r+2*g+b)>>2;
          let red=r,green=g,blue=b,n=1;
          for(let j=0;j<3;j++)for(let a=j*stride+o-4,end=a+8;a<=end;a+=4){
            if(a===k)continue;
            const rr=prev[a],gg=prev[a+1],bb=prev[a+2];
            const t=weight[Math.abs(((rr+2*gg+bb)>>2)-l)];
            n+=t;red+=t*rr;green+=t*gg;blue+=t*bb;
          }
          p[idx]=red/n;p[idx+1]=green/n;p[idx+2]=blue/n;
        }
      }
    }

    // Build a white reference from the lighter paper pixels in each tile.
    // Measure the colour of those same pixels, so a blue pen stroke cannot
    // by itself set the blue channel's white point. Mask out missing corners.
    function scanPaper(img,whiten,clarity,form,lightLevel=exposure(img)) {
      const {data:p,width:w,height:h,spans}=img;
      const dim=lightLevel<125;
      if(dim && lightLevel>=12)reduceGrain(img,lightLevel);
      const pitch=form?clamp(Math.round(Math.min(w,h)/22),24,96):
        clamp(Math.round(Math.min(w,h)/48),12,56);
      const nx=Math.ceil(w/pitch),ny=Math.ceil(h/pitch),n=nx*ny;
      const ref=new Float32Array(n), red=new Float32Array(n),blue=new Float32Array(n);
      const hist=new Uint32Array(256);
      const dense=new Float32Array(n),quietPaper=new Float32Array(n);
      for(let ty=0,k=0;ty<ny;ty++)for(let tx=0;tx<nx;tx++,k++){
        const left=Math.floor(tx*w/nx),right=Math.floor((tx+1)*w/nx);
        const top=Math.floor(ty*h/ny),bottom=Math.floor((ty+1)*h/ny);
        const stride=pitch>=24?2:1;
        hist.fill(0);
        let count=0;
        for(let y=top;y<bottom;y+=stride){
          const x0=spans?Math.max(left,spans[y*2]):left;
          const x1=spans?Math.min(right,spans[y*2+1]):right;
          for(let x=x0,i=4*(y*w+x0);x<x1;x+=stride,i+=stride*4){
            hist[(77*p[i]+150*p[i+1]+29*p[i+2])>>8]++;
            count++;
          }
        }
        if(!count)continue;
        let level=255,above=0;
        while(level && (above+=hist[level])<count*(form?0.15:0.22))level--;
        if(level<(dim?12:32))continue;
        // The existing tile histogram also tells us how noisy the paper
        // is. Only boost delicate strokes where the paper has a narrow peak.
        let peak=0;
        for(let i=Math.max(0,level-4);i<=Math.min(255,level+4);i++)peak+=hist[i];
        quietPaper[k]=clamp((peak/count-.38)/.32,0,1);
        let dark=0,transitions=0;
        for(let i=0;i<level*.60;i++)dark+=hist[i];
        if(dark>count*.13){
          for(let y=top;y<bottom;y+=stride){
            const x0=spans?Math.max(left,spans[y*2]):left;
            const x1=spans?Math.min(right,spans[y*2+1]):right;
            for(let x=x0+stride,i=4*(y*w+x);x<x1;x+=stride,i+=stride*4){
              if(Math.abs(p[i+1]-p[i+1-4*stride])>level*.25)transitions++;
            }
          }
        }
        dense[k]=clamp((dark/count-.13)/.18,0,1)*clamp((transitions/count-.09)/.14,0,1);
        let sr=0,sg=0,sb=0;
        for(let y=top;y<bottom;y+=stride){
          const x0=spans?Math.max(left,spans[y*2]):left;
          const x1=spans?Math.min(right,spans[y*2+1]):right;
          for(let x=x0,i=4*(y*w+x0);x<x1;x+=stride,i+=stride*4){
            const value=(77*p[i]+150*p[i+1]+29*p[i+2])>>8;
            if(Math.abs(value-level)>5)continue;
            sr+=p[i];sg+=p[i+1];sb+=p[i+2];
          }
        }
        const lum=(77*sr+150*sg+29*sb)/256;
        if(!lum)continue;
        ref[k]=level;
        red[k]=sr/lum;blue[k]=sb/lum;
      }
      const median=(values,fallback)=>{
        const sorted=values.filter(v=>v>0).sort();
        return sorted.length?sorted[sorted.length>>1]:fallback;
      };
      const typical=median(ref,230),r0=clamp(median(red,1),0.78,1.22);
      const b0=clamp(median(blue,1),0.70,1.30);
      // Large logos, solid printed lines and coloured cells can fill a whole
      // tile. Interpolate their reference from nearby paper, without changing
      // the image content or counting off-camera margins as white paper.
      const trusted=new Uint8Array(n);
      for(let y=0,k=0;y<ny;y++)for(let x=0;x<nx;x++,k++){
        if(!ref[k] || Math.abs(red[k]-r0)>0.036 || Math.abs(blue[k]-b0)>0.045)continue;
        let brighter=0;
        for(let j=Math.max(0,y-2);j<=Math.min(ny-1,y+2);j++)
          for(let i=Math.max(0,x-2);i<=Math.min(nx-1,x+2);i++)
            if(ref[j*nx+i]>ref[k]*1.28)brighter++;
        if(brighter<6)trusted[k]=1;
      }
      for(let y=0,k=0;y<ny;y++)for(let x=0;x<nx;x++,k++){
        if(trusted[k] || !ref[k])continue;
        let l=0,r=0,b=0,weight=0;
        for(let radius=1;radius<=9 && weight<2;radius++){
          for(let j=Math.max(0,y-radius);j<=Math.min(ny-1,y+radius);j++)
            for(let i=Math.max(0,x-radius);i<=Math.min(nx-1,x+radius);i++){
              const key=j*nx+i;
              if(!trusted[key] || Math.max(Math.abs(x-i),Math.abs(y-j))!==radius)continue;
              const f=1/((x-i)**2+(y-j)**2);
              weight+=f;l+=ref[key]*f;r+=red[key]*f;b+=blue[key]*f;
            }
        }
        ref[k]=weight?l/weight:typical;
        red[k]=weight?r/weight:r0;
        blue[k]=weight?b/weight:b0;
      }
      // Limit local white-balance shifts: coloured letterheads, seals and
      // signatures should not be reclassified as the paper underneath them.
      const field=new Float32Array(3*n);
      for(let y=0,k=0;y<ny;y++)for(let x=0;x<nx;x++,k++){
        let total=0,light=0,r=0,b=0;
        const center=ref[k]||typical;
        for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
          const j=clamp(y+dy,0,ny-1)*nx+clamp(x+dx,0,nx-1);
          if(!ref[j])continue;
          const wt=(dx?1:2)*(dy?1:2)/(1+((ref[j]-center)/14)**2);
          total+=wt; light+=ref[j]*wt;
          r+=clamp(red[j]-r0,-0.023,0.023)*wt;
          b+=clamp(blue[j]-b0,-0.027,0.027)*wt;
        }
        let l=Math.max(dim?18:64,typical*(dim ? .29 : .46),total?light/total:typical);
        // Below normal exposure even two sensor levels become visible grain.
        // Leave a small white point allowance instead of sharpening that grain.
        if(dim)l-=Math.min(3,l*.063)*whiten/78;
        // Horizontal shaded bands and vertical form cells are often just
        // darker than the paper. Sample across both sides of a narrow band.
        if(form && y>1 && y<ny-2)for(let i=1;i<=2;i++){
          if(x>=i && x+i<nx)l=Math.max(l,Math.min(ref[k-i],ref[k+i]));
          if(y>=i && y+i<ny)l=Math.max(l,Math.min(ref[k-i*nx],ref[k+i*nx]));
        }
        const rr=r0+(total?r/total:0),bb=b0+(total?b/total:0);
        field[3*k]=255/(l*rr);
        field[3*k+1]=255/(l*((256-77*rr-29*bb)/150));
        field[3*k+2]=255/(l*bb);
      }
      // Store one extra byte per pixel. The second pass reads the unsharpened
      // luminance even after preceding RGB pixels have already been written.
      const gray=new Uint8Array(w*h),row=new Float32Array(3*nx);
      const ix=new Int32Array(w),fx=new Float32Array(w);
      for(let x=0;x<w;x++){
        const u=clamp((x+0.5)*nx/w-0.5,0,nx-1);
        ix[x]=3*Math.floor(u);fx[x]=u-Math.floor(u);
      }
      for(let y=0;y<h;y++){
        const v=clamp((y+0.5)*ny/h-0.5,0,ny-1);
        const i0=Math.floor(v)*nx*3,i1=Math.min(ny-1,Math.floor(v)+1)*nx*3,dy=v-Math.floor(v);
        for(let j=0;j<row.length;j++)row[j]=field[i0+j]*(1-dy)+field[i1+j]*dy;
        for(let x=0,k=y*w;x<w;x++,k++){
          if(spans && (x<spans[2*y] || x>=spans[2*y+1])){gray[k]=255;continue;}
          const j=ix[x],next=Math.min(j+3,row.length-3),d=fx[x],i=4*k;
          p[i]*=row[j]*(1-d)+row[next]*d;
          p[i+1]*=row[j+1]*(1-d)+row[next+1]*d;
          p[i+2]*=row[j+2]*(1-d)+row[next+2]*d;
          gray[k]=(77*p[i]+150*p[i+1]+29*p[i+2]+128)>>8;
        }
      }
      const radius=clamp(Math.round(Math.min(w,h)/1050),1,2);
      const floor=whiten*0.17, strength=clarity/100;
      for(let y=0;y<h;y++){
        const up=Math.max(y-radius,0)*w,down=Math.min(y+radius,h-1)*w,mid=y*w;
        const fy=clamp((y+.5)*ny/h-.5,0,ny-1),r0=(fy|0)*nx,r1=Math.min(ny-1,(fy|0)+1)*nx;
        const dy=fy-(fy|0);
        const left=spans?spans[y*2]:0,right=spans?spans[y*2+1]:w;
        for(let x=left;x<right;x++){
          const k=mid+x,t=k*4,Y=gray[k];
          // Near-white neutral paper always clips to white at this cutoff.
          // Keep gray intact: adjacent ink still needs its original neighbours.
          if(Y>=250 && floor>=11 && Math.max(p[t],p[t+1],p[t+2])-Math.min(p[t],p[t+1],p[t+2])<=5){
            p[t]=p[t+1]=p[t+2]=255;
            continue;
          }
          const a=Math.max(left,x-radius),b=Math.min(right-1,x+radius);
          const blur=(4*Y+2*(gray[mid+a]+gray[mid+b]+gray[up+x]+gray[down+x])+
            gray[up+a]+gray[up+b]+gray[down+a]+gray[down+b])/16;
          const chroma=Math.max(p[t],p[t+1],p[t+2])-Math.min(p[t],p[t+1],p[t+2]);
          const colour=clamp((chroma-5)/19,0,1);
          const edge=blur-Y;
          // Ease off whitening on thin dark strokes and pale coloured ink.
          // Strengthen dark edges preferentially to avoid white ringing.
          const protect=Math.max(colour,clamp((edge-3)/12,0,1),
            form && y>h*.04 && y<h*.955 ? clamp((246-Y)/16,0,.85):0);
          const cutoff=floor*(1-0.94*protect);
          const detail=clamp(edge-1.8,-4,46)*clamp((Math.abs(edge)-2)/6,0,1);
          // Dense alternating strokes such as barcodes need less sharpening
          // so that the original narrow white gaps remain distinct.
          const j=ix[x]/3,next=Math.min(nx-1,j+1),d=fx[x];
          const fill=(dense[r0+j]*(1-d)+dense[r0+next]*d)*(1-dy)
            +(dense[r1+j]*(1-d)+dense[r1+next]*d)*dy;
          const effective=strength*(1-.82*fill)*(dim && Y>209 ? .35 : 1);
          const density=clamp(255-Y-cutoff*Y/255+effective*detail*(1-0.65*colour),0,255);
          const target=(255-density)*Math.max(0.055,1-(form?1.15:1.78)*effective*density/255*(1-0.88*colour));
          // A lone sensor speck on light paper also has a strong high-pass
          // response. Suppress it before JPEG encoding, but keep connected
          // strokes (including diagonal pencil lines) and coloured stamps.
          let paper=0,stroke=0;
          if(Y>155 && Y<255 && chroma<50 && whiten>0 && x>left && x+1<right && y>0 && y+1<h){
            const l=gray[k-1],r=gray[k+1],u=gray[k-w],v=gray[k+w];
            const ul=gray[k-w-1],ur=gray[k-w+1],dl=gray[k+w-1],dr=gray[k+w+1];
            const along=Math.min(Math.max(l,r),Math.max(u,v),Math.max(ul,dr),Math.max(ur,dl));
            const around=(l+r+u+v+ul+ur+dl+dr)/8;
            // JPEG tends to lose pale lines. Look for a run with brighter
            // paper on both sides, rather than boosting every noisy pixel.
            if(Y>191 && Y<250 && edge>1 && chroma<24 && !dim &&
               x>left+1 && x+2<right && y>1 && y+2<h){
              const confidence=(quietPaper[r0+j]*(1-d)+quietPaper[r0+next]*d)*(1-dy)
                +(quietPaper[r1+j]*(1-d)+quietPaper[r1+next]*d)*dy;
              const ridge=Math.max(
                Math.min(gray[k-2*w],gray[k+2*w])-Math.max(l,r,Y,gray[k-2],gray[k+2]),
                Math.min(gray[k-2],gray[k+2])-Math.max(u,v,Y,gray[k-2*w],gray[k+2*w]),
                Math.min(ur,dl)-Math.max(ul,dr,Y,gray[k-2*w-2],gray[k+2*w+2]),
                Math.min(ul,dr)-Math.max(ur,dl,Y,gray[k-2*w+2],gray[k+2*w-2]));
              // Short strokes and Arabic dots can be smaller than a run.
              // Require connected ink and lighter paper around the stroke.
              const shortRun=Math.min(255-Y,255-Math.min(l,r,u,v,ul,ur,dl,dr),edge*3);
              stroke=clamp((Math.max(ridge,shortRun)-6)/8,0,1)*clamp((Y-191)/24,0,1)*
                (1-colour)*strength*confidence*(1-fill);
            }
            paper=clamp((around-217)/21,0,1)*clamp((along-204)/23,0,1)*
              clamp((Y-155)/55,0,1)*clamp((50-chroma)/24,0,1)*Math.min(1,whiten/70);
            // A pale printed cell has consistent colour across adjacent pixels.
            // Compare against the unprocessed half of the neighbourhood so
            // random colour noise in underexposed white areas is still removed.
            if(paper && chroma>8){
              const nextRow=t+w*4;
              const green=p[t+5]+p[nextRow-3]+p[nextRow+1]+p[nextRow+5];
              const red=p[t+4]+p[nextRow-4]+p[nextRow]+p[nextRow+4]-green;
              const blue=p[t+6]+p[nextRow-2]+p[nextRow+2]+p[nextRow+6]-green;
              const match=(red*(p[t]-p[t+1])+blue*(p[t+2]-p[t+1]))/(4*chroma);
              paper*=1-clamp((match-5)/8,0,1);
            }
            if(paper && around-along>2 && x>left+1 && x+2<right && y>1 && y+2<h){
              const run=Math.min(Math.max(l,r,gray[k-2],gray[k+2]),
                Math.max(u,v,gray[k-w*2],gray[k+w*2]),
                Math.max(ul,dr,gray[k-w*2-2],gray[k+w*2+2]),
                Math.max(ur,dl,gray[k-w*2+2],gray[k+w*2-2]));
              paper*=1-clamp((around-run-2)/6,0,1);
            }
          }
          paper*=1-stroke;
          const saturation=colour*(1+strength*0.09)*(1-paper);
          const clean=target+(255-target)*paper-stroke*Math.min(46,2*(255-Y));
          for(let c=t;c<t+3;c++)p[c]=clean+(p[c]-Y)*saturation;
        }
      }
    }

    // Estimate local paper brightness from the upper quantiles of small tiles.
    // Use a continuous surface instead of a global threshold to handle shadows.
    function enhance(img,mode='scan',options={}) {
      if(mode==='original') return img;
      if(mode==='photo'){
        // A metal VIN, a painted plate and the colour photo on an ID do
        // not have white paper as their reference. Keep their actual colours.
        const light=exposure(img);
        reduceGrain(img,light);
        const gain=clamp(170/Math.max(1,light),1,1.45);
        if(gain>1)for(let k=0;k<img.data.length;k+=4){
          for(let c=k;c<k+3;c++)img.data[c]*=1+(gain-1)*(1-img.data[c]/255);
        }
        return img;
      }
      if(mode==='scan'){
        const level=(v,defaultValue)=>Number.isFinite(v)?clamp(v,0,100):defaultValue;
        scanPaper(img,level(options.whiten,78),level(options.clarity,68),!!(options.form || options.guides));
        return img;
      }
      if(!['color','gray','bw'].includes(mode)) throw Error('Invalid color mode');
      const {width:w,height:h,data:p,spans}=img;
      // The regular filters deliberately limit gain. Very dark pages need
      // denoising and white balance first or the B/W preview becomes solid black.
      const level=exposure(img);
      if(level<125){
        scanPaper(img,mode==='color'?25:65,0,false,level);
        if(mode!=='color')for(let i=0;i<p.length;i+=4){
          const gray=(77*p[i]+150*p[i+1]+29*p[i+2])>>8;
          p[i]=p[i+1]=p[i+2]=mode==='bw'?(gray<185?0:255):gray;
        }
        return img;
      }
      const step=Math.max(10,Math.round(Math.min(w,h)/31));
      const nx=Math.ceil(w/step), ny=Math.ceil(h/step), light=new Float32Array(nx*ny);
      const hist=new Uint32Array(256);
      for(let y=0;y<ny;y++) for(let x=0;x<nx;x++) {
        hist.fill(0);
        const x1=Math.min(w,(x+1)*step), y1=Math.min(h,(y+1)*step);
        let n=0;
        for(let j=y*step;j<y1;j+=2) for(let i=x*step;i<x1;i+=2) {
          if(spans && (i<spans[2*j] || i>=spans[2*j+1]))continue;
          const t=(j*w+i)*4;
          hist[(p[t]*77+p[t+1]*150+p[t+2]*29)>>8]++; n++;
        }
        let k=255, count=0;
        while(k>0 && (count+=hist[k])<n*0.23) k--;
        light[y*nx+x]=n?Math.max(85,k):0;
      }
      // White padding is not a brightness reference. Use the nearest measured
      // tile for the illumination field only, never for document pixels.
      if(spans)for(let j=0;j<light.length;j++)if(!light[j]){
        const x=j%nx,y=Math.floor(j/nx);
        let best=Infinity,level=250;
        for(let k=0;k<light.length;k++)if(light[k]){
          const d=(x-k%nx)**2+(y-Math.floor(k/nx))**2;
          if(d<best){best=d;level=light[k];}
        }
        light[j]=level;
      }
      const smooth=light.slice();
      for(let y=0;y<ny;y++) for(let x=0;x<nx;x++) {
        let total=0;
        for(let j=-1;j<=1;j++) for(let i=-1;i<=1;i++)
          total+=light[clamp(y+j,0,ny-1)*nx+clamp(x+i,0,nx-1)]*(i?1:2)*(j?1:2);
        smooth[y*nx+x]=Math.max(total/16,light[y*nx+x]-7);
      }
      let t=0;
      for(let y=0;y<h;y++) {
        const fy=clamp((y+0.5)/step-0.5,0,ny-1), iy=fy|0,dy=fy-iy;
        const row=iy*nx,next=Math.min(ny-1,iy+1)*nx;
        for(let x=0;x<w;x++,t+=4) {
          if(spans && (x<spans[2*y] || x>=spans[2*y+1]))continue;
          const fx=clamp((x+0.5)/step-0.5,0,nx-1),ix=fx|0,dx=fx-ix, j=Math.min(nx-1,ix+1);
          const bg=((1-dx)*smooth[row+ix]+dx*smooth[row+j])*(1-dy)
                     +((1-dx)*smooth[next+ix]+dx*smooth[next+j])*dy;
          const gain=Math.min(2.55,252/bg);
          if(mode==='color') {
            for(let c=t;c<t+3;c++) p[c]=(p[c]*gain-238)*1.10+238;
          } else {
            const level=(p[t]*0.299+p[t+1]*0.587+p[t+2]*0.114)*gain;
            const value=mode==='bw' ? (level<213?0:255) : (level-228)*1.12+228;
            p[t]=p[t+1]=p[t+2]=value;
          }
        }
      }
      return img;
    }

    function hullQuad(points) {
      points.sort((a,b)=>a.x-b.x || a.y-b.y);
      function half(iter) {
        const stack=[];
        for(const p of iter) {
          while(stack.length>1 && cross(stack[stack.length-2],stack[stack.length-1],p)<=0) stack.pop();
          stack.push(p);
        }
        stack.pop();
        return stack;
      }
      const hull=half(points).concat(half(points.reverse()));
      while(hull.length>4) {
        let min=Infinity, idx=0;
        for(let i=0,n=hull.length;i<n;i++) {
          const v=cross(hull[(i+n-1)%n],hull[i],hull[(i+1)%n]);
          if(v<min){idx=i;min=v;}
        }
        hull.splice(idx,1);
      }
      return hull.length===4 ? ordered(hull) : null;
    }
    // Fit a long straight edge to scattered samples. A corner hidden by a
    // staple, folded sheet or cast shadow contributes outliers, not endpoints.
    function bodyLine(samples,tol,needed){
      let most=0,line;
      for(let i=0;i<samples.length-1;i+=3)for(let j=i+1;j<samples.length;j+=3){
        const a=samples[i],b=samples[j],d=dist(a,b);
        if(d<tol*18)continue;
        const nx=(a.y-b.y)/d,ny=(b.x-a.x)/d,r=nx*a.x+ny*a.y;
        let count=0;
        for(const p of samples)if(Math.abs(nx*p.x+ny*p.y-r)<tol)count++;
        if(count>most){most=count;line={nx,ny,r};}
      }
      if(most<needed)return null;
      let sx=0,sy=0,xx=0,xy=0;
      const {nx,ny,r}=line;
      for(const p of samples){
        const y=nx*p.x+ny*p.y-r;
        if(Math.abs(y)>=tol)continue;
        const x=ny*p.x-nx*p.y;
        sx+=x;sy+=y;xx+=x*x;xy+=x*y;
      }
      const det=most*xx-sx*sx;
      if(det<.01)return null;
      const m=(most*xy-sx*sy)/det;
      return {nx:nx-ny*m,ny:ny+nx*m,r:r+(sy-m*sx)/most};
    }

    // Intersect the four visible runs of the sheet instead of taking
    // the two ends of a diagonal fold for corners of the page.
    function sheetBody(top,high,bottom,low,w,h){
      const sides=[],tol=Math.max(1.6,.004*Math.min(w,h));
      for(const edge of [top,high,bottom,low]){
        const vert=edge===low || edge===high;
        const range=vert?high:bottom;
        let a=0,b=range.length-1;
        while(range[a]<0)a++;
        while(range[b]<0)b--;
        const samples=[];
        for(let j=0;j<41;j++){
          const t=Math.round(a+(b-a)*(.12+j*.019));
          if(edge[t]<2 || edge[t]>=(vert?w:h)-2)continue;
          samples.push(vert?point(edge[t],t):point(t,edge[t]));
        }
        const line=bodyLine(samples,tol,15);
        if(!line)return null;
        sides.push(line);
      }
      const q=sides.map((s,i)=>intersection(sides[(i+3)%4],s));
      return valid(q,w,h) && area(q)>w*h*.24?q:null;
    }

    // Flood fill bright regions and regions enclosed by edges. Row extrema
    // preserve the convex hull without retaining all the ink contours.
    function components(mask,w,h,emit,measure,minBody=.10) {
      const n=w*h, queue=new Int32Array(n);
      const low=new Int32Array(h), high=new Int32Array(h);
      for(let pos=0;pos<n;pos++) {
        if(!mask[pos]) continue;
        let read=0, end=1; queue[0]=pos; mask[pos]=0;
        while(read<end) {
          const j=queue[read++],x=j%w;
          if(x && mask[j-1]){mask[j-1]=0;queue[end++]=j-1;}
          if(x<w-1 && mask[j+1]){mask[j+1]=0;queue[end++]=j+1;}
          if(j>=w && mask[j-w]){mask[j-w]=0;queue[end++]=j-w;}
          if(j<n-w && mask[j+w]){mask[j+w]=0;queue[end++]=j+w;}
        }
        if(end<n*0.042 || end>n*0.975) continue;
        low.fill(w); high.fill(-1);
        // Dense ink and rules split the interior, so test the final outline
        // for size rather than requiring a high fraction of blank paper.
        const large=measure && end>n*minBody;
        const top=large?new Int32Array(w).fill(h):null;
        const bottom=large?new Int32Array(w).fill(-1):null;
        for(let i=0;i<end;i++) {
          const j=queue[i],x=j%w,y=(j/w)|0;
          low[y]=Math.min(low[y],x);high[y]=Math.max(high[y],x);
          if(large){
            if(y<top[x])top[x]=y;
            if(y>bottom[x])bottom[x]=y;
          }
        }
        if(large){
          const body=sheetBody(top,high,bottom,low,w,h);
          if(body)measure(body);
        }
        if(!emit)continue;
        const points=[];
        for(let y=0;y<h;y++) if(high[y]!==-1) {
          points.push(point(low[y],y),point(high[y],y));
        }
        const q=hullQuad(points);
        if(q) emit(q);
      }
    }
    function intersection(a,b) {
      const d=a.nx*b.ny-a.ny*b.nx;
      if(Math.abs(d)<0.19) return null;
      return point((a.r*b.ny-b.r*a.ny)/d,(b.r*a.nx-a.r*b.nx)/d);
    }
    // Refine a detector proposal at capture resolution. Only a thin strip along
    // each side is visited, so memory use is independent of camera resolution.
    // A manual selection must always bypass this step.
    function snapToEdges({data,width:w,height:h},q){
      const grab=(x,y)=>{
        const i=(clamp(Math.round(y),0,h-1)*w+clamp(Math.round(x),0,w-1))*4;
        return (77*data[i]+150*data[i+1]+29*data[i+2])/256;
      };
      const range=Math.max(5,Math.round(Math.max(w,h)*0.009));
      const sides=q.map((a,i)=>{
        const b=q[(i+1)%4],length=dist(a,b);
        const nx=(a.y-b.y)/length,ny=(b.x-a.x)/length;
        const base={nx,ny,r:nx*a.x+ny*a.y};
        const samples=[],profile=new Float32Array(range*2+7);
        for(let j=0;j<112;j++){
          const u=(j+4.5)/120,x=a.x+(b.x-a.x)*u,y=a.y+(b.y-a.y)*u;
          for(let k=0;k<profile.length;k++){
            const dx=x+nx*(k-range-3),dy=y+ny*(k-range-3);
            profile[k]=(grab(dx-ny,dy+nx)+2*grab(dx,dy)+grab(dx+ny,dy-nx))/4;
          }
          let best=0,position=0;
          for(let t=-range;t<=range;t++){
            const k=t+range+3;
            const slope=(profile[k+2]+profile[k+1]-profile[k-1]-profile[k-2])*0.5;
            const strength=Math.max(slope,-slope*0.72)/(1+(t/range)**2);
            if(strength>best){best=strength;position=k;}
          }
          if(best<9)continue;
          let weighted=0,total=0;
          for(let k=position-3;k<position+3;k++){
            const diff=Math.abs(profile[k+1]-profile[k]);
            weighted+=(k-range-2.5)*diff;total+=diff;
          }
          if(total>0)samples.push({u,t:weighted/total});
        }
        if(samples.length<52)return base;
        // Generate a robust slope from pairs on opposite halves of the edge.
        let max=0,m=0,bias=0;
        const tol=Math.max(1.3,range*0.095);
        for(let j=0;j<samples.length/2;j+=4)for(let k=Math.ceil(samples.length/2);k<samples.length;k+=4){
          const s=samples[j],e=samples[k];
          if(e.u-s.u<0.28)continue;
          const slope=(e.t-s.t)/(e.u-s.u),off=s.t-slope*s.u;
          const score=samples.reduce((acc,v)=>acc+(Math.abs(slope*v.u+off-v.t)<tol?1:0),0);
          if(score>max){max=score;m=slope;bias=off;}
        }
        if(max<48)return base;
        let sx=0,sy=0,sxx=0,sxy=0;
        for(const {u,t} of samples)if(Math.abs(m*u+bias-t)<tol){
          sx+=u;sy+=t;sxx+=u*u;sxy+=u*t;
        }
        m=(max*sxy-sx*sy)/(max*sxx-sx*sx);bias=(sy-m*sx)/max;
        if(Math.max(Math.abs(bias),Math.abs(m+bias))>range*1.15)return base;
        const ux=nx-m*ny/length,uy=ny+m*nx/length;
        return {nx:ux,ny:uy,r:ux*a.x+uy*a.y+bias};
      });
      const fitted=sides.map((s,i)=>intersection(sides[(i+3)%4],s));
      return valid(fitted,w,h) && fitted.every((p,i)=>dist(p,q[i])<range*2.25)?fitted:q;
    }

    // Gradient-directed Hough voting recovers long sides even when shadows,
    // a finger or a similarly colored patch breaks the paper outline.
    function lineQuads(w,h,mag,gx,gy,emit) {
      const D=Math.ceil(Math.hypot(w,h)),stride=D*2+3;
      const votes=new Float32Array(180*stride);
      const cs=[],sn=[];
      for(let a=0;a<180;a++) {
        cs.push(Math.cos(a*Math.PI/180));sn.push(Math.sin(a*Math.PI/180));
      }
      for(let y=2;y<h-2;y++) for(let x=2,i=y*w+x;x<w-2;x++,i++) {
        if(mag[i]<7)continue;
        const j=Math.abs(gx[i])>Math.abs(gy[i]) ? 1 : w;
        if(mag[i]<mag[i-j] || mag[i]<=mag[i+j]) continue;
        const angle=Math.round(180*Math.atan2(gy[i],gx[i])/Math.PI);
        const weight=Math.min(1,0.35+mag[i]/60);
        for(let da=-6;da<=6;da++) {
          const a=(angle+da+360)%180;
          const k=a*stride+D+Math.round(x*cs[a]+y*sn[a]);
          votes[k]+=weight*(1-Math.abs(da)*0.075);
        }
      }
      const peaks=[], minVotes=Math.min(w,h)*0.085;
      for(let i=1;i<votes.length-1;i++) {
        if(votes[i]<votes[i-1] || votes[i]<=votes[i+1]) continue;
        const v=votes[i]+0.67*(votes[i-1]+votes[i+1]);
        if(v>minVotes) peaks.push({i,v});
      }
      peaks.sort((a,b)=>b.v-a.v);
      const lines=[];
      for(const {i,v} of peaks) {
        const a=(i/stride)|0, nx=cs[a], ny=sn[a], r=i%stride-D;
        const z=r-(nx*w+ny*h)/2;
        if(lines.some(l=>{
          const dot=l.nx*nx+l.ny*ny;
          return Math.abs(dot)>0.9975 && Math.abs(z-Math.sign(dot)*l.z)<D*0.018;
        })) continue;
        lines.push({nx,ny,r,z,v});
        if(lines.length>=30) break;
      }
      const pairs=[];
      for(let i=0;i<lines.length;i++) for(let j=0;j<i;j++) {
        const a=lines[i], b=lines[j],dot=a.nx*b.nx+a.ny*b.ny;
        const gap=Math.abs(a.z-Math.sign(dot)*b.z);
        if(Math.abs(dot)<0.46 || gap<Math.min(w,h)*0.18) continue;
        pairs.push({a,b,score:(a.v+b.v)*Math.sqrt(gap/D)});
      }
      pairs.sort((a,b)=>b.score-a.score);
      const count=Math.min(pairs.length,85);
      for(let i=0;i<count;i++) for(let j=0;j<i;j++) {
        const {a,b}=pairs[i],{a:c,b:d}=pairs[j];
        if(a===c || a===d || b===c || b===d) continue;
        const q=[intersection(a,c),intersection(c,b),intersection(b,d),intersection(d,a)];
        if(q.some(p=>!p || p.x< -3 || p.y< -3 || p.x>w+2 || p.y>h+2)) continue;
        if(Math.abs(area(q))<w*h*0.075)continue;
        emit(ordered(q.map(p=>point(clamp(p.x,0,w-1),clamp(p.y,0,h-1)))));
      }
    }

    // A letterhead can be the strongest line in the photograph. Its dark
    // strip ends in another light margin, unlike a sheet on a dark surface.
    // Sample across the line, in units of the short side of the preview.
    function inkBand(sample,step){
      const paper=sample(step);
      if(paper<94 || !(sample(-step)<paper*.63 && sample(-2*step)<paper*.68))return false;
      // A page shadow recovers gradually towards the desk. A solid border
      // stays dark until the second abrupt transition back to paper.
      const rim=sample(-step),fade=sample(-2*step),outer=sample(-3*step);
      if(fade-rim>paper*.045 && outer-fade>paper*.035 && sample(-4*step)-outer>paper*.018)return false;
      let light=0;
      for(let i=3;i<=16;i++){
        const outer=sample(-i*step);
        if(outer==null)return false;
        light=outer>paper*.8 && outer>94 ? light+1 : 0;
        if(light===3)return true;
      }
      return false;
    }

    // A close shot can lose a corner while retaining most of each adjacent
    // edge. Fit four independent lines in the peripheral strips, including
    // chroma transitions on light desks. Do not guess an entirely absent side.
    function closeUp({width:w,height:h,data:p}) {
      const short=Math.min(w,h);
      if(short<120)return null;
      const lines=[];
      for(let side=0;side<4;side++){
        const across=side%2?h:w,depth=side%2?w:h;
        const span=Math.floor(depth*0.265), count=77;
        const idx=(s,t)=>{
          const x=side===0?s:side===1?w-1-t:side===2?w-1-s:t;
          const y=side===0?t:side===1?s:side===2?h-1-t:h-1-s;
          return (y*w+x)*4;
        };
        const space=Math.max(2,Math.round(short/145));
        const evidence=new Float32Array(count*span);
        const values=new Float32Array((span+3*space)*3);
        const steps=[];
        for(let j=0;j<count;j++){
          const along=Math.round((across-1)*(0.14+0.72*j/(count-1)));
          steps.push(along-(across-1)/2);
          for(let t=0;t<span+3*space;t++){
            const a=idx(along-2,t),b=idx(along,t),c=idx(along+2,t);
            for(let k=0;k<3;k++)values[3*t+k]=(p[a+k]+p[b+k]+p[c+k])/3;
          }
          const diff=(u,v)=>{
            const r=values[3*v]-values[3*u],g=values[3*v+1]-values[3*u+1],b=values[3*v+2]-values[3*u+2];
            const l=(r+2*g+b)/4;
            const moreNeutral=Math.abs(values[3*u]-values[3*u+2])-Math.abs(values[3*v]-values[3*v+2]);
            return Math.max(l,Math.abs(l)*0.48,moreNeutral*1.65,Math.abs(b-r)*0.65);
          };
          for(let t=2;t<span;t++){
            const near=diff(Math.max(0,t-space),t+space);
            const far=diff(Math.max(0,t-2*space),t+2*space);
            const edge=Math.min(near,far*1.35);
            if(edge<=2.5)continue;
            // Suppress the inner edge before voting. Rejecting the winning
            // rectangle alone loses the weaker outline above the printed band.
            if(t>=5*space && values[3*(t-space)+1]<values[3*(t+space)+1]*.63 &&
               inkBand(d=>values[3*(t+d)+1],space))continue;
            const y=values[(t+space)*3+1],z=values[(t+2*space)*3+1];
            // Penalize ink terminating at a line in the middle of the page.
            const bright=clamp((Math.min(y,z)-70)/65,0,1);
            const ink=clamp(1-(Math.abs(y-z)-14)/42,0.08,1);
            const sharp=diff(t-2,t+2);
            evidence[j*span+t]=bright*ink*(0.56*clamp((edge-2.5)/10,0,1)+0.44*clamp((sharp-1)/8,0,1));
          }
        }
        let best=0,slope=0,offset=0,support=0;
        const delta=2/across;
        for(let m=-0.37;m<=0.37;m+=delta){
          const indices=steps.map((s,i)=>i*span+Math.round(m*s));
          for(let t=-Math.floor(depth*0.024);t<span;t++){
            let sum=0,n=0,left=0,right=0;
            for(let j=0;j<count;j++){
              const k=indices[j]+t;
              if(k<j*span || k>=(j+1)*span)continue;
              const v=evidence[k];sum+=v;
              if(v>0.18){n++;if(j<30)left++;if(j>46)right++;}
            }
            if(n<count*0.38 || Math.min(left,right)<3)continue;
            const score=(sum+0.18*n)/count*(1-0.24*t/span);
            if(score>best){best=score;slope=m;offset=t;support=n/count;}
          }
        }
        if(best<0.215)return null;
        let su=0,sv=0,suu=0,suv=0,total=0;
        for(let j=0;j<count;j++){
          const u=steps[j],mid=Math.round(slope*u+offset);
          for(let t=Math.max(2,mid-space);t<=Math.min(span-1,mid+space);t++){
            const v=evidence[j*span+t]**3;
            su+=u*v;sv+=t*v;suu+=u*u*v;suv+=u*t*v;total+=v;
          }
        }
        if(!total)return null;
        slope=(total*suv-su*sv)/(total*suu-su*su);
        offset=(sv-slope*su)/total;
        const intercept=offset-slope*(across-1)/2;
        const line=[
          {nx:-slope,ny:1,r:intercept},
          {nx:1,ny:slope,r:w-1-intercept},
          {nx:-slope,ny:1,r:h-1-intercept-slope*(w-1)},
          {nx:1,ny:slope,r:intercept+slope*(h-1)}
        ][side];
        lines.push({...line,best,support});
      }
      const q=lines.map((s,i)=>intersection(lines[(i+3)%4],s));
      if(!valid(q,w,h,true) || area(q)<w*h*0.51 || area(q)>w*h*1.11)return null;
      if(lines.reduce((acc,l)=>acc+l.best,0)<1.56)return null;
      return {corners:q,score:Math.min(0.89,lines.reduce((acc,l)=>acc+l.best,0)/4)};
    }


    // Repeated ruling across a form can identify the foreground sheet when
    // white-on-white page edges have less contrast than a box inside it.
    function formRules(w,h,luma){
      if(w<175 || h<240 || w>h*0.98)return [];
      const cx=(w-1)/2, step=Math.max(2,Math.round(w*0.006)), responses=new Uint8Array(w*h);
      const peaks=[];
      for(let y=step;y<h-step;y++)for(let x=2,k=y*w+2;x<w-2;x++,k++){
        const middle=(luma[k-1]+luma[k]*2+luma[k+1])/4;
        const ab=k-w*step,be=k+w*step;
        const side=Math.min(luma[ab-1]+luma[ab]+luma[ab+1],luma[be-1]+luma[be]+luma[be+1])/3;
        if(side<95 || side-middle<10)continue;
        responses[k]=Math.min(255,side-middle);
        if(x%3===0 && x>w*.21 && x<w*.79 && middle<=luma[k-w]+4 && middle<=luma[k+w]+4)
          peaks.push({x:x-cx,y,s:Math.min(1,(side-middle)/35)});
      }
      if(peaks.length<0.2*w)return [];
      const votes=new Float32Array(h),proposals=[];
      for(let slope=-0.21;slope<0.211;slope+=2.4/w){
        votes.fill(0);
        for(const p of peaks){
          const j=Math.round(p.y-slope*p.x);
          if(j>0 && j<h-1)votes[j]+=p.s;
        }
        for(let j=3;j<h-3;j++){
          const v=votes[j]+0.84*(votes[j-1]+votes[j+1])+0.53*(votes[j-2]+votes[j+2]);
          if(v>0.084*w && votes[j]>=votes[j-1] && votes[j]>votes[j+1])proposals.push({slope,y:j,v});
        }
      }
      proposals.sort((a,b)=>b.v-a.v);
      const lines=[];
      for(const seed of proposals.slice(0,140)){
        if(lines.some(l=>Math.abs(l.y-seed.y)<step*1.7))continue;
        const trace=[];
        for(let dir of [-1,1]){
          let off=0,gap=0;
          for(let x=Math.floor(cx)+(dir===1?1:0);x>=2 && x<w-2;x+=dir){
            const pred=seed.y+(x-cx)*seed.slope,origin=Math.round(pred+off);
            let best=0,yy=0;
            for(let y=Math.max(1,origin-2);y<=Math.min(h-2,origin+2);y++){
              const d=responses[y*w+x]/(1+0.35*(y-origin)**2);
              if(d>best){best=d;yy=y;}
            }
            if(best>9 && Math.abs(yy-pred)<w*.022){
              off+=0.24*(yy-pred-off);
              trace.push({x,y:yy});gap=0;
            }else if(++gap>Math.max(5,w*0.017))break;
          }
        }
        if(trace.length<w*0.50)continue;
        trace.sort((a,b)=>a.x-b.x);
        const left=trace[0].x,right=trace.at(-1).x,len=right-left;
        if(len<w*0.54 || trace.length<len*.87 || left>w*.31 || right<w*.69)continue;
        // Ignore occasional noise on the last few pixels at line endpoints.
        const avg=a=>a.reduce((s,p)=>s+p.y,0)/a.length;
        const count=Math.ceil(len*.10);
        const m=(avg(trace.slice(-count))-avg(trace.slice(0,count)))/(len-count+1);
        const y=avg(trace)-m*((right+left)/2-cx);
        const error=trace.reduce((s,p)=>s+Math.abs(p.y-y-m*(p.x-cx)),0)/trace.length;
        if(error>Math.max(2.4,w*.006))continue;
        const shape=[];
        for(let j=0;j<=32;j++){
          const u=left+len*j/32;
          let total=0,weight=0;
          for(const pt of trace){
            const wt=Math.max(0,1-Math.abs(pt.x-u)/(len*.055));
            total+=wt*(pt.y-y-m*(pt.x-cx));weight+=wt;
          }
          shape.push(weight?total/weight:0);
        }
        lines.push({left,right,len,y,m,error,shape});
      }
      return lines.sort((a,b)=>a.y-b.y);
    }

    // Reject a frame that would exclude several rows of print on light paper.
    // Keep these checks independent of file names, page language and form layout.
    function leavesPrintBehind(w,h,lum,q,foldCorner){
      const radius=Math.max(2,Math.round(Math.min(w,h)*0.008));
      // A folded-back sheet may show its own print beyond the staple.
      // Never relax the check on any other part of the perimeter.
      const staple=q[foldCorner],nearStaple=(Math.min(w,h)*.19)**2;
      const edges=q.map((a,i)=>{
        const b=q[(i+1)%4],len=dist(a,b);
        const nx=(a.y-b.y)/len,ny=(b.x-a.x)/len;
        return {nx,ny,r:nx*a.x+ny*a.y-2};
      });
      // White-on-dark lettering is invisible to the dark stroke counter
      // below. Check all four candidate edges, including rotated pages.
      const step=Math.max(2,Math.round(Math.min(w,h)/145));
      for(let i=0;i<4;i++){
        const a=q[i],b=q[(i+1)%4],{nx,ny}=edges[i];
        let hits=0;
        for(let j=0;j<32;j++){
          const t=(j+.5)/32, x=a.x+(b.x-a.x)*t,y=a.y+(b.y-a.y)*t;
          const sample=d=>{
            const xx=Math.round(x+nx*d),yy=Math.round(y+ny*d);
            if(xx>=0 && xx<w && yy>=0 && yy<h)return lum[yy*w+xx];
          };
          if(inkBand(sample,step) && ++hits>=11)return true;
        }
      }
      let outside=0,inside=0,rows=0;
      for(let y=Math.max(radius,Math.floor(h*.018));y<h*.982 && y<h-radius;y+=2){
        let skipped=0;
        for(let x=Math.floor(w*.12);x<w*.88;x+=2){
          const k=y*w+x,v=lum[k];
          if(v>160)continue;
          const vertical=Math.min(lum[k-radius*w],lum[k+radius*w]);
          const horizontal=Math.min(lum[k-radius],lum[k+radius]);
          if(Math.max(vertical,horizontal)<Math.max(135,v+38))continue;
          if(edges.some(e=>x*e.nx+y*e.ny<e.r)){
            if(!staple || (x-staple.x)**2+(y-staple.y)**2>nearStaple)skipped++;
          }
          else inside++;
        }
        outside+=skipped;
        if(skipped>w*.01)rows++;
      }
      return rows>=Math.max(3,h*.005) && outside>0.0013*w*h/4 && outside>inside*.028;
    }

    // Correct slight page bow using measured rule centrelines. Offsets are
    // normalized and blended between neighbouring rules in a single resample.
    // Never move either crop edge, nor follow individual text strokes.
    function ruleGuides(w,h,corners,lines){
      const m=homography(corners),cx=(w-1)/2;
      const guides=[{v:0,delta:Array(33).fill(0)}];
      for(const line of lines){
        let lo=0,hi=1;
        for(let j=0;j<16;j++){
          const v=(lo+hi)*.5,mid=project(m,.5,v);
          if(mid.y<line.y+line.m*(mid.x-cx))lo=v;
          else hi=v;
        }
        const v=(lo+hi)*.5,prev=guides.at(-1);
        if(v-prev.v<(guides.length===1 ? .012 : .042) || v>.98)continue;
        const delta=[];
        for(let j=0;j<=32;j++){
          const p=project(m,j/32,v);
          const t=clamp(32*(p.x-line.left)/line.len,0,32),i=Math.min(31,t|0),d=t-i;
          const measured=line.y+line.m*(p.x-cx)+line.shape[i]*(1-d)+line.shape[i+1]*d;
          const limit=Math.min(.012,(1-v)*.22);
          const value=clamp((measured-p.y)/(h-1),-limit,limit);
          const change=.18*(v-prev.v);
          delta.push(clamp(value,prev.delta[j]-change,prev.delta[j]+change));
        }
        guides.push({v,delta});
      }
      guides.push({v:1,delta:Array(33).fill(0)});
      return guides;
    }

    function ruledPage(w,h,lum){
      const lines=formRules(w,h,lum);
      if(lines.length<4)return null;
      const top=lines[0],bottom=lines.at(-1);
      const span=bottom.y-top.y,cx=(w-1)/2;
      if(top.y>h*.235 || bottom.y<h*.76 || span<h*.64 ||
         Math.abs(top.m-bottom.m)>.15 || Math.abs(top.len-bottom.len)>w*.31)return null;
      const leftSlope=(bottom.left-top.left)/span,rightSlope=(bottom.right-top.right)/span;
      if(Math.max(Math.abs(leftSlope),Math.abs(rightSlope))>.26)return null;
      // The endpoints of several separate rules must agree on a common
      // vanishing direction. A lone table, logo or barcode is insufficient.
      const aligned=lines.filter(l=>Math.abs(l.left-top.left-leftSlope*(l.y-top.y))<w*.037 &&
        Math.abs(l.right-top.right-rightSlope*(l.y-top.y))<w*.037 &&
        Math.abs(l.m-top.m-(bottom.m-top.m)*(l.y-top.y)/span)<.046);
      if(aligned.length<4 || aligned.length<lines.length*.55)return null;
      const band=aligned.filter(l=>l.y>top.y+.07*span && l.y<bottom.y-.07*span);
      // A header rule and one table in the middle of a letter do not give
      // enough evidence to extrapolate the margins of a full printed form.
      if(band.length<2 || !band.some(l=>l.y<top.y+.42*span) ||
         !band.some(l=>l.y>top.y+.58*span))return null;
      // Leave more room under the final line for signatures and page numbers.
      const corners=[];
      for(const row of [top,bottom]){
        const last=row===bottom;
        const offset=row.len*(last ? .120 : -.044);
        const margin=row.len*.047;
        const xs=[row.left-margin+leftSlope*offset,row.right+margin+rightSlope*offset];
        if(last)xs.reverse();
        for(const x of xs){
          const y=row.y+(x-cx)*row.m+offset;
          corners.push(point(clamp(x,0,w-1),clamp(y,0,h-1)));
        }
      }
      if(!valid(corners,w,h) || area(corners)<w*h*.51 || leavesPrintBehind(w,h,lum,corners))return null;
      const score=Math.min(.95,.69+.038*aligned.length);
      return {corners,method:'form',guides:ruleGuides(w,h,corners,aligned),found:true,
        confident:false,score:Math.round(score*100)/100};
    }


    function fullFrame(w,h,method='whole'){
      return {found:false,method,confident:false,score:0,
        corners:[point(0,0),point(w-1,0),point(w-1,h-1),point(0,h-1)]};
    }

    // Last resort for a pale desk. Measure paper and backing independently,
    // then segment on their colour difference or a small brightness step.
    // Only signed sheets with four complete, independently verified edges qualify.
    function paleSheet({width:w,height:h,data:p}){
      const short=Math.min(w,h);
      if(short<160)return;
      const center=[[],[],[]],rim=[[],[],[]];
      for(let y=2;y<h-2;y+=5)for(let x=2;x<w-2;x+=5){
        const sample=Math.min(x,w-1-x,y,h-1-y)<short*.035?rim:
          Math.abs(x-w/2)<w*.19 && Math.abs(y-h/2)<h*.19?center:null;
        if(!sample)continue;
        const i=(y*w+x)*4,r=p[i],g=p[i+1],b=p[i+2];
        const luma=(77*r+150*g+29*b)>>8;
        if(sample===center && luma<135)continue; // Ink is not the paper colour.
        sample[0].push(luma);
        sample[1].push(r-g);sample[2].push(b-g);
      }
      if(center[0].length<12)return;
      const median=a=>a.sort((a,b)=>a-b)[a.length>>1];
      const inside=center.map(median),outside=rim.map(median);
      if(Math.min(inside[0],outside[0])<145)return;
      const diff=inside.map((v,i)=>v-outside[i]);
      const axis=Math.abs(diff[1])>Math.abs(diff[2])?1:2;
      const channel=Math.abs(diff[axis])>=10?axis:0;
      const gap=diff[channel];
      if(Math.abs(gap)<3 || (!channel && Math.abs(gap)>24))return;
      const threshold=(inside[channel]+outside[channel])/2;
      // When the paper is distinctly brighter than a grey desk, dark
      // printing can drag a neighbourhood mean below the desk brightness.
      const brightPaper=!channel && gap>12;
      const lum=new Uint8Array(w*h),values=new Int16Array(w*h),mask=new Uint8Array(w*h);
      for(let i=0,k=0;i<lum.length;i++,k+=4){
        lum[i]=(77*p[k]+150*p[k+1]+29*p[k+2])>>8;
        values[i]=channel?p[k+(channel===1?0:2)]-p[k+1]:lum[i];
      }
      for(let y=1;y<h-1;y++)for(let x=1,i=y*w+1;x<w-1;x++,i++){
        const mean=(values[i-w-1]+values[i-w]+values[i-w+1]+values[i-1]+values[i]+
          values[i+1]+values[i+w-1]+values[i+w]+values[i+w+1])/9;
        if(lum[i]>100 && ((mean-threshold)*gap>0 || brightPaper && values[i]>threshold))mask[i]=1;
      }
      const candidates=[];
      // A printed border can separate the outer paper margin into a thin
      // ring. Measure its full footprint even if the ring has few pixels.
      components(mask,w,h,null,q=>candidates.push(q),.042);
      if(!candidates.length)return;
      // A closed printed table divides the paper mask into an outer margin
      // and an inner island. Never merge separate sheets.
      candidates.sort((a,b)=>area(b)-area(a));
      const q=candidates[0],ratio=aspect(q,w,h);
      if(candidates.slice(1).some(inner=>inner.some(p=>
        q.some((a,i)=>cross(a,q[(i+1)%4],p)<=0))))return;
      if(area(q)<w*h*.32 || ratio<.59 || ratio>.84 ||
         q.some(({x,y})=>Math.min(x,y,w-1-x,h-1-y)<short*.035))return;
      const edges=[];
      for(let i=0;i<4;i++){
        const a=q[i],b=q[(i+1)%4],len=dist(a,b);
        const nx=(a.y-b.y)/len,ny=(b.x-a.x)/len;
        edges.push({nx,ny,r:a.x*nx+a.y*ny-2});
        let hits=0;
        for(let j=0;j<40;j++){
          const t=(j+1)/41,x=a.x+t*(b.x-a.x),y=a.y+t*(b.y-a.y);
          const at=d=>{
            const k=Math.round(y+ny*d)*w+Math.round(x+nx*d);
            const s=Math.abs(nx)>Math.abs(ny)?w:1;
            return (values[k-s]+values[k]+values[k+s])/3;
          };
          // Keep the three lightest samples when thin rules or letters
          // cross the margin. Still require the same contrast on all sides.
          const strip=brightPaper?[at(1),at(2),at(3),at(4),at(5),at(6)].sort((a,b)=>b-a):null;
          const inner=strip?strip[0]+strip[1]+strip[2]:at(3)+at(4)+at(5);
          const outer=at(-3)+at(-4)+at(-5);
          if((inner-outer)/(3*gap)>.48 && (inner/3-threshold)/gap>0 && (outer/3-threshold)/gap<0)hits++;
        }
        if(hits<27)return; // At least two thirds of each side must agree.
      }
      // This weak outline could also be a shaded box printed on a page.
      // Even a small signature or stamp in the outer margin vetoes it.
      let marks=0;
      for(let y=0;y<h;y++)for(let x=0,j=y*w;x<w;x++,j++){
        const k=j*4;
        if(lum[j]>outside[0]-46 && Math.abs(p[k]-p[k+1]-outside[1])<32 &&
           Math.abs(p[k+2]-p[k+1]-outside[2])<32)continue;
        // A cast shadow can darken the same coloured desk close to the
        // paper. Keep the stricter margin for coloured ink and dark strokes.
        const shadow=channel && lum[j]>outside[0]*.30 && Math.abs(p[k]-p[k+1]-outside[1])<24 &&
          Math.abs(p[k+2]-p[k+1]-outside[2])<24 ? short*.025 : 0;
        if(edges.some(e=>x*e.nx+y*e.ny<e.r-shadow) && ++marks>=12)return fullFrame(w,h);
      }
      if(leavesPrintBehind(w,h,lum,q))return fullFrame(w,h);
      return {corners:q,method:'pale',found:true,confident:false};
    }

    // Cheap path shared by live video and the shutter frame. Find the outer
    // paper runs without searching all possible combinations of printed lines.
    function liveSheet(img,hint){
      const {width:w,height:h,data:p}=img,short=Math.min(w,h),n=w*h;
      if(short<96)return null;
      const lum=new Uint8Array(n),hist=new Uint32Array(256);
      for(let i=0,k=0;i<n;i++,k+=4){
        const y=(p[k]*77+p[k+1]*150+p[k+2]*29)>>8;
        lum[i]=y;hist[y]++;
      }
      const quantile=part=>{
        let count=0;
        for(let v=0;v<256;v++)if((count+=hist[v])>=part*n)return v;
      };
      const light=quantile(.88),dark=quantile(.10);
      if(light<45)return null;
      const step=Math.max(2,Math.round(short*.009));
      const at=(x,y)=>lum[clamp(Math.round(y),0,h-1)*w+clamp(Math.round(x),0,w-1)];
      const center=point(w/2,h/2),others=[];
      let best=null,rank=-1;
      function check(q){
        if(!valid(q,w,h)||area(q)<n*.05)return;
        if(q.some((a,i)=>cross(a,q[(i+1)%4],center)<=0)){
          others.push(q);
          return;
        }
        if(area(q)<n*.12 || best && q.every((p,i)=>dist(p,best[i])<2))return;
        const shape=aspect(q,w,h);
        if(shape<.48||shape>.97)return;
        const edge=snapToEdges(img,q);
        if(edge.some(({x,y})=>Math.min(x,w-1-x,y,h-1-y)<step))return;
        let support=0;
        for(let i=0;i<4;i++){
          const a=edge[i],b=edge[(i+1)%4],len=dist(a,b);
          const nx=(a.y-b.y)/len,ny=(b.x-a.x)/len;
          let hits=0;
          for(let j=0;j<32;j++){
            const u=(j+1)/33,x=a.x+(b.x-a.x)*u,y=a.y+(b.y-a.y)*u;
            const sample=d=>at(x+nx*d*step,y+ny*d*step);
            const inside=sample(1),near=sample(-1),far=sample(-3);
            // A table rule returns to the same paper on the far side.
            // Leave low-contrast boundaries to paleSheet's margin checks.
            if(inside>=light*.53 && inside-near>Math.max(7,inside*.05) &&
               inside-far>Math.max(7,inside*.10))hits++;
          }
          if(hits<19)return;
          support+=hits;
        }
        const score=support/128+.28*area(edge)/n;
        if(score<=rank||leavesPrintBehind(w,h,lum,edge))return;
        best=edge;rank=score;
      }
      // An outline from the viewfinder is only a proposal. Re-fit and check
      // the actual captured pixels, since the sheet or lens may have moved.
      if(hint)check(hint);
      if(light-dark>=12){
        const mask=new Uint8Array(n);
        for(const threshold of [dark+(light-dark)*.31,(dark+light)*.5]){
          // Bridge narrow printed rules that run the full width of the
          // sheet. Boundary checks below always use the original pixels.
          for(let y=0;y<h;y++)for(let x=0,i=y*w;x<w;x++,i++)
            mask[i]=lum[i]>threshold ||
              (y>=2 && y<h-2 && lum[i-2*w]>threshold && lum[i+2*w]>threshold) ||
              (x>=2 && x<w-2 && lum[i-2]>threshold && lum[i+2]>threshold)?1:0;
          components(mask,w,h,check,check);
          if(best)break;
        }
      }
      if(!best)return light>=145?paleSheet(img):null;
      // A second, disjoint document is not a margin. Keep both originals
      // visible even if one of them is centred or matched the previous hint.
      for(let i=0;i<4 && others.length;i++){
        const a=best[i],b=best[(i+1)%4],gap=dist(a,b)*short*.012;
        if(others.some(q=>q.every(p=>cross(a,b,p)<-gap)))return fullFrame(w,h,'multiple');
      }
      return {corners:best,found:true,confident:true};
    }

    function cameraSheet(img,hint){
      // Only a missing proposal can fall back to the more expensive pass.
      // A veto (outside ink, multiple originals) must survive into the PDF.
      const page=liveSheet(img,hint);
      if(page)return page;
      const fallback=detect(img);
      if(!fallback.found)return fallback;
      // Keep folded pages and letterheads, but never stretch a clipped
      // fragment, a narrow column or a pair of sheets into a portrait page.
      const {width:w,height:h}=img,ratio=aspect(fallback.corners,w,h);
      return fallback.clipped || ratio<.56 || ratio>.88 ? fullFrame(w,h) : fallback;
    }

    function detect(img) {
      const {width:w,height:h,data:p}=img;
      if(!Number.isInteger(w) || !Number.isInteger(h) || Math.min(w,h)<32 ||
         w*h>1600000 || p.length!==w*h*4) throw Error('Expected a small RGBA preview');
      const level=exposure(img);
      if(level>=125)return detectSheet(img);
      // The edge and close-up detectors expect normal paper brightness. Work on
      // a copy so the preview and the original-colour export stay unmodified.
      const adjusted={width:w,height:h,data:new Uint8ClampedArray(p)};
      if(level>=12){
        reduceGrain(adjusted,level);
        const gain=Math.min(7,193/level);
        for(let i=0;i<p.length;i+=4)for(let j=i;j<i+3;j++)adjusted.data[j]*=gain;
      }
      const result=detectSheet(adjusted);
      result.lowLight=true;
      if(level<45)result.confident=false;
      return result;
    }

    // Scan the supporting sheet. A card or a photocopied rectangle can
    // have a stronger edge than the sheet, especially in close-up shots.
    // Sample beyond any short cast shadow and compare the paper on both
    // sides. Use the same check for normal, ruled and close-up proposals.
    function detectSheet(img){
      const result=detectEdges(img);
      if(!result.found || result.method==='stack')return result;
      const {width:w,height:h,data:p}=img,q=result.corners,short=Math.min(w,h);
      // On a full-frame A4 scan with blank white margins, a strongly ruled
      // inner table is not the page boundary. Keep the original margins and
      // any signatures or stamps outside that table.
      if(result.method==='form' && Math.abs(w/h-210/297)<.008){
        let white=0;
        for(let i=0;i<100;i++){
          const x=Math.floor((i+.5)*w/100),y=Math.floor((i+.5)*h/100);
          for(const pixel of [w+x,(h-2)*w+x,y*w+1,y*w+w-2]){
            const k=pixel*4;
            if(Math.min(p[k],p[k+1],p[k+2])>=245)white++;
          }
        }
        if(white>=392)return fullFrame(w,h);
      }
      const level=(k)=>(77*p[k]+150*p[k+1]+29*p[k+2])/256;
      const chroma=k=>Math.max(p[k],p[k+1],p[k+2])-Math.min(p[k],p[k+1],p[k+2]);
      const median=a=>a.sort((a,b)=>a-b)[a.length>>1];
      let pale=0,brighter=0,missing=false;
      for(let i=0;i<4;i++){
        const a=q[i],b=q[(i+1)%4],len=dist(a,b);
        const nx=(a.y-b.y)/len,ny=(b.x-a.x)/len;
        const light=[],colour=[];
        let continuous=0;
        for(let j=0;j<32;j++){
          const u=(j+.5)/32,x=a.x+u*(b.x-a.x),y=a.y+u*(b.y-a.y);
          const at=t=>{
            const xx=Math.round(x+nx*t*short),yy=Math.round(y+ny*t*short);
            return xx<0 || yy<0 || xx>=w || yy>=h?-1:4*(yy*w+xx);
          };
          const inside=at(.015),inner=at(.036),near=at(-.012),far=at(-.042);
          if(inside<0 || inner<0 || near<0)continue;
          const outside=far<0?near:far;
          const back=level(outside),face=Math.max(level(inner),level(inside));
          if(back<100){light.push(-1);colour.push(1);continue;}
          light.push((back-face)/back);
          colour.push((chroma(outside)-chroma(inside))/back);
          if(Math.abs(back-face)<5 && Math.abs(level(near)-level(inside))<5 &&
             Math.abs(chroma(near)-chroma(inside))<5)continuous++;
        }
        if(light.length<12)continue;
        const lift=median(light);
        // A pale coloured desk around a more neutral sheet is a real
        // boundary even if the desk is brighter in that exposure.
        if(lift>.02)brighter++;
        if(lift>=-.019 && median(colour)<.03){
          pale++;
          if(continuous>light.length*.48)missing=true;
        }
      }
      // If paper continues beyond the proposed crop, keep every captured
      // pixel for review. Never guess which of several attachments to save.
      // A colour cast (e.g. a warm lamp) can make a white backing look
      // tinted next to printed ink. Four brighter sides are stronger evidence.
      if((pale>=3 && brighter>=2) || (brighter===4 && pale>0) ||
         (missing && result.method!=='form')){
        return fullFrame(w,h);
      }
      return result;
    }

    function detectEdges({width:w,height:h,data:p}){
      const n=w*h, scale=Math.min(w,h);
      const luma=new Uint8Array(n),gray=new Float32Array(n), hist=new Uint32Array(256);
      const mag=new Float32Array(n), gx=new Float32Array(n), gy=new Float32Array(n);
      let sum=0;
      for(let i=0,k=0;i<n;i++,k+=4) {
        const v=(p[k]*77+p[k+1]*150+p[k+2]*29)>>8;
        luma[i]=v;hist[v]++;sum+=v;
      }
      gray.set(luma);
      for(let y=1;y<h-1;y++) for(let x=1,i=y*w+1;x<w-1;x++,i++)
        gray[i]=(4*luma[i]+2*(luma[i-1]+luma[i+1]+luma[i-w]+luma[i+w])+
           luma[i-w-1]+luma[i-w+1]+luma[i+w-1]+luma[i+w+1])/16;
      for(let y=1;y<h-1;y++) for(let x=1,i=y*w+1;x<w-1;x++,i++) {
        gx[i]=(gray[i+w+1]+2*gray[i+1]+gray[i-w+1]-gray[i+w-1]-2*gray[i-1]-gray[i-w-1])/4;
        gy[i]=(gray[i+w+1]+2*gray[i+w]+gray[i+w-1]-gray[i-w+1]-2*gray[i-w]-gray[i-w-1])/4;
        mag[i]=Math.sqrt(gx[i]*gx[i]+gy[i]*gy[i]);
      }
      const ix=(x,y)=>clamp(Math.round(y),0,h-1)*w+clamp(Math.round(x),0,w-1);
      const normal=(a,b)=>{
        const len=dist(a,b), nx=(a.y-b.y)/len,ny=(b.x-a.x)/len;
        return {nx,ny,r:nx*a.x+ny*a.y};
      };
      // Fit a straight line through the strongest aligned gradient samples.
      // Three robust regression passes discard outliers near printed text.
      function fit(a,b,range) {
        const {nx,ny,r}=normal(a,b), pts=[];
        for(let j=0;j<75;j++) {
          const u=(j+3)/80, x=a.x+(b.x-a.x)*u, y=a.y+(b.y-a.y)*u;
          let best=0, offset=0;
          for(let t=-range;t<=range;t++) {
            const i=ix(x+t*nx,y+t*ny);
            const d=gx[i]*nx+gy[i]*ny;
            if(Math.abs(d)<mag[i]*0.85 || Math.abs(d)<4) continue;
            const vote=Math.min(100,Math.abs(d))*(d>0?1:0.8)/(1+2.4*(t/range)**2);
            if(vote>best) {
              best=vote;
              offset=t+(mag[ix(x+(t+1)*nx,y+(t+1)*ny)]-mag[ix(x+(t-1)*nx,y+(t-1)*ny)])/(2*mag[i]);
            }
          }
          if(best>3)pts.push({u,t:offset});
        }
        if(pts.length<18) return {nx,ny,r};
        let m=0,k=0;
        for(const tolerance of [range+1,3.4,1.6]) {
          let s=0,sx=0,sy=0,sxx=0,sxy=0;
          for(const {u,t} of pts) {
            if(Math.abs(m*u+k-t)>tolerance)continue;
            s++; sx+=u; sy+=t; sxx+=u*u; sxy+=u*t;
          }
          if(s<14 || s*sxx-sx*sx<0.01)break;
          m=(s*sxy-sx*sy)/(s*sxx-sx*sx);
          k=(sy-m*sx)/s;
        }
        if(Math.max(Math.abs(k),Math.abs(m+k))>range*1.35) return {nx,ny,r};
        return normal(point(a.x+nx*k,a.y+ny*k),point(b.x+nx*(m+k),b.y+ny*(m+k)));
      }
      function refine(q,range) {
        const sides=q.map((a,i)=>fit(a,q[(i+1)%4],range));
        const corners=sides.map((s,i)=>intersection(sides[(i+3)%4],s));
        if(corners.some((c,i)=>!c || dist(c,q[i])>range*2.5))return q;
        const clipped=corners.map(p=>point(clamp(p.x,0,w-1),clamp(p.y,0,h-1)));
        return valid(clipped,w,h) ? clipped : q;
      }
      const probe=Math.max(3,scale*0.012);
      function evidence(a,b) {
        const {nx,ny}=normal(a,b);
        let support=0,contrast=0,paper=0,separation=0;
        for(let j=0;j<40;j++) {
          const u=(j+1)/41, x=a.x+(b.x-a.x)*u,y=a.y+(b.y-a.y)*u;
          let best=0;
          for(let t=-2;t<=2;t++) {
            const i=ix(x+t*nx,y+t*ny), dot=gx[i]*nx+gy[i]*ny;
            if(Math.abs(dot)>0.86*mag[i])best=Math.max(best,Math.abs(dot));
          }
          const inside=gray[ix(x+nx*probe,y+ny*probe)];
          const outside=gray[ix(x-nx*probe,y-ny*probe)];
          support+=clamp((best-2)/13,0,1);
          contrast+=clamp((inside-outside)/35,-0.45,1);
          separation+=clamp((inside-outside)/Math.max(32,inside),-1,1);
          paper+=clamp((inside-75)/120,0,1);
        }
        return {support:support/40,contrast:contrast/40,paper:paper/40,separation:separation/40};
      }
      // Retain plausible inner sheets while ranking the outer boundary. On a
      // stack the boundary against the desk almost always wins by contrast.
      const nested=[],separate=[];
      let best=null;
      const seen=new Set();
      function score(q,region=false) {
        if(!valid(q,w,h)) return;
        const fraction=area(q)/n;
        if(fraction<0.07) return;
        const sides=q.map((a,i)=>evidence(a,q[(i+1)%4]));
        const avg=key=>sides.reduce((s,e)=>s+e[key],0)/4;
        const support=avg('support'),contrast=avg('contrast'),paper=avg('paper');
        const weakest=Math.min(...sides.map(s=>s.support));
        const rank=0.32*support+0.16*weakest+0.19*contrast+0.09*paper+0.24*Math.sqrt(fraction);
        if(region && fraction>.14 && fraction<.7 && rank>.7 && weakest>.54 &&
           sides.every(s=>s.separation>.3))separate.push(q);
        if(fraction>.32 && rank>.63 && contrast>.2 && weakest>.28 && paper>.12)nested.push({q,rank});
        if(!best || rank>best.rank)best={q,rank,support,contrast,weakest,separation:avg('separation')};
      }
      function emit(q,fitFirst=false) {
        if(!valid(q,w,h) || area(q)<0.065*n) return;
        const key=q.map(a=>Math.round(a.x/3)+','+Math.round(a.y/3)).join('/');
        if(seen.has(key)) return;
        seen.add(key);
        score(fitFirst?refine(q,Math.max(5,Math.round(scale*0.026))):q,fitFirst);
      }
      let otsu=127,max=-1,count=0,total=0, high=255;
      for(let i=0;i<255;i++) {
        count+=hist[i];total+=hist[i]*i;
        if(!count || count===n)continue;
        const between=(total*n-sum*count)**2/(count*(n-count));
        if(between>max){max=between;otsu=i;}
      }
      let above=0;
      while(high>0 && (above+=hist[high])<n*0.12) high--;
      const mask=new Uint8Array(n),bodies=[];
      for(const cut of new Set([otsu,Math.round((high+otsu)/2),high-25,high-58])) {
        for(let j=0;j<n;j++)mask[j]=gray[j]>cut?1:0;
        components(mask,w,h,q=>emit(q,true),cut===otsu?q=>bodies.push(q):null);
      }
      for(const cut of [8,24]) {
        mask.fill(1);
        for(let j=w+1;j<n-w-1;j++) if(mag[j]>cut) {
          mask[j]=mask[j-1]=mask[j+1]=mask[j-w]=mask[j+w]=0;
        }
        components(mask,w,h,q=>emit(q,true));
      }
      // Do not let a single long line join two side-by-side originals.
      for(const q of separate)for(let j=0;j<4;j++){
        const s=normal(q[j],q[(j+1)%4]);
        if(separate.some(r=>r.every(p=>p.x*s.nx+p.y*s.ny<s.r-scale*.012))){
          return fullFrame(w,h,'multiple');
        }
      }
      // A staple can sit on a second, equally bright sheet under uneven
      // lighting. Trace connected paper using the short local shadow, so a
      // brightly lit side is not split from a darker side of the same page.
      const d=Math.max(3,Math.round(scale*.013));
      mask.fill(0);
      for(let y=d;y<h-d;y++)for(let x=d,k=y*w+x;x<w-d;x++,k++){
        const light=Math.max(gray[k-d],gray[k+d],gray[k-d*w],gray[k+d*w]);
        if(gray[k]>65 && gray[k]>.865*light)mask[k]=1;
      }
      components(mask,w,h,null,q=>bodies.unshift(q));
      const fold=foldedPage();
      if(fold)return fold;
      lineQuads(w,h,mag,gx,gy,q=>emit(q));
      if(best){
        const fitted=snapToEdges({width:w,height:h,data:p},best.q);
        const previous=best;
        best=null;score(fitted);
        if(!best || best.rank<previous.rank-0.025)best=previous;
      }
      // White paper casts a shallow gradient OUTSIDE the edge and then
      // returns to the colour of the backing sheet. A printed border has
      // two sharp edges instead. Require the shadow on all four sides.
      function shadowEdge(a,b){
        const {nx,ny}=normal(a,b),step=Math.max(2,scale*.004);
        let hits=0;
        for(let j=0;j<32;j++){
          const u=(j+2)/35,x=a.x+(b.x-a.x)*u,y=a.y+(b.y-a.y)*u;
          const sample=t=>gray[ix(x+t*step*nx,y+t*step*ny)];
          const inner=sample(1.6),rim=sample(-1),fade=sample(-2.4),outer=sample(-6);
          if(inner>58 && rim>.34*inner && inner-rim>Math.max(6,inner*.055) && outer>.7*inner &&
             fade-rim>Math.max(1,inner*.008) && outer-fade>Math.max(1.5,inner*.012) &&
             outer-rim>Math.max(5,inner*.045))hits++;
        }
        return hits/32;
      }
      // A mat, dark border or padded camera frame around a desk can score
      // higher than the tilted sheet on it. Check the actual paper and desk
      // on both sides of every inner edge, beyond the width of printed rules.
      function paperOnDesk(a,b){
        const {nx,ny}=normal(a,b);
        let hits=0;
        for(let j=0;j<24;j++){
          const t=(j+2)/27,x=a.x+t*(b.x-a.x),y=a.y+t*(b.y-a.y);
          const sample=d=>ix(x+d*nx*scale,y+d*ny*scale);
          const k=sample(.018),inside=gray[k];
          const far=gray[sample(-.046)],near=gray[sample(-.023)];
          if(inside<142 || Math.max(near,far)>inside*.82)continue;
          const i=4*k;
          if(Math.max(p[i],p[i+1],p[i+2])-Math.min(p[i],p[i+1],p[i+2])<inside*.18)hits++;
        }
        return hits>=16;
      }
      // A white flap can hide text without breaking the outline. Look for
      // a continuous slanted seam that reaches both sides of a single corner.
      function diagonal(q,i){
        const a=q[i],b=q[(i+1)%4],c=q[(i+3)%4];
        const u=dist(a,b),v=dist(a,c),limit=Math.min(u,v);
        const dx=(b.x-a.x)/u,dy=(b.y-a.y)/u,ex=(c.x-a.x)/v,ey=(c.y-a.y)/v;
        const step=Math.max(1.4,scale*.0035);
        function diff(x,y){
          const at=t=>gray[ix(a.x+(x+t)*dx+(y+t)*ex,a.y+(x+t)*dy+(y+t)*ey)];
          return at(step)-at(-step);
        }
        for(let k=Math.max(5,limit*.017);k<limit*.18;k+=step*.6){
          const delta=diff(k,k);
          if(Math.abs(delta)<24)continue;
          for(let m=.34;m<=3;m*=1.12){
            const x=k*(1+1/m),y=k*(1+m);
            if(x>u*.39 || y>v*.39)continue;
            let votes=0;
            for(let j=0;j<10;j++){
              const t=.07+j*.86/9;
              if(diff(t*x,(1-t)*y)*Math.sign(delta)>20)votes++;
              if(j-votes>=1)break;
            }
            if(votes>=9)return true;
          }
        }
        return false;
      }
      function seams(q){
        return [0,1,2,3].filter(i=>diagonal(q,i));
      }
      // Distinguish a missing endpoint from a side that is absent: the
      // middle of every side must still be a physical sheet boundary.
      function foldedPage(){
        let fold=null;
        const step=Math.max(2.1,scale*.005);
        const median=a=>a.sort((a,b)=>a-b)[a.length>>1];
        for(const outline of bodies){
          const fitted=snapToEdges({width:w,height:h,data:p},outline);
          // Do not snap from the front sheet to a stronger backing edge.
          const q=fitted.every((v,i)=>dist(v,outline[i])<2.8)?fitted:outline;
          const sides=q.map((a,i)=>{
            const b=q[(i+1)%4],{nx,ny}=normal(a,b),len=dist(a,b);
            const difference=(u,near,far)=>{
              const x=a.x+(b.x-a.x)*u,y=a.y+(b.y-a.y)*u;
              return gray[ix(x+nx*near,y+ny*near)]-gray[ix(x-nx*far,y-ny*far)];
            };
            const mid=[],beyond=[],start=[],end=[];
            for(let j=0;j<15;j++){
              const u=.30+.4*j/14;
              mid.push(difference(u,step,step));
              beyond.push(difference(u,2*step,7*step));
            }
            for(let j=0;j<7;j++){
              const u=(step*1.5+(.008+.004*j)*scale)/len;
              start.push(difference(u,step,step));end.push(difference(1-u,step,step));
            }
            return {mid:median(mid),beyond:median(beyond),start:median(start),end:median(end),shadow:shadowEdge(a,b)};
          });
          if(sides.some(s=>s.mid<17 || (s.beyond<18 && s.shadow<.32)))continue;
          const stacked=sides.reduce((n,s)=>n+s.shadow,0)>1.48;
          if(!stacked && sides.some(s=>s.beyond<18))continue;
          if(fold && !stacked)continue;
          let missing=[];
          for(let i=0;i<4;i++){
            const a=sides[(i+3)%4],b=sides[i];
            if(a.end<.58*a.mid && b.start<.58*b.mid)missing.push(i);
          }
          if(!missing.length && (outline===bodies[0] || stacked))missing=seams(q);
          if(missing.length!==1)continue;
          const foldCorner=missing[0];
          if(leavesPrintBehind(w,h,luma,q,foldCorner))continue;
          const support=q.reduce((sum,a,i)=>sum+evidence(a,q[(i+1)%4]).support,0)/4;
          fold={corners:q,method:'fold',foldCorner,found:true,confident:false,
            score:Math.round(100*support)/100};
          if(stacked)return fold;
        }
        return fold;
      }
      if(best && best.rank>.67 && area(best.q)>.47*n && nested.length){
        const outer=best.q.map((a,i)=>normal(a,best.q[(i+1)%4]));
        const parent=area(best.q);
        const rim=parent>.79*n && best.q.every(({x,y})=>
          Math.min(x,w-1-x)<.07*w && Math.min(y,h-1-y)<.07*h);
        for(const {q,rank} of nested.sort((a,b)=>b.rank-a.rank)){
          const ratio=area(q)/parent;
          if(ratio<.50 || ratio>.94 || !q.every(p=>outer.every(s=>
            s.nx*p.x+s.ny*p.y-s.r>Math.max(5,.012*scale))))continue;
          const sides=q.map((a,i)=>shadowEdge(a,q[(i+1)%4]));
          const shadow=Math.min(...sides)>=.31 && sides.reduce((s,v)=>s+v,0)>=2.24;
          if(!shadow && !(rim && rank>.80 && q.every((a,i)=>paperOnDesk(a,q[(i+1)%4]))))continue;
          const front=snapToEdges({width:w,height:h,data:p},q);
          if(leavesPrintBehind(w,h,luma,front))continue;
          return {corners:front,found:true,method:'stack',confident:false,score:Math.round(rank*100)/100};
        }
      }
      // A printed table on a full-frame scan has strong lines but almost the
      // same paper on both sides. Do not silently crop to the table.
      const found=!!best && best.rank>0.48 && best.support>0.46 && best.weakest>0.14
        && (best.contrast>0.10 || best.contrast< -0.20) && !leavesPrintBehind(w,h,luma,best.q);
      // Ruled margins are extrapolations. Prefer four strong physical edges
      // over table or header rules when the paper itself is clearly visible.
      if(!found || best.weakest<.60 || best.separation<.31 || best.support<.78){
        const form=ruledPage(w,h,luma);
        if(form)return form;
      }
      if(!found || best.rank<0.75 || (area(best.q)<0.46*n && best.contrast<0.5)){
        const alt=closeUp({width:w,height:h,data:p});
        if(alt && (!found || area(alt.corners)>area(best.q)*1.15) && !leavesPrintBehind(w,h,luma,alt.corners)){
          const clipped=!valid(alt.corners,w,h);
          return {corners:alt.corners,found:true,confident:false,clipped,score:Math.round(alt.score*100)/100};
        }
      }
      const corners=found?best.q:[point(0,0),point(w-1,0),point(w-1,h-1),point(0,h-1)];
      // On a pale desk only the fitted lines may separate the sheet. Keep
      // that geometry and flag a visible fold even when all edges are intact.
      if(found && area(corners)>n*.24 && best.separation>.14 && best.weakest>.4){
        const cover=seams(corners);
        if(cover.length===1)return {corners,found,method:'fold',foldCorner:cover[0],
          confident:false,score:Math.round(best.rank*100)/100};
      }
      const confident=found && best.rank>0.70 && best.weakest>0.5 && best.contrast>0.12;
      return {corners,found,confident,score:found?Math.round(best.rank*100)/100:0};
    }
    return {detect, liveSheet, cameraSheet, paleSheet, valid, size, aspect, homography, project, warp, enhance, snapToEdges, closeUp};
  }

  function canvas(w,h){
    const c=document.createElement('canvas');c.width=w;c.height=h;return c;
  }
  function encode(c){
    return new Promise((resolve,reject)=>c.toBlob(blob=>blob?resolve(blob):reject(Error('تعذّر حفظ الصورة.')),'image/jpeg',quality));
  }
  async function decode(file) {
    if(!(file instanceof Blob) || file.size===0 || file.size>50*1024*1024)
      throw Error('اختر صورة بحجم لا يتجاوز 50 ميغابايت.');
    if(file.type && (!file.type.startsWith('image/') || /svg/i.test(file.type)))
      throw Error('اختر صورة فوتوغرافية، مثل JPG أو PNG.');
    const image=new Image(),url=URL.createObjectURL(file);
    try{
      image.src=url;
      await image.decode();
    } catch {
      throw Error('تعذّر فتح الصورة. اختر صورة أخرى بصيغة JPG أو PNG.');
    }finally{URL.revokeObjectURL(url);}
    const w=image.naturalWidth,h=image.naturalHeight;
    if(Math.min(w,h)<64 || Math.max(w,h)/Math.min(w,h)>10)
      throw Error('أبعاد الصورة غير مناسبة. صوّر الورقة كاملة بدقة أعلى.');
    return image;
  }
  // Browsers apply EXIF orientation during image decoding. Additional rotation
  // is applied before corner detection so the editor and export use the same frame.
  function drawSource(image,turns=0,maxSide=4000,maxPixels=10000000) {
    const w=image.naturalWidth || image.width, h=image.naturalHeight || image.height;
    const scale=Math.min(1,maxSide/Math.max(w,h),Math.sqrt(maxPixels/(w*h)));
    const a=Math.round(w*scale),b=Math.round(h*scale);
    const out=turns%2?canvas(b,a):canvas(a,b),ctx=out.getContext('2d',{alpha:false});
    ctx.fillStyle='#fff';ctx.fillRect(0,0,out.width,out.height);
    ctx.translate(out.width/2,out.height/2);
    ctx.rotate(turns*Math.PI/2);
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(image,-a/2,-b/2,a,b);
    return out;
  }
  function pixels(c,release=false) {
    const {width,height}=c;
    const data=c.getContext('2d').getImageData(0,0,width,height).data;
    if(release){c.width=c.height=1;}
    return {width,height,data,spans:c.scanSpans};
  }
  function resizeCorners(q,from,to) {
    return q.map(({x,y})=>({
      x:x/(from.width-1)*(to.width-1),
      y:y/(from.height-1)*(to.height-1)
    }));
  }

  // A single worker owns both passes. Use independent draws of the original:
  // detecting on a previously resized scan changes the selected edges.
  function processSheet(source,preview,limit,kind,manual){
    const cv=createVision();
    // Manual corners are in the original scan's coordinate system. They
    // bypass detection, printed-rule fitting and automatic edge snapping.
    let selection;
    if(manual)selection={found:true,corners:manual.points};
    else if(kind==='signed' && preview.outline!==undefined){
      const hint=preview.outline;
      selection=cv.cameraSheet(preview,hint && resizeCorners(hint.points,hint,preview));
    }else{
      selection=cv.detect(preview);
      if(kind==='signed' && !selection.found && selection.method!=='multiple')
        selection=cv.paleSheet(preview) || selection;
    }
    const corners=resizeCorners(selection.corners,manual||preview,source);
    if(kind==='identity'||kind==='vin'){
      // Do not stretch an ID to A4 or crop the ends of a chassis number to
      // fit a square. Only rectify a convincing, complete document outline.
      let image=source;
      if(selection.found && selection.confident && !selection.clipped &&
         cv.valid(corners,source.width,source.height)){
        const ratio=cv.aspect(corners,source.width,source.height);
        const aspect=Math.max(ratio,1/ratio);
        const card=kind==='identity' && aspect>=1.46 && aspect<1.78;
        const sheet=aspect>=1.31 && aspect<1.46;
        const plate=kind==='vin' && aspect>=1.6 && aspect<=5.8;
        if(card||sheet||plate){
          const shape=card?85.6/53.98:sheet?297/210:aspect;
          image=cv.warp(source,corners,{paper:ratio>1?shape:1/shape,maxSide:1600});
          if(sheet)return cv.enhance(image,'scan',{whiten:78,clarity:68});
        }
      }
      return cv.enhance(image,'photo');
    }
    const form=selection.found && selection.method==='form';
    const options={
      paper:'a4',whiten:78,clarity:68,
      refine:selection.confident && !selection.clipped && !form,
      guides:selection.found?selection.guides:undefined,
      allowOutside:!!selection.clipped,inset:0,
      maxSide:form?Math.floor(limit/1.028):limit
    };
    const result=cv.enhance(cv.warp(source,corners,options),'scan',options);
    return {width:result.width,height:result.height,data:result.data,form,
      crop:{width:source.width,height:source.height,points:result.corners}};
  }

  function receivePage({data}){
    try{
      const img=processSheet(data.source,data.preview,data.limit,data.kind,data.manual);
      self.postMessage(img,[img.data.buffer]);
    }catch{
      self.postMessage(null);
    }
  }

  // The low-resolution viewfinder never queues work on the page processor.
  // Return just four coordinates, never the image, to the UI.
  function edgeWorker(){
    const url=URL.createObjectURL(new Blob([createVision.toString(),`
      const vision=createVision();
      self.onmessage=({data})=>{
        const page=vision.liveSheet(data);
        self.postMessage(page?.found?page.corners:null);
      };
    `],{type:'text/javascript'}));
    try{return new Worker(url);}
    finally{URL.revokeObjectURL(url);}
  }

  // Keep one warm worker between pages of the open scanner. Only idle
  // workers can be reused. Abort, failure and close discard the worker.
  let idleWorker;
  function release(){
    idleWorker?.terminate();
    idleWorker=null;
  }
  function background(source,preview,signal,kind,manual){
    return new Promise((resolve,reject)=>{
      const reusable=kind==='signed' && !!signal;
      let url,worker,timer,finished=false;
      const finish=(error,value)=>{
        if(finished)return;
        finished=true;
        clearTimeout(timer);
        if(value && reusable && !idleWorker && !signal.aborted){
          worker.onmessage=worker.onerror=worker.onmessageerror=null;
          idleWorker=worker;
        }else worker?.terminate();
        if(url)URL.revokeObjectURL(url);
        signal?.removeEventListener('abort',stop);
        if(error)reject(error);else resolve(value);
      };
      const stop=()=>finish(new DOMException('Scan cancelled','AbortError'));
      try{
        if(reusable){
          worker=idleWorker;
          idleWorker=null;
        }
        if(!worker){
          const body=[createVision,resizeCorners,processSheet].map(fn=>fn.toString()+'\n');
          body.push('self.onmessage=',receivePage.toString(),';');
          url=URL.createObjectURL(new Blob(body,{type:'text/javascript'}));
          worker=new Worker(url);
        }
        signal?.addEventListener('abort',stop,{once:true});
        worker.onmessage=e=>finish(null,e.data);
        worker.onerror=worker.onmessageerror=e=>{e.preventDefault();finish(Error('Scan worker unavailable'));};
        timer=setTimeout(()=>finish(null,null),30000);
        const buffers=[source.data.buffer];
        if(preview)buffers.push(preview.data.buffer);
        worker.postMessage({source,preview,limit:maxSide,kind,manual},buffers);
      }catch(error){finish(error);}
    });
  }

  function outputCanvas({width,height,data,form}){
    // The same small white safety margin around close-up printed forms as index.html.
    const border=form?Math.max(0,Math.min(.014,(maxSide/Math.max(width,height)-1)/2,
      (Math.sqrt(7000000/(width*height))-1)/2)):0;
    const dx=Math.floor(width*border),dy=Math.floor(height*border);
    const out=canvas(width+2*dx,height+2*dy),ctx=out.getContext('2d');
    if(dx||dy){
      ctx.fillStyle='white';ctx.fillRect(0,0,out.width,out.height);
    }
    ctx.putImageData(new ImageData(data,width,height),dx,dy);
    return out;
  }

  function checkCancelled(signal){
    if(signal?.aborted)throw new DOMException('Scan cancelled','AbortError');
  }

  async function process(input,signal,kind='signed',{manual,onCrop,outline}={}){
    checkCancelled(signal);
    const attachment=kind==='identity'||kind==='vin';
    const photo=input instanceof Blob;
    const image=photo?await decode(input):input;
    const limit=attachment?1600:captureSide;
    let page;
    try{
      checkCancelled(signal);
      const makePreview=()=>({...pixels(drawSource(image,0,768),true),outline});
      const preview=manual?null:makePreview();
      // A camera still is already oriented, opaque and within the scan budget.
      // Read it directly instead of allocating another full-resolution canvas.
      const direct=!photo && !attachment && image instanceof HTMLCanvasElement &&
        Math.max(image.width,image.height)<=limit && image.width*image.height<=10000000 &&
        image.getContext('2d')?.getContextAttributes?.().alpha===false;
      const source=direct?pixels(image):pixels(drawSource(image,0,limit),true);
      let result;
      if(typeof Worker!=='undefined'){
        try{result=await background(source,preview,signal,kind,manual);}
        catch(e){if(e.name==='AbortError')throw e;}
      }
      checkCancelled(signal);
      // A blocked worker can fail before or after transferring its buffers.
      if(!result){
        try{
          result=processSheet(source.data.byteLength?source:pixels(drawSource(image,0,limit),true),
            manual||preview.data.byteLength?preview:makePreview(),maxSide,kind,manual);
        }catch{throw Error('تعذّرت معالجة الورقة. أعد تصويرها أو اختر صورة أوضح.');}
      }
      // Form attachments are encoded once, only when the preview is accepted.
      if(attachment)return outputCanvas(result);
      page=outputCanvas(result);
      const jpeg=await encode(page);
      checkCancelled(signal);
      onCrop?.(result.crop);
      return jpeg;
    }finally{
      if(page)page.width=page.height=1;
      if(photo)image.removeAttribute('src');
    }
  }

  async function appendPage(pdf,buffer){
    const image=await pdf.embedJpg(new Uint8Array(buffer));
    const page=pdf.addPage(PDFLib.PageSizes.A4);
    page.drawImage(image,{x:0,y:0,width:page.getWidth(),height:page.getHeight()});
  }
  const vision=createVision();
  function localEdges(frame){
    const page=vision.liveSheet(frame);
    return page?.found?page.corners:null;
  }
  return {process,appendPage,captureSide,decode,release,edgeWorker,localEdges,validCrop:vision.valid};
})();
