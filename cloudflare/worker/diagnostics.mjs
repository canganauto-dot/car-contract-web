// Action names come from the client. Never log arbitrary input, error text,
// stack traces, tokens, branch names, document keys, addresses or URLs.
const actions = new Set(
  `
account_info account_pending account_seen account_review account_request account_apply account_avatar
agency_cancel agency_confirm agency_delete agency_delete_item agency_list agency_prepare agency_preview
agency_save agency_settings agent_directory agent_directory_save alerts
bank_append bank_catalog bank_catalog_save bank_history
alerts_seen approve_design archive_edit_check assign_form_seller brand_save
confirm_archive_print create diagnostic_list diagnostic_report document_page register_versions
document_permissions_get document_permissions_save draft file form_approve
form_brand_preference form_convert form_correct form_delete form_history
form_photo form_publish form_read form_reject form_remove_published form_save
form_sellers form_withdraw forms_list inspect issue layout_revision layouts
list login logout members move_contract number ownership_branches
ownership_correct ownership_file ownership_list ownership_open ownership_scans
ownership_remove paper_fields password password_status pending propose
province_create publish push_key push_subscribe push_test push_unsubscribe
qr_change qr_issue qr_read qr_verify read refresh reject remove remove_issued
rename_self repeat_approve repeat_create repeat_list request_access reset
rotate_password schedule_passwords session template_catalog trash_list
trash_purge trash_restore trash_staff_draft update writing_branch
`
    .trim()
    .split(/\s+/),
);

// The binding can wrap the provider error in a batch failure. Do not send
// the provider's message (it can contain SQL) or mistake other D1 errors for a limit.
function dailyLimit(error) {
  for (let depth = 0; error && depth < 3; depth++, error = error.cause) {
    const message = error.message;
    if (typeof message === "string" &&
      /exceeded D1['’]s free tier daily row (?:read|write) limit/i.test(message))
      return true;
  }
  return false;
}

export function dailyLimitResponse(error) {
  if (!dailyLimit(error)) return null;
  const retry = Math.ceil((86400000 - Date.now() % 86400000) / 1000);
  return Response.json(
    {
      code: "daily_limit",
      error: "بلغت خدمة البيانات الحد اليومي. يتجدد الحد الساعة ٣ فجراً بتوقيت بغداد.",
    },
    {
      status: 503,
      headers: { "Cache-Control": "private, no-store", "Retry-After": String(retry) },
    },
  );
}

function reason(error) {
  if (dailyLimit(error)) return "d1_daily_limit";
  const message = typeof error?.message === "string" ? error.message : "";
  if (message.startsWith("D1_TYPE_ERROR:"))
    return message.includes("undefined") ? "d1_undefined" : "d1_type";
  if (message.startsWith("D1_ERROR:")) return "d1_query";
  if (message.startsWith("R2 ")) return "object_storage";
  if (message === "Missing issued form") return "missing_issued_form";
  if (message === "Missing print layout") return "missing_layout";
  if (message.startsWith("Storage ") && message.endsWith(" mismatch"))
    return "storage_mismatch";
  if (message.includes("payload")) return "payload";
  if (error?.name === "TimeoutError") return "timeout";
  if (error?.name === "AbortError") return "cancelled";
  if (error instanceof SyntaxError) return "syntax";
  if (error instanceof TypeError) return "type";
  if (error instanceof RangeError) return "range";
  return "other";
}

// Record the final status at the private RPC boundary, including caught
// exceptions. Never consume or clone a response stream for diagnostics.
export function startDiagnostic(input, upload = false) {
  const start = Date.now();
  return (response, error) => {
    try {
      const action = upload
        ? "signed_pdf"
        : actions.has(input?.action)
          ? input.action
          : "unknown";
      const event = {
        event: "contract_rpc",
        action,
        status: response.status,
        elapsedMs: Date.now() - start,
      };
      if (action === "ownership_list") {
        event.hasBefore = !!input.before;
        event.hasCursor = input.cursor != null;
      }
      if (response.status >= 500) {
        event.reason = reason(error);
        console.error(event);
      } else console.log(event);
    } catch {
      // A diagnostic failure must never replace a receipt or file response.
    }
    return response;
  };
}
