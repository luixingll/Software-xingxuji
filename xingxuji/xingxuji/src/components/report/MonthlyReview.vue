<script setup>
import ChartPanel from '../LazyChartPanel.js'
import ReviewNumbers from './ReviewNumbers.vue'
import { chartLabels, dash } from './presentation.js'
defineProps({ report: Object, previous: Object })
</script>

<template>
  <ReviewNumbers :report="report" :previous="previous" />
  <section class="panel review-block">
    <h3>每日专注时长</h3>
    <ChartPanel v-if="report.focus.count" report :labels="chartLabels(report.series,false)" :seconds="report.series" />
    <p v-else class="muted">—</p>
  </section>
  <p class="review-highlights"><span>最长连续打卡 <b>{{ report.habit.streak ? report.habit.streak + ' 天' : dash }}</b></span>
    <span>最活跃日期 <b>{{ report.activeDate?.slice(5).replace('-', '/') || dash }}</b></span>
    <span>往来最多的人 <b>{{ report.life.person || dash }}</b></span></p>
</template>
