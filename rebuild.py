"""Build the web application without reading browser archives or old build outputs."""
import argparse
import base64
import hashlib
import json
import os
import re
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

SOURCE = Path(__file__).resolve().parent
CLOUD_META = '<meta name="contract-cloud" content="https://qckqgpfwvnzfkkuwgnxh.supabase.co/functions/v1/contract-access">'
CLOUDFLARE_API = os.environ.get('CONTRACT_CLOUDFLARE_API', os.environ.get('CF_PAGES')) == '1'
if CLOUDFLARE_API:
    CLOUD_META = '<meta name="contract-cloud" content="https://bakheet-contracts.pages.dev/api/contract-access">'
SCRIPTS = [
    'offline-edition.js', 'offline-transfer.js', 'pages-templates.js', 'shared-defaults.js', 'branch-numbers.js', 'contract-templates.js', 'sheet-library.js', 'document-qr.js', 'entry-dates.js', 'web-resources.js', 'smart-tables.js', 'workbench.js', 'excel-export.js',
    'branch-brands.js', 'bank-terms.js', 'price-workbook.js', 'bank-prices.js', 'bank-nominations.js', 'letters.js', 'appearance-originals.js', 'box-appearance.js',
    'editor-enhancements.js', 'directory-source.js', 'unified-directory.js',
    'company-sheet-data.js', 'camera-view.js', 'document-scan.js', 'contract-files.js', 'print-plan.js', 'company-sheets.js',
    'app-state.js', 'motion.js', 'motion-chrome.js', 'motion-loading.js', 'motion-delete.js', 'motion-tactile.js',
    'archive-cleanup.js', 'legacy-templates.js', 'entry-limits.js', 'settings-backups.js', 'contract-core.js', 'bill-layout.js',
    'payment-schedule.js', 'cash-contract.js', 'exchange-contract.js',
    'external-contract.js', 'transfer-letter.js', 'paper-layout.js',
    'image-library.js', 'settings-view.js', 'workspace-ui.js', 'contract-services.js', 'variable-wording.js', 'variable-rules.js', 'variable-studio.js', 'archive.js',
    'archive-viewport.js', 'archive-output.js', 'archive-downloads.js', 'ownership-output.js', 'blank-model.js', 'editor-settings.js', 'document-text.js', 'document-ink.js', 'document-renderer.js', 'document-scene.js', 'editor-clean.js', 'table-tools.js', 'ui-preferences.js', 'field-studio.js', 'fill-designer.js', 'fill-layout.js', 'review-dialog.js', 'staff-console.js', 'diagnostics.js', 'cloud.js', 'form-photos.js', 'agency.js', 'form-paper.js', 'form-inbox.js', 'sales-forms.js', 'workspace-shell.js', 'app.js',
]
STYLES = ['document.css', 'editor-clean.css', 'features.css', 'workspace.css',
          'archive.css', 'box-appearance.css', 'workbench.css', 'smart-tables.css']


def read(name):
    return (SOURCE / name).read_text(encoding='utf-8-sig')


def text_bytes(name):
    # Match Git's LF bytes on Windows too. These files feed the browser's
    # content hashes, so checkout settings must not change an app release.
    return (SOURCE / name).read_bytes().replace(b'\r\n', b'\n')


def template_endpoint():
    value = os.environ.get('CONTRACT_TEMPLATE_API', '').strip()
    if value:
        url = urlsplit(value)
        if (not url.hostname or url.username is not None or url.password is not None or url.query or url.fragment
                or any(ord(c) <= 32 or c == chr(92) for c in value)
                or not (url.scheme == 'https' or url.scheme == 'http' and url.hostname in {'localhost', '127.0.0.1'})):
            raise ValueError('CONTRACT_TEMPLATE_API must be a public HTTPS endpoint without credentials or query parameters.')
    return value


