const fs = require('node:fs');
const files = process.argv.slice(2);
if (!files.length) throw Error('请传入同一场测试中每个 worker 的 JSONL 记录');
const runs = files.map(file => {
  const rows = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(x => JSON.parse(x));
  if (rows.length < 2 || !rows[0].baseline) throw Error(file + ' 缺少起点或测量采样');
  if (rows.some(row => row.worker !== rows[0].worker || row.peers.length !== rows[0].peers.length))
    throw Error(file + ' 身份数发生变化');
  return rows;
});
if (new Set(runs.map(r => r[0].worker)).size !== runs.length) throw Error('重复的 worker');
const moments = runs.map(rows => [Date.parse(rows[0].timestamp), Date.parse(rows.at(-1).timestamp)]);
const duration = (Math.min(...moments.map(x=>x[1])) - Math.max(...moments.map(x=>x[0]))) / 1000;
if (duration <= 0) throw Error('各 worker 未同时测量');
const delta = (end, start, key) => end[key] - start[key];
let clients = 0, stalled = 0, disconnected = 0, received = 0, lost = 0, resets = 0;
const decoded = [], encoded = [], audioTracks = [], videoTracks = [];
let incomingMbps = 0, outgoingMbps = 0, missing = 0;
runs.forEach((rows, index) => {
  const first = rows[0], last = rows.at(-1);
  const seconds = (moments[index][1] - moments[index][0]) / 1000;
  clients += first.peers.length;
  for (const row of rows.slice(1)) {
    stalled += row.stalled;
    missing += row.peers.filter(p => !p.online || !p.sentAudio || !p.sentVideo || !p.inboundAudio || !p.inboundVideo).length;
  }
  last.peers.forEach((p, i) => {
    const b = first.peers[i];
    received += delta(p,b,'received'); lost += delta(p,b,'lost');
    disconnected += delta(p,b,'disconnects');
    if (['bytesIn','bytesOut','received','framesDecoded','framesEncoded'].some(k => p[k] < b[k])) resets++;
    incomingMbps += delta(p,b,'bytesIn') * 8 / seconds / 1e6;
    outgoingMbps += delta(p,b,'bytesOut') * 8 / seconds / 1e6;
    decoded.push(delta(p,b,'framesDecoded') / seconds);
    encoded.push(delta(p,b,'framesEncoded') / seconds);
    audioTracks.push(p.inboundAudio); videoTracks.push(p.inboundVideo);
  });
});
function range(values) {
  return { min:+Math.min(...values).toFixed(2), max:+Math.max(...values).toFixed(2) };
}
console.log(JSON.stringify({ clients, workers:runs.length, commonWindowSeconds:+duration.toFixed(2),
  intervalsPerWorker:runs.map(r=>r.length-1), stalledClientIntervals:stalled,
  offlineOrMissingMediaIntervals:missing, disconnectEvents:disconnected, counterResets:resets,
  packetsReceived:received, packetsLost:lost, lossPercent:received + lost > 0 ? +(100*lost/(received+lost)).toFixed(5) : null,
  receiverMbps:+incomingMbps.toFixed(2), senderMbps:+outgoingMbps.toFixed(2),
  remoteAudioTracksAtEnd:range(audioTracks), remoteVideoTracksAtEnd:range(videoTracks),
  decodedFramesPerSecondAllTracksPerClient:range(decoded), encodedFramesPerSecondAllLayersPerClient:range(encoded)
}, null, 2));
