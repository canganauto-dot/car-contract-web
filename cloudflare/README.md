# Bakheet Cloudflare migration

## Dashboard and register snapshots

The hosted client uses the existing `cf_register_clock` row and triggers described under Register refresh. No additional D1 migration is needed where that clock is installed. The normal session heartbeat checks for changes. Manual refresh reads the same tokens immediately. When returning after a missed heartbeat, the app checks again once they are a minute old.

Authenticated sessions receive change tokens and a session-specific key. The browser keeps only list summaries and dashboard rows in this cache. A remembered session can reuse encrypted IndexedDB entries after server verification. Each store holds at most 96 pages and 16 MiB, with a maximum reuse window of 24 hours. Access changes and logout invalidate the cached scope. Keep detail reads, exports, print operations and approval checks live. Update the triggers and the client write mapping when adding new register data sources. Bump the snapshot format in `register-cache.js` if the list representation changes.

For tests use a hosted Cloudflare build in `CONTRACT_TEST_BUILD`. Run `node --test cloudflare/tests/cache-browser.mjs` and the standard Worker and release browser suites. For a comparison, run `node --test cloudflare/tests/cache-benchmark.mjs` from the repository root with `BENCH_BASELINE=1` and the earlier build, then unset that flag and run with the candidate. Both use synthetic fixtures and intercept all browser traffic.

## Browser sessions and login limits

Release the private Worker and the Pages build together, with the Worker first. The login counter change alone requires no D1 migration. The existing login counter table now stores the expiry time in milliseconds. Previous time buckets expire on first use. Five failed passwords for a username in a ten-minute window pause login for fifteen minutes from the fifth attempt. The shared address limit is fifty failures and a ten-minute pause. Correct authentication clears the account failures. Requests rejected for an already paused account do not count against the shared address.

Use the same HTTPS origin for Pages and the gateway. Browser storage keeps a random selector for the session. The host-only HttpOnly cookie contains the credentials. Remembered browsers retain the fourteen-day window. A successful credential rotation restarts that window for both the server and the cookie. Temporary sessions keep the original fourteen-day server cutoff and use session cookies. Access credentials last one hour. Sign-out, password changes, deactivation, permission revocation and scheduled password changes continue to invalidate sessions. Legacy clients with already loaded tabs may need a page reload. Keep the gateway and UI together on rollback and never log Authorization, Cookie, Set-Cookie, passwords, or request bodies.

For local checks run `node --test cloudflare/tests/*.test.mjs` with Node 24. Build with `CONTRACT_HOSTED=1` and `CONTRACT_CLOUDFLARE_API=1` into `work/cf-demo` and run `node tests/session-browser.cjs` once normally and once with `TEST_FIREFOX=1`. All browser requests are intercepted. The test uses generated credentials and does not require a live account.

For a browser test that runs the production gateway and Worker operations against a fresh in-memory database, use the same build and run `node --test cloudflare/tests/release-browser.mjs` with Chromium and again with `TEST_FIREFOX=1`. The test intercepts every request. It covers session renewal on reload, drafts, replayed print confirmations, archive access after permission changes, and sign-out. To check device notifications, run `node tests/device-delivery.cjs` with the full Chromium browser installed.

## Deployment state

The production website, application API, login, database, private documents and scheduled tasks run in the Bakheet Cloudflare account. GitHub stores source and the redirects required for QR codes printed before the move. The original PostgreSQL service is retained as a recovery source with its two functions in maintenance mode and its two scheduled jobs stopped. It is no longer an application writer.

| Component | Purpose |
| --- | --- |
| bakheet-contracts.pages.dev | Hosted application, API under /api/contract-access and public QR reader under /reader/ |
| bakheet-contracts | Private D1 database bound as DB |
| bakheet-contracts-archive | Private R2 archive bound as ARCHIVE |
| bakheet-contracts-core | Private service and one-minute scheduler. No public or preview route. |
| GitHub Pages | Redirects the old site and reader to the Cloudflare URLs |
| Original PostgreSQL and Storage | Frozen recovery copies. Never automatically synchronize them over live D1. |

