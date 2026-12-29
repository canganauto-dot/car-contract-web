import { AuthError } from "./auth.mjs";
import { sha256 } from "./data.mjs";

// Keys always use a fixed group and either the platform address or the employee
// returned by actor(). Never use a client-supplied actor, record or session key.
const policies = new Map();
function group(scope, binding, key, actions) {
  for (const action of actions.split(/\s+/)) {
    if (policies.has(action)) throw Error("Duplicate throttle policy");
    policies.set(action, { scope, binding, key });
  }
}
const ip = (binding, key, actions) => group("ip", binding, key, actions);
const user = (binding, key, actions) => group("user", binding, key, actions);
ip("RL_SMALL", "signup", "request_access");
ip("RL_READ", "identity", "login rotate_password");
ip("RL_READ", "refresh", "refresh");
ip("RL_READ", "public-qr", "qr_verify");
ip("RL_READ", "push-key", "push_key");
ip("RL_READ", "exit", "logout");
user(
  "RL_READ",
  "sync",
  "register_versions password_status session layout_revision alerts account_pending",
);
user(
  "RL_READ",
  "listing",
  "list ownership_list ownership_branches forms_list agency_list bank_catalog bank_history trash_list repeat_list",
);
user(
  "RL_READ",
  "documents",
  "read document_page form_read form_history ownership_open ownership_scans archive_edit_check agency_preview",
);
user("RL_READ", "files", "file ownership_file form_photo");
user(
  "RL_READ",
  "directory",
  "account_info members paper_fields template_catalog layouts agent_directory pending inspect form_sellers diagnostic_list document_permissions_get",
);
user("RL_WRITE", "qr", "qr_read");
user(
  "RL_WRITE",
  "save",
  "draft form_save form_brand_preference writing_branch agency_save",
);
user(
  "RL_WRITE",
  "issue",
  "number issue confirm_archive_print qr_issue agency_prepare agency_confirm",
);
user(
  "RL_WRITE",
  "workflow",
  "assign_form_seller form_convert form_publish form_correct form_reject form_approve form_withdraw repeat_create repeat_approve agency_cancel",
);
user("RL_WRITE", "seen", "alerts_seen account_seen");
user("RL_CHANGE", "upload", "signed_pdf");
user(
  "RL_CHANGE",
  "remove",
  "remove remove_issued trash_staff_draft ownership_remove trash_restore trash_purge form_delete form_remove_published agency_delete_item agency_delete",
);
user("RL_CHANGE", "correct", "move_contract ownership_correct qr_change");
user(
  "RL_CHANGE",
  "layouts",
  "publish propose reject approve_design brand_save bank_catalog_save bank_append",
);
user(
  "RL_CHANGE",
  "admin",
  "create update document_permissions_save account_review province_create agent_directory_save agency_settings",
);
user("RL_PRIVATE", "security", "schedule_passwords reset rename_self password");
user("RL_PRIVATE", "account", "account_avatar account_request account_apply");
user("RL_PRIVATE", "devices", "push_subscribe push_unsubscribe");
user("RL_SMALL", "test", "push_test");
user("RL_PRIVATE", "diagnostics", "diagnostic_report");

export const supportedAction = (action) =>
  policies.has(action) && action !== "signed_pdf";

function blocked(seconds) {
  const e = new AuthError(429);
  e.retryAfter = seconds;
  e.message =
    "طلبات كثيرة. أعد المحاولة بعد " +
    (seconds > 60 ? Math.ceil(seconds / 60) + " دقيقة." : seconds + " ثانية.");
  throw e;
}
async function take(env, name, key) {
  const { success } = await env[name].limit({ key });
  if (!success) blocked(name === "RL_NETWORK" || name === "RL_BURST" ? 10 : 60);
}

// Back the anonymous signup limit with an atomic hourly reservation shared
// across locations. Existing cleanup removes expired rows. No raw addresses.
async function reserveSignup(db, address) {
  const key = await sha256(new TextEncoder().encode("signup/" + address));
  const now = Date.now();
  const row = await db
    .prepare(
      `INSERT INTO cf_login_limits(subject,window,attempts) VALUES(?,?,1)
     ON CONFLICT(subject) DO UPDATE SET
       attempts=CASE WHEN window<=? THEN 1 ELSE attempts+1 END,
       window=CASE WHEN window<=? THEN excluded.window ELSE window END
     WHERE window<=? OR attempts<12 RETURNING attempts`,
    )
    .bind(key, now + 3600000, now, now, now)
    .first();
  if (!row) {
    const prior = await db
      .prepare("SELECT window FROM cf_login_limits WHERE subject=?")
      .bind(key)
      .first();
    blocked(
      Math.max(1, Math.ceil(((prior?.window ?? now + 60000) - now) / 1000)),
    );
  }
}

// Called by both RPC entry points before DB access. Only the private service
// can construct the second gate, called after authorization resolves the actor.
export async function admit(env, action, address) {
  if (!address || typeof address !== "string" || address.length > 128)
    throw new AuthError(400);
  await take(env, "RL_NETWORK", address);
  const rule = policies.get(action);
  if (!rule) throw new AuthError(403);
  if (rule.scope === "ip") {
    await take(env, rule.binding, rule.key + ":" + address);
    if (action === "request_access") await reserveSignup(env.DB, address);
    return;
  }
  return async (id) => {
    await take(env, "RL_BURST", id);
    await take(env, "RL_TOTAL", id);
    await take(env, rule.binding, rule.key + ":" + id);
  };
}

export function tooMany(error) {
  const retryAfter = error.retryAfter || 60;
  return Response.json(
    { code: "rate_limit", error: error.message, retryAfter },
    {
      status: 429,
      headers: {
        "Retry-After": String(retryAfter),
        "Cache-Control": "private, no-store",
      },
    },
  );
}
