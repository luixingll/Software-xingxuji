<script setup>
import { computed, ref, watch } from 'vue'
import { contactRelations } from '../../repository/contactDirectory.ts'
import { formatDate } from '../../utils/chinadate.js'
import { useRecordPhotos } from './useRecordPhotos.js'

const props=defineProps({contact:{type:Object,required:true}, detail:Boolean})
const {photoView,images,refreshExpiredPhoto}=useRecordPhotos(()=>props.contact,true)
const broken=ref(false)
watch(()=>images.value[0]?.url,()=>{broken.value=false})
const hue=computed(()=>[...props.contact.id].reduce((hash,char)=>(hash*31+char.charCodeAt(0))%360,0))
const birthday=computed(()=>{
  const row=props.contact
  if (!row.birthday) return ''
  return row.birthday_calendar?.date_type==='lunar' ? formatDate(row.birthday_calendar,'lunar')
    : row.birthday.slice(5).split('-').map(Number).join('/')
})
</script>

<template>
  <div class="contact-summary">
    <span ref="photoView" class="contact-avatar" :style="{'--avatar-hue':hue}" aria-hidden="true">
      {{ [...contact.name][0] }}
      <img v-if="images[0]?.url && !broken" :src="images[0].url" alt="" loading="lazy" decoding="async"
        @error="broken=true;refreshExpiredPhoto(images[0])" />
    </span>
    <span class="min-w-0 flex-1 grid gap-1">
      <span class="flex items-center flex-wrap gap-2">
        <strong>{{ contact.name }}</strong><span v-if="contact.nickname" class="muted">{{ contact.nickname }}</span>
        <span class="relation-label" :data-relation="contact.relation">{{ contactRelations[contact.relation] ?? '其他' }}</span>
      </span>
      <span class="muted flex flex-wrap gap-x-3 text-sm tabular-nums">
        <span v-if="birthday">生日 {{ birthday }}</span><span v-if="contact.phone">{{ contact.phone }}</span>
        <span v-if="contact.address">{{ contact.address }}</span>
      </span>
      <span v-if="detail && contact.tags?.length" class="flex flex-wrap gap-1">
        <span v-for="tag in contact.tags" :key="tag" class="tag">{{ tag }}</span>
      </span>
      <span v-if="detail" class="grid gap-1">
        <span v-if="contact.local_details?.metOn">认识于 {{ contact.local_details.metOn }}</span>
        <span v-if="contact.local_details?.socialHandle">社交账号 {{ contact.local_details.socialHandle }}</span>
        <span v-if="contact.local_details?.howMet">认识方式 {{ contact.local_details.howMet }}</span>
        <span v-if="contact.local_details?.closeness">亲密度 {{ contact.local_details.closeness }} / 5</span>
        <span v-if="contact.local_details?.keepInTouch" class="tag justify-self-start">常联系</span>
        <span v-if="contact.note" class="whitespace-pre-wrap">{{ contact.note }}</span>
      </span>
    </span>
  </div>
</template>

<style scoped>
.contact-summary { display:flex; align-items:flex-start; gap:.75rem; text-align:start; overflow-wrap:anywhere; }
.contact-avatar { flex:none; display:grid; place-items:center; position:relative; width:2.75rem; aspect-ratio:1;
  overflow:hidden; border-radius:50%; color:var(--text); background:color-mix(in srgb,var(--surface) 76%,hsl(var(--avatar-hue) 35% 58%)); }
.contact-avatar img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; }
.relation-label { border-radius:999px; padding:.1rem .45rem; font-size:.75rem; background:color-mix(in srgb,var(--surface) 78%,var(--relation,#85858e)); }
[data-relation=friend] { --relation:#729782; } [data-relation=classmate] { --relation:#738ca1; }
[data-relation=family] { --relation:#b49a78; } [data-relation=colleague] { --relation:#a58fb7; }
[data-relation=teacher] { --relation:#6f79b8; }
</style>
