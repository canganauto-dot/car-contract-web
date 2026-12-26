import { test } from "node:test";
import assert from "node:assert/strict";
import { staging } from "./db.mjs";
import { bankOperation } from "../worker/banks.mjs";
import { issue } from "../worker/issue.mjs";
import { documents, readDocument } from "../worker/archive.mjs";
import BankTerms from "../../bank-terms.js";
const banks=[{id:"test-bank",name:"مصرف تجريبي",prices:[{car:"سيارة",year:"",price:"٢٥٬٠٠٠٬٠٠٠"},{car:"سيارة",year:"2025",price:21000000}],branches:[{branch:"A",name:"الفرع الأول"}]}];
const data={recordId:"nomination",companyId:"bakheet",contractType:"installment",number:"2",numberBranch:"A",standaloneBook:String(BankTerms.id),contractDate:"2026-12-19",buyer:"زبون",car:"سيارة",model:"2025",total:"21000000",bookTitle:"ترشيح مصرفي",
 bookValues:{nomBankId:"test-bank",nomBank:banks[0].name,nomBranch:"الفرع الأول",nomPrice:"21000000",nomMargin:"١٬٠٠٠٬٠٠٠"}};
function init(t){
 const db=staging(t);
 db.db.exec(`
 INSERT INTO auth__users(id,is_sso_user,is_anonymous) VALUES('chief',0,0),('second',0,0);
 INSERT INTO app__employees VALUES('chief','مدير',1,CURRENT_TIMESTAMP),('second','موظف الفرع الآخر',1,CURRENT_TIMESTAMP);
 INSERT INTO app__company_memberships VALUES('test','chief','administrator',1,1,'management'),('test','second','staff',1,1,'contracts');
 INSERT INTO app__branch_memberships VALUES('test','br2','second','employee',1);
 INSERT INTO contract_private__reservations VALUES('nomination','test','br','demo','A',2,0,'2',0,2026);`);
 const op=(action,actor="demo",args={})=>bankOperation(db,actor,{action,company:"bakheet",record:"nomination",...args});
 const save=(changes={},actor="chief")=>op("bank_catalog_save",actor,{banks,version:0,...changes});
 const print=(v=data,over={})=>issue(db,"demo",{action:"issue",record:"nomination",company:"bakheet",version:0,data:v,config:{design:{}},printRequest:crypto.randomUUID(),...over});
 const read=(collection,actor="demo")=>documents(db,actor,{mode:"archive",collection,company:"bakheet"});
 return {db,op,print,save,read};
}
test("the existing transport book keeps its archive, branch permissions and two pages outside bank workflows",async t=>{
 const {db,print,op,read,save}=init(t);
 const transport={...data,standaloneBook:"184106",bookTitle:"عرض | نقل",bookValues:{Tow:"ناقلة"},pages:[184106,100000003]};
 assert(!BankTerms.is(transport));
 db.db.prepare("INSERT INTO contract_private__branch_document_defaults(branch_id,version,rules) VALUES('br',1,?)")
   .run(JSON.stringify({"book:184106":true,["book:"+BankTerms.id]:false}));
 const issued=await print(transport);
 assert.deepEqual((await read("letters")).rows.map(r=>r.data.bookTitle),["عرض | نقل"]);
 assert.deepEqual((await read("banks")).rows,[]);
 const key={company:"bakheet",record:transport.recordId,revision:issued.revision};
 const [saved]=(await documents(db,"demo",{...key,mode:"entry",kind:"printed"})).rows;
 assert.equal(saved.data.standaloneBook,"184106");
 assert.deepEqual(saved.data.pages,transport.pages);
 await assert.rejects(op("bank_history"),{status:403});
 await assert.rejects(op("bank_append","demo",{request:crypto.randomUUID(),status:"مقبولة",note:""}),{status:403});
 db.db.exec("UPDATE app__branches SET name='الدورة' WHERE id='br2'");
 await assert.rejects(readDocument(db,"second",key),{status:403});
 db.db.exec("INSERT INTO contract_private__reservations VALUES('another','test','br','demo','A',3,0,'3',0,2026)");
 const send=payload=>print({...data,number:"3",recordId:"another",...payload},{record:"another"});
 await assert.rejects(send({standaloneBook:String(BankTerms.delivery),bookValues:{nomRecord:transport.recordId,
   nomNumber:transport.number,nomRevision:issued.revision}}),{status:400});
 await save();
 await assert.rejects(send({}),{status:403});
 db.db.exec("DELETE FROM contract_private__branch_document_defaults WHERE branch_id='br'");
 await send({});
 assert.deepEqual((await read("banks")).rows.map(r=>r.record),["another"]);
 assert.deepEqual((await read("letters")).rows.map(r=>r.record),[transport.recordId]);
});
test("delivery uses its own book number, validates its source and appends one note without marking physical delivery",async t=>{
 const {db,print,save,op,read}=init(t);
 await save();const original=await print();
 db.db.exec("INSERT INTO contract_private__reservations VALUES('delivery','test','br','demo','A',3,0,'3',0,2026)");
 const packet={...data,number:"3",standaloneBook:String(BankTerms.delivery),bookTitle:"محضر تسليم مصرفي",recordId:"delivery",vin:"VIN-T",
   bookValues:{...data.bookValues,nomRecord:"nomination",nomNumber:"2",nomRevision:original.revision}};
 const send=(v,printRequest)=>print(v,{record:"delivery",printRequest});
 await assert.rejects(send({...packet,bookValues:{...packet.bookValues,nomRevision:"stale"}},crypto.randomUUID()),{status:400});
 assert.equal((await op("bank_history")).updates.length,0);
 const request=crypto.randomUUID(),first=await send(packet,request);
 assert.equal((await send(packet,request)).revision,first.revision);
 const log=(await op("bank_history")).updates;
 assert.equal(log.length,1);
 assert.equal(log[0].status,BankTerms.statuses[0]);
 assert.match(log[0].note,/3 لسنة 2026/);
 assert.equal((await read("banks")).rows.length,1);
 assert.equal((await read("letters")).rows[0].record,"delivery");
});
test("a manually repeated nomination number matches only its own record and revision",async t=>{
 const {db,print,save,op,read}=init(t);
 await save();
 const first=await print();
 db.db.exec(`INSERT INTO contract_private__reservations VALUES
   ('second-nomination','test','br','demo','A',1000000002,0,'2',0,2026),
   ('delivery','test','br','demo','A',3,0,'3',0,2026)`);
 const second=await print({...data,recordId:"second-nomination"},{record:"second-nomination"});
 const send=nomRevision=>print({...data,number:"3",recordId:"delivery",standaloneBook:String(BankTerms.delivery),vin:"VIN-2",
   bookValues:{...data.bookValues,nomRecord:"second-nomination",nomNumber:"2",nomRevision}},{record:"delivery"});
 await assert.rejects(send(first.revision),{status:400});
 await send(second.revision);
 assert.equal((await op("bank_history")).updates.length,0);
 assert.equal((await op("bank_history","demo",{record:"second-nomination"})).updates.length,1);
 assert.deepEqual((await read("banks")).rows.map(row=>row.data.number),["2","2"]);
});
test("nomination pages are frozen at issue while a new delivery uses the bank's current lien",async t=>{
 const {db,print,save,read,op}=init(t);
 const configured={...banks[0],requiresPreliminary:false,vehicleLien:true};
 await save({banks:[configured]});
 await assert.rejects(print(),{status:400});
 const first=await print({...data,bookValues:{...data.bookValues,...BankTerms.policy(configured)}});
 // A cached admin screen that only knows prices must not clear either setting.
 const previous=await save({version:1});
 assert.equal(previous.banks[0].requiresPreliminary,false);
 assert.equal(previous.banks[0].vehicleLien,true);
 await assert.rejects(save({version:2,banks:[{...configured,vehicleLien:"false"}]}),{status:400});
 await save({version:2,banks:[{...configured,requiresPreliminary:true,vehicleLien:false}]});
 const [saved]=(await read("banks")).rows;
 assert.equal(saved.data.bookValues.nomPreliminary,false);
 assert.equal(saved.data.bookValues.nomLien,true);
 db.db.exec("INSERT INTO contract_private__reservations VALUES('delivery','test','br','demo','A',3,0,'3',0,2026)");
 const send=extra=>print({...data,recordId:"delivery",number:"3",vin:"VIN-T",standaloneBook:String(BankTerms.delivery),
   bookValues:{...data.bookValues,nomNumber:"2",nomRecord:"nomination",nomRevision:first.revision,...extra}},{record:"delivery"});
 await assert.rejects(send({nomLien:true}),{status:400});
 await assert.rejects(send({nomLien:false,nomBank:"مصرف آخر"}),{status:400});
 assert.equal((await op("bank_history")).updates.length,0);
 await send({nomLien:false});
 assert.equal((await op("bank_history")).updates.length,1);
});
test("bank-specific quote, year, separators and invalid margin",()=>{
 const [bank]=BankTerms.normalize(banks);
 assert.equal(BankTerms.quote(bank,"سياره","٢٠٢٥").price,21000000);
 assert.equal(BankTerms.quote(bank,"سيارة","2026").price,25000000);
 assert.equal(BankTerms.office(bank,"A"),"الفرع الأول");
 assert.equal(BankTerms.office(bank,"B"),"B");
 assert.equal(BankTerms.terms(data).finance,20000000);
 assert.equal(BankTerms.terms({...data,bookValues:{...data.bookValues,nomMargin:""}}).finance,21000000);
 for(const nomMargin of ["3.4","-200","21000001",[1000]])assert.ok(BankTerms.errors({...data,bookValues:{...data.bookValues,nomMargin}}).length);
 assert.throws(()=>BankTerms.normalize([bank,bank]));
 assert.throws(()=>BankTerms.normalize([{...bank,prices:[...bank.prices,bank.prices[0]]}]));
});
test("a nomination is issued only with the Bakheet letterhead, independently of the workspace",async t=>{
 const {print,save,read}=init(t);
 await save();
 assert.deepEqual(BankTerms.errors({...data,companyId:"imad",printCompanyId:"bakheet"}),[]);
 for(const overrides of [{bookNoCompany:true},{printCompanyId:"imad"}]){
   assert.match(BankTerms.errors({...data,...overrides})[0],/لؤلؤة البخيت/);
   await assert.rejects(print({...data,...overrides}),{status:400});
 }
 assert.equal((await read("banks")).rows.length,0);
 await print();
 assert.equal((await read("banks")).rows.length,1);
});
test("only administrators can change the catalog, stale edits conflict",async t=>{
 const {op,save}=init(t);
 await assert.rejects(save({},"demo"),{status:403});
 assert.equal((await save()).version,1);
 assert.equal((await op("bank_catalog")).banks[0].prices[0].price,25000000);
 await assert.rejects(save(),{status:409});
 await assert.rejects(save({version:1,banks:[...banks,...banks]}),{status:400});
});
test("issue, list, append, restore and reprint use one record with chronological history",async t=>{
 const {db,op,save,print,read}=init(t);
 await save();
 await assert.rejects(print({...data,total:"2000"}),{status:400});
 await assert.rejects(print({...data,total:"15000000",bookValues:{...data.bookValues,nomPrice:"15000000"}}),{status:400});
 const first=await print();
 assert.equal((await read("letters")).rows.length,0);
 const rows=(await read("banks")).rows;
 assert.equal(rows.length,1);
 assert.equal(rows[0].data.bookValues.nomPrice,"21000000");
 assert.equal((await read("banks","second")).rows.length,0);
 const note={request:crypto.randomUUID(),status:"قيد المتابعة",note:"اتصال"};
 await assert.rejects(op("bank_append","second",note),{status:403});
 await assert.rejects(op("bank_history","second"),{status:403});
 await assert.rejects(op("bank_append","demo",{...note,status:null,note:"  "}),{status:400});
 await op("bank_append","demo",note);
 await op("bank_append","demo",note);
 const last=await op("bank_append","chief",{status:null,request:crypto.randomUUID(),note:"متابعة ثانية"});
 assert.equal(last.updates[0].status,note.status);
 assert.equal(last.updates.length,2);
 assert.equal(last.updates[0].author,"مدير");
 assert.ok(Date.parse(last.updates[1].stamp));
 assert.equal((await read("banks")).rows[0].bankUpdate.note,"متابعة ثانية");
 await save({version:1,banks:[]});
 await print({...data,buyer:"تصحيح"},{version:first.version,baseRevision:first.revision});
 assert.equal((await op("bank_history")).updates.length,2);
 db.db.exec("UPDATE app__contracts SET archive_removed_at=CURRENT_TIMESTAMP WHERE client_key='nomination'");
 await assert.rejects(op("bank_history"),{status:403});
 db.db.exec("UPDATE app__contracts SET archive_removed_at=NULL WHERE client_key='nomination'");
 assert.equal((await op("bank_history")).updates.length,2);
});

