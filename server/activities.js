import { randomUUID } from 'node:crypto';
import { mkdir, open, unlink } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';

const fileLimit = 50 * 1024 ** 2;
const roomLimit = 500 * 1024 ** 2;
function reject(status, message) {
  throw Object.assign(new Error(message), { status });
}
function text(value, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    reject(400, '请输入有效文字');
  return value.trim();
}

export function updateHand(room, user, input) {
  const target = input.identity ?? user.identity;
  if (typeof input.raised !== 'boolean') reject(400, '举手状态无效');
  if (target !== user.identity && (user.role !== 'host' || input.raised))
    reject(403, '只能替自己举手，主持人可以放下成员的手');
  const hands = room.hands ??= [];
  const index = hands.findIndex(h => h.identity === target);
  if (input.raised && index < 0)
    hands.push({ identity: target, name: user.name, createdAt: new Date().toISOString() });
  if (!input.raised && index >= 0) hands.splice(index, 1);
  return { raised: input.raised };
}

export function ask(room, user, input) {
  const item = { id: randomUUID(), text: text(input.text, 2000), name: user.name, createdAt: new Date().toISOString() };
  (room.questions ??= []).push(item);
  return item;
}

export function answer(room, user, id, input) {
  if (user.role !== 'host') reject(403, '由主持人回复问题');
  const item = room.questions?.find(q => q.id === id);
  if (!item) reject(404, '找不到该问题');
  item.answer = text(input.text, 4000);
  item.answeredBy = user.name;
  return item;
}

export class Attachments {
  reservations = new Map();
  constructor(store) { this.store = store; }

  async upload(req, id, name, user, recheck) {
    if (!/^application\/octet-stream\b/i.test(req.headers['content-type'] || ''))
      reject(415, '请上传二进制文件');
    name = text(name, 180);
    if (/[\\/\u0000-\u001f\u007f]/u.test(name) || ['.', '..'].includes(name))
      reject(400, '文件名含非法字符');
    const length = req.headers['content-length'] === undefined ? null : Number(req.headers['content-length']);
    if (length !== null && (!Number.isSafeInteger(length) || length < 0 || length > fileLimit))
      reject(413, '单个文件上限为 50 MiB');
    const room = this.store.read(id);
    const used = (room.files ?? []).reduce((sum, f) => sum + f.size, 0);
    const pending = this.reservations.get(id) || 0;
    const reserve = length ?? fileLimit;
    if (used + pending + reserve > roomLimit) reject(413, '本场会议的共享文件已达 500 MiB');
    this.reservations.set(id, pending + reserve);
    const item = { id: randomUUID(), name, size: 0, author: user.name, createdAt: new Date().toISOString() };
    const dir = path.join(this.store.dir, 'attachments', id);
    const target = path.join(dir, item.id);
    let created = false, committed = false;
    try {
      await mkdir(dir, {recursive:true, mode:0o700});
      const file = await open(target, 'wx', 0o600);
      created = true;
      const limit = new Transform({
        transform(chunk, encoding, done) {
          item.size += chunk.length;
          if (item.size > reserve) done(Object.assign(Error('超过允许的文件大小'), {status:413}));
          else done(null, chunk);
        }
      });
      // Metadata is published only after all bytes are written; downloads require a matching record.
      await pipeline(req, limit, file.createWriteStream());
      recheck();
      this.store.change(id, current => { (current.files ??= []).push(item) });
      committed = true;
      return item;
    } finally {
      const remaining = this.reservations.get(id) - reserve;
      if (remaining) this.reservations.set(id, remaining);
      else this.reservations.delete(id);
      if (created && !committed) await unlink(target);
    }
  }

  async download(room, id, res) {
    const item = room.files?.find(f => f.id === id);
    if (!item) reject(404, '会议中没有该文件');
    const handle = await open(path.join(this.store.dir, 'attachments', room.id, item.id), 'r');
    const encoded = encodeURIComponent(item.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16));
    res.writeHead(200, {
      'Content-Type':'application/octet-stream', 'Content-Length':item.size,
      'Content-Disposition':"attachment; filename=\"meeting-file\"; filename*=UTF-8''" + encoded,
      'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff',
    });
    await pipeline(handle.createReadStream(), res);
  }
}
