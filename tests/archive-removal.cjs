// Exercise the archive buttons against the migrated database. Each RPC gets
// its own transaction and the same database role as the hosted staff API.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { PGlite } = require("@electric-sql/pglite");
const { chromium } = require("playwright");
const serve = require("./server.cjs");

(async () => {
  const db = new PGlite(),
    admin = randomUUID(),
    company = "bakheet",
    branch = "الدورة";
  const server = await serve(path.resolve(__dirname, "../dist"), { staticHost: true });
  const browser = await chromium.launch(
    process.env.TEST_BROWSER_CHANNEL ? { channel: process.env.TEST_BROWSER_CHANNEL } : {},
  );
  try {
    await db.exec(fs.readFileSync("tests/hosted-bootstrap.sql", "utf8"));
    for (const file of fs.readdirSync("supabase/migrations").sort())
      await db.exec(fs.readFileSync(path.join("supabase/migrations", file), "utf8"));
    await db.query("insert into auth.users(id,email) values($1,'fixture@dummy.invalid')", [admin]);
    await db.exec(
      "insert into contract_private.initial_access(singleton,digest,companies,expires_at) values(true,encode(sha256(convert_to('fixture','UTF8')),'hex'),ARRAY['bakheet'],now()+interval '5 min')",
    );
    await db.query("select public.contract_portal(null,'bootstrap',$1)", [
      { target: admin, secret: "fixture" },
    ]);
    const archive = (action, payload) =>
      db.transaction(async (tx) => {
        await tx.exec("set local role service_role");
        assert.equal(
          (await tx.query("select nullif(current_setting('contract.actor_id',true),'') as actor")).rows[0]
            .actor,
          null,
        );
        return (
          await tx.query("select public.contract_archive($1,$2,$3) as result", [admin, action, payload])
        ).rows[0].result;
      });
    const names = ["عقد اختبار", "كتاب تجريبي أول", "كتاب تجريبي ثان"];
    const contractDate = new Date().toLocaleDateString("sv-SE");
    for (const [i, buyer] of names.entries()) {
      const record = "archive-test-" + i;
      const { number } = (
        await db.query("select public.contract_number($1,$2) as result", [
          admin,
          { record, company, branch, mode: "claim" },
        ])
      ).rows[0].result;
      const data = {
        recordId: record,
        companyId: company,
        numberBranch: branch,
        number,
        buyer,
        contractDate,
        contractType: "cash",
        standaloneBook: i ? "4" : "",
      };
      if(i===0)Object.assign(data,{contractType:"external",externalBuyer:"مدير تجريبي",externalBuyerCompany:company,
        externalSeller:buyer,externalSellerCompany:""});
      const payload = {
        company,
        record,
        data,
        version: 0,
        config: {},
        finance: {
          mode: data.contractType,
          total: 500,
          deposit: 500,
          depositDate: data.contractDate,
          count: 0,
          payment: 0,
          interval: 1,
          earlyCount: 0,
          earlyPayment: 0,
          split: false,
          rows: [{ kind: "initial", label: "واصل", amount: 500, date: data.contractDate }],
        },
      };
      const draft = await archive("draft", payload);
      await archive("issue", { ...payload, version: draft.version });
    }
    const summary=(await db.query("select public.workspace_documents($1,$2) as page",
      [admin,{company,mode:"archive",collection:"contracts"}])).rows[0].page.rows[0].data;
    assert.equal(summary.externalBuyerCompany,company);assert.equal(summary.externalSellerCompany,"");
    const account = {
      ...(await db.query("select public.contract_portal($1,'session','{}') as result", [admin])).rows[0]
        .result,
      formsWorkspace: true,
    };
    const page = await browser.newPage();
    page.setDefaultTimeout(30_000);
    const failures = [];
    await page.route("**/functions/v1/contract-access", async (route) => {
      const p = route.request().postDataJSON();
      try {
        const fixtures = {
          login: {
            access_token: "fixture",
            refresh_token: "fixture",
            expires_at: Date.now() / 1000 + 3600,
            account,
          },
          session: account,
          layout_revision: "0",
          layouts: { revision: "0", layouts: {} },
          paper_fields: {},
          agent_directory: [],
          alerts: [],
          forms_list: [],
          form_sellers: [],
        };
        const result = Object.hasOwn(fixtures, p.action) ? fixtures[p.action] : await archive(p.action, p);
        await route.fulfill({ json: result });
      } catch (error) {
        failures.push(error.message);
        await route.fulfill({ status: 403, json: { error: error.message } });
      }
    });
    await page.goto(server.url);
    await page.locator("[name=username]").fill("admin");
    await page.locator("[name=password]").fill("fixture");
    await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
    const register = page.locator("#salesWorkspace");
    const row = register.getByRole("row").filter({ hasText: names[0] });
    await row.getByRole("button", { name: "حذف من الأرشيف" }).click();
    const reply = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.request().postDataJSON().action === "remove_issued",
    );
    await page.locator("#feedbackAccept").click();
    assert.equal((await reply).status(), 200, failures.join("\n"));
    await row.waitFor({ state: "detached" });
    await register
      .getByRole("navigation", { name: "قسم الأرشيف" })
      .getByRole("button", { name: "الكتب", exact: true })
      .click();
    for (const name of names.slice(1))
      await register.getByRole("checkbox", { name: "تحديد " + name, exact: true }).check();
    await register.getByRole("button", { name: "حذف المحدد" }).click();
    await page.locator("#feedbackAccept").click();
    await register
      .getByRole("checkbox", { name: "تحديد " + names[2], exact: true })
      .waitFor({ state: "detached" });
    assert.deepEqual(await archive("list", { company }), []);
    assert.deepEqual(failures, []);
    const audit = await db.query(
      `
      select c.client_key from app.contracts c
      join app.revisions r on r.id = c.current_revision_id
      where c.archive_removed_at is not null and r.state = 'finalized'
        and (select count(distinct e.action) from app.audit_events e
             where e.entity_type = 'contracts' and e.entity_id = c.id::text
               and e.actor_id = $1 and e.action in ('UPDATE', 'remove_issued')) = 2
    `,
      [admin],
    );
    assert.equal(audit.rows.length, 3);
    console.log(
      "PASS single and bulk archive removal from the register under the API role, retained revisions and administrator attribution",
    );
  } finally {
    await browser.close();
    await server.close();
    await db.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
