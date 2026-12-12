const { chromium } = require('playwright-core');
const { randomUUID, randomBytes } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { setTimeout: delay } = require('node:timers/promises');

function count(key, fallback) {
  const n = Number(process.env[key] || fallback);
  if (!Number.isInteger(n) || n < 1) throw new Error('Invalid ' + key);
  return n;
}

const peers = count('PEERS', 10), total = count('TOTAL', 50);
const duration = count('DURATION', 7200), warmup = count('WARMUP', 240);
const relayOnly = process.env.RELAY_ONLY === '1';
const worker = randomUUID().slice(0, 8);

function instrument(forceRelay) {
  const native = window.RTCPeerConnection;
  window.testConnections = [];
  window.connectionChanges = [];
  window.RTCPeerConnection = class extends native {
    constructor(config, ...rest) {
      super(forceRelay ? { ...config, iceTransportPolicy: 'relay' } : config, ...rest);
      window.testConnections.push(this);
      this.addEventListener('connectionstatechange', () => {
        window.connectionChanges.push(this.connectionState);
      });
    }
    setConfiguration(config) {
      return super.setConfiguration(forceRelay ? { ...config, iceTransportPolicy: 'relay' } : config);
    }
  };
}

async function measure() {
  let inboundAudio = 0, inboundVideo = 0, sentAudio = 0, sentVideo = 0;
  let received = 0, lost = 0, bytesIn = 0, bytesOut = 0, relay = false;
  let receivedAudioBytes = 0, sentAudioBytes = 0, framesDecoded = 0, framesEncoded = 0;
  for (const pc of window.testConnections) {
    if (pc.connectionState === 'closed') continue;
    const stats = await pc.getStats();
    for (const item of stats.values()) {
      if (item.type === 'inbound-rtp' && item.packetsReceived > 0) {
        if (item.kind === 'audio') { inboundAudio++; receivedAudioBytes += item.bytesReceived || 0; }
        if (item.kind === 'video' && item.framesDecoded > 0) { inboundVideo++; framesDecoded += item.framesDecoded; }
        received += item.packetsReceived;
        lost += item.packetsLost || 0;
        bytesIn += item.bytesReceived || 0;
      }
      if (item.type === 'outbound-rtp' && item.packetsSent > 0) {
        if (item.kind === 'audio') { sentAudio++; sentAudioBytes += item.bytesSent || 0; }
        if (item.kind === 'video') { sentVideo++; framesEncoded += item.framesEncoded || 0; }
        bytesOut += item.bytesSent || 0;
      }
      if (item.type === 'transport' && item.selectedCandidatePairId) {
        const pair = stats.get(item.selectedCandidatePairId);
        if (pair && stats.get(pair.localCandidateId)?.candidateType === 'relay') relay = true;
      }
    }
  }
  const online = document.querySelector('#connection')?.textContent === '已连接' &&
    !document.getElementById('meeting').hidden;
  return { online, inboundAudio, inboundVideo, sentAudio, sentVideo, received, lost,
    bytesIn, bytesOut, receivedAudioBytes, sentAudioBytes, framesDecoded, framesEncoded, relay, disconnects: window.connectionChanges.filter(s => s === 'disconnected' || s === 'failed').length };
}

