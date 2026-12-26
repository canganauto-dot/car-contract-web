// Exercise the production browser boundary with isolated local assets and synthetic identities.
const assert = require("node:assert/strict"),
  path = require("node:path"),
  fs = require("node:fs");
const origin = "https://bakheet-contracts.pages.dev",
  root = path.resolve(process.env.CONTRACT_TEST_BUILD || "work/cf-demo");
const { chromium, firefox } = require("playwright");
(async () => {
  const { default: gateway } = await import("../cloudflare/gateway.mjs");
  const browser = await (
    process.env.TEST_FIREFOX ? firefox : chromium
  ).launch();
  try {
    const context = await browser.newContext({ serviceWorkers: "block" }),
      page = await context.newPage(),
      errors = [];
    page.setDefaultTimeout(10000);
    page.on("pageerror", (e) => errors.push(e.message));
    const account = {
      userId: "test-admin",
      name: "مدير الاختبار",
      formsWorkspace: true,
      companies: [
        {
          id: "bakheet",
          name: "لؤلؤة البخيت",
          role: "administrator",
          department: "contracts",
          sharedBrand: true,
          branches: [{ id: "b", name: "الدورة" }],
          branchRoles: {},
        },
      ],
    };
    const alerts = Array.from({ length: 13 }, (_, i) => ({
      id: String(20 - i),
      kind: ["published", "approved", "updated", "rejected"][i % 4],
      created_at: new Date().toISOString(),
      branch: "الدورة",
      details: {
        publisher: "منظم تجريبي",
        car: "مركبة",
        vin: "secret-VIN",
        price: 440000,
      },
    }));
    const actions = [];
    const staticHeaders = Object.fromEntries(
      fs
        .readFileSync(path.join(root, "_headers"), "utf8")
        .trim()
        .split("\n")
        .slice(1)
        .map((line) => {
          const colon = line.indexOf(":");
          return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
        }),
    );
    let refuse = false, unavailable = false;
    let access = "a".repeat(64),
      refresh = "b".repeat(64);
    const env = {
      BAKHEET: {
        requestOperation(p, bearer) {
          actions.push(p.action);
          if (p.action === "login" && refuse)
            return Response.json(
              { error: "محاولات دخول كثيرة. أعد المحاولة بعد 15 دقيقة." },
              { status: 429, headers: { "Retry-After": "900" } },
            );
          if (p.action === "rename_self")
            return Response.json({error:"confirmation required"}, {status:401});
          if (p.action === "refresh") {
            if (unavailable) return Response.json({error:"busy"}, {status:503});
            if (p.refresh_token !== refresh)
              return Response.json({ error: "refresh" }, { status: 401 });
            access = crypto.randomUUID().replaceAll("-", "").repeat(2);
            refresh = crypto.randomUUID().replaceAll("-", "").repeat(2);
          } else if (p.action !== "login" && bearer !== access)
            return Response.json({ error: "session" }, { status: 401 });
          const answer = {
            access_token: access,
            refresh_token: refresh,
            expires_at: Date.now() / 1000 + 3600,
            account,
          };
          const fixtures = {
            login: answer,
            refresh: answer,
            session: account,
            layout_revision: "0",
            layouts: { revision: "0", layouts: {} },
            template_catalog: [],
            diagnostic_report: true,
            diagnostic_list: [],
            paper_fields: {},
            list: [],
            agent_directory: [],
            alerts,
            form_sellers: [],
            forms_list: [],
          };
          return Response.json(fixtures[p.action] ?? true);
        },
      },
    };
    await context.route("**/*", async (route) => {
      const req = route.request(),
        u = new URL(req.url());
      if (u.origin !== origin) return route.abort();
      if (u.pathname === "/api/contract-access") {
        const res = await gateway.fetch(
          new Request(req.url(), {
            method: "POST",
            headers: {
              ...(await req.allHeaders()),
              "cf-connecting-ip": "192.0.2.14",
            },
            body: req.postDataBuffer(),
          }),
          env,
        );
        return route.fulfill({
          status: res.status,
          headers: Object.fromEntries(res.headers),
          body: Buffer.from(await res.arrayBuffer()),
        });
      }
      const file = path.resolve(
        root,
        decodeURIComponent(u.pathname.slice(1)) || "index.html",
      );
      if (!file.startsWith(root + path.sep)) return route.abort();
      await route
        .fulfill({ path: file, headers: staticHeaders })
        .catch(() => route.fulfill({ status: 404 }));
    });
    try {
      await page.goto(origin);
      await page.locator("[name=username]").fill("admin");
      await page.locator("[name=password]").fill("test");
      await page.locator("[name=remember]").check({ force: true });
      await page
        .getByRole("button", { name: "تسجيل الدخول", exact: true })
        .click();
      const ready = () =>
        page.waitForFunction(
          () =>
            typeof startReady !== "undefined" &&
            startReady &&
            SalesForms.listing,
        );
      await ready();
      for (const step of ["login", "refresh", "reload"]) {
        if (step === "refresh")
          await page.evaluate(() => Cloud.renew(99999999));
        if (step === "reload") {
          await page.reload();
          await ready();
        }
        const stored = await page.evaluate(() =>
          JSON.stringify([document.cookie, localStorage, sessionStorage]),
        );
        assert(!stored.includes(access) && !stored.includes(refresh));
        const session = (await context.cookies()).find((c) =>
          c.name.startsWith("__Host-bakheet-"),
        );
        assert(
          session.httpOnly &&
            session.secure &&
            session.sameSite === "Strict" &&
            session.value.startsWith(access + "."),
        );
      }
      assert.equal(actions.filter((a) => a === "login").length, 1);
      console.log(
        "PASS cookie login, isolated session storage, renewal and page reload",
      );
      // A stale access cookie can still have a valid refresh credential.
      const refreshCount = () => actions.filter(a => a === "refresh").length;
      const savedLogin = () => page.evaluate(() =>
        JSON.parse(localStorage.getItem("contract-auth")),
      );
      const initial = await savedLogin();
      const other = await context.newPage();
      await other.goto(origin);
      await other.waitForFunction(() => typeof startReady !== "undefined" && startReady && SalesForms.listing);
      let before = refreshCount();
      access = "e".repeat(64);
      const check = tab => tab.evaluate(() => Cloud.request("session").then(s => s.userId));
      assert.deepEqual(await Promise.all([check(page),check(other),check(page)]),
        ["test-admin","test-admin","test-admin"]);
      assert.equal(refreshCount(),before+1);
      const current = await savedLogin();
      assert.equal(initial.access_token,current.access_token);
      assert.notEqual(initial.generation,current.generation);
      assert.equal(actions.filter(a => a === "login").length,1);
      await other.close();
      console.log("PASS expired access across two tabs refreshes once under the same login");

      for (const action of ["file", "ownership_file"]) {
        before = refreshCount();
        access = "e".repeat(64);
        const size = await page.evaluate(async (action) => {
          const file = action === "file"
            ? await Cloud.file({data:{companyId:"bakheet",recordId:"test"},cloudRevision:"rev"}, "signed_pdf")
            : await OwnershipOutput.signed({company:"bakheet",id:"test",revision:"rev"});
          return file.size;
        }, action);
        assert.ok(size > 0);
        assert.equal(refreshCount(), before + 1);
        assert.equal(actions.filter(a => a === action).length, 2);
        assert.equal((await savedLogin()).access_token, initial.access_token);
      }
      console.log("PASS signed document and transfer downloads recover from expired access");

      before = refreshCount();
      const badPassword = await page.evaluate(async () => {
        try { await Cloud.request("rename_self",{current:"incorrect"}); }
        catch (error) { return error.status; }
      });
      assert.equal(badPassword,401);
      assert.equal(refreshCount(),before);
      assert.equal(actions.filter(a=>a==="rename_self").length,1);
      assert.equal((await savedLogin()).access_token,initial.access_token);
      console.log("PASS failed password confirmation does not retry or sign out");

      unavailable = true;
      access = "f".repeat(64);
      const failure = await page.evaluate(async () => {
        try { await Cloud.request("session"); }
        catch (error) { return error.status; }
      });
      assert.equal(failure,503);
      assert.ok((await savedLogin()).rotation);
      unavailable = false;
      await page.reload();
      await ready();
      assert.equal((await savedLogin()).access_token, initial.access_token);
      assert.equal((await savedLogin()).rotation, undefined);
      assert.equal(actions.filter(a=>a==="login").length,1);
      console.log("PASS interrupted renewal keeps remembered login through recovery and reload");
      await page.locator("#workspaceHeader .inbox-toggle").click();
      await page.waitForFunction(
        () =>
          document.querySelectorAll("#accountInbox .inbox-entry").length === 10,
      );
      const inbox = page.locator("#accountInbox");
      assert(!/secret-VIN|440,?000/.test(await inbox.innerText()));
      // Ordinary tabs must not offer a second device subscription.
      assert.equal(await inbox.locator("nav button").count(), 0);
      assert.equal(await inbox.locator("nav").innerText(),"إشعارات الجهاز متاحة من التطبيق المثبّت فقط.");
      if (process.env.TEST_SCREENSHOTS)
        await inbox.screenshot({ path: "work/inbox-qa.png" });
      await inbox.locator(".inbox-more").click();
      assert.equal(await inbox.locator(".inbox-entry").count(), 13);
      await page.keyboard.press("Escape");
      console.log("PASS compact notifications and show more");
      await page
        .locator(".bk-rail")
        .getByRole("button", { name: "الإعدادات", exact: true })
        .click();
      await page.locator("#settingsDrawer").waitFor({ state: "visible" });
      await page
        .locator("#settingsTabs .settings-link:visible")
        .first()
        .click();
      await page.evaluate(() => {
        const details = document.querySelector(
          "#settingsContent .settings-option:not([hidden])",
        );
        const block = document.createElement("div");
        block.style.height = "2400px";
        block.className = "long-fixture";
        details.append(block);
        const last = document.createElement("button");
        last.id = "last-control";
        last.textContent = "حفظ";
        $("settingsContent").append(last);
      });
      const middleY = page.viewportSize().height / 2;
      const { left, right } = await page
        .locator("#settingsContent .settings-layout")
        .first()
        .evaluate((group) => {
          const { left, right } = group.getBoundingClientRect();
          $("settingsContent").scrollTop = 0;
          return { left, right };
        });
      const screenWidth = page.viewportSize().width;
      assert(left > 0 && Math.abs(left - (screenWidth - right)) < 20, "settings stay centered with scrollable margins");
      await page.mouse.move(left / 2, middleY);
      await page.mouse.wheel(0, 600);
      await page.waitForFunction(() => $("settingsContent").scrollTop > 200);
      await page.mouse.move((screenWidth + right) / 2, middleY);
      await page.mouse.wheel(0, -900);
      await page.waitForFunction(() => $("settingsContent").scrollTop === 0);
      console.log("PASS settings scroll from both side margins");
      await page.locator("#settingsContent").hover();
      await page.mouse.wheel(0, 750);
      await page.waitForFunction(() => $("settingsContent").scrollTop > 200);
      for (const [width, height, z] of [
        [1280, 720, 1],
        [390, 660, 1.25],
        [844, 390, 0.9],
        [1440, 900, 1.3],
      ]) {
        await page.setViewportSize({ width, height });
        await page.evaluate(
          (z) => document.documentElement.style.setProperty("--ui-scale", z),
          z,
        );
        await page.waitForTimeout(220);
        const layout = await page.evaluate(() => {
          const sc = $("settingsContent");
          sc.scrollTop = sc.scrollHeight;
          const last = $("last-control").getBoundingClientRect(),
            header = $("workspaceHeader").getBoundingClientRect();
          return {
            height: sc.clientHeight,
            total: sc.scrollHeight,
            fixture: sc.querySelector(".long-fixture")?.offsetHeight,
            overflow: getComputedStyle(sc).overflowY,
            scroll: sc.scrollTop,
            top: last.top,
            bottom: last.bottom,
            header: header.bottom,
          };
        });
        assert(
          layout.scroll > 500 &&
            layout.overflow === "auto" &&
            layout.top > layout.header &&
            layout.bottom <= height + 1,
          JSON.stringify({ width, height, z, layout }),
        );
      }
      console.log(
        "PASS settings bottom reachable portrait, landscape, desktop and UI scaling",
      );
      await page
        .evaluate(() => Cloud.logout())
        .catch((e) => {
          if (!/destroyed|navigation/.test(e.message)) throw e;
        });
      await page.locator("[name=username]").waitFor();
      assert(
        !(await context.cookies()).some((c) =>
          c.name.startsWith("__Host-bakheet-"),
        ),
      );
      assert.deepEqual(errors, []);
      console.log("PASS sign out clears cookie");
      refuse = true;
      await page.locator("[name=username]").fill("admin");
      await page.locator("[name=password]").fill("wrong");
      await page
        .getByRole("button", { name: "تسجيل الدخول", exact: true })
        .click();
      await page
        .getByText(/محاولات دخول كثيرة.*15 دقيقة/)
        .first()
        .waitFor();
      assert(
        !(await context.cookies()).some((c) =>
          c.name.startsWith("__Host-bakheet-"),
        ),
      );
      console.log("PASS lockout feedback, no new cookie");
      refuse = false;
      await page.evaluate(
        ({ access, refresh }) =>
          sessionStorage.setItem(
            "contract-auth",
            JSON.stringify({
              userId: "test-admin",
              access_token: access,
              refresh_token: refresh,
              expires_at: Date.now() / 1000 + 3000,
            }),
          ),
        { access, refresh },
      );
      await page.reload();
      await ready();
      const after = await page.evaluate(() =>
        JSON.parse(sessionStorage.getItem("contract-auth")),
      );
      assert(
        after.cookie &&
          !after.refresh_token &&
          after.access_token.startsWith("cookie."),
      );
      const cookie = (await context.cookies()).find((c) =>
        c.name.startsWith("__Host-bakheet-"),
      );
      assert(cookie.httpOnly && cookie.expires < 1);
      console.log(
        "PASS migration from a previous session without persisting a temporary login",
      );
      assert.deepEqual(errors, []);
    } catch (e) {
      console.log(
        errors.slice(0, 4),
        actions.slice(-15),
        await page
          .locator("body")
          .innerText()
          .then((t) => t.slice(0, 190)),
      );
      throw e;
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
