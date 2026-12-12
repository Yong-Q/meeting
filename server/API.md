# 会议文字与 AI 接口

主持人在会议的 AI 授权面板创建单场凭据。一次发起请求时，在 Authorization 头中携带 Bearer 和凭据。服务器只持久化凭据的 SHA-256 摘要。主持人可在会议中撤销凭据。结束会议后 AI 接口立即关闭。

接口前缀为 `/api/rooms/{roomId}`，会议 ID 来自邀请链接的 room 参数。接口返回 JSON。写入请求使用 `Content-Type: application/json`。

| 方法与路径   | 权限         | 请求与响应                                                 |
| ------------ | ------------ | ---------------------------------------------------------- |
| GET /chat    | read:chat    | 返回 chat 数组，按时间顺序排列                             |
| GET /notes   | read:notes   | 返回 notes 数组，含已发布的纪要                            |
| POST /drafts | write:drafts | JSON 对象含 text 字符串，最长 16000 字符，201 返回草稿记录 |

聊天和笔记记录含 id、name、text、createdAt（UTC 时间）。草稿初始状态为 pending。主持人发布后，服务端将草稿标记为 approved 并追加到会议笔记。重复批准同一草稿只产生一条笔记。无效凭据返回 401，缺少权限返回 403，会议已结束返回 410。

## 运行纪要生成示例

示例使用支持 Chat Completions 的模型。把环境变量设置为会议与模型的实际地址后，执行以下命令。模型会收到本场全部聊天和笔记，请选择参会者认可的数据处理位置。断网局域网需采用内网模型地址。

```bash
export MEETING_URL='https://meet.example.com'
export MEETING_ROOM='邀请链接中 room 参数的值'
read -rs -p '会议 AI 凭据: ' MEETING_AI_TOKEN; echo
export MEETING_AI_TOKEN
export MODEL_BASE_URL='http://127.0.0.1:11434/v1'
export MODEL_NAME='填写模型服务已加载的模型名'
# 模型服务需要密钥时设置 MODEL_API_KEY
node server/ai-minutes.js
```

示例要求 read:chat、read:notes 和 write:drafts 三项权限。外部集成可分别申请所需权限。一次运行生成一份草稿，提交结果由主持人在会议界面审核。超出模型上下文窗口时，调用方需按议程或时间分段整理。

## 服务与数据

服务器使用单进程部署，每场会议独立保存为 DATA_DIR 下的文件。请将此目录挂载到持久卷，并限制文件系统访问。每次写入用同一文件系统内的原子重命名提交。邀请链接和会议内容随会议数据保存。自部署的 LiveKit 房间令牌有效期为两分钟，已连接用户的会议时长不受此影响。被移出成员的应用会话立即失效，持有有效邀请链接的人仍能以新身份申请入会。

## 账号与密码

桌面客户端与手机网页使用同一套账号。浏览器向会议服务器的同源地址发送 JSON 请求，注册成功即登录。

| 方法和路径 | 请求 | 成功结果 |
| --- | --- | --- |
| POST /api/auth/register | username、password、可选 displayName | 201，返回 user 并设置会话 cookie |
| POST /api/auth/login | username、password | 200，返回 user 并设置会话 cookie |
| GET /api/auth/me | 无 | 200，返回 user；未登录时值为 null |
| POST /api/auth/logout | 空 JSON 对象 | 200，注销当前会话并清除 cookie |
| POST /api/auth/password | currentPassword、newPassword | 200，返回 user，更换本设备会话并撤销其他设备旧会话 |

user 对象含 id、username、displayName。账号为 3–32 位英文字母、数字、下划线或短横线，统一以小写保存。密码为 10–128 个 Unicode 字符。密码摘要使用 scrypt（N=32768，r=8，p=3）和独立的 16 字节随机盐。显示姓名默认取账号名。

新建会议与使用邀请链接加入会议均须登录。参会请求中的 name 可填写本场昵称，缺省时采用账号显示姓名。成员 API 同时验证参会凭据及所属账号的 cookie。旧版房间已有的成员凭据继续有效。AI 凭据按原有的会议权限独立验证。