async function authenticate(page, i, accounts) {
  const account = accounts?.[i];
  const route = account ? 'login' : 'register';
  const body = account ? { username: account.username, password: account.password } : {
    username: 'bench-' + worker + '-' + (i + 1),
    displayName: '压测 ' + worker + '-' + (i + 1),
    password: randomBytes(24).toString('base64url')
  };
  const status = await page.evaluate(async ({route, body}) => {
    const res = await fetch('/api/auth/' + route, {method:'POST', credentials:'same-origin',
      headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
    return res.status;
  }, {route, body});
  if (status < 200 || status >= 300) throw new Error('测试账号' + route + '失败，HTTP ' + status);
}

// All cameras must have a viewer to exercise simultaneous encoding with dynacast.
async function chooseGallery(page) {
  await page.locator('#sideTabs button').filter({hasText:'成员'}).click();
  await page.waitForFunction(expected => document.querySelectorAll('#panel .person > span').length === expected, total);
  const target = await page.evaluate(() => {
    const names = Array.from(document.querySelectorAll('#panel .person > span'), node => node.textContent.replace(/ · 我$/, ''));
    const mine = names[0], sorted = [...names].sort();
    const neighbor = sorted[(sorted.indexOf(mine) + 1) % sorted.length];
    return { name:neighbor, page:Math.floor(names.indexOf(neighbor)/6) };
  });
  for (let i=0; i<target.page; i++) {
    await page.locator('#pager button').filter({hasText:'下一页'}).click();
    await page.waitForFunction(n => document.querySelector('#pager span')?.textContent.startsWith(n+' / '), i+2);
  }
  await page.waitForFunction(name => [...document.querySelectorAll('#gallery .tile small')].some(n=>n.textContent===name), target.name);
}
async function run() {
  const accounts = process.env.BENCH_ACCOUNTS_FILE
    ? JSON.parse(await readFile(process.env.BENCH_ACCOUNTS_FILE, 'utf8')) : null;
  if (accounts && (!Array.isArray(accounts) || accounts.length < peers ||
      accounts.slice(0, peers).some(x => !x?.username || !x?.password))) {
    throw new Error('BENCH_ACCOUNTS_FILE 须为每位客户端提供一个 username 和 password 对象');
  }
  if (!accounts && process.env.BENCH_REGISTER !== '1') {
    throw new Error('请指定测试账号文件 BENCH_ACCOUNTS_FILE，或在隔离测试服务上设置 BENCH_REGISTER=1 自动注册');
  }
  const invite = new URL(process.env.MEETING_INVITE);
  if (!invite.searchParams.has('invite') || !invite.searchParams.has('room')) throw new Error('缺少邀请参数');
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined,
    args: [...(process.env.BENCH_CERT_SPKI ? ['--ignore-certificate-errors-spki-list=' + process.env.BENCH_CERT_SPKI] : []), '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding', '--autoplay-policy=no-user-gesture-required'] });
  try {
    const pages = [];
    for (let i = 0; i < peers; i++) {
      const ctx = await browser.newContext({ permissions: ['camera','microphone'], viewport: { width: 1280, height: 810 } });
      await ctx.addInitScript(instrument, relayOnly);
      const page = await ctx.newPage();
      pages.push(page);
      await page.goto(invite.origin);
      await authenticate(page, i, accounts);
      await page.goto(invite.href);
      if (await page.locator('#name').isEditable()) await page.fill('#name', worker + '-' + (i + 1));
      for (const id of ['preMic', 'preCam']) {
        await page.click('#' + id);
        await page.waitForSelector('#' + id + '[aria-pressed="true"]');
      }
      await page.click('#enter');
      await page.waitForSelector('#mic[aria-pressed="true"]');
      await page.waitForSelector('#camera[aria-pressed="true"]');
      console.error('已加入 ' + (i + 1) + '/' + peers);
    }
    if (process.env.BENCH_VIEW !== 'first') await Promise.all(pages.map(chooseGallery));
    const ready = rows => rows.every(x => x.online && x.sentAudio && x.sentVideo &&
      x.inboundAudio >= total - 1 && x.inboundVideo > 0 && (!relayOnly || x.relay));
    const warmupEnd = Date.now() + warmup * 1000;
    let rows, previous;
    do {
      rows = await Promise.all(pages.map(p => p.evaluate(measure)));
      if (ready(rows) && previous && (process.env.BENCH_VIEW === 'first' ||
          rows.every((p,i) => p.framesEncoded > previous[i].framesEncoded && p.framesDecoded > previous[i].framesDecoded))) break;
      previous = rows;
      if (Date.now() >= warmupEnd) throw new Error('预热超时，请核对其他压测机、媒体订阅与服务器资源。' + JSON.stringify(rows));
      await delay(2000);
    } while (true);
    let synchronizedStart = process.env.START_AT;
    if (process.env.BENCH_START_FILE) {
      console.error('READY: all local clients receiving media');
      const deadline = Date.now() + warmup * 1000;
      while (!synchronizedStart) {
        try { synchronizedStart = (await readFile(process.env.BENCH_START_FILE, 'utf8')).trim(); }
        catch (err) { if (err.code !== 'ENOENT') throw err; }
        if (Date.now() >= deadline) throw new Error('等待各压测进程同步启动超时');
        if (!synchronizedStart) await delay(500);
      }
    }
    const start = synchronizedStart ? Date.parse(synchronizedStart) : Date.now();
    if (!Number.isFinite(start) || Date.now() - start > 3000) throw new Error('所有压测机须在 START_AT 前完成预热');
    await delay(Math.max(0, start - Date.now()));
    const end = start + duration * 1000;
    let last = await Promise.all(pages.map(p => p.evaluate(measure)));
    console.log(JSON.stringify({timestamp:new Date().toISOString(), worker, baseline:true, peers:last}));
    let issues = 0;
    // Retain individual counters to detect a stalled browser even when other peers are active.
    do {
      await delay(Math.min(15000, Math.max(1, end - Date.now())));
      rows = await Promise.all(pages.map(p => p.evaluate(measure)));
      const stalled = rows.filter((x, i) => x.receivedAudioBytes <= last[i].receivedAudioBytes ||
        x.sentAudioBytes <= last[i].sentAudioBytes || x.framesDecoded <= last[i].framesDecoded ||
        x.framesEncoded <= last[i].framesEncoded).length;
      if (stalled || !ready(rows) || rows.some((x, i) => x.disconnects > last[i].disconnects)) issues++;
      console.log(JSON.stringify({ timestamp: new Date().toISOString(), worker, stalled, peers: rows }));
      last = rows;
    } while (Date.now() < end);
    if (synchronizedStart) await delay(10000);
    if (issues) throw new Error(issues + ' 个采样周期出现媒体停滞、断连或轨道缺失');
  } finally {
    await browser.close();
  }
}

run().catch(error => {
  console.error(String(error.message).replace(/(invite|access_token)=[^\s&"']+/gi, '$1=[redacted]'));
  process.exitCode = 1;
});
