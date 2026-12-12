const tls = require('node:tls'), net = require('node:net'), fs = require('node:fs');
const opts = {cert:fs.readFileSync(process.env.MEETING_TEST_CERT),key:fs.readFileSync(process.env.MEETING_TEST_KEY)};
for (const [outside,inside] of [[24884,24883],[24885,24880]]) {
  tls.createServer(opts,client=>{
    const peer=net.connect(inside,'127.0.0.1');
    client.pipe(peer).pipe(client);
    peer.on('error',()=>client.destroy());
    client.on('error',()=>peer.destroy());
    client.on('close',()=>peer.destroy());
    peer.on('close',()=>client.destroy());
  }).listen(outside,'127.0.0.1')
}
