import { accountInfo, pendingAccounts, markAccounts, decideChange, requestChange, saveAvatar } from "./employee-profile.mjs";
import { editStaff } from "./accounts.mjs";
import { move } from "./move.mjs";
import { review, requestAccess, saveBrand } from "./review.mjs";
import { issue } from "./issue.mjs";
import { repeat } from "./repeat.mjs";
import { issueQR, changeQR } from "./qr-write.mjs";
import {
  listTrash,
  manageTrash,
  removeDocument,
  removeTransfer,
} from "./trash.mjs";
import { changeForm, assignSeller, convertForm } from "./form-changes.mjs";
import { login, refresh, actor, logout, AuthError } from "./auth.mjs";
import { sha256 } from "./data.mjs";
import { profile } from "./session.mjs";
import { directory, createBranch, formPreference } from "./branches.mjs";
import { layouts, templateCatalog, layoutInfo } from "./layouts.mjs";
import { alerts, formsList, formDetail, formPhoto } from "./forms.mjs";
import { verifyCode } from "./qr.mjs";
import { scanRequest } from "./qr-scans.mjs";
import {
  members,
  writingBranch,
  schedule,
  changePassword,
  renameSelf,
} from "./staff.mjs";
import { pushKey, deviceAction } from "./notifications.mjs";
import { agencies } from "./agencies.mjs";
import { checkEditor, saveDraft } from "./workspace.mjs";
import { reserve } from "./numbers.mjs";
import { documents, readDocument, listRecords } from "./archive.mjs";
import { bankOperation } from "./banks.mjs";
import {
  diagnostics,
  sellers,
  formHistory,
  permissions,
} from "./management.mjs";
import { transfers } from "./ownership.mjs";
import { download } from "./files.mjs";

// Piggyback on the existing authenticated session check. There is no extra
// browser request and this one indexed read is independent of archive size.
async function registerClock(db, p) {
  if (p.registerClock !== true) return;
  try {
    return await db.prepare(
      "SELECT documents,drafts,forms,form_drafts,transfers,banks,agencies,access FROM cf_register_clock WHERE id=1",
    ).first();
  } catch (error) {
    // During a rolling upgrade an older database can still use timed refresh.
    if (!/no such table: (?:main\.)?cf_register_clock/i.test(String(error))) throw error;
  }
}