The repository contains no snapshots, production user records, object names, credentials or private keys. Keep private exports outside the repository, including transient SQLite and SQL files. The Windows recovery copies use the original Windows user's DPAPI profile. Retain the profile and the protected backups together until an independent restore has been tested. An encrypted file copied to another PC alone will not be usable.

## What the conversion preserves

The source inventory covers application and private tables, selected identity columns for existing login verification, and object metadata. The original full backup also contains platform tables. Session tokens, password recovery tokens and platform administration tables are excluded from the runtime copy. The first visit after cutover requires a fresh login. Large values are referenced by a binary marker, SHA-256 of the uncompressed bytes and a value type. They are gzip-compressed and split into 35,000-byte chunks in cf_payload. The Worker checks the digest on read.

Database constraints, authorization routines, triggers, and scheduled jobs from PostgreSQL require separate implementation. D1 table counts alone cannot validate these. Original drafts, signed objects, contract revisions and form versions stay in the source during migration.

## Verification

From the repository root, install the locked dependencies in cloudflare using pnpm. Node 24 and Python with sqlite3 are used by the fixture tests. The isolated PostgreSQL comparison additionally requires psycopg2.

```text
pnpm --dir cloudflare install --frozen-lockfile --ignore-scripts
node --test cloudflare/tests/*.test.mjs
python -B -m unittest discover -s cloudflare/tests
python -B cloudflare/migration/coverage.py
```

The coverage inventory deliberately exits nonzero if an action recognized by the existing service has no matching route in the private Worker. Also test binary PDF upload, push delivery and scheduled jobs separately. A routed action alone does not establish behavioral parity.

For an offline comparison use migration/check_restore.py with a loopback-only verification database named verify_* and the SQLite conversion of the same snapshot. The harness invokes the former stored procedures on the isolated restore and passes expected responses through a pipe. The form-read procedures acquire row locks, so these samples run in a rollback-only transaction. Never point this comparison at production. The report contains counts and differences by property only.

## Refresh and switchover

1. Capture a consistent source snapshot using a read-only repeatable-read connection. Import using migration/snapshot.py. Check the protected original manifest. Compare object names, sizes, versions and SHA-256 digests. Upload new objects into private R2 and re-read them. Stop on a conflicting object key.
2. With a verified earlier conversion, use migration/transfer.py to build a staging delta. Do not apply a staging delta to a target which already accepts normal writes. Check the baseline against the previous verified remote export. The script handles circular keys in two steps and guards against applying stale patches.
3. Replay locally with foreign keys enforced. Apply to the private staging database, refresh the large-revision index, export again and compare all hashes, relationship checks and file counts. SQL files contain sensitive data. Keep command output and temporary files in protected storage.
4. Test each role against the isolated service with dummy write fixtures. Include concurrent edits, retry and approval handling, signed PDF replacement, branch numbering and deletion recovery. Keep public triggers and push notifications disabled on staging. Confirm monthly archive queries fit Worker resource limits.
5. When all paths pass, briefly freeze writes at the old service including stale clients and background jobs. Drain pending writes, capture the final delta and re-run reconciliation. Prepare the Worker and the new frontend together, update the scanner and offline export URL, and expire cached endpoint metadata. Only one backend may accept writes.
6. Stop before opening writes if smoke checks fail. Route back to the untouched source and lift the freeze. If any new Cloudflare writes were already accepted, stop both writers and reconcile those changes before any rollback.
7. Verify login, creation, printing, archive retrieval, barcode access, notifications, branch restrictions and recovery after deployment. Retain the original data until separately authorized to retire it.


## Private staging controls

