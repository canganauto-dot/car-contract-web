import { test } from "node:test";
import assert from "node:assert/strict";
import { staging } from "./db.mjs";
import { documents } from "../worker/archive.mjs";
import { issue } from "../worker/issue.mjs";

async function printBook(db,n,standaloneBook,bookTitle,extra={}){
  const number=String(n),record="book-"+n;
  db.db.prepare("INSERT INTO contract_private__reservations VALUES(?,'test','br','demo','A',?,0,?,0,2026)").run(record,n,number);
  return issue(db,"demo",{action:"issue",record,company:"bakheet",version:0,printRequest:crypto.randomUUID(),
    data:{recordId:record,companyId:"bakheet",contractType:"cash",number,numberBranch:"A",contractDate:"2026-12-19",
      buyer:"اختبار "+number,standaloneBook,bookTitle,total:"2400000",...extra},config:{design:{}}});
}

test("a debt-only settlement keeps its bill and payment terms but cannot index a stale vehicle",async t=>{
  const db=staging(t);
  const bookValues={settlementNoVehicle:true,settlementBill:true,settlementText:"على دفعتين"};
  const vehicle={vin:"OLDVIN123",car:"old",plate:"11 X 32456",model:"2025",color:"green"};
  for(const [number,without] of [[2,true],[3,false]]){
    const result=await printBook(db,number,184105,"تسوية",{...vehicle,bookValues:{...bookValues,settlementNoVehicle:without}});
    const {rows}=await documents(db,"demo",{mode:"entry",kind:"printed",company:"bakheet",record:"book-"+number,revision:result.revision});
    assert.deepEqual(rows[0].data.bookValues,{...bookValues,settlementNoVehicle:without});
    for(const [key,value] of Object.entries(vehicle))assert.equal(rows[0].data[key],without?"":value);
  }
});

test("settlement archives follow current snapshots, not old keys or words in the title, with normal branch access",async t=>{
  const db=staging(t);
  const agreement=await printBook(db,2,184105,"اتفاق سداد");
  const legacy=await printBook(db,3,"184105","تسوية");
  await printBook(db,4,4,"كتاب بشأن التسوية");
  db.db.exec(`
    UPDATE app__contracts SET letter_key=CASE WHEN client_key='book-4' THEN '184105' ELSE '4' END WHERE kind='letter';
    DELETE FROM cf_revision_index WHERE revision_id=(SELECT current_revision_id FROM app__contracts WHERE client_key='book-3');
  `);
  const list=async(collection,options={})=>(await documents(db,"demo",{mode:"archive",company:"bakheet",collection,...options})).rows;
  for(const report of [false,true]){
    const rows=await list("settlements",{report});
    assert.deepEqual(rows.map(r=>r.record).sort(),["book-2","book-3"]);
    assert.deepEqual(rows.map(r=>r.revision).sort(),[agreement.revision,legacy.revision].sort());
    assert.equal(rows[0].data.total,"2400000");
    assert.deepEqual((await list("letters",{report})).map(r=>r.record),["book-4"]);
    assert.deepEqual(await list("settlements",{report,branches:["B"]}),[]);
    assert.deepEqual(await list("contracts",{report}),[]);
    assert.deepEqual(await list("banks",{report}),[]);
  }
  const entry=await documents(db,"demo",{mode:"entry",kind:"printed",company:"bakheet",record:"book-2",revision:agreement.revision});
  assert.equal(entry.rows[0].data.number,"2");
  db.db.exec(`INSERT INTO contract_private__branch_document_defaults VALUES('br','{"archive":false}',1)`);
  assert.deepEqual(await list("settlements"),[]);
  assert.deepEqual(await list("settlements",{report:true}),[]);
});

test("settlements and other books paginate independently, including tied timestamps and removed records",async t=>{
  const db=staging(t);
  for(let n=2;n<=55;n++)await printBook(db,n,n%2?4:184105,n%2?"تخويل":"تسوية");
  db.db.exec(`
    UPDATE app__revisions SET finalized_at='2026-12-20T14:00:00Z';
    UPDATE app__contracts SET archive_removed_at=CURRENT_TIMESTAMP WHERE client_key IN ('book-2','book-3');
  `);
  for(const collection of ["settlements","letters"]){
    const p={mode:"archive",company:"bakheet",collection,size:25,from:"2026-12-20",until:"2026-12-21"};
    const first=await documents(db,"demo",p);
    assert.equal(first.rows.length,25);
    assert.equal(first.more,true);
    const last=first.rows.at(-1);
    const second=await documents(db,"demo",{...p,before:last.changed,cursor:last.record,cursorKind:last.type,scope:first.scope});
    assert.equal(second.more,false);
    assert.equal(second.rows.length,1);
    const all=first.rows.concat(second.rows);
    assert.equal(new Set(all.map(r=>r.record)).size,26);
    assert.ok(all.every(r=>Number(r.data.number)>3&&Number(r.data.number)%2===(collection==="letters"?1:0)));
    assert.deepEqual((await documents(db,"demo",{...p,until:"2026-12-20T14:00:00Z"})).rows,[]);
  }
});
