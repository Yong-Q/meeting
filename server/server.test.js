import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createService } from './service.js';

test('room permissions, concurrent chat, AI approval, restart, moderation', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'meeting-api-test-'));
  let removed = null,
    ended = null;
  const media = {
    url: 'wss://media.example',
    token: async () => 'rtc-test',
    remove: async (_, who) => {
      removed = who;
    },
    end: async (id) => {
      ended = id;
    },
  };
  let app;
  async function start() {
    app = createService({ dataDir: dir, webDist: dir, media });
    await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  }
  async function stop() {
    await new Promise((resolve) => app.close(resolve));
  }
  await start();
  t.after(async () => {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });
  let cookie = '';
  async function call(url, method = 'GET', data, token, useCookie = cookie) {
    const r = await fetch('http://127.0.0.1:' + app.address().port + url, {
      method,
      headers: {
        'content-type': 'application/json',
        cookie: useCookie,
        ...(token ? { authorization: 'Bearer ' + token } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
    });
    return {
      s: r.status,
      b: await r.json(),
      cookie: r.headers.get('set-cookie')?.split(';')[0],
      attributes: r.headers.get('set-cookie'),
    };
  }
  const auth = '/api/auth/';
  const account = {
    username: 'Member_1',
    displayName: '测试成员',
    password: 'a strong passphrase',
  };
  assert.equal((await call('/api/rooms', 'POST', { title: '组会' })).s, 401);
  assert.equal((await call(auth + 'me')).b.user, null);
  assert.equal(
    (await call(auth + 'register', 'POST', { ...account, password: 'short' }))
      .s,
    400
  );
  const registrations = await Promise.all(
    [1, 2].map(() => call(auth + 'register', 'POST', account))
  );
  assert.deepEqual(registrations.map((x) => x.s).sort(), [201, 409]);
  const registered = registrations.find((r) => r.s === 201);
  cookie = registered.cookie;
  assert.match(registered.attributes, /HttpOnly/);
  assert.match(registered.attributes, /Secure/);
  assert.equal(
    (await call(auth + 'me')).b.user.displayName,
    account.displayName
  );
  assert.equal(
    (
      await call(auth + 'login', 'POST', {
        ...account,
        password: 'a wrong passphrase',
      })
    ).s,
    401
  );
  const otherSession = (
    await call(
      auth + 'login',
      'POST',
      { ...account, username: 'MEMBER_1' },
      null,
      ''
    )
  ).cookie;
  const changed = await call(auth + 'password', 'POST', {
    currentPassword: account.password,
    newPassword: 'replacement passphrase',
  });
  assert.equal(changed.s, 200);
  assert.equal(
    (await call(auth + 'me', 'GET', null, null, otherSession)).b.user,
    null
  );
  assert.equal((await call(auth + 'me')).b.user, null);
  cookie = changed.cookie;
  const h = (
    await call('/api/rooms', 'POST', { title: '组会', name: '主持人' })
  ).b;
  assert.equal(h.role, 'host');
  const p = '/api/rooms/' + h.roomId;
  const stored = readFileSync(path.join(dir, 'accounts-v1.json'), 'utf8');
  assert.ok(!stored.includes(account.password));
  assert.ok(!stored.includes(cookie.split('=')[1]));
  assert.equal(
    (await call(p + '/join', 'POST', { invite: h.invite }, null, '')).s,
    401
  );
  const crossSite = await fetch(
    'http://127.0.0.1:' + app.address().port + auth + 'logout',
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://different.example',
        cookie,
      },
      body: '{}',
    }
  );
  assert.equal(crossSite.status, 403);
  // Rooms created by version 1.0 contain no member.accountId.
  const legacyId = 'b'.repeat(24);
  const legacy = JSON.parse(readFileSync(path.join(dir, h.roomId + '.json')));
  legacy.id = legacyId;
  for (const value of Object.values(legacy.members)) delete value.accountId;
  writeFileSync(path.join(dir, legacyId + '.json'), JSON.stringify(legacy));
  assert.equal(
    (
      await call(
        '/api/rooms/' + legacyId + '/state',
        'GET',
        null,
        h.sessionToken,
        ''
      )
    ).s,
    200
  );
  assert.equal(
    (await call(p + '/join', 'POST', { name: 'guest', invite: 'wrong' })).s,
    403
  );
  assert.equal(
    (await call(p + '/state', 'GET', null, h.sessionToken, '')).s,
    401
  );
  const another = (
    await call(
      auth + 'register',
      'POST',
      { ...account, username: 'another_user' },
      null,
      ''
    )
  ).cookie;
  assert.equal(
    (await call(p + '/state', 'GET', null, h.sessionToken, another)).s,
    401
  );
  const g = (
    await call(p + '/join', 'POST', { name: 'guest', invite: h.invite })
  ).b;
  assert.equal(g.role, 'guest');
  assert.equal((await call(p + '/end', 'POST', {}, g.sessionToken)).s, 403);
  assert.equal(
    (await call(p + '/notes', 'POST', { text: '时间' }, g.sessionToken)).s,
    201
  );
  const writes = await Promise.all(
    Array.from({ length: 50 }, (_, i) =>
      call(p + '/chat', 'POST', { text: String(i) }, g.sessionToken)
    )
  );
  assert.ok(writes.every((x) => x.s === 201));
  const k = (
    await call(
      p + '/keys',
      'POST',
      { label: '机器人', scopes: ['read:chat', 'write:drafts'] },
      h.sessionToken
    )
  ).b;
  assert.equal((await call(p + '/notes', 'GET', null, k.token)).s, 403);
  assert.equal(
    (await call(p + '/chat', 'GET', null, k.token, '')).b.chat.length,
    50
  );
  const draft = (await call(p + '/drafts', 'POST', { text: '纪要' }, k.token))
    .b;
  assert.equal(
    (await call(p + '/state', 'GET', null, g.sessionToken)).b.drafts.length,
    0
  );
  assert.equal(
    (
      await call(
        p + '/drafts/' + draft.id + '/approve',
        'POST',
        {},
        h.sessionToken
      )
    ).s,
    200
  );
  await call(
    p + '/drafts/' + draft.id + '/approve',
    'POST',
    {},
    h.sessionToken
  );
  await stop();
  await start();
  const state = (await call(p + '/state', 'GET', null, h.sessionToken)).b;
  assert.equal(state.notes.length, 2);
  assert.equal(state.chat.length, 50);
  assert.equal(
    (await call(p + '/keys/' + k.id, 'DELETE', null, h.sessionToken)).s,
    200
  );
  assert.equal((await call(p + '/chat', 'GET', null, k.token)).s, 401);
  assert.equal(
    (
      await call(
        p + '/remove',
        'POST',
        { identity: g.identity },
        h.sessionToken
      )
    ).s,
    200
  );
  assert.equal(removed, g.identity);
  assert.equal((await call(p + '/token', 'POST', {}, g.sessionToken)).s, 401);
  assert.equal((await call(p + '/end', 'POST', {}, h.sessionToken)).s, 200);
  assert.equal(ended, h.roomId);
  assert.equal(
    (await call(p + '/join', 'POST', { name: 'guest', invite: h.invite })).s,
    410
  );
  const cli = fileURLToPath(new URL('./reset-password.js', import.meta.url));
  function reset(password) {
    const result = spawnSync(process.execPath, [cli, account.username], {
      env: { ...process.env, DATA_DIR: dir },
      input: password,
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(!result.stdout.includes(password));
  }
  reset('new administrator password');
  assert.equal((await call(auth + 'me')).b.user, null);
  assert.equal(
    (
      await call(auth + 'login', 'POST', {
        ...account,
        password: 'replacement passphrase',
      })
    ).s,
    401
  );
  const restored = await call(auth + 'login', 'POST', {
    ...account,
    password: 'new administrator password',
  });
  assert.equal(restored.s, 200);
  cookie = restored.cookie;
  await stop();
  reset('offline admin password');
  await start();
  assert.equal((await call(auth + 'me')).b.user, null);
  const offlineLogin = await call(auth + 'login', 'POST', {
    ...account,
    password: 'offline admin password',
  });
  assert.equal(offlineLogin.s, 200);
  cookie = offlineLogin.cookie;
  assert.equal((await call(auth + 'logout', 'POST', {})).s, 200);
  assert.equal((await call(p + '/state', 'GET', null, h.sessionToken)).s, 401);
});

test('ten invalid passwords trigger per-account retry delay', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'meeting-throttle-'));
  const app = createService({ dataDir: dir, webDist: dir, media: {} });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => app.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });
  const login = () =>
    fetch('http://127.0.0.1:' + app.address().port + '/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'test-rate',
        password: 'an invalid password',
      }),
    });
  for (let n = 0; n < 10; n++) assert.equal((await login()).status, 401);
  const limited = await login();
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
});
