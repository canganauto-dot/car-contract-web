// Run with DENO_BIN and Edge available. Pass --compare <git-ref> for the released baseline.
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { setTimeout: delay } = require("node:timers/promises");
const { chromium } = require("playwright");

const allowedOrigin = "https://canganauto-dot.github.io";
const actor = "00000000-0000-4000-8000-000000000001";
const auth = {
  access_token: "staff", refresh_token: "fixture-refresh",
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  user: { id: actor },
};
const profile = { userId: actor, formsWorkspace: true, companies: [{ id: "dummy", branches: [] }] };

const json = (response, status, data) => {
  response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data));
};
async function body(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
}
async function listen(handler) {
  const server = http.createServer((request, response) => {
    Promise.resolve(handler(request, response)).catch(error => json(response, 500, { error: error.message }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { url: "http://127.0.0.1:" + server.address().port, close: () => server.close() };
}
async function edgeFunction(upstream, entry) {
  const child = spawn(process.env.DENO_BIN || "deno", [
    "run", "--no-config", "--lock=tests/ownership-deno.lock", "--frozen", "--node-modules-dir=none",
    "--allow-env", "--allow-read", "--allow-net=127.0.0.1", "tests/ownership-functions.ts",
  ], {
    env: {
      ...process.env, SUPABASE_URL: upstream, SUPABASE_ANON_KEY: "dummy-anon",
      SUPABASE_SERVICE_ROLE_KEY: "dummy-service", CONTRACT_TEST_FUNCTION: entry,
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const url = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", code => reject(Error("Deno exit " + code)));
    child.stdout.on("data", text => {
      const match = /READY (\d+)/.exec(text);
      if (match) resolve("http://127.0.0.1:" + match[1] + "/contract-access");
    });
  });
  return { url, close: () => child.kill() };
}
function fixture(trace) {
  const dueActor="00000000-0000-4000-8000-000000000002";
  let completed=false;
  return listen(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    const input = await body(request);
    const payload = input.length ? JSON.parse(input) : {};
    const operation = url.pathname.startsWith("/rest/v1/rpc/") ? url.pathname.split("/").at(-1) + ":" + (payload.action || "number") : url.pathname;
    trace.push(operation);
    // Same simulated service round trips for both versions.
    await delay(35);
    if (url.pathname === "/auth/v1/user") {
      const token = request.headers.authorization;
      return json(response, token === "Bearer revoked" ? 401 : 200, { id: token === "Bearer agent" ? "agent" : actor });
    }
    if(operation==="contract_portal:identity")return json(response,200,payload.payload.username+"@dummy.invalid");
    if(url.pathname==="/auth/v1/token"&&(payload.email==="rotating@dummy.invalid"||payload.refresh_token==="old-refresh"))
      return json(response,200,{...auth,user:{id:dueActor},access_token:"due-session"});
    if(url.pathname==="/auth/v1/admin/users/"+dueActor&&request.method==="PUT"){
      assert.equal(payload.password,"حساب٢٠٢٦جديد");assert.equal(payload.app_metadata.staff_password_receipt,"test-receipt");
      completed=true;return json(response,200,{id:dueActor});
    }
    if(operation.startsWith("staff_password_state:")&&payload.actor===dueActor)
      return json(response,200,completed?{status:"signed_out"}:{status:"required",...(payload.claim_change?{receipt:"test-receipt"}:{})});
    if (url.pathname === "/auth/v1/token") return json(response,payload.password==="wrong-current"?400:200,auth);
    if (url.pathname === "/auth/v1/admin/users/"+actor && request.method==="PUT") return json(response,200,{id:actor});
    if (operation.startsWith("staff_password_state:")) return json(response,200,{status:"ok",cacheUntil:new Date(Date.now()+86400000).toISOString()});
    if (operation === "contract_portal:session") return json(response, 200, profile);
    if (operation === "workspace_tools:agent_gate") {
      if (Object.keys(payload.p).some(key=>key!=="company")) return json(response,400,{error:"Unexpected gate payload"});
      return json(response, 200, payload.actor === "agent");
    }
    if (operation.startsWith("sales_forms:") || operation.startsWith("contract_archive:") || operation.startsWith("contract_number:")) {
      if (payload.actor === "agent" || payload.p.record === "other-branch")
        return json(response, 403, { code: "42501" });
      if (operation === "contract_archive:read") return json(response, 200, { config: {}, history: [], signed:payload.p.record==="signed" });
      if (operation === "contract_archive:download") {
        const { record, purpose } = payload.p;
        return json(response, 200, record === "missing" || (record !== "signed" && purpose === "signed_pdf") ? null : purpose);
      }
      if (operation === "contract_archive:draft") return json(response, 200, { version: 1 });
      if (operation === "contract_archive:issue" && (payload.p.config.design || !payload.p.designVersion)) return json(response,400,{});
      if (operation === "contract_archive:issue") return json(response, 200, { version: 2,revision:"00000000-0000-4000-8000-000000000002" });
      if (operation === "contract_number:number") return json(response, 200, { number: "DUMMY" });
      return json(response, 200, [{ record: "fixture" }]);
    }
    if (url.pathname.startsWith("/storage/v1/object/contract-archive/")) {
      return response.writeHead(200, { "Content-Type": "application/pdf" }).end("%PDF-dummy");
    }
    return json(response, 501, { operation });
  });
}

function sourceAt(ref, file) {
  return execFileSync("git", ["show", ref + ":" + file], { maxBuffer: 2**20 });
}

async function run(browser, ref) {
  const trace = [], requests = [], timing = {};
  let edge, site, proxy, context, legacyFile = false;
  const upstream = await fixture(trace);
  try {
    let cloud = fs.readFileSync("cloud.js");
    let pagesTemplates = fs.readFileSync("pages-templates.js");
    let entry = path.resolve("supabase/functions/contract-access/index.ts");
    if (ref) {
      fs.mkdirSync("work", { recursive: true });
      const dir = fs.mkdtempSync(path.resolve("work", "api-baseline-"));
      for (const file of ["index.ts", "finance.ts", "money.js"])
        fs.writeFileSync(path.join(dir, file), sourceAt(ref, "supabase/functions/contract-access/" + file));
      entry = path.join(dir, "index.ts");
      cloud = sourceAt(ref, "cloud.js");
      pagesTemplates = sourceAt(ref, "pages-templates.js");
    }
    edge = await edgeFunction(upstream.url, pathToFileURL(entry).href);
    proxy = await listen(async (request, response) => {
      requests.push(request.method);
      await delay(25);
      // The app keeps its production Origin allowlist. Translate only these two
      // loopback test origins so Chromium exercises a real CORS cache.
      let input = await body(request);
      if (legacyFile && input.length) {
        const data = JSON.parse(input);
        delete data.fallbackGenerated;
        input = Buffer.from(JSON.stringify(data));
      }
      const forwarded = await fetch(edge.url, {
        method: request.method,
        headers: {
          ...Object.fromEntries(["authorization","content-type","access-control-request-method","access-control-request-headers"]
            .filter(key => request.headers[key]).map(key => [key, request.headers[key]])),
          Origin: allowedOrigin,
        },
        body: input.length ? input : undefined,
      });
      const headers = Object.fromEntries(forwarded.headers);
      delete headers["transfer-encoding"];
      delete headers["connection"];
      headers["access-control-allow-origin"] = site.url;
      response.writeHead(forwarded.status, headers).end(Buffer.from(await forwarded.arrayBuffer()));
    });
    site = await listen((request, response) => {
      if (request.url === "/cloud.js") return response.writeHead(200, { "Content-Type": "application/javascript" }).end(cloud);
      if (request.url === "/pages-templates.js") return response.writeHead(200, { "Content-Type": "application/javascript" }).end(pagesTemplates);
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(
        '<meta name="contract-cloud" content="'+proxy.url+'"><div id="startupThread"></div>' +
        '<script>const Diagnostics={schedule(){},failure(e){return e}};const seed={};const clone=structuredClone;const SalesForms={},Workbench={},WorkspacePosition={forget(){}};</script>' +
        '<script src="/pages-templates.js"></script><script src="/cloud.js"></script>');
    });
    context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(site.url);
    await page.evaluate(({ profile, auth }) => Cloud.accept({ ...auth, account: profile }), { profile, auth });
    const workflows = {
      // Exact, overlapping, idempotent reads with separately owned abort signals.
      overlap: () => Promise.all([Cloud.request("list", {}, true, new AbortController().signal), Cloud.request("list", {}, true, new AbortController().signal)]),
      forms: () => Cloud.request("forms_list"),
      preview: () => Cloud.materialize({ data: { companyId: "dummy", recordId: "unsigned" }, cloudRevision: "fixture" }, new AbortController().signal),
      resume: async () => {
        Cloud.tokens.expires_at = 1;
        sessionStorage.setItem("contract-auth", JSON.stringify(Cloud.tokens));
        await Cloud.gate();
      },
    };
    for (let round = 0; round < 15; round++) {
      for (const [name, workflow] of Object.entries(workflows)) {
        const start = { edge: requests.length, upstream: trace.length };
        const elapsed = await page.evaluate(async source => {
          const start = performance.now();
          await eval(source)();
          return performance.now() - start;
        }, workflow.toString());
        const edge = requests.slice(start.edge);
        const db = trace.slice(start.upstream);
        (timing[name] ||= []).push({
          ms: elapsed, posts: edge.filter(method => method === "POST").length,
          preflights: edge.filter(method => method === "OPTIONS").length,
          auth: db.filter(operation => operation.startsWith("/auth/")).length,
          rpc: db.filter(operation => !operation.startsWith("/")).length,
        });
      }
    }
    const percentile = (samples, fraction) => Math.round(samples.map(s => s.ms).sort((a,b) => a-b)[Math.ceil(samples.length*fraction)-1]);
    const report = Object.fromEntries(Object.entries(timing).map(([name,samples]) => [name, {
      median: percentile(samples, .5), p95: percentile(samples, .95),
      ...Object.fromEntries(["posts","preflights","auth","rpc"].map(key => [key,samples.reduce((sum,s)=>sum+s[key],0)])),
    }]));
    if (!ref) {
      assert.equal(report.overlap.posts, 15);
      assert.equal(report.forms.rpc, 15);
      assert.equal(report.preview.posts, 15);
      assert.equal(report.resume.posts, 15);
      const preflights = Object.values(report).reduce((n,m)=>n+m.preflights,0);
      assert.ok(preflights >= 1 && preflights <= 2, JSON.stringify(report));
      const before = trace.length;
      const results = await page.evaluate(async () => {
        const a = new AbortController();
        const first = Cloud.request("list", { after: "cancel" }, true, a.signal).catch(error => error.name);
        const second = Cloud.request("list", { after: "cancel" });
        a.abort();
        const survivor = await second;
        await Cloud.request("list", { after: "cancel" });
        return [await first, survivor];
      });
      assert.deepEqual(results, ["AbortError", [{ record: "fixture" }]]);
      assert.equal(trace.slice(before).filter(op => op === "contract_archive:list").length, 2);
      const files = await page.evaluate(async () => {
        const preview = recordId => Cloud.materialize({data:{companyId:"dummy", recordId},cloudRevision:"fixture"},new AbortController().signal);
        const signed = await preview("signed"), unsigned = await preview("unsigned"), missing = await preview("missing");
        return [signed.signed, await signed.file.text(), unsigned.signed, unsigned.file, missing.file];
      });
      assert.deepEqual(files, [true, "%PDF-dummy", false, null, null]);
      legacyFile = true;
      const legacy = await page.evaluate(async () => {
        const result = await Cloud.materialize({data:{companyId:"dummy", recordId:"unsigned"},cloudRevision:"fixture"},new AbortController().signal);
        return [result.signed, result.file];
      });
      legacyFile = false;
      assert.deepEqual(legacy, [false, null]);
      const scopes = trace.length;
      await page.evaluate(() => Promise.all([
        Cloud.request("list", { company: "dummy", after: "scope" }),
        Cloud.request("list", { company: "another", after: "scope" }),
      ]));
      assert.equal(trace.slice(scopes).filter(op => op === "contract_archive:list").length, 2);
      const sessions = trace.length;
      await page.evaluate(async () => {
        const token = Cloud.tokens.access_token;
        const first = Cloud.request("list", { after: "token-scope" });
        Cloud.tokens.access_token = "separate-staff-token";
        try { await Promise.all([first, Cloud.request("list", { after: "token-scope" })]); }
        finally { Cloud.tokens.access_token = token; }
      });
      assert.equal(trace.slice(sessions).filter(op => op === "contract_archive:list").length, 2);
      const index = trace.length;
      await page.evaluate(() => Cloud.request("number"));
      assert.deepEqual(trace.slice(index), ["/auth/v1/user","contract_number:number"]);
      const request = (params, token) => fetch(edge.url, {
        method: "POST",
        headers: { Origin: allowedOrigin, "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
        body: JSON.stringify(params),
      });
      const rotation={username:"rotating",password:"old-staff-password"};
      const gate=await request({action:"login",...rotation});
      assert.deepEqual(await gate.json(),{passwordChangeRequired:true});
      assert.equal((await request({action:"refresh",refresh_token:"old-refresh"})).status,401);
      for(const next of ["abc123","123456789","abcdefgh","old-staff-password"]){
        assert.equal((await request({...rotation,action:"rotate_password",newPassword:next})).status,400);
      }
      assert.equal((await request({...rotation,action:"rotate_password",newPassword:"حساب٢٠٢٦جديد"})).status,200);
      console.log("PASS scheduled login, stale refresh and forced password policy");
      for(const value of ["12345678","abcdefgh","!!!!!!!!","1234567"]){
        const response=await request({action:"password",current:"current-fixture",password:value},"staff");
        assert.equal(response.status,value.length===8?200:400);
      }
      assert.equal((await request({action:"rename_self",current:"wrong-current"},"staff")).status,400);
      const invalidStart=trace.length;
      for(const data of [
        {contractType:"installment",total:"0",count:"0"},
        {contractType:"installment",total:"10000000",payment:"5000000",count:"3",firstDate:"2027-01-17"},
        {contractType:"cash",total:"10000000",cashPayments:[{amount:"1000000",date:""}]},
      ]){
        const response=await request({action:"issue",company:"dummy",record:"bad-issue",config:{},data},"staff");
        assert.equal(response.status,400);
      }
      assert(!trace.slice(invalidStart).includes("contract_archive:issue"));
      const issueStart=trace.length;
      await page.evaluate(async()=>{
        window.cfg={sharedRevision:"c".repeat(64)+":0",design:{artwork:"x".repeat(3300000)}};
        return Cloud.issue({companyId:"dummy",recordId:"issue-test",contractType:"cash",contractDate:"2026-12-17",total:"10000000",cashReceived:"10000000"});
      });
      assert.equal(trace.slice(issueStart).filter(op=>op==="workspace_tools:agent_gate").length,1);
      assert.equal(trace.slice(issueStart).filter(op=>op==="contract_archive:issue").length,1);
      assert.ok(!trace.slice(issueStart).some(op=>op.includes("file")||op.includes("download")||op.includes("/storage/")||op==="contract_archive:list"));
      for (const [action, token, record, httpStatus] of [
        ["list", "staff", "", 200], ["list", undefined, "", 401], ["list", "revoked", "", 401], ["list", "agent", "", 403],
        ["forms_list", "agent", "", 403], ["number", "agent", "", 403], ["issue", "agent", "", 403],
        ["file", "staff", "other-branch", 403],
      ]) {
        const old = trace.length;
        const response = await request({ action, record, purpose: "signed_pdf", fallbackGenerated: true }, token);
        assert.equal(response.status, httpStatus, action);
        assert.equal(response.headers.get("cache-control"), "no-store");
        await response.arrayBuffer();
        if (action === "file") {
          assert.equal(trace.slice(old).filter(op => op === "contract_archive:download").length, 1);
          assert.ok(!trace.slice(old).some(op => op.startsWith("/storage/")));
        }
      }
      const pages = "https://bakheet-contracts.pages.dev";
      await Promise.all([allowedOrigin, pages, allowedOrigin, pages].map(async Origin => {
        const allowed = await fetch(edge.url, {method:"OPTIONS", headers:{Origin}});
        assert.equal(allowed.status, 204);
        assert.equal(allowed.headers.get("access-control-max-age"), "300");
        assert.equal(allowed.headers.get("access-control-allow-origin"), Origin);
        assert.equal(allowed.headers.get("vary"), "Origin");
        const session = await fetch(edge.url, {method:"POST", headers:{Origin,"Content-Type":"application/json"},
          body:JSON.stringify({action:"session"})});
        assert.equal(session.status, 401);
        assert.equal(session.headers.get("access-control-allow-origin"), Origin);
      }));
      for (const Origin of ["https://other.invalid", "null", pages+".invalid", "https://preview.bakheet-contracts.pages.dev"]) {
        const denied = await fetch(edge.url, {method:"OPTIONS",headers:{Origin}});
        assert.equal(denied.status, 403);
        assert.equal(denied.headers.get("access-control-max-age"), null);
        assert.equal(denied.headers.get("access-control-allow-origin"), null);
      }
      console.log("PASS independent GitHub and Cloudflare production origins, isolated CORS headers and rejected previews");
      console.log("PASS request sharing, authorization, eight-character passwords, data-only issuance, and signed/unsigned previews");
    }
    return report;
  } finally {
    await context?.close();
    site?.close(); proxy?.close(); edge?.close(); upstream.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    const ref = process.argv[2] === "--compare" ? process.argv[3] : null;
    if (ref) console.log("BASELINE", JSON.stringify(await run(browser, ref)));
    console.log("CANDIDATE", JSON.stringify(await run(browser)));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
