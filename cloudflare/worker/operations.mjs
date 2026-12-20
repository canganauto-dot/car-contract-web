import { login, refresh, actor, logout, AuthError } from "./auth.mjs";
import { profile } from "./session.mjs";
import { layouts, templateCatalog } from "./layouts.mjs";
import { alerts, formsList, formDetail, formPhoto } from "./forms.mjs";
import { verifyCode } from "./qr.mjs";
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
import {
  diagnostics,
  sellers,
  formHistory,
  permissions,
} from "./management.mjs";
import { transfers } from "./ownership.mjs";
import { download } from "./files.mjs";

// Internal service entry only. Do not trust JSON user/role claims, endpoints or paths.
export async function operation(env, p, bearer, address) {
  const db = env.DB;
  if (p.action === "push_key") return pushKey(env);
  if (p.action === "qr_verify") return verifyCode(db, p.id);
  if (p.action === "rotate_password" && env.WRITE_MODE === "enabled")
    return login(db, p, address, true);
  if (p.action === "logout") return logout(db, bearer);
  if (p.action === "file" || p.action === "ownership_file")
    return download(env, bearer, p);
  let tokens;
  if (p.action === "login" || p.action === "refresh") {
    tokens =
      p.action === "login"
        ? await login(db, p, address)
        : await refresh(db, p.refresh_token);
    if (tokens.passwordChangeRequired) return tokens;
    bearer = tokens.access_token;
  }
  const user = await actor(db, bearer);
  if (p.action === "password_status")
    return { dueAt: user.dueAt ?? null, passwordClock: Date.now() };
  if (tokens || p.action === "session") {
    const account = {
      ...(await profile(db, user.id)),
      passwordRotation: true,
      passwordClock: Date.now(),
      passwordChangeAt: user.dueAt ?? null,
      formsWorkspace: true,
      documentPages: true,
    };
    return tokens ? { ...tokens, account } : account;
  }
  if (
    p.action === "ownership_list" ||
    p.action === "ownership_open" ||
    p.action === "ownership_branches"
  )
    return transfers(db, user.id, p);
  if (p.action === "members") return members(db, user.id, p);
  if (p.action === "agency_list" || p.action === "agency_preview")
    return agencies(db, user.id, p);
  if (p.action === "list") return listRecords(db, user.id, p);
  if (p.action === "archive_edit_check") return checkEditor(db, user.id, p);
  // Fail closed on imported snapshots. Never mix live writes with synchronization.
  if (env.WRITE_MODE === "enabled") {
    if (p.action === "writing_branch") return writingBranch(db, user.id, p);
    if (p.action === "schedule_passwords") return schedule(db, user.id, p);
    if (p.action === "password" || p.action === "reset")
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
  if (p.action === "alerts") return alerts(db, user.id, p);
  if (p.action === "qr_read") return verifyCode(db, p.id, user.id);
  if (p.action === "document_page") return documents(db, user.id, p);
  if (p.action === "read") return readDocument(db, user.id, p);
  if (p.action === "layouts") return layouts(db, user.id, p);
  if (p.action === "template_catalog")
    return templateCatalog(db, user.id, p.company);
  throw new AuthError(403);
}