The live site must never be pointed at a partial port. The Worker accepts calls via a trusted service binding. It has no public HTTP API. The migration config omits WRITE_MODE and SEND_PUSH. Deploy production only from cloudflare/wrangler.live.json and preserve the existing secrets. Do not set these in a snapshot receiving deltas. Session handling and download auditing maintain their own state. PDF upload, draft and management mutations require WRITE_MODE set to enabled. Delivery also requires SEND_PUSH set to enabled and a valid FORM_VAPID_JWK secret. Only run worker/activate.sql after the final import. Its queue trigger is intentionally absent from migration snapshots. Do not create a real push schedule for a rehearsal.

worker/runtime.sql creates service-local session, rate limit, transaction and upload receipt state. worker/archive.sql creates archive views. These must be present on isolated synthetic targets. Use a separate database, bucket and private Worker for write integration tests. Require a successful retry of the same upload and request ID, download byte equality, branch denial, stale draft conflict and an idempotent agency confirmation. Never use a production session or recipient for those tests.

The original endpoint accepts passwords up to 128 characters. New credentials in this port are limited to 72 UTF-8 bytes to avoid silent truncation by bcrypt. Existing accounts keep their sign-in verifier. Longer new passwords are rejected at creation or rotation. Users who rely on an active session must plan for a fresh sign-in. The Web Push job has no public retry endpoint. Schedule and test it against consenting test devices separately.

## Employee account updates

Apply the additive definitions in `worker/runtime.sql` to the target D1 database before updating the Worker, then publish the frontend. Sign-in and employee management now read `cf_employee_profiles`. The request inbox uses `cf_account_changes` and its invalidation triggers. Existing employees can sign in without a phone number. New account requests require one.

The same schema update creates `cf_employee_departments` for additional duties. Existing memberships retain their primary department and need no backfill. Assignments are saved together with the membership and take effect on the next sign-in. Contracts, sales and finance share the employee's assigned branches. The transfer-agent view provides read-only access across branches. HR can approve or reject published forms across branches and export the decision, reviewer, time and note. The HR view excludes drafts, editing, deletion and reviewing one's own submissions or sales. An older single-selection client cannot overwrite a multi-department assignment.

Staff can change their avatar once every seven days. Username and password requests share a separate seven-day limit, including declined requests. A refusal keeps the old credentials, approval revokes existing sessions, and nobody can review their own request.

Active company administrators can change photos and backgrounds without waiting and immediately retry the notification test on their own installed app. For a login they administer across all its companies, «حسابي» uses `account_apply`. It verifies the current password, applies the change, supersedes any outstanding request, records the type of change and revokes all sessions. Mixed-role accounts still need an authorized reviewer for shared credentials. The weekly request limit is waived in the admin company.

Admins can revise older agency requests, withdraw and republish their own eligible sales forms without a deadline, and restore stored templates after three days. Branch permissions, print confirmation, version checks, contract links and trash retention still apply. These exceptions require no database migration.

## Archive reads and signed pages

Apply `worker/read-indexes.sql` after the core tables exist. Its five indexes are safe to apply again.
Deploy the Worker before the Pages gateway and browser bundle. The optional `append=1` upload
parameter uses a separate receipt target. The client sends only the new pages. The Worker
checks the current file, merges it in order and publishes a new version conditionally.
The combined PDF must fit within 15,000,000 bytes.

Opening a transfer row uses the authorized list fields. It does not generate a scan event.
Explicit reprints use `ownership_open` with `currentTemplate` and are restricted to archive staff.
The issued values and code identities remain tied to the saved document. Signed files have
their own explicit viewing action.

## Barcode read history

When `WRITE_MODE=enabled`, a signed-in `qr_read` records a `document_qr` event in `app__audit_events` with the authenticated reader, their name at scan time, and the verification result. A capture ID deduplicates retries. Anonymous `qr_verify` calls and archive previews do not create reads. Only users with archive access to the issuing branch can see the reader history. No historical names can be reconstructed for scans made before rollout.

