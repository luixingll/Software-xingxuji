<script setup>
import { appStore } from '../../stores/appStore.js'
import { computed, ref, watch } from 'vue'
import { avatarHue } from '../../lib/profile.js'
import { photoHttpUrl } from '../../lib/photoRecords.js'

const props = defineProps({ name: { type: String, required: true }, accountId: { type: String, default: '' },
  url: { type: String, default: '' } })
const failed = ref(false)
const source = computed(() => /^data:image\/(?:webp|jpeg);base64,/.test(props.url) || props.url.startsWith('blob:')
  ? props.url : appStore.platform.web ? photoHttpUrl(props.url) : '')
const initial = computed(() => Array.from(props.name.trim())[0]?.toUpperCase() ?? '星')
watch(source, () => { failed.value = false })
</script>

<template>
  <span class="profile-avatar" :style="{ '--avatar-hue': avatarHue(accountId) }" aria-hidden="true">
    <img v-if="source && !failed" :src="source" alt="" referrerpolicy="no-referrer" decoding="async" @error="failed = true" />
    <span v-else>{{ initial }}</span>
  </span>
</template>

<style scoped>
.profile-avatar {
  display: grid; place-items: center; width: var(--avatar-size,2.1rem); height: var(--avatar-size,2.1rem);
  border-radius: 50%; overflow: hidden; flex: none; border: 1px solid var(--line);
  color: hsl(var(--avatar-hue) 22% 29%); background: hsl(var(--avatar-hue) 27% 85%);
  font-size: var(--avatar-font, .9rem); font-weight: 750; line-height: 1;
}
:global([data-theme="dark"]) .profile-avatar { color: hsl(var(--avatar-hue) 27% 87%); background: hsl(var(--avatar-hue) 22% 32%); }
.profile-avatar img { width: 100%; height: 100%; object-fit: cover; display: block; }
</style>
