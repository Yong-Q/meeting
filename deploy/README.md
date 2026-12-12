# 部署会议服务

一套 Linux 服务供 Windows 客户端和手机共用。会议数据保存在 Docker 命名卷 `meeting_meeting-data`，每场会议使用单个 LiveKit 节点转发媒体。应用没有会议时长定时器。预留专用主机和独立压测机，按后文实测决定可用人数与带宽。

## 准备服务器

需要 Linux x86-64 或 ARM64、Docker Engine、Compose v2 或更新版本、Python 3 和 OpenSSL 1.1.1 或更新版本，部署者须有使用 Docker 的权限。以下命令均在项目的 `deploy/` 下执行。服务使用 Linux 主机网络。选一台持续开机、有固定地址的主机。

| 入口 | 协议 | 用途 |
| --- | --- | --- |
| 443 | TCP | 网页、API、WebSocket 信令、TURN/TLS 共用同一入口，HAProxy 依据 TLS 域名分流 |
| 7882 | UDP | WebRTC 首选直连媒体 |
| 7881 | TCP | WebRTC TCP 回退 |
| 35000–35999 | UDP | TURN 到本机 SFU 的中继端口。允许本机 SFU 和 NAT 回流访问该范围；单机公网直绑部署无需向所有客户端开放整个范围 |
| 7880、8090、18081、5349 | TCP | 服务之间通信，防火墙限制为仅本机可达 |

**仅局域网使用**时，在路由器或内网 DNS 上把应用域名及两个子域名指向服务器固定内网 IP，例如 `meet.office.test`、`rtc.meet.office.test`、`turn.meet.office.test` 都指向 `192.168.10.20`。确保手机使用同一套 DNS，Wi-Fi 允许设备访问该主机。设置 `--node-ip 192.168.10.20`。服务器使用自带的 JS、CSS、信令及中继，运行阶段无需互联网。可从企业证书系统取得证书，或用下面的命令签发内网证书。脚本会提示设置 CA 私钥密码和输入该密码。

```bash
./lan-certificate.sh meet.office.test lan-certs
python3 configure.py --domain meet.office.test --node-ip 192.168.10.20 \
  --cert lan-certs/server.crt --key lan-certs/server.key
```

把 `lan-certs/ca.crt` 安装到所有参会设备的受信任根证书区。iOS 安装描述文件后，在“设置 → 通用 → 关于本机 → 证书信任设置”启用完全信任。Windows 可由组织策略分发根证书。Android 请用实际目标浏览器验证其用户 CA 支持。颁发给终端的是 CA 公钥证书，请离线保管 CA 私钥。

**公网使用**时，申请同时覆盖三个实际 DNS 名称的受信任证书，配置三个 A 记录，填写服务器的可达公网 IPv4。以下示例域名、IP、证书路径均需替换。

```bash
python3 configure.py --domain meet.example.org --node-ip 203.0.113.20 \
  --cert /path/to/fullchain.pem --key /path/to/privkey.pem
```

优先选公网 IP 直接绑定网卡的主机。若公网 IP 映射到内网主机，按表设置等端口转发，允许 SFU 与自身公布的公网媒体/中继地址之间双向 UDP 回流。没有 NAT 回流的网络应把媒体服务部署到直接可达的地址。内外网共用服务时，用实际 Wi-Fi 与移动网络各测一端。严格网络只允许外发 TCP 443 时，客户端可通过 TURN/TLS 建立中继。代理与负载均衡器必须支持原始 TURN/TLS 流量与持续 WebSocket 连接。默认配置只公布 IPv4，DNS 仅发布可用的地址。

## 启动、离线迁移与维护

```bash
docker compose up -d --build
docker compose ps
docker compose logs --tail 50 app media edge
curl -fsS "https://$(sed -n 's/^APP_DOMAIN=//p' .env)/api/health"
```

内网测试机尚未导入 CA 时，可在 `curl` 命令中加入 `--cacert lan-certs/ca.crt`。Windows 客户端填写 `https://应用域名`。主持人从服务器的 `.env` 取得 `CREATE_ROOM_KEY`，在发起会议的“创建密钥”处填写后建会，发链接给其他人。成员打开邀请链接，登录或注册个人账号后入会。主持人按场签发 AI 凭据。[AI 接口及本地模型示例](../server/API.md)

首次构建和拉取镜像需要联网。完全断网的场地可先在同 CPU 架构的联网 Linux 机构建、下载镜像，指定一个全新的归档文件名。

```bash
docker compose build app
docker compose pull media edge
docker image save -o meeting-images.tar local/meeting-app:1.2 livekit/livekit-server:v1.14.0 haproxy:3.2-alpine
```

把归档和 `deploy/` 模板拷到内网机器，按上节配置该内网自己的域名、证书和口令。运行以下命令。

```bash
docker image load -i meeting-images.tar
docker compose up -d --no-build --pull never
```

备份命名卷、`instance/` 和 `.env`，限制备份读取权限。恢复时使用一致的数据卷和对应的密钥文件。证书更新时，用同样三个域名的新链与匹配私钥生成权限为 600 的新 PEM 文件，经 `openssl verify` 确认证书后原子替换 `instance/tls/bundle.pem`，再执行 `docker compose restart edge`。维护窗口内重启边缘代理可能触发客户端重连。单实例部署只运行一个应用进程写入数据卷。

## 50 人验证

