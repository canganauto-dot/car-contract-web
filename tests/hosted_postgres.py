"""Run only against a fresh, temporary cluster created by this process (psycopg 3).
Set PG_TEST_BIN to a native PostgreSQL bin directory. No external DSN is accepted.
Auth and Storage here are schema fixtures, not Supabase HTTP services.
"""
import os
import secrets
import socket
import subprocess
import sys
import tempfile
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
import base64
import hmac
import json
import time

import psycopg

HERE = Path(__file__).resolve().parent
BIN = Path(os.environ['PG_TEST_BIN'])
BOOTSTRAP = (HERE/'hosted-bootstrap.sql').read_text(encoding='utf-8')
def invoke(program,*args):
    subprocess.run([str(BIN / program),*map(str,args)],check=True,
                   creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))

def check_parallel_numbers(db, dsn):
    actor = db.execute("SELECT employee FROM contract_private.handles WHERE username='admin'").fetchone()[0]
    def claim(i):
        payload = dict(record=f'parallel-annual-{i}', company='imad' if i % 2 else 'bakheet',
                       branch='الدورة', mode='claim')
        with psycopg.connect(dsn, autocommit=True) as worker:
            return worker.execute('SELECT public.contract_number(%s,%s::jsonb)',
                                  (actor,json.dumps(payload))).fetchone()[0]
    with ThreadPoolExecutor(max_workers=6) as pool:
        first = list(pool.map(claim, range(16)))
        second = list(pool.map(claim, range(16)))
    assert first == second
    assert len({row['numberYear'] for row in first}) == 1
    assert len({row['number'] for row in first}) == len(first)
    print('PASS simultaneous branch reservations across brands with stable retries',flush=True)


