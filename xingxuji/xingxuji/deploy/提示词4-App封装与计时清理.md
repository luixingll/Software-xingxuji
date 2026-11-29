# 提示词 4 · App 封装与计时清理

## 本地 App

- Android 和 iOS 原生入口复用网页／原生路由分流。普通冷启动先显示欢迎页。处于前台的 3 秒结束后淡出并替换为首页。应用从后台恢复、WebView 刷新、显式打开首页及已运行中的登录，沿用正常路由。
- Android 和 iOS 系统启动层使用与主题协调的底色。欢迎页挂载或直接进入的页面挂载后关闭系统启动层。欢迎页使用 CSS 渐变与星点，并遵循系统减少动态效果偏好。
- 欢迎页在原生启动层收起后播放。品牌名淡入 0.3 秒，两句标语在第 0.5 秒和第 1 秒开始，整段在第 1.45 秒完成。深浅配色直接应用于欢迎页，中央的柔边遮罩与周边星点分布保留文字对比度。月晕按 8 秒周期浮动透明度。
- 手机 App 的震动走 Capacitor Haptics。记录照片通过原生相册选择。开启「后台计时通知」并授权后，倒计时可在后台发送本地通知。Android 使用非精确闹钟，系统省电策略可能延迟送达。
- 找回密码邮件使用 HTTPS 重置页，打开邮件链接后在系统浏览器完成重置。原生找回密码界面中的「打开网页版」使用 Capacitor Browser。
- Android 包标识为 `com.xingxuji.app`，`webDir` 为 `dist`。原生使用 hash 路由。Tauri 保留之前的工程和权限，当前 `bundle.active` 为 `false`。

## 计时与持久化

- 进入时光小屋时计时状态为 `idle`。移除路由缓存后，离开再进入也会回到初始状态。普通后台切回仍按本次内存中的计时核算。
- 跨刷新保留时长预设、自动休息偏好、任务名称和科目。计时开始时刻、累计进度、未保存记录和 WakeLock 只存在于内存。退出正在计时的页面时，使用会话中的一次性提示标记提示「上次计时已中断」。
- 应用初始化时清理历史计时 key 和合并存储中的计时分片，并保留其他分片。当前项目没有计时器 Pinia 持久化插件。

## 打包与图标

- Android 打包方法见 `deploy/星序集-部署说明.md`。工作区固定交付使用 `work/build-xingxuji-delivery.ps1`。开发机可以直接打开电脑 HTML。
- iOS 云端构建使用 `.github/workflows/native-build.yml`。在 GitHub Actions 手动运行 **Native builds** 或推送 `v*` 标签，macOS 任务会生成 `xingxuji-ios-simulator`。安装到真实 iPhone 时，在 Apple Developer 团队中配置签名，使用 Xcode Archive 或 CI 的发布签名流程。
- 1024×1024 PNG 源图位于 `scripts/assets/xingxuji-icon.png`。有 Python 和 Pillow 的环境执行 `python scripts/generate_app_icons.py`，可重新生成源图、iOS 图标以及 Android 各密度的常规和自适应图标。

## 改动文件

| 范围 | 文件 |
| --- | --- |
| 欢迎页与路由 | `src/pages/WelcomePage.vue`、`src/lib/startup.js`、`src/main.js`、`src/App.vue` |
| 生命周期与启动屏 | `src/utils/nativeLifecycle.js`、`nativeSplash.js`、`foregroundCountdown.js`、`capacitor.config.json`、Android 主题资源、iOS 启动 storyboard |
| 计时与提示 | `src/components/study/studyPreferences.js`、`useStudyTimer.js`、`StudyTimerPanel.vue`、`useFeedback.js`、`ReminderSettings.vue`、`src/pages/StudyPage.vue` |
| 原生插件 | `src/utils/nativeNotifications.js`、`haptics.js`、`src/components/records/PhotoUploader.vue`、`src/lib/passwordRecovery.js`、`src/components/auth/RecoveryDialog.vue`、依赖锁定文件与 Capacitor 平台插件清单 |
| 图标与安全区 | `scripts/generate_app_icons.py`、`scripts/assets/`、Android mipmap、iOS AppIcon、`src/style.css`、日记和个人资料样式 |
