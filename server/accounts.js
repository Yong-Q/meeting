import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { isIP } from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const kdf = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const lifetime = 30 * 24 * 3600;
const cookieName = '__Host-tongxi';
const digest = (token) => createHash('sha256').update(token).digest('hex');

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
function cookieKey(req) {
  const token = (req.headers.cookie || '')
    .split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(cookieName + '='))
    ?.slice(cookieName.length + 1);
  return token && /^[a-zA-Z0-9_-]{43}$/.test(token) ? digest(token) : undefined;
}
function cookie(res, token, age) {
  res.setHeader(
    'Set-Cookie',
    cookieName +
      '=' +
      token +
      '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=' +
      age
  );
}
function username(input) {
  if (typeof input !== 'string' || !/^[A-Za-z0-9_-]{3,32}$/.test(input))
    fail(400, '账号需为 3–32 位字母、数字、下划线或短横线');
  return input.toLowerCase();
}
function checkPassword(value) {
  if (
    typeof value !== 'string' ||
    value.length > 256 ||
    Array.from(value).length < 10 ||
    Array.from(value).length > 128
  )
    fail(400, '密码长度须为 10–128 个字符');
  return value;
}
function publicUser({ id, username, displayName }) {
  return { id, username, displayName };
}
function clientIP(req) {
  const peer = req.socket.remoteAddress;
  const forwarded = req.headers['x-forwarded-for'];
  // The supplied HAProxy overwrites X-Forwarded-For on the loopback backend.
  if (
    ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer) &&
    typeof forwarded === 'string' &&
    isIP(forwarded)
  )
    return forwarded;
  return peer;
}

class Attempts {
  entries = new Map();
  cleanup = 0;
  consume(key, limit, interval) {
    const time = Date.now();
    if (time >= this.cleanup) {
      for (const [k, v] of this.entries)
        if (v.until <= time) this.entries.delete(k);
      this.cleanup = time + 60_000;
    }
    let bucket = this.entries.get(key);
    if (!bucket || bucket.until <= time) {
      bucket = { count: 0, until: time + interval };
      this.entries.set(key, bucket);
    }
    if (bucket.count >= limit) {
      const error = new Error('尝试次数过多，请稍后再试');
      throw Object.assign(error, {
        status: 429,
        retryAfter: Math.ceil((bucket.until - time) / 1000),
      });
    }
    bucket.count++;
    return bucket;
  }
}

function resetFile(dir, name) {
  return path.join(dir, 'password-resets', name + '.json');
}

// The administrator can run this while the HTTP process is stopped. A separate
// atomic marker lets a running process adopt the reset without a competing writer.
export async function stagePasswordReset(dataDir, inputName, inputPassword) {
  const name = username(inputName);
  const password = checkPassword(inputPassword);
  const state = JSON.parse(
    readFileSync(path.join(dataDir, 'accounts-v1.json'), 'utf8')
  );
  const user = state.users['u:' + name];
  if (!user) fail(404, '账号不存在');
  const salt = randomBytes(16).toString('hex');
  const hash = (
    await derive(password, Buffer.from(salt, 'hex'), 32, kdf)
  ).toString('hex');
  const file = resetFile(dataDir, name);
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const id = randomUUID();
  const temp = file + '.' + id + '.tmp';
  writeFileSync(temp, JSON.stringify({ id, userId: user.id, salt, hash }), {
    mode: 0o600,
    flush: true,
  });
  renameSync(temp, file);
}

