import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest

SOURCE = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('web_build', SOURCE / 'rebuild.py')
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)


class WebBuildTests(unittest.TestCase):
    def test_seed_is_public_configuration_only(self):
        seed = json.loads((SOURCE / 'initial-data.json').read_text(encoding='utf-8'))
        self.assertEqual(set(seed), {'config'})
        self.assertNotIn('pin', seed['config'])
        self.assertNotIn('data:image/', json.dumps(seed))
        self.assertNotIn('signedFile', json.dumps(seed))

    def test_hosted_financial_calculations_match_the_form(self):
        browser = (SOURCE / 'contract-math.js').read_text(encoding='utf-8').strip()
        server = (SOURCE / 'supabase/functions/contract-access/money.js').read_text(encoding='utf-8')
        self.assertEqual(server.strip().removesuffix('export {calculate,amount,addMonths,activeContractData,receivedDate,paymentConflict};').strip(), browser)

    def test_same_asset_hash_on_windows_and_linux(self):
        with tempfile.TemporaryDirectory(dir=SOURCE) as directory:
            file = Path(directory) / 'text.js'
            path = file.relative_to(SOURCE)
            expected = '/* البخيت */\nconst foo = 1;\n'.encode()
            for content in (expected, expected.replace(b'\n', b'\r\n')):
                file.write_bytes(content)
                self.assertEqual(builder.text_bytes(path), expected)

    def test_manifest_and_asset_references(self):
        output = Path(os.environ.get('CONTRACT_TEST_BUILD') or SOURCE / 'dist')
        manifest = json.loads((output / '.web-build.json').read_text())
        self.assertNotIn('offline.html', manifest['files'])
        self.assertLess((output / 'index.html').stat().st_size, 150000)
        for name, expected in manifest['sha256'].items():
            self.assertEqual(builder.hashlib.sha256((output / name).read_bytes()).hexdigest(), expected, name)
        for script in builder.SCRIPTS:
            self.assertTrue((output / 'assets' / 'js' / script).is_file())

    def test_hosted_icons_match_the_app_reader_and_notifications(self):
        output = Path(os.environ.get('CONTRACT_TEST_BUILD') or SOURCE / 'dist')
        if not (output / 'manifest.webmanifest').is_file():
            self.skipTest('The local edition has no app manifest')
        icons = ['contracts.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png']
        version = builder.hashlib.sha256(b''.join((output / name).read_bytes() for name in icons)).hexdigest()[:12]
        for folder, prefix in [(output, './'), (output / 'reader', '../')]:
            html = (folder / 'index.html').read_text(encoding='utf-8')
            self.assertIn(f'href="{prefix}contracts.svg?v={version}"', html)
            self.assertIn(f'href="{prefix}icon-192.png?v={version}"', html)
            manifest = json.loads((folder / 'manifest.webmanifest').read_text(encoding='utf-8'))
            for size, purpose in [(192, 'any'), (512, 'any'), (512, 'maskable')]:
                name = f'icon-{size}.png' if purpose == 'any' else f'icon-maskable-{size}.png'
                icon = next(i for i in manifest['icons'] if i['sizes'] == f'{size}x{size}' and i['purpose'] == purpose)
                self.assertEqual(icon['src'], ('' if folder == output else '../') + name + '?v=' + version)
                self.assertEqual((output / name).read_bytes()[16:24], size.to_bytes(4, 'big') * 2)
        self.assertIn(f'./icon-192.png?v={version}', (output / 'sw.js').read_text(encoding='utf-8'))
        release = (output / 'release.txt').read_text(encoding='utf-8')
        self.assertRegex(release, r'^[0-9a-f]{16}$')
        self.assertIn(f'data-release="{release}"', (output / 'index.html').read_text(encoding='utf-8'))
        self.assertIn(release, (output / 'sw.js').read_text(encoding='utf-8'))

    def test_output_cannot_replace_unrelated_files(self):
        with tempfile.TemporaryDirectory(dir=SOURCE) as directory:
            target = Path(directory)
            sentinel = target / 'user.txt'
            sentinel.write_text('keep')
            with self.assertRaises(ValueError):
                builder.build(target)
            self.assertEqual(sentinel.read_text(), 'keep')
        with self.assertRaises(ValueError):
            builder.build(SOURCE.parent)


if __name__ == '__main__':
    unittest.main()
