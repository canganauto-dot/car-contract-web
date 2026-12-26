import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { chromium, firefox } from "playwright";
import gateway from "../gateway.mjs";
import { operation } from "../worker/operations.mjs";
import { upload } from "../worker/upload.mjs";
const root = resolve(process.env.CONTRACT_TEST_BUILD || "work/cf-demo");
const origin = "https://bakheet-contracts.pages.dev";

export async function openLogin(t, DB, {delay=0,agentArchive=false}={}) {
  const objects=new Map();
  const env = { DB, WRITE_MODE: "enabled",ARCHIVE:{
    async put(key,bytes){if(objects.has(key))return null;objects.set(key,bytes);return {size:bytes.byteLength};},
    async get(key){const bytes=objects.get(key);return bytes?{size:bytes.byteLength,arrayBuffer:async()=>bytes}:null;}
  }};
  const errors = [],
    calls = [];
  const binding = {
    async signedPDF(input,bearer,bytes){
      calls.push(input.append?"append":"upload");
      try{return Response.json(await upload(env,bearer,input,bytes));}
      catch(error){errors.push("signedPDF: "+error.message);return Response.json({error:error.message},{status:error.status||500});}
    },
    async requestOperation(input, bearer, address) {
      calls.push(input.action);
      if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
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
  const carImages=new Set();
  await context.route("**/*", async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if(/^\/assets\/(avatars\/|desk\/.*\.webp$)/.test(url.pathname))carImages.add(url.pathname);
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
        (SalesForms.listing||Cloud.agent&&SalesForms.agentRows?.length>0),
    );
  await page.goto(agentArchive?origin+"/?agent-archive":origin);
  return {page, ready, errors, calls,objects,carImages};
}

export async function signIn(t, DB, username, password, options) {
  const session = await openLogin(t,DB,options);
  const {page,ready}=session;
  await page.locator("[name=username]").fill(username);
  await page.locator("[name=password]").fill(password);
  await page.locator("[name=remember]").check({ force: true });
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await ready();
  return session;
}
