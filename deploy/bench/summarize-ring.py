"""Combine the JSONL logs from ring.py after all workers exit."""
import json
import sys
from pathlib import Path
from datetime import datetime

runs = [[json.loads(line) for line in Path(name).read_text().splitlines()] for name in sys.argv[1:]]
if not runs or any(len(run)<2 or run[0]["elapsed"] != 0 for run in runs):
    raise SystemExit("缺少测量起点或后续采样")
pairs = []
for run in runs:
    if any([p["id"] for p in row["peers"]] != [p["id"] for p in run[0]["peers"]] for row in run):
        raise SystemExit("身份发生变化")
    pairs.extend(zip(run[0]["peers"], run[-1]["peers"]))
if len({p["id"] for p,_ in pairs}) != len(pairs):
    raise SystemExit("重复身份")
durations = {run[-1]["elapsed"] for run in runs}
if len(durations) != 1: raise SystemExit("测量时长不相同")
seconds = durations.pop()
delta = lambda key: sum(end[key]-start[key] for start,end in pairs)
received,lost=delta("received"),delta("lost")
report = dict(clients=len(pairs), workers=len(runs), nominalSeconds=seconds,
    commonWindowSeconds=round((min(datetime.fromisoformat(r[-1]["timestamp"]) for r in runs)
                              -max(datetime.fromisoformat(r[0]["timestamp"]) for r in runs)).total_seconds(),2),
    interruptedClientIntervals=sum(r[-1]["issues"] for r in runs),
    disconnectEvents=delta("outages"), received=received,lost=lost,
    lossPercent=round(100*lost/(received+lost),5) if received+lost else None,
    receiverMbps=round(delta("bytesIn")*8/seconds/1e6,2),senderMbps=round(delta("bytesOut")*8/seconds/1e6,2),
    roomParticipantRange=[min(p["roomParticipants"] for r in runs for row in r for p in row["peers"]),
                          max(p["roomParticipants"] for r in runs for row in r for p in row["peers"])],
    decodedVideoFpsRange=[round(f((e["rxVideoFrames"]-b["rxVideoFrames"])/seconds for b,e in pairs),2) for f in (min,max)],
    receivedAudioFramesPerClientRange=[f(e["rxAudioFrames"]-b["rxAudioFrames"] for b,e in pairs) for f in (min,max)])
print(json.dumps(report,indent=2))
