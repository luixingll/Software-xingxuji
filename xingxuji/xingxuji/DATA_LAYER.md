# 星序集统一数据层 · V2

## 迁移顺序

正式版 V1 使用 `public.entries` 存储各模块记录。本次对这张表执行原地迁移，保留记录 ID、账户、父子关系、原始创建时间和更新时间。数据库继续通过 `auth.uid()` 按账户隔离。

| 顺序 | 文件 | 内容 |
| --- | --- | --- |
| 新项目先执行 | [001_xingxuji.sql](supabase/migrations/001_xingxuji.sql) | 初始表和 RLS |
| 1 | [002_unified_records.sql](supabase/migrations/002_unified_records.sql) | ALTER、历史回填、约束、索引和模块视图 |
| 2 | [003_record_statistics.sql](supabase/migrations/003_record_statistics.sql) | 数据库统计、日历分页和批量归档 |
| 3 | [004_grouped_backup.sql](supabase/migrations/004_grouped_backup.sql) | V2 分组备份和 V1 兼容导入 |
| 4 | [005_habit_windows.sql](supabase/migrations/005_habit_windows.sql) | 习惯时间窗口、打卡、统计与确认删除 |
| 5 | [006_habit_backup.sql](supabase/migrations/006_habit_backup.sql) | V2 备份增加打卡窗口及准时结果 |
| 6 | [007_calendar_checkins.sql](supabase/migrations/007_calendar_checkins.sql) | 日历打卡状态聚合和当日跨模块明细 |
| 7 | [008_record_photos.sql](supabase/migrations/008_record_photos.sql) | 观影和旅行的照片字段、私有存储、权限和清理队列 |
| 8 | [009_photo_backup.sql](supabase/migrations/009_photo_backup.sql) | V2 备份保留照片说明、存储路径与海报 |
| 9 | [010_shared_tasks.sql](supabase/migrations/010_shared_tasks.sql) | 唯一可写的 `tasks` 表、原任务迁移、RLS、专注关联和两处查询 |
| 10 | [011_task_backup.sql](supabase/migrations/011_task_backup.sql) | 任务与专注关联备份、首页动态和旧任务归档 |
| 11 | [012_important_days.sql](supabase/migrations/012_important_days.sql) | 重要日的类型、年度重复、双模式排序与备份 |
| 12 | [013_social_records.sql](supabase/migrations/013_social_records.sql) | 情谊物理表、索引、RLS、私有照片桶、人名补全与统计 |
| 13 | [014_wanxiang_backup_and_reports.sql](supabase/migrations/014_wanxiang_backup_and_reports.sql) | 万象留痕备份分组、首页动态和日历接入 |
| 14 | [015_social_custom_types.sql](supabase/migrations/015_social_custom_types.sql) | 情谊记录的自定义类型、字段校验与备份兼容 |
| 15 | [016_wishlist.sql](supabase/migrations/016_wishlist.sql) | 星愿罐两表、权限、私有照片、聚合分页与实现事务 |
| 16 | [017_diary.sql](supabase/migrations/017_diary.sql) | 朝夕簿、每天一篇、隐私、私有照片、聚合统计与日历搜索 |
| 17 | [018_profiles.sql](supabase/migrations/018_profiles.sql) | 个人资料、注册补建、公开头像的所有者写入权限与个人记录计数 |
| 18 | [019_focus_history_groups.sql](supabase/migrations/019_focus_history_groups.sql) | 专注历史按任务与科目标签分组，数据库求和、归档范围与分页 |
| 19 | [020_review_reports.sql](supabase/migrations/020_review_reports.sql) | 月度和年度回望、上期对比、愿望两条日期索引 |
| 20 | [021_chinese_calendar.sql](supabase/migrations/021_chinese_calendar.sql) | 阴阳历字段组、旧日期回填、任务完成状态与当日记录查询 |
| 21 | [022_password_recovery_limits.sql](supabase/migrations/022_password_recovery_limits.sql) | 找回密码请求的服务端冷却与每邮箱滚动限流 |

已执行过 001 的项目从 002 开始，每个文件完整执行一次。先导出 V1 备份，随后连续执行迁移并部署同版本前端。V1 已打开的页面需要刷新，V1 的专注和运动表单仍会写旧分钟列。

## 字段说明

日历与学习待办都读写 `tasks`。旧任务原地保留 ID 并迁出 `entries`，计划日优先继承旧截止日期，未设截止日则继承原记录日期。旧 `completed` 改为 `done`，已完成时间使用旧记录的最后更新时间。任务完成与撤销完成会由数据库维护 `completed_at`。

