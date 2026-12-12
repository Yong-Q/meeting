# 验证记录

浏览器联调使用应用的正常页面、独立的主持人与参会者会话，以及独立运行的 LiveKit 和会议后端。Chromium 使用模拟音视频源，桌面窗口为 1280 像素，移动窗口为 393 像素。测试观察远端视频解码尺寸和播放中的远端音轨。输出保存在 browser-integration.txt。

在测试服务器上重跑可使用以下命令。脚本会新建一个测试房间，在验证后结束该房间。

```bash
npm ci --prefix deploy/bench
export MEETING_TEST_URL=https://meet.example.com
export CHROME_PATH=/usr/bin/chromium
# 设置测试服的 CREATE_ROOM_KEY（若已启用创建口令）。
NODE_PATH="$PWD/deploy/bench/node_modules" node validation/browser-integration.cjs
```

Windows 安装包经 7-Zip 26.06 解包验证，内含 x64 图形程序、七个与 desktop 源文件逐字节一致的运行文件、Electron 运行时和卸载器。证据为构建和静态检验。Windows 安装、系统权限弹窗、原生共享窗口选择器、手机硬件和目标网络仍需真机验收。

媒体服务的本机 60 秒模拟负载记录在 deploy/validation/local-load.log。受信证书下的 HTTPS、WSS、TURN/TLS 443 公告与 TURN 分配结果在 deploy/validation/edge-check-2.log。生产网络与连续两小时运行使用 deploy 下的验收工具单独测试。

另有三会话双向浏览器测试：每个会话发布音视频并收到另两人的音视频。强制中继测试中，两个会话均选择了 relay 候选并收到对方的音视频。采样见 deploy/validation/browser-smoke.log 和 deploy/validation/browser-relay.log。

## 账号版接口压测

在独立测试实例上运行以下命令。每次会创建 50 个测试账号，依次并发测试注册、退出、密码登录、身份读取、加入同一房间、写入聊天和读取会议状态，最后结束测试会议。若配置了建会口令，请为测试环境设置 CREATE_ROOM_KEY。

```bash
MEETING_TEST_URL=https://meet.example.com PEERS=50 node validation/account-load.mjs
```

结果以毫秒报告中位数、第 95 百分位和最大延迟，保留每个阶段的失败数量和错误原因。记录中的账号请求和网页媒体传输由不同测试分别测量。
