import { expect } from "./transaction.mjs";
import { sha256 } from "./data.mjs";

const replacement = `
  SELECT b.object_key,b.byte_size,b.sha256,0 transfer,b.version pos
    FROM app__documents a JOIN app__documents b
      ON b.company_id=a.company_id AND b.branch_id=a.branch_id
      AND b.revision_id=a.revision_id AND b.version>a.version
      AND a.purpose='signed_pdf' AND b.purpose=a.purpose
    WHERE a.object_key=? AND NOT EXISTS(SELECT 1 FROM app__revisions WHERE customer_photo_id=a.id)
  UNION ALL
  SELECT b.object_key,b.byte_size,b.sha256,1 transfer,b.version_id pos
    FROM contract_private__transfer_scans a JOIN contract_private__transfer_scans b
      ON b.company_id=a.company_id AND b.branch_id=a.branch_id
      AND b.revision_id IS a.revision_id AND b.unit_id=a.unit_id AND b.version_id>a.version_id
    WHERE a.object_key=?
  ORDER BY pos DESC LIMIT 1`;
const unused = `NOT EXISTS(SELECT 1 FROM app__documents WHERE object_key=?)
  AND NOT EXISTS(SELECT 1 FROM contract_private__transfer_scans WHERE object_key=?)`;

// Keep a durable deletion ticket across the D1/R2 boundary. A failed upload,
// append or verification never removes the previous file. Receipts survive so
// that replaying a completed upload cannot restore a retired file.
export async function clearReplacedScans({ DB: db, ARCHIVE: bucket }) {
  const { results } = await db.prepare("SELECT * FROM cf_replaced_scans LIMIT 12").all();
  for (const { object_key: key, detached } of results) {
    if (!detached) {
      const next = await db.prepare(replacement).bind(key,key).first();
      if (!next || next.object_key === key) continue;
      const copy = await bucket.get(next.object_key);
      if (!copy || copy.size !== next.byte_size ||
          await sha256(await copy.arrayBuffer()) !== next.sha256) continue;
      await db.batch([
        expect(db, `EXISTS(SELECT 1 FROM (${replacement}) WHERE object_key=? AND sha256=? AND transfer=?)`,
          key,key,next.object_key,next.sha256,next.transfer),
        db.prepare("DELETE FROM contract_private__upload_jobs WHERE object_key=? AND document_id IS NOT NULL").bind(key),
        db.prepare(next.transfer
          ? "DELETE FROM contract_private__transfer_scans WHERE object_key=?"
          : "DELETE FROM app__documents WHERE object_key=? AND purpose='signed_pdf'").bind(key),
        expect(db, "changes()=1 AND "+unused, key,key),
        db.prepare("DELETE FROM storage__objects WHERE name=?").bind(key),
        db.prepare("UPDATE cf_replaced_scans SET detached=1 WHERE object_key=?").bind(key),
      ]);
    } else if (!await db.prepare("SELECT 1 WHERE "+unused).bind(key,key).first()) continue;
    await bucket.delete(key);
    await db.prepare("DELETE FROM cf_replaced_scans WHERE object_key=? AND detached=1").bind(key).run();
  }
}
