# 星序集

星序集是一套个人星空手账，包含动态首页、时光小屋、岁月循记及万象留痕。万象留痕收录阅读、运动、观影、旅行和情谊记录。前端使用 Vue 3、Vite、Tailwind CSS 和 Chart.js。正式环境通过 Supabase Auth 签发邮箱登录会话与 JWT，并将记录存储在 Supabase Postgres。

## 工程目录

```text
xingxuji/
├── public/
│   └── moonlit-valley.webp
├── src/
│   ├── App.vue                   # 导航、主题、账户、备份和归档
│   ├── main.js                   # 入口、路由及登录守卫
│   ├── style.css
│   ├── components/
│   │   ├── ChartPanel.vue
│   │   ├── habits/progress.js
│   │   ├── records/
│   │   │   ├── RecordCard.vue
│   │   │   ├── RecordEditor.vue
│   │   │   ├── SocialCard.vue
│   │   │   ├── SocialEditor.vue
│   │   │   └── recordKinds.js
│   │   └── study/
│   │       ├── phoneVibration.js
│   │       ├── ReminderSettings.vue
│   │       ├── StudyTimerPanel.vue
│   │       ├── useFeedback.js
│   │       └── useStudyTimer.js
│   ├── lib/
│   │   ├── backup.js             # V2 分组和 V1 兼容校验
│   │   ├── data.js               # 分页、读写、统计与备份
│   │   ├── dates.js
│   │   ├── demo-statistics.js    # 即开版与本地演示的数据统计
│   │   └── supabase.js           # SDK、会话及本地演示入口
│   └── pages/
│       ├── LoginPage.vue
│       ├── DashboardPage.vue
│       ├── StudyPage.vue
│       ├── HabitsPage.vue
│       ├── RecordsPage.vue
│       ├── RecordDetailPage.vue  # 阅读、运动、观影、旅行
│       ├── SocialPage.vue        # 人间留味列表、详情和统计
│       ├── WishlistPage.vue      # 星愿罐分组、详情与操作
│       ├── DiaryPage.vue         # 朝夕簿时间线、日历与分组
│       └── ProfilePage.vue       # 个人资料与账号偏好
├── supabase/migrations/          # 按文件编号顺序执行
├── DATA_LAYER.md                 # 字段、迁移、统计和备份口径
├── .env.example
├── .gitignore
├── index.html
├── package.json
├── package-lock.json
├── edgeone.json
└── vite.config.js
```

Android 本地版、电脑即开版与 EdgeOne Pages 上线见[星序集部署说明](deploy/星序集-部署说明.md)。

## 1. 初始化 Supabase

1. 在 Supabase 新建项目，在 **SQL Editor** 打开新查询。
2. 按 [数据层迁移说明](DATA_LAYER.md) 顺序执行完整的 SQL 文件。新项目从 001 开始，已有旧版星序集数据库从 002 开始。
3. 在项目的 **Connect** 对话框获取 Project URL 和 Publishable key。在旧项目中可使用旧版 `anon` 公钥。浏览器环境变量只放公开客户端密钥。
4. 在 **Authentication → Providers → Email** 启用邮箱和密码登录及注册。保持邮箱确认开启，用户会收到邮件确认链接。对外开放注册时配置自己的 SMTP，并验证邮件可投递。
5. 在 **Authentication → URL Configuration** 设置 Site URL。本地开发时可填 `http://localhost:5173`，上线后填写正式域名。在 **Redirect URLs** 添加下面的允许地址。使用其中一种本地地址即可，也可以两种都加。

   ```text
   http://localhost:5173/login
   http://localhost:5173/login?session=tab
   http://127.0.0.1:5173/login
   http://127.0.0.1:5173/login?session=tab
   https://your-site.example.com/login
   https://your-site.example.com/login?session=tab
   ```

   将线上地址替换为自己的域名。注册确认和找回密码的模板及 SMTP 配置见 [第一阶段上线配置](deploy/提示词1-上线配置与验收.md)。

