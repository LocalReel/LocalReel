"""Read-only release gate. Python 3.11+, no third-party dependencies."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import tomllib


def _git(repository: Path, *arguments: str) -> str:
    return subprocess.run(
        ['git', '-C', str(repository), *arguments],
        check=True,
        capture_output=True,
        text=True,
    ).stdout


def version_at(repository: Path, commit: str, relative: str, read) -> str:
    """The version declared inside `relative`, as of `commit`.

    The point of pinning is that a tag builds exactly one set of sources, so the
    gate has to read the sources *the tag names*, not whatever is checked out.
    Reading the working tree is what made a wrong pin pass locally and fail in
    CI: `localreel-core` here was already bumped, while the manifest still
    pointed at the previous commit.
    """
    try:
        _git(repository, 'cat-file', '-e', commit + '^{commit}')
    except subprocess.CalledProcessError:
        raise ValueError(
            f'{commit[:12]} is not in {repository.name}: fetch it before tagging'
        ) from None
    return read(_git(repository, 'show', f'{commit}:{relative}'))


def _cargo_workspace_version(text: str) -> str:
    return tomllib.loads(text)['workspace']['package']['version']


def _package_version(text: str) -> str:
    return json.loads(text)['version']


def check(root: Path, version: str, product_name: str = 'product', verify_pins: bool = True) -> None:
    if not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', version):
        raise ValueError('expected numeric major.minor.patch')
    product = root / product_name
    manifest = json.loads((product / 'components.json').read_text(encoding='utf-8'))
    core = tomllib.loads((root / 'localreel-core/Cargo.toml').read_text(encoding='utf-8'))
    versions = {
        'product': manifest['version'],
        'core pin label': manifest['components']['core']['version'],
        'web pin label': manifest['components']['web']['version'],
        'core workspace': core['workspace']['package']['version'],
    }
    for name, directory in [('web', root / 'localreel-web'), ('desktop', product / 'desktop')]:
        package = json.loads((directory / 'package.json').read_text(encoding='utf-8'))
        lock = json.loads((directory / 'package-lock.json').read_text(encoding='utf-8'))
        versions[name] = package['version']
        versions[name + ' lock'] = lock['version']
        versions[name + ' lock root'] = lock['packages']['']['version']
    errors = [f'{name}: {actual} != {version}' for name, actual in versions.items() if actual != version]
    if verify_pins:
        # What the *pinned commits* declare. The working trees are only a proxy
        # for those, and they can disagree with the manifest.
        checked = [
            ('core', manifest['components']['core'], _cargo_workspace_version, 'Cargo.toml'),
            ('web', manifest['components']['web'], _package_version, 'package.json'),
        ]
        for name, component, read, relative in checked:
            commit = component.get('commit')
            if not commit:
                errors.append(f'{name} pin: no commit recorded')
                continue
            try:
                pinned = version_at(root / f'localreel-{name}', commit, relative, read)
            except ValueError as problem:
                errors.append(f'{name} pin: {problem}')
                continue
            if pinned != version:
                errors.append(
                    f'{name} pin {commit[:12]} declares {pinned}, not {version}'
                )
    if errors:
        raise ValueError('release version mismatch: ' + '; '.join(errors))
    print(f'All {len(versions)} version fields match {version}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, required=True)
    parser.add_argument('--version', required=True)
    parser.add_argument('--product-dir', default='product')
    parser.add_argument(
        '--no-pin-check',
        action='store_true',
        help='skip reading the versions out of the pinned commits',
    )
    args = parser.parse_args()
    check(args.root, args.version, args.product_dir, not args.no_pin_check)
