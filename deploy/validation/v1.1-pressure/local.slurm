#!/bin/bash
#SBATCH --partition=compute
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --mem=80G
#SBATCH --time=00:12:00
#SBATCH --output=deploy/validation/av-local-%j.log
set -eu -o pipefail
umask 077
unset http_proxy https_proxy all_proxy HTTP_PROXY HTTPS_PROXY ALL_PROXY NODE_OPTIONS PYTHONPATH LD_LIBRARY_PATH
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1 TOKIO_WORKER_THREADS=2 RAYON_NUM_THREADS=1
base="$SLURM_SUBMIT_DIR/deploy/bench/.stress-tools"
results="$SLURM_SUBMIT_DIR/deploy/validation"
scratch="/tmp/tongxi-load-$UID-$SLURM_JOB_ID"
[[ "$scratch" == "/tmp/tongxi-load-$UID-$SLURM_JOB_ID" && "$SLURM_JOB_ID" =~ ^[0-9]+$ && "$scratch" != /tmp && ! -e "$scratch" ]]
mkdir -m700 "$scratch"; cd "$scratch"; mkdir logs tmp
export TMPDIR="$scratch/tmp"
declare -a children=() workers=()
finish() {
  status=$?
  trap - EXIT
  for p in "${workers[@]}" "${children[@]}"; do kill "$p" 2>/dev/null || true; done
  wait || true
  stage="$results/.av-$SLURM_JOB_ID-stage"
  dest="$results/av-$SLURM_JOB_ID"
  [[ ! -e "$stage" && ! -e "$dest" ]]
  mkdir -m700 "$stage"
  echo "$status" > logs/exit-code.txt
  cp -a logs/. "$stage"/
  (cd logs && sha256sum ./*) > "$stage/SHA256SUMS"
  (cd "$stage" && sha256sum --quiet -c SHA256SUMS)
  mv -T "$stage" "$dest"
  cd /
  if [[ "$scratch" == "/tmp/tongxi-load-$UID-$SLURM_JOB_ID" && "$SLURM_JOB_ID" =~ ^[0-9]+$ && "$scratch" != / && "$scratch" != /tmp && -d "$scratch" && ! -L "$scratch" ]]; then
    /usr/bin/python3 -c 'import shutil,sys; shutil.rmtree(sys.argv[1])' "$scratch"
  fi
  exit "$status"
}
trap finish EXIT
hostname
getconf GNU_LIBC_VERSION
grep Cpus_allowed_list /proc/self/status
date -u
bundle="$base/${MODE}-input.tar"
tar -xf "$bundle"
echo "staged inputs" 
export LIVEKIT_URL=ws://127.0.0.1:24880 LIVEKIT_API_URL=http://127.0.0.1:24880 LIVEKIT_API_KEY=bench-only
export LIVEKIT_API_SECRET="$(openssl rand -hex 32)"
cat > livekit.yaml <<YAML
port: 24880
bind_addresses: ["127.0.0.1"]
rtc:
  tcp_port: 24881
  udp_port: 24882
  node_ip: 127.0.0.1
  enable_loopback_candidate: true
  use_external_ip: false
keys:
  bench-only: $LIVEKIT_API_SECRET
logging:
  level: warn
YAML
./livekit-server --config livekit.yaml >logs/sfu.log 2>&1 &
children+=($!)
if [[ "$MODE" == native ]]; then
  export PYTHONPATH="$scratch/rtc312" BENCH_ROOM="ring-$SLURM_JOB_ID" BENCH_BARRIER="$scratch" PEERS=10 TOTAL=50 DURATION=90
  /usr/bin/python3 -c 'from livekit import rtc; print(rtc.__version__)'
  for i in 0 1 2 3 4; do
    OFFSET=$((i*10)) /usr/bin/python3 -u ring.py > "logs/worker-$i.jsonl" 2> "logs/worker-$i.stderr" &
    workers+=($!)
  done
else
  export LD_LIBRARY_PATH="$scratch/chromelib" HOST=127.0.0.1 PORT=24883 DATA_DIR="$scratch/data" WEB_DIST="$scratch/site"
  export CHROME_PATH="$scratch/chrome-linux/chrome" MEETING_TEST_CERT="$scratch/bench.crt" MEETING_TEST_KEY="$scratch/bench.key"
  openssl req -x509 -newkey rsa:2048 -nodes -keyout "$MEETING_TEST_KEY" -out "$MEETING_TEST_CERT" -days 1 -subj /CN=127.0.0.1 -addext subjectAltName=IP:127.0.0.1 >/dev/null 2>&1
  export BENCH_CERT_SPKI="$(openssl x509 -in "$MEETING_TEST_CERT" -pubkey -noout | openssl pkey -pubin -outform DER | openssl dgst -sha256 -binary | base64)"
  export LIVEKIT_URL=wss://127.0.0.1:24885
  ./node app/server/start.js > logs/api.log 2>&1 &
  children+=($!)
  ./node bridge.cjs >logs/bridge.log 2>&1 &
  children+=($!)
  for i in {1..30}; do curl --max-time 2 --noproxy '*' -fsS http://127.0.0.1:24883/api/health >/dev/null 2>&1 && break; sleep 1; done
  export MEETING_INVITE="$(./node --input-type=module - <<'JS'
import { randomBytes } from 'node:crypto';
const base='http://127.0.0.1:24883';
const post=(route,body,cookie)=>fetch(base+route,{method:'POST', headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(body)});
const r=await post('/api/auth/register',{username:'load-admin',displayName:'主持人',password:randomBytes(18).toString('hex')});
if(r.status!==201) throw Error('registration returned '+r.status);
const cr=await post('/api/rooms',{name:'压力测试',title:'50 人音视频压力测试'},r.headers.getSetCookie()[0].split(';')[0]);
if(cr.status!==201) throw Error('create returned '+cr.status);
const room=await cr.json();
console.log('https://127.0.0.1:24884/?'+new URLSearchParams({room:room.roomId,invite:room.invite}));
JS
)"
  test -n "$MEETING_INVITE"
  export PEERS=10 TOTAL=50 DURATION=90 WARMUP=220 BENCH_REGISTER=1 BENCH_START_FILE="$scratch/start"
  mapfile -t cpus < <(/usr/bin/python3 - <<'PY'
import os
cpus=sorted(os.sched_getaffinity(0))
for i in range(5): print(','.join(map(str,cpus[i::5][:14])))
PY
)
  for i in 0 1 2 3 4; do
    taskset -c "${cpus[$i]}" ./node app/deploy/bench/run.cjs > "logs/worker-$i.jsonl" 2> "logs/worker-$i.stderr" &
    workers+=($!)
  done
fi
echo "load clients launched"
for i in {1..350}; do
  for pid in "${workers[@]}"; do kill -0 "$pid" 2>/dev/null || { echo 'worker failure'; tail -5 logs/worker-*.stderr; exit 1; }; done
  if [[ "$MODE" == native ]]; then n=$(ls ready-* 2>/dev/null | wc -l || true)
  else n=$(grep -l READY logs/worker-*.stderr | wc -l || true); fi
  if [[ "$n" = 5 ]]; then break; fi
  if ((i % 30 == 0)); then echo "ready workers=$n"; tail -1 logs/worker-0.stderr | cut -c1-140; fi
  sleep 1
done
[[ "$n" = 5 ]]
if [[ "$MODE" == native ]]; then date -u --date='+3 seconds' +%s > start.tmp; else date -u --date='+3 seconds' +%FT%TZ > start.tmp; fi
mv start.tmp start
echo "full room measurement started"
fail=0
for p in "${workers[@]}"; do wait "$p" || fail=1; done
workers=()
exit "$fail"
