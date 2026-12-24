import { sha256 } from "./data.mjs";

// This query is independent of the number of archive rows. Older snapshots
// without the additive metadata migration continue to use live reads.
export async function registerVersions(db) {
  let rows;
  try {
    rows = (await db.prepare("SELECT section,token FROM cf_register_versions").all()).results;
  } catch (error) {
    if (/no such table: (?:main\.)?cf_register_versions\b/i.test(error.message)) return null;
    throw error;
  }
  const {ready,...versions} = Object.fromEntries(rows.map(r=>[r.section,r.token]));
  if (ready!=="1" || !["access","contracts","letters","banks","scans","forms","ownership","drafts","agencies"]
    .every(section=>/^[a-f0-9]{32}$/.test(versions[section]))) return null;
  return versions;
}

// Session IDs are generated on sign-in and survive token rotation. Never send
// the actual session ID. Only a live, authenticated session can recover its key.
export async function registerAccess(db,user) {
  const versions = await registerVersions(db);
  if (!versions || !user.session) return null;
  const key = await sha256(new TextEncoder().encode("bakheet-registers-v1:"+user.session));
  return {versions,key};
}
