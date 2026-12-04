<script setup>
import { defineAsyncComponent, onUnmounted, ref, watch } from 'vue'
import { RouterView, useRoute } from 'vue-router'
import { cloudUser, disposeAuth } from './lib/supabase.js'
import { appStore } from './stores/appStore.js'

const App = defineAsyncComponent(() => import('./App.vue'))
const route = useRoute()
const showApp = ref(appStore.localArchive)

if (!showApp.value) {
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#1b1a22' : '#f7f6f2')

  // Keep the workspace mounted once opened so that sign-out uses its existing cleanup and routing.
  watch([cloudUser, () => route.name], ([account, name]) => {
    if (account && name && name !== 'login' && name !== 'reset-password') showApp.value = true
  }, { immediate: true })
}

onUnmounted(disposeAuth)
</script>

<template>
  <App v-if="showApp" />
  <RouterView v-else v-slot="{ Component }">
    <component :is="Component" v-if="route.name === 'about'" standalone />
    <component :is="Component" v-else />
  </RouterView>
</template>
