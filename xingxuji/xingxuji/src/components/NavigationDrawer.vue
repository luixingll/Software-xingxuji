<script setup>
import { ChartColumn, Cloud, LogOut, Mail, NotebookPen, Settings, Sparkles, UserRound, X } from 'lucide-vue-next'
import { onBeforeUnmount, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import logo from '../../scripts/assets/xingxuji-icon.png'

const props = defineProps({
  navigation: { type: Array, required: true },
  settingsTo: { type: String, required: true },
  storageLabel: { type: String, required: true },
  showLogout: Boolean,
  showAdmin: Boolean,
  showInbox: Boolean,
  replace: Boolean,
  unreadCount: {type:Number,default:0},
})
const emit = defineEmits(['change', 'logout'])
const route = useRoute()
const router = useRouter()
const drawer = ref(null)
const closing = ref(false)
const closeDuration = 150
let closeTimer
const journals = [
  { path:'/wishlist',key:'wishlist',name:'星愿罐',icon:Sparkles },
  { path:'/diary',key:'diary',name:'朝夕簿',icon:NotebookPen },
  { path:'/report',key:'report',name:'回望',icon:ChartColumn },
]

function selected(key) {
  if (key === 'settings') return route.name === 'archive-settings' || route.name === 'profile' && route.hash === '#preferences'
  if (key === 'profile') return route.name === 'profile' && route.hash !== '#preferences'
  return route.meta.section === key || route.name === key
}

function open() {
  if (!drawer.value || drawer.value.open) return
  drawer.value.showModal()
  emit('change', true)
}

function close() {
  clearTimeout(closeTimer)
  closing.value = false
  if (!drawer.value?.open) return
  drawer.value.close()
  emit('change', false)
}

function visit(event, destination, primary = true) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  event.preventDefault()
  dismiss(() => { void (props.replace && primary ? router.replace(destination) : router.push(destination)) })
}

function dismiss(after) {
  if (closing.value) return
  const finish = () => {
    close()
    after?.()
  }
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) finish()
  else {
    closing.value = true
    closeTimer = setTimeout(finish, closeDuration)
  }
}

function signOut() {
  dismiss(() => emit('logout'))
}

onBeforeUnmount(() => clearTimeout(closeTimer))
defineExpose({ open, close })
</script>

<template>
  <dialog id="site-navigation" ref="drawer" class="navigation-drawer" :class="{ 'is-closing': closing }"
    :style="{ '--drawer-duration': `${closeDuration}ms` }" aria-label="站点导航" @click.self="dismiss()" @cancel.prevent="dismiss()">
    <div class="drawer-scroll">
      <header class="drawer-header">
        <RouterLink to="/home" custom v-slot="{ href }">
          <a class="site-brand" :href="href" aria-label="星序集首页" @click="visit($event,'/home')">
            <img class="drawer-brand-icon" :src="logo" width="39" height="39" alt="" />
            <span><strong>星序集</strong><small>个人星空手账</small></span>
          </a>
        </RouterLink>
        <button type="button" class="icon-btn drawer-close" aria-label="关闭导航" autofocus @click="dismiss()"><X :size="21" /></button>
      </header>

      <nav class="drawer-links" aria-label="主要导航">
        <RouterLink v-for="item in navigation" :key="item.key" :to="item.path" custom v-slot="{ href }">
          <a :href="href" class="side-link" :class="{ 'is-current': selected(item.key) }"
            :aria-current="selected(item.key) ? 'page' : undefined" @click="visit($event,item.path)">
            <component :is="item.icon" :size="18" :stroke-width="1.65" aria-hidden="true" /> {{ item.name }}
          </a>
        </RouterLink>
        <hr />
        <RouterLink v-for="item in journals" :key="item.key" :to="item.path" custom v-slot="{ href }">
          <a :href="href" class="side-link" :class="{ 'is-current': selected(item.key) }"
            :aria-current="selected(item.key) ? 'page' : undefined" @click="visit($event,item.path)">
            <component :is="item.icon" :size="18" :stroke-width="1.65" aria-hidden="true" /> {{ item.name }}
          </a>
        </RouterLink>
        <hr />
        <RouterLink v-for="item in [{path:'/profile',key:'profile',name:'个人资料',icon:UserRound},
          {path:settingsTo,key:'settings',name:'设置',icon:Settings}]" :key="item.key" :to="item.path" custom v-slot="{ href }">
          <a :href="href" class="side-link" :class="{ 'is-current': selected(item.key) }"
            :aria-current="selected(item.key) ? 'page' : undefined" @click="visit($event,item.path)">
            <component :is="item.icon" :size="18" :stroke-width="1.65" aria-hidden="true" /> {{ item.name }}
          </a>
        </RouterLink>
        <RouterLink v-if="showInbox" to="/inbox" custom v-slot="{ href }">
          <a :href="href" class="side-link" :class="{ 'is-current': selected('inbox') }"
            :aria-current="selected('inbox') ? 'page' : undefined" @click="visit($event,'/inbox',false)">
            <Mail :size="18" :stroke-width="1.65" aria-hidden="true" /> 站内信
            <span v-if="unreadCount" class="drawer-unread" :aria-label="`${unreadCount} 条未读`">{{ unreadCount>99 ? '99+' : unreadCount }}</span>
          </a>
        </RouterLink>
        <button v-if="showLogout" class="side-link" type="button" @click="signOut">
          <LogOut :size="18" :stroke-width="1.65" aria-hidden="true" /> 退出登录
        </button>

        <div class="drawer-footer">
          <p class="drawer-storage"><Cloud :size="16" :stroke-width="1.6" aria-hidden="true" /> {{ storageLabel }}</p>
          <div class="drawer-author">
            <RouterLink v-if="showAdmin" to="/admin" custom v-slot="{ href, isExactActive }">
              <a :href="href" :aria-current="isExactActive ? 'page' : undefined" @click="visit($event,'/admin',false)">后台管理</a>
            </RouterLink>
            <RouterLink :to="{ name: 'about' }" custom v-slot="{ href, isExactActive }">
              <a :href="href" :aria-current="isExactActive ? 'page' : undefined" @click="visit($event,'/about',false)">关于作者</a>
            </RouterLink>
          </div>
        </div>
      </nav>
    </div>
  </dialog>
