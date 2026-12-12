import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  existsSync,
} from 'node:fs';

export class Invitations {
  constructor(store) {
    this.store = store;
    this.root = path.join(store.dir, 'invitations');
  }
  send(room, recipient, from) {
    const dir = path.join(this.root, recipient.id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, room.id + '.json');
    if (existsSync(file)) return;
    const temp = file + '.' + randomUUID() + '.tmp';
    writeFileSync(
      temp,
      JSON.stringify({ from, createdAt: new Date().toISOString() }),
      { mode: 0o600, flush: true }
    );
    renameSync(temp, file);
  }
  list(user) {
    const dir = path.join(this.root, user.id);
    if (!existsSync(dir)) return [];
    const rows = [];
    for (const filename of readdirSync(dir)) {
      if (!/^[a-f0-9]{24}\.json$/.test(filename)) continue;
      const id = filename.slice(0, -5);
      let room;
      try {
        room = this.store.read(id);
      } catch (error) {
        if (error.status === 404) continue;
        throw error;
      }
      const { from, createdAt } = JSON.parse(
        readFileSync(path.join(dir, filename), 'utf8')
      );
      const schedule = room.schedule;
      const status =
        schedule?.status === 'cancelled'
          ? 'cancelled'
          : room.ended
            ? 'ended'
            : (schedule?.status ?? 'started');
      rows.push({
        id,
        title: room.title,
        startsAt: schedule?.startsAt ?? null,
        status,
        kind: schedule ? 'schedule' : 'room',
        invite: room.invite,
        from,
        createdAt,
      });
    }
    return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
}
