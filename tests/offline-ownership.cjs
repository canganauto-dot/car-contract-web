const fs = require("node:fs"),
  path = require("node:path"),
  http = require("node:http"),
  assert = require("node:assert/strict");
const { spawn, execFileSync } = require("node:child_process"),
  { once } = require("node:events"),
  { pathToFileURL } = require("node:url");
const { PGlite } = require("@electric-sql/pglite");
const { chromium } = require("playwright"),
  serve = require("./server.cjs");
// Run from the repository root with the hosted build, PGlite, Deno, Edge and pdftoppm available.
// CONTRACT_HOSTED=1 python rebuild.py --out work/forms-hosted
// Optionally point QR_VERIFIER_HTML to index.html in the QR repository.
fs.mkdirSync("work", { recursive: true });
const out = fs.mkdtempSync(path.resolve("work", "ownership-roundtrip-"));
async function main() {
  const db = new PGlite();
  const lockedPrint=process.env.QR_LOCKED==="1";
  let edge, upstream, server, browser;
  const read = (p) => fs.readFileSync(p, "utf8");
  try {
    await db.exec(read("tests/hosted-bootstrap.sql"));
    for (const f of fs.readdirSync("supabase/migrations").sort())
      await db.exec(read("supabase/migrations/" + f));
    for (const f of [
      "hosted-roles",
      "sales-workflow",
      "form-photos",
      "form-seller-brand",
      "form-branches",
      "document-qr",
      "dealer-verification",
      "ownership-workspace",
      "shared-print-layouts",
      "transfer-register",
    ])
      await db.exec(read("tests/" + f + ".sql"));
    console.log("PASS migrations and QR authorization, dealer disclosure and archive suites");
    const user = async (name) =>
      (
        await db.query(
          "select employee from contract_private.handles where username=$1",
          [name],
        )
      ).rows[0].employee;
    const admin = await user("admin"),
      outside = await user("poa.manager");
    upstream = http.createServer(async (req, res) => {
      try {
        let data;
        if (req.url === "/auth/v1/user") {
          const id = { "Bearer outside": outside, "Bearer admin": admin }[
            req.headers.authorization
          ];
          if (!id) return res.writeHead(401).end();
          data = { id };
        } else {
          const name = req.url.split("/").pop();
          assert(/^[a-z_]+$/.test(name));
          const chunks = [];
          for await (const c of req) chunks.push(c);
          const p = JSON.parse(Buffer.concat(chunks));
          const params = Object.entries(p);
          assert(params.every(([key]) => /^[a-z_]+$/.test(key)));
          data = (
            await db.query(
              "select public." +
                name +
                "(" +
                params.map(([k], i) => k + " => $" + (i + 1)).join(",") +
                ") as result",
              params.map(([k, v]) =>
                v && typeof v === "object" ? JSON.stringify(v) : v,
              ),
            )
          ).rows[0].result;
        }
        res
          .writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify(data));
      } catch (e) {
        res
          .writeHead(400)
          .end(
            JSON.stringify({ code: e.code || "fixture", message: e.message }),
          );
      }
    });
    upstream.listen(0, "127.0.0.1");
    await once(upstream, "listening");
    const deno = process.env.DENO_BIN || "deno";
    edge = spawn(
      deno,
      [
        "run",
        "--no-config",
        "--lock=tests/ownership-deno.lock",
        "--frozen",
        "--node-modules-dir=none",
        "--allow-env",
        "--allow-read",
        "--allow-net=127.0.0.1",
        "tests/ownership-functions.ts",
      ],
      {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
          ...process.env,
          SUPABASE_URL: "http://127.0.0.1:" + upstream.address().port,
          SUPABASE_SERVICE_ROLE_KEY: "test-service",
          SUPABASE_ANON_KEY: "test-anon",
        },
      },
    );
    edge.stderr.pipe(fs.createWriteStream(path.join(out, "edge.log")));
    const edgePort = await new Promise((resolve, reject) => {
      edge.on("error", reject);
      edge.on("exit", (c) => reject(Error("edge exit " + c)));
      edge.stdout.on("data", (b) => {
        const m = /READY (\d+)/.exec(b);
        if (m) resolve(m[1]);
      });
    });
    const api = "http://127.0.0.1:" + edgePort + "/";
    server = await serve(process.env.CONTRACT_TEST_BUILD || "work/forms-hosted");
    browser = await chromium.launch({
      channel: "msedge",
      args: ["--enable-precise-memory-info"],
    });
    const ctx = await browser.newContext({
      serviceWorkers: "block",
      acceptDownloads: true,
    });
    const app = "https://isolated.invalid/car-contract-web/",
      endpoint = "https://fixture.invalid/functions/v1/contract-access";
    let drop = false,
      interrupt = false,
      issues = 0;
    await ctx.route("**/*", async (route) => {
      const u = route.request().url();
      if (u.startsWith(app)) {
        const rel = u.slice(app.length);
        const r = await fetch(server.url + rel);
        const headers = {
          "content-type":
            r.headers.get("content-type") || "application/octet-stream",
        };
        return route.fulfill({
          status: r.status,
          headers,
          body:
            rel === ""
              ? (await r.text()).replace(
                  /https:\/\/[^"]+\.supabase\.co\/functions\/v1\/contract-access/g,
                  endpoint,
                )
              : Buffer.from(await r.arrayBuffer()),
        });
      }
      if (u === endpoint) {
        const p = route.request().postDataJSON();
        if (interrupt && p.action === "qr_issue") {
          interrupt = false;
          return route.abort();
        }
        const r = await fetch(api + "contract-access", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: route.request().headers().authorization || "",
          },
          body: JSON.stringify(p),
        });
        if (p.action === "qr_issue") {
          issues++;
          if (drop && r.ok) {
            drop = false;
            return route.abort();
          }
        }
        const body = await r.text();
        if (!r.ok) console.log("HTTP", p.action, r.status, body);
        return route.fulfill({
          status: r.status,
          contentType: "application/json",
          body,
        });
      }
      return route.abort();
    });
    await ctx.addInitScript(() =>
      sessionStorage.setItem(
        "contract-auth",
        JSON.stringify({
          access_token: "admin",
          expires_at: Date.now() / 1000 + 3600,
        }),
      ),
    );
    const page = await ctx.newPage();
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await page.goto(app);
    await page.waitForFunction(() => typeof startReady!=="undefined" && startReady, null, { timeout: 60000 });
    // Exercise the same authenticated save path used by the offline send control against real RPCs.
    const receipts=await page.evaluate(async()=>{
      const messages=[];
      for(const kind of ["form","contract","book"]){
        const data={...fresh(),recordId:"contract-"+crypto.randomUUID(),companyId:"bakheet",numberBranch:"الدورة",buyer:"اختبار الرفع "+kind,
          number:"",offlineNumber:true,standaloneBook:kind==="book"?"4":""};
        const upload={kind:kind==="form"?"form":"document",json:ContractFiles.pack(data)};
        messages.push(await OfflineTransfer.store(upload),await OfflineTransfer.store(upload));
      }
      return messages;
    });
    assert.equal(receipts.length,6);
    for(let i=0;i<receipts.length;i+=2)assert.equal(receipts[i+1],receipts[i]);
    assert.equal((await db.query("select count(*)::integer as n from contract_private.sales_forms where data->>'buyer' like 'اختبار الرفع %'")).rows[0].n,1);
    assert.equal((await db.query("select count(*)::integer as n from contract_private.workspace_records where draft->>'buyer' like 'اختبار الرفع %'")).rows[0].n,2);
    console.log("PASS real form, contract and book uploads and idempotent retries against database permissions");
    const promise = page.waitForEvent("download");
    await page.evaluate(locked=>{
      if(!locked)for(const [scope,design] of [["",cfg.design],...Object.entries(cfg.design.documentLayouts||{})]){
        for(const {page} of ContractTemplates.sheets(design,scope))if(DocumentQR.mandatory(page))page.qrAppOnly=false;
      }
      return OfflineEdition.download();
    },lockedPrint);
    const exported = await promise;
    const html = path.join(out, "offline.html");
    if (process.env.QR_OFFLINE_HTML)
      fs.copyFileSync(process.env.QR_OFFLINE_HTML, html);
    else await exported.saveAs(html);
    const offCtx = await browser.newContext({
        offline: true,
        acceptDownloads: true,
      }),
      off = await offCtx.newPage();
    off.on("pageerror", (e) => pageErrors.push(e.message));
    await off.goto(pathToFileURL(html).href);
    await off.waitForFunction(() => typeof startReady!=="undefined" && startReady, null, { timeout: 90000 });

    await off.locator("#setupBranch").fill("الدورة");
    await off.locator("#setupOrganizer").fill("اختبار تجريبي");
    await off.locator("#setupTitle").fill("اختبار");
    await off.locator("#setupForm button").click();
    await off.locator("#setupDialog").waitFor({ state: "hidden" });
    await off.evaluate(async () => {
      await Services.createContract(0);
      Object.assign(d, {
        buyer: "اسم قبل التعديل",
        vin: "TESTVIN12345678901",
        companyId: "bakheet",
        model: "2025",
        color: "أبيض",
      });
      buildInputs();
      render();
    });
    // Redirect only the native print dialog. Edge's PDF uses the actual before/afterprint hooks and print CSS.
    await off.evaluate(() => {
      Feedback.ask = async () => true;
      Feedback.notice = async (msg) => {
        throw Error(msg);
      };
      window.print = () => {
        window.printRequested = true;
      };
    });
    await off.locator("#bookInput-buyer").fill("مشتري تجريبي");
    await off.evaluate(() => prepareDocumentOutput(false));
    assert(await off.evaluate(() => window.printRequested));
    await off.evaluate(
      () => (BranchNumbers.printing = BranchNumbers.signature(d)),
    );
    const pdf = path.join(out, "printed.pdf");
    await off.pdf({
      path: pdf,
      printBackground: true,
      preferCSSPageSize: true,
    });
    const jsonPromise = off.waitForEvent("download");
    await off.evaluate(() => ContractFiles.save());
    const file = path.join(out, "letter.json");
    await (await jsonPromise).saveAs(file);
    execFileSync(
      "pdftoppm",
      ["-png", "-singlefile", "-r", "175", pdf, path.join(out, "printed")],
      { windowsHide: true },
    );
    await off.addScriptTag({ content: read("vendor/jsQR.js") });
    const url = await off.evaluate(
      async (base64) => {
        const img = new Image();
        img.src = "data:image/png;base64," + base64;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.width;
        c.height = img.height;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0);
        return jsQR(
          g.getImageData(0, 0, c.width, c.height).data,
          c.width,
          c.height,
        )?.data;
      },
      fs.readFileSync(path.join(out, "printed.png"), "base64"),
    );
    if(lockedPrint)assert.match(url,/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
    else assert.match(url, /^https:\/\/canganauto-dot.github.io\/QR\/\?id=/);
    const id = lockedPrint?url:new URL(url).searchParams.get("id"),
      exportedData = JSON.parse(read(file)).data;
    assert.equal(exportedData.pendingQr[0].id, id);
    const send = async (action, p, token = "", func = "contract-access") =>
      fetch(api + func, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify({ action, ...p }),
      });
    const record="edge-issue-form-fixture", company="bakheet", branch="الدورة";
    const claim=await send("number",{record,company,branch,mode:"claim"},"admin");
    assert.equal(claim.status,200);
    const {number}=await claim.json();
    const contract={recordId:record,companyId:company,numberBranch:branch,number,contractType:"cash",
      contractDate:"2026-12-03",buyer:"Edge issuance form fixture",total:"500",cashReceived:"500",formSellerId:await user("sales"),
      customerPhoto:"data:image/png;base64,AA==",verificationCodes:{"6":{id:"private-print-metadata"}}};
    const issued=await send("issue",{record,company,data:contract,version:0,config:{}},"admin");
    const issue=await issued.json();
    assert.equal(issued.status,200,JSON.stringify(issue));
    assert.equal(issue.formSaved,true);assert.equal(issue.formPublished,undefined);
    const form=(await db.query("select data,published is not null as published,approved from contract_private.sales_forms where contract_key=$1",[record])).rows[0];
    assert.deepEqual([form.data.buyer,form.published,form.approved],[contract.buyer,false,null]);
    assert(!("recordId" in form.data || "customerPhoto" in form.data || "verificationCodes" in form.data));
    const retry=await send("issue",{record,company,data:contract,version:issue.version,config:{}},"admin");
    const repeated=await retry.json();
    assert.equal(retry.status,200,JSON.stringify(repeated));
    assert.equal(repeated.revision,issue.revision);
    assert.equal(repeated.formSaved,undefined);
    console.log("PASS real Edge issuance saves one private form pending explicit publication");
    const verify = () => send("verify", { id }, "", "ownership-qr");
    // The scanner is maintained in a separate project. When supplied, serve its
    // unmodified HTML at the decoded URL and intercept every request locally.
    let scanner, publicResult;
    if (!lockedPrint && process.env.QR_VERIFIER_HTML) {
      const scanContext = await browser.newContext({ serviceWorkers: "block" });
      const html = read(process.env.QR_VERIFIER_HTML);
      await scanContext.route("**/*", async (route) => {
        const request = route.request();
        if (request.url() === url && request.isNavigationRequest()) {
          return route.fulfill({
            contentType: "text/html; charset=utf-8",
            body: html,
          });
        }
        const pathName=new URL(request.url()).pathname;
        if(new URL(request.url()).origin===new URL(url).origin && pathName==="/QR/verify.html"){
          return route.fulfill({contentType:"text/html; charset=utf-8",body:read(path.join(path.dirname(process.env.QR_VERIFIER_HTML),"verify.html"))});
        }
        if(new URL(request.url()).origin===new URL(url).origin&&pathName.startsWith("/car-contract-web/")){
          const asset=await fetch(new URL(pathName.slice("/car-contract-web/".length),server.url));
          return route.fulfill({status:asset.status,contentType:asset.headers.get("content-type"),body:Buffer.from(await asset.arrayBuffer())});
        }
        if (pathName === "/functions/v1/contract-access") {
          const headers = {
            "access-control-allow-origin": new URL(url).origin,
            "access-control-allow-headers": "authorization,content-type,apikey",
            "access-control-allow-methods": "POST,OPTIONS",
          };
          if (request.method() === "OPTIONS")
            return route.fulfill({ status: 204, headers });
          assert.deepEqual(request.postDataJSON(), { action: "qr_verify", id });
          const response = await send("qr_verify",{id},"");
          return route.fulfill({
            status: response.status,
            headers,
            contentType: "application/json",
            body: await response.text(),
          });
        }
        return route.abort();
      });
      scanner = await scanContext.newPage();
      scanner.on("pageerror", (e) => pageErrors.push(e.message));
      await scanner.goto(url);
      publicResult=scanner.frameLocator("iframe");
      await publicResult.getByText("الرمز غير موجود",{exact:true}).waitFor();
      assert.equal(await publicResult.getByRole("link").count(),0);
    }
    assert.equal((await verify()).status, 404);
    const payload = JSON.parse(exportedData.pendingQr[0].signature);
    assert.equal(payload.branch, "الدورة");
    assert.equal(payload.company, "bakheet");
    const privateFields = Object.fromEntries(
      payload.letter.map(({ key, value }) => [key, value]),
    );
    assert.equal(privateFields.model, "2025");
    assert.equal(privateFields.color, "أبيض");
    const issuedFields={...privateFields,...Object.fromEntries(payload.fields.map(({key,value})=>[key,value]))};
    assert.equal(issuedFields.organizer, "اختبار تجريبي");
    assert.equal(issuedFields.number, exportedData.number);
    assert.match(issuedFields.number, /-F$/);
    assert.equal(
      (await send("qr_issue", { ...payload, reserved: id }, "outside")).status,
      403,
    );
    assert.equal((await verify()).status, 404);
    await page.evaluate(() => {
      // Dismiss both ordinary notices and the error dialog during simulated network loss.
      Feedback.open = async (msg) => { window.importMessage = msg; };
    });
    async function load(txt = read(file)) {
      await page.evaluate(async (txt) => {
        window.importMessage = "";
        await ContractFiles.load(
          new File([txt], "letter.json", { type: "application/json" }),
        );
      }, txt);
    }
    interrupt = true;
    await load();
    assert(!interrupt);
    assert.equal((await verify()).status, 404);
    drop = true;
    await load();
    assert(!drop);
    assert(await page.evaluate(() => !!window.importMessage));
    if(lockedPrint){
      const publicScan=await verify();assert.equal(publicScan.status,403);assert.equal((await publicScan.json()).locked,true);
      assert.deepEqual(await (await send("qr_verify",{id})).json(),{locked:true});
      assert.equal((await send("qr_read",{id})).status,401);
      assert.equal((await send("qr_read",{id},"outside")).status,404);
      const staff=await send("qr_read",{id},"admin");assert.equal(staff.status,200);
      const scanned=await staff.json();assert.equal(scanned.approved,true);assert.deepEqual(scanned.fields,payload.fields);
      const readFields=Object.fromEntries([...scanned.fields,...scanned.staffFields].map(f=>[f.key,f.value]));
      for(const key of ["number","buyer","plate","vin","cashTransferNote","organizer"])assert.equal(readFields[key],issuedFields[key]);
      console.log("PASS locked QR decoded from printed PDF, imported with its original ID, verified inside its branch and withheld from other readers");
      return;
    }
    const review = await (await verify()).json();
    assert.equal(review.id, id);
    assert.equal(review.approved, true);
    assert.deepEqual(
      (
        await db.query(
          "select fields from contract_private.ownership_letter_content where id=$1",
          [id],
        )
      ).rows[0].fields,
      payload.letter,
    );
    assert.equal(review.buyer, "مشتري تجريبي");
    assert.equal(review.vin, "TESTVIN12345678901");
    assert.deepEqual(review.fields, payload.fields);
    await load();
    assert.equal(await page.evaluate(() => window.importMessage), "");
    await load();
    assert.equal(await page.evaluate(() => window.importMessage), "");
    assert.equal(issues, 3);
    const data = await page.evaluate(() => ({
      id: d.recordId,
      codes: d.verificationCodes,
      pending: d.pendingQr,
      buyer: d.buyer,
      vin: d.vin,
    }));
    assert.equal(data.id, exportedData.recordId);
    assert.equal(data.codes[0].id, id);
    assert.deepEqual(data.pending, []);
    assert.equal(data.buyer, review.buyer);
    assert.equal(data.vin, review.vin);
    assert.equal(
      (
        await db.query(
          "select count(*)::integer as n from app.audit_events where entity_id=$1 and action='qr_issue'",
          [id],
        )
      ).rows[0].n,
      1,
    );
    assert.deepEqual(await (await verify()).json(), review);
    if (scanner) {
      await publicResult.getByRole("button",{name:"إعادة التحقق"}).click();
      await publicResult.getByRole("heading",{name:"معتمد",exact:true}).waitFor();
      for(const {key,value} of review.fields){
        const row=key==="cashTransferNote"?"note":key;
        assert.equal(await publicResult.locator('[data-field="'+row+'"] dd').textContent(),value||(key==="buyer"?"فارغ":"-"));
      }
      await scanner.screenshot({ path: path.join(out, "verified.png") });
      console.log(
        "PASS original printed URL opens the public verifier UI and shows the registered fields",
      );
    }
    // Recreate the previous schema's public-only fingerprint and missing private row.
    await db.query(
      "update public.ownership_qr set fingerprint=encode(sha256(convert_to(details::text,'UTF8')),'hex') where id=$1",
      [id],
    );
    await db.query(
      "delete from contract_private.ownership_letter_content where id=$1",
      [id],
    );
    await page.evaluate(() => {
      const open = Services.openEntry.bind(Services);
      window.legacyOpens = 0;
      Services.openEntry = async (...args) => {
        const opened = await open(...args);
        if (opened) window.legacyOpens++;
        return opened;
      };
    });
    const snapshot = async () =>
      (
        await db.query(
          "select to_jsonb(q) as qr, (select count(*)::int from contract_private.ownership_letter_content where id=q.id) as private_rows, (select count(*)::int from app.audit_events where entity_id=q.id::text) as events from public.ownership_qr q where id=$1",
          [id],
        )
      ).rows[0];
    for (const approved of [true, false]) {
      if (!approved)
        assert.equal(
          (
            await send(
              "qr_change",
              {
                company: payload.company,
                id,
                revision: review.revision,
                approved: false,
              },
              "admin",
            )
          ).status,
          200,
        );
      const opensBefore = await page.evaluate(() => window.legacyOpens);
      const before = await snapshot();
      assert.equal(before.private_rows, 0);
      assert.equal(before.qr.approved, approved);
      const historical = JSON.parse(read(file));
      historical.data.color = "أحمر";
      await load(JSON.stringify(historical));
      assert.match(
        await page.evaluate(() => window.importMessage),
        /تعذّر التحقق تاريخياً من الحقول الخاصة/,
      );
      assert.deepEqual(
        await page.evaluate(() => [
          window.legacyOpens,
          d.recordId,
          d.verificationCodes[0].id,
          d.pendingQr.length,
          d.verificationCodes[0].privateUnverified,
        ]),
        [opensBefore + 1, exportedData.recordId, id, 0, true],
      );
      assert.equal((await verify()).status, approved ? 200 : 409);
      assert.equal(
        await page.evaluate(() => DocumentQR.selected()[0].dataset.issued),
        id,
      );
      const exportedAgain = await page.evaluate(() => ContractFiles.pack(d));
      await load(exportedAgain);
      assert.match(
        await page.evaluate(() => window.importMessage),
        /تعذّر التحقق تاريخياً/,
      );
      const changedDocument = JSON.parse(read(file));
      changedDocument.data.buyer += " changed";
      await load(JSON.stringify(changedDocument));
      assert.match(
        await page.evaluate(() => window.importMessage),
        /الحقول العامة للمستند لا تطابق/,
      );
      const mismatch = JSON.parse(read(file));
      const changed = JSON.parse(mismatch.data.pendingQr[0].signature);
      changed.fields[0].value += " changed";
      mismatch.data.pendingQr[0].signature = JSON.stringify(changed);
      await load(JSON.stringify(mismatch));
      assert.equal(
        await page.evaluate(() => window.legacyOpens),
        opensBefore + 2,
      );
      assert.equal(
        (
          await send(
            "qr_issue",
            { ...payload, reserved: id, acceptPublicOnly: true },
            "outside",
          )
        ).status,
        403,
      );
      assert.deepEqual(await snapshot(), before);
    }
    console.log(
      "PASS historical public-only imports open with Arabic warning; mismatches and other branches are denied; approved and revoked rows, private storage and audit history are preserved",
    );
    assert.deepEqual(pageErrors, []);
    console.log(
      "PASS decoded offline print, unknown before import, denied wrong branch, lost response after commit, duplicate imports, same printed ID and exact public fields",
      out,
    );
  } finally {
    await browser?.close();
    server?.close();
    edge?.kill();
    upstream?.close();
    await db.close();
  }
}
main().catch((e) => {
  console.error(e.stack || e);
  process.exitCode = 1;
});
