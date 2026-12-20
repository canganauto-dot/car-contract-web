// Offline indexer. Pass a protected, read-only SQLite conversion. Output goes
// exclusively to the caller's private pipe or, for tests, to temporary tables.
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { revisionData, indexFields } from "../worker/archive.mjs";
import { jsonObject } from "../worker/data.mjs";
export async function buildIndex(db) {
  const connection = {
    prepare(q) {
      const stmt = db.prepare(q);
      return {
        bind(...args) {
          return {
            first: () => stmt.get(...args),
            raw: () => {
              stmt.setReturnArrays(true);
              return stmt.all(...args);
            },
          };
        },
      };
    },
  };
  const rows = [];
  for (const row of db
    .prepare(
      "SELECT id,branch_id,company_id,issued_form_id,custom_fields,company_snapshot FROM app__revisions WHERE state='finalized'",
    )
    .all()) {
    const data = await revisionData(connection, row);
    const config = await jsonObject(connection, row.company_snapshot);
    const item = [row.id, indexFields(data), config.fixed?.organizer ?? null];
    const large =
      typeof row.custom_fields !== "string"
        ? [
            row.id,
            data.standaloneBook == null ? null : String(data.standaloneBook),
            JSON.stringify(data.verificationCodes ?? {}),
          ]
        : null;
    rows.push({ item, large });
  }
  return rows;
}
if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  const db = new DatabaseSync(process.argv[2], {
    readOnly: true,
    allowExtension: false,
  });
  try {
    if (process.stdout.isTTY) throw Error("Output must be a private pipe");
    process.stdout.write(JSON.stringify(await buildIndex(db)));
  } finally {
    db.close();
  }
}
