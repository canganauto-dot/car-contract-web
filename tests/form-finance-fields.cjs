const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium, devices } = require("playwright");
const serve = require("./server.cjs");

(async () => {
  const server = await serve(process.env.CONTRACT_TEST_BUILD || path.resolve(__dirname, "../dist"));
  const browser = await chromium.launch({ channel: process.env.TEST_BROWSER_CHANNEL || "msedge" });
  try {
    for (const device of [{ viewport: { width: 1400, height: 900 } }, devices["iPhone 13"]]) {
      const page = await browser.newPage(device);
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      const paper = page.locator("#contractPaper");
      const field = key => paper.locator('[data-key="' + key + '"]');
      const date = key => field(key).locator("xpath=ancestor::*[@role='group']");
      const part = (group, name) => group.locator('[data-date-part="' + name + '"]');
      const setDate = async (key, value) => {
        await field(key).fill(value);
        await part(date(key), "yyyy").press("Tab");
      };
      const fill = async (key, value) => {
        await field(key).fill(value);
        await field(key).press("Tab");
      };
      await page.goto(server.url);
      await page.waitForFunction(() => startReady);
      if (await page.locator("#setupDialog").isVisible()) {
        await page.locator("#setupBranch").fill("الدورة");
        await page.locator("#setupOrganizer").fill("موظف تجريبي");
        await page.locator("#setupTitle").fill("العقود");
        await page.locator("#setupForm button").click();
      }
      await page.evaluate(() => Services.createContract());
      const defaults = await page.evaluate(() => ({
        issued: d.contractDate, first: d.firstDate, expectedFirst: addMonths(d.contractDate, 1),
        otherDates: [d.extras[0].date, d.cashPayments[0].date],
      }));
      assert.equal(defaults.first, defaults.expectedFirst);
      assert.deepEqual(defaults.otherDates, Array(2).fill(defaults.issued));
      const anchors=await page.evaluate(()=>{
        const original=d.contractDate,dates=[];
        for(const date of ["2027-01-31","2028-01-31","2028-12-15"]){
          Services.dateChanged(date);dates.push(d.firstDate);
        }
        const explicit={...d,contractDate:"2027-01-01",firstDate:"2028-03-18",firstAuto:false};
        Services.stamp(explicit);dates.push(explicit.firstDate);
        const automatic={...explicit,firstAuto:true,contractDate:"2024-01-01"};
        Services.stamp(automatic);dates.push(automatic.firstDate===addMonths(today(),1));
        Services.dateChanged(original);
        return dates;
      });
      assert.deepEqual(anchors,["2027-02-28","2028-02-29","2029-01-15","2028-03-18",true]);
      assert.equal(await page.evaluate(()=>normalizeData(JSON.parse(ContractFiles.pack(d)).data).firstAuto),true);
      await setDate("firstDate","18032028");
      assert.deepEqual(await page.evaluate(()=>{
        const manual=normalizeData(JSON.parse(ContractFiles.pack(d)).data);
        const original=d.contractDate;
        Services.dateChanged("2028-01-01");
        const result=[manual.firstAuto,d.firstDate];
        Services.dateChanged(original);
        const field=$("firstDate");field.value="";field.dispatchEvent(new Event("change"));
        return [...result,d.firstAuto,d.firstDate===addMonths(original,1)];
      }),[false,"2028-03-18",true,true]);
      for (const key of ["buyerIdDate", "guarantorIdDate", "extras.0.date", "firstDate"]) {
        assert.deepEqual(await date(key).locator("input[placeholder]").evaluateAll(parts =>
          parts.map(part => part.placeholder)), ["dd", "mm", "yyyy"]);
        assert(await date(key).evaluate(group => {
          const cell = group.parentElement.getBoundingClientRect();
          for(const part of group.querySelectorAll(".paper-date-part:has(button)")){
            const field=part.querySelector("input").getBoundingClientRect();
            const [up,down]=[...part.querySelectorAll("button")].map(button=>button.getBoundingClientRect());
            if(up.bottom>field.top+.5||down.top<field.bottom-.5)return false;
          }
          return [...group.querySelectorAll("input:not([type=date]),button")].every(input => {
            const rect = input.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && rect.left >= cell.left - 1 && rect.right <= cell.right + 1 &&
              rect.top >= cell.top - 1 && rect.bottom <= cell.bottom + 1;
          });
        }), key + " stays within its original form cell");
      }
      const setIssueDate = value => page.evaluate(value => {
        const input = document.getElementById("contractDate");
        input.value = value;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }, value);
      await setIssueDate("2027-01-31");
      assert.deepEqual(await date("firstDate").locator("input[placeholder]").evaluateAll(parts =>
        parts.map(input => input.value)), ["28", "02", "2027"]);
      await fill("extras.0.amount","500000");
      await setDate("extras.0.date","12052027");
      assert.equal(await field("depositDate").count(),0);
      await fill("formFees","525000");
      assert.equal(await field("agencyChoice").getAttribute("data-required"),"true");
      assert.equal(await field("agencyChoice").evaluate(el=>getComputedStyle(el).backgroundColor),"rgb(212, 244, 228)");
      await field("agencyChoice").selectOption("no");
      assert.equal(await field("agencyChoice").getAttribute("data-required"),"false");
      await field("agencyChoice").selectOption("");
      await fill("formFees","300000");
      assert.equal(await field("agencyChoice").getAttribute("data-required"),"false");
      await fill("vin","LS5A2DKE7TA969756");
      assert.equal(await field("model").inputValue(),"2026");
      await fill("vin","LS5A2");
      assert.equal(await field("model").inputValue(),"");
      await fill("vin","LS5A2DKE7TA969756");
      await fill("model","2025");
      assert.equal(await page.evaluate(()=>d.model),"2025");
      assert.deepEqual(await page.evaluate(()=>[d.firstAuto,d.firstDate,d.extras[0].date]),
        [true,"2027-02-28","2027-05-12"]);
      const restored=await page.evaluate(()=>{
        const saved={...d,manualContractDate:true,total:"4000000",deposit:"500000",count:"3",payment:"1000000",
          firstAuto:true,firstDate:"2027-06-12"};
        const draft=normalizeData(JSON.parse(ContractFiles.pack(saved)).data);
        const rows=Schedule.rows(draft).map(row=>[row.label,row.date]);
        const intro=kind=>{
          const papers=ArchiveOutput.papers({kind,data:saved},true,true);
          return normalizeDigits(papers.querySelector('[data-node="installmentIntro"]').textContent)
            .replace(/[\u200e\u200f\u2066-\u2069]/g,"");
        };
        const legacy={...saved};delete legacy.firstAuto;
        const stale={...saved,contractTime:timeNow()};
        Services.stamp(stale);
        return {first:draft.firstDate,auto:draft.firstAuto,rows,stamped:stale.firstDate,
          draft:intro("draft"),printed:intro("printed"),legacy:normalizeData(legacy).firstDate};
      });
      assert.equal(restored.first,"2027-02-28");
      assert.equal(restored.auto,true);
      assert.equal(restored.stamped,"2027-02-28");
      assert.deepEqual(restored.rows.filter(([label])=>label.startsWith("قسط ")),
        [["قسط 1","2027-02-28"],["قسط 2","2027-03-28"]]);
      assert.match(restored.draft,/28\/02\/2027/);
      assert.match(restored.printed,/12\/06\/2027/);
      assert.equal(restored.legacy,"2027-06-12");
      await page.evaluate(()=>{
        d.firstDate="2027-06-12";
        buildInputs();render();
        Services.refreshPrintClock();
      });
      assert.deepEqual(await date("firstDate").locator("input[placeholder]").evaluateAll(parts =>
        parts.map(input=>input.value)),["28","02","2027"]);
      // When a date is already present, automatically advancing after the
      // second digit must not skip the next field when the user types a slash.
      for (const [typed,expected] of [["03/05/2027","2027-05-03"],["29/02/2028","2028-02-29"],["1/1/28","2028-01-01"]]) {
        await field("firstDate").focus();
        await page.keyboard.type(typed);
        await page.keyboard.press("Tab");
        assert.equal(await page.evaluate(()=>d.firstDate),expected);
      }
      await setDate("firstDate","٢٠٢٧-١١-٢٧");
      assert.equal(await page.evaluate(()=>d.firstDate),"2027-11-27");
      await setDate("firstDate", "05/04/2027");
      await setDate("extras.0.date","20072027");
      await setIssueDate("2027-02-15");
      assert.deepEqual(await page.evaluate(() => [d.firstDate,normalizeData(JSON.parse(ContractFiles.pack(d)).data).firstDate]),
        ["2027-04-05","2027-04-05"]);
      const first = date("firstDate");
      for (const key of ["dd", "mm", "yyyy"]) await part(first, key).fill("");
      await part(first, "yyyy").press("Tab");
      assert.equal(await page.evaluate(() => d.firstDate), "2027-03-15");
      console.log("PASS installment start follows contract date only, including restored drafts, manual edits and frozen reprints");
      assert.equal(await page.evaluate(() =>
        normalizeData({ contractDate: "2028-01-31" }).firstDate), "2028-02-29");
      assert.equal(await page.evaluate(() => {
        const oldDraft = {contractDate:"2000-01-01", firstDate:"2000-02-01", firstAuto:true};
        Services.stamp(oldDraft);
        return oldDraft.firstDate;
      }), defaults.expectedFirst);
      const identity = date("buyerIdDate");
      await field("buyerIdDate").pressSequentially("٣١");
      assert(await part(identity, "mm").evaluate(input => document.activeElement === input));
      await part(identity, "mm").pressSequentially("01");
      await part(identity, "yyyy").fill("2024");
      await part(identity, "yyyy").press("Tab");
      assert.equal(await page.evaluate(() => d.buyerIdDate), "2024-01-31");
      await identity.getByRole("button", { name: "تاريخها · زيادة الشهر" }).click();
      assert.equal(await page.evaluate(() => d.buyerIdDate), "2024-02-29");
      await field("buyerIdDate").press("ArrowUp");
      assert.equal(await page.evaluate(() => d.buyerIdDate), "2024-03-01");
      await identity.getByRole("button", { name: "تاريخها · إنقاص اليوم" }).click();
      assert.equal(await page.evaluate(() => d.buyerIdDate), "2024-02-29");
      await setDate("guarantorIdDate", "010125");
      assert.equal(await page.evaluate(() => d.guarantorIdDate), "2025-01-01");
      await fill("total", "٩,٠٠٠,٠٠٠");
      await fill("deposit", "1.000.000");
      await fill("formFees", "525000");
      await fill("extras.0.amount", "500000");
      await fill("model", "2026");
      assert.equal(await field("total").inputValue(), "9,000,000");
      assert.equal(await field("formFees").inputValue(), "525,000");
      assert.equal(await field("model").inputValue(), "2026");
      await field("phaseEnabled").check();
      await field("phasePayment").waitFor();
      assert.equal(await field("count").count(), 0);
      assert.equal(await field("payment").count(), 1);
      assert.equal(await field("firstDate").count(), 1);
      assert.equal(await field("phaseEnabled").count(), 1);
      await fill("phasePayment", "1,000,000");
      await fill("phaseCount", "2");
      await fill("payment", "750000");
      await fill("phaseSecondCount", "4");
      const ledger = await page.evaluate(() => {
        flushInputPreview();
        const r = calculate(d);
        const contract = document.querySelector('#pages > [data-page="1"]');
        const rows = ["installment-phase-one", "installment-phase-two", "last-label"].map(id =>
          contract.querySelector('[data-node="' + id + '"]'));
        const stages = rows.slice(0,2).map(node => {
          const text=node.querySelector(".node-content");
          return {
            text:normalizeDigits(text.textContent).replace(/[\u200e\u200f\u2066-\u2069]/g,""),
            fits:parseFloat(text.style.getPropertyValue("--ink-height"))<=parseFloat(node.style.height)*96/25.4,
            weight:getComputedStyle(node).fontWeight,
          };
        });
        return { forms: [d.total, d.deposit, d.formFees, d.extras[0].amount, d.phasePayment, d.payment],
          values: [r.count, r.remaining, r.last], boxes:rows.map(node=>node.getBoundingClientRect().toJSON()),
          dates:[dateLabel(d.firstDate),dateLabel(r.secondDate)],stages };
      });
      assert.deepEqual(ledger.forms, ["9000000", "1000000", "525000", "500000", "1000000", "750000"]);
      assert.deepEqual(ledger.values, [7, 7500000, 2500000]);
      assert(ledger.boxes.slice(0, 2).every((box, index) => box.bottom <= ledger.boxes[index+1].top + .1));
      assert.deepEqual(ledger.stages, [
        {text:"أقساط عددها (2) بقيمة (1,000,000) د.ع. تبدأ بتاريخ "+ledger.dates[0],fits:true,weight:"700"},
        {text:"أقساط عددها (4) بقيمة (750,000) د.ع. تبدأ بتاريخ "+ledger.dates[1],fits:true,weight:"700"},
      ]);
      if (!device.isMobile) {
        const printStages = await page.evaluate(() => {
          const record={...d,total:"26000000",deposit:"",extras:[],phaseCount:"2",phasePayment:"600000",
            phaseSecondCount:"41",payment:"500000",firstDate:"2027-01-12",contractDate:"2026-12-12"};
          const output=ArchiveOutput.papers({kind:"printed",data:record},true,true);
          const sheet=output.querySelector('[data-page="1"]');
          return ["installment-phase-one","installment-phase-two"].map(id=>{
            const node=sheet.querySelector('[data-node="'+id+'"]');
            return [normalizeDigits(node.querySelector(".node-content").textContent).replace(/[\u200e\u200f\u2066-\u2069]/g,""),
              node.style.fontWeight,node.querySelector(".document-ink")?.style.height];
          });
        });
        assert.deepEqual(printStages.map(row=>row.slice(0,2)),[
          ["أقساط عددها (2) بقيمة (600,000) د.ع. تبدأ بتاريخ 12/01/2027","700"],
          ["أقساط عددها (41) بقيمة (500,000) د.ع. تبدأ بتاريخ 12/03/2027","700"],
        ]);
        assert(printStages.every(([, ,height])=>parseFloat(height)>0));
        await field("phaseEnabled").uncheck();
        await field("count").waitFor();
        await page.evaluate(() => App.enter());
        await page.locator("#designPhasePreview").click();
        const phaseLayer = page.locator("#layersList").getByRole("button", { name: /المرحلة الأولى للأقساط/ });
        await phaseLayer.click();
        assert.equal(await page.evaluate(() => App.selected()[0].id), "installment-phase-one");
        await page.evaluate(() => App.leave());

        await field("contractType").selectOption("exchange");
        await field("oldCar").waitFor();
        await fill("oldVin","LS5A2DKE7PA969757");
        assert.equal(await field("oldModel").inputValue(),"2023");
        await fill("vin","LS5A2DKE7TA969756");
        assert.equal(await field("model").inputValue(),"2026");
        assert.equal(await field("oldModel").inputValue(),"2023");
        await field("phaseEnabled").check();
        await page.locator('#pages [data-node="exchange-phase-two"]').waitFor({ state:"attached" });
        for(const suffix of ["one","two"]){
          const row=page.locator('#pages [data-node="exchange-phase-'+suffix+'"]');
          assert.match(await row.textContent(),/^أقساط عددها/);
          assert.equal(await row.evaluate(node=>getComputedStyle(node).fontWeight),"700");
        }
        assert.equal(await page.locator('#pages [data-node="exchange-payment-title"]').count(), 0);
        assert.equal(await page.locator('#pages [data-node="exchange-phase-intro"][data-clause-number]').count(), 1);
        await field("contractType").selectOption("external");
        await field("externalPurchaseDate").waitFor();
        const inVehicle = await page.evaluate(() => {
          const data = {...d, contractDate:"2000-01-01"};
          const sheet = FormPaper.layout({ data }).flat(), at = key => sheet.find(slot => slot.key === key);
          const body = External.pages(App.scene).find(p => p.id === 3);
          return [at("vin").y < at("externalPurchaseDate").y && at("externalPurchaseDate").y < at("total").y,
            External.waiverDate(data) === today(), External.waiverDate(data, true), body.nodes.some(n => n.id === "external-waiver-date")];
        });
        assert.deepEqual(inVehicle, [true, true, "2000-01-01", false]);
        await setDate("externalPurchaseDate", "1/2/2025");
        await setDate("externalWaiverDate", "10/12/2026");
        assert.deepEqual(await page.evaluate(() => {
          flushInputPreview();
          const waiver = normalizeDigits(document.querySelector('#pages [data-node="external-waiver-body"]').textContent)
            .replace(/[\u200e\u200f\u2066-\u2069]/g,"");
          const snapshot = Services.issueSnapshot();
          return [d.externalPurchaseDate, snapshot.data.externalWaiverDate, waiver.includes("01/02/2025"), waiver.includes("10/12/2026")];
        }), ["2025-02-01", "2026-12-10", true, true]);
      }
      assert.deepEqual(errors, []);
      console.log("PASS segmented dates, calendar steps, grouped raw amounts, and phase controls" + (device.isMobile ? " on phone" : ", design and purchase waiver"));
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
