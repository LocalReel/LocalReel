"""Create and sign a desktop-update-v2 manifest for a final Setup binary.

This is release tooling: it hashes the final (already code-signed when
available) Setup, writes the exact manifest bytes and produces a detached
Ed25519 signature with the supplied private key through openssl. It never
uploads, tags or publishes anything.

Example:
  python scripts/make-desktop-update-v2.py \
    --setup dist/LocalReel-Setup-0.6.0-windows-x64.exe \
    --version 0.6.0 --min-from 0.5.0 \
    --base-url https://github.com/LocalReel/LocalReel/releases/download/v0.6.0 \
    --key-id release-2026 --signing-key "$SIGNING_PEM" \
    --out dist/desktop-update-v2.json --public-key-out dist/desktop-update-public.hex
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile

SCHEMA = "desktop-update-v2"
PRODUCT = "localreel"
TARGET = "desktop-windows-user"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def numeric_version(text: str) -> str:
    if not re.fullmatch(r"\d+(\.\d+){1,3}", text):
        raise SystemExit(f"version must be numeric: {text!r}")
    return text


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--setup", type=Path, required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--min-from", default="0.5.0")
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--channel", default="stable")
    parser.add_argument("--platforms", default="windows-x64")
    parser.add_argument("--min-maintenance-protocol", type=int, default=1)
    parser.add_argument("--rollback-compat-level", type=int, default=1)
    parser.add_argument("--key-id", required=True)
    parser.add_argument("--signing-key", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--signature-out", type=Path)
    parser.add_argument("--public-key-out", type=Path)
    parser.add_argument("--published-at")
    parser.add_argument("--expires-at", type=int)
    parser.add_argument("--notes", default="")
    args = parser.parse_args()

    version = numeric_version(args.version)
    min_from = numeric_version(args.min_from)
    setup = args.setup
    if not setup.is_file():
        raise SystemExit(f"Setup not found: {setup}")
    name = setup.name
    if not (name.startswith("LocalReel-Setup-") and name.endswith("-windows-x64.exe")):
        raise SystemExit(f"unexpected Setup asset name: {name}")
    if args.base_url.startswith("http://"):
        raise SystemExit("base URL must be https")
    base = args.base_url.rstrip("/")
    published = args.published_at or dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    size = setup.stat().st_size
    digest = sha256(setup)
    manifest = {
        "schema": SCHEMA,
        "product": PRODUCT,
        "channel": args.channel,
        "version": version,
        "published_at": published,
        "min_from_version": min_from,
        "min_maintenance_protocol": args.min_maintenance_protocol,
        "platforms": [item.strip() for item in args.platforms.split(",") if item.strip()],
        "target_install": TARGET,
        "assets": [
            {
                "name": name,
                "url": f"{base}/{name}",
                "bytes": size,
                "sha256": digest,
                "kind": "setup",
            }
        ],
        "signing_key_id": args.key_id,
        "rollback_compat_level": args.rollback_compat_level,
        "notes": args.notes,
    }
    if args.expires_at is not None:
        manifest["expires_at"] = args.expires_at
    body = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_bytes(body)

    signature_out = args.signature_out or args.out.with_name(args.out.name + ".sig")
    with tempfile.TemporaryDirectory(prefix="localreel-sign-") as directory:
        sig_bin = Path(directory) / "signature.bin"
        subprocess.run(
            ["openssl", "pkeyutl", "-sign", "-inkey", str(args.signing_key), "-rawin",
             "-in", str(args.out), "-out", str(sig_bin)],
            check=True,
        )
        signature = sig_bin.read_bytes()
    if len(signature) != 64:
        raise SystemExit("openssl did not produce a 64-byte Ed25519 signature")
    signature_out.write_text(signature.hex() + "\n", encoding="utf-8")

    if args.public_key_out:
        with tempfile.TemporaryDirectory(prefix="localreel-pub-") as directory:
            pub_der = Path(directory) / "public.der"
            subprocess.run(
                ["openssl", "pkey", "-in", str(args.signing_key), "-pubout", "-outform", "DER",
                 "-out", str(pub_der)],
                check=True,
            )
            raw = pub_der.read_bytes()
        if len(raw) != 44 or not raw.startswith(bytes.fromhex("302a300506032b6570032100")):
            raise SystemExit("unexpected Ed25519 public key encoding")
        args.public_key_out.write_text(raw[-32:].hex() + "\n", encoding="utf-8")

    print(json.dumps({"version": version, "setup_sha256": digest, "bytes": size,
                      "manifest": str(args.out), "signature": str(signature_out)}))


if __name__ == "__main__":
    main()
