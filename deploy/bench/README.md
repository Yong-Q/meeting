# 已登录用户的浏览器音视频压力测试

仅对隔离测试服务及独立测试会议执行。每个浏览器上下文使用不同账号，进入同一个房间，同时打开模拟摄像头和麦克风。默认五台负载机各运行十个上下文。客户端每 15 秒采集一次连接状态、上下行音频字节、编码和解码帧数、RTP 丢包和停滞。JSONL 首行是正式测量的起点，可用尾行减首行计算测量期间指标。

在每台负载机预先安装 Chromium 和 Node.js 20+，运行 npm ci，再设置 CHROME_PATH、MEETING_INVITE 和 START_AT（同一未来 UTC 时间）。使用设备信任证书的 HTTPS 地址。测试用浏览器通过接口登录，随后走正常会议页面入会。生产账号不参与测试。

* 手头已有测试账号时，在每台机器指定不同的 BENCH_ACCOUNTS_FILE 文件。文件格式为 JSON 数组，每项含 username 和 password，长度至少为本机的 PEERS 值。仅允许测试操作者读取文件。
* 在可丢弃的测试数据库上，设置 BENCH_REGISTER=1，由运行器注册随机账号。随机口令只在进程内使用。运行结束后，由部署者按测试环境的数据保留要求处理数据库。

```bash
export BENCH_REGISTER=1
export MEETING_INVITE='https://meet.example.test/?room=填入房间ID&invite=填入邀请码'
export CHROME_PATH=/usr/bin/chromium
export START_AT='替换为各机器相同的未来 UTC 时间'
PEERS=10 TOTAL=50 DURATION=7200 node run.cjs > measurement.jsonl
```

PEERS 是本机身份数，TOTAL 是全房间压测身份数。默认每个身份在预热阶段须收到其他 TOTAL−1 位发布者的音频和至少一路视频，音频字节及视频编码、解码帧数在每个采样周期都要增加。RELAY_ONLY=1 可测强制 TURN 中继。每次使用新的输出文件保留原始证据。测试摄像头和麦克风来自 Chromium 的模拟设备，客户端画面通过真实 WebRTC 编解码。独立负载机部署时按服务端、负载机和网络分别记录资源使用。

使用一次性测试证书时，可将证书加入 Node 进程的 NODE_EXTRA_CA_CERTS，设置 BENCH_CERT_SPKI 为证书公钥 SHA-256 的 base64 值，Chromium 仅额外信任该测试公钥。多个测试进程共用文件系统时，亦可设置 BENCH_START_FILE 代替 START_AT：在新目录内启动每个进程，等待所有 stderr 出现 READY 后，以原子重命名写入含未来 UTC 起跑时间的文件。

收齐所有进程的 JSONL 文件后，可以运行 `node summarize.cjs worker-*.jsonl`，汇总共同测量时间、发送及接收速率、丢包、断线、画面停滞和每端实际轨道数。decodedFramesPerSecondAllTracksPerClient 是每位用户所有订阅视频的解码帧率之和。

## SDK 双向对照

ring.py 使用 Python 3.10+ 和 livekit==1.3.0。所有人都发布一个 320×180、10 帧/秒的摄像头和一个 48 kHz 单声道音频源。按身份编号组成环，每人订阅上一个人的音视频。这种布局便于逐端验证收发链路。浏览器的六宫格和全员音频负载由 run.cjs 单独测量。

在独立测试实例中设置 LIVEKIT_URL、LIVEKIT_API_KEY、LIVEKIT_API_SECRET 和唯一 BENCH_ROOM。创建一个全新的共享 BENCH_BARRIER 目录，启动五个进程，分别设置 OFFSET=0、10、20、30、40，每个进程设置 PEERS=10、TOTAL=50、DURATION=90。等 ready-* 文件凑齐五个后，将数秒后的 Unix 时间戳原子写入 BENCH_BARRIER/start。每个进程输出每个身份的房间人数、来源身份、音视频收发帧数、RTP 字节、收包、丢包和掉线计数。SDK 对照通过媒体服务器令牌入会，账号和页面由浏览器测试覆盖。

默认画廊测量按显示名安排下一个摄像头观众。每个客户端通过界面翻到包含该用户的分页，在全员都有观众后开始计时，可检验每个摄像头是否持续编码。测试用户应具有唯一显示名。设置 BENCH_VIEW=first 可复现大家都停留在第一页时的订阅情况；部分无人观看的摄像头可能因 dynacast 暂停编码，并触发逐端停滞判据。
