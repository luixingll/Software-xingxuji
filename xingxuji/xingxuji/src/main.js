import { createApp } from 'vue'
import { createMemoryHistory, createRouter, createWebHashHistory, createWebHistory } from 'vue-router'
import Root from './Root.vue'
import { pinia } from './stores/accountStores.js'
import { recordSectionTitle } from './components/records/recordKinds.js'
import { cloudBound, cloudUser, initializeAuth } from './lib/supabase'
import { createStartupGuard } from './lib/startup.js'
import { checkAdministrator, isWebAccount } from './lib/webManagement.js'
import { appStore } from './stores/appStore.js'
import { localArchiveBuild } from './lib/ai/archiveBuild.js'
import { hideNativeSplash } from './utils/nativeSplash.js'
import { startNativeLifecycle } from './utils/nativeLifecycle.js'
import { clearLegacyTimerNotifications } from './utils/nativeNotifications.js'
import { clearLegacyTimerStorage } from './components/study/studyPreferences.js'
import './style.css'
import './beauty.css'

const router = createRouter({
  history: appStore.direct ? createMemoryHistory() : appStore.platform.web ? createWebHistory() : createWebHashHistory(),
  scrollBehavior(to, from, saved) {
    if (to.name === 'profile' && to.hash === '#preferences') return { el: to.hash, top: 12 }
    return saved ?? (to.path !== from.path ? { top: 0 } : false)
  },
  routes: [
    { path: '/login', component: () => import('./pages/LoginPage.vue'), name: 'login', meta: { title: '登录' } },
    { path: '/reset-password', component: () => import('./pages/ResetPasswordPage.vue'), name: 'reset-password', meta: { title: '重置密码' } },
    { path: '/welcome', component: () => import('./pages/WelcomePage.vue'), name: 'welcome', meta: { title: '欢迎' } },
    { path: '/about', component: () => import('./pages/AboutPage.vue'), name: 'about', meta: { title: '关于作者', public: true } },
    { path: '/', redirect: { name: 'home' } },
    { path: '/atlas', component: () => import('./pages/AtlasPage.vue'), name:'atlas', meta:{ section:'atlas', title:'人生星图' } },
    { path: '/home', component: () => import('./pages/DashboardPage.vue'), name: 'home', meta: { section: 'home', title: '动态首页' } },
    { path: '/wishlist', component: () => import('./pages/WishlistPage.vue'), name: 'wishlist', meta: { title: '星愿罐' } },
    { path: '/diary', component: () => import('./pages/DiaryPage.vue'), name: 'diary', meta: { title: '朝夕簿' } },
    { path: '/report', component: () => import('./pages/ReportPage.vue'), name: 'report', meta: { title: '回望' } },
    { path: '/search', component: () => import('./pages/SearchPage.vue'), name: 'search', meta: { title: '全局搜索', backTo:{name:'home'} } },
    { path: '/search/record/:kind(focus|habit|checkin|countdown)/:id', component: () => import('./pages/SearchRecordPage.vue'),
      name: 'search-record', meta: { title: '记录详情', backTo:{name:'search'} } },
    { path: '/profile', component: () => import('./pages/ProfilePage.vue'), name: 'profile', meta: { title: '个人资料' } },
    { path: '/notify', component: () => import('./pages/NotifyPage.vue'), name: 'notify', meta: { title: '通知与提醒' } },
    ...(isWebAccount ? [
      { path: '/admin', component: () => import('./pages/AdminPage.vue'), name: 'admin', meta: { title: '后台管理' },
        beforeEnter: async () => await checkAdministrator().catch(()=>false) || {name:'home',query:{denied:'admin'}} },
      { path: '/inbox', component: () => import('./pages/InboxPage.vue'), name: 'inbox', meta: { title: '站内信' } },
    ] : []),
    ...(appStore.localArchive ? [
      { path: '/settings', component: () => import('./pages/ArchiveSettingsPage.vue'), name: 'archive-settings', meta: { title: '设置' } },
    ] : []),
    ...(localArchiveBuild ? [
      { path: '/smart-entry', component: () => import('./pages/SmartEntryPage.vue'), name: 'smart-entry',
        meta: { title:'智能拾录', section:'smart-entry' } },
      { path: '/smart-entry/edit/:module', component: () => import('./pages/SmartEntryPage.vue'), name: 'smart-entry-edit',
        meta: { title:'修改拾录', section:'smart-entry', backTo:{name:'smart-entry'} } },
      { path: '/smart-entry/model', component: () => import('./pages/SmartEntryModelPage.vue'), name: 'smart-entry-model',
        meta: { title:'模型管理', section:'smart-entry', backTo:{name:'smart-entry'} } },
      { path: '/ai-archive/:legacy(.*)*', redirect: {name:'smart-entry'} },
    ] : []),
    { path: '/study', component: () => import('./pages/StudyPage.vue'), name: 'study', meta: { section: 'study', title: '时光小屋' } },
    { path: '/habits', component: () => import('./pages/HabitsPage.vue'), name: 'habits', meta: { section: 'habits', title: '岁月循记' } },
    { path: '/habits/archived', component: () => import('./pages/HabitsPage.vue'), name: 'habits-archived', meta: { section: 'habits', title: '已归档习惯' } },
    { path: '/wanxiang', component: () => import('./pages/RecordsPage.vue'), name: 'records', meta: { section: 'records', title: '万象留痕' } },
    { path: '/wanxiang/essay/:id?', component: () => import('./pages/EssayPage.vue'), name: 'essay', meta: { section: 'records', title: '随笔' } },
    { path: '/wanxiang/social/:id?', component: () => import('./pages/SocialPage.vue'), name: 'social', meta: { section: 'records', title: '人间留味' } },
    {
      path: '/wanxiang/:kind(book|exercise|movie|trip)/:id',
      component: () => import('./pages/RecordDetailPage.vue'),
      name: 'record-photo-detail', meta: { section: 'records', title: '万象留痕' },
    },
    {
      path: '/wanxiang/:kind(book|exercise|movie|trip)',
      component: () => import('./pages/RecordDetailPage.vue'),
      name: 'record-detail', meta: { section: 'records', title: '万象留痕' },
    },
    ...['liuyin', 'records'].map(segment => ({
      path: `/${segment}/:legacyPath(.*)*`,
      redirect: to => ({ path: to.path.replace(/^\/(?:liuyin|records)(?=\/|$)/, '/wanxiang'), query: to.query, hash: to.hash }),
    })),
    { path: '/:pathMatch(.*)*', redirect: { name: 'home' } },
  ],
})

