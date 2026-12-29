import { admit, tooMany } from "./limits.mjs";
import { startDiagnostic, dailyLimitResponse } from "./diagnostics.mjs";
import { expireTrash } from "./trash.mjs";
import { clearReplacedScans } from "./replaced-scans.mjs";
import { drain, notifyAccountRequest } from "./notifications.mjs";
import { upload } from "./upload.mjs";
import { NumberError } from "./numbers.mjs";
import { Conflict } from "./management.mjs";
import { operation } from "./operations.mjs";
import { AuthError, expire } from "./auth.mjs";
import { WorkerEntrypoint } from "cloudflare:workers";
import { unpack, sha256 } from "./data.mjs";
import { branchPolicy } from "./access.mjs";

// Private service binding only. No public route, URL, customer input or secrets.
export default class ContractCore extends WorkerEntrypoint {
  fetch() {
    return new Response(null, {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  }
  // Accept only a trusted Worker service binding. Keep the site and the
  // management API on the existing backend until write parity and cutover.
  async requestOperation(input, bearer, clientAddress) {
    const finish = startDiagnostic(input);
    if (!input || typeof input.action !== "string")
      return finish(new Response(null, { status: 400 }));
    const headers = { "Cache-Control": "private, no-store" };
    try {
      const charge = await admit(this.env, input.action, clientAddress);
      const data = await operation(this.env, input, bearer, clientAddress, charge);
      if (input.action==="account_request" && data?.id)
        this.ctx.waitUntil(notifyAccountRequest(this.env,data.id).catch(()=>console.warn("Account push delivery failed")));
      if (data instanceof Response) return finish(data);
      if (data == null)
        return finish(
          Response.json(
            { error: "لم يتم العثور على المستند." },
            { status: 404, headers },
          ),
        );
      return finish(Response.json(data, { headers }));
    } catch (e) {
      if (e instanceof AuthError && e.status === 429) return finish(tooMany(e), e);
      if (
        e instanceof AuthError ||
        e instanceof Conflict ||
        e instanceof NumberError
      )
        return finish(
          Response.json(
            { error: e.message, archiveDraftVersion: e.archiveDraftVersion },
            {
              status: e.status,
              headers: e.retryAfter
                ? { ...headers, "Retry-After": String(e.retryAfter) }
                : headers,
            },
          ),
          e,
        );
      return finish(
        dailyLimitResponse(e) ?? Response.json(
          { error: "تعذّر إكمال الطلب." },
          { status: 500, headers },
        ),
        e,
      );
    }
  }
  async scheduled(event) {
    if (this.env.WRITE_MODE !== "enabled") return;
    await Promise.all([
      drain(this.env),
      expireTrash(this.env),
      expire(this.env.DB),
      new Date(event.scheduledTime).getUTCMinutes() === 15 && clearReplacedScans(this.env),
    ]);
  }
  async signedPDF(input, bearer, bytes, address = "previous-gateway") {
    const finish = startDiagnostic(input, true);
    const headers = { "Cache-Control": "private, no-store" };
    try {
      const charge = await admit(this.env, "signed_pdf", address);
      const ok = await upload(this.env, bearer, input, bytes, charge);
      return finish(Response.json(ok, { headers }));
    } catch (e) {
      if (e instanceof AuthError && e.status === 429) return finish(tooMany(e), e);
      if (e instanceof AuthError || e instanceof Conflict)
        return finish(
          Response.json({ error: e.message }, { status: e.status, headers }),
          e,
        );
      return finish(
        dailyLimitResponse(e) ?? Response.json(
          { error: "تعذّر حفظ الملف. أعد المحاولة." },
          { status: 503, headers },
        ),
        e,
      );
    }
  }
  async check() {
    const db = this.env.DB;
    const summary = await db
      .prepare(
        "SELECT count(*) AS tables,sum(rows_total) AS rows FROM cf_snapshot",
      )
      .first();
    const invalid = await db.prepare("PRAGMA foreign_key_check").first();
    const sample = await db
      .prepare(
        "SELECT layout FROM app__template_versions WHERE typeof(layout)='blob' LIMIT 1",
      )
      .first();
    const layout = sample ? JSON.parse(await unpack(db, sample.layout)) : null;
    const orphan = await branchPolicy(
      db,
      "00000000-0000-0000-0000-000000000000",
      "bakheet",
    );
    const file = await db
      .prepare(
        "SELECT object_key,byte_size,sha256 FROM app__documents WHERE purpose='signed_pdf' ORDER BY byte_size LIMIT 1",
      )
      .first();
    const pdf = file ? await this.env.ARCHIVE.get(file.object_key) : null;
    const validPDF =
      !!pdf &&
      pdf.size === file.byte_size &&
      (await sha256(await pdf.arrayBuffer())) === file.sha256;
    return {
      ...summary,
      integrity: !invalid && !!layout && !orphan.size && validPDF,
    };
  }
}
