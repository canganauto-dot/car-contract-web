// Non-portrait cameras must preserve the entire indicated region on either sensor orientation.
const assert=require("node:assert/strict"),path=require("node:path");
const {chromium,firefox}=require("playwright");
(async()=>{
  const browser=await (process.env.TEST_FIREFOX?firefox:chromium).launch();
  try{
    const page=await browser.newPage();
    await page.addScriptTag({path:path.join(__dirname,"../camera-view.js")});
    const results=await page.evaluate(()=>{
      const video=document.createElement("canvas"),g=video.getContext("2d");
      video.readyState=4;
      const camera=Object.assign(Object.create(CaptureView.prototype),{
        video,frame:document.createElement("div"),dialog:{dataset:{cameraState:"live"}},shutter:{disabled:false}
      });
      const checks=[];
      for(const [width,height] of [[1280,720],[3840,2160],[1440,3200],[2160,3840]]){
        video.width=video.videoWidth=width;video.height=video.videoHeight=height;
        for(const [ratio,maxWidth,maxHeight] of [[210/297,2340,2340],[85.6/53.98,1600,1400],[1,1600,1400]]){
          camera.setRatio(ratio);
          const w=Math.min(width,height*ratio),h=w/ratio,left=(width-w)/2,top=(height-h)/2;
          for(const margin of [.04,.21]){
            g.fillStyle="#f00";g.fillRect(0,0,width,height);
            g.fillStyle="#0f0";g.fillRect(left,top,w,h);
            g.fillStyle="white";g.fillRect(left+w*margin,top+h*margin,w*(1-2*margin),h*(1-2*margin));
            g.strokeStyle="#111";g.lineWidth=w*.02;
            g.strokeRect(left+w*.3,top+h*.3,w*.4,h*.4);
            const shot=camera.capture(maxWidth,maxHeight);
            const ctx=shot.getContext("2d");
            const corners=[[.02,.02],[.98,.02],[.98,.98],[.02,.98]].map(([x,y])=>
              Array.from(ctx.getImageData(x*shot.width,y*shot.height,1,1).data));
            checks.push({width:shot.width,height:shot.height,ratio,maxWidth,maxHeight,corners});
            shot.width=shot.height=0;
          }
        }
      }
      return checks;
    });
    for(const {width,height,ratio,maxWidth,maxHeight,corners} of results){
      assert(width<=maxWidth&&height<=maxHeight&&Math.abs(width/height-ratio)<.002);
      for(const p of corners)assert.deepEqual(p,[0,255,0,255],"every corner inside the preview must survive");
    }
    console.log("PASS fixed preview and unchanged margins across "+results.length+" frames");
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
