"""Offline conversion of a verified PostgreSQL snapshot into Cloudflare D1 SQL.
No remote credentials. Run only with a protected output directory and empty target.
"""

import gzip
import hashlib
import re
import sqlite3
from contextlib import contextmanager
from decimal import Decimal
from pathlib import Path

SCOPE = ["app", "contract_private", "public"]
EXTRA = ["auth.users", "auth.identities", "storage.buckets", "storage.objects"]
EXCLUDED = {
    "instance_id",
    "confirmation_token",
    "recovery_token",
    "email_change_token_new",
    "email_change_token_current",
    "reauthentication_token",
    "phone_change_token",
}
# Preserve the type of large columns, keyed by a hash of their uncompressed value.
# SQLite stores the reference as a BLOB, so a JSON/text value cannot fake a link.
PREFIX = b"\xffBK1"
CHUNK = 35000


def q(k):
    if not re.fullmatch("[a-z_][a-z0-9_]*", k):
        raise ValueError("unexpected identifier")
    return '"' + k + '"'


def tab(name):
    return q(name.replace(".", "__"))


def lit(x):
    if x is None:
        return "NULL"
    if isinstance(x, bytes):
        return "X'" + x.hex() + "'"
    if type(x) == int:
        return str(x)
    if any(ch in x for ch in ("\r", "\n", "\x00", ";")):
        return "CAST(X'" + x.encode().hex() + "' AS TEXT)"
    return "'" + x.replace("'", "''") + "'"


def row_hash(row):
    h = hashlib.sha256()
    for value in row:
        if value is None:
            h.update(b"N")
            continue
        typ, raw = (
            (b"B", value)
            if isinstance(value, bytes)
            else (b"I" if isinstance(value, int) else b"T", str(value).encode())
        )
        h.update(typ + len(raw).to_bytes(8, "big") + raw)
    return h.digest()


def digest(rows):
    return hashlib.sha256(b"".join(sorted(rows))).hexdigest()


def columns(cur, t):
    cur.execute(
        """select a.attname,y.typname,a.attnotnull from pg_attribute a join pg_type y on y.oid=a.atttypid where a.attrelid=%s::regclass and a.attnum>0 and not a.attisdropped order by a.attnum""",
        (t,),
    )
    return [(k, v, nn) for k, v, nn in cur if t != "auth.users" or k not in EXCLUDED]


def kind(t):
    if t in ("int8", "int4", "int2", "bool", "iqd"):
        return "INTEGER"
    if t == "bytea":
        return "BLOB"
    return "TEXT"


def keys(cur, t):
    if t in EXTRA:
        return ['PRIMARY KEY ("id")'] + (
            {
                "auth.identities": [
                    'FOREIGN KEY ("user_id") REFERENCES "auth__users"("id")'
                ],
                "storage.objects": [
                    'FOREIGN KEY ("bucket_id") REFERENCES "storage__buckets"("id")',
                    'UNIQUE ("bucket_id","name")',
                ],
            }.get(t, [])
        )
    cur.execute(
        """select contype,pg_get_constraintdef(oid) from pg_constraint where conrelid=%s::regclass and contype in ('p','u','f') order by conname""",
        (t,),
    )
    out = []
    for typ, s in cur:
        s = re.sub(
            r"REFERENCES (?:public\.)?ownership_qr\(",
            "REFERENCES public.ownership_qr(",
            s,
        )
        s = re.sub(
            r"REFERENCES ([a-z_]+)\.([a-z_]+)\(",
            lambda m: "REFERENCES " + tab(m[1] + "." + m[2]) + "(",
            s,
        )
        if not re.fullmatch(r'[A-Za-z_(),0-9" ]+', s):
            raise ValueError("unsupported constraint: " + s)
        if typ == "f":
            s += " DEFERRABLE INITIALLY DEFERRED"
        out.append(s)
    return out


def values(rows):
    for x in rows:
        if isinstance(x, bool):
            yield int(x)
        elif isinstance(x, Decimal):
            assert int(x) == x and abs(x) < 2**63
            yield int(x)
        elif isinstance(x, memoryview):
            yield x.tobytes()
        else:
            yield x


