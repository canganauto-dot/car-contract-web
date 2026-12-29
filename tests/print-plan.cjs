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

const attachment = 100000001, third = attachment + 1;
ctx.SheetLibrary.isAdded = id => id >= 100000000;
ctx.BookModels.isSettlement = data => String(data.standaloneBook) === "184105";
ctx.BookModels.withBill = data => data.bookValues?.settlementBill===true;
function plan(data, ids, sides = {}, order = [], mode = "duplex") {
  const key = PrintPlan.layoutKey(data), scene = {printLayouts:{[key]:order}};
  PrintPlan.setSides(scene, data, sides);
  const output = PrintPlan.arrange(ids.map(paper), data, false, mode, scene);
  return Array.from(output, p => p.dataset.blank ? "_" : Number(p.dataset.page));
}
for(const standaloneBook of [0,"0",12001,"12001"]) {
  const book = {standaloneBook, contractType:"installment"}, id=Number(standaloneBook);
  ctx.d = book;
  assert(Schedule.enabled(id));
  assert.deepEqual(plan(book,[id,attachment]),[id,"_",attachment,"_"]);
  assert.deepEqual(plan(book,[id,attachment],{[id]:false,[attachment]:false}),[id,attachment]);
  assert.deepEqual(plan(book,[id,attachment],{[id]:false}),[id,"_",attachment,"_"]);
  assert.deepEqual(plan(book,[attachment],{},[id+":1","blank:manual",attachment+":1"]),[attachment,"_"]);
  assert.deepEqual(plan(book,[id,attachment],{},[attachment+":1","blank:manual",id+":1"]),[attachment,"_",id,"_"]);
  assert.deepEqual(plan(book,[id,attachment],{},[attachment+":1","blank:manual",id+":1"],"simplex"),[attachment,id]);
  for(let forced=0;forced<8;forced++)for(let choice=1;choice<8;choice++) {
    const ids=[id,attachment,third], flags=Object.fromEntries(ids.map((v,i)=>[v,!!(forced&(1<<i))]));
    const selected=ids.filter((v,i)=>choice&(1<<i));
    const order=[third+":1","blank:auto-2",id+":1",attachment+":1"];
    const result=plan(book,selected,flags,order);
    assert.deepEqual(result.filter(x=>x!=="_"),plan(book,selected,flags,order,"simplex"));
    for(const v of selected)if(flags[v]) {
      const i=result.indexOf(v);
      assert.equal(i%2,0); assert.equal(result[i+1],"_");
    }
  }
}
const settlement={standaloneBook:184105}, lease={contractType:"installment",guarantor:"X"};
assert.deepEqual(plan(settlement,[184105,-1]),[184105,-1]);
assert.deepEqual(plan(settlement,[184105,-1],{184105:true}),[184105,"_",-1]);
const debtBill={...settlement,bookValues:{settlementBill:true}};
assert.deepEqual(plan(debtBill,[184105,7]),[184105,"_",7,"_"]);
assert.deepEqual(plan(debtBill,[184105,-1,7]),[184105,-1,7,"_"]);
assert.deepEqual(plan(debtBill,[184105,-1,7],{},[],"simplex"),[184105,-1,7]);
assert.deepEqual(plan(settlement,[184105,7]),[184105]);
assert.deepEqual(plan(lease,[1,2,5,9002],{2:true,5:true}),[1,"_",2,"_",1,"_",2,"_",5,"_",9002,"_"]);
assert.deepEqual(plan(lease,[1,2,5,9002],{1:true,9002:true}),[1,"_",2,"_",1,"_",2,"_",5,"_",9002,"_"]);
assert.deepEqual(plan(lease,[1,2,4,attachment],{4:false,[attachment]:false}),[1,2,1,2,4,attachment]);
const scene={};
PrintPlan.setSides(scene,lease,{4:false});
assert.equal(PrintPlan.rules(scene,{contractType:"exchange"}).sides[4],undefined);
assert.equal(PrintPlan.rules(scene,{standaloneBook:"4"}).sides[4],undefined);
console.log("PASS multi-sheet books, side overrides, manual and automatic backs, template isolation and paired pages");
