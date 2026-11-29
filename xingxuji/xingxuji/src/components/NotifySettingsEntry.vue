<script setup>
import { RouterLink } from 'vue-router'
import { changeNotificationSettings, notificationSettings, notifyBusy, notifyError, notifyLoaded } from '../lib/notifications.js'
import { requestLocalReminderPermission } from '../lib/localReminderRuntime.js'

async function toggle(event) {
  const input = event.currentTarget
  const enabled = input.checked
  if (enabled && notificationSettings.value.local_fallback) void requestLocalReminderPermission()
  if (!await changeNotificationSettings({enabled})) input.checked = notificationSettings.value.enabled
}
</script>

<template>
  <section class="panel notify-entry" aria-labelledby="notify-entry-heading">
    <div>
      <h2 id="notify-entry-heading">通知与提醒</h2>
      <label class="notify-entry-switch"><input type="checkbox" :checked="notificationSettings.enabled" role="switch"
        :disabled="notifyBusy || !notifyLoaded" @change="toggle" /> 开启提醒</label>
    </div>
    <RouterLink class="btn btn-quiet" to="/notify">微信通知</RouterLink>
    <p v-if="notifyError" role="alert" class="status-error col-span-full">{{ notifyError }}</p>
  </section>
</template>

<style scoped>
.notify-entry { padding: var(--settings-panel-padding); display: grid; grid-template-columns: minmax(0,1fr) auto; align-items: center; gap: var(--settings-field-gap); }
.notify-entry h2 { font-weight: 700; }
.notify-entry-switch { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; }
.notify-entry .btn { min-height: 44px; }
</style>
