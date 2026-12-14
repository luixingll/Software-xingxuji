<script>
// App recreates the atlas when the lock state changes. Pass only navigation
// coordinates to the next instance, never the records or typed search text.
let nextPosition
</script>

<script setup>
import JournalText from '../components/JournalText.vue'
import JournalPreview from '../components/diary/JournalPreview.vue'
import { timeTree } from '../components/atlas/timeRings.js'
import { linkRoute, makeBelt, makeFlight, flightSeek } from '../components/atlas/linkLabels.js'
import { replayClock } from '../components/atlas/replay.js'
import { isLocked, lock, lockedNames, lockMask, privacy } from '../lib/privacy.js'
import PrivacyGate from '../components/settings/PrivacyGate.vue'
import { computed, nextTick, onMounted, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter, onBeforeRouteLeave } from 'vue-router'
import {
  ArrowLeft,
  ChevronRight,
  X,
  Orbit,
  LocateFixed,
  Maximize,
  Settings2,
  Search,
  Pause,
  Play,
  ChartNoAxesColumn,
  Telescope,
  Network,
  List,
  SlidersHorizontal,
  Star,
  LockKeyhole,
  LockKeyholeOpen,
  Shuffle,
  EyeOff,
  Link2,
  Plus,
  Minus,
  Clock3,
  ChevronDown,
} from 'lucide-vue-next'
import { profileName, profileTheme } from '../lib/profileData.js'
import { recordTarget } from '../lib/recordSearch.js'
import { subscribeEntries } from '../repository/index.ts'
import { readAtlas, atlasOwner } from '../repository/atlas.ts'
import {
  systems,
  planets,
  world,
  byId,
  groupCounts,
  filterStars,
  related,
  yearsFor,
  atlasKey,
  preferences,
} from '../components/atlas/catalog.js'
import { sky } from '../components/atlas/sky.js'
import AtlasStage from '../components/atlas/AtlasStage.vue'
import StarPhoto from '../components/atlas/StarPhoto.vue'
import './atlas.css'

const router = useRouter(),
  route = useRoute(),
  owner = atlasOwner()
const initialMask = lockMask.value
const resumeAt = nextPosition?.owner === owner ? nextPosition : null
nextPosition = null
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
const prefs = reactive({
  quality: 'auto',
  motion: !reduced,
  privateMode: false,
  hidden: [],
  favorites: [],
  pairs: [],
  seen: false,
  ...preferences(owner),
})
const light = computed(() => profileTheme.value !== 'dark')
const stage = ref(),
  background = ref(),
  sheet = ref(),
  panel = ref(''),
  query = ref(''),
  pageSize = ref(40)
const source = shallowRef([]),
  loading = ref(true),
  error = ref(''),
  notice = ref(''),
  flat = ref(false)
const system = ref(''),
  planet = ref(''),
  chosen = ref(''),
  paths = ref(false),
  immersive = ref(false),
  intro = ref(false)
const earth = ref(false)
const ready = ref(false),
  filter = reactive({ year: '', archive: '', plans: true }),
  group = ref('')
const presented = ref('')
const tour = ref(''),
  playing = ref(false),
  speed = ref(1),
  steps = shallowRef([]),
  cursor = ref(0)
const titles = {
  privacy: '解锁记录',
  hidden: '隐藏的星点',
  filter: '筛选星空',
  catalog: '探索星系',
  settings: '星图设置',
  list: '记录星点',
  search: '搜索星图',
  stats: '星空统计',
  tour: '时光回放',
  link: '添加关联',
  related: '关联星轨',
  info: '记录预览',
  favorites: '收藏星点',
}
const hasProtection = computed(() => system.value
  ? (system.value === 'diary' || system.value === 'wish') && privacy.value[system.value]
  : privacy.value.diary || privacy.value.wish)
const all = computed(() => filterStars(source.value, { ...filter, hidden: prefs.hidden }))
const sys = computed(() => byId[system.value])
const local = computed(() =>
  all.value.filter(
    (s) => (!system.value || s.system === system.value) && (!planet.value || s.planet === planet.value),
  ),
)
const currentSet = computed(() => (group.value ? local.value.filter((s) => s.group === group.value) : local.value))
const selected = computed(() => all.value.find((s) => s.key === chosen.value))
const title = computed(
  () => planets[planet.value]?.title || (planet.value && planet.value + ' 年') || sys.value?.title || '人生星图',
)
const path = computed(() => planets[planet.value]?.path || sys.value?.path)
const ties = computed(() => related(selected.value, all.value, prefs.pairs))
// Keep the source of the associations separate from the camera's current stop.
const linkedStars = computed(() => linkRoute(ties.value.map(t => t.star)))
const manualStop = ref(0)
const linkedStop = computed(() => tour.value === 'links' ? steps.value[cursor.value] : null)
const linkIndex = computed(() => linkedStop.value ? cursor.value + 1 : manualStop.value)
const scopeStars = computed(() => paths.value && selected.value
  ? [selected.value, ...linkedStars.value]
  : currentSet.value)