// Internal service entry only. Do not trust JSON user/role claims, endpoints or paths.
export async function operation(env, p, bearer, address, charge) {
  const db = env.DB;
  if (p.action === "request_access" && env.WRITE_MODE === "enabled")
    return requestAccess(db, p);
  if (p.action === "push_key") return pushKey(env);
  if (p.action === "qr_verify") return verifyCode(db, p.id);
  if (p.action === "rotate_password" && env.WRITE_MODE === "enabled")
    return login(db, p, address, true);
  if (p.action === "logout") return logout(db, bearer);
  if (p.action === "file" || p.action === "ownership_file")
    return download(env, bearer, p, charge);
  let tokens;
  if (p.action === "login" || p.action === "refresh") {
    tokens =
      p.action === "login"
        ? await login(db, p, address)
        : await refresh(db, p.refresh_token, p.rotation, p.rememberedDevice);
    if (tokens.passwordChangeRequired) return tokens;
    bearer = tokens.access_token;
  }
  const user = await actor(db, bearer);
  await charge?.(user.id);
  if (p.action === "register_versions") return {versions:await registerClock(db,{registerClock:true})};
  if (p.action === "password_status")
    return { dueAt: user.dueAt ?? null, passwordClock: Date.now(), registerClock:await registerClock(db,p) };
  if (tokens || p.action === "session") {
    const [member,clock]=await Promise.all([profile(db,user.id),registerClock(db,p)]);
    const account = {
      ...member,
      ...(clock?{registerClock:clock}:{}),
      passwordRotation: true,
      passwordClock: Date.now(),
      passwordChangeAt: user.dueAt ?? null,
      formsWorkspace: true,
      documentPages: true,
      // The random server-side session identifier survives token rotation.
      // Only return a derived local encryption key to authenticated clients.
      ...(clock && user.session && p.encryptedRegisters===true ? {
        registerKey:await sha256(new TextEncoder().encode("bakheet-registers-v1:"+user.session))
      } : {}),
    };
    return tokens ? { ...tokens, account } : account;
  }
  if (
    p.action === "ownership_list" ||
    p.action === "ownership_open" ||
    p.action === "ownership_scans" ||
    p.action === "ownership_branches"
  )
    return transfers(db, user.id, p);
  if (p.action === "form_brand_preference")
    return formPreference(db, user.id, p, env.WRITE_MODE === "enabled");
  if (p.action === "layout_revision" || p.action === "paper_fields")
    return layoutInfo(db, user.id, p);
  if (p.action === "agent_directory") return directory(db, user.id, p);
  if (p.action === "account_info") return accountInfo(db,user.id,p.company);
  if (p.action === "account_pending") return pendingAccounts(db,user.id);
  if (p.action === "members") return members(db, user.id, p);
  if (p.action === "bank_catalog" || p.action === "bank_history")
    return bankOperation(db, user.id, p);
  if (p.action === "agency_list" || p.action === "agency_preview")
    return agencies(db, user.id, p);
  if (p.action === "list") return listRecords(db, user.id, p);
  if (p.action === "archive_edit_check") return checkEditor(db, user.id, p);
  if (p.action === "trash_list") return listTrash(db, user.id, p);
  // Fail closed on imported snapshots. Never mix live writes with synchronization.
  if (p.action === "repeat_list") return repeat(db, user.id, p);
  if (p.action === "pending" || p.action === "inspect")
    return review(db, user.id, p);
  if (env.WRITE_MODE === "enabled") {
    if (p.action === "bank_catalog_save" || p.action === "bank_append")
      return bankOperation(db, user.id, p);
    if (p.action === "move_contract") return move(db, user.id, p);
    if (p.action === "create" || p.action === "update")
      return editStaff(db, user.id, p);
    if (
      p.action === "publish" ||
      p.action === "propose" ||
      p.action === "reject" ||
      p.action === "approve_design"
    )
      return review(db, user.id, p);
    if (p.action === "brand_save") return saveBrand(db, user.id, p);
    if (p.action === "repeat_create" || p.action === "repeat_approve")
      return repeat(db, user.id, p);
    if (p.action === "issue" || p.action === "confirm_archive_print")
      return issue(db, user.id, p);
    if (p.action === "qr_issue") return issueQR(db, user.id, p);
    if (p.action === "qr_change" || p.action === "ownership_correct")
      return changeQR(db, user.id, p);
    if (
      p.action === "remove" ||
      p.action === "remove_issued" ||
      p.action === "trash_staff_draft"
    )
      return removeDocument(db, user.id, p);
    if (p.action === "ownership_remove") return removeTransfer(db, user.id, p);
    if (p.action === "trash_restore" || p.action === "trash_purge")
      return manageTrash(db, user.id, p);
    if (p.action === "assign_form_seller") return assignSeller(db, user.id, p);
    if (p.action === "form_convert") return convertForm(db, user.id, p);
    if (
      p.action === "form_save" ||
      p.action === "form_delete" ||
      p.action === "form_publish" ||
      p.action === "form_correct" ||
      p.action === "form_reject" ||
      p.action === "form_remove_published" ||
      p.action === "form_approve" ||
      p.action === "form_withdraw"
    )
      return changeForm(db, user.id, p);
    if (p.action === "agent_directory_save") return directory(db, user.id, p);
    if (p.action === "province_create") return createBranch(db, user.id, p);
    if (p.action === "writing_branch") return writingBranch(db, user.id, p);
    if (p.action === "schedule_passwords") return schedule(db, user.id, p);
    if (p.action === "account_seen") return markAccounts(db,user.id,p.through);
    if (p.action === "account_review") return decideChange(db,user.id,p);
    if (p.action === "account_avatar") return saveAvatar(db,user.id,p);
    if (p.action === "account_request" || p.action === "account_apply") return requestChange(db,user.id,p,address);
    if (p.action === "password") throw Object.assign(new AuthError(400),{message:"غيّر كلمة المرور من «حسابي»."});
    if (p.action === "reset")
      return changePassword(db, user.id, p, address);
    if (p.action === "rename_self") return renameSelf(db, user.id, p, address);
    if (
      p.action === "push_subscribe" ||
      p.action === "push_unsubscribe" ||
      p.action === "push_test"
    )
      return deviceAction(env, user.id, p);
    if (
      p.action === "agency_save" ||
      p.action === "agency_delete_item" ||
      p.action === "agency_delete" ||
      p.action === "agency_settings" ||
      p.action === "agency_prepare" ||
      p.action === "agency_confirm" ||
      p.action === "agency_cancel"
    )
      return agencies(db, user.id, p);
    if (p.action === "number") return reserve(db, user.id, p);
    if (p.action === "draft") return saveDraft(db, user.id, p);
    if (p.action === "alerts_seen") return alerts(db, user.id, p);
    if (p.action === "diagnostic_report") return diagnostics(db, user.id, p);
    if (p.action === "document_permissions_save")
      return permissions(db, user.id, p);
  }
  if (p.action === "form_sellers") return sellers(db, user.id, p);
  if (p.action === "form_history") return formHistory(db, user.id, p);
  if (p.action === "diagnostic_list") return diagnostics(db, user.id, p);
  if (p.action === "document_permissions_get")
    return permissions(db, user.id, p);
  if (p.action === "forms_list") return formsList(db, user.id, p);
  if (p.action === "form_read") return formDetail(db, user.id, p);
  if (p.action === "form_photo") return formPhoto(db, user.id, p);
  if (p.action === "alerts" && p.accounts===true && p.beforeId==null) {
    const [items,accounts]=await Promise.all([alerts(db,user.id,p),pendingAccounts(db,user.id)]);
    return {items,accounts};
  }
  if (p.action === "alerts") return alerts(db, user.id, p);
  if (p.action === "qr_read") {
    const scan = env.WRITE_MODE === "enabled" ? scanRequest(p.scanId) : null;
    return verifyCode(db, p.id, user.id, scan, p.readAs === "agent");
  }
  if (p.action === "document_page") return documents(db, user.id, p);
  if (p.action === "read") return readDocument(db, user.id, p);
  if (p.action === "layouts") return layouts(db, user.id, p);
  if (p.action === "template_catalog")
    return templateCatalog(db, user.id, p.company);
  throw new AuthError(403);
}
