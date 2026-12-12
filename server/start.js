import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoomServiceClient, AccessToken } from 'livekit-server-sdk';
import { createService } from './service.js';

const env = process.env;
for (const key of ['LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET']) {
  if (!env[key]) throw Error('Missing environment variable ' + key);
}
const base = path.dirname(fileURLToPath(import.meta.url));
const client = new RoomServiceClient(
  env.LIVEKIT_API_URL || env.LIVEKIT_URL.replace(/^ws/, 'http'),
  env.LIVEKIT_API_KEY,
  env.LIVEKIT_API_SECRET
);
async function moderate(operation) {
  try {
    await operation();
  } catch (err) {
    if (err.status === 404 || err.code === 'not_found') return;
    throw Object.assign(new Error('媒体服务操作失败，请检查连接后重试'), {
      status: 502,
    });
  }
}
const media = {
  url: env.LIVEKIT_URL,
  async token(room, identity, name, role) {
    const token = new AccessToken(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET, {
      identity,
      name,
      ttl: '2m',
      metadata: JSON.stringify({ role }),
    });
    token.addGrant({
      roomJoin: true,
      room,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });
    return token.toJwt();
  },
  remove: (room, identity) =>
    moderate(() => client.removeParticipant(room, identity)),
  end: (room) => moderate(() => client.deleteRoom(room)),
};
const service = createService({
  media,
  dataDir: env.DATA_DIR || path.join(base, 'data'),
  webDist: env.WEB_DIST || path.join(base, '../web/dist'),
  createKey: env.CREATE_ROOM_KEY,
});
service.listen(Number(env.PORT || 3000), env.HOST || '0.0.0.0', () =>
  console.log('Meeting HTTP service listening on port', service.address().port)
);
