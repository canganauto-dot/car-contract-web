const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const serve = require("./server.cjs");
(async () => {
  const web = await serve(process.env.CONTRACT_TEST_BUILD || path.resolve(__dirname, "../dist"), {sampleFaces: "missing"});
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    const page = await browser.newPage({
      viewport: { width: 1366, height: 900 },
    });
    await page.goto(web.url);
    await page.waitForFunction(() => typeof startReady !== "undefined" && startReady);
    const out = {};
    for (const type of ["installment", "cash", "exchange", "external"]) {
      out[type] = await page.evaluate((type) => {
        d = normalizeData({
          ...fresh(),
          contractType: type,
          contractDate: "2026-11-13",
          contractTime: "12:00",
          firstDate: "2026-12-13",
          depositDate: "2026-11-13",
          dateManual: true,
          timeManual: true,
          buyer: "زبون اختبار",
          number: "TEST-1",
          total: 10000000,
          deposit: 2000000,
          count: 20,
          payment: 400000,
        });
        Services.home = false;
        document.body.classList.remove("home-mode");
        App.scene = null;
        render();
        return [...document.querySelectorAll("#pages .paper")].map((p) => ({
          id: p.dataset.page,
          nodes: [...p.querySelectorAll(".scene-node")].map((n) => {
            const s = getComputedStyle(n);
            return {
              id: n.dataset.node,
              text: n.textContent,
              style: [
                "left",
                "top",
                "width",
                "height",
                "fontFamily",
                "fontSize",
                "lineHeight",
                "color",
                "backgroundColor",
                "border",
                "fontWeight",
              ].map((k) => s[k]),
            };
          }),
        }));
      }, type);
    }
    const target = path.resolve(
      __dirname,
      "../work",
      process.argv[2] || "ui-documents.json",
    );
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, JSON.stringify(out, null, 2));
    // Native print on an unreserved draft only renders a number warning. Render
    // archived A4 faces through the same PDF path as an archive download instead.
    const pdf = await page.evaluate(async () => {
      $("printSides").value = "duplex";
      const entries = ["installment", "cash", "exchange", "external"].map((contractType, i) => ({
        kind: "printed",
        id: "snapshot-" + i,
        data: {
          ...fresh(),
          contractType,
          buyer: "زبون اختبار",
          externalBuyer: "المشتري التجريبي",
          externalSeller: "البائع التجريبي",
          vin: "TEST123456789",
          number: String(i + 1),
          dateManual: true, timeManual: true, manualContractDate: true, manualContractTime: true,
          contractDate: "2026-11-13", contractTime: "17:42",
          firstDate: "2026-12-13", depositDate: "2026-11-12",
          total: "10000000", deposit: "2000000", cashReceived: "2000000",
          // Historical installments can exceed the balance. Never recalculate them on reprint.
          count: "3", payment: i === 0 ? "5000000" : "3000000",
          noWarranty: true,
        },
      }));
      const output = await ArchiveOutput.build(entries, true);
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onload = () => resolve(reader.result.split(",")[1]);
        reader.readAsDataURL(output);
      });
    });
    fs.writeFileSync(target.replace(".json", ".pdf"), Buffer.from(pdf, "base64"));
    console.log(target);
  } finally {
    await browser.close();
    web.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