const featured = computed(() => paths.value ? scopeStars.value[linkIndex.value] || selected.value : selected.value)
const belt = computed(() => paths.value ? makeBelt(scopeStars.value, prefs.pairs) : [])
const flight = computed(() => tour.value === 'links' ? makeFlight(belt.value) : null)
watch([paths, linkedStars, tour], () => { manualStop.value = 0 })
function navigateBelt(index) {
  if (linkedStop.value) {
    pause()
    seek(Math.max(0, index - 1))
  } else manualStop.value = index
}
const timeline = computed(() =>
  planet.value && !paths.value && !earth.value ? timeTree(currentSet.value) : null,
)
const trail = shallowRef([])
const lastExpanded = new WeakMap()
const period = computed(() => trail.value.at(-1) || timeline.value?.root)
const showTime = computed(() => timeline.value?.root.count > 36)
const displayStars = computed(() => {
  const node = period.value
  if (!node) return scopeStars.value
  return node.children.length ? [] : timeline.value.rows.slice(node.start, node.end)
})
const hiddenKeys = computed(() => new Set(prefs.hidden))
const hiddenStars = computed(() => source.value.filter(s => hiddenKeys.value.has(s.key)))
const favoriteKeys = computed(() => new Set(prefs.favorites))
const favorites = computed(() => source.value.filter(s => favoriteKeys.value.has(s.key) && !hiddenKeys.value.has(s.key)))
const noFavorites = new Set()
const timeLabel = computed(() => {
  const node = period.value
  if (!node) return ''
  if (!trail.value.length) {
    const scale = node.children.length ? '按' + node.unit + '展开' : node.count + ' 颗卫星'
    return node.label + ' · ' + scale
  }
  return node.label + ' · ' + node.count + ' 条'
})
watch([planet, system, paths, group], () => {
  earth.value = false
})
watch(() => prefs.privateMode, () => {
  earth.value = false
})
watch(timeline, () => {
  trail.value = timeline.value?.locate(chosen.value) || []
})
function locateRecord() {
  if (timeline.value && chosen.value) trail.value = timeline.value.locate(chosen.value)
}
function stepTime(child) {
  if (!period.value || (child ? !period.value.children.includes(child) : !trail.value.length)) return
  pause()
  if (!tour.value) chosen.value = ''
  if (child) trail.value = [...trail.value, child]
  else {
    const prior = period.value
    trail.value = trail.value.slice(0, -1)
    lastExpanded.set(period.value, prior)
  }
  stage.value?.refocus(!!child)
}
const groups = computed(() => [...groupCounts(local.value, 'group')])
const years = computed(() => yearsFor(source.value))
const months = computed(() =>
  [
    ...groupCounts(
      currentSet.value.map((s) => ({ month: s.day.slice(0, 7) })),
      'month',
    ),
  ]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6),
)
const daily = computed(() => new Set(currentSet.value.map((s) => s.day)).size)
const rootTitle = computed(() => (prefs.privateMode ? '本命星' : profileName.value))
const children = computed(() =>
  !sys.value
    ? systems
    : system.value === 'diary'
      ? yearsFor(local.value).map(world)
      : isLocked(system.value)
        ? [planets.wishDates]
        : sys.value.children.map((id) => planets[id]),
)
const catalogCounts = computed(() => groupCounts(all.value, sys.value ? 'planet' : 'system'))
const nodes = computed(() => {
  const minutes = currentSet.value.reduce((sum, s) => (s.kind === 'focus' ? sum + s.minutes : sum), 0)
  const center = {
    minutes,
    ...(!sys.value
      ? { id: 'me', title: rootTitle.value, type: 'beacon', color: '#ffd28c' }
      : planet.value
        ? earth.value && planet.value === 'trip'
          ? { id: 'earth', type: 'earth', color: '#63d8ed', title: '足迹地球' }
          : world(planet.value)
        : sys.value),
    count: currentSet.value.length,
  }
  if (planet.value || paths.value || (sys.value && !children.value.length)) return [center]
  const diaryYears = yearsFor(all.value.filter((s) => s.system === 'diary'))
  return [
    center,
    ...children.value
      .slice(0, 6)
      .map((n) => ({
        ...n,
        count: catalogCounts.value.get(n.id) || 0,
        minutes,
        ...(sys.value ? {} : { satellites: (n.id === 'diary' ? diaryYears : isLocked(n.id) ? ['wishDates'] : n.children).slice(0, 6) }),
      })),
  ]
})
function diarySnippet(content) {
  const index = content.toLowerCase().indexOf(query.value.trim().toLowerCase())
  const start = Math.max(0,index-20)
  return (start?'…':'') + content.slice(start,start+200)
}
const visible = computed(() => {
  let rows = currentSet.value
  if (panel.value === 'related') rows = ties.value.map(t => t.star)
  if (panel.value === 'favorites') rows = favorites.value
  if (panel.value === 'hidden') rows = hiddenStars.value
  if (panel.value === 'link') rows = all.value.filter(s => !s.masked && s.key !== chosen.value)
  if (panel.value === 'search') rows = all.value
  const q = query.value.trim().toLowerCase()
  return !q
    ? rows
    : rows.filter((s) =>
        [s.title, s.journal, s.brief, s.label, s.location, s.group, s.day, ...s.tags, ...s.people]
          .join(' ')
          .toLowerCase()
          .includes(q),
      )
})
const reason = computed(() => new Map(ties.value.map((t) => [t.star.key, t.reason])))
const metric = computed(() => {
  const sum = (kind, key) => currentSet.value.reduce((a, b) => a + (b.kind === kind ? b[key] : 0), 0)
  return [
    ['专注分钟', sum('focus', 'minutes')],
    ['运动公里', +sum('exercise', 'distance').toFixed(2)],
    ['实现愿望', currentSet.value.filter((s) => s.kind === 'wish' && s.status === 'fulfilled').length],
  ]
})
let controller, unsubscribe, resize, noticeTimer, introTimer, pausedView
function tell(text) {
  notice.value = text
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => (notice.value = ''), 2900)
}
watch(prefs, () => {
  try {
    localStorage.setItem(atlasKey(owner), JSON.stringify(prefs))
  } catch {
    tell('设备存储不足，设置仅本次有效')
  }
})
function paint() {
  if (!background.value) return
  const { clientWidth: w, clientHeight: h } = background.value
  if (!w || !h) return
  const scale = Math.min(1.4, 1152 / Math.max(w, h))
  sky(background.value, Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)), light.value)
}
watch(light, paint)
async function load() {
  controller?.abort()
  const request = new AbortController()
  controller = request
  try {
    const result = await readAtlas(request.signal)
    if (request.signal.aborted) return
    source.value = result
    error.value = ''
    if (loading.value) {
      const found = all.value.find((s) => s.key === route.query.star)
      if (resumeAt) restore(resumeAt)
      else if (found) select(found)
      else if (route.query.star) tell('记录已隐藏或不存在')
      else restore()
      loading.value = false
      if (!prefs.seen && !reduced && !route.query.star && prefs.motion) startIntro()
      else prefs.seen = true
    } else if (chosen.value && !selected.value) {
      chosen.value = ''
      paths.value = false
      close()
    }
  } catch {
    if (!request.signal.aborted) {
      source.value = []
      close()
      error.value = '暂时无法读取星图'
    }
  }
}
function startIntro() {
  close()
  stop()
  home()
  intro.value = true
  prefs.seen = true
  clearTimeout(introTimer)
  introTimer = setTimeout(skip, 6100)
}
function skip() {
  intro.value = false
  clearTimeout(introTimer)
}
function open(name) {
  pause()
  immersive.value = false
  panel.value = name
  query.value = ''
  pageSize.value = 40
  if (!sheet.value.open) sheet.value.showModal()
  nextTick(() => {
    if (!sheet.value) return
    sheet.value.scrollTop = 0
    sheet.value.querySelector('.atlas-scroll')?.scrollTo(0, 0)
  })
}
function close() {
  sheet.value?.close()
  panel.value = ''
}
function setLevel(a = '', b = '') {
  system.value = a
  planet.value = b
  chosen.value = ''
  group.value = ''
  paths.value = false
}
function home() {
  setLevel()
  stage.value?.reset()
}
function choose(n) {
  if (immersive.value) immersive.value = false
  stop()
  close()
  if (n.destination) {
    setLevel(n.destination, n.id)
    return
  }
  if (n.id === nodes.value[0].id) {
    open(planet.value ? 'list' : sys.value ? 'catalog' : 'stats')
    return
  }
  if (sys.value) setLevel(system.value, n.id)
  else setLevel(n.id)
}
function select(s, keepPaths = false) {
  if (!s) return
  if (planet.value !== s.planet || system.value !== s.system || (group.value && group.value !== s.group)) group.value = ''
  system.value = s.system
  planet.value = s.planet
  chosen.value = s.key
  paths.value = keepPaths
  locateRecord()
  immersive.value = false
}
function inspectRecord() {
  if (paths.value && linkIndex.value) preview(featured.value)
  else open('info')
}
function preview(star) {
  stop()
  if (!all.value.includes(star)) Object.assign(filter, { year: '', archive: '', plans: true })
  select(star)
  open('info')
}
function hideRecord() {
  if (!selected.value) return
  prefs.hidden.push(chosen.value)
  chosen.value = ''
  paths.value = false
  close()
  tell('已从星图隐藏，可在设置中恢复')
}
function restoreStar(star) {
  prefs.hidden = prefs.hidden.filter(key => key !== star.key)
  tell('已恢复 1 颗星')
}
function toggleFavorite() {
  const id = chosen.value
  if (prefs.favorites.includes(id)) prefs.favorites = prefs.favorites.filter((k) => k !== id)
  else prefs.favorites.push(id)
}
function toggleLink(s) {
  const key = chosen.value
  const exists = prefs.pairs.some((pair) => pair.includes(key) && pair.includes(s.key))
  if (exists) prefs.pairs = prefs.pairs.filter((pair) => !(pair.includes(key) && pair.includes(s.key)))
  else prefs.pairs.push([key, s.key])
  paths.value = true
}
function recordName(s) {
  return prefs.privateMode || s.masked ? s.label + ' · ' + s.day : s.title
}
function visit(dest) {
  stop()
  close()
  try {
    sessionStorage.setItem(
      atlasKey(owner) + ':return',
      JSON.stringify({
        a: system.value,
        b: planet.value,
        key: chosen.value,
        group: privacy.value[system.value] ? '' : group.value,
        filter,
        view: stage.value?.getView(),
      }),
    )
  } catch {}
  const target = typeof dest === 'string' ? { path: dest } : dest
  router.push({ ...target, query: { ...target.query, from: 'atlas' } })
}
function restore(position) {
  try {
    const saved = position || JSON.parse(sessionStorage.getItem(atlasKey(owner) + ':return'))
    if (!saved) return
    if (!position) sessionStorage.removeItem(atlasKey(owner) + ':return')
    Object.assign(filter, saved.filter)
    const star = source.value.find(s => s.key === saved.key && !hiddenKeys.value.has(s.key))
    if (star) {
      if (!all.value.includes(star)) Object.assign(filter, { archive: '', plans: true, year: '' })
      select(star)
    } else {
      let target = saved.b
      if (saved.a === 'wish' && target) {
        if (isLocked('wish')) target = 'wishDates'
        else if (target === 'wishDates') target = ''
      }
      setLevel(saved.a, target)
    }
    if (saved.group && groups.value.some(([name]) => name === saved.group)) group.value = saved.group
    nextTick(() => {
      if (!stage.value) return
      if (saved.view) stage.value.restore(saved.view)
      if (position?.preview && selected.value && !selected.value.masked) open('info')
    })
  } catch {}
}
function original(s) {
  if (prefs.privateMode || s.masked) return
  visit(
    s.kind === 'contact'
      ? { name: 'social', query: { tab: 'contacts', contact: s.id } }
      : s.kind === 'log'
        ? { name: 'wishlist', query: { wish: s.parent } }
        : recordTarget(s),
  )
}
function showPaths() {
  if (paths.value) {
    paths.value = false
    return
  }
  stop()
  if (!chosen.value && currentSet.value.length) select(currentSet.value[0])
  if (!selected.value) {
    tell('当前范围还没有记录')
    return
  }
  if (selected.value.masked) {
    open('info')
    return
  }
  paths.value = true
  if (!ties.value.length) open('related')
}
function changeFilter() {
  stop()
  chosen.value = ''
  group.value = ''
  paths.value = false
  if (system.value === 'diary') planet.value = ''
}
function drawWish() {
  const items = currentSet.value.filter((s) => s.kind === 'wish' && s.status === 'pending')
  if (items.length) preview(items[Math.floor(Math.random() * items.length)])
}
function start(mode) {
  const batch =
    mode === 'cosmos'
      ? [...systems, { id: '' }]
      : mode === 'links'
        ? linkedStars.value
        : [...(mode === 'random' ? all.value : currentSet.value)].reverse()
  if (!batch.length) return
  if (mode === 'random')
    for (let i = batch.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[batch[i], batch[j]] = [batch[j], batch[i]]
    }
  close()
  stop()
  if (mode === 'links') paths.value = true
  if (mode !== 'cosmos') stage.value?.reset(false)
  tour.value = mode
  steps.value = batch
  seek(0, true)
  play()
}
function seek(i, fromStart = false) {
  pausedView = null
  ended = false
  cursor.value = Number(i)
  if (flight.value) {
    const offset = fromStart ? 0 : flightSeek(flight.value, cursor.value + 1)
    playback.reset(flight.value.duration, offset)
    stage.value?.reset(false)
    return
  }
  playback.reset()
  const item = steps.value[cursor.value]
  if (tour.value === 'cosmos') setLevel(item.id)
  else if (tour.value !== 'links') select(item)
}
let ended = false
const playback = replayClock(() => {
  if (tour.value === 'links' || cursor.value + 1 >= steps.value.length) {
    if (tour.value === 'links') cursor.value = steps.value.length - 1
    playing.value = false
    ended = true
    tell('漫游结束')
    return
  }
  seek(cursor.value + 1)
  playback.start(speed.value)
})
function play() {
  if (ended) seek(0, true)
  if (pausedView) {
    trail.value = pausedView.trail
    stage.value?.resume(pausedView.pose)
  } else if (tour.value) locateRecord()
  pausedView = null
  playing.value = true
  playback.start(speed.value)
}
function pause() {
  if (!playing.value) return
  pausedView = { pose: stage.value.snapshot(), trail: trail.value }
  playing.value = false
  playback.pause()
}
function stop() {
  presented.value = ''
  if (tour.value && period.value && !displayStars.value.includes(selected.value)) chosen.value = ''
  playback.reset()
  playing.value = false
  pausedView = null
  tour.value = ''
  steps.value = []
}
function back() {
  if (panel.value) close()
  else if (intro.value) skip()
  else if (immersive.value) immersive.value = false
  else if (tour.value) stop()
  else if (paths.value) paths.value = false
  else if (chosen.value) chosen.value = ''
  else if (trail.value.length) stepTime()
  else if (planet.value) setLevel(system.value)
  else if (system.value) home()
  else return false
  return true
}
function exit() {
  if (!back()) router.replace('/home')
}
function key(e) {
  if (e.key === 'Escape' && !sheet.value.open) {
    e.preventDefault()
    exit()
  }
}
onBeforeRouteLeave((to) => {
  if (to.name === 'home' && back()) return false
})
onMounted(() => {
  resize = new ResizeObserver(paint)
  resize.observe(background.value)
  window.addEventListener('keydown', key)
  load()
  unsubscribe = subscribeEntries(
    () => {
      if (!loading.value) {
        stop()
        load()
      }
    },
    { visibility: false },
  )
})
onBeforeUnmount(() => {
  if (initialMask !== lockMask.value && owner === atlasOwner()) {
    nextPosition = {
      owner, a: system.value, b: planet.value, key: chosen.value,
      filter: { ...filter }, view: stage.value?.getView(),
      preview: panel.value === 'privacy' && !!selected.value?.masked,
    }
    queueMicrotask(() => { nextPosition = null })
  }
  controller?.abort()
  unsubscribe?.()
  resize?.disconnect()
  clearTimeout(noticeTimer)
  skip()
  stop()
  window.removeEventListener('keydown', key)
})
</script>

