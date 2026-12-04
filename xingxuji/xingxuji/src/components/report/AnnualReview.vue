<script setup>
import { computed } from 'vue'
import ChartPanel from '../LazyChartPanel.js'
import ReviewNumbers from './ReviewNumbers.vue'
import { chartLabels, dash, duration, moduleSections } from './presentation.js'
import { totals } from '../../lib/review.js'
import { localDate } from '../../lib/dates.js'

const props = defineProps({ report: Object, previous: Object, start: String })
const sections = computed(() => moduleSections(props.report))
const extrema = computed(() => {
  const today = localDate()
  const elapsed = props.start.slice(0,4) === today.slice(0,4) ? Number(today.slice(5,7)) : 12
  const values = props.report.series.slice(0, elapsed)
  const extremes = [Math.max(...values), Math.min(...values)]
  return extremes.map(value => ({ value, indices: values.flatMap((n, i) => n === value ? [i] : []) }))
})
const top = computed(() => {
  const l = props.report.life
  return [['读完次数最多的书',l.topBook],['评分最高的影片',l.topMovie],['去过最多的城市',l.topCity],['往来最多的人',l.person]]
})
const records = computed(() => {
  const r = props.report
  return [['最长连续打卡', r.habit.streak && r.habit.streak+' 天'],['最长单次专注',duration(r.focus.longest)],
    ['最长连续写作',r.diary.streak && r.diary.streak+' 天']]
})
const comparisons = computed(() => {
  const now = totals(props.report)
  return Object.entries({focus:'专注时长',habit:'打卡次数',life:'万象留痕',diary:'日记篇数',wish:'已实现愿望'}).map(([k,label]) => {
    const display = n => k === 'focus' ? duration(n) : n
    return [label, display(props.previous[k]), display(now[k])]
  })
})
const achievements = computed(() => {
  const r = props.report
  return [[r.focus.sec >= 3600000,'专注满 1000 小时'],[r.life.finishedBooks >= 30,'读完 30 本书'],
    [r.habit.count >= 300,'打卡满 300 次'],[r.wish.fulfilled >= 5,'实现 5 个愿望']].filter(([met]) => met).map(([,text]) => text)
})
</script>

<template>
  <ReviewNumbers :report="report" :previous="previous" annual />
  <section class="panel review-block">
    <h3>每月专注时长</h3>
    <template v-if="report.focus.count">
      <ChartPanel report :labels="chartLabels(report.series,true)" :seconds="report.series" :marks="extrema[0].indices" :low-marks="extrema[1].indices" />
      <p class="review-highlights"><span v-for="(point,i) in extrema" :key="i">{{ i ? '最低' : '最高' }} · {{ point.indices.map(n => (n+1)+'月').join('、') }} · {{ duration(point.value) }}</span></p>
    </template>
    <p v-else class="muted">—</p>
  </section>
  <div class="review-sections">
    <section v-for="[name,active,metrics] in sections" :key="name" class="panel review-block" :class="{ 'review-empty': !active }">
      <h3>{{ name }}</h3>
      <dl v-if="active"><template v-for="[label,v] in metrics" :key="label"><dt>{{ label }}</dt><dd>{{ v || dash }}</dd></template></dl>
      <p v-else>—</p>
      <template v-if="name === '星愿罐' && report.wish.titles.length">
        <h4>今年实现的愿望</h4><ol class="fulfilled-titles"><li v-for="(title,i) in report.wish.titles" :key="i">{{ title }}</li></ol>
      </template>
    </section>
    <section class="panel review-block"><h3>年度 Top</h3><dl><template v-for="[label,v] in top" :key="label"><dt>{{ label }}</dt><dd>{{ v || dash }}</dd></template></dl></section>
    <section class="panel review-block"><h3>年度纪录</h3><dl><template v-for="[label,v] in records" :key="label"><dt>{{ label }}</dt><dd>{{ v || dash }}</dd></template></dl></section>
    <section class="panel review-block"><h3>年度关键词</h3>
      <div v-if="report.tags.length" class="review-tags"><span class="tag" v-for="(tag,i) in report.tags" :key="tag.name"
        :style="{fontSize: Math.max(.8, 1.15 - i * .04) + 'rem'}">{{ tag.name }} · {{ tag.count }}</span></div>
      <p v-else class="muted">—</p>
    </section>
    <section v-if="previous.activity" class="panel review-block"><h3>与上年相比</h3>
      <table class="review-compare"><thead><tr><th>指标</th><th>上年</th><th>本年</th></tr></thead>
        <tbody><tr v-for="[label,before,now] in comparisons" :key="label"><th>{{ label }}</th><td>{{ before }}</td><td>{{ now }}</td></tr></tbody></table>
    </section>
    <section v-if="achievements.length" class="panel review-block"><h3>年度成就</h3>
      <p v-for="label in achievements" :key="label">{{ label }}</p>
    </section>
  </div>
</template>
