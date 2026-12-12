# 同席会议 Android 版

适用于 Android 8.0 及以上。安装 `Tongxi-Meeting-1.1.0-android.apk` 后打开「同席会议」，输入管理员提供的 HTTPS 服务器地址，或把完整邀请链接粘贴到输入框。也可以在支持 Android 系统分享的应用中选择「分享 → 同席会议」。在内网使用时，手机需要能解析并访问服务器域名，并信任服务端证书。

连接后，原生入口记住最近使用的服务器域名和端口。邀请中的房间参数仅随本次打开。切换服务器时会显示新的域名以供确认。包名为 `cn.tongxi.meeting`。

## 账户、设备与会议

原生入口把地址交给系统默认浏览器，使用 Android Custom Tabs 协议。支持该协议的浏览器显示定制标签页，其他浏览器打开标准网页。手机的摄像头、麦克风、文件选取、附件保存和 Cookie 都由该浏览器管理。与电脑使用同一服务器和账号，即可查看该账号可访问的会议记录。更换默认浏览器时可能需要重新登录。[Android Custom Tabs 文档](https://developer.chrome.com/docs/android/custom-tabs/guide-get-started)

Android 设备实际可用的音视频功能取决于浏览器的 WebRTC 支持及设备权限。测试机使用 Firefox 140。屏幕共享仍以具体浏览器对网页屏幕采集的支持为准。

## 安装包与升级签名

此包使用项目新建的专用 RSA 签名证书。公钥证书 SHA-256 为 `4a38441d0bcddc38e3f57e33c752ef79931b1cb129083f38e6761218f69f5ec9`。若从浏览器或文件管理器侧载，按系统提示允许该来源安装，再点击安装。后续原地升级须使用同一包名和签名证书，并提高 manifest 中的 versionCode。

维护者需单独妥善备份本地 `.signing/` 内的 keystore 和对应密码。该目录权限为 0700，签名材料为 0600。源码包、APK 与测试记录均不包含签名私钥和密码。

## 构建

在 Linux x64 安装 JDK 17 或更新版本、Android SDK Platform 35、Build Tools 35.0.0、OpenSSL、zip 和 Python 3。设置以下环境变量后在本目录运行。

```bash
export JAVA_HOME=/path/to/jdk
export ANDROID_SDK_ROOT=/path/to/android-sdk
./build.sh
```

脚本使用 aapt2、javac、d8、zipalign 和 apksigner 生成程序，验签后发布到项目 release 目录。可使用 `ANDROID_PLATFORM_JAR` 和 `ANDROID_BUILD_TOOLS` 指定工具实际路径。若默认输出文件已存在，设置 `APK_OUTPUT` 指向新的文件路径。首次构建会在本目录生成专用签名材料，后续构建使用原材料。

## 已验证

安装包已通过 APK Signature Scheme v2/v3、自检、对齐与清单解析。在 Android 8.0 x86_64 KVM 模拟器上成功安装、启动和接收系统分享的 HTTPS 会议链接。

桌面 Chromium 写入会议记录后，Android 模拟器上的 Firefox 140 使用独立浏览器会话登录同一个账号，读取了相同的已结束会议、聊天和笔记。从页面提供的附件链接取回 65 字节，SHA-256 与桌面原件一致。此验证使用本机隔离服务、测试证书与模拟器端口转发。物理手机上的权限提示、摄像头、麦克风和公网网络切换仍待真机验收。[跨设备验证记录](validation/android-account-sync.json) · [原生入口截图](validation/android-launcher.png)

原生测试还覆盖了拒绝 HTTP、接收系统分享、调起 Firefox 与重启恢复服务器地址。Android 浏览器同步测试使用测试证书和 WebDriver 的测试证书许可；正式使用请在设备和浏览器中配置信任的证书。
