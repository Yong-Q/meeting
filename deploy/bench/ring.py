"""Measure 50 full-duplex SDK peers. Each peer receives one neighbor's camera and microphone."""
import asyncio
import base64
from array import array
from datetime import datetime, timezone
import hashlib
import hmac
import json
import math
import os
from pathlib import Path
import time

from livekit import rtc

TOTAL = int(os.environ.get("TOTAL", "50"))
COUNT = int(os.environ.get("PEERS", "10"))
OFFSET = int(os.environ.get("OFFSET", "0"))
SECONDS = int(os.environ.get("DURATION", "90"))
URL = os.environ["LIVEKIT_URL"]
GROUP = os.environ["BENCH_ROOM"]
WIDTH, HEIGHT = 320, 180

def b64(data):
    return base64.urlsafe_b64encode(data).decode().rstrip("=")

def token(identity):
    header = b64(b'{"alg":"HS256","typ":"JWT"}')
    claims = dict(iss=os.environ["LIVEKIT_API_KEY"], sub=identity, name=identity,
                  exp=int(time.time()) + 3600,
                  video=dict(roomJoin=True, room=GROUP, canPublish=True, canSubscribe=True))
    unsigned = header + "." + b64(json.dumps(claims).encode())
    sig = hmac.new(os.environ["LIVEKIT_API_SECRET"].encode(), unsigned.encode(), hashlib.sha256).digest()
    return unsigned + "." + b64(sig)

def frame_set():
    frames = []
    for step in range(20):
        row = bytes(210 if abs(i - (step * 16)) < 12 else 42 + i % 60 for i in range(WIDTH))
        yuv = bytearray(row * HEIGHT + bytes([100, 148]) * (WIDTH * HEIGHT // 4))
        frames.append(rtc.VideoFrame(WIDTH, HEIGHT, rtc.VideoBufferType.I420, yuv))
    return frames

class Peer:
    def __init__(self, index, frames):
        self.index = index
        self.identity = f"peer-{index}"
        self.neighbor = f"peer-{(index - 1) % TOTAL}"
        self.room = rtc.Room()
        self.frames = frames
        self.tasks = []
        self.tracks = {}
        self.rx = [0, 0]
        self.tx = [0, 0]
        self.outages = 0
        self.audio = rtc.AudioSource(48000, 1, queue_size_ms=300)
        self.video = rtc.VideoSource(WIDTH, HEIGHT)
        tone = array('h', [int(11000 * math.sin(2 * math.pi * (220 + index * 10) * n / 48000))
                           for n in range(4800)])
        self.tone = rtc.AudioFrame(tone.tobytes(), 48000, 1, 4800)
        self.room.on("track_published", self.subscribe)
        self.room.on("track_subscribed", self.consume)
        self.room.on("reconnecting", self.interrupted)
        self.room.on("disconnected", self.interrupted)

    def interrupted(self, *args):
        self.outages += 1

    def subscribe(self, publication, participant):
        if participant.identity == self.neighbor:
            publication.set_subscribed(True)

    def consume(self, track, publication, participant):
        if participant.identity != self.neighbor:
            raise RuntimeError("unexpected source")
        is_video = track.kind == rtc.TrackKind.KIND_VIDEO
        self.tracks[is_video] = track
        stream = rtc.VideoStream(track, capacity=1) if is_video else rtc.AudioStream(track, capacity=1, frame_size_ms=100)
        async def read():
            try:
                async for _ in stream:
                    self.rx[is_video] += 1
            finally:
                await stream.aclose()
        self.tasks.append(asyncio.create_task(read()))

    async def start(self):
        await self.room.connect(URL, token(self.identity), rtc.RoomOptions(auto_subscribe=False))
        for participant in self.room.remote_participants.values():
            for pub in participant.track_publications.values():
                self.subscribe(pub, participant)
        actor = self.room.local_participant
        self.local = [rtc.LocalAudioTrack.create_audio_track("microphone", self.audio),
                      rtc.LocalVideoTrack.create_video_track("camera", self.video)]
        for track, source in zip(self.local, (rtc.TrackSource.SOURCE_MICROPHONE, rtc.TrackSource.SOURCE_CAMERA)):
            await actor.publish_track(track, rtc.TrackPublishOptions(source=source, simulcast=False))
        self.tasks.append(asyncio.create_task(self.capture()))

    async def capture(self):
        step = self.index
        deadline = time.monotonic()
        while True:
            await self.audio.capture_frame(self.tone)
            self.video.capture_frame(self.frames[step % len(self.frames)])
            self.tx[0] += 1
            self.tx[1] += 1
            step += 1
            deadline += .1
            await asyncio.sleep(max(0, deadline - time.monotonic()))

    async def metrics(self):
        row = dict(id=self.index, remote=self.neighbor, roomParticipants=1+len(self.room.remote_participants),
                   rxAudioFrames=self.rx[0], rxVideoFrames=self.rx[1], txAudioFrames=self.tx[0], txVideoFrames=self.tx[1],
                   outages=self.outages, received=0, lost=0, bytesIn=0, bytesOut=0)
        for track in self.tracks.values():
            for stat in await track.get_stats():
                if stat.HasField("inbound_rtp"):
                    r=stat.inbound_rtp
                    row["received"] += r.received.packets_received
                    row["lost"] += r.received.packets_lost
                    row["bytesIn"] += r.inbound.bytes_received
        for track in self.local:
            for stat in await track.get_stats():
                if stat.HasField("outbound_rtp"):
                    row["bytesOut"] += stat.outbound_rtp.sent.bytes_sent
        return row

    async def close(self):
        for t in self.tasks:
            t.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)
        await self.room.disconnect()
        await self.audio.aclose()

async def main():
    frames = frame_set()
    peers = [Peer(i, frames) for i in range(OFFSET, OFFSET + COUNT)]
    try:
        for p in peers:
            await p.start()
        deadline = time.monotonic() + 120
        while not all(min(p.rx)>0 and len(p.room.remote_participants)==TOTAL-1 for p in peers):
            if time.monotonic() > deadline:
                raise TimeoutError("track warmup timeout " + str([(p.index,p.rx,len(p.room.remote_participants)) for p in peers]))
            await asyncio.sleep(.5)
        barrier = Path(os.environ["BENCH_BARRIER"])
        (barrier / f"ready-{OFFSET}").touch()
        deadline = time.monotonic() + 120
        while not (barrier / "start").exists():
            if time.monotonic() > deadline:
                raise TimeoutError("start barrier timeout")
            await asyncio.sleep(.25)
        start = float((barrier / "start").read_text())
        issues = 0
        previous = None
        period = min(15, SECONDS)
        for t in sorted(set([*range(0, SECONDS + 1, period), SECONDS])):
            await asyncio.sleep(max(0,start + t - time.time()))
            rows = await asyncio.gather(*(p.metrics() for p in peers))
            if previous:
                for old, new in zip(previous, rows):
                    issues += int(new["outages"] != old["outages"] or new["roomParticipants"] != TOTAL or
                                  any(new[k] <= old[k] for k in ("rxAudioFrames","rxVideoFrames","bytesIn","bytesOut")))
            print(json.dumps(dict(timestamp=datetime.now(timezone.utc).isoformat(), elapsed=t,
                                  issues=issues, peers=rows)), flush=True)
            previous = rows
        await asyncio.sleep(5)
        if issues:
            raise RuntimeError(f"{issues} client sampling intervals failed")
    finally:
        await asyncio.gather(*(p.close() for p in peers), return_exceptions=True)

if __name__ == "__main__":
    asyncio.run(main())
