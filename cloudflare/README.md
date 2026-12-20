# Bakheet Cloudflare migration

## Deployment state

This directory contains the private migration service and database conversion tools. The existing Pages application still uses the original service for production. The D1 target is a point-in-time staging copy. Do not publish a new application endpoint or retire the source while the parity gate remains open.

| Component | Current use |
| --- | --- |
| bakheet-contracts.pages.dev | Existing live static application |
| bakheet-contracts | D1 staging database, private binding DB |
| bakheet-contracts-archive | Private R2 storage, binding ARCHIVE |
| bakheet-contracts-core | Private Worker with no public or preview URLs. Direct HTTP returns 404. |
| Production PostgreSQL and Storage | Authoritative until a coordinated switch |

The repository contains no snapshots, production user records, object names, credentials or private keys. Keep private exports outside the repository, including transient SQLite and SQL files. The Windows recovery copies use the original Windows user's DPAPI profile. Retain the profile and the protected backups together until an independent restore has been tested. An encrypted file copied to another PC alone will not be usable.

## What the conversion preserves

The source inventory covers application and private tables, selected identity columns for existing login verification, and object metadata. The original full backup also contains platform tables. Session tokens, password recovery tokens and platform administration tables are excluded from the runtime copy. Users will need to sign in again on cutover. Large values are referenced by a binary marker, SHA-256 of the uncompressed bytes and a value type. They are gzip-compressed and split into 35,000-byte chunks in cf_payload. The Worker checks the digest on read.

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

The live site must never be pointed at a partial port. The Worker accepts calls via a trusted service binding. It has no public HTTP API. The migration config omits WRITE_MODE and SEND_PUSH. Do not set these in a snapshot receiving deltas. Session handling and download auditing maintain their own state. PDF upload, draft and management mutations require WRITE_MODE set to enabled. Delivery also requires SEND_PUSH set to enabled and a valid FORM_VAPID_JWK secret. Only run worker/activate.sql after the final import. Its queue trigger is intentionally absent from migration snapshots. Do not create a real push schedule for a rehearsal.

worker/runtime.sql creates service-local session, rate limit, transaction and upload receipt state. worker/archive.sql creates archive views. These must be present on isolated synthetic targets. Use a separate database, bucket and private Worker for write integration tests. Require a successful retry of the same upload and request ID, download byte equality, branch denial, stale draft conflict and an idempotent agency confirmation. Never use a production session or recipient for those tests.

The original endpoint accepts passwords up to 128 characters. New credentials in this port are limited to 72 UTF-8 bytes to avoid silent truncation by bcrypt. Existing accounts keep their sign-in verifier. Resolve the new-password length behavior before cutover. Users who rely on an active session must plan for a fresh sign-in. The Web Push job has no public retry endpoint. Schedule and test it against consenting test devices separately.

## Verification checkpoint on 20 December 2026

The source restore and private migration mirror were compared at separate checkpoints. The detailed behavior sample uses the first restored source database. The last full D1 export comparison at 12:18:42 Baghdad source time covered 25,608 rows across 78 tables plus 1,609 payload chunks. R2 had 222 verified source objects. These numbers describe snapshots and do not imply continuing synchronization.

The disposable private integration service processed a dummy login, branch number allocation and denial, repeated draft saves, stale edit conflict, agency save, preview, prepare and repeated confirmation, PDF upload twice with exact retrieval, logout and denied session reuse. These tests did not publish, delete or sign an actual contract. The private migration service did not accept application writes.