test("bank reach is server-side, branch and employee overrides never grant ordinary archive or write access",async t=>{
 const {db,op,save,print,read}=init(t);
 await save();
 const original=await print({...data,buyerPhone:"07700000000"});
 const count=async()=> (await read("banks","second")).rows.length;
 assert.equal(await count(),0);
 db.db.exec("UPDATE app__branches SET name='الدورة' WHERE id='br2'");
 assert.equal(await count(),1);
 assert.equal((await read("banks","second")).rows[0].data.buyerPhone,"07700000000");
 assert.equal((await op("bank_history","second")).canUpdate,false);
 await assert.rejects(op("bank_append","second",{request:crypto.randomUUID(),status:null,note:"من فرع آخر"}),{status:403});
 const fetch=()=>documents(db,"second",{mode:"entry",kind:"printed",record:"nomination",company:"bakheet"});
 assert.equal((await fetch()).rows[0].revision,original.revision);
 const key={company:"bakheet",record:"nomination",revision:original.revision};
 assert.equal((await readDocument(db,"second",key)).history.length,0);
 db.db.prepare("UPDATE app__contracts SET letter_key=? WHERE client_key='nomination'").run(String(BankTerms.delivery));
 assert.equal((await read("letters","second")).rows.length,0);
 assert.equal((await fetch()).rows.length,0);
 await assert.rejects(readDocument(db,"second",key),{status:403});
 db.db.prepare("UPDATE app__contracts SET letter_key=? WHERE client_key='nomination'").run(String(BankTerms.id));
 db.db.prepare("INSERT INTO contract_private__branch_document_defaults(branch_id,version,rules) VALUES('br2',1,?)").run(JSON.stringify({bankAll:false}));
 assert.equal(await count(),0);
 db.db.prepare("INSERT INTO contract_private__staff_document_overrides(branch_id,employee_id,version,rules) VALUES('br2','second',1,?)").run(JSON.stringify({bankAll:true}));
 assert.equal(await count(),1);
 db.db.prepare("UPDATE contract_private__staff_document_overrides SET rules=?").run(JSON.stringify({archive:false,bankAll:true}));
 assert.equal(await count(),0);
 assert.equal((await read("banks","chief")).rows.length,1);
});
