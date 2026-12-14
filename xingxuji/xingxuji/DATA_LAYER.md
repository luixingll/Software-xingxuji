# 星序集统一数据层 · V2

## 迁移顺序

按 `supabase/migrations/` 的编号升级。原地迁移保留记录 ID、账号、父子关系和原始时间。已有库的分步发布顺序见 [部署说明](deploy/星序集-部署说明.md)。

## 字段说明

日历与学习待办都读写 `tasks`。旧任务原地保留 ID 并迁出 `entries`，计划日优先继承旧截止日期，未设截止日则继承原记录日期。旧 `completed` 改为 `done`，已完成时间使用旧记录的最后更新时间。任务完成与撤销完成会由数据库维护 `completed_at`。

日历标记由 `task_calendar_marks` 按 `plan_date` 聚合。`task_page('day', 日期)` 查询当天所有未归档任务，`today`、`overdue`、`future` 只查询 `pending`。累计专注按 `entries.task_id` 汇总未归档的专注秒数，`tasks.linked_study_id` 指向最近一条关联专注。「今天」用北京时间计算，页面进入、00:00:05 和恢复前台时重新查询，不修改任务状态和计划日。

重要日保存在 `entries` 表，记录类别为 `countdown`。名称使用 `title`，原始日期使用 `end_date`，模式使用 `mode`。迁移 012 添加 `type` 和 `repeat_type`，旧记录默认其他类型、一次性倒计时。迁移 021 接入阴阳历字段组，当前日历和重要日卡片使用统一换算工具，备份保留原日期及重复方式。

| 字段 | 类型与默认值 | 约定 |
| --- | --- | --- |
| `user_id` | `uuid NOT NULL`，当前 JWT 用户 | 记录归属，读写受 RLS 限制 |
| `id`、`kind` | `uuid`、`text` | 记录标识、模块类型 |
| `record_date` | `date NOT NULL`，北京时间当天 | 业务日期。专注历史按创建时间转北京时间回填，打卡和其他模块保留已保存的业务日期。列表、打卡、时长统计用此字段 |
| `created_record_date` | 生成列 `date NOT NULL` | 由 `created_at` 换算北京时间，用于兼容旧数据接口。现行首页按业务日期统计 |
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
select public.dashboard_stats_v3(1);
select public.dashboard_activity_page(1);
select public.book_stats_v2();
select public.exercise_stats_v2(date '2026-11-01');
select public.habit_stats_v3(date '2026-11-01', date '2026-11-16', array[]::uuid[]);
select public.calendar_stats_v3(date '2026-11-01', date '2026-11-30');
select public.calendar_day_v3(date '2026-11-16', 1);
select public.social_overview(date '2026-11-20', null, '小林', false, false, 1);
select public.social_people('林');
```

首页的 `dashboard_stats_v3` 复用 `focus_stats_v2`。今日留痕统计阅读、运动、观影、旅行、情谊和随笔。今日动态按北京时间业务日期收录，创建时间用于排序。待办使用 `plan_date`，日记使用 `entry_date`，其余记录使用 `record_date`。现行网页版分页入口为 `dashboard_activity_page`。常规列表每页 30 条，默认当天及之前 29 天，可以调整或清空筛选范围。情谊列表可切换全部或本月。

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
- 今日留痕计六类生活记录。补录过去业务日期的记录时，检查它归入对应日期。