def export(cn, directory, source_id, counts, previous=None):
    if not __debug__:
        raise RuntimeError("Do not disable verification")
    if (
        Path.cwd().resolve() in directory.resolve().parents
        or (directory / ".git").exists()
    ):
        raise ValueError("Select a private directory outside the working tree")
    cur = cn.cursor()
    cur.execute(
        "SELECT current_setting('transaction_read_only'),current_setting('transaction_isolation')"
    )
    ro, level = cur.fetchone()
    if ro != "on" or level not in ("repeatable read", "serializable"):
        raise ValueError("Require a consistent read-only snapshot")
    dbpath = directory / "stage.db"
    if dbpath.exists():
        raise FileExistsError("Use a new output directory")
    db = sqlite3.connect(dbpath)
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("PRAGMA temp_store=MEMORY")
    db.execute("BEGIN")

    def emit(statement):
        if len(statement.encode()) > 97500:
            raise ValueError("D1 statement too long")
        db.execute(statement)

    emit("PRAGMA defer_foreign_keys=ON")
    emit(
        "CREATE TABLE cf_payload (digest TEXT NOT NULL,part INTEGER NOT NULL,content BLOB NOT NULL,PRIMARY KEY(digest,part))"
    )
    emit(
        "CREATE TABLE cf_snapshot (source_time TEXT NOT NULL,relation TEXT PRIMARY KEY,rows_total INTEGER NOT NULL,sha256 TEXT NOT NULL)"
    )
    cur = cn.cursor()
    cur.execute("SET LOCAL TIME ZONE 'UTC'")
    cur.execute(
        "SELECT schemaname||'.'||tablename FROM pg_tables WHERE schemaname=ANY(%s) ORDER BY 1",
        (SCOPE,),
    )
    tables = EXTRA + [r[0] for r in cur]
    assert set(tables) == {t for t in counts if t.split(".")[0] in SCOPE or t in EXTRA}
    cols = {}
    for t in tables:
        cols[t] = columns(cur, t)
        defs = [
            q(k)
            + " "
            + kind(v)
            + (" NOT NULL" if nn else "")
            + (" CHECK(" + q(k) + " IN (0,1))" if v == "bool" else "")
            for k, v, nn in cols[t]
        ]
        emit("CREATE TABLE " + tab(t) + " (" + ",".join(defs + keys(cur, t)) + ")")
    seen = set()

    def packed(val):
        if not isinstance(val, (str, bytes)):
            return val
        raw = val.encode() if isinstance(val, str) else val
        if len(raw) <= 12000 and not raw.startswith(PREFIX):
            return val
        ident = hashlib.sha256(raw).hexdigest()
        if ident not in seen:
            content = gzip.compress(raw, compresslevel=5, mtime=0)
            for i in range(0, len(content), CHUNK):
                emit(
                    "INSERT INTO cf_payload VALUES('"
                    + ident
                    + "',"
                    + str(i // CHUNK)
                    + ","
                    + lit(content[i : i + CHUNK])
                    + ")"
                )
            seen.add(ident)
        return PREFIX + (b"T" if isinstance(val, str) else b"B") + bytes.fromhex(ident)

    for t in tables:
        fields = []
        for name, typ, _ in cols[t]:
            col = q(name)
            fields.append(
                ("to_jsonb(" + col + ")::text")
                if typ.startswith("_")
                else (col if kind(typ) != "TEXT" else col + "::text")
            )
        sql_text = (
            "SELECT "
            + ",".join(fields)
            + " FROM "
            + ".".join(q(k) for k in t.split("."))
        )
        hashes = []
        with relation_rows(cn, previous, t, sql_text, fields) as rows:
            prefix = "INSERT INTO " + tab(t) + " VALUES"
            buffer = ""
            for row in rows:
                data = tuple(values(row))
                hashes.append(row_hash(data))
                record = "(" + ",".join(lit(packed(v)) for v in data) + ")"
                if buffer and len((buffer + record).encode()) > 92000:
                    emit(prefix + buffer)
                    buffer = ""
                buffer += ("," if buffer else "") + record
            if buffer:
                emit(prefix + buffer)
        assert len(hashes) == counts[t], t
        emit(
            "INSERT INTO cf_snapshot VALUES("
            + ",".join(map(lit, (source_id, t, len(hashes), digest(hashes))))
            + ")"
        )
    for stmt in [
        "CREATE UNIQUE INDEX one_draft_per_contract ON app__revisions(contract_id) WHERE state='draft'",
        "CREATE UNIQUE INDEX revision_issued_form ON app__revisions(issued_form_id) WHERE issued_form_id IS NOT NULL",
        "CREATE UNIQUE INDEX approvals_pending ON contract_private__approvals(company_id,kind,subject) WHERE state='pending' AND kind='access'",
        "CREATE UNIQUE INDEX ownership_qr_document_revision ON public__ownership_qr(company,branch_id,record_key,sheet_key,fingerprint)",
        "CREATE INDEX register_branch ON app__contracts(branch_id,number_year,number_seq)",
        "CREATE INDEX sales_branch ON contract_private__sales_forms(branch_id,published)",
        "CREATE INDEX sales_author ON contract_private__sales_forms(author,published)",
        "CREATE INDEX transfer_lookup ON public__ownership_qr(branch_id,vin)",
        "CREATE INDEX alert_inbox ON contract_private__form_alerts(recipient,created_at)",
    ]:
        emit(stmt)
    db.commit()
    print(
        "Built",
        len(tables),
        "tables,",
        len(seen),
        "distinct compressed fields",
        flush=True,
    )
    verify(db)
    db.close()


def verify(db):
    if not __debug__:
        raise RuntimeError("Do not disable verification")
    assert db.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
    assert not db.execute("PRAGMA foreign_key_check").fetchall()

    def unpack(v):
        if not isinstance(v, bytes) or not v.startswith(PREFIX):
            return v
        assert len(v) == 37 and v[4:5] in (b"T", b"B")
        parts = db.execute(
            "select content from cf_payload where digest=? order by part",
            (v[5:].hex(),),
        )
        raw = gzip.decompress(b"".join(r[0] for r in parts))
        assert hashlib.sha256(raw).digest() == v[5:]
        return raw.decode() if v[4:5] == b"T" else raw

    total = 0
    for relation, n, sha in db.execute(
        "SELECT relation, rows_total, sha256 FROM cf_snapshot"
    ):
        rows = [
            row_hash(tuple(unpack(v) for v in row))
            for row in db.execute("select * from " + tab(relation))
        ]
        if n != len(rows) or digest(rows) != sha:
            raise ValueError("content mismatch " + relation)
        total += n
    print(
        "All source rows verified",
        total,
        "payload chunks",
        db.execute("SELECT count(*) FROM cf_payload").fetchone()[0],
        flush=True,
    )
    return total


@contextmanager
def relation_rows(cn, previous, t, sql_text, fields):
    # Use the verified local PG restore for the largest tables only when the
    # source computes exactly the same SHA-256 over each selected record.
    # A single mismatch falls back to streaming the entire table from source.
    source = cn
    if previous and t in {
        "app.revisions",
        "contract_private.print_layouts",
        "app.template_versions",
        "contract_private.form_photos",
    }:
        fingerprint = (
            "SELECT encode(sha256(convert_to(json_build_array("
            + ",".join(fields)
            + ")::text,'UTF8')),'hex')"
            + sql_text[sql_text.index(" FROM ") :]
        )

        def fingerprints(db):
            with db.cursor() as cur:
                cur.execute("SET LOCAL TIME ZONE 'UTC'")
                cur.execute(fingerprint)
                return sorted(r[0] for r in cur)

        if fingerprints(previous) == fingerprints(cn):
            source = previous
    with source.cursor(name="read_table") as rows:
        rows.itersize = (
            8 if t in ("app.revisions", "contract_private.print_layouts") else 200
        )
        rows.execute(sql_text)
        yield rows
