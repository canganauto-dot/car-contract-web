import BankTerms from "../../bank-terms.js";
import { branchPolicy, bankReaders, canIssue } from "./access.mjs";
import { AuthError } from "./auth.mjs";
import { Conflict } from "./management.mjs";
import { atomic, expect } from "./transaction.mjs";

function reject(message) {
  const error = new AuthError(400);
  error.message = message;
  throw error;
}
const active = `kind='letter' AND letter_key='${BankTerms.id}' AND current_revision_id IS NOT NULL
 AND archive_removed_at IS NULL AND voided_at IS NULL`;

async function readCatalog(db, workspace) {
  const row = await db.prepare("SELECT version,banks FROM cf_bank_catalog WHERE workspace=?").bind(workspace).first();
  return row ? {version:row.version,banks:JSON.parse(row.banks)} : {version:0,banks:[]};
}

export async function checkNomination(db, grant, data, old, jobs, actor, numberYear) {
  if(Number(data.standaloneBook)===BankTerms.delivery){
    const v=data.bookValues||{};
    if(!grant.archive||!grant.writing)throw new AuthError(403);
    if(!v.nomRecord||!v.nomRevision||!v.nomNumber||!data.vin?.trim?.()||!data.buyer?.trim?.()||data.bookNoCompany)
      reject("أكمل بيانات محضر التسليم من الترشيح المؤرشف.");
    if(old){
      if(old.bookValues?.nomRecord!==v.nomRecord||old.bookValues?.nomNumber!==v.nomNumber)
        reject("لا يمكن نقل محضر مؤرشف إلى ترشيح آخر.");
      return;
    }
    // Record the print once in the same transaction. Physical handover is confirmed separately.
    const source=await db.prepare(`SELECT id FROM app__contracts WHERE client_key=? AND company_id=?
      AND branch_id=? AND coalesce(display_number,(SELECT label FROM contract_private__reservations
        WHERE client_key=app__contracts.client_key))=? AND current_revision_id=? AND ${active}`)
      .bind(v.nomRecord,grant.company,grant.branch,v.nomNumber,v.nomRevision).first();
    if(!source)reject("تغيّر الترشيح أو لم يعد متاحاً في هذا الفرع. افتح الترشيحات مجدداً.");
    jobs.push(
      expect(db,`EXISTS(SELECT 1 FROM app__contracts WHERE id=? AND current_revision_id=? AND ${active})`,source.id,v.nomRevision),
      db.prepare(`INSERT INTO cf_bank_updates(contract_id,request,actor,author,stamp,status,note)
        SELECT ?,?,id,display_name,?,coalesce((SELECT status FROM cf_bank_updates WHERE contract_id=? ORDER BY seq DESC LIMIT 1),?),?
        FROM app__employees WHERE id=? AND active=1`)
        .bind(source.id,"delivery-"+data.recordId,new Date().toISOString(),source.id,BankTerms.statuses[0],
          "صدر محضر تسليم بالعدد "+data.number+" لسنة "+numberYear+".",actor)
    );
    return;
  }
  if (!BankTerms.is(data)) return;
  const v=data.bookValues||{},problem=BankTerms.errors(data)[0];
  if(problem) reject(problem);
  if (typeof v.nomBranch!=="string"||v.nomBranch.length>120 ||
      String(BankTerms.terms(data).price)!==String(data.total)) reject("راجع سعر المركبة وفرع المصرف.");
  if (BankTerms.sameQuote(data,old)) return;
  const catalog=await readCatalog(db,grant.workspace);
  if(!BankTerms.current(data,catalog.banks))reject("تغيّرت التسعيرة. حدّث أسعار المصرف ثم راجع مبلغ التمويل.");
  jobs.push(expect(db,"EXISTS(SELECT 1 FROM cf_bank_catalog WHERE workspace=? AND version=?)",grant.workspace,catalog.version));
}

