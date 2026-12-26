const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const serve = require("./server.cjs");
const path = require("node:path");

(async () => {
  const web = await serve(process.env.CONTRACT_TEST_BUILD || path.resolve("dist"), { sampleFaces: "missing" });
  const browser = await chromium.launch({ channel: process.env.TEST_BROWSER_CHANNEL || "msedge" });
  try {
    const page = await browser.newPage({ viewport: { width: 1540, height: 925 } }),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(9000);
    await page.goto(web.url);
    await page.waitForFunction(() => typeof startReady !== "undefined" && startReady);
    await page.evaluate(async () => {
      if ($("setupDialog").open) $("setupDialog").close();
      await Services.createContract(4);
      await App.enter();
    });
    const action = (name) => page.locator('[data-action="' + name + '"]').click();
    const count = (key) => page.locator("#bookInput-" + key).count();
    const add = (key) =>
      page.evaluate((key) => {
        const node = App.create("text");
        node.html = "{{" + key + "}}";
        node.y = 63;
        App.render();
        App.select(node.id);
        return node.id;
      }, key);
    const choose = await page.evaluate(() => {
      const n = App.create("text");
      n.html = "";
      App.render();
      return n.id;
    });
    await page.locator("#insertVariable").selectOption("guarantorPhone");
    assert.equal(await count("guarantorPhone"), 1);
    await action("delete");
    assert.equal(await count("guarantorPhone"), 0);
    assert(!(await page.evaluate((id) => !!App.element(id), choose)));
    console.log("PASS adding a variable from the editor menu then deleting its box");

    const id = await add("qaTemporary");
    assert.equal(await count("qaTemporary"), 1);
    await action("duplicate");
    await action("delete");
    assert.equal(await count("qaTemporary"), 1);
    await page.evaluate((id) => {
      App.select(id);
      App.editText(id);
    }, id);
    await action("delete");
    assert.equal(await count("qaTemporary"), 0);
    await action("undo");
    assert.equal(await count("qaTemporary"), 1);
    await action("redo");
    assert.equal(await count("qaTemporary"), 0);
    await page.evaluate(async () => {
      App.leave();
      await App.draftQueue;
      await App.enter();
    });
    assert.equal(await count("qaTemporary"), 0);
    assert(!(await page.evaluate((id) => !!App.element(id), id)));
    console.log("PASS actual delete, last use, undo, redo and draft reopen");

    await page.evaluate(() => {
      const catalog = (cfg.design.documentLayouts[SheetLibrary.catalogScope] ||= { pages: [] });
      catalog.variableRules = {
        qaOther: { source: "input", label: "مدخل آخر" },
        qaNested: { source: "input", label: "مدخل" },
        qaWrapper: { source: "text", label: "نص", text: "قبل {{qaNested}}" },
      };
      const node = App.create("text");
      node.html = "<b>{{qaWr</b>apper}}";
      App.render();
      const copy = App.create("shape");
      copy.html = "{{qaOther}}";
      App.render();
      App.selection = new Set([node.id, copy.id]);
      App.drawSelection();
      App.inspector();
    });
    assert.equal(await count("qaNested"), 1);
    assert.equal(await count("qaOther"), 1);
    await action("delete");
    assert.equal(await count("qaNested"), 0);
    assert.equal(await count("qaOther"), 0);
    const table = await page.evaluate(() => {
      const node = App.create("table");
      node.html = "<table><tr><td>{{qaNested}}</td><td>{{qaOther}}</td></tr></table>";
      App.render();
      App.editText(node.id, 0);
      App.editing.element.textContent = "نص";
      App.commitText();
      return node.id;
    });
    assert.equal(await count("qaNested"), 0);
    assert.equal(await count("qaOther"), 1);
    await page.evaluate((id) => {
      App.select(id);
      App.tableId = id;
      App.cells = [1];
      App.action("delete");
    }, table);
    assert.equal(await count("qaOther"), 0);
    assert.deepEqual(await page.evaluate(() => [App.tableId, App.cells]), [null, []]);
    console.log("PASS grouped boxes, nested references, split markup and table edits");

    const keyboard = await add("qaKeyboard");
    await page.locator("#variableLabel").focus();
    await page.locator('#pages [data-node="' + keyboard + '"]').click({ position: { x: 10, y: 9 } });
    await page.keyboard.press("Delete");
    assert.equal(await count("qaKeyboard"), 0);
    await page.evaluate(() => {
      const n = App.current().nodes.find((n) => n.id === "book-branch-4");
      App.select(n.id);
      App.action("delete");
      App.render();
    });
    assert(!(await page.evaluate(() => !!App.element("book-branch-4"))));
    assert.equal(await count("branch"), 1);
    console.log(
      "PASS keyboard after inspector focus and removal of auto-placed branch without losing branch assignment",
    );

    // Exercise the actual contenteditable path on a book based on the dealer transfer sheet.
    await page.evaluate(() => {
      const sheet = App.current();
      sheet.sheetCode = "sheet-12004nim";
      if (!sheet.nodes.some(n => n.html?.includes("{{buyer}}")))
        sheet.nodes.push(BookModels.text("qa-buyer","المشتري","{{buyer}}",30,95,132,10));
      App.render();
      App.select("nim-dealer-name");
      App.editText("nim-dealer-name");
    });
    await page.keyboard.press("Backspace");
    await page.keyboard.insertText("النص البديل");
    await page.evaluate(() => {
      App.commitText();
      App.render();
      App.render();
    });
    const dealerBoxes = () => page.evaluate(() => App.current().nodes
      .filter(n => n.id === "nim-dealer-name").map(n => n.html));
    assert.deepEqual(await dealerBoxes(), ["النص البديل"]);
    assert.equal(await count("externalBuyer"), 0);
    await action("undo");
    assert.deepEqual(await dealerBoxes(), ["{{externalBuyer}}"]);
    await action("redo");
    await page.evaluate(async () => {
      App.leave();
      await App.draftQueue;
      await App.enter();
    });
    assert.deepEqual(await dealerBoxes(), ["النص البديل"]);
    assert.equal(await count("externalBuyer"), 0);
    console.log("PASS clearing only the dealer token keeps one edited box, including after undo, redo and reopen");

    const nim = await page.evaluate(() => {
      const p = { id: 12004, nodes: [{ id: "customer", html: "{{buyer}}", x: 10, y: 40, w: 130 }] };
      BookModels.nim(p);
      const old = p.nodes.find((n) => n.id === "nim-dealer-name");
      const legacy = clone(p);
      legacy.nodes.push(...clone(legacy.nodes.slice(1)));
      legacy.nodes[2].html = "حرّره المستخدم";
      BookModels.nim(legacy);
      if (legacy.nodes.length !== 3 || legacy.nodes[2].html !== "حرّره المستخدم") return [];
      p.nodes = p.nodes.filter((n) => n !== old);
      FieldStudio.removedFrom(p, documentVariables({ nodes: [old] }));
      BookModels.nim(p);
      BookModels.nim(p);
      return p.nodes.map((n) => n.id);
    });
    assert.deepEqual(nim, ["customer", "nim-dealer-title"]);

    const settlement = await page.evaluate(async () => {
      App.leave();
      await Services.createContract(184105);
      await App.enter();
      App.page = -1;
      App.select("schedule-meta");
      App.action("delete");
      const removed = !App.displayPages.find((p) => p.id === -1).nodes.some((n) => n.id === "schedule-meta");
      App.undo();
      const restored = App.displayPages.find((p) => p.id === -1).nodes.some((n) => n.id === "schedule-meta");
      App.undo(true);
      App.leave();
      await App.draftQueue;
      await App.enter();
      const reopened = App.displayPages.find((p) => p.id === -1);
      return [
        removed,
        restored,
        reopened.nodes.some((n) => n.id === "schedule-meta"),
        Schedule.template({}).nodes.some((n) => n.id === "schedule-meta"),
      ];
    });
    assert.deepEqual(settlement, [true, true, false, true]);
    console.log("PASS dealer migration and settlement reverse isolated from ordinary schedules");

    await page.evaluate(async () => {
      App.leave();
      await Services.createContract(4);
      await FillLayout.open();
    });
    const panel = page.locator(".book-order-editor");
    await panel.getByLabel("الخانة المحددة").selectOption("buyer");
    await panel.getByRole("button", { name: "إزالة من الملء" }).click();
    assert.equal(await count("buyer"), 0);
    assert(await page.evaluate(() => App.displayPages.some((p) => documentVariables(p).has("buyer"))));
    await panel.getByRole("button", { name: "إعادة إلى الملء" }).click();
    assert.equal(await count("buyer"), 1);
    await panel.getByRole("button", { name: "رجوع" }).click();
    await panel.waitFor({ state: "detached" });
    console.log("PASS hiding and restoring only the book input preserves its box");
    const actual = await page.evaluate(async () => {
      await Services.createContract();
      const scope = ContractTemplates.scopeKey();
      const design = cfg.design;
      const layout = ContractTemplates.scoped(design, scope);
      const main = layout.pages.find((p) => p.id === 1);
      const extra = { ...main.nodes.find((n) => n.type === "text"), id: "last-field", html: "{{qaNested}}" };
      main.nodes.push(extra);
      const template = layout.pages.find((p) => p.id === 4);
      template.nodes.push({ ...extra, id: "other-use", html: "{{qaWrapper}}" });
      const save = () => {
        cfg.design = { ...design, documentLayouts: { ...design.documentLayouts, [scope]: clone(layout) } };
        return FormPaper.layout({ data: d }, { contract: true })
          .flat()
          .filter((f) => f.kind === "field" && f.key === "bookValues.qaNested").length;
      };
      const drop = (page, id) => {
        const old = page.nodes.find((n) => n.id === id);
        page.nodes = page.nodes.filter((n) => n !== old);
        FieldStudio.removedFrom(page, documentVariables({ nodes: [old] }));
      };
      const result = [save()];
      drop(main, extra.id);
      result.push(save());
      drop(template, "other-use");
      result.push(save());
      main.nodes.push(extra);
      result.push(save());
      return result;
    });
    assert.deepEqual(actual, [1, 1, 0, 1]);
    console.log("PASS contract input retained until last direct or indirect use and restored on reinsertion");
    // Historical copies of a linked sheet in an inactive slot are not live uses.
    await page.evaluate(async () => {
      const layouts = cfg.design.documentLayouts;
      const old = {
        ...clone(layouts["contract:installment"].pages.find((p) => p.id === 1)),
        nodes: [{ id: "stale", type: "text", html: "{{qaOther}}" }],
      };
      layouts["book:991199"] = { pages: [old] };
      await VariableStudio.open("qaOther");
    });
    const studio = page.locator("#variableStudio");
    await studio.locator('[name="remove"]').click();
    await page.locator("#feedbackDialog .delete-hold").click({delay:1700});
    await page.waitForFunction(() => !FieldStudio.fields().qaOther);
    await studio.locator('[name="close"]').click();
    await studio.waitFor({ state: "detached" });
    await page.evaluate(() => VariableStudio.open("qaNested"));
    await studio.locator('[name="remove"]').click();
    assert.match(await studio.locator('[name="status"]').textContent(), /يستخدمه المتغير/);
    assert.equal(await page.locator("#feedbackDialog[open]").count(), 0);
    console.log("PASS unused definition removable despite stale copies and linked dependency protected");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    web.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
