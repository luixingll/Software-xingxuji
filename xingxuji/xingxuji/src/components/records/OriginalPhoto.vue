<script setup>
import { ImageOff } from 'lucide-vue-next'
import { useOriginalPhoto } from './useOriginalPhoto.js'

const props = defineProps({ photo:Object, label:String, active:{type:Boolean,default:true} })
const emit = defineEmits(['show'])
const { source,status,message,retry,confirm } = useOriginalPhoto(()=>props.photo,()=>props.active)
</script>

<template>
  <div class="relative grid h-full w-full place-items-center overflow-hidden">
    <button v-if="source && !status" class="absolute inset-0" type="button" :aria-label="`查看${label}`" @click.stop="emit('show',$event.currentTarget)">
      <img :src="source" :alt="label" decoding="async" class="block h-full w-full object-cover" @error="status='error'" />
    </button>
    <div v-else class="grid justify-items-center gap-1 p-1 text-center text-xs" :class="{'text-[var(--text)]':message}">
      <ImageOff :size="20" aria-hidden="true" />
      <p v-if="message" role="status">{{ message }}</p>
      <button v-if="status==='manual'" type="button" class="btn btn-quiet min-h-11" @click.stop="confirm">查看原图</button>
      <button v-else-if="status==='offline'||status==='error'" type="button" class="btn btn-quiet min-h-11" @click.stop="retry">重试</button>
    </div>
  </div>
</template>
