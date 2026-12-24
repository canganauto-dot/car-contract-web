import bcrypt from "bcryptjs";
import avatarCatalog from "../../assets/avatars/catalog.json" with {type:"json"};
import { AuthError } from "./auth.mjs";
import { username, stillAdmin } from "./accounts.mjs";
import { adminQuery, selfAdminQuery, allManaged, confirm } from "./staff.mjs";
import { expect, atomic } from "./transaction.mjs";
import { timestampUTC } from "./workspace.mjs";

const week=7*86400000;
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
function fail(message,status=400){throw Object.assign(new AuthError(status),{message});}
const cars=Object.keys(avatarCatalog);
const colors=["original","silver","ruby","ocean","gold","forest"];

// A reviewer must manage every company of the applicant, not just the current brand.
const reviewers=(company,employee)=>`SELECT DISTINCT m.employee_id FROM app__company_memberships m
 JOIN app__employees e ON e.id=m.employee_id AND e.active
 JOIN app__companies c ON c.id=m.company_id AND c.active
 WHERE m.company_id=${company} AND m.active AND m.role='administrator' AND m.employee_id<>${employee}
 AND NOT EXISTS(SELECT 1 FROM app__company_memberships t WHERE t.employee_id=${employee}
   AND NOT EXISTS(SELECT 1 FROM app__company_memberships a JOIN app__companies ac ON ac.id=a.company_id AND ac.active
   WHERE a.company_id=t.company_id AND a.employee_id=m.employee_id AND a.active AND a.role='administrator'))`;
const managers=reviewers("?","?");
const member=`SELECT m.company_id,m.role FROM app__company_memberships m
 JOIN app__employees e ON e.id=m.employee_id AND e.active
 JOIN app__companies c ON c.id=m.company_id AND c.active
 WHERE m.employee_id=? AND m.active AND c.code=?`;

export async function accountInfo(db,id,company=null){
  const row=await stmt(db,`SELECT ep.phone,ep.avatar,ep.tone,ep.avatar_at AS avatarAt,h.username,
    EXISTS(${adminQuery}) AS noWeeklyLimit,
    EXISTS(${selfAdminQuery}) AS directChange,
    r.kind,r.handle,r.created,r.state
    FROM contract_private__handles h LEFT JOIN cf_employee_profiles ep ON ep.employee=h.employee
    LEFT JOIN cf_account_changes r ON r.id=(SELECT id FROM cf_account_changes WHERE employee=h.employee ORDER BY created DESC,id DESC LIMIT 1)
    WHERE h.employee=?`,id,company,id,company,id,id,id).first();
  if(!row)throw new AuthError(403);
  return {...row,clock:Date.now(),noWeeklyLimit:!!row.noWeeklyLimit,directChange:!!row.directChange,
    nextAvatar:row.avatarAt&&!row.noWeeklyLimit?row.avatarAt+week:null,
    nextRequest:row.created&&!row.noWeeklyLimit?row.created+week:null};
}

export async function saveAvatar(db,id,p){
  if(!cars.includes(p.avatar)||!colors.includes(p.tone))throw new AuthError(400);
  const now=Date.now();
  // Read the role in the write itself. Keep the real timestamp even for admins
  // so a subsequent demotion immediately restores the employee limit.
  const updated=await stmt(db,`WITH access AS (${member})
    INSERT INTO cf_employee_profiles(employee,avatar,tone,avatar_at)
    SELECT ?,?,?,? FROM access WHERE true
    ON CONFLICT(employee) DO UPDATE SET avatar=excluded.avatar,tone=excluded.tone,avatar_at=excluded.avatar_at
    WHERE avatar_at IS NULL OR avatar_at<=? OR (SELECT role FROM access)='administrator'
    RETURNING (SELECT role FROM access) AS role`,id,p.company,id,p.avatar,p.tone,now,now-week).first();
  if(!updated)fail("يمكن تغيير الصورة مرة كل سبعة أيام.",409);
  const noWeeklyLimit=updated.role==="administrator";
  return {avatar:p.avatar,tone:p.tone,avatarAt:now,noWeeklyLimit,nextAvatar:noWeeklyLimit?null:now+week,clock:now};
}

