// Small frames at the actual viewfinder resolution. Assert the four outer
// corners independently of the full-resolution scan and of the static guides.
const assert=require("node:assert/strict"),path=require("node:path");
const {chromium,firefox}=require("playwright");
(async()=>{
 const browser=await (process.env.TEST_FIREFOX?firefox:chromium).launch();
 try{
 const page=await browser.newPage();
 await page.addScriptTag({path:path.join(__dirname,"../document-scan.js")});
 const result=await page.evaluate(async()=>{
   const worker=DocumentScan.edgeWorker();
   const result=[];
   async function scene(name,w,h,q,desk='#49403c',paper='#eeefec',style=''){
     const c=document.createElement("canvas"); c.width=w;c.height=h;
     const g=c.getContext("2d",{alpha:false,willReadFrequently:true});
     if(desk==='wood'){
       desk='#695140';g.fillStyle=desk;g.fillRect(0,0,w,h);
       for(let n=0;n<50;n++){g.fillStyle=n%2?'#896b50':'#785840';g.fillRect(0,h*n/50,w,1);}
     }else{g.fillStyle=desk;g.fillRect(0,0,w,h);}
     if(style==='rim'){g.fillStyle='#1a1a1a';g.fillRect(0,0,w,h);g.fillStyle=desk;g.fillRect(12,12,w-24,h-24);}
     const path=()=>{g.beginPath();for(const [x,y] of q)g.lineTo(x,y);g.closePath();};
     if(style==='shadow'||style==='cream'){
       g.shadowBlur=7;g.shadowColor='#000';g.shadowOffsetX=3;g.shadowOffsetY=1;
     }
     if(paper==='shade'){paper=g.createLinearGradient(0,0,w,h);paper.addColorStop(0,'#897761');paper.addColorStop(1,'#fefeff');}
     if(style==='cream'){
       paper=g.createLinearGradient(0,0,w,0);
       paper.addColorStop(0,'#ced0d5');paper.addColorStop(.6,'#f9f9f9');paper.addColorStop(1,'#dedede');
     }
     g.fillStyle=paper;path();g.fill();g.shadowBlur=0;g.shadowColor='transparent';
     g.save();path();g.clip();
     if(style!=='blank'){
       g.fillStyle='#222';g.font='6px sans-serif';
       for(let y=57;y<h-40;y+=11)g.fillText('عقد  رقم  123456789   رقم السيارة    123456',w*.3,y);
       g.lineWidth=2;g.strokeStyle='#111';g.strokeRect(w*.25,h*.2,w*.5,h*.6);
       g.fillStyle='#154db8';g.fillRect(w*.52,h*.71,16,4);
     }
     g.restore();
     if(style==='thin-margin'){
       g.strokeStyle='#111';g.lineWidth=1.5;g.strokeRect(24,71,168,242);
     }
     if(style==='outside'){g.fillStyle='#1328cd';g.fillRect(10,h-22,22,13);}
     if(style==='inset'){
       g.fillStyle='#edeee7';g.fillRect(60,65,155,231);g.strokeStyle="#282828";g.lineWidth=4;g.strokeRect(60,65,155,231);
     }
     if(style==='second'){g.fillStyle=paper;g.fillRect(4,92,105,149);}
     if(style==='noisy'||style==='cream'){
       const frame=g.getImageData(0,0,w,h);
       let seed=137;
       for(let k=0;k<frame.data.length;k+=4){
         seed=(seed*16807)%2147483647;
         const n=(seed/2147483647-.5)*20;
         for(let j=0;j<3;j++)frame.data[k+j]+=n;
       }
       g.putImageData(frame,0,0);
     }
     const sample=g.getImageData(0,0,w,h);
     const out=await new Promise((resolve,reject)=>{
       worker.onmessage=e=>resolve(e.data);
       worker.onerror=reject;
       worker.postMessage(sample,[sample.data.buffer]);
     });
     const error=points=>Math.max(...points.map((v,j)=>Math.hypot(v.x-q[j][0],v.y-q[j][1])));
     let saved;
     const outline=out?{width:w,height:h,points:out}:null;
     await DocumentScan.process(c,new AbortController().signal,'signed',{outline,onCrop:crop=>{saved=crop.points;}});
     const whole=saved.every(({x,y},i)=>x===(i===1||i===2?w-1:0)&&y===(i>1?h-1:0));
     result.push({name,error:out&&error(out),saved:error(saved),whole});
   }
   const q=[[34,26],[254,37],[235,355],[22,337]];
   await scene('dark',278,384,q);
   await scene('shadow',278,384,q,'#ddd','#f7f7f7','shadow');
   await scene('grey 3',278,384,q,'#d4d4d4','#d7d7d7');
   await scene('light green',278,384,q,'#c8e2c8','#d7d7d7');
   await scene('paper darker',278,384,q,'#efefef','#dadada');
   await scene('shading',278,384,q,'wood','shade');
   await scene('rim',278,384,q,'#827570','#eee','rim');
   await scene('low light',278,384,q,'#211b12','#6a5c4b');
   await scene('blank',278,384,q,'#333','#fff','blank');
   await scene('large',278,384,[[17,12],[268,20],[264,367],[9,368]]);
   await scene('angled',278,384,[[39,8],[271,60],[208,359],[8,315]]);
   await scene('horizontal',384,216,[[137,19],[258,32],[240,195],[129,182]]);
   await scene('grain',278,384,q,'wood','#eee','noisy');
   await scene('grey noise',278,384,q,'#cdcdcd','#eee','noisy');
   await scene('cream with side lighting',278,384,q,'#edd7bd','#eee','cream');
   await scene('paper holding a card',278,384,q,'#404040','#eee','inset');
   await scene('printed border on grey desk',216,384,[[16,62],[200,62],[200,322],[16,322]],'#d7d7d7','#eeeeec','thin-margin');
   const positives=result.length;
   await scene('content only',278,384,q,'#fcfcfc','#fcfcfc');
   await scene('signature outside',278,384,q,'#dedede','#d7d7d7','outside');
   await scene('clipped',278,384,[[-25,32],[235,28],[240,355],[-21,345]]);
   await scene('thin',278,384,[[120,25],[175,25],[180,359],[113,359]]);
   await scene('partial',278,384,[[34,-29],[252,18],[229,365],[28,345]]);
   await scene('separate pages',384,278,[[129,27],[283,27],[283,246],[129,246]],'#363638','#f9f9f9','second');
   await scene('far apart',384,278,[[166,27],[320,27],[320,246],[166,246]],'#363638','#f9f9f9','second');
   await scene('grey inset with stamp',278,384,q,'#d8d8d8','#eaeaea','outside');
   worker.terminate();
   DocumentScan.release();
   return {scenes:result,positives};
 });
 const {scenes,positives}=result;
 for(const [i,{name,error,saved,whole}] of scenes.entries()){
   if(i<positives){
     assert(error!==null && error<4,name+" corner error "+error);
     assert(saved<4,name+" saved corner error "+saved);
   }else{
     assert.equal(error,null,"misleading outline on "+name);
     assert(whole,"unsafe automatic crop on "+name);
   }
 }
 const max=Math.max(...scenes.slice(0,positives).map(s=>s.error));
 console.log("PASS "+positives+" sheets (max corner error "+max.toFixed(2)+" px), "+(scenes.length-positives)+" unsafe outlines rejected");
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
