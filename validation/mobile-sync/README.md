# 同账号跨端会后资料验证

桌面浏览器注册新账号，进入同席会议的真实房间，使用会议界面发送聊天、添加笔记并上传「跨设备议程.txt」，然后由主持人结束会议。桌面浏览器退出。随后各读取端使用相同账号在独立会话中登录，经过「我的会议记录 → 已结束 → 查看记录」核对资料。

| 读取端 | 观察结果 |
| --- | --- |
| Linux Chromium 130，Pixel 7 模拟视口 | 聊天和笔记与桌面输入匹配。页面下载保留中文文件名，文件内容逐字节相等。 |
| Linux Chromium 130，iPhone 13 模拟视口 | 新浏览器进程，初始 Cookie 为空。登录后通过相同检查。 |
| Linux WebKit 26.0，iPhone 13 模拟视口 | 使用另一种浏览器引擎独立登录，通过聊天、笔记与实际文件下载检查。 |
| Android 8.0 API 26 x86_64 模拟器，原生 APK 调起 Firefox 140 | 安卓端独立登录并读取相同聊天和笔记。通过界面所示附件链接发起带会话的请求，HTTP 200，文件摘要匹配。[Android 测量记录](../../mobile/android/validation/android-account-sync.json) |

四个读取会话得到相同的 65 字节文件，SHA-256 为 `8893b9833e1f633643b22a7987ccd15d4c1df51cddfff1aa1add015393f40f51`。登录、会议记录及附件均由同一套自建服务器提供。此项覆盖会议结束后的资料读取与文件完整性。桌面端使用 Linux Chromium，尚待 Windows 真机、iPhone 真机和 iOS Safari 验收。这里的结果只用于数据互通。

### 重跑

需要 Node.js 20+、OpenSSL、LiveKit 1.14.0 的 Linux 可执行文件，以及 Chromium。运行器使用项目 deploy/bench 锁定的 Playwright。WebKit 可在 Playwright 支持的系统上使用其 WebKit 与系统依赖。先在项目根目录执行 `npm ci --prefix deploy/bench`、`npm ci --prefix server`、`npm ci --prefix web` 和 `npm run build --prefix web`。

第一终端运行：

```sh
LIVEKIT_BIN=/绝对路径/livekit-server node validation/mobile-sync/fixture.cjs
```

fixture 会仅绑定本机，以一次性 CA 签发服务器证书，使用独立测试数据目录并启动 API 与媒体服务。输出 JSON 包含 url 和 temp。默认使用 25180 至 25185 端口、十分钟后关闭。可用 TEST_BASE_PORT 选择另一段连续端口。

第二终端使用上述 temp 和 url：

```sh
export TEST_FIXTURE_DIR=/填入上方输出的临时目录
export MEETING_TEST_URL=https://localhost:25184
export CHROME_PATH=/绝对路径/chromium
export NODE_PATH="$PWD/deploy/bench/node_modules"
USE_WEBKIT=1 node validation/mobile-sync/check.cjs
```

USE_WEBKIT=1 会走桌面 Chromium、Android 尺寸 Chromium、iPhone 尺寸 WebKit 三个独立浏览器进程。省略 USE_WEBKIT 时，第三个进程使用 iPhone 尺寸 Chromium。WebKit 测试上下文允许本次本机测试证书；Chromium 仅额外信任测试服务器公钥。客户端需要访问生成的服务器地址。运行器仅将临时测试账号写入临时目录，正常关闭及 Ctrl-C 均清理临时材料。Android 模拟器测量由原生 APK 的独立验证流程执行。

公开原始结果见 [Chromium 记录](chromium-run.jsonl) 和 [WebKit 记录](webkit-final.jsonl)。
