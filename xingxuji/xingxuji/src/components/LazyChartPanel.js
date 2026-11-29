import { defineAsyncComponent, h } from 'vue'
import LoadState from './LoadState.vue'

export default defineAsyncComponent({
  loader: () => import('./ChartPanel.vue'),
  delay: 0,
  loadingComponent: () => h(LoadState, { state: 'loading', kind: 'chart' }),
  errorComponent: () => h(LoadState, { state: 'error', message: '图表加载失败。', onRetry: () => location.reload() }),
})