clearLegacyTimerStorage()
void clearLegacyTimerNotifications()
const archiveReady = appStore.localArchive
  ? import('./lib/archiveStorage.js').then(({ initializeArchive }) => initializeArchive())
  : Promise.resolve()
const ready = Promise.all([startNativeLifecycle(), archiveReady.then(() => initializeAuth().catch(() => {}))])
let warmedFor
let cancelWarmup
router.beforeEach(createStartupGuard(ready, () => Boolean(cloudUser.value), () => cloudBound.value))
router.beforeEach(to => {
  if (to.name==='habits-archived') to.meta.backTo={name:'habits'}
  if (to.name === 'diary' && to.query.day || to.name === 'wishlist' && to.query.wish) {
    const { day, wish, ...query } = to.query
    to.meta.backTo = { name:to.name, query }
  }
  if(to.name==='social' && to.query.contact){to.meta.backTo={name:'social',params:{id:''},query:{tab:'contacts'}};return}
  if (to.meta.section !== 'records' || to.name === 'records') return
  to.meta.title = recordSectionTitle(to.params.kind, to.meta.title)
  to.meta.backTo = to.name === 'record-photo-detail' ? { name:'record-detail', params:{ kind:to.params.kind } }
    : to.params.id ? { name:to.name, params:{ id:'' } } : { name:'records' }
})
router.beforeEach(to=>{ if(to.query.from==='atlas' && to.name!=='atlas')to.meta.backTo={name:'atlas',query:{resume:'1'}} })
router.afterEach((to) => {
  const title = to.meta.title ?? '动态首页'
  document.title = `${title} · 星序集`
  if (to.name !== 'home') { cancelWarmup?.(); cancelWarmup = undefined; return }
  const owner = cloudUser.value?.id ?? (appStore.localArchive ? 'local' : null)
  if (!owner || owner === warmedFor) return
  const warm = async () => {
    if (router.currentRoute.value.name !== 'home' || (cloudUser.value?.id ?? (appStore.localArchive ? 'local' : null)) !== owner) return
    warmedFor = owner
    const { dashboardSummary, focusStatistics, listEntries } = await import('./repository/index.ts')
    await Promise.allSettled([dashboardSummary(1),focusStatistics(),listEntries({kind:'book',page:1})])
  }
  if (typeof requestIdleCallback === 'function') {
    const task = requestIdleCallback(() => void warm().catch(() => {}), { timeout: 1800 })
    cancelWarmup = () => cancelIdleCallback(task)
  } else {
    const task = setTimeout(() => void warm().catch(() => {}), 300)
    cancelWarmup = () => clearTimeout(task)
  }
})
ready.then(() => {
  createApp(Root).use(pinia).use(router).mount('#app')
  if (localArchiveBuild) void import('./lib/ai/useModelManager.js')
    .then(({useModelManager})=>useModelManager().initialize()).catch(()=>{})
}).catch(() => {
  void hideNativeSplash()
  const message = document.createElement('p')
  message.className = 'status-error'
  message.setAttribute('role', 'alert')
  message.textContent = '无法打开本地档案。请关闭其他星序集窗口后重试。'
  document.querySelector('#app').replaceChildren(message)
})