export async function bankOperation(db, actor, p) {
  if (p.action==="bank_catalog"||p.action==="bank_catalog_save"){
    const branches=[...(await branchPolicy(db,actor,p.company)).values()];
    const grant=branches.find(g=>g.contracts);
    if(!grant)throw new AuthError(403);
    if(p.action==="bank_catalog"){
      if(!branches.some(g=>g.contracts&&g.archive)&&
         !(await Promise.all(branches.map(g=>canIssue(db,g,{standaloneBook:BankTerms.id})))).some(Boolean))
        throw new AuthError(403);
      return readCatalog(db,grant.workspace);
    }
    if(!grant.admin)throw new AuthError(403);
    if(!Number.isSafeInteger(p.version)||p.version<0)throw new AuthError(400);
    let banks;
    try{banks=BankTerms.normalize(p.banks);}catch(error){reject(error.message);}
    const text=JSON.stringify(banks);
    if(new TextEncoder().encode(text).length>900000)throw new AuthError(413);
    const result=await db.prepare(`INSERT INTO cf_bank_catalog(workspace,version,banks,modified,actor)
      SELECT ?,1,?,?,? WHERE ?=0 OR EXISTS (SELECT 1 FROM cf_bank_catalog WHERE workspace=? AND version=?)
      ON CONFLICT(workspace) DO UPDATE SET version=version+1,banks=excluded.banks,modified=excluded.modified,actor=excluded.actor
      WHERE version=? RETURNING version`).bind(grant.workspace,text,new Date().toISOString(),actor,p.version,grant.workspace,p.version,p.version).first();
    if(!result)throw new Conflict();
    return {version:result.version,banks};
  }
  if(!["bank_history","bank_append"].includes(p.action)||typeof p.record!=="string")throw new AuthError(400);
  const members=await branchPolicy(db,actor,p.company);
  const grants=p.action==="bank_history"?await bankReaders(db,members):members;
  const contract=await db.prepare(`SELECT id,branch_id,company_id FROM app__contracts WHERE client_key=? AND ${active}`).bind(p.record).first();
  const g=grants.get(contract?.branch_id);
  if(!(g?.bankOnly||(g?.contracts&&g.archive))||contract.company_id!==g.company)throw new AuthError(403);
  const canUpdate=!g.bankOnly&&(g.manager||g.department==="contracts");
  if(p.action==="bank_append"){
    if(!canUpdate)throw new AuthError(403);
    const note=typeof p.note==="string"?p.note.trim():"";
    if((p.status===null?!note:!BankTerms.statuses.includes(p.status))||typeof p.request!=="string"||
       !/^[a-zA-Z0-9-]{12,80}$/.test(p.request)||note.length>2000)
      throw new AuthError(400);
    await atomic(db,[
      expect(db,`EXISTS(SELECT 1 FROM app__contracts WHERE id=? AND branch_id=? AND company_id=? AND ${active})`,contract.id,g.branch,g.company),
      db.prepare(`INSERT INTO cf_bank_updates(contract_id,request,actor,author,stamp,status,note)
       SELECT ?,?,id,display_name,?,coalesce(?,(SELECT status FROM cf_bank_updates WHERE contract_id=? ORDER BY seq DESC LIMIT 1),?),?
       FROM app__employees WHERE id=? AND active=1
       ON CONFLICT(contract_id,request) DO NOTHING`).bind(contract.id,p.request,new Date().toISOString(),p.status,contract.id,BankTerms.statuses[0],note,actor),
      expect(db,"EXISTS(SELECT 1 FROM cf_bank_updates WHERE contract_id=? AND request=? AND actor=? AND (? IS NULL OR status=?) AND note=?)",contract.id,p.request,actor,p.status,p.status,note)
    ]);
  }
  const {results}=await db.prepare("SELECT seq,author,stamp,status,note FROM cf_bank_updates WHERE contract_id=? ORDER BY seq DESC").bind(contract.id).all();
  return {updates:results,canUpdate};
}
