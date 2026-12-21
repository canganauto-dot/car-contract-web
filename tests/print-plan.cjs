// Exercise the actual selection and ordering logic without a printer or browser.
const fs = require("node:fs"),
  vm = require("node:vm"),
  assert = require("node:assert/strict");
const paper = (page) => ({
  dataset: page === undefined ? {} : { page: String(page) },
  cloneNode() {
    return paper(page);
  },
  classList: { remove() {} },
  style: {},
});
const ctx = vm.createContext({
  document: { createElement: () => paper() },
  Cloud: { canTransfer: () => true, canCreateDocument: () => true },
  SmartTables: { parents: new Map() },
  BookModels: { isSettlement: () => false },
  SheetLibrary: { isAdded: () => false },
  ContractTemplates: { find: () => null },
  CompanySheets: { ids: [9002] },
});
for (const f of [
  "contract-math.js",
  "transfer-letter.js",
  "payment-schedule.js",
  "print-plan.js",
])
  vm.runInContext(fs.readFileSync(f, "utf8"), ctx);
const { PrintPlan, Schedule } = vm.runInContext("({PrintPlan,Schedule})", ctx);

function checkPlan(type, mode, noWarranty, guarantor, paid, include, mask) {
  const list = [1, 2, 3, 4, 5, 6, 7, 8].filter((id, i) => mask & (1 << i));
  const data = (ctx.d = {
    pages: list,
    contractType: type,
    noWarranty,
    guarantor,
    total: "1000",
    deposit: paid ? "1000" : "300",
    cashReceived: paid ? "1000" : "300",
    externalTransferLetter: include,
    exchangeTransferLetter: include,
    cashTransferLetter: include,
    cashSkipPaidTransfer: !include,
    exchangeSkipPaidTransfer: !include,
  });
  const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9002, 0].filter((id) =>
    Schedule.enabled(id),
  );
  const result = Array.from(
    PrintPlan.arrange(ids.map(paper), data, false, mode, {}),
    (p) => (p.dataset.blank ? "blank" : Number(p.dataset.page)),
  );
  const count = (id) => result.filter((p) => p === id).length;
  assert.equal(count(1), list.includes(1) ? 2 : 0);
  if (type !== "external") {
    assert.equal(
      count(2),
      list.includes(2) && !noWarranty ? (list.includes(1) ? 2 : 1) : 0,
    );
    assert.equal(count(5), list.includes(5) && !noWarranty ? 1 : 0);
  }
  if (noWarranty || type === "external") {
    assert.equal(count(2), 0);
    assert.equal(count(5), 0);
  }
  for (const id of [6, 8])
    assert.equal(
      count(id),
      guarantor && type !== "cash" && type !== "external" && list.includes(id)
        ? 1
        : 0,
    );
  assert.equal(
    count(0),
    include && type !== "installment" ? (paid && type === "cash" ? 2 : 1) : 0,
  );
  if (type === "external") assert.equal(count(3), list.includes(3) ? 2 : 0);
  if (mode === "simplex") assert.equal(count("blank"), 0);
  else
    for (const [i, id] of result.entries()) {
      if ([1, 3, 4, 6, 7, 8].includes(id) || (id === 0 && type === "cash"))
        assert.equal(i % 2, 0);
      if (id === 1 && count(2)) assert.equal(result[i + 1], 2);
      if (id === 5 && count(9002)) assert.equal(result[i + 1], 9002);
    }
}
let cases = 0;
for (const type of ["installment", "cash", "external", "exchange"])
  for (const mode of ["simplex", "duplex"])
    for (const noWarranty of [true, false])
      for (const guarantor of ["Demo", ""])
        for (const paid of [true, false])
          for (const include of [true, false])
            for (let mask = 0; mask < 256; mask++) {
              try {
                checkPlan(
                  type,
                  mode,
                  noWarranty,
                  guarantor,
                  paid,
                  include,
                  mask,
                );
              } catch (error) {
                console.error({
                  type,
                  mode,
                  noWarranty,
                  guarantor,
                  paid,
                  include,
                  mask,
                });
                throw error;
              }
              cases++;
            }
console.log(
  "PASS",
  cases,
  "simplex/duplex print plans across selected subsets, both warranty states, transfer opt-in/out, paid and unpaid, with/without guarantor",
);