会话使用 32 字节随机值，服务器持久化其摘要，有效期 30 天。Cookie 使用 Secure、HttpOnly、SameSite=Lax 与 Path=/。局域网请按部署手册配置受信任的 HTTPS 域名。每个 IP 每 10 分钟允许 120 次注册，每个账号每 15 分钟最多 10 次登录验证失败，同一 IP 的失败预算为 300 次。限流返回 HTTP 429，按时间窗口限流时带 Retry-After。服务只接受来自本机回环反代的单一 X-Forwarded-For IP，随附的 HAProxy 会覆盖此字段。

### 管理员重置忘记的密码

使用具有账号数据卷写权限的运维账号，在部署目录执行以下命令，将 example_user 改为实际账号。工具会提示隐藏输入并再次确认。

```bash
docker compose exec app node reset-password.js example_user
```

服务停机时，可在相同部署目录运行 `docker compose run --rm --no-deps app node reset-password.js example_user`。使用原生 Node 部署时，在项目根目录运行 `DATA_DIR=/实际数据目录 node server/reset-password.js example_user`。自动化运维也可以通过标准输入提供一行新密码。

工具将重置记录原子写入 DATA_DIR/password-resets。记录含随机盐与新密码摘要。下次该用户进行认证时，服务采用最新的重置并撤销该账号全部旧登录。重置工具可与运行中的单进程应用共用数据卷。备份和恢复须同时保留 accounts-v1.json、password-resets 和会议记录。

## 预约与邀请

浏览器以本地时间收集预约，再传入带 Z 或时区偏移的 ISO 时间。服务端统一返回 UTC。每场预约使用一个稳定的房间 ID，开始时间用于展示。主持人可以提前或延后开会，会议由主持人结束。

| 方法及路径 | 权限与输入 | 成功返回 |
| --- | --- | --- |
| POST /api/schedules | 已登录，title、startsAt、服务器配置的 createKey | 201，含 schedule |
| GET /api/schedules | 已登录 | schedules 数组，包含本人主持与收藏的预约 |
| GET /api/schedules/{id}?invite=… | 有效邀请链接，或本人已主持、已收藏 | 含 schedule，可在登录前预览 |
| POST /api/schedules/{id}/save | 已登录，invite | 含 schedule，重复收藏幂等 |
| POST /api/schedules/{id}/start | 主持人，空 JSON 对象 | 标准主持人入会凭据 |
| POST /api/schedules/{id}/join | 已登录，invite、可选 name；已收藏时可省略 invite | 标准成员入会凭据 |
| POST /api/schedules/{id}/cancel | 主持人，空 JSON 对象 | 含已取消的 schedule |

schedule 含 id、title、startsAt、status、role、invite。状态为 scheduled（预约中）、started（进行中）、cancelled（已取消）或 ended（已结束）。role 表示当前查看者的 host 或 guest 身份。保存邀请的页面地址为 `/?sid={id}&invite={invite}`。

未开始时入会返回 409，已取消或已结束时返回 410。有管理权限的账号重新登录后，可在“我的预约”中再次开始或进入同一房间，恢复原主持人身份。同一主持身份在多个设备连接时，媒体服务器将以新连接接管。进行中的会议通过房间的 end 接口结束。预约与收藏保存在 DATA_DIR/schedules，应随账号及会议数据共同备份。

### 站内账号邀请

即时会议主持人向 `POST /api/rooms/{id}/invitations` 发送 `{"username":"对方账号"}`，携带当前登录 cookie 和主持人的会议 Bearer 凭据。预约的所有者也可凭登录 cookie 在会议开始前发送。成功返回 200 与 `{"ok":true}`，同一房间对同一账号重复发送只产生一条记录。目标账号不存在时返回 404。会议结束或预约取消后停止发送新邀请。

接收人登录后调用 `GET /api/invitations` 查看自己的 invitations 数组。每条含 id、title、startsAt、status、kind、invite、from 和 createdAt。即时会议 kind 为 room，startsAt 为 null；预约 kind 为 schedule，并提供 UTC 预约时间。from 是邀请人在发送时使用的账号显示姓名。状态与原会议同步，接收人可用 invite 进入对应的入会流程。索引按被邀请账号保存在 DATA_DIR/invitations；数据迁移时随会议数据及账号一起备份。