def check_postgrest(db, dsn, password, directory, executable):
    version = subprocess.check_output([executable, '--version'], text=True).strip()
    assert version.startswith('PostgREST 14.'), version
    # Count transactions even when an exception rolls back the write.
    # The counter is used only by this disposable PostgREST instance.
    db.execute("""
      CREATE SEQUENCE public.fixture_archive_attempts;
      CREATE FUNCTION public.count_fixture_archive_attempt() RETURNS void
      LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
      BEGIN
       IF current_setting('request.path', true) IN ('/rpc/contract_archive','/rpc/contract_portal','/rpc/contract_review') THEN
        -- Verify the timeout is already active before PostgREST parses the
        -- request. Checking it inside the function would be too late.
        IF current_setting('statement_timeout')::interval <> interval '20 seconds' THEN
         RAISE EXCEPTION 'Timeout missing before RPC execution: %',current_setting('request.path');
        END IF;
       END IF;
       IF current_setting('request.path', true)='/rpc/contract_archive' THEN
        PERFORM nextval('public.fixture_archive_attempts');
       END IF;
      END $$;
      GRANT EXECUTE ON FUNCTION public.count_fixture_archive_attempt() TO service_role
    """)
    admin = db.execute("select employee::text from contract_private.handles where username='admin'").fetchone()[0]
    sales = db.execute("select employee::text from contract_private.handles where username='sales'").fetchone()[0]
    company = 'bakheet'
    record = 'http-version-conflict'
    branch = '\u0627\u0644\u062f\u0648\u0631\u0629'
    claim = {'company': company, 'record': record, 'branch': branch, 'mode': 'claim'}
    number = db.execute('select public.contract_number(%s,%s::jsonb)',
                        (admin, json.dumps(claim))).fetchone()[0]['number']
    data = {'companyId': company, 'recordId': record, 'number': number,
            'numberBranch': branch, 'contractType': 'cash', 'contractDate': '2026-11-29'}
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    host = f'http://127.0.0.1:{port}'
    jwt_secret = secrets.token_hex(32)
    def base64url(value):
        return base64.urlsafe_b64encode(value).decode().rstrip('=')

    header = base64url(json.dumps({'alg': 'HS256'}).encode())
    claims = base64url(json.dumps({'role': 'service_role'}).encode())
    message = f'{header}.{claims}'
    signature = base64url(hmac.digest(jwt_secret.encode(), message.encode(), 'sha256'))
    authorization = f'Bearer {message}.{signature}'

    def draft(expected, buyer):
        return {'company': company, 'record': record, 'version': expected, 'data': {**data, 'buyer': buyer}}

    def post_rpc(name, args):
        request = Request(host+'/rpc/'+name, data=json.dumps(args).encode(),
                          headers={'Content-Type': 'application/json', 'Authorization': authorization})
        try:
            response = urlopen(request, timeout=6)
        except HTTPError as error:
            response = error
        with response:
            return response.status, json.load(response)

    def write(actor, expected, buyer):
        return post_rpc('contract_archive', {'actor': actor, 'action': 'draft', 'p': draft(expected, buyer)})

    def attempts():
        return db.execute("select last_value from public.fixture_archive_attempts").fetchone()[0]

    def stored():
        return db.execute("select version, draft->>'buyer' from contract_private.workspace_records where client_key=%s",
                          (record,)).fetchone()

    env = {k: v for k, v in os.environ.items() if not k.startswith('PGRST_')}
    env.update(PGRST_DB_URI=dsn.replace('review_owner@', f'review_owner:{password}@'),
               PGRST_DB_ANON_ROLE='anon', PGRST_JWT_SECRET=jwt_secret, PGRST_DB_PRE_REQUEST='public.count_fixture_archive_attempt',
               PGRST_SERVER_HOST='127.0.0.1', PGRST_SERVER_PORT=str(port))
    # The loopback-only fixture uses the dummy service role. Production Auth is
    # exercised separately through the Edge handler.
    with open(directory/'postgrest.log', 'w+', encoding='utf-8') as log:
        server = subprocess.Popen([executable], env=env, stdout=log, stderr=log)
        try:
            for _ in range(50):
                try:
                    with urlopen(host+'/', timeout=1):
                        break
                except URLError:
                    if server.poll() is not None:
                        log.seek(0)
                        raise RuntimeError(log.read())
                    time.sleep(0.1)
            else:
                raise RuntimeError('Local PostgREST did not start')

            status, result = write(admin, 0, 'initial')
            assert status == 200 and result['version'] == 1, (status, result)
            before = attempts()
            status, error = write(admin, 0, 'stale')
            assert status == 409 and error['code'] == 'PT409'
            assert attempts() == before + 1
            assert stored() == (1, 'initial')
            before = attempts()
            with ThreadPoolExecutor(2) as editors:
                submissions = {buyer: editors.submit(write, admin, 1, buyer) for buyer in ('edit A', 'edit B')}
                replies = {buyer: result.result() for buyer, result in submissions.items()}
            assert sorted(status for status, _ in replies.values()) == [200, 409], replies
            winner = next(buyer for buyer, result in replies.items() if result[0] == 200)
            loser = next(buyer for buyer in replies if buyer != winner)
            assert replies[winner][1]['version'] == 2, replies
            assert replies[loser][0] == 409 and replies[loser][1]['code'] == 'PT409'
            assert attempts() == before + 2 and stored() == (2, winner)
            status, error = write(sales, 2, 'unauthorized')
            assert status == 403 and error['code'] == '42501' and stored() == (2, winner), (status, error)
            print(f'PASS {version}: one transaction for stale HTTP 409; concurrent winner retained; unauthorized write rejected', flush=True)

            with psycopg.connect(dsn) as editor:
                editor.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
                editor.execute('SELECT version FROM contract_private.workspace_records WHERE client_key=%s', (record,)).fetchone()
                assert write(admin, 2, 'new committed version')[0] == 200
                try:
                    editor.execute("SELECT public.contract_archive(%s, 'draft', %s::jsonb)",
                                   (admin, json.dumps(draft(2, 'old transaction snapshot'))))
                except psycopg.errors.SerializationFailure:
                    editor.rollback()
                else:
                    raise AssertionError('Genuine PostgreSQL serialization failure was not preserved')
            assert stored() == (3, 'new committed version')
            print('PASS genuine PostgreSQL serialization failure remains SQLSTATE 40001', flush=True)

            # A deliberate HTTP 409 must still commit the manager's pending review.
            seller = db.execute("select employee::text from contract_private.handles where username='testdealer'").fetchone()[0]
            fields = {**data, 'buyer': 'Dummy', 'vin': 'DEMO123', 'total': '500', 'formSellerId': seller}
            config = {'design': {'pages': [{'id': i, 'label': 'test', 'field': 'x' * 100} for i in range(25000)]},
                      'fixed': {'organizer': 'HTTP fixture'}, 'issuedOwnershipPages': []}
            finance = dict(mode='cash', total=500, deposit=0, count=0, payment=0, interval=1,
                           earlyCount=0, earlyPayment=0, split=False, rows=[])
            status, receipt = post_rpc('contract_archive', {'actor': admin, 'action': 'issue', 'p': {
                'company': company, 'record': record, 'data': fields, 'version': 3, 'config': config, 'finance': finance}})
            assert status == 200 and receipt['layoutShared'], receipt
            assert db.execute("""SELECT contract_private.print_config(r)=%s::jsonb FROM app.revisions r WHERE r.id=%s""",
                              (json.dumps(config), receipt['revision'])).fetchone()[0]
            print(f'PASS {version}: archive timeout active before RPC and full layout round trip', flush=True)
            form = db.execute("""
                insert into contract_private.sales_forms(id,company_id,branch_id,author,contract_key,data,published,approved)
                select gen_random_uuid(),company_id,branch_id,assigned_by,client_key,%s::jsonb,now(),now()
                from contract_private.reservations where client_key=%s returning id::text
            """, (json.dumps(fields), record)).fetchone()[0]
            args = {'company': company, 'id': form, 'record': record, 'revision': receipt['revision'],
                    'request': secrets.token_hex(16)}
            status, child = post_rpc('repeat_contract', {'actor': admin, 'action': 'repeat_create', 'p': args})
            assert status == 200, child
            label, year = db.execute("select label,number_year from contract_private.reservations where client_key=%s", (child,)).fetchone()
            verify = {**claim, 'record': child, 'label': label, 'mode': 'verify', 'deal': fields}
            assert post_rpc('contract_number', {'actor': admin, 'p': verify}) == (200, {'number': label, 'numberYear': year})
            verify['deal'] = {**fields, 'total': '600'}
            assert post_rpc('contract_number', {'actor': admin, 'p': verify}) == (409, {'code': 'repeat_pending'})
            status, linked = post_rpc('repeat_contract', {'actor': admin, 'action': 'repeat_list', 'p': args})
            assert status == 200 and next(r for r in linked if r['record'] == child)['pending']['price'] == '600'
            print(f'PASS {version}: unchanged deal prints; changed deal returns HTTP 409 and commits review', flush=True)

            # Exercise both approval paths via PostgREST, including the pre-request deadline.
            assert post_rpc('contract_review', {'actor': admin, 'action': 'pending', 'p': {'company': company}})[0] == 200
            build, renderer = secrets.token_hex(32), secrets.token_hex(32)
            root, head = db.execute('''SELECT c.id,coalesce(h.revision::text,'0') FROM app.companies c
                LEFT JOIN contract_private.layout_heads h ON h.company_id=c.id WHERE c.code=%s''', (company,)).fetchone()
            # Use a unique renderer to exclude unrelated fixture layouts. One final
            # approval assembles >4 MB of pages for all the active shared brands.
            def publish(page_id):
                layout = {'pages': [{'id': page_id, 'name': 'Dummy', 'nodes': [
                    {'id': i, 'text': 'x' * 120} for i in range(1950)]}]}
                status, result = post_rpc('contract_portal', {'actor': admin, 'action': 'publish', 'payload': {
                    'company': company, 'printBuild': build, 'scope': f'book:{page_id}',
                    'baseHash': renderer, 'expected': head, 'layout': layout}})
                assert status == 200, (status, str(result)[:180])
                return result
            for i in range(18010, 18025):
                head = publish(i)['revision']
            seed = {'hashes': {'*': renderer}, 'config': {'design': {'documentLayouts': {}}, 'companies': []}}
            db.execute('INSERT INTO contract_private.print_seeds(build,settings) VALUES(%s,%s::jsonb)', (build, json.dumps(seed)))
            start = time.monotonic()
            approved = publish(18025)
            elapsed = time.monotonic() - start
            assert approved['printAvailable'] and approved['revision'] != head
            key = build + ':' + approved['revision']
            copies, hashes, size, consistent = db.execute('''SELECT count(*), count(distinct e.digest),
                min(octet_length(l.settings::text)), bool_and((e.digest=sha256(convert_to(l.settings::text,'UTF8'))
                 AND l.settings#>>'{design,documentLayouts,book:18025,pages,0,name}'='Dummy'
                 AND l.settings#>>'{design,documentLayouts,book:18010,pages,0,name}'='Dummy'
                 AND l.settings->'letterTemplates' @> '[{"id":18025}]'::jsonb) IS TRUE)
                FROM contract_private.print_editions e JOIN contract_private.print_layouts l USING(company_id,digest)
                JOIN app.companies c ON c.id=e.company_id
                WHERE e.version_key=%s AND contract_private.permission_scope(c.id)=%s''', (key, root)).fetchone()
            assert copies >= 2 and hashes == 1 and size > 4000000 and consistent, (copies, hashes, size, consistent)
            assert db.execute('''SELECT count(*) FROM contract_private.print_editions
                WHERE version_key=%s''', (build + ':' + head,)).fetchone()[0] >= copies
            # A later incompatible approval must not resurrect its previous
            # compatible version. Use distinct HTTP transactions for timestamps.
            head, renderer = approved['revision'], secrets.token_hex(32)
            replacement = publish(18025)
            assert db.execute('''SELECT NOT ((l.settings#>'{design,documentLayouts}')?'book:18025')
                FROM contract_private.print_editions e JOIN contract_private.print_layouts l USING(company_id,digest)
                WHERE e.version_key=%s AND e.company_id=%s''', (build + ':' + replacement['revision'], root)).fetchone()[0]
            print(f'PASS {version}: approved {size} bytes for {copies} brands in {elapsed:.2f}s, prior edition retained', flush=True)
        finally:
            server.terminate()
            server.wait(timeout=10)


