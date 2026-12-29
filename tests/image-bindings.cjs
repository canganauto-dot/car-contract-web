const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const serve = require("./server.cjs");

(async () => {
  const web = await serve(process.env.CONTRACT_TEST_BUILD || path.resolve(__dirname, "../dist"), {sampleFaces:true});
  let browser;
  try {
    browser = await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL || "msedge"});
    const page = await browser.newPage({serviceWorkers:"block"}), errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => route.request().url().startsWith(web.url) ? route.continue() : route.abort());
    await page.goto(web.url);
    await page.waitForFunction(() => typeof startReady !== "undefined" && startReady);
    const stationery=await page.evaluate(async()=>{
      const original="assets/media/77960582daa277edef75b19784b6bbbc182389cec7faa04a8fc1ea886e7c550b.png";
      const source=(id,background)=>Images.companySource({id,background},"letterhead");
      const corrected=source("bakheet_auto",original);
      const image=new Image();
      image.src=WebResources.image(corrected);
      await image.decode();
      return [corrected!==original,image.naturalWidth,image.naturalHeight,
        source("bakheet",original)===original,source("imad",original)===original,
        source("bakheet_auto","custom.png"),source("bakheet_auto","")];
    });
    assert.deepEqual(stationery,[true,1418,2005,true,true,"custom.png",""]);
    const proofs=await page.evaluate(async()=>{
      const stock=cfg.companies.filter(c=>["bakheet","imad"].includes(c.id));
      const results={};
      for(const c of stock){
        const logo=Images.companySource(c,"headerLogo"),paper=Images.companySource(c,"letterhead");
        const size=async src=>{
          const i=new Image();i.src=WebResources.image(src);await i.decode();
          return [i.naturalWidth,i.naturalHeight];
        };
        results[c.id]=[logo!==c.imageValues.headerLogo,paper!==c.background,
          await size(logo),await size(paper),BranchBrands.logo(logo)===logo];
      }
      return results;
    });
    assert.deepEqual(proofs,{bakheet:[true,true,[407,90],[1418,2005],true],
      imad:[true,true,[436,357],[2592,3558],true]});
    await page.evaluate(async () => {
      if ($("setupDialog").open) $("setupDialog").close();
      cfg.fixed.branch = "الدورة";
      cfg.fixed.organizer = "اختبار";
      await Services.createContract();
      cfg.requiredFields = [];
      Feedback.ask = async () => true;
      Feedback.error = Feedback.notice = ContractFiles.outputError = async error => { throw Error(error.message || error); };
      const car = cfg.cars.find(c => c.brand === "deepal");
      Object.assign(d, {vin:"TEST0000123456789", buyer:"اختبار", total:"1000000", deposit:"200000",
        payment:"100000", count:"8", warrantyYears:"5", car:car.name, brand:"auto", pages:[1,2,4,5,-1]});
      await Services.selectCompany("bakheet");

      // Distinct solid PNGs also let us check the print driver's white-backed logos.
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 16;
      const ctx = canvas.getContext("2d", {willReadFrequently:true});
      function png(color) {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 16, 16);
        return canvas.toDataURL();
      }
      const letter = png("red"), logo = png("blue"), receipt = png("aqua"),
        maintenance = png("lime"), override = png("yellow"), other = png("purple");
      function select(id, value) {
        $(id).value = value;
        if ($(id).value !== value) throw Error("Missing option " + id + " " + value);
        $(id).dispatchEvent(new Event("change", {bubbles:true}));
      }
      function card(slot) {
        const company = ["headerLogo","letterhead"].includes(slot);
        const slots = company ? cfg.companyImageSlots : cfg.vehicleImageSlots;
        const label = slots.find(s => s.id === slot).label;
        const panel = $(company ? "companyImageValues" : "vehicleImageValues");
        return [...panel.children].find(item => item.querySelector("strong")?.textContent === label);
      }
      async function upload(slot, src) {
        const file = card(slot).querySelector('input[type="file"]'), data = new DataTransfer();
        const bytes = Uint8Array.from(atob(src.split(",")[1]), ch => ch.charCodeAt(0));
        data.items.add(new File([bytes], slot + ".png", {type:"image/png"}));
        file.files = data.files;
        await file.onchange();
      }
      function remove(slot, action = "إزالة") {
        return [...card(slot).querySelectorAll("button")].find(b => b.textContent === action).onclick();
      }
      function node(page, slot) {
        const item = App.current(page).nodes.find(n => n.type === "image" &&
          (n.slot === slot || n.binding === (slot === "letterhead" ? "company" : slot)));
        if (!item) throw Error("Missing fixture " + page + " " + slot);
        return item.id;
      }
      function check(page, slot, expected, root = $("pages")) {
        const papers = root.querySelectorAll('.paper[data-page="' + page + '"]');
        if (!papers.length) throw Error("Missing page " + page);
        for (const paper of papers) {
          const image = paper.querySelector('[data-node="' + node(page, slot) + '"] img');
          if ((image?.src || "") !== expected) throw Error("Wrong " + slot + " on page " + page);
        }
      }
      function companyImages(background, header) {
        check(4, "letterhead", background);
        check(-1, "letterhead", background);
        check(1, "headerLogo", header);
        const [sheet] = FormPaper.layout({data:d,branch:cfg.fixed.branch});
        const cover = FormPaper.screen(sheet, true).querySelector("[data-print-logo]");
        if ((cover?.getAttribute("href") || "") !== header) throw Error("Wrong form cover logo");
      }
      function vehicleImages(warranty, service) {
        check(2, "receipt", warranty);
        check(5, "maintenance", service);
      }

      Workspace.open("company");
      await upload("letterhead", letter);
      await upload("headerLogo", logo);
      companyImages(letter, logo);
      select("settingsCompany", "imad");
      await upload("letterhead", other);
      await upload("headerLogo", other);
      companyImages(letter, logo);
      await Services.selectCompany("imad");
      companyImages(other, other);
      await remove("letterhead");
      await remove("headerLogo");
      companyImages("", "");
      $("closeSettings").click();
      await Services.selectCompany("bakheet");
      companyImages(letter, logo);

      Workspace.open("vehicle");
      select("vehicleImageTarget", "changan");
      await upload("receipt", other);
      await upload("maintenance", other);
      select("vehicleImageTarget", "deepal");
      await upload("receipt", receipt);
      await upload("maintenance", maintenance);
      vehicleImages(receipt, maintenance);
      select("vehicleImageTarget", "car:" + car.id);
      await upload("receipt", override);
      vehicleImages(override, maintenance);
      select("brand", "changan");
      select("car", cfg.cars.find(c => c.brand === "changan").name);
      flushInputPreview();
      vehicleImages(other, other);
      select("car", car.name);
      flushInputPreview();
      vehicleImages(override, maintenance);
      $("closeSettings").click();

      // Resolve linked images in the actual page renderer for every bundled
      // document. A fixed image or customer portrait must remain independent.
      const report=Feedback.error;
      let invalid;
      Feedback.error=e=>{invalid=e;};
      try{
        const ok=await Images.setCompany("bakheet","headerLogo",new File(["broken"],"bad.png",{type:"image/png"}));
        if(ok||!invalid||Images.pending)throw Error("Invalid upload was accepted or left pending");
        companyImages(letter,logo);
      }finally{Feedback.error=report;}
      const active=d, counts={contracts:0,books:0,images:0};
      try {
        for(const [scope] of SheetLibrary.catalog()){
          const [group,key]=scope.split(":");
          if(group==="contract"&&!["installment","exchange","cash","external"].includes(key))continue;
          d={...clone(active),templateId:"",contractType:group==="book"?"installment":key,
            standaloneBook:group==="book"?key:"",externalBuyerCompany:"bakheet",externalSellerCompany:""};
          const {papers,displayPages}=App.documentPages(ContractTemplates.scoped(cfg.design),false);
          counts[group==="book"?"books":"contracts"]++;
          for(const sheet of displayPages){
            const root=papers.querySelector('.paper[data-page="'+sheet.id+'"]');
            if(!root)continue;
            for(const n of sheet.nodes){
              const slot=n.binding==="company"?"letterhead":n.binding==="vehicleSlot"||n.binding==="companySlot"?n.slot:n.binding;
              const expected=({letterhead:letter,headerLogo:logo,receipt:override,maintenance})[slot];
              if(n.type!=="image"||!expected)continue;
              const box=root.querySelector('[data-node="'+CSS.escape(n.id)+'"]');
              if(!box)continue;
              if(box.querySelector("img")?.src!==expected)throw Error(scope+" page "+sheet.id+" "+slot);
              counts.images++;
            }
          }
        }
      }finally{d=active;render();}
      if(counts.contracts!==4||!counts.books||counts.images<10)throw Error(JSON.stringify(counts));
      window.imageCounts=counts;
      const archived={kind:"printed",config:clone(cfg),data:clone(d)};
      delete archived.config.deletedCompanyImageSlots;
      delete archived.config.vehicleImageModels;
      let printed;
      window.print = () => {
        window.dispatchEvent(new Event("beforeprint"));
        printed = $("pages").cloneNode(true);
        window.dispatchEvent(new Event("afterprint"));
      };
      await prepareDocumentOutput(false);
      await Services.printPending;
      if (!printed) throw Error("Print preview was not prepared");
      check(4, "letterhead", letter, printed);
      check(-1, "letterhead", letter, printed);
      check(2, "receipt", override, printed);
      check(5, "maintenance", maintenance, printed);
      const logos = printed.querySelectorAll("[data-print-logo]");
      // The sales form prints separately. Each contract original has one logo.
      if (logos.length !== 2 || [...logos].some(el=>el.closest(".paper")?.dataset.page!=="1"))
        throw Error("Expected one logo on each of the two contract originals");
      for(const face of printed.querySelectorAll('.paper[data-page="1"]'))
        if(face.querySelectorAll("[data-print-logo]").length!==1)throw Error("Missing or duplicate contract logo");
      for (const el of logos) {
        const image = new Image();
        image.src = el.src || el.getAttribute("href");
        await image.decode();
        ctx.drawImage(image, 0, 0, 16, 16);
        if (ctx.getImageData(8, 8, 1, 1).data.join() !== "0,0,255,255")
          throw Error("Print retained an old logo");
      }
      companyImages(letter, logo);
      vehicleImages(override, maintenance);

      // Leave the selectors on unrelated records before using the editor command.
      await App.enter();
      // Reuse the same slots on another sheet through the image picker.
      App.page = 4;
      App.action("image");
      select("existingImageSlot", "headerLogo");
      await $("insertCompanyImage").onclick();
      App.action("image");
      select("existingVehicleSlot", "receipt");
      await $("insertVehicleImage").onclick();
      check(4, "headerLogo", logo);
      check(4, "receipt", override);
      function replace(page, slot, target, expected) {
        App.page = page;
        App.selection = new Set([node(page, slot)]);
        App.action("replaceImage");
        if ($("settingsDrawer").hidden || !$(target).getClientRects().length || $(target).value !== expected)
          throw Error("replaceImage opened " + $(target).value + " instead of " + expected + " for " + slot);
      }
      select("settingsCompany", "imad");
      replace(1, "headerLogo", "settingsCompany", "bakheet");
      if (card("headerLogo").querySelector("img").src !== logo) throw Error("Wrong logo settings");
      await upload("headerLogo", override);
      companyImages(letter, override);
      check(4, "headerLogo", override);
      await remove("headerLogo", "حذف خانة الصورة");
      companyImages(letter, "");
      check(4, "headerLogo", "");
      $("closeSettings").click();
      select("vehicleImageTarget", "changan");
      replace(2, "receipt", "vehicleImageTarget", "car:" + car.id);
      await remove("receipt");
      vehicleImages("", maintenance);
      check(4, "receipt", "");
      await remove("receipt", "صورة العلامة");
      vehicleImages(receipt, maintenance);
      check(4, "receipt", receipt);
      $("closeSettings").click();
      d.car = "";
      d.brand = "deepal";
      render();
      replace(5, "maintenance", "vehicleImageTarget", "deepal");
      await upload("receipt", other);
      vehicleImages(other, maintenance);
      d.car = car.name;
      render();
      vehicleImages(other, maintenance);
      const old=await ArchiveOutput.readyPapers(archived,false);
      check(1,"headerLogo",logo,old);
      check(2,"receipt",override,old);
      check(5,"maintenance",maintenance,old);
      const cover=ArchiveOutput.formPages(archived).querySelector("[data-print-logo]");
      if(cover?.getAttribute("href")!==logo)throw Error("Archive cover inherited the live logo deletion");
      vehicleImages(other,maintenance);
    });
    assert.deepEqual(errors, []);
    console.log("PASS company and vehicle images across settings, preview, print and editor replacement",await page.evaluate(()=>window.imageCounts));
  } finally {
    try { await browser?.close(); } finally { web.close(); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
