# 星序集

星序集是一款独立开发的个人手账。用它管理待办、计时专注、记录习惯，也能记下读过的书、看过的电影、走过的地方和日常感受。安装版和电脑即开版可离线记录，云同步由你选择开启。

**网页版 2.4.1** · [打开主站](https://xingxuji.vercel.app/) · [打开备用站](https://xingxuji.pages.dev/)

## 选择版本

| 版本 | 怎么用 |
| --- | --- |
| 网页版 | 打开任一站点，用邮箱注册或登录。两个站点使用同一个云账号。 |
| Android 本地版 | 下载 APK 后安装，首次启动可选择「先本地使用」。[下载最新版本](https://github.com/luixingll/Software-xingxuji/releases/latest) |
| iOS 测试版 | 可从 2.0.0 Release 下载 arm64 IPA，安装到真机前需签名。 |
| Windows 桌面版 | 可从 2.0.0 Release 下载 Windows x64 安装程序。 |
| 电脑本地即开版 | 从文件页下载原始 HTML，双击用浏览器打开。更换浏览器或设备前可先导出快照。[电脑即开版 HTML](./星序集-电脑本地即开版.html) |

## 2.4.1 · 2026-12-14

- 分类按加入顺序常显，最多四个。已满时请先取消一个。新分类在编辑页创建，选中后显示在常显分类末尾，保留原有常显项。
- 朝夕簿时间线、搜索结果和人生星图支持 Markdown 摘要。旧日记计入星数，受保护的日记锁定时仅显示模块和日期，解锁后可在底部阅读摘要。
- 五大星系总览加入三维行星、分层星环和明暗变化。关联星轨支持转动、平移、缩放以及沿小行星带匀速飞行。
- 云同步首次连接遇到临时网络故障会重试。照片上传与关联失败可补传，Android 可单次使用移动数据，保留仅 Wi-Fi 的偏好。

Android 版适用于 ARM64 设备，可覆盖安装。电脑即开版请在原浏览器打开，迁移设备前建议先导出快照。

[下载本次更新](https://github.com/luixingll/Software-xingxuji/releases/tag/v2.4.1)

## 2.2.2 · 2026-12-12

- Android 智能拾录改用 Paraformer 中英流式离线识别。语音包约 237 MB，优先从魔搭下载，支持断点续传、SHA-256 校验和删除。升级后需重新下载语音包，建议使用 Wi-Fi。
- 请先在模型管理里选择并下载归档模型。保留 Qwen3.5-0.8B、Qwen3-1.7B、Qwen3.5-2B 三个选择。未下载时点按住说话会提示下一步。
- 按住说话实时预览，左滑取消，右滑编辑，直接松手自动解析，核对后确认存入。单次录音最多 60 秒。
- Android ARM64 APK 约 40.7 MB。已核对升级签名，手势经浏览器模拟验证，语音样例在 Windows 上离线转写，尚未在 Android 真机验收。

[下载本次更新](https://github.com/luixingll/Software-xingxuji/releases/tag/v2.2.2)

## 2.2.1 · 2026-12-12

- Android 智能拾录可按需选择 Qwen3.5-0.8B、Qwen3-1.7B 和 Qwen3.5-2B。新安装默认选择 0.8B，升级后保留原选择。
- 简单待办、打卡、运动和随笔优先使用本地规则。复杂记录由模型解析，按原文核对人名、日期和费用，确认后保存。
- 缩小 ARM64 安装包，连续归档复用已加载的模型。[下载本次更新](https://github.com/luixingll/Software-xingxuji/releases/tag/v2.2.1)

## 2.2.0 · 2026-12-11

- Android APK 仅包含 ARM64。中文语音包首次按需下载，支持校验、删除和最长 60 秒的按住说话。
- Android 和 Windows 完整版升级本地推理引擎，支持 Qwen3.5-0.8B 与 Qwen3.5-2B。[下载本次更新](https://github.com/luixingll/Software-xingxuji/releases/tag/v2.2.0)

## 2.1.1 · 2026-12-11

- Android 支持实时识别 ISBN。扫到书背条码后自动发起查询。
- 开卷拾思改用极速数据。搜书名显示候选，选中版本后按 ISBN 补全详情。
- 书名检索优先走数据库所在节点，有效候选缓存 7 天。[下载本次更新](https://github.com/luixingll/Software-xingxuji/releases/tag/v2.1.1)

## 2.1.0 · 2026-12-10

- 开卷拾思在图书源响应慢时自动等待补全，重复查询继续复用缓存和计费记录。
- 影里观心缩短了对补充数据源的等待，已有 TMDB 候选可以更早返回。
- 本次提供 Android、电脑即开版、完整源码和部署说明。[下载本次更新](https://github.com/luixingll/Software-xingxuji/releases/tag/v2.1.0)

## 2.0.0 · 2026-12-05

- 首页日期、问候和「开始专注」移至背景图左上，窄屏和宽屏使用各自的裁切。
- 专注提醒设置使用统一编辑抽屉，提供静音、轻、中、大四档。
- 首次引导结束或跳过后进入登录页，可选择「先本地使用」。通知与提醒页移除重复的设置返回入口。

## 1.2.5 更新

- **全局搜索**。点击页头放大镜，按关键词找待办、习惯、随笔、阅读等记录，支持按模块和年份筛选。网页版与 Tauri 支持 `Ctrl + K` 或 `⌘ + K`，用方向键选中结果，回车打开。下载和导出入口在设置中。
- **回望筛选**。进入「回望」默认显示当月。左侧切换月度简述或年度报告，右侧通过「指定年月」查看对应统计。

## 日常记录

| 模块 | 功能 |
| --- | --- |
| 动态首页 | 今日概览、记录动态和专注趋势 |
| 时光小屋 | 番茄钟、正计时、倒计时、待办和专注记录 |
| 岁月循记 | 日历、习惯打卡和重要日记录 |
| 万象留痕 | 阅读、运动、观影、旅行、情谊、好友录和随笔 |
| 朝夕簿 · 星愿罐 | 日记、愿望与实现进度 |
| 回望 | 月度简述和年度报告 |
| 智能拾录 | 支持的原生完整版可下载模型，在设备上整理文本，确认后存入对应模块 |

## 数据与备份

- 安装版默认使用本地档案。需要跨设备时，可登录并按档案开启云同步。关闭同步后，本机已有记录仍可使用。
- 默认图片模式保留本机原图，云同步只传缩略图。自建部署可配置 ImageKit 图床，使用者无需另行注册 ImageKit 或填写密钥。
- 可在「设置 → 数据备份与恢复」导出快照。新版普通 ZIP 保存记录和图片引用，迁移原图时要保留原设备照片或可读取的云端副本。

## 从源码运行

前端使用 Vue 3、Vite、Tailwind CSS 和 Pinia。原生平台使用 Capacitor 与 Tauri 2，网页账号和云端存储使用 Supabase。

使用 Node.js 22。在 GitHub 克隆目录进入 `xingxuji/xingxuji`。如果使用单独的 1.2.5 源码 ZIP，则进入解压后包含 `package.json` 的目录。

```bash
npm ci
cp .env.example .env.local
```

Windows PowerShell 用 `Copy-Item .env.example .env.local` 代替 `cp`。在 `.env.local` 填写 Supabase 项目地址、公开客户端密钥和站点地址。

```dotenv
VITE_SUPABASE_URL=https://YOUR-PROJECT-REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_REPLACE_ME
VITE_CLOUD_SITE_URL=http://localhost:5173
```

```bash
npm run dev
npm run build
```

开发地址以终端为准，生产构建输出为 `dist/`。自建网页时启用 SPA 路由回退，配置 Supabase 邮箱登录及回调地址，并按所用源码版本应用数据库迁移。**1.2.5** 使用随同版源码提供的 `051_search_and_weekly_review.sql`。服务端密钥和 ImageKit 私钥通过 Supabase Edge Function Secrets 管理。

[查看仓库部署说明](./星序集-部署说明.md) · [查看仓库数据层说明](./xingxuji/xingxuji/DATA_LAYER.md)

## 反馈

反馈时请附上版本、平台、所在页面、复现步骤，以及预期和实际结果。截图前请遮住账号和私人记录。

邮箱 `2847160659@qq.com` · 微信 `gang_chat`