export class Accounts {
  attempts = new Attempts();
  hashing = 0;
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'accounts-v1.json');
    this.state = existsSync(this.file)
      ? JSON.parse(readFileSync(this.file, 'utf8'))
      : { users: {}, sessions: {} };
    this.dummySalt = randomBytes(16).toString('hex');
    this.dummyHash = randomBytes(32).toString('hex');
  }
  commit(change) {
    const copy = structuredClone(this.state);
    for (const [key, session] of Object.entries(copy.sessions))
      if (session.expires <= Date.now()) delete copy.sessions[key];
    change(copy);
    const temp = this.file + '.tmp';
    writeFileSync(temp, JSON.stringify(copy), { mode: 0o600, flush: true });
    renameSync(temp, this.file);
    this.state = copy;
  }
  applyAdminReset(key) {
    const user = this.state.users[key];
    if (!user) return;
    const file = resetFile(this.dataDir, user.username);
    if (!existsSync(file)) return;
    const reset = JSON.parse(readFileSync(file, 'utf8'));
    if (reset.userId !== user.id || reset.id === user.adminReset) return;
    this.commit((state) => {
      Object.assign(state.users[key], {
        salt: reset.salt,
        hash: reset.hash,
        adminReset: reset.id,
      });
      for (const [token, session] of Object.entries(state.sessions))
        if (session.userKey === key) delete state.sessions[token];
    });
    this.attempts.entries.delete('login:' + key);
  }
  lookup(req) {
    const session = this.state.sessions[cookieKey(req)];
    if (!session || session.expires <= Date.now()) return null;
    this.applyAdminReset(session.userKey);
    return this.state.sessions[cookieKey(req)]
      ? this.state.users[session.userKey]
      : null;
  }
  byUsername(value) {
    const user = this.state.users['u:' + username(value)];
    if (!user) fail(404, '找不到该账号');
    return publicUser(user);
  }
  hostRoomToken(req, roomId) {
    // Derived per login and per room, so retries return the same host token.
    return createHmac('sha256', cookieKey(req))
      .update('scheduled-host:' + roomId)
      .digest('base64url');
  }
  required(req) {
    const account = this.lookup(req);
    if (!account) fail(401, '请先登录账号');
    return account;
  }
  async hash(password, salt) {
    if (this.hashing >= 96) fail(429, '登录服务繁忙，请稍后再试');
    this.hashing++;
    try {
      return await derive(password, Buffer.from(salt, 'hex'), 32, kdf);
    } finally {
      this.hashing--;
    }
  }
  issue(req, res, key, change) {
    const token = randomBytes(32).toString('base64url');
    this.commit((state) => {
      change?.(state);
      delete state.sessions[cookieKey(req)];
      state.sessions[digest(token)] = {
        userKey: key,
        expires: Date.now() + lifetime * 1000,
      };
    });
    cookie(res, token, lifetime);
    return { user: publicUser(this.state.users[key]) };
  }
  async verify(req, key, password) {
    this.applyAdminReset(key);
    const ipBucket = this.attempts.consume(
      'login-ip:' + clientIP(req),
      300,
      900_000
    );
    const userBucket = this.attempts.consume('login:' + key, 10, 900_000);
    const user = this.state.users[key];
    const expected = user?.hash || this.dummyHash;
    const actual = await this.hash(password, user?.salt || this.dummySalt);
    this.applyAdminReset(key);
    if (
      !timingSafeEqual(actual, Buffer.from(expected, 'hex')) ||
      !user ||
      this.state.users[key]?.hash !== expected
    )
      fail(401, '账号或密码错误');
    ipBucket.count--;
    userBucket.count--;
    return user;
  }
  async handle(req, res, route, input, send) {
    if (req.method === 'GET' && route === 'me') {
      const user = this.lookup(req);
      return send(res, { user: user ? publicUser(user) : null });
    }
    if (req.method !== 'POST') fail(405, '请求方法无效');
    if (route === 'logout') {
      const key = cookieKey(req);
      if (this.state.sessions[key])
        this.commit((state) => {
          delete state.sessions[key];
        });
      cookie(res, '', 0);
      return send(res, { ok: true });
    }
    if (route === 'password') {
      const account = this.required(req);
      const key = 'u:' + account.username;
      const next = checkPassword(input.newPassword);
      const current = checkPassword(input.currentPassword);
      if (next === current) fail(400, '新密码须与当前密码不同');
      await this.verify(req, key, current);
      const salt = randomBytes(16).toString('hex');
      const hash = (await this.hash(next, salt)).toString('hex');
      if (this.required(req).hash !== account.hash)
        fail(401, '账号凭据已变更，请重新登录');
      return send(
        res,
        this.issue(req, res, key, (state) => {
          state.users[key] = { ...account, salt, hash };
          for (const [token, session] of Object.entries(state.sessions))
            if (session.userKey === key) delete state.sessions[token];
        })
      );
    }
    if (!['register', 'login'].includes(route)) fail(404, '账号接口不存在');
    const name = username(input.username);
    const key = 'u:' + name;
    const password = checkPassword(input.password);
    if (route === 'login') {
      await this.verify(req, key, password);
      return send(res, this.issue(req, res, key));
    }
    this.attempts.consume('register:' + clientIP(req), 120, 600_000);
    const displayName = input.displayName ?? name;
    if (
      typeof displayName !== 'string' ||
      !displayName.trim() ||
      displayName.trim().length > 64
    )
      fail(400, '显示姓名须为 1–64 个字符');
    const available = () => {
      if (this.state.users[key]) fail(409, '该账号已注册');
    };
    available();
    const salt = randomBytes(16).toString('hex');
    const hash = (await this.hash(password, salt)).toString('hex');
    available();
    return send(
      res,
      this.issue(req, res, key, (state) => {
        state.users[key] = {
          id: randomUUID(),
          username: name,
          displayName: displayName.trim(),
          salt,
          hash,
        };
      }),
      201
    );
  }
}
