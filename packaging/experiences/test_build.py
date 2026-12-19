"""Exercise the same CLI and package pins that the clients use."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from build import ROOT, validate_web


class DistributionTests(unittest.TestCase):
    def test_web_routes_are_limited_to_their_slot(self):
        for slot, data in [
            ("main", {"id": "p", "routes": ["home", "plugins"], "start": "home"}),
            ("main", {"id": "p", "routes": ["library"], "start": "home"}),
            ("main", {"id": "p", "routes": ["home"], "start": "home", "script": "x"}),
            ("extensions", {"id": "p", "routes": ["admin.overview"]}),
            ("extensions", {"id": "p", "routes": ["plugin", "plugin"]}),
        ]:
            with self.subTest(data=data), self.assertRaises(ValueError):
                validate_web(data, slot)

    def test_cli_build_and_tamper(self):
        cli = os.environ.get("LOCALREEL_PLUGIN_CLI", "localreel-plugin-cli")
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp)
            source = work / "source"
            shutil.copytree(ROOT, source, ignore=shutil.ignore_patterns("__pycache__"))
            cmd = [sys.executable, "-B", source / "build.py", "--cli", cli, "--out"]
            subprocess.run([*cmd, work / "valid"], check=True, stdout=subprocess.PIPE)
            catalog = json.loads((work / "valid/experiences/catalog.json").read_bytes())
            self.assertEqual(len(catalog), 4)
            self.assertEqual([entry["slot"] for entry in catalog if entry["preinstall"]],
                             ["main", "extensions"])
            for entry in catalog:
                self.assertEqual(entry["android"]["id"], entry["id"] + ".android")
                self.assertEqual(entry["web"]["id"], entry["id"] + ".web")
            document = source / "standard/web.json"
            changed = json.loads(document.read_bytes())
            changed["start"] = "library"
            document.write_bytes(json.dumps(changed).encode("utf8"))
            result = subprocess.run([*cmd, work / "bad"], capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(b"Unpinned artifact", result.stderr)
            self.assertFalse((work / "bad/experiences/catalog.json").exists())


if __name__ == "__main__":
    unittest.main()
