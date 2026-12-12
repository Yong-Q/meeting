"""Build the x64 per-user installer on Linux with Python 3 and NSIS 3."""
import argparse
import hashlib
from pathlib import Path
import shutil
import subprocess
import tempfile
import urllib.request
from zipfile import ZipFile

VERSION = "45.7.0"
SHA256 = "911cf1d9f6f0af55971f53a3e316b5c22706eaba6c54095f976446932c3cfd82"
ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--electron-zip", type=Path)
parser.add_argument("--makensis", default="makensis")
args = parser.parse_args()
release = ROOT / "release"
release.mkdir(exist_ok=True)
output = release / "Tongxi-Meeting-1.0.0-win-x64-Setup.exe"
if output.exists():
    raise SystemExit(f"Output already exists: {output}")
with tempfile.TemporaryDirectory(dir=ROOT, prefix=".win-build-") as temp:
    work = Path(temp)
    archive = args.electron_zip
    if archive is None:
        archive = work / "electron.zip"
        url = f"https://github.com/electron/electron/releases/download/v{VERSION}/electron-v{VERSION}-win32-x64.zip"
        urllib.request.urlretrieve(url, archive)
    digest = hashlib.sha256()
    with archive.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    if digest.hexdigest() != SHA256:
        raise SystemExit("Electron zip failed SHA256 verification")
    payload = work / "payload"
    with ZipFile(archive) as distribution:
        distribution.extractall(payload)
    (payload / "electron.exe").rename(payload / "Tongxi.exe")
    (payload / "resources/default_app.asar").unlink(missing_ok=True)
    app = payload / "resources/app"
    app.mkdir()
    for name in ("main.cjs", "preload.cjs", "address.cjs", "setup.html", "setup.js", "setup.css", "package.json"):
        shutil.copy(ROOT / "desktop" / name, app / name)
    shutil.copy(ROOT / "LICENSE", app / "LICENSE.txt")
    # Only remove files present in this installer when the user uninstalls.
    uninstall = []
    for path in sorted(payload.rglob("*"), key=lambda p: len(p.parts), reverse=True):
        relative = str(path.relative_to(payload)).replace("/", "\\")
        command = "RMDir" if path.is_dir() else "Delete"
        uninstall.append(f'{command} "$INSTDIR\\{relative}"')
    script = (ROOT / "desktop/installer.nsi").read_text().replace("@UNINSTALL@", "\n".join(uninstall))
    (work / "setup.nsi").write_text(script, encoding="utf-8-sig")
    subprocess.run([args.makensis, "-V2", "setup.nsi"], cwd=work, check=True)
    (work / "setup.exe").rename(output)
print(output)
