<script setup>
import { onMounted, shallowRef } from 'vue'
import { ArrowUpRight, LayoutGrid } from 'lucide-vue-next'
import PageHeader from '../components/PageHeader.vue'
import { recordKinds } from '../components/records/recordKinds.js'
import { entryTables } from '../repository/types.ts'
import { statSummary } from '../repository/index.ts'
import { recordModuleOverview } from '../lib/data.js'
import { localDate } from '../lib/dates.js'

const order = ['book','movie','exercise','trip','social','essay']
const stats = shallowRef(null)
const captions = shallowRef({})
const sum = data => order.reduce((total, kind) => total + Number(data[entryTables[kind]]?.count ?? 0), 0)
const states = (counts, labels) => labels.filter(([key]) => Number(counts?.[key]) > 0)
  .map(([key,label]) => label+' '+counts[key]).join(' · ')

onMounted(async () => {
  const today = localDate()
  const from = today.slice(0,7)+'-01'
  const allDates = { dateFrom:null, dateTo:null }
  const [month, all, book, movie, exercise, trip] = (await Promise.allSettled([
    statSummary({ from, to:today }), statSummary(),
    recordModuleOverview('book', allDates, false, false),
    recordModuleOverview('movie', allDates, false, false),
    recordModuleOverview('exercise', { dateFrom:from, dateTo:today }, true, false),
    recordModuleOverview('trip', allDates, false, false),
  ])).map(result => result.status==='fulfilled' ? result.value : null)
  if (month && all) stats.value = { current:sum(month), total:sum(all) }
  captions.value = {
    book:states(book?.counts,[['reading','在读'],['finished','读完'],['onhold','搁置']]),
    movie:states(movie?.counts,[['watched','已看'],['wishlist','想看']]),
    exercise:exercise?.count ? `本月 ${exercise.count} 次${exercise.distance ? ' · '+Number(exercise.distance.toFixed(1))+' 公里' : ''}` : '',
    trip:states(trip?.counts,[['visited','去过'],['planned','计划']]),
    social:all?.social_record?.count ? '记录 '+all.social_record.count+' 条' : '',
    essay:month?.essay_record?.count ? '本月 '+month.essay_record.count+' 篇' : '',
  }
})
</script>

<template>
  <section class="compact-page" aria-labelledby="records-title">
    <PageHeader compact title="万象留痕" title-id="records-title" :mark="LayoutGrid" />
    <p v-if="stats" class="panel hub-overview tabular-nums">
      <span><b>{{ stats.current }}</b><small>本月记录</small></span><span><b>{{ stats.total }}</b><small>累计记录</small></span><span><b>{{ order.length }}</b><small>记录模块</small></span>
    </p>
    <div class="hub-grid">
      <RouterLink v-for="kind in order" :key="kind" :to="`/wanxiang/${kind}`" class="hub-tile panel record-theme"
        :class="`record-theme-${kind}`">
        <span class="hub-top">
          <span class="hub-icon"><component :is="recordKinds[kind].icon" :size="26" :stroke-width="1.55" aria-hidden="true" /></span>
          <ArrowUpRight :size="17" :stroke-width="1.65" aria-hidden="true" />
        </span>
        <span class="hub-content"><strong>{{ recordKinds[kind].name }}</strong>
          <small v-if="captions[kind]" :title="captions[kind]">{{ captions[kind] }}</small>
        </span>
      </RouterLink>
    </div>
  </section>
</template>

<style scoped>
.hub-overview { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); padding:12px 0; color:var(--muted); }
.hub-overview span { display:grid; padding-inline:8px; text-align:center; min-width:0; }
.hub-overview span+span { border-inline-start:1px solid var(--line); }
.hub-overview b { font:650 22px/1.3 var(--sans); color:var(--heading); }
.hub-overview small { font-size:12px; white-space:nowrap; }
.hub-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
.hub-tile { min-width:0; min-height:136px; display:flex; flex-direction:column; gap:16px; justify-content:space-between;
  border-radius:16px; padding:14px; color:var(--heading);
  background:radial-gradient(ellipse at 100% 0,color-mix(in srgb,var(--record-tone) 18%,var(--surface)),transparent 72%),var(--surface); }
.hub-tile:is(:hover,:focus-visible) { border-color:var(--record-tone); }
.hub-top { display:flex; justify-content:space-between; align-items:start; color:var(--record-icon-color); }
.hub-icon { display:grid; place-items:center; width:47px; height:47px; border-radius:12px;
  color:var(--record-icon-color); background:color-mix(in srgb,var(--record-tone) 18%,var(--surface)); }
.hub-content :is(strong,small) { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.hub-content strong { font:650 clamp(16px,4.6vw,20px)/1.25 var(--serif); }
.hub-content small { color:var(--muted); font-size:12px; margin-top:4px; font-variant-numeric:tabular-nums; }
@media(max-width:350px) { .hub-grid { gap:8px; } .hub-tile { padding:10px; } }
@media(min-width:740px) { .hub-grid { grid-template-columns:repeat(3,minmax(0,1fr)); } .hub-tile { padding:20px; } }
</style>
