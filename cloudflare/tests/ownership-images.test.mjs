import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { staging } from "./db.mjs";
import { transfers } from "../worker/ownership.mjs";

const image = (binding, slot) => ({ type: "image", binding, slot, src: "private-stale" });
const company = {
  id: "imad",
  name: "العماد",
  background: "issued-paper",
  imageValues: {
    headerLogo: "issued-logo",
    letterhead: "private-old-paper",
    stamp: "issued-stamp",
    unused: "private-other-sheet",
  },
};

async function open(t, data, nodes, config = {}) {
  const db = staging(t);
  db.db.exec(
    "UPDATE app__company_memberships SET department='agent' WHERE employee_id='demo';" +
    "UPDATE app__contracts SET kind='letter' WHERE id='doc';" +
    "INSERT INTO contract_private__transfer_prints VALUES('rev',12001,'Transfer','unit');",
  );
  const layout = {
    companies: [{ id: "bakheet", background: "private-owner" }, company],
    design: {
      pages: [
        { id: 12001, nodes },
        { id: 12002, nodes: [image("companySlot", "unused"), image("vehicleSlot", "other")] },
      ],
    },
    ...config,
  };
  db.db.prepare("INSERT INTO contract_private__print_layouts VALUES('test',X'01',?)")
    .run(JSON.stringify(layout));
  db.db.prepare("UPDATE app__revisions SET custom_fields=?,print_layout_digest=X'01' WHERE id='rev'")
    .run(JSON.stringify({ standaloneBook: "12001", printCompanyId: company.id, ...data }));
  const packet = await transfers(db, "demo", { action: "ownership_open", company: "bakheet", id: "unit" });
  assert.doesNotMatch(JSON.stringify(packet), /private/);
  return packet;
}

// Exercise the actual image resolver in the agent preview with a different live catalog.
const browser = ["contract-math.js", "app-state.js", "branch-brands.js", "transfer-letter.js",
  "image-library.js", "ownership-output.js"]
  .map((file) => readFileSync(new URL("../../" + file, import.meta.url), "utf8"))
  .join("\n");
function preview(packet) {
  const sources = [];
  const live = {
    companies: ["imad", "bakheet"].map((id) => ({
      id, background: "live-paper", imageValues: {headerLogo: "live-logo", stamp: "live-stamp"},
    })),
    deletedCompanyImageSlots: ["stamp"],
    vehicleImages: {changan: {receipt: "live-car"}, deepal: {receipt: "live-car"}},
    cars: [],
  };
  const element = () => ({dataset: {}, append() {}});
  runInNewContext(browser + String.raw`
    const before = cfg;
    const App = { renderNode(node) { sources.push(Images.source(node)); } };
    OwnershipOutput.papers(packet);
    assert.equal(cfg, before);
  `, {
    assert, packet, sources, ContractSeed: { config: live }, SmartTables: {}, ctx: {},
    document: { createDocumentFragment: element, createElement: element },
  });
  return sources;
}

test("agent gets only issued print-company and resolved vehicle slots", async (t) => {
  const car = { name: "إس ٧", aliases: ["اس_07"], brand: "deepal", id: "car-issued" };
  const packet = await open(t, { car: "ديبال إس-۰۷", brand: "auto" }, [
    image("company"),
    image("companySlot", "headerLogo"),
    image("companySlot", "stamp"),
    image("receipt"),
    image("companySlot", "maintenanceChangan"),
    image("vehicleSlot", "custom"),
    {type: "image", src: "static"},
  ], {
    vehicleImageModels: [car],
    cars: [{ ...car, id: "car-other" }],
    vehicleImages: {
      deepal: { receipt: "private-default", maintenance: "issued-brand", custom: "private-suppressed" },
      "car:car-issued": { receipt: "issued-model", custom: "", other: "private-unused" },
      "car:car-other": { receipt: "private-other" },
    },
    vehicleImageHistory: [{ src: "private-history" }],
  });
  assert.equal(packet.brand.id, "imad");
  assert.deepEqual(packet.brand.imageValues, { headerLogo: "issued-logo", stamp: "issued-stamp" });
  assert.deepEqual(packet.vehicleImages, { receipt: "issued-model", maintenance: "issued-brand", custom: "" });
  assert.deepEqual(preview(packet), ["issued-paper", "issued-logo", "issued-stamp", "issued-model", "issued-brand", "", "static"]);
});

test("deleted and explicitly empty company images stay blank across releases", async (t) => {
  const packet = await open(t, {}, [
    image("company"), {...image("companySlot", "headerLogo"), hideEmpty: true}, image("companySlot", "stamp"),
  ], {
    companies: [{...company, background: "", imageValues: {...company.imageValues, stamp: "", headerLogo: "private-removed"}}],
    deletedCompanyImageSlots: ["headerLogo"],
  });
  assert.equal(packet.brand.background, "");
  assert.deepEqual(packet.brand.imageValues, { headerLogo: "", stamp: "" });
  assert.equal(Object.hasOwn(packet, "vehicleImages"), false);
  assert.deepEqual(preview(packet), ["", ""]);
  delete packet.brand;
  assert.deepEqual(preview(packet), ["", ""]);
});

test("unbranded books omit company images and legacy catalogs still supply vehicle slots", async (t) => {
  const packet = await open(t, {bookNoCompany: true, car: "S٧"}, [
    image("company"), image("companySlot", "headerLogo"), image("vehicleSlot", "receipt"),
  ], {
    cars: [{ name: "S7", brand: "deepal", id: "car-old" }],
    vehicleImages: { "car:car-old": { receipt: "legacy-model" } },
  });
  assert.equal(packet.brand.background, "");
  assert.deepEqual(packet.brand.imageValues, {});
  assert.deepEqual(preview(packet), ["legacy-model"]);
});

test("legacy vehicle bindings use the issued manual brand and preserve removals", async (t) => {
  const packet = await open(t, {car: "S07", brand: "changan"}, [
    image("companySlot", "receiptDeepal"), image("maintenance"),
  ], {
    companies: [{ ...company, imageValues: {receiptChangan: "", maintenanceChangan: "old-brand", receiptDeepal: "private-brand"} }],
    assets: {receiptChangan: "private-stock"},
    vehicleImageModels: [{ name: "S07", brand: "deepal", id: "car-other" }],
    vehicleImages: {"car:car-other": {receipt: "private-model"}},
  });
  assert.equal(packet.brand.background, "");
  assert.deepEqual(packet.brand.imageValues, {});
  assert.deepEqual(preview(packet), ["", "old-brand"]);
});


test("a waiver gets only its own archived background, without changing the other company slots", async (t) => {
  const packet = await open(t, { externalBuyerCompany: "signer" }, [
    image("companySlot", "letterhead"),
    { ...image("company"), id: "external-waiver-form" },
    image("companySlot", "headerLogo"),
  ], {
    companies: [company, {id:"signer", background:"waiver-paper", imageValues:{headerLogo:"private-logo"}}],
  });
  assert.deepEqual(preview(packet), ["issued-paper", "waiver-paper", "issued-logo"]);
});