def check_parallel_issues(db, dsn):
    # Hold both transactions open. An exclusive lock on the common template
    # or version would block the second print until the first one committed.
    actor, source, branch = db.execute("""
        SELECT r.finalized_by,r.id,t.branch_name FROM app.contracts c
        JOIN app.revisions r ON r.id=c.current_revision_id
        JOIN contract_private.reservations t USING(client_key)
        WHERE c.client_key='archive-layout-a'
    """).fetchone()
    with psycopg.connect(dsn) as first, psycopg.connect(dsn) as second:
        for conn, record in [(first, 'parallel-print-a'), (second, 'parallel-print-b')]:
            claim = dict(company='bakheet', record=record, branch=branch, mode='claim')
            number = db.execute('SELECT public.contract_number(%s,%s::jsonb)',
                                (actor, json.dumps(claim))).fetchone()[0]['number']
            data = dict(recordId=record, companyId='bakheet', numberBranch=branch, number=number,
                        contractDate='2026-12-15', standaloneBook='4', buyer=record)
            issue = dict(company='bakheet', record=record, version=0, data=data, config={}, layoutFrom=str(source))
            conn.execute("SET LOCAL lock_timeout='500ms'")
            result = conn.execute("SELECT public.contract_archive(%s,'issue',%s::jsonb)",
                                  (actor, json.dumps(issue))).fetchone()[0]
            assert result['revision'] and result['layoutShared']
        # An asset editor still needs an exclusive lock on this version.
        try:
            db.execute("""SELECT id FROM app.template_versions WHERE id=(
                SELECT template_version_id FROM app.revisions WHERE id=%s) FOR UPDATE NOWAIT""", (source,))
        except psycopg.errors.LockNotAvailable:
            pass
        else:
            raise AssertionError('A print failed to protect the template asset manifest')
    print('PASS parallel issues share an immutable template and exclude asset edits', flush=True)


