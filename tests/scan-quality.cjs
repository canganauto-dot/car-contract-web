// End-to-end checks on decoded JPEGs, using identical, reproducible paper and lighting fixtures.
const assert=require("node:assert/strict"),path=require("node:path");
const {chromium,firefox}=require("playwright");
(async()=>{
  const browser=await (process.env.TEST_FIREFOX?firefox:chromium).launch();
  try{
    const page=await browser.newPage();
    await page.addScriptTag({path:path.join(__dirname,"../document-scan.js")});
    const result=await page.evaluate(async()=>{
      const sheet=document.createElement("canvas"),w=sheet.width=1240,h=sheet.height=1754;
      const ctx=sheet.getContext("2d",{alpha:false,willReadFrequently:true});
      let starts=0,stops=0;
      const NativeWorker=window.Worker;
      window.Worker=class extends NativeWorker {
        constructor(...args){super(...args);starts++;}
        terminate(){stops++;super.terminate();}
      };
      async function scan(){
        const blob=await DocumentScan.process(sheet,new AbortController().signal),im=await createImageBitmap(blob);
        const c=document.createElement("canvas");c.width=im.width;c.height=im.height;
        const g=c.getContext("2d");g.drawImage(im,0,0);im.close();
        return {bytes:blob.size,width:c.width,height:c.height,p:g.getImageData(0,0,c.width,c.height).data};
      }
      const pages=[];
      for(const desk of ["#34383a","#e6d5b9","#bfdfeb","#c8e2c8","#dedede","#d4d4d4","#d0d0d0"]){
        const background=ctx.createLinearGradient(0,0,0,h);
        background.addColorStop(0,desk==="#e6d5b9"?"#cebdA1":desk==="#bfdfeb"?"#a9c9d5":desk);
        background.addColorStop(1,desk==="#e6d5b9"?"#feedd1":desk==="#bfdfeb"?"#d3f3ff":desk);
        ctx.fillStyle=background;ctx.fillRect(0,0,w,h);
        ctx.save();ctx.translate(w/2,h/2);ctx.rotate(.075);
        const paper=ctx.createLinearGradient(-475,0,475,0);
        const shaded=desk==="#e6d5b9"||desk==="#bfdfeb";
        paper.addColorStop(0,shaded?"#bdbdbd":"#d7d7d7");
        paper.addColorStop(1,shaded?"#ededed":"#d7d7d7");
        ctx.fillStyle=paper;ctx.fillRect(-475,-672,950,1344);
        ctx.fillStyle="#303030";ctx.font="20px sans-serif";
        for(let y=-500;y<530;y+=55)ctx.fillText("عقد بيع سيارة    ABC12345    12,800,000", -320,y);
        ctx.fillStyle="#bf1259";
        for(const x of [-458,458])for(const y of [-655,655])ctx.fillRect(x-8,y-8,16,16);
        ctx.restore();
        const photo=ctx.getImageData(0,0,w,h);
        let seed=521;
        for(let i=0;i<photo.data.length;i+=4){
          const grain=((seed=seed*16807%2147483647)/2147483647-.5)*6;
          for(let j=i;j<i+3;j++)photo.data[j]+=grain;
        }
        ctx.putImageData(photo,0,0);
        const {width,height,p,bytes}=await scan();
        const marks=[0,0,0,0];
        for(let y=0;y<height;y++)for(let x=0;x<width;x++){
          const i=(y*width+x)*4;
          if(p[i]-p[i+1]>75 && Math.min(x,width-1-x)<32 && Math.min(y,height-1-y)<32)
            marks[+(x>width/2)+2*(y>height/2)]++;
        }
        pages.push({desk,width,height,marks,bytes});
      }
      // A tinted inset resembles the pale-desk case but the outer margin
      // contains a small blue mark that must never be discarded.
      ctx.fillStyle="#dedede";ctx.fillRect(0,0,w,h);
      ctx.fillStyle="#d7d7d7";ctx.fillRect(145,205,950,1344);
      ctx.fillStyle="#2842cb";ctx.fillRect(62,1590,28,18);
      const full=await scan();
      let blue=0;
      for(let y=1560;y<1640;y++)for(let x=30;x<120;x++){
        const i=(y*full.width+x)*4;
        if(full.p[i+2]-full.p[i]>60)blue++;
      }
      const quality=[];
      for(const noise of [0,8]){
        let seed=44;
        const img=ctx.createImageData(w,h);
        for(let i=0;i<img.data.length;i+=4){
          const v=224+(seed=seed*16807%2147483647)/2147483647*noise-noise/2;
          img.data[i]=img.data[i+1]=img.data[i+2]=v;img.data[i+3]=255;
        }
        ctx.putImageData(img,0,0);
        ctx.fillStyle="#2d2d2d";ctx.font="19px sans-serif";
        for(let y=60;y<1200;y+=38)ctx.fillText("عقد بيع تجريبي   الاسم   19/05/2026   12345678    123456789",120,y);
        ctx.fillStyle="#cfcfcf";
        for(let i=0;i<8;i++)ctx.fillRect(120,1250+i*24,1000,1);
        ctx.fillStyle="#c8c8c8";ctx.font="17px sans-serif";
        ctx.fillText("الاسم والتوقيع 123456789",160,1490);
        const {width,height,p,bytes}=await scan();
        let contrast=0,visible=0,specks=0;
        for(let j=0;j<8;j++)for(let x=160;x<1080;x++){
          let darkest=255;
          for(let y=1247+j*24;y<=1252+j*24;y++)darkest=Math.min(darkest,p[(y*width+x)*4]);
          contrast+=255-darkest;
        }
        for(let y=1460;y<1510;y++)for(let x=120;x<540;x++)if(p[(y*width+x)*4]<230)visible++;
        for(let y=1550;y<1710;y++)for(let x=120;x<1120;x++)if(p[(y*width+x)*4]<230)specks++;
        quality.push({noise,bytes,width,height,contrast:contrast/(920*8),visible,specks});
      }
      DocumentScan.release();
      window.Worker=NativeWorker;
      return {pages,quality,blue,starts,stops};
    });
    console.log(JSON.stringify(result));
    assert.equal(result.starts,1,"reuse one scan worker for successive pages");
    assert.equal(result.stops,1,"release the idle worker on close");
    for(const {desk,width,height,marks} of result.pages){
      assert(Math.abs(width-950)<=4 && Math.abs(height-1344)<=5,desk+" incorrect outline");
      assert(marks.every(n=>n>160),desk+" clipped corner");
    }
    assert(result.blue>300,"preserve ink outside an uncertain crop");
    for(const {contrast,visible,specks,bytes} of result.quality){
      assert(contrast>24 && visible>200,"faint rules and small text must survive JPEG");
      assert(specks<10,"do not darken random grain");
      assert(bytes<135000,"keep signed pages compact");
    }
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
