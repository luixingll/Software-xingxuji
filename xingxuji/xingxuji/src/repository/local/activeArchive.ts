import { readonly, shallowRef } from 'vue'

export const active = shallowRef('')
export const activeArchiveId = readonly(active)
