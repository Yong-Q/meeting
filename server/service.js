import { recordRoutes } from './records.js';
import { Invitations } from './invitations.js';
import { scheduleRoutes } from './schedules.js';
import { Attachments, ask, answer, updateHand } from './activities.js';
import { Accounts } from './accounts.js';
import http from 'node:http';
import path from 'node:path';
import {
  randomBytes,
  randomUUID,
  createHash,
  timingSafeEqual,
} from 'node:crypto';
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  existsSync,
  readdirSync,
  createReadStream,
} from 'node:fs';
import { stat } from 'node:fs/promises';

const aiScopes = new Set(['read:chat', 'read:notes', 'write:drafts']);
const secret = () => randomBytes(32).toString('base64url');
const hash = (value) => createHash('sha256').update(value).digest();
const digest = (value) => hash(value).toString('hex');
const equalSecret = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  timingSafeEqual(hash(a), hash(b));
const now = () => new Date().toISOString();
function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
function string(value, name, limit) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit)
    fail(400, name + '无效');
  return value.trim();
}
function send(res, value, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(value));
}
async function body(req) {
  if (req.method !== 'POST') return {};
  if (!/^application\/json\b/i.test(req.headers['content-type'] || ''))
    fail(415, '请求必须使用 JSON');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 100000) fail(413, '请求内容过大');
    chunks.push(chunk);
  }
  try {
    const payload = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    if (payload && typeof payload === 'object' && !Array.isArray(payload))
      return payload;
  } catch {}
  fail(400, 'JSON 格式无效');
}

