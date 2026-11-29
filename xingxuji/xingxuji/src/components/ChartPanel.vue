<script setup>
import { BarController, BarElement, CategoryScale, Chart, Filler, LineController, LineElement, LinearScale, PointElement, Tooltip } from 'chart.js'
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue'
import { formatAccountDuration, profileDurationMode } from '../repository/index.ts'
import { formatDuration, formatDurationTick } from '../utils/format.js'

Chart.register(BarController, BarElement, CategoryScale, Filler, LineController, LineElement, LinearScale, PointElement, Tooltip)

const props = defineProps({
  labels: { type: Array, required: true },
  seconds: { type: Array, required: true },
  type: { type: String, default: 'bar' },
  report: Boolean,
  marks: { type: Array, default: () => [] },
  lowMarks: { type: Array, default: () => [] },
})
const canvas = ref()
const axisMinutes = computed(() => props.seconds.map(value => value / 60))
const duration = sec => props.report ? formatDuration(sec, 'report').text : formatAccountDuration(sec)
const maximumLabel = computed(() => duration(Math.max(0, ...props.seconds)))
const numericFont = 'ui-monospace, Consolas, monospace'
let chart
let observer

function render() {
  if (!canvas.value || !observer) return
  const styles = getComputedStyle(document.documentElement)
  const color = (name) => styles.getPropertyValue(name).trim()
  const accent = color('--chart')
  const lineChart = props.type === 'line'
  const area = canvas.value.getContext('2d').createLinearGradient(0, 0, 0, 220)
  area.addColorStop(0, color('--chart-fill'))
  area.addColorStop(1, 'transparent')
  const configuration = {
    type: props.type,
    data: {
      labels: props.labels,
      datasets: [{
        data: axisMinutes.value,
        borderColor: accent,
        backgroundColor: lineChart ? area : props.marks?.length
          ? props.seconds.map((_, index) => props.marks.includes(index) ? accent
            : props.lowMarks?.includes(index) ? color('--muted') : color('--chart-bar')) : color('--chart-bar'),
        fill: lineChart,
        tension: 0.38,
        borderWidth: lineChart ? 2.25 : 0,
        pointRadius: props.labels.length === 1 ? 3 : 0,
        pointHoverRadius: 4,
        pointBackgroundColor: accent,
        borderRadius: 4,
        maxBarThickness: 28,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        tooltip: {
          displayColors: false,
          padding: 10,
          bodyFont: { family: numericFont },
          callbacks: { label: ({ dataIndex }) => duration(props.seconds[dataIndex]) },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          border: { display: false },
          ticks: { color: color('--muted'), maxRotation: 0, maxTicksLimit: 8, padding: 8, font: { size: 11 } },
        },
        y: {
          beginAtZero: true,
          suggestedMax: props.seconds.some(Boolean) ? undefined : 30,
          border: { display: false, dash: [4, 5] },
          grid: { color: color('--line'), drawTicks: false },
          ticks: { color: color('--muted'), maxTicksLimit: 5, precision: 0, padding: 9,
            callback: formatDurationTick, font: { family: numericFont, size: 11 } },
        },
      },
    },
  }
  if (chart?.config.type === props.type) {
    chart.data = configuration.data
    chart.options = configuration.options
    chart.update('none')
  } else {
    chart?.destroy()
    chart = new Chart(canvas.value, configuration)
  }
}

function activate() {
  if (observer) return
  observer = new MutationObserver(render)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  render()
}
function release() {
  observer?.disconnect()
  observer = undefined
  chart?.destroy()
  chart = undefined
}
onMounted(activate)
onActivated(activate)
onDeactivated(release)
watch(() => [props.labels, props.seconds, props.type, props.report, props.marks, props.lowMarks, profileDurationMode.value], render, { deep: true, flush: 'post' })
onBeforeUnmount(release)
</script>

<template>
  <div class="chart-canvas">
    <canvas ref="canvas" role="img" :aria-label="`时长图表，最高值 ${maximumLabel}`" />
  </div>
  <details v-if="labels.length" class="chart-data">
    <summary>查看图表数据</summary>
    <table>
      <thead><tr><th scope="col">日期</th><th scope="col">时长</th></tr></thead>
      <tbody><tr v-for="(label, index) in labels" :key="index"><td>{{ label }}</td><td class="tabular-nums">{{ duration(seconds[index]) }}</td></tr></tbody>
    </table>
  </details>
</template>