**SFU 单独压测。** 在专用压测机安装 `lk` 3.0.1，从服务器安全取得 LiveKit 测试凭据，将它们导出为 `LIVEKIT_API_KEY` 和 `LIVEKIT_API_SECRET`，设置 `LIVEKIT_URL=wss://rtc.你的应用域名`。运行 `./load-sfu.sh`。长时间运行可用 `DURATION=2h ./load-sfu.sh`。命令创建随机命名的测试房间和 50 个同时发布音视频的身份、50 个订阅身份，每个订阅端按 3×3 版面接收媒体。[LiveKit 官方压测说明](https://docs.livekit.io/transport/self-hosting/benchmark/)

**完整客户端两小时测量。** 在五台带 Chromium、Node.js 20+ 的压测机上运行同一份 `bench/`。确保 Chromium 和操作系统均信任服务器证书。先由主持人创建独立测试会议，复制邀请链接。每台压测机均执行以下命令，使用相同的 `START_AT`，设置为钟表同步后的未来 UTC 时间，通常提前五分钟启动。单台机器模拟十名用户；每人使用正常入会页面、模拟摄像头和麦克风，同时收发媒体。资源足够时也可单机 `PEERS=50`。

```bash
cd bench
npm ci
export CHROME_PATH=/usr/bin/chromium
read -rs -p '本场邀请链接：' MEETING_INVITE; echo
export MEETING_INVITE
# 仅在隔离的测试服务上自动注册本轮测试账号。
export BENCH_REGISTER=1
export START_AT='替换为实际 UTC 时间，例如 2027-01-01T08:30:00Z'
PEERS=10 TOTAL=50 DURATION=7200 WARMUP=360 npm start --silent > "media-$(date -u +%Y%m%dT%H%M%SZ).jsonl"
```

使用已有测试账号时，设置 BENCH_ACCOUNTS_FILE 指向仅本用户可读的 JSON 文件。文件是 username 和 password 对象的数组，每台压测机应使用不同账号。各机预热须在约定时刻之前完成。每端须有正在发送的音视频、至少 49 路已收到数据的远端音频、至少一路已解码的远端视频。桌面一页显示六个画面。成功预热后，每 15 秒采集接收/发送字节、RTP 收包与丢包、页面在线状态和断线计数。发生停滞、掉线或轨道不足，脚本返回非零。强制检查中继链路时加入 `RELAY_ONLY=1`。同一轮保留所有负载机结果。另在服务器采集负载，Linux 的 NET I/O 以网卡计数器为准，主机网络容器的 NET I/O 可能为空。

```bash
# 另开终端，替换实际承载媒体的网卡
iface=eth0
while true; do
  date -Is
  docker stats --no-stream --format '{{.Name}} {{.CPUPerc}} {{.MemUsage}}'
  cat "/sys/class/net/$iface/statistics/rx_bytes" "/sys/class/net/$iface/statistics/tx_bytes"
  sleep 15
done
```

**设备与网络验收。** 用 Windows 安装包和至少一台真实手机加入。确认双向通话、屏幕共享、主讲人切换、聊天、退出重入和主持人结束会议。分别测试断开互联网但保留内网、手机切换到 4G/5G，以及受限网络通过 443 中继。最终人数和时长应以目标服务器实测记录为准。

## 已执行的验证

| 环境 | 结果 |
| --- | --- |
| 本机原生 SFU 1.14.0，官方 CLI 3.0.1，同主机回环 | 50 名双轨发布者、50 名独立订阅者入会后保持 60 秒。每名订阅者选 9 路音频及 9 路视频，共 900 条订阅轨道，报告总订阅速率 239.3 Mbps、丢包 0、错误 0 |
| 本机真实 Chromium 进程、模拟设备 | 三个浏览器身份同时发布，并各接收另外两人的音频和视频。15 秒测量期间收到/发送字节均增长、零丢包、零断线 |
| 原生 HAProxy 3.2.0 与 SFU 1.14.0 | 使用生成配置、受信任的测试证书及替代端口完成 HTTPS 页面与健康检查、WSS 建会握手，以及经 TLS + PROXY v2 的授权 TURN 分配。WSS 应答实际公布 443/TCP |
| 强制 TURN/TLS 的 Chromium 双端 | 两个独立浏览器身份同时发出和收到音视频，选中 relay 候选对，15 秒采样丢包与断线均为 0。此回环用例使用测试证书和非特权端口，浏览器测试忽略证书错误；证书信任另以 HTTPS/WSS 客户端验证 |
| Docker 配置 | 生成配置通过 Compose 语法解析；当前账户无 Docker daemon 访问权，容器化整栈仍需在目标主机启动确认 |

[SFU 媒体原始记录](validation/local-load.log) · [浏览器采样](validation/browser-smoke.log) · [TLS 和中继检查](validation/edge-check-2.log) · [双端中继采样](validation/browser-relay.log) · [LiveKit 部署参考](https://docs.livekit.io/transport/self-hosting/deployment/)

本机没有执行 50 台真实设备、两小时持续会议或公网跨运营商验证。本机 SFU 启动时提示 UDP 接收缓冲区偏小，目标部署应结合负载、丢包和吞吐决定主机配置。

## 从首版升级到账号版

在同一台机器上解压 1.2 服务端发行包。先备份原服务的命名卷、证书配置目录和环境文件。在新的 deploy 目录放入原有的 .env 和 instance 目录，保留原来的卷名、域名及密钥。安排更新时段，在该目录执行以下命令。

```bash
docker compose up -d --build app
docker compose ps app
```

Compose 项目沿用 meeting 名称。应用会使用现有数据卷，并在卷内保存新的账号数据。升级后刷新手机网页或重新打开 Windows 客户端，即可注册个人账号。主持人创建口令仍然由管理员单独分发。
