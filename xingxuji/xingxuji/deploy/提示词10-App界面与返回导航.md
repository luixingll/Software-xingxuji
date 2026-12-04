# 提示词 10 · App 界面与返回导航

## 验收

- Android 打开首页和任一子页，核对状态栏、顶部按钮、抽屉和日记编辑器。上下滚动时，页面标题随内容滚动。浅色与深色各检查一次。
- 在两个一级页面分别打开汉堡菜单，核对分组、顺序、当前页高亮与档案状态。点遮罩和菜单项分别关闭抽屉。
- Android 打开详情、照片灯箱、操作面板或表单，返回先关闭最上层浮层。关闭后再返回才回到上一层。一级页面切换重置返回边界，首页两秒内连按两次才退出。
- 在远途撷风分别打开「已去过」与「计划去」，核对时间线连续、圆点对齐、卡片间距以及详情编辑。朝夕簿和万象留痕列表使用同一卡片间距。
- 对照设置与个人资料的面板内边距、控件间距和分组留白。检查 Android 安装图标及抽屉品牌图标仍来自同一轨道环原稿。

## 改动文件清单

- 应用壳、导航与安全区：`src/App.vue`、`src/main.js`、`src/style.css`、`src/components/{TopNavigation,NavigationDrawer}.vue`、`src/utils/appBack.js`、`capacitor.config.json`。
- 记录摘要、旅行时间线和日记：`src/pages/{RecordDetailPage,SocialPage,DiaryPage}.vue`、`src/pages/diary.css`、`src/components/records/{RecordCard,SocialCard}.vue`。
- 设置、导航返回与操作面板：`src/pages/{ArchiveSettingsPage,DashboardPage,ReportPage}.vue`、`src/pages/profile.css`、`src/components/NotifySettingsEntry.vue`、`src/components/{important-days/ImportantDayCard,habits/HabitCard,wishlist/WishActions}.vue`。
- 版本：`.env` 与脚本同步的 Android、iOS、Tauri 版本字段。
 
本版界面改动无需新增数据库迁移。由早于 1.0.9 的网页版直接升级时，先应用提示词 9 的 `036_wanxiang_directory.sql` 并更新使用好友头像与图书封面导出的管理函数，再切换正式网页。
