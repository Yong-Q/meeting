// Run against a dedicated test deployment. The run creates one account per peer.
import { createHash, randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'

const base = new URL(process.env.MEETING_TEST_URL || 'http://127.0.0.1:19483')
const size = Number(process.env.PEERS || 50)
assert.ok(Number.isInteger(size) && size >= 2 && size <= 100)
const prefix = randomBytes(5).toString('hex')
const users = Array.from({ length: size }, (_, index) => ({
  username: 'qa_' + prefix + '_' + index,
  password: randomBytes(20).toString('base64url'),
  displayName: '测试成员' + (index + 1),
  cookie: '', roomToken: '',
}))
const summary = { participants: size, stages: [] }
async function api(path, user, method = 'GET', payload, expected = 200) {
  const headers = { 'Content-Type': 'application/json' }
  if (user.cookie) headers.Cookie = user.cookie
  if (user.roomToken) headers.Authorization = 'Bearer ' + user.roomToken
  const response = await fetch(new URL(path, base), {
    method, headers, body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(90000),
  })
  const data = await response.json()
  if (response.status !== expected) throw Error(path + ' HTTP ' + response.status)
  const cookie = response.headers.getSetCookie()[0]
  if (cookie) user.cookie = cookie.split(';')[0]
  return data
}
async function stage(name, actors, action) {
  const started = performance.now()
  const elapsed = [], errors = {}
  await Promise.all(actors.map(async (user, index) => {
    const begin = performance.now()
    try { await action(user, index) }
    catch (e) { errors[e.message] = (errors[e.message] || 0) + 1 }
    elapsed.push(performance.now() - begin)
  }))
  elapsed.sort((a,b) => a-b)
  const quantile = q => Math.round(elapsed[Math.ceil(elapsed.length*q)-1])
  const result = { name, requests:actors.length, failures:Object.values(errors).reduce((a,b)=>a+b,0),
    elapsed_ms:Math.round(performance.now()-started), p50_ms:quantile(0.5), p95_ms:quantile(0.95), max_ms:quantile(1), errors }
  summary.stages.push(result)
  if (result.failures) throw Error(name + ' failed')
}
async function run() {
  await stage('register',users, u => api('/api/auth/register',u,'POST',{ username:u.username,password:u.password,displayName:u.displayName },201))
  await stage('logout',users, u => api('/api/auth/logout',u,'POST',{}))
  await stage('login',users, u => api('/api/auth/login',u,'POST',{ username:u.username,password:u.password }))
  await stage('me',users, async u => assert.equal((await api('/api/auth/me',u)).user.username,u.username))
  const host = users[0]
  const room = await api('/api/rooms',host,'POST',{ title:size+' 人接口压测',createKey:process.env.CREATE_ROOM_KEY },201)
  host.roomToken = room.sessionToken
  const path = '/api/rooms/' + room.roomId
  await stage('join',users.slice(1), async u => {
    u.roomToken = (await api(path+'/join',u,'POST',{invite:room.invite})).sessionToken
    assert.ok(u.roomToken)
  })
  await stage('chat',users, u => api(path+'/chat',u,'POST',{text:u.displayName},201))
  await stage('read-state',users, async u => {
    const state = await api(path+'/state',u)
    assert.equal(new Set(state.chat.map(x=>x.text)).size,size)
  })
  await stage('raise-hand',users,u=>api(path+'/hand',u,'POST',{raised:true}))
  await stage('ask-question',users,u=>api(path+'/questions',u,'POST',{text:u.displayName},201))
  const current=await api(path+'/state',host)
  assert.equal(current.hands.length,size)
  assert.equal(current.questions.length,size)
  if (process.env.BENCH_FILES === '1') {
    const files=users.map(()=>randomBytes(1024*1024))
    const ids=[]
    await stage('upload-1-MiB',users,async (u,i)=>{
      const res=await fetch(new URL(path+'/files?name=sample-'+i+'.bin',base),{
        method:'POST',headers:{Cookie:u.cookie,Authorization:'Bearer '+u.roomToken,'Content-Type':'application/octet-stream'},
        body:files[i],signal:AbortSignal.timeout(90000)
      })
      assert.equal(res.status,201)
      const item=await res.json()
      assert.equal(item.size,files[i].length)
      ids[i]=item.id
    })
    await stage('download-peer-1-MiB',users,async (u,i)=>{
      const other=(i+1)%size
      const res=await fetch(new URL(path+'/files/'+ids[other],base),{
        headers:{Cookie:u.cookie,Authorization:'Bearer '+u.roomToken},signal:AbortSignal.timeout(90000)
      })
      assert.equal(res.status,200)
      const digest=b=>createHash('sha256').update(b).digest('hex')
      assert.equal(digest(Buffer.from(await res.arrayBuffer())),digest(files[other]))
    })
  }
  await api(path+'/end',host,'POST',{})
  await stage('logout-after-room',users,u=>api('/api/auth/logout',u,'POST',{}))
}
try { await run() } catch(e) { summary.error=e.message;process.exitCode=1 }
console.log(JSON.stringify(summary,null,2))
