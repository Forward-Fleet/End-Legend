# 终末传说 Online — 移动端 App（Android / iOS）

用 **Capacitor 9** 把现有客户端页面（`Costumer/public/`）封成原生壳，**同一份代码**复用到手机 / iPad。
`Mobile/` 是独立的 npm 工程。

## 目录

```
Mobile/
├── capacitor.config.json   appId: com.qianjin.endlegend.online
├── sync-web.mjs            把 Costumer/public 同步到 Mobile/www
├── www/                    Capacitor 的 webDir（由 sync-web 生成，勿手改）
├── android/                Android Studio / Gradle 工程
└── ios/                    Xcode 工程（Swift Package Manager）
```

改完 `Costumer/public` 的页面后，同步进两个平台：

```bash
cd Mobile
node sync-web.mjs
npx cap sync        # 同步到 android/ 与 ios/
```

## 打 Android APK

**方式 A：GitHub Actions（本机没有 SDK 也能打）**

仓库里已有 `.github/workflows/android-apk.yml`（只允许手动触发 `workflow_dispatch`）。
push 后在 GitHub 的 **Actions → Build Android APK (manual) → Run workflow** 点一下，
跑完在该次运行的 Artifacts 里下载 `end-legend-online-debug-apk`（里面有 .apk）。

**方式 B：本地**

需要 JDK 21 + Android SDK（用 Android Studio 装最省事）：

```bash
cd Mobile
npm ci
node sync-web.mjs
npx cap sync android
cd android
./gradlew assembleDebug
# 产物: android/app/build/outputs/apk/debug/app-debug.apk
```

- 这是 debug 签名包：**可以直接装**（手机设「允许安装未知来源应用」），系统会提示未验证开发者 —— 正常。
- 正式发布可在 `android/app/build.gradle` 里配 release signingConfig（生成自己的 keystore）。
- `AndroidManifest` 的 networkSecurityConfig 已 `cleartextTrafficPermitted=true`，并且 Capacitor 的
  `server.androidScheme = "http"` → 可以直连局域网 `ws://IP:25565`。

## iOS

- Xcode 打开 `Mobile/ios/App/App.xcodeproj`（Capacitor 9 用 SPM，无需 CocoaPods）。
- 选 Team 签名后 Archive → 导出 ipa。
- **没有 Apple Developer 账号**：
  - 免费个人 Apple ID 签名只能装 7 天，且最多 3 个 App；
  - 用 **AltStore / Sideloadly** 把 ipa 用你的 Apple ID 重签后侧载到手机上；
  - 或者 Pay $99/年开发者账号 → TestFlight / App Store（可长期）。
  - 完全未签名直接装系统会拒绝（"无法验证 App"）—— 这就是 iOS 的麻烦点，没有绕过。
- Info.plist 里加了 `NSAppTransportSecurity.NSAllowsArbitraryLoads = true`（否则 WKWebView 会挡 `ws://` 局域网直连）。

## 使用

App 就是同一个客户端：进来后填昵称 + 服务器地址（`IP:25565` 或域名）+ 房间号，和桌面版一样。
本 App 内置的页面资源是静态打包的，**不包含服务端**，联机仍然连玩家自己的 Node 服务器。

## 已知

- 页面布局目前是按桌面 1280px 以上设计的（站点 / 座位四角 / 手牌区）——**手机竖屏还没有做响应式适配**，
  在手机上会挤；iPad 横屏接近可用。需要先做移动断点布局再谈手机体验。