日历标记由 `task_calendar_marks` 按 `plan_date` 聚合。`task_page('day', 日期)` 查询当天所有未归档任务，`today`、`overdue`、`future` 只查询 `pending`。累计专注按 `entries.task_id` 汇总未归档的专注秒数，`tasks.linked_study_id` 指向最近一条关联专注。「今天」用北京时间计算，页面进入、00:00:05 和恢复前台时重新查询，不修改任务状态和计划日。

重要日保存在 `entries` 表，记录类别为 `countdown`。名称使用 `title`，原始日期使用 `end_date`，模式使用 `mode`。迁移 012 添加 `type` 和 `repeat_type`，旧记录默认其他类型、一次性倒计时。迁移 021 接入阴阳历字段组，当前日历和重要日卡片使用统一换算工具，备份保留原日期及重复方式。

| 字段 | 类型与默认值 | 约定 |
| --- | --- | --- |
| `user_id` | `uuid NOT NULL`，当前 JWT 用户 | 记录归属，读写受 RLS 限制 |
| `id`、`kind` | `uuid`、`text` | 记录标识、模块类型 |
| `record_date` | `date NOT NULL`，北京时间当天 | 业务日期。专注历史按创建时间转北京时间回填，打卡和其他模块保留已保存的业务日期。列表、打卡、时长统计用此字段 |
| `created_record_date` | 生成列 `date NOT NULL` | 由 `created_at` 换算北京时间。今日新增与今日动态按此日期归属，补录过去的阅读或运动当日仍算一次新增 |
| `created_at`、`updated_at` | `timestamptz NOT NULL` | 创建时间、更新时间和同日排序 |
| `duration_sec` | `integer NOT NULL DEFAULT 0` | 专注和运动的时长，单位秒。旧 `duration` 为分钟，按 `round(coalesce(duration, 0) * 60)` 回填；V1 备份也接受 `duration_min` |
| `duration_min` | 生成列 `numeric` | 展示时由秒换算。旧 `duration` 列保留为同样的只读分钟别名 |
| `mode` | `text NOT NULL DEFAULT 'countdown'` | `countdown` 倒计时，`countup` 正计时。历史专注按原番茄钟归为倒计时 |
| `planned_sec` | `integer NOT NULL DEFAULT 0` | 计划时长，单位秒。历史专注缺少计划时长，用 0 表示 |
| `is_completed` | `boolean NOT NULL DEFAULT false` | 专注是否完成。V1 番茄钟仅保存完成记录，因此旧专注回填为真 |
| `end_reason` | `text NOT NULL DEFAULT 'manual'` | `auto` 自动完成、`manual` 手动结束、`abandoned` 中止。历史番茄钟回填为 `auto` |
| `is_archived` | `boolean NOT NULL DEFAULT false` | 常规查询和所有统计使用 `false`，归档恢复页查询 `true` |
| `archived_at` | `timestamptz` | 归档时间，数据库随归档状态同步维护 |
| `end_date` | `date`，可空 | 截止日或结束日，用于日历上的到期、读完、返程标记 |
| `parent_id` | `uuid`，可空 | 打卡指向同账户的习惯，同一习惯同一业务日期最多一条打卡 |
| `check_window_start`、`check_window_end` | `time`，成对填写或留空 | 习惯保存当前的北京时间窗口，带窗口的打卡保存当时的窗口。起止包含边界，不跨午夜 |
| `check_time` | `timestamptz`，打卡时设置 | 数据库记录实际打卡时刻；迁移根据旧记录的 `created_at` 回填 |
| `is_on_time`、打卡的 `status` | `boolean`、`text`，可空 | 按时为 `true` / `on_time`，超时或补打过去日期为 `false` / `late`。无窗口和迁移前的记录不判定准时 |
| 习惯 `payload` | JSON | `frequency` 为每周目标天数（7 表示每天），`icon` 为图标，`reminder_enabled` 为提醒偏好 |
| `title`、`status`、`notes`、`tags`、`payload` | 沿用 V1 | 记录名称、状态、备注、标签、各模块专属信息 |

`study_record`、`habit`、`habit_checkins`、`book`、`sport`、`movie`、`travel` 是带 `security_invoker` 的只读视图，对应统一表里的 `focus`、`habit`、`checkin`、`book`、`exercise`、`movie`、`trip`。既有的 `task` 和 `countdown` 也使用相同字段。物理表用 `(user_id, kind, is_archived, record_date DESC, id DESC)` 支持各模块分页，并设置 `idx_study_user_date` 与 `idx_study_user_mode` 专注索引。

## 统计 SQL

查询由登录会话调用，数据库按当前账户聚合。北京时间的星期一是本周起始日。今日、本周、本月与累计都返回总秒数、正计时秒数、倒计时秒数。番茄完成率的分子和分母都要求 `planned_sec > 0`，分子还要求 `is_completed`。没有符合条件的记录时，页面显示「—」。

