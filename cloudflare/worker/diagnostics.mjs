// Action names come from the client. Never log arbitrary input, error text,
// stack traces, tokens, branch names, document keys, addresses or URLs.
const actions = new Set(
  `
agency_cancel agency_confirm agency_list agency_prepare agency_preview
agency_save agency_settings agent_directory agent_directory_save alerts
alerts_seen approve_design archive_edit_check assign_form_seller brand_save
confirm_archive_print create diagnostic_list diagnostic_report document_page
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

function reason(error) {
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