参考 [Supabase 邮箱登录](https://supabase.com/docs/guides/auth/passwords)、[登录回调地址](https://supabase.com/docs/guides/auth/redirect-urls)、[API 密钥](https://supabase.com/docs/guides/getting-started/api-keys)。

## 2. 本地运行

安装 Node.js 22 和 npm，解压项目后进入包含 `package.json` 的目录。

```powershell
npm ci
Copy-Item .env.example .env.local
```

在 macOS 或 Linux 上使用 `cp .env.example .env.local`。编辑 `.env.local`。

```dotenv
VITE_SUPABASE_URL=https://YOUR-PROJECT-REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_REPLACE_ME
VITE_CLOUD_SITE_URL=http://localhost:5173
```

```powershell
npm run dev
```

访问终端显示的地址，通常为 [http://localhost:5173](http://localhost:5173)。出现端口变更时，将实际端口的回调地址加入 Supabase。环境变量修改后重启开发服务器。先注册并完成邮箱验证，再登录。

**本地即开版**打开后直接进入首页，数据保存在打开它的浏览器。网页开发版与正式版均使用 Supabase 登录。

验证生产构建。

```powershell
npm run build
npm run preview
```

`dist/` 为静态构建产物。若要在生产预览服务器上验证邮箱确认，请在 Supabase 添加该服务器实际使用的回调地址。

## 3. 部署到 EdgeOne Pages

在 EdgeOne Pages 导入仓库，选择 Vite，安装 `npm ci`，构建 `npm run build`，输出 `dist`。配置公开的 Supabase URL 和密钥以及正式站点来源。密码恢复由 Supabase Edge Function 提供。部署与账号验收见[星序集部署说明](deploy/星序集-部署说明.md)。

## 4. 数据与归档

| 内容 | 设计 |
| --- | --- |
| 业务数据 | 通用记录保存在 `public.entries`，日历和学习待办共用 `public.tasks`，情谊记录保存在 `public.social_record`。 |
| 权限 | `authenticated` 拥有受 RLS 限制的行读写权限。SELECT、INSERT、UPDATE、DELETE 通过 `auth.uid()` 校验户主，更新同时校验变更后的行。统计、归档和备份以调用者权限运行。匿名角色无法访问记录。 |
| 习惯关系 | 复合外键限定同账户的习惯与打卡，数据库限制同一习惯每天一条。月度达成率以当月目标为分母，按习惯的有效天数折算不足一周的目标。习惯卡片显示当前和最长连续天数；带窗口的打卡会记录按时或超时。 |
| 分页和索引 | 常规列表单页 30 条，默认近 30 天，可筛选日期范围。习惯定义默认不限日期，方便继续为长期习惯打卡。首页动态与所选日历日也采用数据库分页。 |
| 冷热归档 | `is_archived` 标记归档，`archived_at` 记录归档时间。可单条归档、批量归档和恢复。归档记录从常规列表及统计中移除，并保留在备份里。 |
| 跨设备 | 页面修改直接写入 Supabase。重新进入应用、切回页面或保持前台约 30 秒后会刷新数据。主题偏好保存在当前浏览器。 |
| JSON 备份 | 导出 V2 按模块分组，含全部业务记录和归档状态。支持导入 V1 旧备份。导入前校验格式，合并时按账户、业务日期和关键字段去重。 |

时光小屋支持番茄时钟、正计时和倒计时。计时期间可以切换站内页面，请保持网站标签页开启。浏览器支持时，运行中的计时会申请屏幕常亮。正计时在后台超过5分后回到页面，可选择是否计入这段时间。

计时归零时保存完成记录，正计时可在结束确认后保存。少于 60 秒的专注不会写入记录。5分倒计时的计划时长是 300 秒，25分番茄时钟的计划时长是 1500 秒。两种定时模式均写入数据库的 `countdown` 类型，正计时写入 `countup`。业务日期取计时结束时的北京时间。

在计时器旁打开「提醒设置」，可分别开启专注结束音、休息结束音和手机震动，并试听选中的提示音。设置保存在当前浏览器，刷新后会保留。提示音使用系统媒体音量；iOS 静音时的实际播放取决于浏览器对媒体音频会话的支持。

「测试震动」会立即请求所选震动模式，即使自动震动开关已关闭。状态提示显示浏览器是否接受请求。计时结束时若标签页位于后台，已开启的震动会在切回页面后补发一次。文件和聊天预览容器可能不提供网页震动接口。

在岁月循记可以编辑原习惯，在习惯卡片查看和修改所选日期的打卡备注。习惯卡片和日历的当天记录均可单独删除一条打卡，删除后重新计算打卡统计。归档的习惯和打卡会保留在「已归档习惯」，可从那里恢复。删除整个习惯时会显示受影响的打卡数量，确认后永久删除习惯和打卡。打卡窗口以北京时间为准。提醒开关用于保存偏好。

日历标注按时、补卡、普通打卡和今日逾期未打卡。选择日期可查看学习任务、习惯打卡、重要日和万象留痕记录。

## 专注记录查询

时光小屋的专注统计以两行两列显示今日、本周、本月和累计时长，格式取自个人资料的时长显示设置。近 7 天的图表在专注趋势区。专注记录按任务名称和科目标签汇总，每组显示所选日期范围内的总时长、最近日期和按时间正序排列的备注。按备注查询会保留匹配组内的其他时段。默认查询近 30 天，点击「全部日期」可跨日期汇总。展开「管理原记录」可归档或恢复单条记录。

正式版发布前执行 [019 专注记录汇总查询](supabase/migrations/019_focus_history_groups.sql)。

点击日历日期后，在当天的学习任务区可添加、编辑和完成任务。拖动任务到另一天，或在编辑表单里修改计划日期，即可改期。时光小屋按北京时间列出今天、逾期和未来的未完成任务，点击「开始专注」会把本次计时关联到任务。跨零点会重新查询这些分组。

### 重要日记录

「还有多久到」用于未来日期，也可设置每年重复。未重复的过往日期归在折叠的「已过」组。「已经走了多久」从起算日累计自然日，并在达成 100、365、1000 天或整周年的当天显示标记。重要日按设备上的本地日期计算。2 月 29 日在平年的对应日期为 2 月 28 日。

类型选择「其他」时，可填写最多 20 字的自定义名称。该名称随本条重要日保存、显示在卡片标签上，并包含在备份中。留空则显示「其他」。

| 文案位置 | 文件 | 当前文案 |
| --- | --- | --- |
| 区块标题、添加按钮、空状态 | [ImportantDaysPanel.vue](src/components/important-days/ImportantDaysPanel.vue#L101) | 重要日记录、添加重要日、还没有重要日记录 |
| 新增和编辑表单、名称字段、提交 | [ImportantDayForm.vue](src/components/important-days/ImportantDayForm.vue#L57) | 添加重要日、编辑重要日、日子名称、保存重要日 |
| 操作结果提示 | [ImportantDaysPanel.vue](src/components/important-days/ImportantDaysPanel.vue#L68) | 已添加、已更新、已归档、已恢复、已删除 |
| 删除操作和确认 | [ImportantDayCard.vue](src/components/important-days/ImportantDayCard.vue#L39)、[ImportantDaysPanel.vue](src/components/important-days/ImportantDaysPanel.vue#L127) | 删除重要日、确认删除 |
| 首页快捷卡、动态名称 | [DashboardPage.vue](src/pages/DashboardPage.vue#L28) | 习惯打卡 · 重要日记录、重要日 |
| 岁月循记区块入口和当日相关记录标签 | [HabitsPage.vue](src/pages/HabitsPage.vue#L60) | 重要日 |

变更也涉及 [自然日、年度重复、排序和里程碑函数](src/lib/importantDays.js)、[原记录的读写和分页](src/lib/data.js)、[备份字段](src/lib/backup.js) 和 [012 数据库迁移](supabase/migrations/012_important_days.sql)。[ImportantDayCard.vue](src/components/important-days/ImportantDayCard.vue#L62) 定义了五类日子的配色。

观影、旅行和情谊支持多选上传、排序、图片说明与大图预览。影片海报和书籍封面使用独立的链接字段，旧旅行图片链接继续可用。照片默认保存在私有 Storage，手机和电脑即开版保存在浏览器中。部署与改动文件见 [图片功能说明](PHOTO_CHANGES.md)。

## 5. 栏目名称与人间留味

按[迁移顺序](DATA_LAYER.md)执行尚未上线的 SQL。已执行到 014 的 Supabase 项目，发布新版前执行 [015 情谊自定义类型](supabase/migrations/015_social_custom_types.sql)。

「人间留味」按记录日期倒序，每页 30 条。点击参与人可查看与该人的全部记录。历史人名补全包含本账户已归档的记录。点选「日期 · 本月」后，列表总数与「本月记录」一致。统计在当前类型、参与人和归档视图内聚合，本年常往来人数按每人出现次数取前三。「今年见面」汇总选中亲友的聚餐和见面，费用只汇总有填写的金额。

新建或编辑情谊记录时，选择「其他」可填写最多 20 字的自定义类型，例如「探望」。保存后列表和详情显示该名称，留空显示「其他」。自定义名称随本条记录保存，可通过「其他」筛选，并随 JSON 备份导入导出。

| 改名或功能位置 | 文件与变更 |
| --- | --- |
| 顶部导航、手机菜单、备份反馈 | [App.vue 第 31 行](src/App.vue#L31)。导航统一使用时光小屋、岁月循记、万象留痕 |
| 首页快捷卡、今日动态与新增记录入口 | [DashboardPage.vue 第 26 行](src/pages/DashboardPage.vue#L26)。描述为「阅读·运动·观影·旅行·情谊」，动态含人间留味 |
| 栏目标题和跨模块标签 | [StudyPage.vue 第 190 行](src/pages/StudyPage.vue#L190)、[HabitsPage.vue 第 60 行](src/pages/HabitsPage.vue#L60)与[第 336 行](src/pages/HabitsPage.vue#L336) |
| 五卡入口与副标题 | [RecordsPage.vue 第 7 行](src/pages/RecordsPage.vue#L7)、[recordKinds.js 第 3 行](src/components/records/recordKinds.js#L3)。手机第五卡跨两列 |
| 面包屑、返回和空状态 | [RecordDetailPage.vue 第 230 行](src/pages/RecordDetailPage.vue#L230)与[第 365 行](src/pages/RecordDetailPage.vue#L365)、[SocialPage.vue 第 161 行](src/pages/SocialPage.vue#L161) |
| 页面标题、路由与旧链接 | [main.js 第 16 行](src/main.js#L16)、[edgeone.json 第 4 行](edgeone.json#L4) |
| 情谊表单、预览、操作 | [SocialEditor.vue](src/components/records/SocialEditor.vue)、[SocialCard.vue](src/components/records/SocialCard.vue)、[SocialPage.vue](src/pages/SocialPage.vue)。复用 [PhotoUploader.vue](src/components/records/PhotoUploader.vue)、[PhotoGrid.vue](src/components/records/PhotoGrid.vue)、[Lightbox.vue](src/components/records/Lightbox.vue)与[照片载入逻辑](src/components/records/useRecordPhotos.js) |
| 共用照片、筛选与数据读写 | [data.js 第 239 行](src/lib/data.js#L239)、[socialRecords.js](src/lib/socialRecords.js)、[photoRecords.js](src/lib/photoRecords.js)、[demo-statistics.js](src/lib/demo-statistics.js)、[RecordCard.vue](src/components/records/RecordCard.vue) |
| JSON 模块 key | [backup.js 第 182 行](src/lib/backup.js#L182)、[014 迁移](supabase/migrations/014_wanxiang_backup_and_reports.sql)。导出为 `modules.wanxiang`，导入兼容旧分组与旧平铺格式 |

## 6. 星愿罐

登录后打开动态首页左上角菜单，选择「星愿罐」。日期可以留空，届时归入「随缘待实现」。指定月份以北京时间该月最后一天为止，跨到下月就移入「已到期」。统计条含归档愿望。分类筛选覆盖全部五组，每组每页 30 条。

可随时「记一笔」并上传最多九张照片。点击卡片打开时间线，照片可放大查看，文字与照片可分别编辑。标记实现可同时记录感受与照片，也可留空确认。「暂时放下」会将愿望移入「已归档」，取消归档后恢复为待实现。

已执行到 015 的 Supabase 项目，发布前执行 [016 星愿罐迁移](supabase/migrations/016_wishlist.sql)。日志照片放在私有 `wishlist-images`，上传的封面放在私有 `wishlist-covers`。线上愿望通过 Supabase 同步，即开版数据保存在当前浏览器。现有 JSON 备份覆盖学习、习惯、重要日和万象留痕。

| 改动位置 | 文件 |
| --- | --- |
| 首页下拉菜单与登录路由 | [App.vue](src/App.vue)、[main.js](src/main.js) |
| 分组、筛选、统计、详情和确认流程 | [WishlistPage.vue](src/pages/WishlistPage.vue)、[wishlist.css](src/pages/wishlist.css) |
| 愿望卡片与移动端三点菜单 | [WishCard.vue](src/components/wishlist/WishCard.vue)、[WishActions.vue](src/components/wishlist/WishActions.vue) |
| 新增、编辑、记一笔与实现弹窗 | [WishEditor.vue](src/components/wishlist/WishEditor.vue) |
| 时间线与照片预览 | [WishTimeline.vue](src/components/wishlist/WishTimeline.vue)、[WishPhotos.vue](src/components/wishlist/WishPhotos.vue)，复用 PhotoGrid、Lightbox 和 PhotoUploader |
| 随机翻卡 | [WishRandom.vue](src/components/wishlist/WishRandom.vue) |
| 日期、校验、本地保存及云端读写 | [wishlist.js](src/lib/wishlist.js)、[wishlistData.js](src/lib/wishlistData.js) |
| 建表、索引、RLS、Storage、统计和实现事务 | [016 星愿罐迁移](supabase/migrations/016_wishlist.sql) |

## 7. 朝夕簿

登录后从动态首页左上角菜单进入朝夕簿，入口位于星愿罐之后。通过「写今天」或日历选择归属日，也可用时间线打开原篇。每个账户每天一篇，标题留空时用日期作为卡片标题。

编辑器支持换行、Markdown 加粗和列表，按正文中的汉字和英文单词计数。输入后先保留当前账户的本机草稿，停笔 10 秒或页面隐藏时同步。同步成功会清除这份本机副本。另一设备已更新该日时，编辑器保留本机草稿，可复制后再载入最新版本。即开版数据按文件位置保存在当前浏览器。

日历实心点标记未归档日记。归档后可恢复，归档期间从时间线、日历和日记统计中移除。连续天数从北京时间今天往前计算，遇到空缺停止。搜索高亮标题和正文摘要中的匹配词，时间线与归档区每页 30 篇。

日记默认私密，照片使用私有 `diary-images`。主动允许后，个人首页今日动态只显示「写了一篇日记」。首页统计和全站 JSON 备份的范围沿用既有模块。

已执行到 016 的 Supabase 项目，发布新版前执行 [017 朝夕簿迁移](supabase/migrations/017_diary.sql)。

| 改动位置 | 文件 |
| --- | --- |
| 首页专属入口与登录守卫 | [App.vue](src/App.vue)、[main.js](src/main.js) |
| 时间线、日历、搜索与归档 | [DiaryPage.vue](src/pages/DiaryPage.vue)、[DiaryCard.vue](src/components/diary/DiaryCard.vue)、[DiaryCalendar.vue](src/components/diary/DiaryCalendar.vue)、[DiaryHighlight.vue](src/components/diary/DiaryHighlight.vue)、[diary.css](src/pages/diary.css) |
| 全屏编辑、心情、天气与自动保存 | [DiaryEditor.vue](src/components/diary/DiaryEditor.vue)、[DiaryMoodWeather.vue](src/components/diary/DiaryMoodWeather.vue)、[diaryIcons.js](src/components/diary/diaryIcons.js)、[useDiaryAutosave.js](src/components/diary/useDiaryAutosave.js) |
| 字数、Markdown、日记数据与浏览器草稿 | [diary.js](src/lib/diary.js)、[diaryData.js](src/lib/diaryData.js) |
| 固定今日动态提示 | [DashboardPage.vue](src/pages/DashboardPage.vue)、[data.js](src/lib/data.js)、[demo-statistics.js](src/lib/demo-statistics.js) |
| 照片压缩、上传与长按预览 | [PhotoUploader.vue](src/components/records/PhotoUploader.vue)、[PhotoGrid.vue](src/components/records/PhotoGrid.vue)、[photoRecords.js](src/lib/photoRecords.js)，复用 Lightbox 与照片清理队列 |
| 建表、索引、RLS、统计、搜索与日历 SQL | [017 朝夕簿迁移](supabase/migrations/017_diary.sql) |

## 8. 个人资料与生日问候

动态首页右上角头像和左上角下拉菜单都可进入个人资料。「设置」直接跳到偏好区。个人资料页的主题选择会立即预览，点击「保存资料」后同步主题和时长格式。导航栏的主题快捷按钮会直接保存主题。即开版将资料、头像和偏好保存在当前浏览器。

头像从原图片中央裁切，输出 400 × 400 且不超过 100 KB，优先 WebP，编码不支持时尝试 JPEG。线上头像通过公开链接读取，`avatars/{user_id}/avatar.webp` 仅本人可写。选择「使用默认」会清空资料中的头像地址，下一次上传可覆盖原文件。

注册当日计为第 1 天。记录总数统计当前账号未归档的专注、任务、习惯、打卡、重要日、万象留痕和愿望。朝夕簿单独统计。

生日以北京时间的月日判断，2 月 29 日在平年于 2 月 28 日生效。生日问候区的背景有流星雨，设备开启减少动态效果时显示静态星光。关闭问候后，当前浏览器当天恢复日常问候。生日字段仅供本人在资料页查看及首页问候判断。修改密码使用 Supabase Auth 的登录会话，若项目启用了额外验证，可在弹窗按提示验证邮箱或当前密码。[Supabase 密码安全文档](https://supabase.com/docs/guides/auth/password-security)

已执行到 017 的 Supabase 项目，发布前执行 [018 个人资料迁移](supabase/migrations/018_profiles.sql)。

| 改动位置 | 文件 |
| --- | --- |
| 首页头像、菜单与鉴权路由 | [App.vue](src/App.vue)、[main.js](src/main.js) |
| 资料、偏好、注册天数与保存条 | [ProfilePage.vue](src/pages/ProfilePage.vue)、[profile.css](src/pages/profile.css) |
| 头像、裁切压缩与密码确认 | [ProfileAvatar.vue](src/components/profile/ProfileAvatar.vue)、[avatarImage.js](src/lib/avatarImage.js)、[PasswordDialog.vue](src/components/profile/PasswordDialog.vue)、[supabase.js](src/lib/supabase.js) |
| 生日问候、隐私与跨零点 | [HomeGreeting.vue](src/components/profile/HomeGreeting.vue)、[DashboardPage.vue](src/pages/DashboardPage.vue)、[profile.js](src/lib/profile.js)，复用 [taskClock.js](src/lib/taskClock.js) |
| 昵称、头像和全局偏好状态 | [profileData.js](src/lib/profileData.js)、[StudyPage.vue](src/pages/StudyPage.vue)、[StudyTimerPanel.vue](src/components/study/StudyTimerPanel.vue)、[RecordDetailPage.vue](src/pages/RecordDetailPage.vue)、[RecordCard.vue](src/components/records/RecordCard.vue)、[TaskRow.vue](src/components/tasks/TaskRow.vue) |
| 建表、RLS、注册触发器、头像桶与记录计数 | [018 个人资料迁移](supabase/migrations/018_profiles.sql) |

## 9. 时长显示

[formatDuration](src/utils/format.js#L1) 接受秒数并返回含 `text` 的对象。智能模式按整分向下取整，90 秒显示「1分」，3600 秒显示「1时」，5100 秒显示「1时25分」，不足一分显示「0分」。始终时分模式保留两个单位，例如「0时48分」「1时0分」。存储、聚合和计时进度沿用原有数值，表盘精确到秒，结束确认使用账号的时分偏好。

| 替换位置 | 改动文件 |
| --- | --- |
| 统一格式化及账号模式 | [format.js](src/utils/format.js)、[profileData.js](src/lib/profileData.js)、[profile.js](src/lib/profile.js)、[dates.js](src/lib/dates.js) |
| 首页今日时长、月趋势总量、今日动态 | [DashboardPage.vue](src/pages/DashboardPage.vue) |
| 时光小屋四项统计、正倒计时分项和专注记录 | [StudyPage.vue](src/pages/StudyPage.vue) |
| 专注与运动图表的提示、数据表及最高值 | [ChartPanel.vue](src/components/ChartPanel.vue)。纵轴采用 `h/m`，如 `1.5h`、`30m` |
| 任务累计、结束或切换模式确认、后台时长和计时提示 | [TaskRow.vue](src/components/tasks/TaskRow.vue)、[StudyTimerPanel.vue](src/components/study/StudyTimerPanel.vue)、[useStudyTimer.js](src/components/study/useStudyTimer.js) |
| 运动汇总和记录、时长输入、偏好示例、示例及旧备份提示 | [RecordDetailPage.vue](src/pages/RecordDetailPage.vue)、[RecordCard.vue](src/components/records/RecordCard.vue)、[RecordEditor.vue](src/components/records/RecordEditor.vue)、[ProfilePage.vue](src/pages/ProfilePage.vue)、[HabitEditor.vue](src/components/habits/HabitEditor.vue)、[data.js](src/lib/data.js)、[backup.js](src/lib/backup.js) |

## 10. 回望月报与年报

登录后从动态首页左上菜单进入「回望」。默认打开上个月。左右箭头切换周期，「查看年度报告」打开所选月份对应的年份。「生成图片」可预览和保存带水印的完整 PNG。「导出数据」保存当前报告及对比期的汇总 JSON。

**发布**　已执行到 019 的 Supabase 项目先执行 [020_review_reports.sql](supabase/migrations/020_review_reports.sql)，再发布同版本前端。每次读取调用一次 `review_report(p_start, p_annual)`。该函数使用登录用户权限，比较期只返回五项总量及活动次数。内存缓存按账号、月份或年份区分，有效期 30 秒，保存、归档、删除或回到前台时刷新。即开版从当前浏览器的数据计算同一组指标。

**统计口径**

- 月报的愿望主数字按当月许下或实现的愿望去重。实现数按实现时刻归入北京时间对应的月份，可包含往年许下的愿望。年度实现率按本年许下的愿望中，截至年末已实现的比例计算。
- 专注日均以有专注记录的天数为分母。番茄完成率只统计有计划时长的记录。报告中 4500 秒显示为「1 小时 15 分」。年度图保留十二个月，本年度高低月只比较已经开始的月份，并列月份一起标注。
- 习惯达成率按现有习惯面板的频次及分周取整规则求各习惯百分比，再取平均。年目标为各月目标之和。连续纪录统计周期内同一习惯连续打卡或连续写日记的自然日。
- 全部五大模块采用未归档数据。最活跃日期按专注、打卡、五类生活记录、日记、许愿及实现事件合计，并列取较早日期。旅行按目的地统计，带「·」的名称取其前面的城市。心情占比按填写了心情的日记计算。关键词汇总专注、打卡和万象留痕的记录标签，日记的私人标签、标题和正文均不进入报告。

**改动文件**

| 功能 | 路径 |
| --- | --- |
| 首页菜单、登录路由 | [App.vue](src/App.vue)、[main.js](src/main.js) |
| 周期切换、两个视图、五格和文案 | [ReportPage.vue](src/pages/ReportPage.vue)、[MonthlyReview.vue](src/components/report/MonthlyReview.vue)、[AnnualReview.vue](src/components/report/AnnualReview.vue)、[ReviewNumbers.vue](src/components/report/ReviewNumbers.vue)、[presentation.js](src/components/report/presentation.js) |
| 数据库聚合、即开版计算、数据读写及缓存失效 | [020_review_reports.sql](supabase/migrations/020_review_reports.sql)、[data.js](src/lib/data.js)、[review.js](src/lib/review.js)、[reviewCache.js](src/lib/reviewCache.js)、[diaryData.js](src/lib/diaryData.js)、[wishlistData.js](src/lib/wishlistData.js) |
| 图表、时长格式与导出 | [ChartPanel.vue](src/components/ChartPanel.vue)、[format.js](src/utils/format.js)、[export.js](src/components/report/export.js) |
| 数据及测试说明 | [DATA_LAYER.md](DATA_LAYER.md)、本 README；工作区检查脚本 `work/test-review.mjs` 和 `work/test-review-browser.mjs` |

## 11. 阴阳历与日历

点击日期输入上的「公历」或「农历」切换。选好日期后，切换历法会选中对应的同一天。生日及按年倒计时的重要日允许只填公历月日。好友生日可在「重要日」中选择对应类型。只填月日的生日按当年历法显示，2 月 29 日遇平年按 2 月 28 日处理。农历闰月可选仅在对应闰月的年份显示下一次发生日期，默认在无对应闰月时沿用普通月份。农历小月没有三十时按该月廿九处理。

点击岁月循记或朝夕簿的年月标题，即可跳转到其他月份。两个入口分别保存上次浏览的月份。「回到今天」清除相应记忆。岁月循记切换月份后，点日期可查看学习任务、打卡、重要日和其他记录。任务状态、完成时间及日历进度都来自任务仓库。

重要日沿用 `entries.kind = 'countdown'`，日期元数据位于 `payload.calendar_date`。普通记录相应使用 `calendar_date` 与 `end_calendar_date`，支持出发和返程等两个日期。资料、任务、情谊、日记和愿望使用各自的 JSON 字段。字段组含 `date_type`、`solar_date`、`lunar_year`、`lunar_month`、`lunar_day`、`lunar_is_leap`、`repeat_type`。旧版 `repeat_type = 'none'` 映射为字段组内的 `once`。公历索引列保持原日期口径。生日显示、下一次发生日期和任务逾期均按北京时间判断。

当前即开版使用浏览器本机存储。Supabase 环境应用 [021 阴阳历迁移](supabase/migrations/021_chinese_calendar.sql) 后发布同版本前端。

| 改动 | 文件 |
| --- | --- |
| 阴阳历换算、日期与年月组件 | [chinadate.js](src/utils/chinadate.js)、[DatePickerWithCalendar.vue](src/components/DatePickerWithCalendar.vue)、[MonthJump.vue](src/components/MonthJump.vue)、`package.json`、`package-lock.json` |
| 生日与重要日 | `ProfilePage.vue`、`DashboardPage.vue`、`profile.js`、`profileData.js`、`importantDays.js`、`components/important-days/` |
| 岁月循记、任务、迁移与备份 | `HabitsPage.vue`、`CalendarDayTasks.vue`、`TaskForm.vue`、`TaskRow.vue`、`taskRecords.js`、`data.js`、`backup.js`、`021_chinese_calendar.sql` |
| 朝夕簿 | `DiaryPage.vue`、`DiaryCalendar.vue`、`DiaryEditor.vue`、`useDiaryAutosave.js`、`diary.js`、`diaryData.js` |
| 其他日期入口与展示 | `App.vue`、`StudyPage.vue`、`RecordDetailPage.vue`、`RecordEditor.vue`、`RecordCard.vue`、`SocialEditor.vue`、`SocialCard.vue`、`socialRecords.js`、`WishEditor.vue`、`WishCard.vue`、`wishlist.js` |
| 即开版构建与验收 | `work/validated-build/build-open-direct.mjs`、`work/test-chinadate.mjs`、`work/test-important-days.mjs`、`work/test-shared-tasks.mjs` |

## 12. 页头与日历文案

| 改动 | 文件 |
| --- | --- |
| 共用页头、紫色标签行、返回键和右侧操作插槽 | [PageHeader.vue](src/components/PageHeader.vue) |
| 万象留痕、星愿罐、朝夕簿标签行 | [RecordsPage.vue](src/pages/RecordsPage.vue)、[WishlistPage.vue](src/pages/WishlistPage.vue)、[wishlist.css](src/pages/wishlist.css)、[DiaryPage.vue](src/pages/DiaryPage.vue) |
| 五个万象留痕子页面页头，返回通过 `/liuyin` 跳到万象留痕首页 | [RecordDetailPage.vue](src/pages/RecordDetailPage.vue)、[SocialPage.vue](src/pages/SocialPage.vue)、[recordKinds.js](src/components/records/recordKinds.js) |
| 岁月循记页头、日历卡标题、日期区和标记说明、选日提示 | [HabitsPage.vue](src/pages/HabitsPage.vue) |
| 任务拖动提示、朝夕簿日历辅助名称 | [TaskRow.vue](src/components/tasks/TaskRow.vue)、[DiaryCalendar.vue](src/components/diary/DiaryCalendar.vue) |

展示层旧称检查覆盖可见文案、`aria-label`、`title`、路由标题和页面操作提示。卡片副标题为「选择日期查看当日记录」。