function credentialWrites(db,target,handle,hash,now){
  return [
    handle
      ?stmt(db,"UPDATE contract_private__handles SET username=? WHERE employee=?",handle,target)
      :stmt(db,"UPDATE auth__users SET encrypted_password=?,updated_at=? WHERE id=? AND deleted_at IS NULL",hash,timestampUTC(now),target),
    expect(db,"changes()=1"),
    stmt(db,"UPDATE app__company_memberships SET version=version+1 WHERE employee_id=?",target),
    stmt(db,"DELETE FROM cf_sessions WHERE employee=?",target),
  ];
}

export async function requestChange(db,id,p,address){
  const kind=p.kind;
  const direct=p.action==="account_apply";
  if(direct&&p.target!==undefined)throw new AuthError(400);
  if(!["username","password"].includes(kind))throw new AuthError(400);
  const scope=await stmt(db,member,id,p.company).first();
  if(!scope)throw new AuthError(403);
  const company=scope.company_id;
  const info=await accountInfo(db,id,p.company);
  if(direct&&!info.directChange)throw new AuthError(403);
  if(!direct&&info.state==="pending")fail("لديك طلب قيد المراجعة.",409);
  if(!direct&&info.nextRequest>Date.now())fail("يمكن إرسال طلب واحد كل سبعة أيام.",409);
  const handle=kind==="username"?username(p.username):null;
  if(handle===info.username)fail("اختر اسم مستخدم مختلفاً.");
  if(kind==="password"&&(typeof p.password!=="string"||[...p.password].length<8||
      new TextEncoder().encode(p.password).length>72||!/[\p{L}]/u.test(p.password)||!/[\p{N}]/u.test(p.password)))
    fail("اختر كلمة مرور من ثمانية محارف على الأقل تتضمن حروفاً وأرقاماً.");
  if(!direct&&!await stmt(db,managers,company,id,id).first())fail("يتطلب هذا التغيير مديراً آخر مخولاً بالموافقة.");
  const previous=await confirm(db,id,p.current,address).catch(e=>{
    if(e.status===401)fail("كلمة المرور الحالية غير صحيحة.");
    throw e;
  });
  if(handle&&await stmt(db,"SELECT 1 FROM contract_private__handles WHERE username=?",handle).first())
    fail("اسم المستخدم غير متاح.",409);
  if(kind==="password"&&p.current===p.password)fail("اختر كلمة مرور مختلفة عن الحالية.");
  const hash=kind==="password"?bcrypt.hashSync(p.password,10):null;
  const now=Date.now();
  if(direct){
    // Re-check permissions and the exact credentials confirmed above at commit.
    // Existing triggers supersede pending requests and erase any pending hash.
    await atomic(db,[
      expect(db,`EXISTS(${selfAdminQuery} AND c.id=?)`,id,p.company,id,id,company),
      expect(db,`EXISTS(SELECT 1 FROM auth__users u JOIN contract_private__handles h ON h.employee=u.id
        WHERE u.id=? AND u.encrypted_password=? AND h.username=? AND u.deleted_at IS NULL)`,id,previous.pw,info.username),
      ...credentialWrites(db,id,handle,hash,now),
      stmt(db,`INSERT INTO app__audit_events(company_id,actor_id,action,entity_type,entity_id,detail,occurred_at)
        VALUES(?,?,'account_self_change','employees',?,?,?)`,company,id,id,JSON.stringify({kind}),timestampUTC(now)),
    ]);
    return {applied:true,kind};
  }
  const row=await stmt(db,`INSERT INTO cf_account_changes(employee,company,kind,handle,pending_hash,created)
    SELECT ?,?,?,?,?,? FROM (${member}) AS access WHERE access.company_id=? AND access.role=?
      AND EXISTS(SELECT 1 FROM auth__users u JOIN contract_private__handles h ON h.employee=u.id
        WHERE u.id=? AND u.encrypted_password=? AND h.username=? AND u.deleted_at IS NULL)
      AND NOT EXISTS(SELECT 1 FROM cf_account_changes WHERE employee=?
        AND (state='pending' OR (access.role<>'administrator' AND created>?)))
    RETURNING id`,id,company,kind,handle,hash,now,id,p.company,company,scope.role,id,previous.pw,previous.username,id,now-week).first();
  if(!row)fail("سبق إرسال طلب أو تغيّرت بيانات الحساب. أعد فتح حسابك.",409);
  return {id:row.id,created:now,kind,handle,state:"pending",nextRequest:scope.role==="administrator"?null:now+week,clock:now};
}