</template>

<style scoped>
.navigation-drawer {
  --author-link: rgba(42,36,53,.72);
  --author-line: rgba(0,0,0,.10);
  position: fixed; inset: 0 auto 0 0; margin: 0;
  width: min(calc(100% - 36px), calc(282px + var(--sx-safe-left))); max-width: none;
  height: 100dvh; max-height: none; padding: 0; border: 0;
  background: var(--surface); color: var(--text); overflow: hidden;
}
:global([data-theme="dark"] .navigation-drawer) {
  --author-link: rgba(237,235,242,.72);
  --author-line: rgba(255,255,255,.12);
}
:global(html:has(.navigation-drawer[open])) { overflow: hidden; }
.navigation-drawer[open] { animation: drawer-in var(--drawer-duration) ease-out both; }
.navigation-drawer.is-closing { animation: drawer-out var(--drawer-duration) ease-in both; }
.navigation-drawer::backdrop { background: #17132375; animation: drawer-shade-in var(--drawer-duration) ease-out both; }
.navigation-drawer.is-closing::backdrop { animation: drawer-shade-out var(--drawer-duration) ease-in both; }
.drawer-scroll {
  height: 100%; overflow-y: auto; overscroll-behavior: contain;
  display: flex; flex-direction: column; gap: 18px;
  padding: calc(14px + var(--sx-safe-top)) 15px calc(12px + var(--sx-safe-bottom)) calc(15px + var(--sx-safe-left));
}
.drawer-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.drawer-brand-icon { border-radius: 12px; flex: none; }
.drawer-close, .drawer-header .site-brand { min-height: 44px; min-width: 44px; }
.drawer-links { flex: 1; display: flex; flex-direction: column; }
.drawer-links .side-link { font-size: 15px; min-height: 44px; text-align: start; }
.drawer-links hr { margin: 6px 9px; border: 0; border-top: 1px solid var(--line); }
.drawer-unread { margin-left:auto; margin-right:8px; color:var(--accent); font-variant-numeric:tabular-nums; }
.drawer-footer { margin-top: auto; padding-top: 14px; }
.drawer-storage { display: flex; align-items: center; gap: 7px; padding-inline: 13px; font-size: 12px; color: var(--muted); }
.drawer-storage svg { color: var(--positive); }
.drawer-author { margin: 12px 0 0; padding-top: 12px; border-top: 1px solid var(--author-line); }
.drawer-author a { display: flex; align-items: center; min-height: 44px; padding-inline: 13px; font-size: 13px; color: var(--author-link); }
.drawer-author a:hover, .drawer-author a[aria-current="page"] { text-decoration: underline; text-underline-offset: 3px; }
@keyframes drawer-in { from { transform: translateX(-100%); } to { transform: none; } }
@keyframes drawer-out { from { transform: none; } to { transform: translateX(-100%); } }
@keyframes drawer-shade-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes drawer-shade-out { from { opacity: 1; } to { opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .navigation-drawer[open], .navigation-drawer::backdrop, .navigation-drawer.is-closing::backdrop { animation: none; }
}
</style>
