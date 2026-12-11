# 星序集

星序集是一款独立开发的个人手账，可以管理待办、计时专注、打卡，也可以记下读过的书、看过的电影、走过的地方和日常感受。安装版和电脑即开版可离线记录。应用无广告、无会员、无内购。

[打开网页版主站](https://xingxuji.vercel.app/) · [打开网页版备用站](https://xingxuji.pages.dev/) · [查看构建与部署说明](deploy/星序集-部署说明.md)

## 2.2.0 · 2026-12-11

Android APK 仅包含 ARM64。语音包首次按需下载，按住说话、松开结束。Android 和 Windows 完整版的智能拾录支持 Qwen3.5-0.8B 与 Qwen3.5-2B。详见 [智能拾录](deploy/智能拾录.md)。

## 2.0.0 · 2026-12-05

- **动态首页**。日期、问候与「开始专注」移至山湖图左上，背景按屏幕宽度裁切。
- **记录界面**。列表按模块排版，详情分区呈现，编辑区固定保存按钮。阅读新增页数、半星评分与书摘等字段。
- **专注提醒**。提醒设置沿用统一编辑抽屉，提供静音、轻、中、大四档和音量滑杆。
- **首次启动**。沿引导进入登录页后，可登录并开启同步，也可选择「先本地使用」。通知与提醒页统一使用上方导航。

## 1.2.5 更新

- **全局搜索**。点击页头放大镜，按关键词查找待办、习惯、随笔、阅读等记录，也可以按模块和年份筛选。网页版和 Tauri 支持 `Ctrl + K` 或 `⌘ + K`，方向键选择结果，回车打开。下载和导出入口在设置中。
- **回望**。进入页面默认显示当月，使用「指定年月」切换到对应的月度简述或年度报告。

## 能做什么

| 模块 | 功能 |
| --- | --- |
| 动态首页 | 查看今日概览、记录动态和专注趋势 |
| 时光小屋 | 番茄钟、正计时、倒计时、待办和专注记录 |
| 岁月循记 | 日历、习惯打卡和重要日记录 |
| 万象留痕 | 阅读、运动、观影、旅行、情谊、好友录和随笔 |
| 朝夕簿 · 星愿罐 | 写日记、收集愿望、记录实现进度 |
| 回望 | 查看月度简述和年度报告 |
| 智能拾录 | 在支持的原生完整版用本地模型整理输入，确认后存入对应模块 |

## 选择版本

| 版本 | 如何开始 |
| --- | --- |
| Android 本地版 | 安装 `xingxuji-android-debug.apk`，首次打开可选「先本地使用」。记录保存在本机 SQLite，可按档案启用云同步。 |
| 电脑本地即开版 | 双击 `星序集-电脑本地即开版.html`。数据由打开文件的浏览器保存，更换浏览器或设备前可先导出快照。 |
| 网页版 | 打开上方任一站点，用邮箱注册或登录。可与绑定同一账号并启用同步的本地档案同步。 |

仓库也包含 Tauri 桌面和 Capacitor iOS 工程。智能拾录所需的模型按需下载，详见 [智能拾录说明](deploy/智能拾录.md)。

## 数据、照片与备份

- **本地与云端**。安装版默认将记录保存在当前设备，可按档案开启云同步。关闭同步后已有本机记录仍可使用。
- **照片**。安装版的默认模式保留本机原图，云同步只传缩略图。部署者配置 ImageKit 后，应用可使用云端图床，普通用户无需注册 ImageKit 或填写密钥。
- **迁移**。在「设置 → 数据备份与恢复」导出快照。普通 ZIP 快照保存记录和图片引用，迁移原图时要保留原设备照片或可读取的云端副本。详见 [部署说明](deploy/星序集-部署说明.md)。

## 本地开发与自建部署

前端使用 Vue 3、Vite、Tailwind CSS 和 Pinia。原生工程使用 Capacitor 和 Tauri 2，云端使用 Supabase Auth、Postgres、Storage 和 Edge Functions。

安装 Node.js 22，在包含 `package.json` 的源码目录执行。

```bash
npm ci
cp .env.example .env.local
```

Windows PowerShell 可将第二行替换为 `Copy-Item .env.example .env.local`。

网页开发版需要 Supabase。按部署说明应用迁移并启用邮箱登录，全局搜索依赖 [第 051 号迁移](supabase/migrations/051_search_and_weekly_review.sql)。把以下公开客户端配置填入 `.env.local`。

```dotenv
VITE_SUPABASE_URL=https://YOUR-PROJECT-REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_REPLACE_ME
VITE_CLOUD_SITE_URL=http://localhost:5173
```

```bash
npm run dev
npm run build
```

开发地址以终端为准。生产构建输出到 `dist/`，部署到 Vercel、Cloudflare Pages 等静态平台时需启用 SPA 路由回退。正式站点地址使用 HTTPS，并在 Supabase Auth 中添加登录和密码重置回调地址。Supabase 服务端密钥和 ImageKit 私钥通过 Edge Function Secrets 配置。

| 目录 | 内容 |
| --- | --- |
| `src/` | 页面、组件、照片与数据同步逻辑 |
| `android/`、`ios/`、`src-tauri/` | 原生平台工程 |
| `supabase/migrations/`、`supabase/functions/` | 数据库迁移和服务端函数 |
| `deploy/` | 平台构建、部署和验收文档 |

本地档案结构、备份格式和数据访问见 [数据层说明](DATA_LAYER.md)。

## 反馈

反馈时请附上应用版本、平台、所在页面、复现步骤，以及预期和实际结果。截图请先遮住账号和私人记录。

邮箱 `2847160659@qq.com` · 微信 `gang_chat`
