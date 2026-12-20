"""Report missing operations before attempting a production switch."""

import json
import re
import sys
from pathlib import Path


def coverage(root):
    existing = (root / "supabase/functions/contract-access/index.ts").read_text(
        encoding="utf-8"
    )
    # Only names recognized by the current application endpoint.
    recognized = set(re.findall(r'\baction\s*===\s*"([a-z_]+)"', existing))
    for group in re.findall(r'\[((?:"[a-z_]+",?)+)\]\.includes\(action\)', existing):
        recognized.update(json.loads("[" + group + "]"))
    port = (root / "cloudflare/worker/operations.mjs").read_text(encoding="utf8")
    wired = set(re.findall(r'\bp\.action\s*===\s*"([a-z_]+)"', port))
    return recognized, wired


if __name__ == "__main__":
    known, wired = coverage(Path(__file__).resolve().parents[2])
    print(
        "Detected actions", len(known), "Routed in private staging", len(known & wired)
    )
    # Both legacy endpoints must stay unreachable from Pages. Initial setup
    # is over. Push redelivery is the private Worker's scheduler.
    retired = {"bootstrap", "push_retry"}
    missing = known - wired - retired
    print("Retired public endpoints:", ", ".join(sorted(retired)))
    print("Not routed:", ", ".join(sorted(missing)))
    print(
        "This inventory does not cover binary uploads, scheduled jobs, or behavior parity."
    )
    sys.exit(1 if missing or retired & wired else 0)
