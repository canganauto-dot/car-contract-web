"""Compare an isolated PostgreSQL restore and its corresponding D1 export.

Supply an explicit local PostgreSQL connection and private SQLite path.
Expected data is never emitted to a console, file, or a network service.
"""

import hashlib
import json
import subprocess
from pathlib import Path


def compare(cn, sqlite_path):
    import psycopg2

    if (
        cn.info.host not in ("127.0.0.1", "::1")
        or not cn.info.dbname.startswith("verify_")
        or cn.autocommit
    ):
        raise ValueError("Use only an isolated loopback verification restore")
    try:
        cn.set_session(readonly=True)
        c = cn.cursor()
        c.execute("SET LOCAL TIME ZONE 'UTC'")
        c.execute("""with templates as (
         select jsonb_build_object('contractType',v) d from unnest(array['cash','installment','external','exchange']) v
         union select jsonb_build_object('standaloneBook',substring(template_key from 6)) from app.templates where template_key~'^book:[0-9]+$'
         union select jsonb_build_object('standaloneBook',0)
        ), permission_set as (
         select a.id u,b.id br,co.code,co.id company from app.employees a cross join app.branches b join app.companies co on co.id=b.company_id
        ) select u,code,br,
         contract_private.can_branch(company,br,u),
         contract_private.can_manage(company,br,u),
         contract_private.can_write_branch(company,br,u),
         contract_private.has_document_archive(company,br,u),
         contract_private.can_view_transfer(company,br,u),
         (select json_agg(json_build_object('data',t.d,'ok',contract_private.can_issue_document(company,br,u,t.d) AND contract_private.can_write_branch(company,br,u))) from templates t)
         from permission_set""")
        raw = c.fetchall()
        c.execute(
            "select id,public.contract_portal(id,'session','{}') from app.employees where active"
        )
        profiles = {k: v for k, v in c if v and v.get("companies")}
        ref = {"comparisons": raw, "profiles": profiles}
        pages = []
        for actor, profile in profiles.items():
            co = profile["companies"][0]
            if co["role"] != "administrator" and co["department"] not in (
                "contracts",
                "sales",
            ):
                continue
            for mode, group in [
                ("archive", "contracts"),
                ("archive", "letters"),
                ("drafts", "contracts"),
                ("picker", "contracts"),
            ]:
                if co["department"] == "sales" and mode != "picker":
                    continue
                params = {
                    "mode": mode,
                    "collection": group,
                    "company": co["id"],
                    "size": 25,
                }
                for page in range(10):
                    c.execute(
                        "select public.workspace_documents(%s,%s)",
                        (actor, json.dumps(params)),
                    )
                    expected = c.fetchone()[0]
                    pages.append(
                        {"actor": actor, "params": params, "expected": expected}
                    )
                    if not expected["more"] or co["role"] != "administrator":
                        break
                    row = expected["rows"][-1]
                    params = dict(
                        params,
                        before=row["changed"],
                        cursor=row["record"],
                        cursorKind=row["type"],
                    )
        ref["expectedPages"] = pages
        ref["agencyLists"] = []
        ref["legacyLists"] = []
        for actor, profile in profiles.items():
            co = profile["companies"][0]
            if co["role"] != "administrator" and co["department"] != "contracts":
                continue
            p = {"company": co["id"]}
            c.execute("savepoint branch_rules")
            try:
                c.execute(
                    "select public.agency_register(%s,'agency_list',%s)",
                    (actor, json.dumps(p)),
                )
                ref["agencyLists"].append([actor, p, c.fetchone()[0]])
            except psycopg2.errors.InsufficientPrivilege:
                ref["agencyLists"].append([actor, p, None])
            finally:
                c.execute("rollback to savepoint branch_rules")
            for _ in range(2):
                c.execute(
                    "select public.contract_archive(%s,'list',%s)",
                    (actor, json.dumps(p)),
                )
                rows = c.fetchone()[0]
                ref["legacyLists"].append([actor, p, rows])
                if len(rows) < 16:
                    break
                p = dict(p, after=rows[-1]["record"])
        admin = next(
            k
            for k, p in profiles.items()
            if p["companies"][0]["role"] == "administrator"
        )
        params = {"company": "bakheet", "layoutVersions": {}, "printBuild": "check"}
        c.execute(
            "select public.contract_portal(%s,'layouts',%s)",
            (admin, json.dumps(params)),
        )
        ref["expectedLayouts"] = {
            "actor": admin,
            "params": params,
            "baseline": c.fetchone()[0],
        }
        c.execute(
            """select id, null::uuid,public.document_qr(null,'verify',jsonb_build_object('id',id)) from public.ownership_qr union all select id,%s::uuid,public.document_qr(%s,'verify_staff',jsonb_build_object('id',id)) from public.ownership_qr""",
            (admin, admin),
        )
        ref["qr"] = c.fetchall()
        sales = []
        ref["extraSettings"] = []
        for actor, pr in profiles.items():
            co = pr["companies"][0]
            if co["department"] == "agent":
                continue
            for action in (
                "agent_directory",
                "paper_fields",
                "layout_revision",
                "preferred",
                "routing",
            ):
                p = {"company": co["id"]}
                if (
                    action == "layout_revision"
                    and co["role"] != "administrator"
                    and co["department"] not in ("management", "contracts")
                ):
                    continue
                if action in ("preferred", "routing"):
                    if action == "routing":
                        p["plateRouting"] = None
                    c.execute(
                        "select public.form_brand_preference(%s,%s)",
                        (actor, json.dumps(p)),
                    )
                else:
                    c.execute(
                        "select public.workspace_tools(%s,%s,%s)",
                        (actor, action, json.dumps(p)),
                    )
                ref["extraSettings"].append([actor, action, p, c.fetchone()[0]])
            for action in ("forms_list", "alerts"):
                p = {"company": co["id"]}
                c.execute(
                    "select public.sales_forms(%s,%s,%s)",
                    (actor, action, json.dumps(p)),
                )
                sales.append([actor, action, p, c.fetchone()[0]])
        ref["sales"] = sales
        c.execute("""select t.client_key,c.code from contract_private.reservations t join app.companies c on c.id=t.company_id left join contract_private.workspace_records w using(client_key) left join contract_private.sales_forms s on s.contract_key=t.client_key
        where t.issued or w.draft is not null order by s.published desc nulls last, t.client_key limit 30""")
        links = c.fetchall()
        cases = []
        for actor, pr in profiles.items():
            for record, brand in links if actor == admin else links[:3]:
                p = {"company": brand, "editorRecord": record}
                c.execute("savepoint editor_link")
                try:
                    c.execute(
                        "select public.sales_forms(%s,'form_read',%s)",
                        (actor, json.dumps(p)),
                    )
                    cases.append([actor, p, c.fetchone()[0]])
                except psycopg2.errors.InsufficientPrivilege:
                    cases.append([actor, p, None])
                finally:
                    c.execute("rollback to savepoint editor_link")
        ref["linkedForms"] = cases
        cn.rollback()
        cn.set_session(readonly=False)
        c.execute("SET LOCAL TIME ZONE 'UTC'")
        c.execute(
            "select f.id,c.code,f.author,f.published from contract_private.sales_forms f join app.companies c on c.id=f.company_id order by f.changed desc"
        )
        allrows = c.fetchall()
        ref["directories"] = []
        for co in profiles[admin]["companies"]:
            if co["role"] != "administrator":
                continue
            params = {"company": co["id"]}
            c.execute(
                "select public.contract_portal(%s,'members',%s)",
                (admin, json.dumps(params)),
            )
            ref["directories"].append([admin, params, c.fetchone()[0]])
        details = []
        for actor, pr in profiles.items():
            subset = (
                allrows
                if actor == admin
                else allrows[:4] + [row for row in allrows if not row[3]][:3]
            )
            for fid, brand, _, _ in subset:
                p = {"company": brand, "id": fid}
                c.execute("savepoint sample")
                try:
                    c.execute(
                        "select public.sales_forms(%s,'form_read',%s)",
                        (actor, json.dumps(p)),
                    )
                    result = c.fetchone()[0]
                    photos = []
                    for v in (result or {}).get("data", {}).get("formPhotos") or []:
                        c.execute(
                            "select jpeg from contract_private.form_photos where form_id=%s and id=%s",
                            (fid, v["id"]),
                        )
                        pic = c.fetchone()
                        if pic:
                            photos.append((v["id"], hashlib.sha256(pic[0]).hexdigest()))
                    details.append([actor, p, result, photos])
                except psycopg2.errors.InsufficientPrivilege:
                    details.append([actor, p, None, []])
                finally:
                    c.execute("rollback to savepoint sample")
        cn.rollback()
        ref["details"] = details
        c.execute("SET LOCAL TIME ZONE 'UTC'")
        ownership = []
        for actor, pr in profiles.items():
            co = pr["companies"][0]
            if co["department"] not in ("agent", "contracts", "management"):
                continue
            p = {"company": co["id"], "includePrinted": True}
            if co["department"] == "agent":
                c.execute(
                    "select public.workspace_tools(%s,'ownership_branches',%s)",
                    (actor, json.dumps(p)),
                )
                ownership.append(
                    [actor, {**p, "action": "ownership_branches"}, c.fetchone()[0]]
                )
            c.execute(
                "select public.workspace_tools(%s,'ownership_list',%s)",
                (actor, json.dumps(p)),
            )
            rows = c.fetchone()[0]
            ownership.append([actor, {**p, "action": "ownership_list"}, rows])
            if actor == admin or co["department"] == "agent":
                for row in rows[:3]:
                    p = {
                        "company": row["company"],
                        "id": row["unit_id"],
                        "revision": row["revision_id"],
                    }
                    c.execute(
                        "select public.workspace_tools(%s,'ownership_open',%s)",
                        (actor, json.dumps(p)),
                    )
                    ownership.append(
                        [actor, {**p, "action": "ownership_open"}, c.fetchone()[0]]
                    )
        ref["ownership"] = ownership
        c.execute("""select distinct on (r.print_layout_digest,doc.kind, r.revision_no>1)
            doc.client_key,co.code,r.id
            from app.contracts doc join app.revisions r on r.id=doc.current_revision_id
            join app.companies co on co.id=doc.company_id
            where doc.archive_removed_at is null and r.state='finalized'
            order by r.print_layout_digest,doc.kind,r.revision_no>1,r.revision_no desc""")
        ref["reads"] = []
        for record, brand, rid in c.fetchall():
            p = {
                "company": brand,
                "record": record,
                "revision": rid,
                "includeTimeline": True,
            }
            c.execute("savepoint read_back")
            try:
                c.execute(
                    "select public.contract_archive(%s,'read',%s)",
                    (admin, json.dumps(p)),
                )
                response = c.fetchone()[0]
                config = response.pop("config")

                def normalize(obj):
                    if isinstance(obj, float) and obj.is_integer():
                        return int(obj)
                    if isinstance(obj, list):
                        return [normalize(v) for v in obj]
                    if isinstance(obj, dict):
                        return {k: normalize(v) for k, v in obj.items()}
                    return obj

                response["digest"] = hashlib.sha256(
                    json.dumps(
                        normalize(config),
                        sort_keys=True,
                        ensure_ascii=False,
                        separators=(",", ":"),
                    ).encode()
                ).hexdigest()
                ref["reads"].append([admin, p, response])
            finally:
                c.execute("rollback to savepoint read_back")

    finally:
        cn.rollback()
    harness = Path(__file__).resolve().parents[1] / "tests" / "parity.mjs"
    test = subprocess.run(
        ["node", str(harness), str(sqlite_path)],
        input=json.dumps(ref).encode(),
        check=False,
        capture_output=True,
        timeout=240,
    )
    if not test.stdout:
        reason = test.stderr.decode("utf8", errors="replace")
        import re

        errors = re.findall(
            r"(?:Error|TypeError|SyntaxError): [a-zA-Z ._:]{1,72}", reason
        )
        raise RuntimeError("Cannot complete comparison " + str(errors[:1]))
    result = json.loads(test.stdout)
    if test.returncode or result["differences"]:
        raise ValueError("Mismatch in " + ",".join(result["differences"]))
    return result
