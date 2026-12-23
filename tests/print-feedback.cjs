const assert = require("node:assert/strict");
const path = require("node:path");
const {chromium} = require("playwright");
const serve = require("./server.cjs");

(async () => {
  const server = await serve(process.env.CONTRACT_TEST_BUILD || path.resolve(__dirname, "../dist"), {staticHost:true});
  const browser = await chromium.launch(process.env.TEST_BROWSER_CHANNEL ? {channel:process.env.TEST_BROWSER_CHANNEL} : {});
  try {
    const page = await browser.newPage();
    // A returning employee sees progress while the saved session is checked.
    // Hold the assets to print that state without authenticating.
    await page.addInitScript(()=>sessionStorage.setItem("contract-auth","{}"));
    let release;
    const held=new Promise(resolve=>{release=resolve;});
    await page.route("**/assets/js/**", async route=>{await held;await route.abort();});
    await page.goto(server.url,{waitUntil:"commit"});
    const startup = page.locator("#startupThread .boot-mark");
    await startup.waitFor({state:"visible"});
    assert.equal(await startup.locator("img,image").count(),0);
    for(const reducedMotion of ["no-preference","reduce"]){
      await page.emulateMedia({reducedMotion});
      const first=startup.locator("path").first();
      const playing=await first.evaluate(async el=>{
        const [animation]=el.getAnimations();
        if(!animation)return false;
        await animation.ready;
        const before=animation.currentTime;
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        return animation.playState==="running"&&animation.currentTime>before;
      });
      assert(playing,"startup stopped with "+reducedMotion);
    }
    await page.emulateMedia({media:"print"});
    assert(await startup.isHidden(), "startup logo appeared in print");
    release();
    await page.waitForLoadState();
    await page.emulateMedia({media:"screen"});
    assert(await page.locator("#startupThread").getByRole("button",{name:"إعادة المحاولة"}).isVisible());
    await page.emulateMedia({media:"print"});
    assert(await page.locator("#startupThread").isHidden(),"startup retry leaked into print");

    await page.evaluate(() => {
      delete document.documentElement.dataset.starting;
      document.body.inert = false;
      document.body.classList.remove("home-mode");
      // A contract face, an intentional blank reverse, and a letter.
      document.querySelector("#pages").replaceChildren(...["Contract face", "", "Letter"].map((title, i) => {
        const paper = document.createElement("article");
        paper.className = i === 1 ? "paper print-blank" : "paper scene-page";
        paper.textContent = title;
        return paper;
      }));
    });
    const print = () => page.pdf({preferCSSPageSize:true, printBackground:true, displayHeaderFooter:false});
    const idle = await print();
    await page.emulateMedia({media:"screen"});
    await page.evaluate(() => {
      document.documentElement.dataset.working = "";
      const notice = document.createElement("div");
      notice.className = "loading-state";
      notice.append(document.querySelector("#taskProgress .wait-dots").cloneNode(true), "Preparing pages");
      document.querySelector("#canvas").prepend(notice);
    });
    assert(await page.locator("#taskProgress .wait-dots").isVisible());
    assert(await page.locator("#canvas > .loading-state").isVisible());
    await page.emulateMedia({media:"print"});
    assert(await page.locator("#taskProgress").isHidden());
    assert(await page.locator("#canvas > .loading-state").isHidden());
    const busy = await print();

    const snapshots = await page.evaluate(async files => {
      const reader = await import("./assets/vendor/pdfjs-4.10.38.mjs");
      reader.GlobalWorkerOptions.workerSrc = "./assets/vendor/pdfjs-worker-4.10.38.mjs";
      const results = [];
      for (const bytes of files) {
        const pdf = await reader.getDocument({data:Uint8Array.from(bytes), isEvalSupported:false}).promise;
        const sheets = [];
        for (let n = 1; n <= pdf.numPages; n++) {
          const sheet = await pdf.getPage(n), viewport = sheet.getViewport({scale:0.75});
          const canvas = document.createElement("canvas");
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          const ctx = canvas.getContext("2d");
          await sheet.render({canvasContext:ctx, viewport}).promise;
          const pixels = ctx.getImageData(0,0,canvas.width,canvas.height).data;
          sheets.push({text:(await sheet.getTextContent()).items.map(item => item.str).join("").trim(),
            hash:Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",pixels)))});
        }
        results.push(sheets);
        await pdf.destroy();
      }
      return results;
    }, [Array.from(idle), Array.from(busy)]);
    assert.deepEqual(snapshots[0].map(sheet => sheet.text), ["Contract face", "", "Letter"]);
    assert.deepEqual(snapshots[1], snapshots[0], "activity changed the printed pages");
    await page.emulateMedia({media:"screen"});
    assert(await page.locator("#taskProgress").isVisible());
    console.log("PASS startup and busy indicators are screen-only; all three PDF pages match idle output pixel for pixel");
  } finally {
    await browser.close();
    await server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
