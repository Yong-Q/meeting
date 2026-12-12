# 同席会议 iOS 客户端

工程面向 iOS/iPadOS 16 及以上版本。启动后输入管理员提供的 HTTPS 服务地址，或粘贴整条会议或预约邀请。客户端只保存服务来源（协议、主机及端口）。打开邀请时会把路径与参数完整交给会议网页。

原生入口通过 SafariServices 展示服务器当前发布的手机页面。注册、登录、修改密码、预约、站内邀请、文件、举手、问答和会议均使用同一台服务器。使用已有账号登录即可访问自己的数据。系统管理浏览会话和设备权限；不同浏览环境可能需要分别登录。浏览器窗口保留地址栏和完成按钮，点「完成」返回服务器选择页。[Apple SafariServices 文档](https://developer.apple.com/documentation/safariservices/sfsafariviewcontroller)

## 在 Mac 编译

安装 Xcode 16 或更高版本及 iOS Simulator 运行时。从项目根目录进入 mobile/ios，双击 TongxiMeeting.xcodeproj，或使用以下命令构建模拟器应用。工程包含共享方案、资源与源码，构建无需下载第三方依赖。

```sh
cd mobile/ios
xcodebuild -list -project TongxiMeeting.xcodeproj
xcodebuild -project TongxiMeeting.xcodeproj -scheme TongxiMeeting \
  -configuration Debug -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath build/simulator CODE_SIGNING_ALLOWED=NO build
```

模拟器产物为 build/simulator/Build/Products/Debug-iphonesimulator/TongxiMeeting.app。启动一个 iOS 模拟器后执行：

```sh
xcrun simctl install booted build/simulator/Build/Products/Debug-iphonesimulator/TongxiMeeting.app
xcrun simctl launch booted org.tongxi.meeting
```

## 真机签名与归档

在 Xcode 的 Signing & Capabilities 选择本人有权限的 Apple Development Team，并设置该团队名下的唯一 Bundle Identifier。连接 iPhone，选择真机作为运行目标并运行。命令行归档可使用同一签名设置，以下变量请替换为自己的团队 ID 与应用标识。

```sh
xcodebuild -project TongxiMeeting.xcodeproj -scheme TongxiMeeting \
  -configuration Release -destination 'generic/platform=iOS' \
  -archivePath build/TongxiMeeting.xcarchive \
  DEVELOPMENT_TEAM="$APPLE_TEAM_ID" PRODUCT_BUNDLE_IDENTIFIER="$IOS_BUNDLE_ID" archive
```

需要用于真机分发的 IPA 时，在 Xcode Organizer 选中归档，根据已有证书、设备和描述文件选择分发方式并导出。可复用该团队导出的 ExportOptions.plist，再执行：

```sh
xcodebuild -exportArchive -archivePath build/TongxiMeeting.xcarchive \
  -exportOptionsPlist /path/to/ExportOptions.plist -exportPath build/export
```

## 真机验收

在 iPhone 上打开服务或粘贴预约邀请，完成登录并确认打开邀请对应的会议。在局域网使用内部 CA 时，先安装并信任根证书。弹出本地网络、麦克风或摄像头权限时按需允许。分别测试同一 Wi‑Fi 与移动网络下的双向音视频、接收共享画面、上传下载会议文件，以及回到大厅后的邀请与预约状态。iPhone 作为屏幕分享观看端，发起共享使用桌面端。

本次 Linux 验证使用 OpenStep 解析器检查全部 20 个工程对象、引用关系、编译资源与共享方案；使用 Swift 语法树解析器检查源码，并验证 Info.plist 和 1024 像素 RGB 应用图标。当前环境无 macOS、Xcode、iOS SDK 或签名团队，本次交付为原生工程，尚待在 Mac 编译并在真机验证。
