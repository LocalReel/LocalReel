"""Local ephemeral fixtures only; never reads real signing secrets."""
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

HERE = Path(__file__).parent

def load(name):
    spec = importlib.util.spec_from_file_location(name, HERE / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

versions = load('check-release-versions')
keys = load('check-error-keys')
signatures = load('verify-update-signature')

class ReleaseTests(unittest.TestCase):
    def test_versions_both_layouts_and_mismatch(self):
        with tempfile.TemporaryDirectory(prefix='localreel-version-test-') as directory:
            root = Path(directory)
            for product in ('product', 'LocalReel'):
                manifest = {'version':'0.5.8','components':{'core':{'version':'0.5.8'},'web':{'version':'0.5.8'}}}
                (root / product).mkdir()
                (root / product / 'components.json').write_text(json.dumps(manifest))
                for package in (root / 'localreel-web', root / product / 'desktop'):
                    package.mkdir(exist_ok=True)
                    (package / 'package.json').write_text(json.dumps({'version':'0.5.8'}))
                    (package / 'package-lock.json').write_text(json.dumps({'version':'0.5.8','packages':{'':{'version':'0.5.8'}}}))
                (root / 'localreel-core').mkdir(exist_ok=True)
                cargo = root / 'localreel-core/Cargo.toml'
                cargo.write_text('[workspace.package]\nversion="0.5.8"\n')
                versions.check(root, '0.5.8', product, verify_pins=False)
                cargo.write_text('[workspace.package]\nversion="0.5.7"\n')
                with self.assertRaises(ValueError): versions.check(root, '0.5.8', product, verify_pins=False)
                cargo.write_text('[workspace.package]\nversion="0.5.8"\n')
                with self.assertRaises(ValueError): versions.check(root, '0.5.9', product, verify_pins=False)

    def test_pinned_commit_must_declare_the_release_version(self):
        """A bumped working tree must not make a stale pin look fine.

        This is the failure that shipped: `localreel-core` was at 0.5.23 while
        the manifest still named the 0.5.22 commit, so the gate passed locally
        and the release job refused the tag.
        """
        with tempfile.TemporaryDirectory(prefix='localreel-pin-test-') as directory:
            root = Path(directory)
            manifest = {'version':'0.5.23','components':{
                'core':{'version':'0.5.23','commit':''},
                'web':{'version':'0.5.23','commit':''}}}
            (root / 'product').mkdir()
            for package in (root / 'localreel-web', root / 'product/desktop'):
                package.mkdir(exist_ok=True)
                (package / 'package.json').write_text(json.dumps({'version':'0.5.23'}))
                (package / 'package-lock.json').write_text(json.dumps({'version':'0.5.23','packages':{'':{'version':'0.5.23'}}}))

            def commit(repository, files, message):
                for relative, text in files.items():
                    path = repository / relative
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_text(text)
                subprocess.run(['git','-C',str(repository),'add','-A'], check=True)
                subprocess.run(['git','-C',str(repository),'commit','-qm',message], check=True)
                return subprocess.check_output(['git','-C',str(repository),'rev-parse','HEAD'], text=True).strip()

            for name in ('localreel-core', 'localreel-web'):
                repository = root / name
                subprocess.run(['git','init','-q','-b','main',str(repository)], check=True)
                subprocess.run(['git','-C',str(repository),'config','user.email','test@localreel.invalid'], check=True)
                subprocess.run(['git','-C',str(repository),'config','user.name','test'], check=True)

            core = root / 'localreel-core'
            web = root / 'localreel-web'
            old_core = commit(core, {'Cargo.toml':'[workspace.package]\nversion="0.5.22"\n'}, 'old')
            new_core = commit(core, {'Cargo.toml':'[workspace.package]\nversion="0.5.23"\n'}, 'new')
            web_commit = commit(web, {'package.json':json.dumps({'version':'0.5.23'})}, 'web')

            manifest['components']['core']['commit'] = new_core
            manifest['components']['web']['commit'] = web_commit
            (root / 'product/components.json').write_text(json.dumps(manifest))
            versions.check(root, '0.5.23', 'product')

            # The pin now names the previous commit while the working tree is
            # correct: exactly the shape that passed review.
            manifest['components']['core']['commit'] = old_core
            (root / 'product/components.json').write_text(json.dumps(manifest))
            with self.assertRaises(ValueError) as raised:
                versions.check(root, '0.5.23', 'product')
            self.assertIn('declares 0.5.22', str(raised.exception))

            # An unknown commit is a different mistake, and says so.
            manifest['components']['core']['commit'] = '0' * 40
            (root / 'product/components.json').write_text(json.dumps(manifest))
            with self.assertRaises(ValueError) as raised:
                versions.check(root, '0.5.23', 'product')
            self.assertIn('not in localreel-core', str(raised.exception))

    def test_signature_correct_wrong_key_and_tampering(self):
        with tempfile.TemporaryDirectory(prefix='localreel-sign-test-') as directory:
            root = Path(directory)
            manifest = root / 'update.json'
            manifest.write_bytes(b'{"version":"0.5.8"}\n')
            for name in ('correct', 'wrong'):
                subprocess.run(['openssl','genpkey','-algorithm','ED25519','-out',str(root / (name + '.pem'))], check=True)
                der = subprocess.check_output(['openssl','pkey','-in',str(root / (name + '.pem')),'-pubout','-outform','DER'])
                self.assertEqual(der[:12], signatures.PREFIX)
                self.assertEqual(len(der), 44)
                (root / (name + '.txt')).write_text(der[-32:].hex())
                self.assertEqual(signatures.public_der(der[-32:].hex()), der)
            signature = root / 'signature.bin'
            subprocess.run(['openssl','pkeyutl','-sign','-inkey',str(root / 'correct.pem'),'-rawin','-in',str(manifest),'-out',str(signature)], check=True)
            signatures.verify(root / 'correct.txt', manifest, signature)
            with self.assertRaises(subprocess.CalledProcessError): signatures.verify(root / 'wrong.txt', manifest, signature)
            manifest.write_bytes(b'{"version":"9.9.9"}')
            with self.assertRaises(subprocess.CalledProcessError): signatures.verify(root / 'correct.txt', manifest, signature)
            with self.assertRaises(ValueError): signatures.public_der('bad-key')

    def test_server_message_keys_must_reach_both_dictionaries(self):
        """A key on one side only is the silent failure this gate exists for."""
        with tempfile.TemporaryDirectory(prefix='localreel-keys-test-') as directory:
            root = Path(directory)
            api = root / 'localreel-core/crates/localreel-api/src'
            api.mkdir(parents=True)
            (api / 'auth.rs').write_text(
                'fn f() { x.with_message_key("api.error.known") }\n'
                'fn g() { y.with_message_key("api.error.unknown") }\n'
            )
            i18n = root / 'localreel-web/src/i18n'
            i18n.mkdir(parents=True)
            (i18n / 'dict.en.ts').write_text("export const en = {\n  'api.error.known': 'Known.',\n}\n", encoding='utf-8')
            (i18n / 'dict.zh.ts').write_text("export const zh = {\n  'api.error.known': '已知。',\n}\n", encoding='utf-8')

            with self.assertRaises(SystemExit) as raised:
                keys.check(root, 'localreel-core', 'localreel-web')
            self.assertIn('api.error.unknown', str(raised.exception))

            # Present in English but missing in Chinese is the same failure for a
            # Chinese reader, so it fails too.
            (api / 'auth.rs').write_text('fn f() { x.with_message_key("api.error.known") }\n')
            (i18n / 'dict.zh.ts').write_text("export const zh = {\n}\n", encoding='utf-8')
            with self.assertRaises(SystemExit) as raised:
                keys.check(root, 'localreel-core', 'localreel-web')
            self.assertIn('zh', str(raised.exception))

if __name__ == '__main__':
    unittest.main()