For existing databases, apply the two `CREATE INDEX IF NOT EXISTS` statements `cf_qr_read_recent` and `cf_qr_read_attempt` from `worker/archive.sql` before deploying the Worker and Pages bundle. The indexes do not rewrite archived records. The reader and archive integration test in `tests/release-browser.mjs` uses an isolated database and a generated barcode.

## Ownership letter amendments

The earlier one-time migration `worker/repair-transfer-codes.sql` is separate from the read-only archive lookup upgrade below. It corrects the ownership flag only for active built-in transfer pages with a matching issued QR id, sheet, record, company and branch. It leaves approval, scan history, document content and access mode intact. The script can be repeated. Do not mark all codes on the same vehicle or record as transfers.

The archive editor stages changed fields against the issued revision and QR version. Confirmation updates the original code and archive revision together. Cancelling a print does not replace the QR data. A new document number uses a separate code.

### Ownership archive barcode upgrade

For an existing D1 database, save the current `cf_transfer_register` definition and preview the new query from `worker/archive.sql` as a read-only CTE. Compare unit IDs, printed barcode IDs, file references and approval status. The printed ID comes from the current revision or its `cf_revision_index` entry. A missing ownership flag on a built-in page requires an exact printed match.

The bootstrap uses `IF NOT EXISTS`, so replaying it leaves an existing view unchanged. Replace only this view in one D1 batch containing `DROP VIEW cf_transfer_register`, its complete `CREATE VIEW` statement from `worker/archive.sql`, and `SELECT count(*) FROM cf_transfer_files`. Keep the drop and creation together so a failure rolls back both. No table updates, QR reissue or index rebuild are needed. Deploy the matching Worker and verify the archive and scan history. For rollback, restore the saved view definition in the same way and revert the Worker.

## Document numbers

New contracts and letters reserve a number automatically. Editing «العدد» on an unissued draft can deliberately repeat another document's printed number. Clearing the field requests the next automatic number. Issued documents keep their numbers.

Use the record key and revision to identify a document. Read its printed number from the reservation label or the issued snapshot. The legacy unique `app__contracts.display_number` column is null for a second issue with the same branch, year and label. The reservation ordinal is an internal key. Its low nine decimal digits are the sequence number. The automatic allocator skips that number while any copy is reserved in the same branch, year and online or offline sequence. Keep this behavior in any rollback that handles repeated numbers.

## Installed app notifications

Apply `worker/app-push.sql` before deploying the notification Worker. Existing subscriptions have no app or browser indicator. Opening the installed app with notifications enabled registers its current endpoint in `cf_app_push`. Browser tabs retain the account inbox but do not register for pushes or display device alerts. The installed app can show a local alert if the provider failed to create a subscription.

## Register refresh

Apply `worker/register-clock.sql` to D1 after `worker/runtime.sql` and `worker/archive.sql`, before publishing the Worker and Pages bundle. The script is additive and safe to run again. It adds one row of opaque change tokens and triggers that update the relevant tokens inside the writing transaction.

Employee template selection requires both `worker/runtime.sql` and `worker/register-clock.sql` in that order before the Worker update. A row in `cf_employee_document_access` applies across the shared workspace and only within existing writing branches. A null selection restores branch defaults and an empty list blocks all templates. Archive and bank visibility stay branch-specific. Until a selection is saved, legacy personal denials apply across assigned branches, with explicit local exceptions preserved.

The existing session check reads that row when requested. A client with no tokens falls back to timed refresh. The client limits in-memory lists by size and encrypts remembered snapshots using the verified session. Logout and permission changes clear these entries. File downloads, editing, printing and reports still use live authorization. To check the release, run `node --test tests/register-clock.test.mjs` in `cloudflare` and run `tests/release-browser.mjs` against the new Pages build.

## Agency requests

