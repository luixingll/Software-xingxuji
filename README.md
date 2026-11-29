<div align="center">

# 星序集

一个把自己拆成「时间」和「内容」两个维度同时记录的个人生活站点

![Vue](https://img.shields.io/badge/Vue-3-42b883?logo=vue.js&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-6-646cff?logo=vite&logoColor=white)
![TailwindCSS](https://img.shields.io/badge/TailwindCSS-4-06b6d4?logo=tailwindcss&logoColor=white)
![Tauri](https://img.shields.io/badge/Tauri-2-24c8db?logo=tauri&logoColor=white)
![Capacitor](https://img.shields.io/badge/Capacitor-7-119eff?logo=capacitor&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Postgres-3fcf8e?logo=supabase&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-lightgrey)

</div>

---

## 这是什么

星序集是一个**面向个人的生活记录与自我管理站点**，不做公开社交，不做内容分发，不追求用户规模。

它把「活得怎么样」拆成两条线同时记录：

- **时间线** —— 专注、习惯、待办、重要日，「今天要做什么」；
- **内容线** —— 读、动、影、行、味五类记录，加上日记与愿望，「今天活得怎么样」。


## 功能

### 时光小屋 · 专注

- 正计时 / 倒计时双模式，基于时间戳差值 + `requestAnimationFrame`，不用 `setInterval` 累减
- 三态状态机 `idle → counting ⇄ paused`，运行态**只存内存**，刷新即回 idle
- 离开页面弹确认框，中途暂停保留快照，返回顶部出现恢复条
- 不足 60 秒不入库，超 90 分钟轻提示休息
- 四格统计（今日 / 本周 / 本月 / 累计）+ 平滑趋势曲线

### 岁月循记 · 规划

- 日历支持年月快捷跳转，周起始固定周一，日期上显示完成进度
- 待办任务与日历共用一张表、两个视图；按今天 / 未来 / 已结束分组
- 习惯打卡支持打卡时间窗口，四态展示，统计连续天数与准时率
- 重要日支持**阳历 + 农历**双口径，倒计时 / 正计时双模式，每年重复含三条边界容错

### 万象留痕 · 记录

五个子模块，一套统一的卡片、列表、详情与图片规范：

| 子模块 | 内容 | 状态 |
| --- | --- | --- |
| 开卷拾思 | 阅读 | 在读 / 读完 / 搁置 |
| 驰迹赴行 | 运动 | 次数、时长、里程、热量 |
| 影里观心 | 观影 | 已看完 / 想看 |
| 远途撷风 | 旅行 | 已去过 / 计划去，含分项花费与物品清单 |
| 人间留味 | 饮食与人情 | 含好友录名册与生日同步 |

### 其他

- **朝夕簿**：日记，一天一篇，双视图，自动保存
- **星愿罐**：愿望清单，无期限 / 定月份两种时间口径
- **回望**：月报与年报，数据在 DB 侧聚合
- **智能拾录**：本地小模型解析一段话，自动归档到对应模块，确认后入库
- **微信提醒**：企业微信群机器人推送今日待办与习惯打卡，本地通知兜底

## 技术栈

| 层 | 选型 |
| --- | --- |
| 前端框架 | Vue 3 + Vite |
| 样式 | TailwindCSS |
| 状态管理 | Pinia（按模块拆分 store） |
| 图表 | Chart.js |
| 云端后端 | Supabase（Postgres + Auth + Storage + RLS + Edge Functions） |
| 本地库 | SQLite（桌面 `tauri-plugin-sql` / 移动 `@capacitor-community/sqlite`） |
| 桌面壳 | Tauri 2 |
| 移动壳 | Capacitor（Android / iOS） |
| 农历换算 | lunar-javascript |
| 定时任务 | pg_cron + pg_net → Edge Function |

## 三种形态

| 形态 | 数据位置 | 登录 | 说明 |
| --- | --- | --- | --- |
| 网页端 | 云端 Supabase | 必须 | 浏览器直连，换设备即用 |
| 桌面端 | 本地 SQLite | 可免登录 | 数据在 AppData，可整体拷走 |
| 移动端 | 本地 SQLite | 可免登录 | Android APK / iOS 云端编译 |

网页端静态包托管在腾讯 EdgeOne Pages，后端保留 Supabase。

## 快速开始

```bash
# 克隆
git clone https://github.com/luixingll/xingxuji.git
cd xingxuji

# 安装依赖
npm install

# 配置环境变量
cp .env.example .env
# 填入 SUPABASE_URL / SUPABASE_ANON_KEY

# 启动开发环境
npm run dev

# 构建网页版
npm run build

# 桌面端 / 移动端
npm run tauri dev
npx cap sync && npx cap open android
```

`.env` 只需两项：

```ini
VITE_SUPABASE_URL=https://<project>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon-key>
VITE_APP_VERSION=1.0.0
```

> `service_role key` 只存在于 Edge Function 环境变量，**永远不进前端**。

## 目录结构

```
src/
├── views/            # 页面：home / study / habit / liuyin/* / diary / wishlist / report
├── components/       # 通用组件（PhotoGrid、空态三态、灯箱、导航抽屉等）
├── stores/           # Pinia：按模块拆分，计时器运行态不落盘
├── services/         # 仓库层：本地 SQLite 与云端 Supabase 双实现
├── utils/            # chinadate.js（农历唯一入口）、时长格式化、图片压缩
├── config/           # author.js 等静态配置
└── router/           # 路由与懒加载分包

src-tauri/            # Tauri 2 桌面壳
supabase/
├── migrations/       # 表结构与 RLS，本地与云端同源
└── functions/        # notify-dispatch、admin-* 等 Edge Function
```

## 设计原则

这些约束贯穿整个项目，也是它和「通用记录 App」的区别所在：

1. **本地优先**。数据先写本地，云同步是可选增强，离线可用、刷新可用。
2. **口径单一**。图片规格、时长格式、日期时区、农历换算、禁用词，全站只有一处实现，各模块引用同一常量。
3. **模块互不干扰**。每个模块独立表、独立路由、独立状态，一个模块的写入不污染另一个模块的缓存、队列与提醒。
4. **正向文案**。不用「逾期 / 未完成 / 代办」这类负面措辞，统一用「待完成 / 已结束 / 待办任务」。
5. **数据可回到过去**。回收站 30 天撤销 → 单条记录快照恢复 → 整库恢复带前置快照与条数校验。

## 数据与备份

三层防护：

1. **回收站** —— 软删除保留 30 天，删除 toast 支持 5 秒撤销；
2. **zip 快照** —— `VACUUM INTO` 生成一致副本 + photos 目录 + meta.json（schema_version、条数、checksum）；
3. **云同步** —— uuid 主键 + LWW 冲突合并 + 墓碑删除，图片**只同步缩略图**，原图永不上云。

恢复三档：A 回收站恢复（默认）→ B 单条记录恢复（ATTACH 快照库按 uuid 插回）→ C 整库恢复（版本校验 → 自动生成 `pre_restore_` 快照 → 二次确认 → 逐表比对条数，不符回滚）。


## 路线图

**已明确不做**：Electron 及其他桌面套壳方案、社交功能、内容公开分发、对外展示年龄与出生年份。

**待评估**：重要日纳入回望统计、好友生日全量同步、按用户配额、图片迁移至 Cloudflare R2、备份自动上传坚果云 WebDAV。

## 已知限制

- Windows 未签名安装包会触发 SmartScreen 警告；macOS 需公证否则要右键打开
- iOS 证书 1 年一续，断供后无法重装
- 网页端不内置本地大模型，不做离线语音；智能拾录仅在移动端 / 桌面端可用
- 云端免费额度有限，月流量峰值较高，超过 8 位活跃用户需升级

## 关于作者

星序集是我给自己搭的记录站。云版本目前是免费额度，注册名额有限；想长期用可以去仓库下载本地版。如果你也在用它，欢迎随时告诉我哪里不好用。

- 邮箱：2847160659@qq.com（主题写明「星序集 问题反馈」）
- GitHub：[luixingll/xingxuji](https://github.com/luixingll/xingxuji)

## License

[MIT](./LICENSE) © luixingll
