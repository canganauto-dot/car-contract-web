"""Create and replay a checked D1 import or staging-only incremental update.
No network access. SQL contains private data. Keep in protected storage.
"""

import hashlib
import sqlite3
from collections import Counter
from pathlib import Path

from snapshot import lit, q, verify

DELAY = {
    "app__companies": ("form_priority_id",),
    "app__contracts": ("current_revision_id",),
    "app__revisions": ("customer_photo_id", "previous_revision_id"),
    "app__receipts": ("reverses_receipt_id",),
}
METADATA = "SELECT * FROM cf_snapshot ORDER BY relation"


def ordered_tables(db):
    deps = {}
    for (name,) in db.execute(
        "select name from sqlite_master where type='table' and name not like 'sqlite_%' and name not like '\\_cf%' escape '\\' order by name"
    ):
        refs = db.execute("pragma foreign_key_list(" + q(name) + ")").fetchall()
        delayed = {r[0] for r in refs if r[3] in DELAY.get(name, ())}
        deps[name] = {r[2] for r in refs if r[0] not in delayed}
    order = []
    while len(order) < len(deps):
        ready = [
            t
            for t, requires in deps.items()
            if t not in order and requires <= set(order)
        ]
        if not ready:
            raise ValueError("Unhandled circular dependency")
        order.extend(ready)
    return order


def schema(db):
    return sorted(
        db.execute(
            "SELECT name,sql FROM sqlite_master WHERE sql is not null and name not like 'sqlite_%' and name not like '\\_cf%' escape '\\'"
        )
    )


def columns(db, table):
    info = list(db.execute("PRAGMA table_info(" + q(table) + ")"))
    keys = [r[1] for r in sorted(info, key=lambda r: r[5]) if r[5]]
    if not keys:
        raise ValueError("Missing key in " + table)
    return [r[1] for r in info], keys


def rows(db, table, fields, keys):
    result = {}
    if not db:
        return result
    for r in db.execute("SELECT * FROM " + q(table)):
        row = dict(zip(fields, r))
        pk = tuple(row[k] for k in keys)
        if pk in result or None in pk:
            raise ValueError("Invalid key in " + table)
        result[pk] = row
    return result


def predicate(keys, values):
    return " AND ".join(q(k) + " IS " + lit(v) for k, v in zip(keys, values))


def update(table, changes, where):
    return (
        "UPDATE "
        + q(table)
        + " SET "
        + ",".join(q(c) + "=" + lit(v) for c, v in changes.items())
        + " WHERE "
        + where
    )


def chunk_inserts(table, records):
    prefix = "INSERT INTO " + q(table) + " VALUES"
    buf = ""
    for row in records:
        rec = "(" + ",".join(lit(x) for x in row.values()) + ")"
        if buf and len((buf + rec).encode()) > 92000:
            yield prefix + buf
            buf = ""
        buf += ("," if buf else "") + rec
    if buf:
        yield prefix + buf


def validate(db, expected):
    if list(db.execute(METADATA)) != list(expected.execute(METADATA)):
        raise ValueError("Unexpected snapshot")
    verify(db)

    def chunks(store):
        return [
            (k, n, hashlib.sha256(raw).digest())
            for k, n, raw in store.execute(
                "SELECT digest,part,content FROM cf_payload ORDER BY digest,part"
            )
        ]

    if chunks(db) != chunks(expected):
        raise ValueError("Incorrect payloads")
    for name in ordered_tables(expected):
        for stmt in ("foreign_key_list", "table_info"):
            query = "PRAGMA " + stmt + "(" + q(name) + ")"
            if list(db.execute(query)) != list(expected.execute(query)):
                raise ValueError("Schema mismatch in " + name)


def script(target, baseline=None):
    """Only applies to an unbound staging DB. Rehearse each individual statement
    with foreign keys checked at every commit, even on cyclic references."""
    if not __debug__:
        raise RuntimeError("Verification required")
    order = ordered_tables(target)
    db = sqlite3.connect(":memory:")
    stats = Counter()
    sql = []

    def emit(stmt):
        if len(stmt.encode()) >= 98000:
            raise ValueError("Oversized D1 statement")
        db.execute(stmt)
        db.commit()
        sql.append(stmt + ";\n")

    if baseline is not None:
        if schema(target) != schema(baseline):
            raise ValueError("Schema changed. Rebuild staging")
        verify(baseline)
        baseline.backup(db)
    db.execute("PRAGMA foreign_keys=ON")
    if baseline is None:
        for (definition,) in target.execute(
            "select sql from sqlite_master where type='table' and sql is not null"
        ):
            emit(definition)
    else:
        old = list(baseline.execute(METADATA))
        # Reject a stale/replayed patch before changing any data. This target
        # must have no other writer until the final migration is complete.
        emit("CREATE TABLE cf_import_guard (ok INTEGER NOT NULL CHECK(ok=1))")
        emit(
            "INSERT INTO cf_import_guard SELECT count(*)="
            + str(len(old))
            + " FROM cf_snapshot"
        )
        for row in old:
            emit(
                "INSERT INTO cf_import_guard SELECT count(*)=1 FROM cf_snapshot WHERE "
                + predicate(["source_time", "relation", "rows_total", "sha256"], row)
            )
    pending = []
    deletes = {}
    for table in order:
        fields, keys = columns(target, table)
        before = rows(baseline, table, fields, keys)
        after = rows(target, table, fields, keys)
        deletes[table] = []
        batch = []
        for pk, old in before.items():
            if pk in after:
                continue
            where = predicate(keys, pk)
            clear = {k: None for k in DELAY.get(table, ()) if old.get(k) is not None}
            if clear:
                emit(update(table, clear, where))
            deletes[table].append("DELETE FROM " + q(table) + " WHERE " + where)
        for pk, record in after.items():
            old = before.get(pk)
            if old == record:
                continue
            where = predicate(keys, pk)
            changed = {k: v for k, v in record.items() if old is None or old[k] != v}
            for k in DELAY.get(table, ()):
                if changed.get(k) is not None:
                    pending.append(update(table, {k: changed[k]}, where))
                    changed[k] = None
            if old is None:
                batch.append(changed)
                stats["insert"] += 1
            else:
                emit(update(table, changed, where))
                stats["update"] += 1
        for stmt in chunk_inserts(table, batch):
            emit(stmt)
    for stmt in pending:
        emit(stmt)
    for table in reversed(order):
        for stmt in deletes[table]:
            emit(stmt)
            stats["delete"] += 1
    if baseline is None:
        for (definition,) in target.execute(
            "select sql from sqlite_master where type='index' and sql is not null"
        ):
            emit(definition)
    else:
        emit("DROP TABLE cf_import_guard")
    validate(db, target)
    db.close()
    return "".join(sql), dict(stats)


def read_export(path, expected):
    def restrict(action, a, b, db_name, trigger):
        if action in (sqlite3.SQLITE_ATTACH, sqlite3.SQLITE_DETACH):
            return sqlite3.SQLITE_DENY
        if action == sqlite3.SQLITE_FUNCTION and str(b).lower() in (
            "readfile",
            "writefile",
            "load_extension",
        ):
            return sqlite3.SQLITE_DENY
        return sqlite3.SQLITE_OK

    db = sqlite3.connect(":memory:")
    db.set_authorizer(restrict)
    try:
        db.executescript(Path(path).read_text(encoding="utf-8-sig"))
        validate(db, expected)
    finally:
        db.close()
