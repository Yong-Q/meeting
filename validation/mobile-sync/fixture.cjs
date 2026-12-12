const {spawn, execFileSync} = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const tls = require('node:tls')
const net = require('node:net')
const {randomBytes} = require('node:crypto')
const {once} = require('node:events')
const {setTimeout:delay} = require('node:timers/promises')

const root=path.resolve(__dirname,'../..'), temp=fs.mkdtempSync(path.join(__dirname,'.live-'))
const children=[], bridges=[]
const prefix=Number(process.env.TEST_BASE_PORT||25180)
const host='127.0.0.1'
const p=n=>prefix+n
let finished=false
async function cleanup() {
  if(finished) return
  finished=true
  for(const bridge of bridges) bridge.close()
  for(const child of children) if(child.exitCode===null) child.kill('SIGTERM')
  await Promise.race([Promise.all(children.map(child=>child.exitCode!==null?null:once(child,'exit'))),delay(4000)])
  for(const child of children) if(child.exitCode===null && !child.signalCode) child.kill('SIGKILL')
  if(path.dirname(temp)===__dirname && path.basename(temp).startsWith('.live-')) fs.rmSync(temp,{recursive:true,force:true})
}
process.on('SIGTERM',()=>cleanup().then(()=>process.exit()))
process.on('SIGINT',()=>cleanup().then(()=>process.exit()))
function run(command,args,options={}) {
  const child=spawn(command,args,{cwd:root,stdio:['ignore','ignore','inherit'],...options})
  children.push(child)
  return child
}
async function main(){
  const openssl=(...args)=>execFileSync('openssl',args,{cwd:temp,stdio:'ignore'})
  fs.writeFileSync(path.join(temp,'openssl.cnf'),'[req]\ndistinguished_name=dn\n[dn]\n')
  openssl('req','-config','openssl.cnf','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=Tongxi ephemeral test CA','-keyout','ca.key','-out','ca.crt','-addext','basicConstraints=critical,CA:TRUE','-addext','keyUsage=critical,keyCertSign,cRLSign')
  openssl('req','-config','openssl.cnf','-new','-newkey','rsa:2048','-nodes','-subj','/CN=localhost','-keyout','server.key','-out','server.csr')
  fs.writeFileSync(path.join(temp,'leaf.ext'),'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n')
  openssl('x509','-req','-in','server.csr','-CA','ca.crt','-CAkey','ca.key','-CAcreateserial','-days','1','-extfile','leaf.ext','-out','server.crt')
  openssl('verify','-CAfile','ca.crt','server.crt')
  const key=randomBytes(32).toString('hex')
  const cfg=path.join(temp,'livekit.yaml')
  fs.writeFileSync(cfg,`port: ${p(0)}\nbind_addresses: ["127.0.0.1"]\nrtc:\n  tcp_port: ${p(1)}\n  udp_port: ${p(2)}\n  node_ip: 127.0.0.1\n  enable_loopback_candidate: true\n  use_external_ip: false\nkeys:\n  mobiletest: ${key}\nlogging:\n  level: warn\n`,{mode:0o600})
  run(path.resolve(process.env.LIVEKIT_BIN),['--config',cfg])
  run(process.execPath,['server/start.js'],{env:{...process.env,HOST:host,PORT:String(p(3)),LIVEKIT_API_KEY:'mobiletest',LIVEKIT_API_SECRET:key,LIVEKIT_API_URL:'http://'+host+':'+p(0),LIVEKIT_URL:'wss://localhost:'+p(5),DATA_DIR:path.join(temp,'data'),CREATE_ROOM_KEY:'',WEB_DIST:path.join(root,'web/dist')}})
  const options={cert:fs.readFileSync(path.join(temp,'server.crt')),key:fs.readFileSync(path.join(temp,'server.key'))}
  for(const [edge,backend] of [[4,3],[5,0]]){
    const bridge=tls.createServer(options,client=>{
      const peer=net.connect(p(backend),host)
      client.pipe(peer).pipe(client)
      peer.on('error',()=>client.destroy())
      client.on('error',()=>peer.destroy())
      client.on('close',()=>peer.destroy())
      peer.on('close',()=>client.destroy())
    })
    bridges.push(bridge)
    bridge.listen(p(edge),host)
    await once(bridge,'listening')
  }
  let up=false
  for(let i=0;i<60;i++){
    try{up=(await fetch('http://'+host+':'+p(3)+'/api/health')).ok}catch{}
    if(up)break
    await delay(200)
  }
  if(!up)throw Error('test service not ready')
  console.log(JSON.stringify({url:'https://localhost:'+p(4),temp}))
  await delay(Number(process.env.FIXTURE_SECONDS||600)*1000)
}
main().catch(e=>{console.error(e.message);process.exitCode=1}).finally(cleanup)
