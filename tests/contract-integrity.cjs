// Run with Node 22.18+ from repository root. No live network connections or user data.
const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  vm = require("node:vm"),
  { randomUUID } = require("node:crypto");
const { PGlite } = require("@electric-sql/pglite");
(async () => {
  const { projection, activeContractData } = await import("../supabase/functions/contract-access/finance.ts");
  const ui = vm.createContext({});
  vm.runInContext(fs.readFileSync("contract-math.js", "utf8"), ui);
  let seed = 17012026;
  const rand = (n) => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n;
  const month = (ymd, delta) => {
    const [y, m, d] = ymd.split("-").map(Number);
    const date = new Date(Date.UTC(y, m - 1 + delta, 1));
    date.setUTCDate(Math.min(d, new Date(Date.UTC(y, m + delta, 0)).getUTCDate()));
    return date.toISOString().slice(0, 10);
  };
  const check = (a, b) => assert.strictEqual(a, b);
  const generated = [],
    counts = {};
  for (let i = 0; i < 5000; i++) {
    const kind = ["cash", "external", "installment", "exchange", "exchange"][i % 5],
      manual = i % 5 === 4,
      inst = kind === "installment" || (kind === "exchange" && !manual);
    const day = [
      "2024-02-29",
      "2026-01-31",
      "2026-12-31",
      "2027-03-31",
      "2028-01-30",
      "2028-04-29",
      "2027-02-28",
    ][i % 7];
    const phase = inst && !!(i % 2),
      ic = phase ? rand(7) + 1 : 0,
      n = inst ? rand(48) + 1 : 0,
      p = inst ? 1000 * (rand(900) + 1) : 0,
      ep = phase ? 1000 * (rand(800) + 1) : 0;
    const interval = 1 + rand(6),
      d = rand(9000) * 1000,
      last = (rand(900) + 1) * 1000;
    const extra = Array.from({ length: rand(5) }, (_, j) => ({
      amount: String((rand(1000) + 1) * 1000),
      date: month(day, 3 + j),
    }));
    const extraAmount = extra.reduce((s, r) => s + Number(r.amount), 0);
    const total = d + extraAmount + (inst ? (n - 1) * p + ic * ep : 0) + last;
    const data = {
      contractType: kind,
      contractDate: day,
      total: String(total),
      depositDate: day,
      deposit: String(d),
      buyer: "Example",
      car: "Test",
      vin: "TEST0000000000001",
      ...(manual ? { exchangeManual: "1" } : {}),
      ...(inst
        ? {
            phaseEnabled: phase,
            firstDate: month(day, 1),
            intervalMonths: interval,
            count: String(n),
            payment: String(p),
            phaseCount: String(ic),
            phasePayment: String(ep),
            phaseSecondCount: String(n - 1),
            extras: extra,
          }
        : manual ? {extras:extra, cashDueDate: month(day,9)}
        : { cashReceived: String(d), cashPayments: extra, cashDueDate: month(day, 9) }),
    };
    const f = ui.calculate(data),
      r = projection(data).finance;
    check(f.errors.length, 0);
    check(f.remaining, total - d - extraAmount);
    check(f.count, n + ic);
    check(r.count, f.count);
    check(
      r.rows.reduce((s, v) => s + v.amount, 0),
      manual ? d + extraAmount : total,
    );
    if (inst) {
      check(f.last, last);
      check(f.lastDate, month(data.firstDate, (ic + n - 1) * interval));
      const sched = r.rows.filter((p) => p.kind === "installment" || p.kind === "final");
      check(sched.length, ic + n);
      sched.forEach((row, j) => {
        check(row.date, month(data.firstDate, j * interval));
        check(row.amount, j < ic ? ep : j === ic + n - 1 ? last : p);
      });
    }
    check(ui.amount(total.toLocaleString("ar-EG")), total);
    check(ui.amount(total.toLocaleString("en-US")), total);
    if (i < 10) generated.push(data);
    const group = kind + (manual ? "-manual" : phase ? "-two-phase" : "");
    counts[group] = (counts[group] || 0) + 1;
  }
  console.log("PASS 5000 schedules and amounts", counts);
  // The service refuses more than 1,200 rows after print. The same limit
  // must be enforced before print, including the deposit and dated extras.
  const fullSchedule = {
    contractType:"installment", contractDate:"2026-12-01", firstDate:"2027-01-01",
    count:"1200", payment:"1000", total:"1200000",
  };
  const overLimit = {...fullSchedule, deposit:"1000", total:"1201000"};
  const withExtras = {...overLimit, count:"1199", extras:[{amount:"1000",date:"2026-12-10"}]};
  for (const item of [fullSchedule, {...withExtras,count:"1198",total:"1200000"}]) {
    check(ui.calculate(item).errors.length,0);
    check(projection(item).finance.rows.length,1200);
  }
  for (const item of [overLimit,withExtras]) {
    assert.match(ui.calculate(item).errors.join(" "), /1200/);
    assert.throws(()=>projection(item),/1200/);
  }
  console.log("PASS pre-print and archive limits include all payment rows");
  for (let y = 2000; y <= 2040; y++)
    for (let m = 0; m < 12; m++)
      for (const d of [1, 28, 29, 30, 31])
        for (const by of [1, 2, 3, 12, 24, 60]) {
          const iso = new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
          check(ui.addMonths(iso, by), month(iso, by));
        }
  console.log("PASS 14760 monthly date comparisons");
  const db = new PGlite();
  try {
    const user = randomUUID(),
      seller = randomUUID(),
      company = "bakheet",
      branch = "الدورة";
    const run = async (sql, ...a) =>
      (await db.query("select (" + (sql.includes(" from ") ? "select " + sql : sql) + ") as result", a)).rows[0]
        .result;
    const release = "20261217055716_enforce_contract_integrity.sql";
    await db.exec(fs.readFileSync("tests/hosted-bootstrap.sql", "utf8"));
    for (const file of fs
      .readdirSync("supabase/migrations")
      .filter((s) => s.endsWith(".sql") && s < release)
      .sort())
      await db.exec(fs.readFileSync("supabase/migrations/" + file, "utf8"));
    await db.query(
      "insert into auth.users(id,email) values ($1,'tester@dummy.invalid'),($2,'seller@dummy.invalid')",
      [user, seller],
    );
    await db.exec(
      "insert into contract_private.initial_access(singleton,digest,companies,expires_at) values(true,encode(sha256(convert_to('fixture','UTF8')),'hex'),ARRAY['bakheet'],now()+interval '5 min')",
    );
    await run("public.contract_portal(NULL,'bootstrap',$1)", { company, target: user, secret: "fixture" });
    const b = await run("id from app.branches where name=$1 limit 1", branch);
    await run("public.contract_staff_assignment($1,'create',$2)", user, {
      company,
      target: seller,
      username: "seller",
      name: "موظف تجريبي",
      department: "sales",
      role: "employee",
      branchRoles: { [b]: "employee" },
      active: true,
    });
    const build = "c".repeat(64);
    await db.query("insert into contract_private.print_seeds(build,settings) values ($1,$2)", [
      build,
      { config: { companies: [], design: { version: 6, documentLayouts: {} } }, hashes: {} },
    ]);
    const designVersion = await run(
      "version_key from contract_private.print_editions where company_id=(select id from app.companies where code=$1)",
      company,
    );

    const archive = (action, request) => run("public.contract_archive($1,$2,$3)", user, action, request);
    const base = {
      contractType: "cash",
      buyer: "Current",
      buyerPhone: "070001",
      total: "10000000",
      cashReceived: "10000000",
      contractDate: "2026-12-17",
      depositDate: "2026-12-16",
    };
    const loan = {
      ...base,
      contractType: "installment",
      deposit: "0",
      count: "3",
      payment: "3000000",
      firstDate: "2027-01-17",
    };
    const request = async (obj) => {
      const record = randomUUID(),
        fields = activeContractData({ ...obj, formSellerId: seller });
      const { number } = await run("public.contract_number($1,$2)", user, {
        company,
        branch,
        record,
        mode: "claim",
      });
      const data = { ...fields, number, companyId: company, numberBranch: branch, recordId: record };
      return {
        record,
        company,
        version: 0,
        issuedFormData: fields,
        config: { fixed: { organizer: "A" }, issuedOwnershipPages: [] },
        data,
        designVersion,
        ...projection(data),
      };
    };
    const snapshot = async (id) =>
      (
        await db.query(
          "select (to_jsonb(r)-'issued_form_id') as revision,to_jsonb(f) as finance,(select jsonb_agg(s order by ordinal) from app.payment_schedule s where s.revision_id=r.id) as ledger,(select jsonb_agg(d order by version) from app.documents d where d.revision_id=r.id) as files from app.revisions r join app.revision_finance f on f.revision_id=r.id where r.id=$1",
          [id],
        )
      ).rows[0];
    function overpay(p) {
      p.finance.payment = 5000000;
      p.data.payment = "5000000";
      p.finance.rows.forEach((row) => {
        row.amount = 5000000;
      });
      return p;
    }
    // Issue and sign an old over-scheduled document before installing the fix.
    const legacy = overpay(await request(loan));
    const previous = await archive("issue", legacy);
    const upload = {
      ...legacy,
      revision: previous.revision,
      purpose: "signed_pdf",
      size: 100,
      hash: "0".repeat(64),
      request: randomUUID(),
    };
    const signed = await archive("reserve_file", upload);
    await archive("publish_file", upload);
    const frozen = await snapshot(previous.revision);
    check(frozen.files.length, 1);
    const read = () => archive("read", { company, record: legacy.record, revision: previous.revision });
    const prior = await read();
    assert(prior.data || prior.history || prior.printed);
    for (const file of fs.readdirSync("supabase/migrations").filter(s=>s.endsWith(".sql")&&s>=release).sort())
      await db.exec(fs.readFileSync("supabase/migrations/" + file, "utf8"));
    assert.deepEqual(await snapshot(previous.revision), frozen);
    assert.deepEqual(await read(), prior);
    check(await archive("download", upload), signed.path);
    console.log(
      "PASS original revision, financial rows, signature metadata, archived read and download unchanged",
    );
    for (const item of generated) {
      if (item.contractType === "external")
        Object.assign(item, {
          externalBuyer: "Director",
          externalBuyerCompany: company,
          externalSeller: item.buyer,
          externalSellerCompany: "",
        });
      const v = await archive("issue", await request(item));
      const { ledger } = await snapshot(v.revision);
      check(
        ledger.reduce((s, row) => s + Number(row.amount), 0),
        item.exchangeManual === "1" ? Number(item.deposit) + item.extras.reduce((s,x)=>s+Number(x.amount),0) : Number(item.total),
      );
    }
    const purchase = { ...base, contractType:"external", externalBuyer:"A", externalSeller:"B",
      cashReceived:"3000000",cashPayments:[{amount:"2500000",date:"2027-01-01"}],cashDueDate:"2027-02-01" };
    const manual = { ...base,contractType:"exchange",exchangeManual:"1",deposit:"3000000",cashDueDate:"2030-02-01",
      extras:[{amount:"2000000",date:"2027-01-01"}] };
    for (const [fields,expected] of [[purchase,[3000000,2500000,4500000]],[manual,[3000000,2000000]]]) {
      const item = await request(fields);
      const issued = await archive("issue", item);
      const {ledger,finance}=await snapshot(issued.revision);
      assert.deepEqual(ledger.map(x=>Number(x.amount)), expected);
      if(fields===manual)check(finance.balance_due_date,null);
    }
    assert.throws(()=>projection({...purchase,cashReceived:purchase.total}),/الواصل/);
    assert.throws(()=>projection({...base,cashPayments:purchase.cashPayments}),/الواصل/);
    const cleaned = activeContractData({...base,oldVin:"A",oldPlate:"B",oldCar:"C",customerPhoto:"picture",externalTransferLetter:true});
    assert.deepEqual([cleaned.oldVin,cleaned.oldPlate,cleaned.oldCar,cleaned.customerPhoto,cleaned.externalTransferLetter],["","","","picture",false]);
    console.log("PASS purchase and manual exchange schedules, overpayment, hidden fields and retained photo");
    const stale = {
      ...base,
      externalBuyer: "Previous",
      externalBuyerPhone: "070002",
      externalBuyerId: "A",
      externalSeller: "Other",
      guarantor: "Previous guarantor",
      guarantorId: "B",
    };
    const { parties } = projection(stale);
    assert.deepEqual(
      parties.map((x) => [x.role, x.name, x.phone, x.identity]),
      [["buyer", "Current", "070001", undefined]],
    );
    const saved = await archive("issue", await request(stale));
    const savedParties = (
      await db.query("select role,full_name,phone from app.revision_parties where revision_id=$1", [
        saved.revision,
      ])
    ).rows;
    assert.deepEqual(savedParties, [{ role: "buyer", full_name: "Current", phone: "070001" }]);
    const external = {
      ...stale,
      contractType: "external",
      externalBuyer: "Manager",
      externalBuyerPhone: "",
      externalSeller: "Client",
    };
    assert.deepEqual(
      projection(external).parties.map((r) => [r.role, r.name, r.phone]),
      [
        ["buyer", "Manager", ""],
        ["seller", "Client", undefined],
      ],
    );
    for (const standaloneBook of [0, "0", "12001", "12003", "12004"]) {
      const book = { ...stale, standaloneBook };
      assert.deepEqual(activeContractData(book), book);
      check(projection(book).finance, undefined);
    }
    console.log(
      "PASS ten standard issues, stale customer and guarantor isolated, transfer book fields retained",
    );
    for (const d of [
      base,
      external,
      { ...base, contractType: "exchange", exchangeManual: "1", deposit: base.total },
      { ...loan, deposit: "1000000" },
      { ...loan, contractType: "exchange", deposit: "1000000" },
    ]) {
      const v = await archive("issue", await request(d));
      const { finance, ledger } = await snapshot(v.revision);
      check(finance.initial_date, d.contractDate);
      check(ledger[0].due_date, d.contractDate);
      check(projection({ ...d, depositDate: "" }).finance.depositDate, d.contractDate);
      check(projection({ ...d, depositDate: "2026-02-29" }).finance.depositDate, d.contractDate);
    }
    console.log("PASS receipt dates follow contract date, in all modes");
    for (const value of ["5000000", "6000000"])
      assert.throws(() => projection({ ...loan, payment: value }), /للقسط الأخير/);
    for(const phaseEnabled of [false,true])for(const payment of ["5000000","6000000"]){
      const data={...loan,phaseEnabled,payment,phaseCount:"1",phasePayment:payment,phaseSecondCount:"1",omitFinalAmount:true};
      const plan=ui.calculate(data);
      assert(plan.omitFinalAmount && plan.installmentWarning);
      assert.deepEqual(Array.from(plan.errors),[]);
      const result=projection(data).finance;
      assert.deepEqual(result.installmentReview,{date:plan.lastDate,excess:2*Number(payment)-Number(loan.total)});
      assert.deepEqual(result.rows.map(x=>x.amount),[Number(payment),Number(payment)]);
      assert.throws(()=>projection({...data,firstDate:""}),/تاريخ/);
    }
    assert.throws(
      () =>
        projection({
          ...loan,
          phaseEnabled: true,
          phaseCount: "2",
          phasePayment: "5000000",
          phaseSecondCount: "1",
        }),
      /للقسط الأخير/,
    );
    assert.throws(() => projection({ ...loan, total: "0", count: "0", payment: "0" }), /صفر/);
    assert.throws(
      () => projection({ ...base, cashReceived: "5000000", cashPayments: [{ amount: "5000000", date: "" }] }),
      /تاريخ/,
    );
    check(projection({ ...base, cashReceived: "5000000" }).finance.rows.length, 1);
    // Exercise DB constraints independently of the function's validation.
    const badAmount = overpay(await request(loan));
    const badDate = await request(base);
    badDate.finance.depositDate = base.depositDate;
    badDate.finance.rows[0].date = base.depositDate;
    const badParty = await request(base);
    badParty.parties[0].name = "Old buyer";
    const badSchedule = await request({
      ...base,
      cashReceived: "0",
      cashPayments: [{ amount: base.total, date: base.contractDate }],
    });
    badSchedule.finance.rows[0].date = null;
    const zero = await request(loan);
    Object.assign(zero.finance, { total: 0, count: 0, payment: 0, rows: [] });
    for (const p of [badAmount, badDate, badParty, badSchedule, zero]) {
      await assert.rejects(archive("issue", p), { code: "23514" });
      check(await run("count(*)::int from app.contracts where client_key=$1", p.record), 0);
    }
    console.log("PASS rejected excess, zero, undated payment, wrong date and wrong party with atomic rollback");
    const edit = {
      ...legacy,
      version: previous.version,
      baseRevision: previous.revision,
      data: { ...legacy.data, payment: "3000000" },
      ...projection(loan),
    };
    const corrected = await archive("issue", edit);
    assert.notEqual(corrected.revision, previous.revision);
    const id = await run(
      "id from contract_private.trash where record=$1 and kind='revision' and payload->>'revision'=$2",
      legacy.record,
      previous.revision,
    );
    assert(id);
    // Simulate a caller that continues issuing statements in the same transaction.
    await db.exec("BEGIN");
    const caller = randomUUID();
    await run("set_config('contracts.restoring_history',$1,true)", caller);
    await run("public.workspace_trash($1,'trash_restore',$2)", user, { company, id });
    check(await run("current_setting('contracts.restoring_history',true)"), caller);
    await db.exec("COMMIT");
    assert.deepEqual(await snapshot(previous.revision), frozen);
    const restored = await run("current_revision_id from app.contracts where client_key=$1", legacy.record);
    const recovered = await snapshot(restored);
    assert.deepEqual(
      recovered.ledger.map((r) => r.amount),
      frozen.ledger.map((r) => r.amount),
    );
    console.log("PASS signed historical source and original schedule survive correction and explicit restore");
  } finally {
    await db.close();
  }
})().catch((e) => {
  console.error(e.message, e.where, e.stack?.split("\n").slice(0, 7));
  process.exitCode = 1;
});