export async function pendingAccounts(db,id){
  // Project only display fields. Pending password hashes must never enter admin lists.
  const {results}=await stmt(db,`SELECT r.id,r.kind,r.handle,r.created,e.display_name AS name,h.username,
      c.code AS company,coalesce(p.seen_request,0)>=r.id AS seen
    FROM cf_account_changes r JOIN app__companies c ON c.id=r.company
    JOIN app__employees e ON e.id=r.employee AND e.active JOIN contract_private__handles h ON h.employee=r.employee
    LEFT JOIN cf_employee_profiles p ON p.employee=?
    WHERE r.state='pending' AND ? IN (${reviewers("r.company","r.employee")})
    ORDER BY r.id DESC`,id,id).all();
  return results;
}

export async function markAccounts(db,id,through){
  if(!Number.isSafeInteger(through)||through<=0)throw new AuthError(400);
  await stmt(db,`INSERT INTO cf_employee_profiles(employee,seen_request)
    SELECT ?,id FROM cf_account_changes WHERE id=?
    ON CONFLICT(employee) DO UPDATE SET seen_request=max(seen_request,excluded.seen_request)`,id,through).run();
  return true;
}

export async function decideChange(db,id,p){
  if(!Number.isSafeInteger(p.requestId)||typeof p.accept!=="boolean")throw new AuthError(400);
  const r=await stmt(db,`SELECT r.*,c.code FROM cf_account_changes r JOIN app__companies c ON c.id=r.company AND c.active
    JOIN app__company_memberships m ON m.company_id=c.id AND m.employee_id=? AND m.role='administrator' AND m.active
    WHERE r.id=? AND r.state='pending' AND r.employee<>?`,id,p.requestId,id).first();
  if(!r)throw new AuthError(403);
  const target=r.employee;
  await allManaged(db,id,r.code,target);
  const now=Date.now(),state=p.accept?"accepted":"rejected";
  const jobs=[
    stillAdmin(db,id,r.company),
    expect(db,"? IN ("+managers+")",id,r.company,target,target),
    expect(db,"EXISTS("+member+")",target,r.code),
    stmt(db,`UPDATE cf_account_changes SET state=?,reviewer=?,reviewed=?,pending_hash=NULL WHERE id=? AND state='pending'`,state,id,now,r.id),
    expect(db,"changes()=1"),
  ];
  if(p.accept){
    if(r.kind==="username"&&await stmt(db,"SELECT 1 FROM contract_private__handles WHERE username=?",r.handle).first())
      fail("اسم المستخدم محجوز الآن. ارفض الطلب واختر اسماً آخر.",409);
    jobs.push(...credentialWrites(db,target,r.handle,r.pending_hash,now));
  }
  jobs.push(stmt(db,`INSERT INTO app__audit_events(company_id,actor_id,action,entity_type,entity_id,detail,occurred_at)
    VALUES(?,?,?,'employees',?,?,?)`,r.company,id,"account_"+state,target,JSON.stringify({request:r.id,kind:r.kind}),timestampUTC(now)));
  await atomic(db,jobs);
  return {state};
}

export const requestDevices=(db,request)=>stmt(db,`SELECT d.endpoint,d.auth_key,d.p256dh
 FROM cf_account_changes r JOIN contract_private__form_devices d ON d.recipient IN (
 ${reviewers("r.company","r.employee")})
 JOIN cf_app_push app ON app.endpoint=d.endpoint
 WHERE r.id=? AND r.state='pending'`,request).all();
