// Real pointer events against an isolated contract. No archive writes or external accounts.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium, devices } = require("playwright");
const serve = require("./server.cjs");

(async () => {
  const server = await serve(process.env.CONTRACT_TEST_BUILD || path.resolve(__dirname, "../dist"));
  const browser = await chromium.launch({ channel: process.env.TEST_BROWSER_CHANNEL || "msedge" });
  try {
    for (const [name, device] of [
      ["desktop", { viewport: { width: 1440, height: 920 } }],
      ["phone", devices["iPhone 13"]],
      ["tablet", devices["iPad (gen 7) landscape"]],
    ]) {
      assert(device, name);
      const page = await browser.newPage(device);
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      page.setDefaultTimeout(12000);
      await page.goto(server.url);
      await page.waitForFunction(() => typeof startReady !== "undefined" && startReady);
      await page.evaluate(async () => {
        if ($("setupDialog").open) $("setupDialog").close();
        await Services.createContract();
        await document.fonts.ready;
      });
      const field = key => page.locator('#contractPaper [data-key="' + key + '"]');
      const data = key => page.evaluate(k => SalesForms.value(d, k), key);
      const tap = async (el, x = 7) => {
        // On tablets blur restores the fitted paper on the next frame. Measure
        // the target after that resize, not at the previous keyboard zoom.
        if (name === "tablet") await settled();
        const position = { x, y: Math.floor((await el.boundingBox()).height / 2) };
        if (device.hasTouch) await el.tap({ position });
        else await el.click({ position });
      };
      const enter = async (key, value) => {
        await field(key).fill(value);
        await field(key).blur();
      };
      const selection = el => el.evaluate(n => [n.selectionStart, n.selectionEnd]);
      const settled = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      for(const [key,limit] of Object.entries({buyer:120,vin:40,plate:40,notes:330,total:24,"extras.0.amount":24})){
        const el=field(key);
        assert.equal(await el.evaluate(n=>n.maxLength),limit,key);
        const prevented=await el.evaluate(n=>{
          const data=new DataTransfer();
          data.setData("text/plain","١".repeat(100000));
          return !n.dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:data}));
        });
        assert(prevented,key+" oversized paste");
      }
      const amountField=field("total");
      await enter("total","٩٩٩٬٩٩٩٬٩٩٩٬٩٩٩");
      assert.equal(await data("total"),"999999999999");
      await amountField.focus();
      await page.keyboard.press("End");
      await page.keyboard.insertText("1");
      await amountField.blur();
      assert.equal(await data("total"),"999999999999");
      assert.equal(await field("buyer").evaluate(input=>{
        const old="ن".repeat(145);
        input.value=old;
        EntryLimits.apply(input,"buyer");
        const untouched=input.value===old;
        input.value="";
        return untouched;
      }),true);
      console.log("PASS oversized paste rejection, 12-digit amounts, intact legacy text on "+name);
      for (const [key, digits] of Object.entries({
        total: "500", formFees: "120000", deposit: "500", "extras.0.amount": "500000",
        payment: "500000", count: "4", mileage: "12000", model: "202", buyerPhone: "0770", guarantorId: "0013",
      })) {
        await enter(key, digits);
        const el = field(key);
        await tap(el);
        assert.deepEqual(await selection(el), [digits.length, digits.length], name + " " + key);
        await page.keyboard.insertText("0");
        assert.equal(await el.inputValue(), digits + "0", name + " " + key);
        await el.blur();
        assert.equal(await data(key), digits + "0", name + " " + key + " committed");
      }
      console.log("PASS first tap appends on " + name + " without losing ID and phone zeros");

      const total = field("total");
      await enter("total", "١٬٢٣٤٬٥٦٧");
      assert.equal(await total.inputValue(), "1,234,567");
      await tap(total);
      assert.equal(await total.inputValue(), "1234567");
      await page.keyboard.press("Home");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.insertText("8");
      assert.equal(await total.inputValue(), "18234567");
      await page.keyboard.press("End");
      await page.keyboard.press("Backspace");
      assert.equal(await total.inputValue(), "1823456");
      await page.keyboard.press("Control+a");
      await page.keyboard.insertText("۵۰۰۰۰۰");
      await total.blur();
      assert.equal(await total.inputValue(), "500,000");
      assert.equal(await data("total"), "500000");
      await enter("total", "650000");
      assert.equal(await data("total"), "650000");
      await tap(total);
      await total.blur();
      assert.equal(await total.inputValue(), "650,000");
      if (!device.hasTouch) {
        await tap(total);
        await tap(total, 14);
        assert.deepEqual(await selection(total), [0, 0], "second click positions the caret");
        await total.blur();
        const r = await total.boundingBox(), y = r.y + r.height / 2;
        await page.mouse.move(r.x + 9, y);
        await page.mouse.down();
        await page.mouse.move(r.x + r.width - 9, y, { steps: 8 });
        await page.mouse.up();
        assert.deepEqual(await selection(total), [0, 6], "drag to select on first press");
        await page.keyboard.insertText("75");
        await total.blur();
        assert.equal(await data("total"), "75");
      }
      console.log("PASS digit navigation, replacement and visual separators on " + name);

      await field("contractType").selectOption("cash");
      await field("cashReceived").waitFor();
      await enter("total", "10000");
      for (const received of ["10000", "5000"]) {
        const next = field("formFees");
        const original = await next.elementHandle();
        await field("cashReceived").fill(received);
        await next.focus();
        await settled();
        assert(await next.evaluate((el, old) => el === old && el === document.activeElement, original),
          "balance changed while moving to fees");
        assert.equal(await field("cashTransferLetter").count(), received === "5000" ? 1 : 0);
        assert.equal(await field("cashTransferNote").count(), received === "10000" ? 1 : 0);
        await page.keyboard.press("End");
        await page.keyboard.insertText("1");
        await next.blur();
        assert.equal(await field("cashReceived").inputValue(), received === "10000" ? "10,000" : "5,000");
        await original.dispose();
      }
      await enter("model", "2024");
      await field("plate").fill("22 A1234");
      await field("mileage").focus();
      await settled();
      assert.equal(await field("companyId").inputValue(), "bakheet");
      assert(await field("mileage").evaluate(el => el === document.activeElement));
      await field("plate").fill("11 A1234");
      await field("mileage").focus();
      await settled();
      assert.equal(await field("companyId").inputValue(), "imad");
      assert(await field("mileage").evaluate(el => el === document.activeElement));
      if (name === "desktop") {
        const transfer = page.locator('#pageRail [data-page="0"] input');
        for (const [type, received, copies] of [["cash", "cashReceived", 2], ["exchange", "deposit", 1]]) {
          if (type === "exchange") await field("contractType").selectOption(type);
          await enter("total", "10000");
          await enter(received, "5000");
          await settled();
          assert.equal(await transfer.count(), 0, "partial payment still requires opting in");
          await enter(received, "10000");
          await transfer.waitFor();
          assert(await transfer.isChecked() && await transfer.isEnabled(), type + " default is checked and optional");
          const output = () => page.evaluate(() => {
            const pages = $("pages").querySelectorAll(".paper[data-page]");
            const count = sheets => Array.from(sheets).filter(s => s.dataset.page === "0").length;
            const snapshot = Services.issueSnapshot(true);
            return [
              ...["simplex", "duplex"].map(mode => count(PrintPlan.arrange(pages, d, false, mode))),
              snapshot.ownershipPages.filter(p => p.id === 0).length,
              count(ArchiveOutput.papers({kind:"printed", data:snapshot.data, config:snapshot.settings}, false).children),
              DocumentQR.selected().some(el => el.dataset.qrPage === "0"),
              Schedule.enabled(0),
              TransferLetter.applies(normalizeData(JSON.parse(ContractFiles.pack(d)).data)),
            ];
          });
          const included = [copies, copies, 1, 1, true, true, true];
          assert.deepEqual(await output(), included);
          await transfer.uncheck();
          await enter("formFees", "100");
          await settled();
          assert.equal(await transfer.isChecked(), false);
          assert.deepEqual(await output(), [0, 0, 0, 0, false, false, false]);
          await transfer.check();
          assert.deepEqual(await output(), included);
          await transfer.uncheck();
          await enter(received, "5000");
          await settled();
          assert.equal(await transfer.count(), 0);
          await enter(received, "10000");
          await transfer.waitFor();
          assert(await transfer.isChecked(), "a new full payment restores the default");
          console.log("PASS optional paid transfer, copies, archive, QR and JSON on " + type);
        }
      }
      assert.deepEqual(errors, []);
      console.log("PASS uninterrupted entry through transfer and company changes on " + name);
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
