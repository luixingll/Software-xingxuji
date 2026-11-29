<script setup>
import { ArrowLeft, Menu } from 'lucide-vue-next'

defineProps({ title:String, menuOpen:Boolean, showBack:Boolean })
defineEmits(['menu','back'])
</script>

<template>
  <header class="topbar">
    <div class="top-leading">
      <button type="button" class="icon-btn top-touch" aria-controls="site-navigation" aria-haspopup="dialog"
        :aria-expanded="menuOpen" aria-label="打开导航" @click="$emit('menu')"><Menu :size="22" /></button>
      <button v-if="showBack" type="button" class="icon-btn top-touch" aria-label="返回上一页"
        @click="$emit('back')"><ArrowLeft :size="19" /></button>
    </div>
    <span class="top-title">{{ title }}</span>
    <div class="top-actions"><slot /></div>
  </header>
</template>

<style scoped>
.top-leading { display: flex; align-items: center; flex: none; gap: 2px; }
.top-title { min-width: 0; font-weight: 720; font-size: 15px; letter-spacing: .035em; overflow-wrap: anywhere; }
.top-touch { width: 44px; min-height: 44px; }
</style>
