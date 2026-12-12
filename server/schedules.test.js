import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createService } from './service.js';

test('scheduled room invitations, timezone, ownership and recoverable host identity', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'meeting-schedules-'));
  const media = {
    url: 'wss://media.example',
    token: async () => 'signed',
    end: async () => {},
  };
  let app;
  async function open() {
    app = createService({
      dataDir: dir,
      webDist: dir,
      media,
      createKey: 'organizer',
    });
    await new Promise((r) => app.listen(0, '127.0.0.1', r));
  }
  async function close() {
    await new Promise((r) => app.close(r));
  }
  await open();
  t.after(async () => {
    await close();
    rmSync(dir, { recursive: true, force: true });
  });
  async function req(url, cookie = '', body, token) {
    const r = await fetch(
      'http://127.0.0.1:' + app.address().port + '/api/' + url,
      {
        method: body ? 'POST' : 'GET',
        headers: {
          cookie,
          'content-type': 'application/json',
          ...(token ? { authorization: 'Bearer ' + token } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      }
    );
    return {
      s: r.status,
      b: await r.json(),
      cookie: r.headers.get('set-cookie')?.split(';')[0],
    };
  }
  const host = { username: 'organizer', password: 'secret password for test' };
  const h = (await req('auth/register', '', host)).cookie;
  const g = (await req('auth/register', '', { ...host, username: 'visiting' }))
    .cookie;
  const params = {
    title: '周例会',
    startsAt: '2099-06-30T09:15:00+08:00',
    createKey: 'organizer',
  };
  assert.equal((await req('schedules', '', params)).s, 401);
  assert.equal(
    (await req('schedules', h, { ...params, createKey: '' })).s,
    403
  );
  assert.equal(
    (await req('schedules', h, { ...params, startsAt: '2099-06-30T09:15' })).s,
    400
  );
  const created = await req('schedules', h, params);
  assert.equal(created.s, 201);
  const { schedule } = created.b;
  assert.equal(schedule.startsAt, '2099-06-30T01:15:00.000Z');
  const p = 'schedules/' + schedule.id,
    invite = { invite: schedule.invite };
  assert.equal((await req(p)).s, 403);
  const recipient = { username: 'visiting' };
  const deliver = 'rooms/' + schedule.id + '/invitations';
  assert.equal((await req('invitations')).s, 401);
  assert.equal((await req(deliver, g, recipient)).s, 403);
  assert.equal((await req(deliver, h, { username: 'does-not-exist' })).s, 404);
  assert.equal((await req(deliver, h, recipient)).s, 200);
  assert.equal((await req(deliver, h, recipient)).s, 200);
  assert.equal((await req('invitations', h)).b.invitations.length, 0);
  let entries = (await req('invitations', g)).b.invitations;
  assert.equal(entries.length, 1);
  assert.equal(entries[0].status, 'scheduled');
  assert.equal(entries[0].invite, schedule.invite);
  assert.equal(entries[0].from, 'organizer');
  const quick = (
    await req('rooms', h, { title: '即时会议', createKey: 'organizer' })
  ).b;
  const quickDeliver = 'rooms/' + quick.roomId + '/invitations';
  assert.equal((await req(quickDeliver, h, recipient)).s, 403);
  assert.equal(
    (await req(quickDeliver, g, recipient, quick.sessionToken)).s,
    403
  );
  assert.equal(
    (await req(quickDeliver, h, recipient, quick.sessionToken)).s,
    200
  );
  entries = (await req('invitations', g)).b.invitations;
  assert.equal(entries.find((item) => item.id === quick.roomId).kind, 'room');
  assert.equal(
    (await req(p + '?invite=' + schedule.invite)).b.schedule.title,
    params.title
  );
  assert.equal((await req('schedules', g)).b.schedules.length, 0);
  assert.equal((await req(p + '/save', g, invite)).s, 200);
  assert.equal((await req(p + '/save', g, invite)).s, 200);
  assert.equal((await req('schedules', g)).b.schedules.length, 1);
  assert.equal((await req(p + '/start', g, {})).s, 403);
  assert.equal((await req(p + '/cancel', g, {})).s, 403);
  assert.equal((await req('rooms/' + schedule.id + '/join', g, invite)).s, 409);
  assert.equal((await req(p + '/join', g, invite)).s, 409);
  await close();
  await open();
  const starts = await Promise.all([
    req(p + '/start', h, {}),
    req(p + '/start', h, {}),
  ]);
  for (const start of starts) {
    assert.equal(start.s, 200);
    assert.equal(start.b.roomId, schedule.id);
    assert.equal(start.b.role, 'host');
    assert.equal(
      (
        await req(
          'rooms/' + schedule.id + '/state',
          h,
          undefined,
          start.b.sessionToken
        )
      ).s,
      200
    );
  }
  assert.equal(starts[0].b.identity, starts[1].b.identity);
  const guest = await req(p + '/join', g, invite);
  assert.equal(guest.b.role, 'guest');
  assert.equal((await req(p + '/cancel', h, {})).s, 409);
  await req('auth/logout', h, {});
  const h2 = (await req('auth/login', '', host)).cookie;
  const recovered = await req(p + '/start', h2, {});
  assert.equal(recovered.b.identity, starts[0].b.identity);
  assert.equal(
    (
      await req(
        'rooms/' + schedule.id + '/end',
        h2,
        {},
        recovered.b.sessionToken
      )
    ).s,
    200
  );
  assert.equal(
    (await req(p + '?invite=' + schedule.invite)).b.schedule.status,
    'ended'
  );
  assert.equal((await req(p + '/start', h2, {})).s, 410);
  await req('auth/logout', g, {});
  const g2 = (await req('auth/login', '', { ...host, username: 'visiting' }))
    .cookie;
  entries = (await req('invitations', g2)).b.invitations;
  assert.equal(entries.length, 2);
  assert.equal(entries.find((item) => item.id === schedule.id).status, 'ended');
  assert.equal((await req(deliver, h2, recipient)).s, 410);
  const cancelled = (await req('schedules', h2, params)).b.schedule;
  const c = 'schedules/' + cancelled.id;
  assert.equal(
    (await req(c + '/cancel', h2, {})).b.schedule.status,
    'cancelled'
  );
  assert.equal((await req(c + '/start', h2, {})).s, 410);
});
