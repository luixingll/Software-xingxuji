import { createPinia, defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'

export const pinia = createPinia()
export const useAuthStore = defineStore('auth', () => {
  const session = shallowRef(null)
  const expired = ref(false)
  return { session, expired }
})
export const useProfileStore = defineStore('profile', () => {
  const profile = shallowRef(null)
  const loading = ref(false)
  const error = ref('')
  return { profile, loading, error }
})