// A room mutation is synchronous from read through atomic rename. Cache only the committed copy.
class Store {
  constructor(dir) {
    this.dir = dir;
    this.cache = new Map();
    this.scheduleDir = path.join(dir, 'schedules');
    mkdirSync(this.scheduleDir, { recursive: true, mode: 0o700 });
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  file(id, scheduled) {
    const scheduledFile=path.join(this.scheduleDir,id+'.json');
    return scheduled || (scheduled === undefined && existsSync(scheduledFile))
      ? scheduledFile : path.join(this.dir,id+'.json');
  }
  roomIds() {
    const filenames=[...readdirSync(this.dir), ...readdirSync(this.scheduleDir)];
    return filenames.filter(name=>/^[a-f0-9]{24}\.json$/.test(name)).map(name=>name.slice(0,-5));
  }
  scheduledRooms() {
    return readdirSync(this.scheduleDir).filter(name=>/^[a-f0-9]{24}\.json$/.test(name))
      .map(name=>this.read(name.slice(0,-5)));
  }
  read(id) {
    if (!this.cache.has(id)) {
      if (!existsSync(this.file(id))) fail(404, '找不到会议');
      this.cache.set(id, JSON.parse(readFileSync(this.file(id), 'utf8')));
    }
    return this.cache.get(id);
  }
  write(room) {
    room.revision++;
    const file = this.file(room.id, Boolean(room.schedule));
    const temp = file + '.tmp';
    writeFileSync(temp, JSON.stringify(room), { mode: 0o600, flush: true });
    renameSync(temp, file);
    this.cache.set(room.id, room);
  }
  change(id, update) {
    const room = structuredClone(this.read(id));
    const result = update(room);
    this.write(room);
    return result;
  }
}
function member(name, role, accountId) {
  const token = secret();
  return {
    token,
    key: digest(token),
    value: { name, role, accountId, identity: randomUUID() },
  };
}
function note(text, name) {
  return { id: randomUUID(), text, name, createdAt: now() };
}
function publicKey({ id, label, scopes }) {
  return { id, label, scopes };
}
async function serveFile(webDist, url, res) {
  let relative;
  try {
    relative = decodeURIComponent(url);
  } catch {
    fail(400, '地址无效');
  }
  const root = path.resolve(webDist);
  const file = path.resolve(
    root,
    '.' + (relative === '/' ? '/index.html' : relative)
  );
  if (!file.startsWith(root + path.sep) || relative.includes('\0'))
    fail(404, '找不到页面');
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) fail(404, '找不到页面');
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript',
    '.css': 'text/css',
    '.png': 'image/png',
    '.webmanifest': 'application/manifest+json',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
    '.json': 'application/json',
    '.webp': 'image/webp',
  };
  res.writeHead(200, {
    'Content-Type': types[path.extname(file)] || 'application/octet-stream',
    'Content-Length': info.size,
  });
  createReadStream(file)
    .on('error', () => res.destroy())
    .pipe(res);
}
export function createService({ dataDir, webDist, media, createKey = '' }) {
  const store = new Store(dataDir);
  const accounts = new Accounts(dataDir);
  const invitations = new Invitations(store);
  const attachments = new Attachments(store);
  async function credentials(room, record) {
    const { identity, name, role } = record.value;
    const livekitToken = await media.token(room.id, identity, name, role);
    return {
      roomId: room.id,
      title: room.title,
      invite: room.invite,
      sessionToken: record.token,
      identity,
      role,
      livekitUrl: media.url,
      livekitToken,
    };
  }
  function newRoom(input) {
      if (createKey && !equalSecret(createKey, input.createKey))
        fail(403, '创建会议口令无效');
      const title = string(input.title, '会议名称', 160);
      return {
        id: randomBytes(12).toString('hex'),
        title,
        createdAt: now(),
        invite: secret(),
        members: {},
        keys: {},
        ended: false,
        revision: 0,
        chat: [],
        notes: [],
        drafts: [],
      };
  }
  async function joinRoom(room,account,input) {
      if (!equalSecret(input.invite, room.invite)) fail(403, '邀请链接无效');
      if (room.schedule?.status==='scheduled') fail(409,'主持人尚未开始会议');
      if (room.ended) fail(410, '会议已结束');
      const guest = member(string(input.name ?? account.displayName, '昵称', 64), 'guest', account.id);
      const result = await credentials(room, guest);
      store.change(room.id, (r) => {
        if (r.ended) fail(410, '会议已结束');
        r.members[guest.key] = guest.value;
      });
    return result;
  }
  const schedules = scheduleRoutes({store,accounts,newRoom,joinRoom,credentials,equalSecret,send,
    hostRecord(req,user,room) {
      const token=accounts.hostRoomToken(req,room.id);
      return {token,key:digest(token),value:{
        accountId:user.id,name:user.displayName,role:'host',identity:room.schedule.hostIdentity
      }};
    }
  });
  const records=recordRoutes({store, accounts, attachments, credentials, member, send});
  async function handle(req, res) {
    const address = new URL(req.url, 'http://localhost');
    const url = address.pathname;
    const method = req.method;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    if (!url.startsWith('/api/')) {
      if (method !== 'GET') fail(405, '不支持的请求方法');
      return serveFile(webDist, url, res);
    }
    if (method === 'GET' && url === '/api/health')
      return send(res, { ok: true });
    if (method !== 'GET' && req.headers.origin) {
      let origin;
      try { origin = new URL(req.headers.origin); } catch {}
      if (!origin || !['https:', 'http:'].includes(origin.protocol) || origin.host !== req.headers.host)
        fail(403, '来源与会议服务器不匹配');
    }
    const upload = method === 'POST' && /^\/api\/rooms\/[a-f0-9]{24}\/files$/.test(url);
    const input = upload ? undefined : await body(req);
    if (method === 'GET' && url === '/api/invitations')
      return send(res,{invitations:invitations.list(accounts.required(req))});
    if (url === '/api/schedules' || url.startsWith('/api/schedules/'))
      return schedules(req,res,address,input);
    if (url === '/api/records' || url.startsWith('/api/records/')) return records(req,res,url);
    if (url.startsWith('/api/auth/'))
      return accounts.handle(req,res,url.slice('/api/auth/'.length),input,send);
    if (method === 'POST' && url === '/api/rooms') {
      const account = accounts.required(req);
      const room=newRoom(input);
      const host = member(string(input.name ?? account.displayName, '昵称', 64), 'host', account.id);
      room.members[host.key]=host.value;
      const result = await credentials(room, host);
      store.write(room);
      return send(res, result, 201);
    }
    const match = url.match(/^\/api\/rooms\/([a-f0-9]{24})\/(.*)$/);
    if (!match) fail(404, '接口不存在');
    const [, id, route] = match;
    const room = store.read(id);
    if (method === 'POST' && route === 'join') {
      const account = accounts.required(req);
      return send(res,await joinRoom(room,account,input));
    }
    const key = digest(
      (req.headers.authorization || '').match(/^Bearer ([\w-]+)$/)?.[1] || ''
    );
    const user = room.members[key];
    if (method === 'POST' && route === 'invitations') {
      const sender = accounts.required(req);
      const scheduleOwner = room.schedule?.owner === sender.id;
      const roomHost = user?.role === 'host' && (!user.accountId || user.accountId === sender.id);
      if (!scheduleOwner && !roomHost) fail(403,'仅主持人可以发送站内邀请');
      if (room.ended) fail(410,'会议已结束或预约已取消');
      invitations.send(room,accounts.byUsername(input.username),sender.displayName);
      return send(res,{ok:true});
    }
    const agent = room.keys[key];
    if (!user && !agent) fail(401, '凭据已失效');
    if (user?.accountId && accounts.lookup(req)?.id !== user.accountId)
      fail(401, '请用原参会账号重新登录');
    const host = user?.role === 'host';
    function hostOnly() {
      if (!host) fail(403, '需要主持人权限');
    }
    function allowScope(scope) {
      if (!user && !agent?.scopes.includes(scope)) fail(403, '未获得此项授权');
    }
    if (method === 'GET' && route === 'state' && user) {
      const etag = '"' + room.revision + '-' + user.role + '"';
      res.setHeader('ETag', etag);
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304);
        return res.end();
      }
      return send(res, {
        title: room.title,
        chat: room.chat,
        notes: room.notes,
        hands: room.hands ?? [],
        questions: room.questions ?? [],
        files: room.files ?? [],
        ended: room.ended,
        drafts: host ? room.drafts : [],
        keys: host ? Object.values(room.keys).map(publicKey) : [],
      });
    }
    if (method === 'POST' && route === 'end') {
      hostOnly();
      if (!room.ended)
        store.change(id, (r) => {
          r.ended = true;
        });
      await media.end(id);
      return send(res, { ok: true });
    }
    if (room.ended) fail(410, '会议已结束');
    if (user && method === 'POST') {
      if (route === 'hand') return send(res, store.change(id, r => updateHand(r, user, input)));
      if (route === 'questions') return send(res, store.change(id, r => ask(r, user, input)), 201);
      const reply = route.match(/^questions\/([a-f0-9-]{36})\/answer$/);
      if (reply) return send(res, store.change(id, r => answer(r, user, reply[1], input)));
      if (upload) {
        const filename = new URL(req.url, 'http://localhost').searchParams.get('name');
        const item = await attachments.upload(req, id, filename, user, () => {
          const current = store.read(id);
          if (current.ended) fail(410, '会议已结束');
          if (!current.members[key] || (user.accountId && accounts.lookup(req)?.id !== user.accountId))
            fail(401, '参会凭据已失效');
        });
        return send(res, item, 201);
      }
    }
    if (user && method === 'GET' && /^files\/[a-f0-9-]{36}$/.test(route))
      return attachments.download(room, route.slice(6), res);
    if (method === 'POST' && route === 'token' && user) {
      return send(res, {
        livekitUrl: media.url,
        livekitToken: await media.token(
          id,
          user.identity,
          user.name,
          user.role
        ),
      });
    }
    if ((route === 'chat' || route === 'notes') && method === 'GET') {
      allowScope('read:' + route);
      return send(res, { [route]: room[route] });
    }
    if ((route === 'chat' || route === 'notes') && method === 'POST') {
      if (!user) fail(403, '此接口仅限参会者');
      const item = note(
        string(input.text, '内容', route === 'chat' ? 4000 : 16000),
        user.name
      );
      store.change(id, (r) => r[route].push(item));
      return send(res, item, 201);
    }
    if (route === 'keys' && method === 'POST') {
      hostOnly();
      const label = string(input.label, '授权名称', 80);
      if (
        !Array.isArray(input.scopes) ||
        !input.scopes.length ||
        input.scopes.some((s) => !aiScopes.has(s))
      )
        fail(400, '授权范围无效');
      const token = secret();
      const record = {
        id: randomUUID(),
        label,
        scopes: [...new Set(input.scopes)],
      };
      store.change(id, (r) => {
        r.keys[digest(token)] = record;
      });
      return send(res, { ...record, token }, 201);
    }
    if (method === 'DELETE' && route.startsWith('keys/')) {
      hostOnly();
      const match = Object.entries(room.keys).find(
        ([, v]) => v.id === route.slice(5)
      );
      if (!match) fail(404, '授权不存在');
      store.change(id, (r) => {
        delete r.keys[match[0]];
      });
      return send(res, { ok: true });
    }
    if (method === 'POST' && route === 'drafts') {
      if (!agent?.scopes.includes('write:drafts'))
        fail(403, '缺少草稿写入权限');
      const draft = {
        ...note(string(input.text, '草稿', 16000), agent.label),
        status: 'pending',
      };
      store.change(id, (r) => r.drafts.push(draft));
      return send(res, draft, 201);
    }
    const approve = route.match(/^drafts\/([\w-]+)\/approve$/);
    if (method === 'POST' && approve) {
      hostOnly();
      store.change(id, (r) => {
        const draft = r.drafts.find((d) => d.id === approve[1]);
        if (!draft) fail(404, '草稿不存在');
        if (draft.status === 'approved') return;
        draft.status = 'approved';
        r.notes.push(note(draft.text, user.name));
      });
      return send(res, { ok: true });
    }
    if (method === 'POST' && route === 'remove') {
      hostOnly();
      const identity = string(input.identity, '成员标识', 80);
      const target = Object.entries(room.members).find(
        ([, v]) => v.identity === identity
      );
      if (target?.[1].role === 'host') fail(400, '无法移出主持人');
      if (target)
        store.change(id, (r) => {
          delete r.members[target[0]];
          if (r.hands) r.hands = r.hands.filter(hand => hand.identity !== identity);
        });
      await media.remove(id, identity);
      return send(res, { ok: true });
    }
    fail(403, '接口不存在或权限不足');
  }
  return http.createServer((req, res) =>
    handle(req, res).catch((err) => {
      if (!err.status)
        console.error('Meeting service error', err.name, err.code || '');
      if (err.retryAfter) res.setHeader('Retry-After',String(err.retryAfter));
      if (!res.headersSent)
        send(
          res,
          { error: err.status ? err.message : '服务暂时不可用' },
          err.status || 500
        );
      else res.destroy();
    })
  );
}
