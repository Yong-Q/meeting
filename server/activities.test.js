import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createService } from './service.js';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('member file transfer, ordered hands and moderated Q&A', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(),'tongxi-activities-'));
  const media = { url:'wss://local.invalid', token:async ()=>'test-only', remove:async ()=>{}, end:async ()=>{} };
  const app = createService({dataDir:dir,webDist:dir,media});
  await new Promise(resolve => app.listen(0,'127.0.0.1',resolve));
  t.after(async () => { await new Promise(resolve=>app.close(resolve)); await rm(dir,{recursive:true}); });
  const base = 'http://127.0.0.1:'+app.address().port;
  async function call(route, ctx, payload, binary=false) {
    return fetch(base+route, {
      method:payload===undefined?'GET':'POST',
      headers:{'Content-Type':binary?'application/octet-stream':'application/json',
        Cookie:ctx?.cookie || '',Authorization:'Bearer '+(ctx?.token||'')},
      body:binary?payload:JSON.stringify(payload),
    });
  }
  async function register(username) {
    const result=await call('/api/auth/register',null,{username,password:'activity test password'});
    assert.equal(result.status,201);
    return {cookie:result.headers.getSetCookie()[0].split(';')[0]};
  }
  const host=await register('room-host'), guest=await register('room-guest');
  const room=await (await call('/api/rooms',host,{title:'组会'})).json();
  host.token=room.sessionToken;
  const p='/api/rooms/'+room.roomId;
  const joined=await (await call(p+'/join',guest,{invite:room.invite})).json();
  guest.token=joined.sessionToken;
  const bytes=Buffer.from([0,1,255,42]);
  const upload=await call(p+'/files?name='+encodeURIComponent('会议资料.bin'),guest,bytes,true);
  assert.equal(upload.status,201);
  const item=await upload.json();
  assert.equal(item.size,bytes.length);
  const download=await call(p+'/files/'+item.id,host);
  assert.match(download.headers.get('content-disposition'),/^attachment/);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()),bytes);
  assert.equal((await call(p+'/files/'+item.id,{})).status,401);
  for (let i=0;i<2;i++) assert.equal((await call(p+'/hand',guest,{raised:true})).status,200);
  const question=await (await call(p+'/questions',guest,{text:'几点开始？'})).json();
  const answer=p+'/questions/'+question.id+'/answer';
  assert.equal((await call(answer,guest,{text:'我来回复'})).status,403);
  assert.equal((await call(answer,host,{text:'下午三点'})).status,200);
  const state=await (await call(p+'/state',host)).json();
  assert.equal(state.hands.length,1); assert.equal(state.questions[0].answer,'下午三点');
  assert.equal(state.files[0].author,'room-guest');
  await call(p+'/hand',host,{identity:joined.identity,raised:false});
  assert.equal((await (await call(p+'/state',guest)).json()).hands.length,0);
});
