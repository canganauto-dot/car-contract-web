// Integration check for the Pages bundle, session cookie, gateway and Worker
// business operations, with an in-memory database and no network forwarding.
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { chromium, firefox } from "playwright";
import bcrypt from "bcryptjs";
import gateway from "../gateway.mjs";
import { operation } from "../worker/operations.mjs";
import { staging } from "./db.mjs";

const root = resolve(process.env.CONTRACT_TEST_BUILD || "work/cf-demo");
const origin = "https://bakheet-contracts.pages.dev";
const seller = "11111111-1111-4111-8111-111111111111";

test("staff signs in, resumes a draft, issues once, reads the original form and signs out", async (t) => {
  const DB = staging(t),
    env = { DB, WRITE_MODE: "enabled" };
  const password = crypto.randomUUID();
  DB.db
    .prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'")
    .run(bcrypt.hashSync(password, 4));
  DB.db.exec(`
    INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('${seller}',0,0);
    INSERT INTO app__employees VALUES('${seller}','بائع تجريبي',1,CURRENT_TIMESTAMP);
    INSERT INTO app__company_memberships VALUES('test','${seller}','staff',1,1,'sales');
    INSERT INTO app__branch_memberships VALUES('test','br','${seller}','employee',1);
  `);
  const errors = [],
    calls = [];
  const binding = {
    async requestOperation(input, bearer, address) {
      calls.push(input.action);
      try {
        const value = await operation(env, input, bearer, address);
        if (value instanceof Response) return value;
        return Response.json(value, { status: value == null ? 404 : 200 });
      } catch (error) {
        if (!error.status) errors.push(input.action + ": " + error.message);
        return Response.json(
          { error: error.message },
          { status: error.status || 500 },
        );
      }
    },
  };
  const engine = process.env.TEST_FIREFOX ? firefox : chromium;
  const browser = await engine.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.route("**/*", async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/contract-access") {
      const res = await gateway.fetch(
        new Request(url, {
          method: req.method(),
          headers: {
            ...(await req.allHeaders()),
            "cf-connecting-ip": "192.0.2.15",
          },
          body: req.postDataBuffer(),
        }),
        { BAKHEET: binding },
      );
      return route.fulfill({
        status: res.status,
        headers: Object.fromEntries(res.headers),
        body: Buffer.from(await res.arrayBuffer()),
      });
    }
    const file = resolve(
      root,
      decodeURIComponent(url.pathname.slice(1)) || "index.html",
    );
    if (!file.startsWith(root + sep)) return route.abort();
    try {
      return await route.fulfill({ path: file, body: await readFile(file) });
    } catch {
      return route.fulfill({ status: 404 });
    }
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(16000);
  const ready = () =>
    page.waitForFunction(
      () =>
        typeof startReady !== "undefined" &&
        startReady &&
        Cloud.account &&
        SalesForms.listing,
    );
  await page.goto(origin);
  await page.locator("[name=username]").fill("demofixture");
  await page.locator("[name=password]").fill(password);
  await page.locator("[name=remember]").check({ force: true });
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await ready();
  const draft = await page.evaluate(async (seller) => {
    const record = crypto.randomUUID(),
      company = "bakheet";
    const { number, numberYear } = await Cloud.request("number", {
      company,
      record,
      mode: "claim",
      branch: "A",
    });
    const data = {
      recordId: record,
      companyId: company,
      numberBranch: "A",
      number,
      numberYear,
      contractType: "cash",
      buyer: "تجريبي",
      formSellerId: seller,
      vin: "SAMPLE-005",
      cashReceived: "500",
      total: "500",
      formFees: "525",
      contractDate: new Date().toISOString().slice(0, 10),
    };
    const saved = await Cloud.write("draft", data);
    return { record, number, version: saved.version };
  }, seller);
  assert.ok(draft.number && draft.version > 0);
  DB.db.exec("UPDATE cf_sessions SET expires=0");
  await page.reload();
  await ready();
  assert.equal(calls.filter((a) => a === "login").length, 1);
  assert.equal(calls.filter((a) => a === "refresh").length, 1);
  const result = await page.evaluate(async (draft) => {
    const doc = await Cloud.getDocument(draft.record, "draft");
    if (
      !doc ||
      doc.data.buyer !== "تجريبي" ||
      doc.cloudVersion !== draft.version
    )
      throw Error("draft mismatch");
    const extra = {
      confirmedPrint: true,
      printRequest: crypto.randomUUID(),
      config: { design: {} },
    };
    const first = await Cloud.write("issue", doc.data, extra);
    const replay = await Cloud.write("issue", doc.data, extra);
    const archived = await Cloud.getDocument(
      draft.record,
      "printed",
      first.revision,
    );
    return {
      first: first.revision,
      second: replay.revision,
      number: archived?.data.number,
      buyer: archived?.data.buyer,
      seller: archived?.data.formSellerId,
    };
  }, draft);
  assert.ok(result.first);
  assert.equal(result.first, result.second);
  assert.equal(result.number, draft.number);
  assert.equal(result.buyer, "تجريبي");
  assert.equal(result.seller, seller);
  for (const name of [
    "issued_forms",
    "print_confirmations",
    "sales_forms",
    "agency_items",
  ]) {
    assert.equal(
      DB.db.prepare("SELECT count(*) n FROM contract_private__" + name).get().n,
      1,
      name,
    );
  }
  // Revoke archive rights while the tab still holds its original profile.
  // The current server-side grant must also govern a direct document read.
  DB.db.exec(
    `INSERT INTO contract_private__branch_document_defaults VALUES('br','{"archive":false}',1)`,
  );
  const afterRevoke = await page.evaluate(
    async ({ record, revision }) => {
      const register = await Cloud.request("document_page", {
        mode: "archive",
        company: "bakheet",
      });
      let denied;
      try {
        await Cloud.request("read", { company: "bakheet", record, revision });
      } catch (error) {
        denied = error.status;
      }
      return {
        rows: register.rows.length,
        denied,
        employee: (await Cloud.request("session")).userId,
      };
    },
    { record: draft.record, revision: result.first },
  );
  assert.deepEqual(afterRevoke, { rows: 0, denied: 403, employee: "demo" });
  assert.equal(calls.filter((a) => a === "refresh").length, 1);
  await page
    .evaluate(() => Cloud.logout())
    .catch((e) => {
      if (!/navigation|destroyed/.test(e.message)) throw e;
    });
  await page.locator("[name=username]").waitFor();
  assert.equal(DB.db.prepare("SELECT count(*) n FROM cf_sessions").get().n, 0);
  assert.deepEqual(errors, []);
});
