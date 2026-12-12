import { randomUUID } from 'node:crypto';

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
function scheduledTime(input) {
  if (
    typeof input !== 'string' ||
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(
      input
    )
  )
    fail(400, '请选择含时区的预约时间');
  const day = input.slice(0, 10);
  const dateCheck = new Date(day + 'T00:00:00Z');
  const time = Date.parse(input);
  if (
    !Number.isFinite(time) ||
    !Number.isFinite(dateCheck.getTime()) ||
    dateCheck.toISOString().slice(0, 10) !== day ||
    time <= Date.now()
  )
    fail(400, '请选择有效的未来时间');
  return new Date(time).toISOString();
}
function summary(room, user) {
  const s = room.schedule;
  return {
    id: room.id,
    title: room.title,
    startsAt: s.startsAt,
    status:
      s.status === 'cancelled' ? 'cancelled' : room.ended ? 'ended' : s.status,
    role: s.owner === user?.id ? 'host' : 'guest',
    invite: room.invite,
  };
}

export function scheduleRoutes({
  store,
  accounts,
  newRoom,
  joinRoom,
  hostRecord,
  credentials,
  equalSecret,
  send,
}) {
  return async function route(req, res, url, input) {
    const parts = url.pathname.match(
      /^\/api\/schedules(?:\/([a-f0-9]{24})(?:\/(save|start|join|cancel))?)?$/
    );
    if (!parts) fail(404, '找不到预约');
    const [, id, action] = parts;
    if (!id) {
      const user = accounts.required(req);
      if (req.method === 'GET') {
        const schedules = store
          .scheduledRooms()
          .filter(
            (room) =>
              room.schedule.owner === user.id ||
              room.schedule.saved.includes(user.id)
          )
          .map((room) => summary(room, user))
          .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
        return send(res, { schedules });
      }
      if (req.method !== 'POST') fail(405, '请求方法无效');
      const room = newRoom(input);
      room.schedule = {
        startsAt: scheduledTime(input.startsAt),
        status: 'scheduled',
        owner: user.id,
        hostIdentity: randomUUID(),
        saved: [],
      };
      store.write(room);
      return send(res, { schedule: summary(room, user) }, 201);
    }
    const room = store.read(id);
    if (!room.schedule) fail(404, '找不到预约');
    const user = accounts.lookup(req);
    const owner = !!user && user.id === room.schedule.owner;
    const invited = equalSecret(
      room.invite,
      url.searchParams.get('invite') || input.invite
    );
    const saved = !!user && room.schedule.saved.includes(user.id);
    if (!action && req.method === 'GET') {
      if (!owner && !invited && !saved) fail(403, '需要有效的邀请链接');
      return send(res, { schedule: summary(room, user) });
    }
    if (!action || req.method !== 'POST') fail(405, '请求方法无效');
    if (!user) fail(401, '请先登录账号');
    if ((action === 'start' || action === 'cancel') && !owner)
      fail(403, '仅预约主持人可操作');
    if (!owner && !invited && !saved) fail(403, '需要有效的邀请链接');
    if (action === 'cancel' && room.schedule.status === 'cancelled')
      return send(res, { schedule: summary(room, user) });
    if (room.ended)
      fail(
        410,
        room.schedule.status === 'cancelled' ? '预约已取消' : '会议已结束'
      );
    if (action === 'cancel') {
      if (room.schedule.status !== 'scheduled')
        fail(409, '会议已开始，请在会议内结束会议');
      store.change(id, (r) => {
        r.ended = true;
        r.schedule.status = 'cancelled';
      });
    } else if (action === 'save') {
      if (!saved && !owner)
        store.change(id, (r) => r.schedule.saved.push(user.id));
    } else if (action === 'start') {
      const host = hostRecord(req, user, room);
      const result = await credentials(room, host);
      // Minting the media token can yield to cancellation or another start.
      store.change(id, (r) => {
        if (r.ended) fail(410, '预约已取消或会议已结束');
        r.members[host.key] = host.value;
        r.schedule.status = 'started';
      });
      return send(res, result);
    } else if (action === 'join') {
      return send(
        res,
        await joinRoom(room, user, { ...input, invite: room.invite })
      );
    }
    return send(res, { schedule: summary(store.read(id), user) });
  };
}
