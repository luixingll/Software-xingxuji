# 观影、旅行和情谊照片

在「万象留痕」打开「影里观心」「远途撷风」或「人间留味」，新增或编辑记录即可多选照片。观影和情谊最多 9 张，旅行最多 12 张。可拖动照片排序，也可用前移和后移按钮。点击缩略图查看大图，使用左右键或箭头切换，用 Esc 关闭。桌面可滚轮缩放，手机可用缩放按钮。通过「查看详情」打开完整相册，影片海报作为独立的竖版图片显示。

上传前由浏览器将图像缩至最长边 1600 px，编码为不超过 500 KB 的 WebP。处理期间显示进度和占位，失败的照片可以单独重试。浏览器需要支持 Canvas 的 WebP 编码。添加照片成功后再保存记录。编辑时移除已保存的照片，保存成功才清理文件，取消编辑会保留原照片。两个即开版的上传文件保存在浏览器 IndexedDB；同一浏览器、同一文件位置继续使用时保留本机数据。

## 部署

按 [迁移顺序](DATA_LAYER.md)执行尚未上线的迁移后发布前端。`public.entries` 保存观影和旅行记录，`movie_record` 提供观影视图，`public.social_record` 保存情谊记录。照片存为 `{url, path, caption}` 数组，`poster_url` 是独立字段。三个模块各用一个私有 bucket，账户可为自己的文件生成短期预览链接。参考 [Supabase 私有 bucket](https://supabase.com/docs/guides/storage/buckets/fundamentals)。

删除记录或从记录移除照片时，数据库在同一事务登记清理任务。前端调用 Storage API 清理，完成后移除任务。联网失败时会在重新登录、切回页面或恢复联网后重试。参考 [Supabase 删除对象](https://supabase.com/docs/guides/storage/management/delete-objects)。

即开版 JSON 备份含本机照片文件。线上 JSON 备份含照片路径、说明和海报，恢复照片需要原账户的对应 Storage 文件仍可访问。备份中的外链仍按外链恢复。

## 改动文件清单

| 文件 | 变更 |
| --- | --- |
| `src/components/records/PhotoGrid.vue`、`Lightbox.vue` | 自适应照片网格、张数角标和大图查看 |
| `src/components/records/PhotoUploader.vue`、`RecordEditor.vue` | 多选、拖拽、说明、进度、失败重试与表单隔离 |
| `src/components/records/RecordCard.vue`、`src/pages/RecordDetailPage.vue`、`src/main.js` | 独立海报、卡片相册和完整详情路由 |
| `src/lib/compressImage.js`、`photoRecords.js`、`photos.js` | 压缩、字段与路径、Storage 和本机文件存取 |
| `src/lib/data.js`、`backup.js`、`localPhotoBackup.js`、`src/App.vue` | 记录读写、文件清理及重试、备份和恢复 |
| `supabase/migrations/008_record_photos.sql`、`009_photo_backup.sql` | 数据迁移、私有 bucket 和 RLS、照片清理队列与备份 |
| `README.md`、`DATA_LAYER.md`、`PHOTO_CHANGES.md` | 模块与部署说明 |
