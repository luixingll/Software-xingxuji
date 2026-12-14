<script setup>
import { useRouter, useRoute } from 'vue-router'
import { Orbit, Archive, ArchiveRestore, Copy, Ellipsis, Pencil, Trash2 } from 'lucide-vue-next'
import { computed, onBeforeUnmount, ref } from 'vue'
import { copyText } from '../../utils/clipboard.js'

const route=useRoute(), router=useRouter()
const atlasKind=computed(()=>route.params.id && (route.name==='record-photo-detail'?route.params.kind:['social','essay'].includes(route.name)?route.name:null))
const props = defineProps({ starKey:String, name:String, items:Array, busy:Boolean, archived:Boolean, detail:Boolean, copyContent:String })
const emit = defineEmits(['select'])
const panel = ref(null), trigger = ref(null)
const notice = ref('')
let noticeTimer
const options = computed(() => props.items || [
  ...(!props.detail ? [{key:'edit',label:'编辑',icon:Pencil}] : []),
  {key:'archive',label:props.archived?'取消归档':'归档',icon:props.archived?ArchiveRestore:Archive},
  ...(props.detail && props.copyContent ? [{key:'copy',label:'复制全文',icon:Copy}] : []),
  {key:'delete',label:'删除',icon:Trash2,danger:true},
])
function close() { panel.value?.close(); trigger.value?.focus() }
async function act(key) {
  close()
  if(key==='atlas')return router.push({name:'atlas',query:{star:props.starKey||atlasKind.value+':'+route.params.id}})
  if (key !== 'copy') { emit('select',key); return }
  notice.value = await copyText(props.copyContent) ? '已复制全文' : '暂时无法复制'
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { notice.value='' },2200)
}
onBeforeUnmount(() => clearTimeout(noticeTimer))
</script>

<template>
  <button ref="trigger" type="button" class="icon-btn sheet-trigger record-card-interactive"
    :aria-label="`更多操作 · ${name}`" aria-haspopup="dialog" :disabled="busy"
    @click="panel.showModal()"><Ellipsis :size="22" aria-hidden="true" /></button>
  <dialog ref="panel" class="star-sheet" :aria-label="`${name}的操作`" @cancel.prevent="close" @click.self="close">
    <div>
      <span class="sheet-handle"></span>
      <header class="sheet-heading"><h2 class="truncate">{{ name }}</h2><button type="button" class="text-button shrink-0" autofocus @click="close">关闭</button></header>
      <button v-if="detail && (starKey||atlasKind)" type="button" class="action-row" @click="act('atlas')"><Orbit :size="18"/>在星图中查看</button>
      <button v-for="item in options" :key="item.key" type="button" class="action-row"
        :class="{ 'action-danger':item.danger }" :disabled="busy || item.disabled" @click="act(item.key)">
        <component :is="item.icon" v-if="item.icon" :size="18" aria-hidden="true" /> {{ item.label }}
      </button>
    </div>
  </dialog>
  <Teleport to="body"><p v-if="notice" class="record-copy-notice" role="status">{{ notice }}</p></Teleport>
</template>

<style scoped>
.record-copy-notice { position:fixed; z-index:15; left:50%; bottom:calc(76px + var(--sx-safe-bottom)); transform:translateX(-50%);
  padding:8px 14px; border:1px solid var(--line); border-radius:999px; background:var(--surface); color:var(--text); }
</style>
