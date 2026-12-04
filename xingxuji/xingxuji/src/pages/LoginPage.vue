<script setup>
import { computed, ref } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import AuthForm from '../components/auth/AuthForm.vue'
import { authExpired } from '../lib/supabase.js'
import { completeLocalOnboarding, localOnboardingPending } from '../lib/startup.js'
import { appStore } from '../stores/appStore.js'

const route = useRoute()
const router = useRouter()
const local = appStore.localArchive && !appStore.direct
const origin = computed(() => route.query.from)
const onboarding = computed(() => local && !['profile', 'sync'].includes(origin.value) && localOnboardingPending())
const syncing = ref(false)
const syncFailed = ref(false)

function destination(signedIn = false) {
  if (origin.value === 'profile') return { name: 'profile' }
  if (origin.value === 'sync' || syncFailed.value) {
    return { name: 'archive-settings', query: { tab: 'sync', ...(signedIn && { setup: '1' }) } }
  }
  return { name: 'home' }
}

function leave() {
  if (onboarding.value) completeLocalOnboarding()
  return router.replace(destination())
}

async function finishLocalSignIn() {
  if (!local || syncing.value) return
  const startSync = onboarding.value
  completeLocalOnboarding()
  if (startSync) {
    syncing.value = true
    try {
      const { enableSync, planSync } = await import('../repository/local/sync.ts')
      const result = await enableSync(await planSync())
      syncFailed.value = !result.synced
    } catch { syncFailed.value = true }
    finally { syncing.value = false }
  }
  await router.replace(destination(origin.value === 'sync'))
}

onBeforeRouteLeave(to => {
  if (syncing.value) return false
  if (onboarding.value && to.name === 'home') completeLocalOnboarding()
})
</script>

<template>
  <main class="login-screen">
    <div class="login-card">
      <p v-if="authExpired" class="status-error" role="alert">登录已过期，请重新登录。</p>
      <p v-if="syncing" role="status">正在开启云同步…</p>
      <template v-else>
        <AuthForm :stay-on-page="local" :login-label="onboarding ? '登录并开启同步' : '登录'" @signed-in="finishLocalSignIn" />
        <div v-if="local" class="local-login-actions">
          <button class="btn btn-quiet" type="button" @click="leave">{{ onboarding ? '先本地使用' : '返回' }}</button>
        </div>
      </template>
    </div>
  </main>
</template>

<style scoped>
.local-login-actions { display: grid; border-top: 1px solid var(--line); margin-top: 14px; padding-top: 14px; }
</style>
