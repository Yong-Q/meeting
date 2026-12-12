"""Collect deployable sources and documentation without local accounts, keys or caches."""
import json
from pathlib import Path
import tarfile

root = Path(__file__).resolve().parents[1]
version = json.loads((root / 'server/package.json').read_text())['version']
out = root / 'release' / f'Tongxi-Meeting-{version}-server.tar.gz'
out.parent.mkdir(exist_ok=True)
patterns = [
    'README.md', 'LICENSE', 'THIRD_PARTY.md', 'scripts/package-server.py',
    'server/package*.json', 'server/*.js', 'server/API.md',
    'web/index.html', 'web/package*.json', 'web/src/*.js', 'web/src/*.css',
    'web/public/**/*', 'web/preview/*.png', 'web/check-account.cjs',
    'deploy/README.md', 'deploy/App.Dockerfile', 'deploy/App.Dockerfile.dockerignore',
    'deploy/compose.yaml', 'deploy/configure.py', 'deploy/*.sh',
    'deploy/bench/*.md', 'deploy/bench/*.cjs', 'deploy/bench/*.py', 'deploy/bench/package*.json',
    'deploy/validation/local-load.log', 'deploy/validation/browser-smoke.log',
    'deploy/validation/browser-relay.log', 'deploy/validation/edge-check-2.log',
    'desktop/*', 'release/多端使用说明.md', 'validation/README.md',
    'validation/*.cjs', 'validation/*.mjs', 'validation/browser-integration.txt',
    'validation/accounts-v1.1/room-file-burst.json', 'validation/accounts-v1.1/browser-https.txt',
    'validation/accounts-v1.1/scheduled-addressed-recheck.txt',
]
files = sorted({p for pat in patterns for p in root.glob(pat) if p.is_file()})
with tarfile.open(out, 'x:gz') as archive:
    for path in files:
        archive.add(path, 'Tongxi-Meeting/'+path.relative_to(root).as_posix(), recursive=False)
with tarfile.open(out) as archive:
    for member in archive:
        expected = root / Path(member.name).relative_to('Tongxi-Meeting')
        if archive.extractfile(member).read() != expected.read_bytes():
            raise RuntimeError(f'Archive mismatch at {member.name}')
print(f'{out.name}: verified {len(files)} files')
