# 智能归档 · Phase 0 随笔

万象留痕的第六个入口「随笔」位于 `/wanxiang/essay`，支持列表、日期筛选、详情、编辑、归档、30 天回收站及照片。随笔会进入今日动态和岁月循记日历。JSON 导出的字段路径为 `modules.wanxiang.essay`。

## 部署与兼容

1. 部署云端前，在 Supabase 顺序应用 `037_essay_record.sql`。此迁移新增随笔产品表，设置本人读写权限，并更新日历、快照、缩略图与同步 RPC。启用 pg_cron 的实例每天清理到期随笔。
2. 发布新版网页前应用迁移。旧客户端的同步入口会排除随笔，新版使用包含随笔的入口。SQLite 升级会自动建表并重新读取云端同步账本，避免漏掉先前的随笔。
3. SQLite 快照可继续读取没有随笔表的旧版备份。新快照包含随笔及本地照片，云同步仅传输缩略图。

浏览器 SQLite 验证了列表、详情、编辑、照片、今日动态、快照和回收站。PostgreSQL 验证了账号隔离、日历、备份、照片绑定和双向同步投影。阶段交付包不含模型。

## 改动文件

- `src/pages/EssayPage.vue`、`src/components/records/{EssayEditor,EssayCard}.vue`、`src/components/records/recordKinds.js`、`src/pages/RecordsPage.vue`、`src/main.js`
- `src/lib/{essay,backup,data,photos,photoRecords}.js`、`src/repository/essay.ts`、`src/repository/types.ts`
- `src/repository/local/{db,backups,photoFiles,statistics,sync}.ts`、`src/repository/cloud/backup.ts`、`src/repository/local/migrations/003_essay.sql`
- `src/pages/{DashboardPage,HabitsPage,ArchiveSettingsPage}.vue`、`supabase/migrations/037_essay_record.sql`、管理快照的图片模块映射
