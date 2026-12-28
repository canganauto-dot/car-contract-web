import bcrypt from "bcryptjs";
import BankTerms from "../../bank-terms.js";
import {staging} from "./db.mjs";

export async function seed(t,before=false,manager=true){
  const DB=staging(t),db=DB.db,password=crypto.randomUUID();
  if(manager)db.exec("UPDATE app__branch_memberships SET role='branch_manager' WHERE employee_id='demo'");
  db.prepare("UPDATE auth__users SET encrypted_password=? WHERE id='demo'").run(bcrypt.hashSync(password,4));
  const data=(i,book)=>JSON.stringify({contractType:"cash",buyer:"عميل "+i,number:String(i),vin:"TEST"+i,
    car:"Test",cashReceived:10000000,total:16500000,formSellerName:"موظف تجريبي",
    ...(book?{standaloneBook:book,bookTitle:"كتاب",bookValues:{nomBank:"مصرف تجريبي",nomBranch:"A"}}:{})});
  db.exec("BEGIN");
  for(let i=1;i<=445;i++){
    const book=i<=360?null:i<=395?"5":i<=405?"184105":String(BankTerms.id);
    const key="sample"+i,rev="rev"+i,id="id"+i;
    db.prepare("INSERT INTO contract_private__reservations VALUES(?,'test','br','demo','A',?,0,?,1,2026)").run(key,i,String(i));
    db.prepare("INSERT INTO contract_private__workspace_records(client_key,version,modified) VALUES(?,1,CURRENT_TIMESTAMP)").run(key);
    db.prepare("INSERT INTO app__contracts(id,company_id,branch_id,kind,letter_key,created_by,created_at,client_key) VALUES(?,'test','br',?,?,'demo',CURRENT_TIMESTAMP,?)").run(id,book?"letter":"cash",book,key);
    db.prepare(`INSERT INTO app__revisions(id,company_id,branch_id,contract_id,revision_no,state,lock_version,template_version_id,contract_date,contract_time,date_manually_set,time_manually_set,timezone,company_snapshot,organizer_snapshot,notes,transfer_note,no_warranty,custom_fields,print_options,calculation_version,finalized_by,finalized_at)
      SELECT ?,company_id,branch_id,?,revision_no,state,lock_version,template_version_id,contract_date,contract_time,date_manually_set,time_manually_set,timezone,company_snapshot,organizer_snapshot,notes,transfer_note,no_warranty,?,print_options,calculation_version,finalized_by,finalized_at FROM app__revisions WHERE id='rev'`).run(rev,id,data(i,book));
    db.prepare("UPDATE app__contracts SET current_revision_id=? WHERE id=?").run(rev,id);
    if(i<=30)db.prepare("INSERT INTO contract_private__transfer_prints VALUES(?,0,'transfer',?)").run(rev,"unit"+i);
    if(i<=120)db.prepare("INSERT INTO contract_private__sales_forms(id,company_id,branch_id,author,data,version,changed,created_at,published,editor_origin) VALUES(?,'test','br','demo',?,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,0)").run("form"+i,data(i));
  }
  for(let i=1;i<=12;i++){
    db.prepare("INSERT INTO contract_private__agency_items(id,workspace,branch_id,overrides,received,completed,memo,active,version,created_at) VALUES(?,'test','br',?,0,0,'',1,1,CURRENT_TIMESTAMP)").run("agency"+i,JSON.stringify({buyer:"Test "+i}));
    db.prepare("UPDATE contract_private__workspace_records SET draft=?, draft_owner='demo',modified=modified||'+00' WHERE client_key=?").run(data(i),"sample"+i);
  }
  db.exec(`UPDATE app__revisions SET finalized_at=finalized_at||'+00';
    UPDATE contract_private__sales_forms SET changed=changed||'+00',published=published||'+00',created_at=created_at||'+00';
    COMMIT`);

  return {DB,password};
}