```sql
select public.focus_stats_v2();
select public.dashboard_stats_v2(1);
select public.book_stats_v2();
select public.exercise_stats_v2(date '2026-11-01');
select public.habit_stats_v3(date '2026-11-01', date '2026-11-16', array[]::uuid[]);
select public.calendar_stats_v3(date '2026-11-01', date '2026-11-30');
select public.calendar_day_v3(date '2026-11-16', 1);
select public.social_overview(date '2026-11-20', null, '小林', false, false, 1);
select public.social_people('林');
```

首页调用的 `dashboard_stats_v2` 直接使用 `focus_stats_v2` 的结果，自习页也使用同一函数。今日打卡按 `habit_checkins.record_date` 计数。今日新增统计阅读、运动、观影、旅行和情谊。今日动态按创建时间倒序，包含当日新增的专注、任务、习惯、打卡、重要日及五类生活记录。常规列表每页 30 条，默认当天及之前 29 天，可以调整或清空筛选范围。情谊列表可切换全部或本月。

`social_overview` 使用 `record_date` 匹配月份和年份。列表总数与本月条数使用相同的类型、参与人和归档条件。查询「今年见面」按当前参与人统计聚餐和见面，取这些记录的最大日期。「常往来」按今年已筛选记录中的人名计数。花费使用数据库的 `SUM(cost)`，未填写时结果为空，零元仍计入。人名补全按最近记录日期返回本账户至多 16 个匹配姓名。

习惯的连续天数按没有间断的打卡日期计算；当天尚未打卡时，当前连续仍可由昨天接续。月度分子为当月打卡天数，分母按习惯有效日期及每周频次计算。每周以周一开始，部分周按天数比例折算，向上取整。准时率的分子为准时打卡天数，分母为全部打卡天数。旧记录仍计入打卡天数，不因后来补设窗口而判为准时或超时。两色进度条只对带准时结果的记录做区分。

归档只更新习惯的归档状态，历史打卡仍可在日历中查看。删除前用 `habit_checkin_count` 查询全部关联打卡数量；确认后 `delete_habit` 复查数量并通过同账户外键级联删除。期间数量发生变化时需重新确认。

迁移 021 的当日记录按 `record_date` 读取打卡和万象留痕，每页 30 条。学习任务与重要日使用各自的记录数据，页面按学习任务、习惯打卡、重要日和其他记录分组展示。

`calendar_stats_v3` 返回每个有记录或未打卡提醒的日期、记录总数 `count` 和 `checkins` 中的 `onTime`、`late`、`ordinary`、`missed`。没有时间窗口或迁移前未判定的打卡属于 `ordinary`。`missed` 只统计北京时间今天已过窗口且没有打卡的有效习惯，由查询即时判断，不写入记录或计入 `count`。同一天有不同状态时，日历同时显示对应标记。

## 导入与导出

导出包含当前账户所有模块和归档记录。V2 的 `modules` 分组为 `study_record`、`task`、`habit`、`habit_checkins`、`countdown`、`wanxiang`。`wanxiang` 内含 `book`、`sport`、`movie`、`travel`、`social`。导入兼容旧 V2 的 `liuyin` 和平铺格式，以及 V1 的 `{version: 1, entries: [...]}`。数据库 RPC 是 `export_records_backup()` 和 `import_records_backup(p_backup)`。

新版 V2 还导出习惯窗口、实际打卡时刻和历史准时结果。旧 V2 文件无这些字段时仍可导入；导入时不会仅因文件缺字段而清空现有窗口或准时结果。

文件先经过版本和字段检查，再在单次事务中合并。匹配优先使用同账户 ID，也会按当前账户、业务日、模块及关键字段识别不同 ID 的重复记录。标题和作者等匹配字段忽略首尾空格和大小写。习惯合并后，子打卡会指向保留下来的习惯。较新的更新时间决定是否覆盖；重复导入同一文件不会重复增加记录。

| 模块 | 除业务日以外的去重字段 |
| --- | --- |
| 专注 | 任务名、创建时间、计时方式 |
| 运动 | 运动名、创建时间 |
| 阅读 | 书名、作者 |
| 观影 | 影片名、导演、创建时间 |
| 情谊 | 标题、类型、创建时间 |
| 旅行、待办、倒计时 | 名称、结束日期 |
| 习惯 | 习惯名称 |
| 打卡 | 合并后的习惯 ID |

## 验收口径

- 旧专注的 1 分钟回填为 60 秒，页面显示「1分」。
- 北京时间 07:00 的创建时间即使对应前一日 UTC，也归到北京时间当天。
- 归档昨日专注会减少累计，以及包含昨日的本周或本月。今日专注保持原值；周一归档上周日的记录不会影响本周。
- 今日新增计五类生活记录，今日动态同时包含其他模块当天新增的记录。
