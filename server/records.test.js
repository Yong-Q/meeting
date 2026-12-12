import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createService} from './service.js';

test('independent devices share only their authorized meeting records and files after a restart', async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'tongxi-device-data-'));
  const media={url:'wss://test.invalid',token:async()=>'test-media',end:async()=>{},remove:async()=>{}};
  let service,base;
  async function start(){
    service=createService({dataDir:dir,webDist:dir,media});
    await new Promise(y=>service.listen(0,'127.0.0.1',y));
    base='http://127.0.0.1:'+service.address().port;
  }
  async function stop(){await new Promise(y=>service.close(y));}
  t.after(async()=>{await stop();await rm(dir,{recursive:true});});
  await start();
  async function api(route,device,data,options={}) {
    return fetch(base+route,{method:data===undefined?'GET':'POST',headers:{
      cookie:device.cookie||'',authorization:'Bearer '+(device.roomToken||''),
      'content-type':options.file?'application/octet-stream':'application/json'
    },body:options.file?data:JSON.stringify(data)});
  }
  const auth={username:'shared-name',password:'a long passphrase',displayName:'陈老师'};
  async function sign(action,credentials) {
    const result=await api('/api/auth/'+action,{},credentials);
    assert.ok(result.ok);
    return {cookie:result.headers.getSetCookie()[0].split(';')[0]};
  }
  const desktop=await sign('register',auth), ios=await sign('login',auth), android=await sign('login',auth);
  const other=await sign('register',{...auth,username:'unrelated'});
  assert.notEqual(ios.cookie,android.cookie);
  const room=await (await api('/api/rooms',desktop,{title:'跨设备例会'})).json();
  desktop.roomToken=room.sessionToken;
  const r='/api/rooms/'+room.roomId,h='/api/records/'+room.roomId;
  assert.equal((await api(r+'/notes',desktop,{text:'会议决定'})).status,201);
  const bytes=Buffer.from([250,0,42,189]);
  const file=await (await api(r+'/files?name=minutes.bin',desktop,bytes,{file:true})).json();
  const handoff=await (await api(h+'/enter',android,{})).json();
  assert.equal(handoff.role,'host');
  assert.equal(handoff.roomId,room.roomId);
  assert.notEqual(handoff.identity,room.identity);
  android.roomToken=handoff.sessionToken;
  assert.equal((await api(r+'/chat',android,{text:'手机已加入'})).status,201);
  assert.equal((await api(r+'/end',desktop,{})).status,200);
  await stop();await start();
  for(const device of [desktop,ios,android]){
    const list=await (await api('/api/records',device)).json();
    assert.equal(list.records[0].id,room.roomId);
    const records=await (await api(h,device)).json();
    assert.equal(records.chat[0].text,'手机已加入');assert.equal(records.notes[0].text,'会议决定');
    assert.ok(records.ended);assert.equal(records.role,'host');
    assert.deepEqual(Buffer.from(await (await api(h+'/files/'+file.id,device)).arrayBuffer()),bytes);
  }
  assert.deepEqual((await (await api('/api/records',other)).json()).records,[]);
  assert.equal((await api(h,other)).status,403);assert.equal((await api(h+'/files/'+file.id,other)).status,403);
  assert.equal((await api(h+'/enter',ios,{})).status,410);
  assert.equal((await api('/api/records',{})).status,401);
});
