"""Every message key the server sends must exist in both dictionaries.

The server names a sentence (`api.error.bad_credentials`) and the console
translates it. Nothing type-checks across the two repositories, so a key that
only exists on one side fails silently in the worst way: the server is right, the
client is right, and the user still reads English.

Run from the workspace root, where both components are checked out:

    python localreel-product/scripts/check-error-keys.py --root .

Exits non-zero and names the offending keys when the two sides disagree.
"""
import argparse
import json
from pathlib import Path
import re

# `with_message_key("api.error.x")` and the match arms that return
# `Some("api.error.x")`.
KEY_PATTERN = re.compile(r'"((?:api|server|error)\.[a-z0-9_.]+)"')


def server_keys(core: Path) -> dict[str, list[str]]:
    """Every key the server can put in a response, with where it came from."""
    found: dict[str, list[str]] = {}
    for path in sorted((core / 'crates').rglob('*.rs')):
        text = path.read_text(encoding='utf-8', errors='replace')
        for key in KEY_PATTERN.findall(text):
            found.setdefault(key, []).append(path.name)
    return found


def dictionary_keys(path: Path) -> set[str]:
    text = path.read_text(encoding='utf-8')
    return set(re.findall(r"'([a-zA-Z0-9_.]+)':", text))


def check(root: Path, core_name: str, web_name: str) -> None:
    core = root / core_name
    web = root / web_name
    keys = server_keys(core)
    # Only the message-key namespace is a client contract; broader strings in
    # the Rust sources (error codes, headers) are not.
    keys = {key: where for key, where in keys.items() if key.startswith('api.error.')}

    problems = []
    for locale in ('en', 'zh'):
        dictionary = dictionary_keys(web / 'src' / 'i18n' / f'dict.{locale}.ts')
        missing = sorted(key for key in keys if key not in dictionary)
        if missing:
            problems.append(f'{locale}: ' + ', '.join(missing))

    if problems:
        raise SystemExit(
            'server message keys missing from the console dictionaries:\n  '
            + '\n  '.join(problems)
        )
    print(f'{len(keys)} server message key(s) present in both dictionaries')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, required=True)
    parser.add_argument('--core-dir', default='localreel-core')
    parser.add_argument('--web-dir', default='localreel-web')
    args = parser.parse_args()
    check(args.root, args.core_dir, args.web_dir)