<template>
  <section
    class="atlas"
    :class="{ dawn: light, immersive, awakening: intro, quiet: !prefs.motion }"
    aria-label="人生星图"
  >
    <canvas ref="background" class="atlas-bg" aria-hidden="true" />
    <header class="atlas-top">
      <button aria-label="返回" @click="exit"><ArrowLeft /></button>
      <h1>
        {{ paths ? '关联星轨' : title }}<small v-if="planet" class="planet-origin">{{ paths ? '小行星带' : earth ? '地球' : world(planet).model }}</small>
      </h1>
      <button aria-label="搜索星图" @click="open('search')"><Search /></button>
      <button aria-label="星图设置" @click="open('settings')"><Settings2 /></button>
    </header>
    <div class="atlas-tools">
      <button @click="open('filter')">
        <SlidersHorizontal :size="15" />{{ filter.year || '全部时光'
        }}{{ filter.archive || !filter.plans ? ' · 已筛选' : '' }}<ChevronDown :size="14" />
      </button>
      <button @click="open('catalog')">{{ sys ? '切换星体' : '五大星系' }} <ChevronDown :size="14" /></button>
      <button
        v-if="planet === 'trip' && !paths && !prefs.privateMode && !flat"
        @click="() => {
          earth = !earth
          stage.reset()
        }"
      >
        {{ earth ? '行星环' : '地球' }}
      </button>
      <button aria-label="沉浸模式" @click="immersive = true"><Maximize :size="17" /></button>
    </div>
    <AtlasStage
      ref="stage"
      :nodes="nodes"
      :level="system + '/' + planet"
      :stars="displayStars"
      :period="period"
      :return-to="period && lastExpanded.get(period)"
      :can-widen="!!trail.length"
      :has-groups="!!planet && !tour && !paths && groups.length > 1 && !prefs.privateMode"
      :favorites="prefs.privateMode ? noFavorites : favoriteKeys"
      @period="stepTime"
      :current="featured"
      :intro="intro"
      :paused="!!panel || (!!tour && !playing)"
      :touring="!!tour"
      :paths="paths"
      :belt-index="linkIndex"
      :belt="belt"
      :flight="flight"
      @pass="cursor = $event - 1"
      @navigate="navigateBelt"
      :motion="prefs.motion"
      :private-mode="prefs.privateMode"
      :playing="playing"
      :progress="playback.progress"
      @present="presented = $event"
      :quality="prefs.quality"
      :light="light"
      @flat="flat = true"
      @ready="ready = true"
      @choose="choose"
      @select="
        (s) => {
          stop()
          select(s, paths)
        }
      "
      @hold="preview"
      @pause="pause"
      @blank="immersive ? (immersive = false) : chosen && !tour && !paths ? (chosen = '') : null"
    />
    <div
      v-if="!paths && selected?.weather && prefs.motion && !prefs.privateMode"
      class="atlas-weather"
      :class="{
        rain: selected.weather.includes('雨'),
        snow: selected.weather.includes('雪'),
        sunny: selected.weather.includes('晴'),
      }"
    />
    <div class="atlas-hud">
      <div v-if="error" class="atlas-error" role="alert">{{ error }} <button @click="load">重试</button></div>
      <template v-else>
        <div v-if="showTime" class="atlas-time">
          <button aria-label="缩小" @click="stage.zoomBy(0.8)"><Minus :size="17" /></button>
          <button v-if="trail.length" class="atlas-period-name" aria-label="返回上层星环" @click="stepTime()">
            <ArrowLeft :size="14" /><span>{{ timeLabel }}</span>
          </button>
          <span v-else>{{ timeLabel }}</span>
          <button aria-label="放大" @click="stage.zoomBy(1.25)"><Plus :size="17" /></button>
        </div>
        <div v-if="planet && !tour && !paths && groups.length > 1 && !prefs.privateMode" class="atlas-groups">
          <button
            :class="{ on: !group }"
            @click="() => {
              group = ''
              chosen = ''
            }"
          >
            全部
          </button>
          <button
            v-for="[name, count] in groups"
            :key="name"
            :class="{ on: group === name }"
            @click="() => {
              group = name
              chosen = ''
            }"
          >
            {{ name }} · {{ count }}
          </button>
        </div>
        <div v-if="featured" class="atlas-current" :class="{ story: tour }" aria-live="polite">
          <button class="atlas-focus" @click="inspectRecord">
            <StarPhoto v-if="!prefs.privateMode && featured.images.length" :key="featured.key" :star="featured" :single="!!tour" />
            <span>
              <strong><Star v-if="favoriteKeys.has(featured.key) && !prefs.privateMode" class="atlas-gold" />{{ recordName(featured) }}</strong>
              <small v-if="!featured.masked">{{ paths && !linkIndex ? ties.length + ' 条关联 · 拖动旋转' : featured.day + ' · ' + featured.label }}</small>
              <JournalPreview v-if="!prefs.privateMode && !featured.masked && featured.journal"
                :key="'diary-'+featured.key" class="atlas-excerpt revealed" :text="featured.journal.slice(0,300)" />
              <span
                v-else-if="tour && !prefs.privateMode && featured.brief"
                :key="featured.key"
                class="atlas-excerpt"
                :class="{ revealed: presented === featured.key }"
              >{{ featured.brief }}</span>
            </span>
          </button>
          <button v-if="paths && !linkedStop" @click="open('related')">关联 <ChevronRight :size="15" /></button>
          <button v-else aria-label="查看详情" @click="inspectRecord"><ChevronRight /></button>
          <button
            v-if="!tour"
            aria-label="取消选中"
            @click="() => {
              chosen = ''
              paths = false
            }"
          >
            <X :size="18" />
          </button>
        </div>
        <div v-else class="atlas-caption">
          <span v-if="loading || !ready">正在汇聚星光…</span>
          <button v-else-if="!sys" @click="open('list')">
            <List :size="16" />{{ all.length }} 颗星<span class="atlas-days"> · {{ daily }} 个记录日</span>
          </button>
          <template v-else>
            <button @click="open('list')">
              <List :size="16" />
              <span v-if="trail.length">全部记录</span>
              <span v-else>{{ currentSet.length }} 颗星</span>
            </button>
            <button
              v-if="
                system === 'wish' &&
                !prefs.privateMode &&
                currentSet.some((s) => s.kind === 'wish' && s.status === 'pending')
              "
              @click="drawWish"
            >
              抽愿望
            </button>
            <button v-else-if="!prefs.privateMode && !isLocked(system)" @click="visit(path)">
              进入模块 <ChevronRight :size="14" />
            </button>
          </template>
          <button aria-label="重置视角" @click="stage.reset()"><LocateFixed :size="18" /></button>
        </div>
      </template>
      <div v-if="tour" class="atlas-play">
        <button :aria-label="playing ? '暂停' : '继续播放'" @click="playing ? pause() : play()">
          <Pause v-if="playing" /><Play v-else />
        </button>
        <input
          type="range"
          aria-label="回放进度"
          min="0"
          :max="steps.length - 1"
          :value="cursor"
          @input="($event) => {
            pause()
            seek($event.target.value)
          }"
        />
        <small>{{ cursor + 1 }}/{{ steps.length }}</small>
        <button
          @click="() => {
            speed = speed === 4 ? 1 : speed * 2
            if (playing) playback.start(speed)
          }"
        >
          {{ speed }}×
        </button>
        <button aria-label="结束漫游" @click="stop"><X /></button>
        <button v-if="isLocked(system)" aria-label="解锁记录" @click="open('privacy')"><LockKeyhole /></button>
      </div>
      <nav v-else aria-label="星图视图">
        <button :class="{ on: !paths }" @click="open('tour')"><Telescope />漫游</button>
        <button :class="{ on: paths }" @click="showPaths"><Network />星轨</button>
        <button v-if="paths && ties.length" aria-label="沿轨播放" @click="start('links')"><Play />沿轨播放</button>
        <button v-else @click="currentSet.length ? start('time') : open('tour')"><Clock3 />回放</button>
        <button @click="open('stats')"><ChartNoAxesColumn />统计</button>
        <button v-if="hasProtection && lockMask" @click="open('privacy')"><LockKeyhole />解锁</button>
        <button v-else-if="hasProtection" @click="lock"><LockKeyholeOpen />上锁</button>
      </nav>
    </div>
    <div v-if="!intro && !immersive && !showTime" class="atlas-zoom">
      <button aria-label="放大" @click="stage.zoomBy(1.25)"><Plus /></button>
      <button aria-label="缩小" @click="stage.zoomBy(0.8)"><Minus /></button>
    </div>
    <button v-if="immersive" class="atlas-leave" aria-label="退出沉浸" @click="immersive = false"><X /></button>
    <div v-if="intro" class="atlas-intro">
      <div class="birth-light"></div>
      <p>起初，只有一颗星。</p>
      <p>后来，你拥有了自己的宇宙。</p>
      <button @click="skip">跳过</button>
    </div>
    <p v-if="notice && !panel" role="status" class="atlas-toast">{{ notice }}</p>
    <dialog
      ref="sheet"
      class="atlas-sheet"
      :aria-label="titles[panel]"
      @cancel.prevent="close"
      @click.self="close"
      @close="!$event.currentTarget.open && (panel = '')"
    >
      <div class="atlas-inner" v-if="panel">
        <header>
          <h2>{{ titles[panel] }}</h2>
          <button aria-label="关闭" autofocus @click="close"><X /></button>
        </header>
        <div class="atlas-scroll" :key="panel">
          <template v-if="panel === 'privacy'">
            <p>验证后可查看{{ lockedNames }}的记录内容与照片。</p>
            <PrivacyGate title="解锁星图记录" />
          </template>
          <template v-else-if="panel === 'settings'">
            <p>
              {{ flat ? '二维兼容模式' : '3D 宇宙' }} ·
              拖动旋转，双指缩放或平移。点星系进入，点行星打开模块，点环上的卫星选中记录，长按星点查看记录，双击空白处重置视角。
            </p>
            <label
              >画质<select v-model="prefs.quality">
                <option value="auto">自动</option>
                <option value="low">省电</option>
                <option value="standard">标准</option>
                <option value="high">极致</option>
              </select></label
            >
            <label>动态星尘与镜头过渡<input type="checkbox" v-model="prefs.motion" /></label>
            <label
              >全图隐藏文字与照片<input
                type="checkbox"
                v-model="prefs.privateMode"
                @change="() => {
                  chosen = ''
                  paths = false
                  stop()
                }"
            /></label>
            <button @click="open('favorites')">
              <Star :class="{ 'atlas-gold': favorites.length }" />收藏的 {{ favorites.length }} 颗星<ChevronRight />
            </button>
            <button :disabled="!hiddenStars.length" @click="open('hidden')">
              <EyeOff />隐藏的 {{ hiddenStars.length }} 颗星<ChevronRight />
            </button>
            <button @click="startIntro">重看「星序初生」<Play /></button>
            <button
              @click="() => {
                stop()
                home()
                close()
              }"
            >
              回到本命星 <LocateFixed />
            </button>
            <p>朝夕簿锁定时只显示模块和日期。收藏、隐藏和手动关联只保存在这台设备的当前档案下，不会改动原记录。</p>
          </template>
          <template v-else-if="panel === 'filter'">
            <label
              >记录年份<select v-model="filter.year" @change="changeFilter">
                <option value="">全部时光</option>
                <option v-for="y in years" :key="y">{{ y }}</option>
              </select></label
            >
            <label
              >归档<select v-model="filter.archive" @change="changeFilter">
                <option value="">全部</option>
                <option value="no">未归档</option>
                <option value="yes">已归档</option>
              </select></label
            >
            <label>显示计划中记录<input type="checkbox" v-model="filter.plans" @change="changeFilter" /></label>
            <button class="atlas-primary" @click="close">显示 {{ currentSet.length }} 条记录</button>
          </template>
          <template v-else-if="panel === 'catalog'">
            <p v-if="sys">{{ sys.model }} · 轻触有环行星进入模块，轻触卫星查看记录。</p>
            <button
              v-if="sys"
              @click="() => {
                setLevel()
                stop()
                close()
              }"
            >
              <Orbit />返回五大星系
            </button>
            <button
              v-if="planet"
              @click="() => {
                setLevel(system)
                stop()
                close()
              }"
            >
              返回{{ sys.title }}
            </button>
            <button
              v-for="n in system === 'diary'
                ? yearsFor(all.filter((s) => s.kind === 'diary')).map(world)
                : children"
              :key="n.id"
              @click="() => {
                stop()
                close()
                sys ? setLevel(system, n.id) : setLevel(n.id)
              }"
            >
              <span class="atlas-swatch" :style="{ background: n.color || '#eca979' }"></span
              ><span
                >{{ n.title }}<small>{{ catalogCounts.get(n.id) || 0 }} 颗星</small></span
              ><ChevronRight />
            </button>
            <button @click="open('list')">查看当前记录 <List /></button>
          </template>
          <template v-else-if="panel === 'tour'">
            <p>选一条路线，随时拖动星空暂停漫游。</p>
            <button @click="start('cosmos')"><Telescope />宇宙巡游 · 五大星系<Play /></button>
            <button :disabled="!currentSet.length" @click="start('time')">
              <Clock3 />足迹漫游 · {{ title }}<Play />
            </button>
            <button :disabled="!all.length" @click="start('random')">
              <Shuffle />随机探索 · 全部星系<Play />
            </button>
            <button v-if="ties.length" @click="start('links')"><Network />沿星轨漫游<Play /></button>
            <p v-if="!currentSet.length">当前范围暂无足迹，记录生活后再来回放。</p>
            <button
              @click="() => {
                immersive = true
                close()
              }"
            >
              自由漫游 · 隐藏工具栏 <Maximize />
            </button>
          </template>
          <template v-else-if="panel === 'stats'">
            <h3>{{ title }} · {{ filter.year || '全部时光' }}</h3>
            <p>{{ currentSet.length }} 颗星 · {{ daily }} 个记录日</p>
            <p v-if="nodes[0].checkins">习惯打卡 {{ nodes[0].checkins }} 次</p>
            <p v-if="currentSet.some((s) => s.kind === 'task')">
              待办完成率 {{ Math.round(nodes[0].progress * 100) }}%
            </p>
            <div
              v-for="[key, count] in groupCounts(currentSet, isLocked(system) ? 'system' : planet ? 'kind' : sys ? 'planet' : 'system')"
              :key="key"
              class="atlas-stat"
            >
              <span>{{
                byId[key]?.title ||
                planets[key]?.title ||
                { checkin: '打卡', log: '愿望留痕', contact: '好友录' }[key] ||
                key + ' 年'
              }}</span>
              <i
                ><b
                  :style="{
                    width: (count / currentSet.length) * 100 + '%',
                    background: byId[key]?.color || planets[key]?.color || 'var(--accent)',
                  }"
                ></b></i
              >{{ count }}
            </div>
            <div v-for="[name, value] in metric" :key="name">
              <p v-if="value">{{ name }} · {{ value }}</p>
            </div>
            <h3 v-if="months.length">最活跃的月份</h3>
            <div v-for="[name, value] in months" :key="name" class="atlas-stat">
              <span>{{ name }}</span
              ><i><b :style="{ width: (value / months[0][1]) * 100 + '%' }"></b></i>{{ value }}
            </div>
            <button @click="open('list')">浏览记录 <ChevronRight /></button>
          </template>
          <template v-else-if="panel === 'info' && selected">
            <p v-if="!selected.masked">{{ selected.label }} · {{ selected.day }}{{ selected.archived ? ' · 已归档' : '' }}</p>
            <h3>{{ recordName(selected) }}</h3>
            <button v-if="selected.masked" class="atlas-primary" @click="open('privacy')">
              <LockKeyhole />解锁查看内容
            </button>
            <template v-else-if="!prefs.privateMode">
              <StarPhoto v-if="selected.images.length" :star="selected" />
              <JournalText v-if="selected.journal" :content="selected.journal" />
              <p v-else-if="selected.brief">{{ selected.brief }}</p>
              <p>{{ [selected.group, ...selected.tags].join(' · ') }}</p>
              <p v-if="selected.kind === 'trip' && !selected.coords">
                在旅行的更多信息中填写经纬度，即可点亮地球上的地点。
              </p>
              <button class="atlas-primary" @click="original(selected)">查看原记录 <ChevronRight /></button>
            </template>
            <button @click="toggleFavorite" :aria-pressed="favoriteKeys.has(chosen)">
              <Star :class="{ 'atlas-gold': favoriteKeys.has(chosen) }" />{{ favoriteKeys.has(chosen) ? '取消收藏' : '收藏星点' }}
            </button>
            <button
              v-if="!selected.masked"
              @click="() => {
                paths = true
                open('related')
              }"
            >
              <Network />关联星轨 · {{ ties.length }}<ChevronRight />
            </button>
            <button @click="hideRecord"><EyeOff />在星图中隐藏</button>
          </template>
          <template v-else>
            <template v-if="panel === 'related'">
              <button v-if="!prefs.privateMode" @click="open('link')"><Link2 />手动关联</button>
              <button v-if="ties.length" @click="start('links')">沿星轨漫游 <Play /></button>
              <p>每颗小行星代表一条记录。单指旋转，双指平移或缩放，双击空白复位。轻点定位，长按预览。沿轨播放会从小行星带上方匀速飞过。细分支表示已有的关联，同日、人物、地点和标签等关联建议不会自动写入记录。</p>
            </template>
            <input
              v-if="!prefs.privateMode"
              type="search"
              v-model="query"
              placeholder="搜索标题、人物、地点或标签"
              aria-label="搜索记录"
              @input="pageSize = 40"
            />
            <p v-if="panel === 'hidden' && hiddenStars.length">点选要恢复的星点。</p>
            <p v-if="!visible.length">{{ panel === 'hidden' && !hiddenStars.length ? '没有隐藏的星点。' : '没有符合条件的星点。' }}</p>
            <button
              v-for="s in visible.slice(0, pageSize)"
              :key="s.key"
              class="atlas-row"
              @click="panel === 'hidden' ? restoreStar(s) : panel === 'link' ? toggleLink(s) : preview(s)"
            >
              <Star v-if="favoriteKeys.has(s.key) && !prefs.privateMode" class="atlas-gold" />
              <span v-else class="atlas-swatch" :style="{ background: s.color }"></span>
              <span
                ><strong>{{ recordName(s) }}</strong
                ><small v-if="!s.masked"
                  >{{ s.label + ' · ' + s.day }} {{ panel === 'related' ? reason.get(s.key) : '' }}</small
                ><JournalPreview v-if="!prefs.privateMode && !s.masked && s.journal"
                  class="atlas-journal" :text="diarySnippet(s.journal)" :term="query" /></span>
              <small v-if="panel === 'link'">{{ reason.get(s.key) === '手动关联' ? '解除' : '关联' }}</small
              ><small v-else-if="panel === 'hidden'" class="atlas-restore">恢复</small><ChevronRight v-else />
            </button>
            <button v-if="visible.length > pageSize" @click="pageSize += 40">继续加载</button>
          </template>
          <p v-if="notice" role="status">{{ notice }}</p>
        </div>
      </div>
    </dialog>
  </section>
</template>