Apply `worker/runtime.sql` and then `worker/backfill-agency-selection.sql` to D1 before updating the Worker. The second script uses recorded checkbox changes to restore pending selections and can be rerun safely. It leaves existing positions and archived print rows untouched. The picker keeps the former branch and date order for selections without a recorded change.

Agency request numbers are shared across branches within each register and reset by Baghdad calendar year. A new request can skip forward. Only confirmation advances the number. Reprinting and correcting an issued request preserve its original number and year. Run `node --test tests/agencies.test.mjs tests/issue.test.mjs` in `cloudflare` to check routing, permissions, ordering, print reservations and rollover.

Deploy the Worker with `agency-access.mjs` before applying `worker/northern-agencies.sql` to the Bakheet D1 database and deploying the matching Pages bundle. The SQL enables agencies for the three northern branches from the reviewed version 3 defaults and copies the active Sulaymaniyah agent's name and phone from the private directory. Check the three branch flags and contact presence after migration. A newer permissions revision or an existing contact is intentionally preserved.

The printed company routes pending agency entries. `bakheet_auto` uses its own register, while `bakheet` and `imad` use the regular register. Switching registers before issue clears the old follow-up data and selection. Confirmed requests retain their original snapshot. The director's combined view reads both lists without combining print jobs. Cross-branch access is confined to agency operations and their trash entries.

Deleting an individual agency sends it to the existing 72-hour trash. For an issued item the user must have both edit and delete access to the request. The last name requires explicit confirmation that the request itself will be retired. Restoring an item returns it outside the issued request. The `cf_agency_form_exclusions` table in `runtime.sql` prevents subsequent form edits from recreating a deleted agency until it is restored.

## Production deployment

### Print editions on Pages

The main Pages build compares the generated seed digest to `cloudflare/approved-print-build.txt`. This file records the verified D1 release. Changing the file alone cannot register templates.

For a new seed, build locally first and compare the old and new scoped hashes, including the wildcard. Rebase approved layouts with changed hashes as new versions, retaining previous layouts and issued editions. Check the rendered differences before registration. Register the seed and the matching print edition for every active shared company in D1 with a revision guard. Confirm the current build and revision resolve to a print layout for each company, then update the digest file and publish Pages. The legacy Postgres seed script does not register D1 editions.

Production Pages builds set CONTRACT_HOSTED=1. Cloudflare sets CF_PAGES=1. For a direct production upload build with CONTRACT_CLOUDFLARE_API=1 as well. Keep wrangler.json at the root. Only production has the BAKHEET service binding. Preview environments must not be given the production service.

Use the checked-in Worker dependencies and deploy the API separately when backend logic changes. A Pages push does not publish the private Worker. The one-minute job checks push delivery, trash retention and expired login sessions. The push identity is a Cloudflare secret. Never add its contents to a config file. Keep the synthetic test service separate and do not enable real notifications there.

## Cutover verification on 20 December 2026

At 13:22:05 Baghdad time the paused source contained 25,700 imported records across 78 tables. The verified private archive contained 222 objects, 711,645,983 bytes. The Cloudflare restore includes 30 accounts and excludes old session tokens. The snapshot manifest is a record of the import. Do not use it as a current count after normal work resumes.

The full isolated comparison covered 7,980 branch permission decisions, 720 QR results, 518 ownership checks, 230 archive reads and 7 photo comparisons. Synthetic integration checks included login, branch denial, numbering, form creation, two-page ownership printing, repeated confirmation, document recovery, private PDF upload with exact-byte retrieval and session revocation. The login and initial archive view were checked in Chromium and Firefox with a synthetic account. Delivery to an employee's device was not tested.

Old offline exports that still point at the GitHub origin can be imported through the JSON file option. Use a freshly downloaded offline edition for automatic transfer to the new origin.

Once writes are enabled, do not resume the legacy service or restore a source snapshot over production. If an incident occurs, pause writes first and preserve all changes after the migration boundary. Reconcile new D1 records and R2 files before rollback.