def atomic(path, content):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            f.write(content)
        except BaseException:
            f.close()
            tmp.unlink(missing_ok=True)
            raise
    try:
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def build(output):
    output = output.resolve()
    if SOURCE not in output.parents or output == SOURCE / 'assets':
        raise ValueError('Build output must be a separate directory below development.')
    marker = output / '.web-build.json'
    if output.exists() and not marker.exists() and any(output.iterdir()):
        raise ValueError('Refusing to overwrite an existing directory without a web build manifest.')
    previous = json.loads(marker.read_text())['files'] if marker.exists() else []
    seed = json.loads(read('initial-data.json'))
    if set(seed) != {'config'} or 'pin' in seed['config']:
        raise ValueError('The build seed must contain only public configuration, without a PIN or archive.')
    assets = {'headers': json.loads(read('stock-first-headers.json')), 'logos': json.loads(read('header-logos.json'))}
    stamp = SOURCE / 'assets' / 'rejected.png'
    if not stamp.exists():
        stamp = SOURCE.parent / 'rejected.png'
    if stamp.is_file():
        if not stamp.read_bytes().startswith(bytes.fromhex('89504e470d0a1a0a')):
            raise ValueError('rejected.png must be a PNG image.')
        assets['rejectStamp'] = 'assets/media/rejected.png'
    hosted = os.environ.get('CONTRACT_HOSTED') == '1'
    scripts = ['seed.js', 'contract-math.js'] + SCRIPTS
    bundles = {}
    if hosted:
        # Keep the seed individually replaceable for offline exports. Preserve the
        # strict scripts as separate classic scripts and the original execution order.
        boundary = SCRIPTS.index('app-state.js')
        bundles = {'workspace-tools.js': SCRIPTS[:boundary],
                   'workspace.js': [name for name in SCRIPTS[boundary + 1:] if name not in ('diagnostics.js', 'cloud.js')],
                   'hosted-auth.js': ['diagnostics.js', 'cloud.js']}
        scripts = ['seed.js', 'contract-math.js', 'workspace-tools.js', 'app-state.js', 'workspace.js']
    # Drop newlines after opening braces and optional final declaration separators.
    inline_css = '\n'.join(line.lstrip() for name in STYLES for line in read(name).splitlines())
    # Omit standalone source notes only, preserving inline tokens and license banners.
    inline_css = re.sub(r'(?m)^/\* [^*\n]*\*/\n', '', inline_css)
    inline_css = inline_css.replace(';\n', ';').replace('{\n', '{').replace(';}', '}')
    fragments = {
        '<!--CARDS-->': read('form-shell.html'),
        '<!--EDITOR-->': read('editor-panel.html'),
        '<!--SETTINGS-->': read('settings-shell.html'),
        '<!--MENU-->': read('menu-shell.html'),
        '<!--FEATURES-->': read('features.html'),
        '<!--LOGIN-->': read('login-form.html') if hosted else '',
        '<!--STYLES-->': '<link id="contractFontStyles" rel="stylesheet" href="assets/css/contract-font.css">\n<style id="documentStyles">\n' + inline_css + '\n</style>\n<link id="workspaceTheme" rel="stylesheet" href="assets/css/theme.css">',
        '<!--SCRIPTS-->': '\n'.join(f'<script defer src="assets/js/{name}"></script>' for name in scripts),
    }
    shell = read('editor-shell.html')
    fragments['<!--STYLES-->'] = fragments['<!--STYLES-->'].replace(
        'rel="stylesheet"', '''rel="stylesheet" onerror="this.dataset.failed=''"''')
    if hosted:
        shell = shell.replace('<head>', '<head>\n    ' + CLOUD_META)
        # The inline sign-in screen can paint while the workspace styles download.
        fragments['<!--STYLES-->'] = fragments['<!--STYLES-->'].replace(
            'rel="stylesheet"', '''rel="stylesheet" media="print" onload="this.media='all'"''')
        font_style, rest = fragments['<!--STYLES-->'].split('\n', 1)
        inline, theme_style = rest.rsplit('\n', 1)
        styles = font_style + '\n' + theme_style
        workspace = fragments['<!--SCRIPTS-->']
        fragments['<!--STYLES-->'] = inline
        fragments['<!--SCRIPTS-->'] = (
            f'<template id="hostedWorkspace">{styles}\n{workspace}</template>\n'
            '<script defer data-hosted-entry data-auth="assets/js/hosted-auth.js" '
            'data-account="assets/js/agent-account.js" data-account-style="assets/css/agent-account.css" '
            'data-reader="reader/capture.js" data-reader-style="reader/reader.css" src="assets/js/hosted-entry.js"></script>')
    if os.environ.get('CONTRACT_STAFF_API') == '1':
        shell = shell.replace('<head>', '<head>\n    <meta name="contract-staff-api" content="enabled">')
    for marker_text, content in fragments.items():
        if shell.count(marker_text) != 1:
            raise ValueError(f'Expected exactly one build marker: {marker_text}')
        shell = shell.replace(marker_text, content)
    # Drop indentation from the static head, including the inline startup styles.
    head, end_head, body = shell.partition('</head>')
    # The body contains static controls. Strip indentation before their tags only.
    body = '\n'.join(line.lstrip() if line.lstrip().startswith('<') else line for line in body.split('\n'))
    shell = '\n'.join(line.lstrip() for line in head.split('\n')) + end_head + body
    # Screen-only controls belong to the deferred workspace. Keep the cascade
    # order immediately after document styles, without delaying the login form.
    theme_styles = ['ui-refinements.css', 'fill-fields.css', 'interface-colors.css', 'table-editor.css', 'theme.css', 'form-paper.css']
    if hosted:
        theme_styles.extend(['sales-forms.css', 'workspace-header.css', 'reader/reader.css', 'device-setup.css'])
    theme_styles.extend(['camera.css', 'variable-studio.css', 'agency.css', 'bank-nominations.css',
                         'desk-font.css', 'bakheet-desk.css', 'desk-dashboard.css', 'employee-account.css', 'workspace-colors.css',
                         'motion.css', 'motion-loading.css', 'motion-delete.css', 'motion-tactile.css',
                         'joined-pills.css', 'settings-view.css'])
    files = {
        'index.html': shell.encode('utf-8'),
        'assets/css/theme.css': '\n'.join(read(name) for name in theme_styles).encode('utf-8'),
    }
    for item in (SOURCE / 'assets' / 'desk').iterdir():
        if item.suffix in ('.webp', '.woff2', '.png') or item.name == 'LICENSE.txt':
            files['assets/desk/' + item.name] = item.read_bytes()
    font = base64.b64encode((SOURCE / 'vendor' / 'Alyamama.ttf').read_bytes()).decode('ascii')
    rules = ('/*' + read('vendor/Alyamama-OFL.txt') + '*/\n'
             '@font-face{font-family:"Alyamama";font-style:normal;font-weight:300 900;'
             f'src:url(data:font/ttf;base64,{font}) format("truetype");size-adjust:80%;font-display:block;}}\n')
    files['assets/css/contract-font.css'] = rules.encode('utf-8')
    files['assets/js/seed.js'] = ('const ContractSeed=' + json.dumps(seed, ensure_ascii=False,separators=(",",":"))
                               + ';\nconst ContractAssets=' + json.dumps(assets, ensure_ascii=False) + ';').encode('utf-8')
    print_build = hashlib.sha256(files['assets/js/seed.js']).hexdigest()
    # Keep the working site online if bundled templates change before D1 is ready.
    if (hosted and CLOUDFLARE_API and os.environ.get('CF_PAGES') == '1'
            and os.environ.get('CF_PAGES_BRANCH', 'main') == 'main'
            and print_build != read('cloudflare/approved-print-build.txt').strip()):
        raise ValueError(f'Unregistered print build {print_build}. See cloudflare/README.md before publishing.')
    files['assets/template-sync.json'] = json.dumps({
        'build': print_build,
        'endpoint': template_endpoint()
    }).encode('utf-8')
    for name in ['contract-math.js'] + SCRIPTS:
        files['assets/js/' + name] = read(name).encode('utf-8')
    if hosted:
        files['assets/js/cloud.js'] = read('register-cache.js').encode('utf-8') + b'\n' + files['assets/js/cloud.js']
    # Both account panels use the same models accepted by the Worker. Reuse desk images.
    avatars = json.loads(read('assets/avatars/catalog.json'))
    for entry in avatars.values():
        asset = 'assets/' + entry[2]
        entry[2] = asset
        if hosted:
            if asset not in files:
                files[asset] = (SOURCE / asset).read_bytes()
            entry[2] += '?v=' + hashlib.sha256(files[asset]).hexdigest()[:12]
    account_script = 'const AvatarModels=' + json.dumps(avatars, ensure_ascii=False, separators=(',', ':')) + ';\n' + read('employee-account.js')
    files['assets/js/sales-forms.js'] = (('' if hosted else read('register-cache.js')) + '\n' + read('desk-icons.js') + '\n' + read('desk-dashboard.js') + '\n' + read('bakheet-desk.js') + '\n' + account_script +
                                       '\n' + read('sales-forms.js')).encode('utf-8')
    schema = read('supabase/functions/contract-access/variable-schema.js').replace('export function validVariableRules', 'function validVariableRules', 1)
    files['assets/js/variable-rules.js'] = schema.encode('utf-8') + b'\n' + files['assets/js/variable-rules.js']
    palette_script = read('interface-theme.js') + '\n'
    files['assets/js/ui-preferences.js'] = palette_script.encode('utf-8') + files['assets/js/ui-preferences.js']
    if os.environ.get('CONTRACT_HOSTED') == '1':
        files['assets/js/workspace-shell.js'] = read('reader/reader.js').encode('utf-8') + b'\n' + files['assets/js/workspace-shell.js']
    files['assets/js/app.js'] = read('workspace-position.js').encode('utf-8') + b'\n' + files['assets/js/app.js']
    files['assets/js/document-qr.js'] = b'/*' + text_bytes('vendor/qrcode-generator-LICENSE') + b'*/\n' + text_bytes('vendor/qrcode-generator.js') + b'\n' + files['assets/js/document-qr.js']
    for name, members in bundles.items():
        files['assets/js/'+name] = b'\n;\n'.join(files['assets/js/'+part] for part in members)
    if hosted:
        # Keep the full sign-in layout in its inert template. It must fit before
        # auth or photos arrive, and is removed with the template in offline packs.
        login_css = (read('desk-font.css') + '\n' + read('login.css')).replace('../desk/', 'assets/desk/')
        shell = shell.replace('/* LOGIN_STYLES */', '\n'.join(line.strip() for line in login_css.splitlines()))
        for name in ('uni-t.webp','uni-t-cabin.webp','uni-t-rear.webp'):
            asset = SOURCE / 'assets' / 'login' / name
            content = asset.read_bytes()
            asset_path = 'assets/login/' + asset.name
            files[asset_path] = content
            shell = shell.replace(f'"{asset_path}"', f'"{asset_path}?v={hashlib.sha256(content).hexdigest()[:12]}"')
        files['assets/js/agent-account.js'] = (read('desk-icons.js') + '\n' + account_script).encode('utf-8')
        files['assets/css/agent-account.css'] = read('employee-account.css').encode('utf-8')
        files['assets/js/hosted-entry.js'] = b'\n;\n'.join(
            (files['assets/js/hosted-auth.js'], text_bytes('device-setup.js'), text_bytes('hosted-entry.js')))
        seed_digest = hashlib.sha256(files['assets/js/seed.js'])
        shell = shell.replace('</head>', '<meta name="contract-seed-build" content="' +
                              seed_digest.hexdigest() + '"></head>')
        shell = shell.replace('defer src="assets/js/seed.js"', 'defer integrity="sha256-' +
                              base64.b64encode(seed_digest.digest()).decode() + '" src="assets/js/seed.js"')
    # A newly opened page must load matching code and styles, including on a static host.
    for name, content in files.items():
        if name.startswith(('assets/js/', 'assets/css/')):
            version = hashlib.sha256(content).hexdigest()[:12]
            shell = shell.replace(f'"{name}"', f'"{name}?v={version}"')
    files['index.html'] = shell.encode('utf-8')
    for name in ['pdf-lib-1.17.1.min.js', 'pdfjs-4.10.38.mjs', 'pdfjs-worker-4.10.38.mjs', 'pdf-lib-LICENSE.md', 'pdfjs-LICENSE']:
        files['assets/vendor/' + name] = text_bytes('vendor/' + name)
    skia = SOURCE / 'node_modules' / 'canvaskit-wasm'
    for name in ['canvaskit.js','canvaskit.wasm']:
        files['assets/vendor/'+name] = (skia / 'bin' / name).read_bytes()
    if hosted:
        renderer_hash = hashlib.sha256(files['assets/vendor/canvaskit.js'] + files['assets/vendor/canvaskit.wasm']).hexdigest()[:12]
        files['index.html'] = files['index.html'].replace(b'</head>', f'<meta name="contract-renderer" content="{renderer_hash}"></head>'.encode())
    files['assets/vendor/canvaskit-LICENSE'] = (skia / 'LICENSE').read_bytes()
    if 'rejectStamp' in assets:
        files[assets['rejectStamp']] = stamp.read_bytes()
    if os.environ.get('CONTRACT_HOSTED') == '1':
        if CLOUDFLARE_API:
            files['_headers'] = text_bytes('cloudflare/pages-headers.txt')
            files['_worker.js'] = text_bytes('cloudflare/gateway.mjs')
            files['_routes.json'] = b'{"version":1,"include":["/api/contract-access"],"exclude":[]}'
        send_font = read('desk-font.css').replace('../desk/', 'assets/desk/')
        files['offline-send.html'] = read('offline-send.html').replace('<style>', '<style>\n' + send_font, 1).encode('utf-8')
        files['reader/decoder.js'] = b'/*' + text_bytes('vendor/jsQR-LICENSE') + b'*/\n' + text_bytes('vendor/jsQR.js')
        reader_font = read('desk-font.css').replace('../desk/', '../assets/desk/')
        files['reader/reader.css'] = '\n'.join((read('interface-colors.css'), reader_font, read('reader/reader.css'), read('device-setup.css'))).encode('utf-8')
        files['reader/manifest.webmanifest'] = text_bytes('reader/manifest.webmanifest')
        logos = {c['id']: c.get('imageValues', {}).get('headerLogo', assets['logos'].get(c['id'], ''))
                 for c in seed['config']['companies']}
        files['reader/capture.js'] = (palette_script + 'const defaultBrandLogos=' + json.dumps(logos) + ';\n' + read('reader/reader.js')).encode('utf-8')
        files['reader/reader.js'] = files['reader/capture.js'] + b'\n' + read('reader/standalone.js').encode('utf-8')
        for name in ('reader/capture.js','reader/reader.css'):
            version = hashlib.sha256(files[name]).hexdigest()[:12]
            files['index.html'] = files['index.html'].replace(f'"{name}"'.encode(), f'"{name}?v={version}"'.encode())
        reader = read('reader/index.html').replace('<!--PUBLIC-API-->', CLOUD_META)
        for name in ('reader.js','reader.css'):
            version = hashlib.sha256(files['reader/'+name]).hexdigest()[:12]
            reader = reader.replace('"'+name+'"','"'+name+'?v='+version+'"')
        files['reader/index.html'] = reader.encode('utf-8')
        for name in ['manifest.webmanifest','sw.js','contracts.svg']:
            files[name] = text_bytes('pwa/' + name)
        icons = ['contracts.svg','icon-192.png','icon-512.png','icon-maskable-512.png']
        for name in icons[1:]:
            files[name] = (SOURCE / 'pwa' / name).read_bytes()
        # Invalidate installed app and notification icons even when only a PNG changes.
        mark = hashlib.sha256(b''.join(files[name] for name in icons)).hexdigest()[:12]
        for prefix in ('','reader/'):
            base = '../' if prefix else './'
            links = (f'<link rel="icon" type="image/svg+xml" sizes="any" href="{base}contracts.svg?v={mark}">'
                     f'<link rel="apple-touch-icon" href="{base}icon-192.png?v={mark}">')
            if not prefix:
                links += '<link rel="manifest" href="./manifest.webmanifest"><meta name="theme-color" content="#193b49">'
            files[prefix+'index.html'] = files[prefix+'index.html'].replace(b'</head>', links.encode()+b'</head>')
            manifest = prefix+'manifest.webmanifest'
            files[manifest] = files[manifest].replace(b'.png"', f'.png?v={mark}"'.encode())
        files['sw.js'] = files['sw.js'].replace(b'./icon-192.png', f'./icon-192.png?v={mark}'.encode())
        release = hashlib.sha256(files['index.html'] + files['sw.js']).hexdigest()[:16].encode()
        files['release.txt'] = release
        files['index.html'] = files['index.html'].replace(b'data-hosted-entry data-auth=',
            b'data-hosted-entry data-release="' + release + b'" data-auth=')
        files['sw.js'] = files['sw.js'].replace(b'__CONTRACT_SHELL_RELEASE__',release)
    for image in sorted((SOURCE / 'assets' / 'media').iterdir()):
        files['assets/media/' + image.name] = image.read_bytes()
    for name in set(previous) | files.keys():
        target = (output / name).resolve()
        if output not in target.parents:
            raise ValueError('Invalid path in build manifest.')
        if target.exists() and name not in previous:
            raise ValueError(f'Refusing to overwrite unowned file: {name}')
    output.mkdir(parents=True, exist_ok=True)
    for name in sorted(files, key=lambda path: path == "index.html"):
        content = files[name]
        target = output / name
        target.parent.mkdir(parents=True, exist_ok=True)
        if not target.exists() or target.stat().st_size != len(content) or target.read_bytes() != content:
            atomic(target, content)
    for name in set(previous) - files.keys():
        (output / name).unlink(missing_ok=True)
    manifest = {'files': sorted(files), 'sha256': {name: hashlib.sha256(content).hexdigest() for name, content in files.items()}}
    atomic(marker, json.dumps(manifest, indent=2).encode('utf-8'))
    print(json.dumps({'output': str(output), 'files': len(files), 'bytes': sum(map(len, files.values())), 'html_bytes': len(files['index.html'])}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', required=True, type=Path, help='Explicit output directory below development')
    build(parser.parse_args().out)
