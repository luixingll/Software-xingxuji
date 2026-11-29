<script setup>
import { onMounted, ref } from 'vue'
import { X } from 'lucide-vue-next'
import AuthForm from './AuthForm.vue'

defineProps({ stayOnPage: Boolean })
const emit = defineEmits(['close','signed-in'])
const dialog = ref(null)
onMounted(() => dialog.value.showModal())
</script>

<template>
  <dialog ref="dialog" class="login-card auth-dialog" aria-label="启用云同步" @cancel.prevent="emit('close')">
    <div class="auth-close"><button type="button" class="icon-btn" aria-label="关闭云端登录" @click="emit('close')"><X :size="18" /></button></div>
    <AuthForm :stay-on-page="stayOnPage" @signed-in="emit('signed-in'); emit('close')" />
  </dialog>
</template>
