"""Run with python -B -m unittest discover -s cloudflare/tests."""

import gzip
import hashlib
import sqlite3
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "migration"))
from snapshot import PREFIX, digest, row_hash, verify
from transfer import script, validate


def fixture(revision):
    db = sqlite3.connect(":memory:")
    db.executescript("""
     PRAGMA foreign_keys=ON;
     CREATE TABLE cf_payload(digest TEXT,part INTEGER,content BLOB,PRIMARY KEY(digest,part));
     CREATE TABLE cf_snapshot(source_time TEXT,relation TEXT PRIMARY KEY,rows_total INTEGER,sha256 TEXT);
     CREATE TABLE app__contracts(id TEXT PRIMARY KEY, current_revision_id TEXT REFERENCES app__revisions(id));
     CREATE TABLE app__revisions(id TEXT PRIMARY KEY,contract_id TEXT NOT NULL REFERENCES app__contracts(id),
        previous_revision_id TEXT REFERENCES app__revisions(id),customer_photo_id TEXT, body TEXT);
    """)
    text = "تجربة تسوية\n;" * 6200
    raw = text.encode()
    sha = hashlib.sha256(raw)
    db.execute(
        "INSERT INTO cf_payload VALUES (?,0,?)",
        (sha.hexdigest(), gzip.compress(raw, mtime=0)),
    )
    db.execute("INSERT INTO app__contracts VALUES ('c',NULL)")
    rows = []
    for index in range(revision):
        key = str(index)
        parent = None if index == 0 else str(index - 1)
        base = (key, "c", parent, None)
        db.execute(
            "INSERT INTO app__revisions VALUES (?,?,?,?,?)",
            (*base, PREFIX + b"T" + sha.digest()),
        )
        rows.append(row_hash((*base, text)))
    head = str(revision - 1)
    db.execute("UPDATE app__contracts SET current_revision_id=?", (head,))
    for name, hashes in [("contracts", [row_hash(("c", head))]), ("revisions", rows)]:
        db.execute(
            "INSERT INTO cf_snapshot VALUES (?,?,?,?)",
            (str(revision), "app." + name, len(hashes), digest(hashes)),
        )
    db.commit()
    return db


class MigrationTests(unittest.TestCase):
    def test_circular_links_and_stale_replay(self):
        first, second = fixture(1), fixture(2)
        stage = sqlite3.connect(":memory:")
        stage.execute("PRAGMA foreign_keys=ON")
        sql, _ = script(first)
        stage.executescript(sql)
        validate(stage, first)
        diff, _ = script(second, first)
        stage.executescript(diff)
        validate(stage, second)
        with self.assertRaises(sqlite3.IntegrityError):
            stage.executescript(diff)

    def test_corruption(self):
        stage = fixture(1)
        stage.execute("UPDATE cf_payload SET content=?", (gzip.compress(b"tampered"),))
        with self.assertRaises((ValueError, AssertionError)):
            verify(stage)

    def test_reject_schema_drift(self):
        first, second = fixture(1), fixture(2)
        second.execute("ALTER TABLE app__contracts ADD COLUMN owner TEXT")
        with self.assertRaisesRegex(ValueError, "Schema changed"):
            script(second, first)
