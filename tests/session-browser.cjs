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
    let refuse = false;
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
          if (p.action === "refresh") {
            if (p.refresh_token !== refresh)
              return Response.json({ error: "refresh" }, { status: 401 });
            access = "c".repeat(64);
            refresh = "d".repeat(64);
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
      await page.locator("#workspaceHeader .inbox-toggle").click();
      await page.waitForFunction(
        () =>
          document.querySelectorAll("#accountInbox .inbox-entry").length === 10,
      );
      const inbox = page.locator("#accountInbox");
      assert(!/secret-VIN|440,?000/.test(await inbox.innerText()));
      assert.equal(await inbox.locator("nav button:visible").count(), 1);
      if (process.env.TEST_SCREENSHOTS)
        await inbox.screenshot({ path: "work/inbox-qa.png" });
      await inbox.locator(".inbox-more").click();
      assert.equal(await inbox.locator(".inbox-entry").count(), 13);
      await page.keyboard.press("Escape");
      console.log("PASS compact notifications and show more");
      await page
        .locator("#workspaceHeader")
        .getByRole("button", { name: "الأدوات والإعدادات" })
        .click();
      await page.locator("#settingsDrawer").waitFor({ state: "visible" });
      await page
        .locator("#settingsContent .settings-option>summary:visible")
        .first()
        .click();
      await page.evaluate(() => {
        const details = document.querySelector(
          "#settingsContent .settings-option[open]",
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
