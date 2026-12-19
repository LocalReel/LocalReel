"""Build the pinned client catalog from public CLI packages. No sibling checkout is required."""

import argparse
import hashlib
import json
import re
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encode(value):
    return (json.dumps(value, indent=2, ensure_ascii=False) + "\n").encode("utf8")


def pack(cli, release, item, output):
    name = item["id"]
    source = ROOT / name.removeprefix("localreel.")
    manifest = {"format": "localreel.package", "format_version": 1,
                "id": name, "name": item["name"], "publisher": release["publisher"],
                "version": release["version"], "files": [], "components": []}
    artifact = output / f"{name}-{release['version']}.lrplug"
    with TemporaryDirectory(dir=output) as tmp:
        stage = Path(tmp)
        for runtime, roles in [("declarative", ["android"]), ("web", ["web", "desktop"])]:
            filename = roles[0] + ".json"
            data = encode(json.loads((source / filename).read_text(encoding="utf8")))
            (stage / filename).write_bytes(data)
            manifest["files"].append({"path": filename, "bytes": len(data), "sha256": digest(data)})
            manifest["components"].append({
                "id": name + "." + roles[0], "group": "experience", "required": True,
                "roles": roles, "runtime": runtime, "host_api": {"min": "1.0.0", "max": "1.0.0"},
                "entry": {"path": filename}, "permissions": [],
            })
        (stage / "manifest.json").write_bytes(encode(manifest))
        subprocess.run([cli, "pack", stage, "--out", artifact], check=True)
    return artifact


def read_catalog(cli, artifact, item, release):
    subprocess.run([cli, "inspect", artifact, "--json"], check=True, stdout=subprocess.PIPE)
    with ZipFile(artifact) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        if (manifest["id"], manifest["publisher"], manifest["version"]) != (
                item["id"], release["publisher"], release["version"]):
            raise ValueError("Package identity mismatch")
        actual = digest(artifact.read_bytes())
        if actual != item["sha256"]:
            raise ValueError(f"Unpinned artifact for {item['id']}: {actual}")
        entry = {key: value for key, value in item.items() if key != "sha256"}
        entry.update(version=manifest["version"], digest=actual)
        for role, platform, arch in [("web", "linux", "x86_64"), ("desktop", "windows", "x86_64"),
                                     ("android", "android", "aarch64")]:
            preview = subprocess.check_output([cli, "preview", artifact, "--json", "--strict",
                                               "--role", role, "--platform", platform, "--arch", arch,
                                               "--host-api", "1.0.0"])
            report = json.loads(preview)
            if report["status"] != "applicable" or report["package"]["digest"] != entry["digest"]:
                raise ValueError("Unexpected preview result")
            selected, = report["selected"]
            component, = [c for c in manifest["components"] if c["id"] == selected["component"]]
            if component.get("permissions") or role not in component["roles"]:
                raise ValueError("Unexpected permissions or role")
            doc = json.loads(archive.read(component["entry"]["path"]))
            if doc["id"] != component["id"]:
                raise ValueError("Wrong document identity")
            if role == "web":
                validate_web(doc, item["slot"])
            if role == "desktop":
                if doc != entry["web"]:
                    raise ValueError("Desktop and browser require the same web component")
            else:
                entry[role] = doc
        return entry


def validate_web(doc, slot):
    # A release entry may only select existing routes. Never load scripts or URLs.
    main = slot == "main"
    fields = {"id", "routes", "start"} if main else {"id", "routes"}
    allowed = {"home", "library", "show", "watch", "reels", "settings"} if main else {"plugins", "plugin"}
    routes = doc.get("routes")
    if (set(doc) != fields or not isinstance(routes, list) or not routes
            or not all(isinstance(route, str) and route in allowed for route in routes)
            or len(set(routes)) != len(routes)):
        raise ValueError("Invalid web experience routes")
    if main and (doc["start"] not in ("home", "library", "reels") or doc["start"] not in routes):
        raise ValueError("Invalid web start route")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cli", required=True)
    parser.add_argument("--out", required=True, type=Path, help="New output directory")
    args = parser.parse_args()
    args.out.mkdir(parents=True)
    release = json.loads((ROOT / "distribution.json").read_text(encoding="utf8"))
    entries = []
    ids = set()
    for item in release["packages"]:
        if (set(item) != {"id", "slot", "name", "preinstall", "sha256"}
                or not re.fullmatch(r"localreel[.][a-z][a-z0-9-]*", item["id"])
                or item["id"] in ids or item["slot"] not in ("main", "extensions")
                or not isinstance(item["preinstall"], bool)
                or not re.fullmatch(r"[0-9]+[.][0-9]+[.][0-9]+", release["version"])):
            raise ValueError("Invalid distribution entry")
        ids.add(item["id"])
        artifact = pack(args.cli, release, item, args.out)
        entries.append(read_catalog(args.cli, artifact, item, release))
    for slot in ("main", "extensions"):
        if sum(1 for item in entries if item["slot"] == slot and item["preinstall"]) != 1:
            raise ValueError("Expected exactly one default per slot")
    vendor = args.out / "experiences"
    vendor.mkdir()
    (vendor / "catalog.json").write_bytes(encode(entries))
    (vendor / "selection.ts").write_bytes((ROOT / "selection.ts").read_bytes())


if __name__ == "__main__":
    main()
