#!/usr/bin/env bash
# Linux x64; requires a JDK 17+, Android 35 platform and build-tools 35.
set -euo pipefail
cd "$(dirname "$0")"
root=$PWD
project=$(cd ../.. && pwd)
output=${APK_OUTPUT:-"$project/release/Tongxi-Meeting-1.1.0-android.apk"}
if [[ -e "$output" ]]; then echo "输出已存在，请设置新的 APK_OUTPUT" >&2; exit 2; fi
platform=${ANDROID_PLATFORM_JAR:-"${ANDROID_SDK_ROOT:-$root/.toolchain}/platforms/android-35/android.jar"}
tools=${ANDROID_BUILD_TOOLS:-"${ANDROID_SDK_ROOT:-$root/.toolchain}/build-tools/35.0.0"}
test -r "$platform" && test -x "$tools/aapt2" || { echo "请设置 ANDROID_SDK_ROOT 或 ANDROID_PLATFORM_JAR 和 ANDROID_BUILD_TOOLS" >&2; exit 2; }
jdk=${JAVA_HOME:?请用 JAVA_HOME 指定 JDK 17 或更新版本}
export PATH="$jdk/bin:$PATH"
umask 077
mkdir -p .build .signing
chmod 700 .signing
work=$(mktemp -d "$root/.build/run.XXXXXXXX")
mkdir -p "$work"/{tmp,classes,java,dex,home}
export JAVA_TOOL_OPTIONS="-XX:-UsePerfData -Duser.home=$work/home -Djava.io.tmpdir=$work/tmp"
export TMPDIR="$work/tmp"
cleanup() {
  python3 - "$root" "$work" <<'PYCODE'
import shutil, sys
from pathlib import Path
root, work = map(Path, sys.argv[1:])
if work.parent == root / '.build' and work.name.startswith('run.') and not work.is_symlink():
    shutil.rmtree(work)
PYCODE
}
trap cleanup EXIT
"$tools/aapt2" compile --dir res -o "$work/res.zip"
"$tools/aapt2" link -o "$work/app.apk" --manifest AndroidManifest.xml -I "$platform" --java "$work/java" "$work/res.zip"
javac -encoding UTF-8 -source 8 -target 8 -bootclasspath "$platform:$tools/core-lambda-stubs.jar" -d "$work/classes" "$work/java/cn/tongxi/meeting/R.java" src/cn/tongxi/meeting/MainActivity.java
jar cf "$work/code.jar" -C "$work/classes" .
"$tools/d8" --min-api 26 --lib "$platform" --output "$work/dex" "$work/code.jar"
(cd "$work/dex" && zip -q "$work/app.apk" classes.dex)
"$tools/zipalign" -f 4 "$work/app.apk" "$work/aligned.apk"
key="$root/.signing/tongxi-android.p12"
pass="$root/.signing/password"
# Prevent two first-time builds from generating competing signing identities.
exec 9>"$root/.signing/build.lock"
flock 9
if [[ ! -e "$key" && ! -e "$pass" ]]; then
  openssl rand -base64 40 > "$pass"
  keytool -genkeypair -keystore "$key" -storetype PKCS12 -alias tongxi -storepass:file "$pass" \
    -keyalg RSA -keysize 3072 -sigalg SHA256withRSA -validity 10000 -dname 'CN=Tongxi Meeting Android'
fi
test -s "$key" && test -s "$pass" || { echo '签名材料不完整，请恢复原密钥及密码文件。' >&2; exit 4; }
"$tools/apksigner" sign --ks "$key" --ks-key-alias tongxi --ks-pass "file:$pass" --v4-signing-enabled false --out "$work/signed.apk" "$work/aligned.apk"
"$tools/apksigner" verify --verbose --print-certs "$work/signed.apk"
"$tools/zipalign" -c 4 "$work/signed.apk"
mkdir -p "$(dirname "$output")"
chmod 644 "$work/signed.apk"
ln "$work/signed.apk" "$output"
printf 'APK %s\n' "$output"