def main():
    with tempfile.TemporaryDirectory(prefix='contracts-postgres-') as tmp:
        base=Path(tmp)
        data=base/'data'
        password=secrets.token_hex(24)
        password_file=base/'password'
        password_file.write_text(password,encoding='ascii')
        invoke('initdb','-D',data,'-U','review_owner','--encoding=UTF8','--locale=C',
               '--auth=scram-sha-256','--pwfile',password_file)
        password_file.unlink()
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0))
            port=sock.getsockname()[1]
        invoke('pg_ctl','-D',data,'-l',base/'postgres.log','-o',f'-h 127.0.0.1 -p {port}','-w','start')
        try:
            dsn=f'postgresql://review_owner@127.0.0.1:{port}/postgres'
            os.environ['PGPASSWORD']=password
            with psycopg.connect(dsn,autocommit=True) as db:
                print(db.execute('select version()').fetchone()[0],flush=True)
                db.execute(BOOTSTRAP)
                for path in sorted((HERE.parent/'supabase'/'migrations').glob('*.sql')):
                    db.execute(path.read_text(encoding='utf-8-sig'))
                    print('PASS migration', path.name,flush=True)
                db.execute((HERE/'hosted-roles.sql').read_text(encoding='utf-8-sig'))
                db.execute((HERE/'sales-workflow.sql').read_text(encoding='utf-8-sig'))
                db.execute((HERE/'hr-sales.sql').read_text(encoding='utf-8-sig'))
                db.execute((HERE/'form-seller-brand.sql').read_text(encoding='utf-8-sig'))
                db.execute((HERE/'form-branches.sql').read_text(encoding='utf-8-sig'))
                db.execute((HERE/'writing-branches.sql').read_text(encoding='utf-8-sig'))
                db.execute((HERE/'form-photos.sql').read_text(encoding='utf-8-sig'))
                db.execute((HERE/'document-qr.sql').read_text(encoding='utf-8-sig'))
                db.execute((HERE/'dealer-verification.sql').read_text(encoding='utf-8-sig'))
                db.execute((HERE/'ownership-workspace.sql').read_text(encoding='utf-8-sig'))
                db.execute((HERE/'document-pages.sql').read_text(encoding='utf-8-sig'))
                db.execute((HERE/'workspace-trash.sql').read_text(encoding='utf-8-sig'))
                db.execute((HERE/'print-companies.sql').read_text(encoding='utf-8-sig'))
                db.execute((HERE/'transfer-register.sql').read_text(encoding='utf-8-sig'))
                db.execute((HERE/'confirmed-print-conflicts.sql').read_text(encoding='utf-8-sig'))
                db.execute((HERE/'shared-print-layouts.sql').read_text(encoding='utf-8-sig'))
                db.execute((HERE/'approved-print-versions.sql').read_text(encoding='utf-8-sig'))
                print('PASS shared print layouts, linked form publication and print receipts',flush=True)
                db.execute((HERE/'annual-numbers.sql').read_text(encoding='utf-8'))
                print('PASS yearly branch rollover, retained drafts, separate QR lookups and archive identities',flush=True)
                db.execute((HERE/'agency-register.sql').read_text(encoding='utf-8'))
                print('PASS agency permissions, publication, confirmation, corrections and completion',flush=True)
                check_parallel_numbers(db, dsn)
                check_parallel_issues(db, dsn)
                print('PASS company switching, issuing letters and private draft isolation',flush=True)
                print('PASS document paging, exact revisions, private drafts and branch-scope invalidation',flush=True)
                print('PASS ownership agent isolation, clerk approval within assigned branch, private letter fields, deletion, corrections and provincial representatives',flush=True)
                print('PASS QR visibility, authorization, revocation, legacy lookup and duplicate issue',flush=True)
                print('PASS private drafts, sales publication, finance access, approvals and contract conversion',flush=True)
                print('PASS company administration, template approval, numbering and role checks',flush=True)
                assert not db.execute("""
                    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                    WHERE n.nspname IN ('app', 'contract_private', 'public')
                    AND p.prosrc ~* 'raise[[:space:]]+serialization_failure|errcode[[:space:]]*=[[:space:]]*''40001'''
                """).fetchone(), 'Explicit application 40001 remains'
                if executable := os.environ.get('POSTGREST_TEST_BIN'):
                    check_postgrest(db, dsn, password, base, executable)
        finally:
            invoke('pg_ctl','-D',data,'-m','fast','-w','stop')

if __name__=='__main__':
    main()
