// Geometric regression tests. No live camera or network access.
const assert=require("node:assert/strict"),path=require("node:path");
const {chromium,firefox}=require("playwright");
(async()=>{
  const browser=await (process.env.TEST_FIREFOX?firefox:chromium).launch();
  try{
    const page=await browser.newPage();
    await page.addScriptTag({path:path.join(__dirname,"../document-scan.js")});
    const results=await page.evaluate(()=>{
      const w=900,h=1200,c=document.createElement("canvas");c.width=w;c.height=h;
      const g=c.getContext("2d"),tests=[];
      const sheet=[[121,90],[802,138],[771,1102],[89,1060]];
      const square=[[119,118],[781,118],[781,1054],[119,1054]];
      function trial(name,points,bg,paper,margin,stroke,shadow=false,noise=0){
        g.fillStyle=bg;g.fillRect(0,0,w,h);
        if(name==="square mat outside A4"){
          g.fillStyle="#9e9e9e";g.fillRect(30,180,840,840);
        }
        const xy=(u,v)=>[0,1].map(i=>(1-v)*((1-u)*points[0][i]+u*points[1][i])+v*((1-u)*points[3][i]+u*points[2][i]));
        const rect=(m,fill,line)=>{
          g.beginPath();g.moveTo(...xy(m,m));g.lineTo(...xy(1-m,m));g.lineTo(...xy(1-m,1-m));g.lineTo(...xy(m,1-m));g.closePath();
          if(fill){g.fillStyle=fill;g.fill();}
          if(line){g.strokeStyle="#22252a";g.lineWidth=line;g.stroke();}
        };
        rect(0,paper,0);
        rect(margin,null,stroke);rect(margin+.04,"#eee",stroke*.6);
        const m=margin+.04;
        g.strokeStyle="#17191b";g.lineWidth=4;
        for(let i=1;i<16;i++){
          const v=m+(1-2*m)*i/16;
          g.beginPath();g.moveTo(...xy(m,v));g.lineTo(...xy(1-m,v));g.stroke();
          if(i%4===0){g.beginPath();g.moveTo(...xy(v,m));g.lineTo(...xy(v,1-m));g.stroke();}
        }
        if(shadow){
          const shade=g.createLinearGradient(30,540,640,1200);
          shade.addColorStop(0,"#0000");shade.addColorStop(.58,"#0005");shade.addColorStop(1,"#0001");
          g.fillStyle=shade;g.fillRect(0,0,w,h);
        }
        if(noise){
          const bitmap=g.getImageData(0,0,w,h);let seed=123;
          for(let i=0;i<bitmap.data.length;i+=4){
            seed=(Math.imul(seed,1664525)+1013904223)>>>0;
            const delta=noise*(seed/2147483648-1);
            for(let j=i;j<i+3;j++)bitmap.data[j]+=delta;
          }
          g.putImageData(bitmap,0,0);
        }
        const errors=[];
        for(const size of [224,256,412]){
          const p=DocumentScan.find(c,w,h,true,size);
          errors.push(!p?null:Math.round(Math.max(...p.map(({x,y},i)=>Math.hypot(x-points[i][0],y-points[i][1])))));
        }
        tests.push({name,errors});
      }
      trial("dark desk, double frame",sheet,"#333","#eee",.09,19);
      trial("pale desk, heavy grid",square,"#dedede","#ededed",.085,24);
      trial("low contrast and tilt",sheet,"#dedede","#e9e9e9",.072,13);
      trial("printed lines near edge",sheet,"#ddd","#eee",.039,9);
      trial("shadow on a ruled page",sheet,"#a9a9a9","#eee",.12,25,true);
      trial("white desk, camera noise",square,"#fbfbfb","#e3e3e3",.08,17,true,4);
      trial("perspective with grid",[[164,120],[737,150],[813,1070],[85,1124]],"#bbb","#eee",.08,14,true,3);
      trial("square mat outside A4",[[180,218],[720,218],[720,982],[180,982]],"#616161","#eee",.1,13);
      trial("no physical paper edge",square,"#eee","#eee",.09,18);
      return tests;
    });
    for(const {name,errors} of results)console.log(name,errors);
    for(const {name,errors} of results){
      if(name==="no physical paper edge")assert(errors.every(v=>v===null),name);
      else assert(errors.every(v=>v!==null&&v<=24),name);
    }
    const checks=await page.evaluate(()=>{
      const namespace="http://www.w3.org/2000/svg",svg=document.createElementNS(namespace,"svg");
      const polygon=document.createElementNS(namespace,"polygon");svg.append(polygon);
      const c=document.createElement("canvas"),g=c.getContext("2d");
      const cases=[];
      for(const [w,h] of [[3840,2160],[1440,3200],[2160,3840]]){
        c.width=w;c.height=h;
        const displayWidth=275,displayHeight=389,scale=Math.max(displayWidth/w,displayHeight/h);
        const visibleW=displayWidth/scale,visibleH=displayHeight/scale;
        const camera={video:Object.assign(c,{videoWidth:w,videoHeight:h,readyState:4,
          getBoundingClientRect:()=>({width:displayWidth,height:displayHeight})}),
          dialog:{open:true,dataset:{cameraState:"live"}}};
        const factor=Math.min(1,2600/Math.max(w,h));
        const target={width:Math.round(w*factor),height:Math.round(h*factor)};
        DocumentScan.clearGuide(polygon);
        for(const inset of [.105,.12,.075]){
          g.fillStyle="#d7d7d7";g.fillRect(0,0,w,h);
          const px=(w-visibleW)/2+inset*visibleW,py=(h-visibleH)/2+inset*visibleH;
          const pw=w-2*px,ph=h-2*py;
          g.fillStyle="#eee";g.fillRect(px,py,pw,ph);
          g.strokeStyle="#191b21";g.lineWidth=pw*.024;
          g.strokeRect(px+.08*pw,py+.08*ph,.84*pw,.84*ph);
          DocumentScan.guide(camera,polygon);
          const {review,corners}=DocumentScan.captureGuide(camera,polygon,target);
          const err=Math.max(...corners.map((p,i)=>{
            const sx=p.x*w/target.width,sy=p.y*h/target.height;
            return Math.hypot(sx-(i===0||i===3?px:px+pw),sy-(i<2?py:py+ph))*scale;
          }));
          cases.push({w,h,review,err:+err.toFixed(2)});
        }
        g.fillStyle="#eee";g.fillRect(0,0,w,h);
        DocumentScan.guide(camera,polygon);
        const lost=DocumentScan.captureGuide(camera,polygon,target);
        if(!lost.review||polygon.points.numberOfItems!==0)throw Error("stale corners");
      }
      return cases;
    });
    console.log("Moving sheet, scaled camera sensors",checks);
    assert(checks.every(x=>!x.review&&x.err<6));
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
