<script setup>
import { satellite, behind, outsideSphere, silhouette, beginTurn, turnPhase } from './depth.js'
import { timeOrbits } from './timeRings.js'
import { drawPeriods } from './periods.js'
import { beltFrame, flightPosition, panBelt } from './linkLabels.js'
import { drawBelt, goldStar } from './beltPaint.js'
import { drawCaptions } from './replay.js'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { loadDiscs, drawGalaxy, beacon, mesh, drawCluster, rock, edge } from './galaxies.js'
import { planets } from './catalog.js'
import StarPhoto from './StarPhoto.vue'
import { halo, spark, tau, clamp, layout, project, orbits, random, clusters, ringPoint } from './sky.js'

let caption
const props = defineProps({
  nodes: Array,
  stars: Array,
  period: Object,
  returnTo: Object,
  canWiden: Boolean,
  hasGroups: Boolean,
  favorites: Set,
  current: Object,
  level: String,
  light: Boolean,
  quality: String,
  motion: Boolean,
  playing: Boolean,
  progress: Function,
  touring: Boolean,
  intro: Boolean,
  paths: Boolean,
  beltIndex: Number,
  belt: Array,
  flight: Object,
  privateMode: Boolean,
  paused: Boolean,
})
const emit = defineEmits(['choose', 'select', 'blank', 'pause', 'flat', 'ready', 'hold', 'period', 'present', 'navigate', 'pass'])
const host = ref(),
  dust = ref(),
  space = ref(),
  satellites = ref()
let engine,
  observer,
  frame,
  last = 0,
  alive = true,
  hit = [],
  markers = [],
  badges = [],
  ringShift = 0,
  time = 0,
  orbit = 0,
  turn = null,
  presented = '',
  version = 0,
  dirty = true,
  transition = 0
let px = 1,
  slow = 0,
  autoLow = false,
  flat = false
const labels = new Map(),
  photos = new Map(),
  targets = new Map(),
  bundles = new Map()
const closeZoom = ref(false)
const thumbnails = computed(() =>
  !closeZoom.value || props.touring || props.nodes.length !== 1 || props.paths || props.privateMode
    ? []
    : props.stars.filter((s) => s.images.length).slice(0, 6),
)
watch(
  thumbnails,
  () => {
    dirty = true
  },
  { flush: 'post' },
)
const view = { yaw: 0, pitch: 0, dist: 1, zoom: 1, width: 0, height: 0, dx: 0, dy: 0, quality: 'standard' }
const quality = computed(() =>
  props.quality === 'auto' ? (navigator.hardwareConcurrency <= 4 ? 'low' : 'standard') : props.quality,
)
let beltCaptions = [], position = 0, beltScene = null, panDrag = false
const rings = computed(() => props.period ? timeOrbits(props.stars) : orbits(props.stars, 36, props.current))
const focusPoint = computed(() => props.touring && props.current && props.period
  ? rings.value.flatMap(r => r.points).find(p => p.star.key === props.current.key)
  : null)
const rand = random(731),
  particles = Array.from({ length: 650 }, () => [rand(), rand(), rand(), rand()])
const discs = loadDiscs(() => {
  dirty = true
})
let map = [],
  origin = null,
  introTime = 0
const large = ref(false)
const groups = computed(() => props.paths ? [] : clusters(props.nodes, props.stars, large.value))
const targetsList = computed(() =>
  groups.value.flatMap((group, i) =>
    group.points.map((point, j) => ({
      point,
      key: i + '-' + j,
      name: point.star
        ? props.privateMode
          ? point.star.label + ' · ' + point.star.day
          : point.star.title
        : planets[point.id]?.title || point.id + ' 年',
    })),
  ),
)
function activate(point) {
  if (point.star) emit('select', point.star)
  else fly(point)
}
function fly(n) {
  const p = hit.find((point) => point.n.id === n.id && point.n.destination === n.destination)
  origin = p && props.motion && !props.paused ? { x: p.x - view.width / 2, y: p.y - view.height / 2 } : null
  emit('pause')
  emit('choose', n)
}
function reset(animate = true) {
  Object.assign(view, { yaw: 0, pitch: 0, zoom: 1, dx: 0, dy: 0 })
  Object.assign(view, { panX: 0, panY: 0, panZ: 0 })
  ringShift = 0
  transition = animate && props.motion && !props.paused ? 1 : 0
  dirty = true
}
function resize() {
  if (!host.value) return
  const { clientWidth: w, clientHeight: h } = host.value
  if (!w || !h) return
  view.quality = props.quality === 'auto' && autoLow ? 'low' : quality.value
  px = Math.min(window.devicePixelRatio || 1, view.quality === 'low' ? 1 : view.quality === 'high' ? 2.5 : 1.65)
  view.landscape = host.value.matches('.atlas:not(.immersive) .atlas-stage') && matchMedia('(max-height:550px) and (orientation:landscape)').matches
  view.width = w
  view.height = h
  view.dist = h / (2 * Math.tan(Math.PI / 8))
  dust.value.width = Math.round(w * px)
  dust.value.height = Math.round(h * px)
  satellites.value.width = dust.value.width
  satellites.value.height = dust.value.height
  engine?.resize(w, h, px)
  map = layout(props.nodes, w, h, props.nodes.length === 1)
  large.value = Math.min(w, h) > 620
  dirty = true
  version++
}
function fallback() {
  flat = true
  emit('flat')
  engine?.dispose()
  engine = null
  dirty = true
}
onMounted(async () => {
  observer = new ResizeObserver(resize)
  observer.observe(host.value)
  resize()
  document.addEventListener('visibilitychange', visibility)
  frame = requestAnimationFrame(tick)
  try {
    const { makeSpace } = await import('./space.js')
    if (!alive) return
    if (!space.value.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'low-power' }))
      throw new Error('WebGL 2 unavailable')
    engine = makeSpace(space.value)
    space.value.addEventListener('webglcontextlost', fallback, { once: true })
    resize()
  } catch {
    fallback()
  }
  if (alive) emit('ready')
})
function visibility() {
  cancelAnimationFrame(frame)
  if (!document.hidden) {
    last = 0
    dirty = true
    frame = requestAnimationFrame(tick)
  } else {
    cancel()
    emit('pause')
  }
}
onBeforeUnmount(() => {
  alive = false
  cancel()
  observer?.disconnect()
  document.removeEventListener('visibilitychange', visibility)
  cancelAnimationFrame(frame)
  space.value?.removeEventListener('webglcontextlost', fallback)
  engine?.dispose()
})
watch(() => [props.nodes, props.quality], resize, { flush: 'post' })
// A list/search result may currently be on the far side. Locate it once,
// then allow subsequent manual rotation to put it behind the planet again.
watch(() => props.current?.key, key => {
  if (!key || props.touring || !props.period || !view.width) return
  const n = layout(props.nodes, view.width, view.height, true)[0]
  const center = silhouette(project(n, view), n.r, view)
  for (const lane of rings.value) {
    const point = lane.points.find(p => p.star.key === key)
    if (!point) continue
    const site = satellite(n, point.angle + orbit, lane.radius, view)
    if (behind(site, center, 8) || site.x < 12 || site.y < 12 ||
        site.x > view.width - 12 || site.y > view.height - 12) {
      reset(false)
      orbit = beginTurn(point, orbit, true).to
    }
    break
  }
}, { flush: 'post' })
watch(() => [props.stars, props.period, props.current, props.light, props.favorites], () => {
  badges = []
  markers = []
  if (props.nodes[0]?.type === 'earth') version++
  dirty = true
}, { flush: 'post' })
watch(
  () => props.level,
  () => {
    hit = []
    markers = []
    turn = null
    orbit = 0
    reset(!props.touring)
  },
)
watch([() => props.paths, () => props.touring, () => props.paths && props.stars[0]?.key], ([paths], [wasPaths]) => {
  beltCaptions = []
  position = 0
  beltScene = null
  presented = ''
  if (paths || wasPaths) reset(false)
})
watch(() => props.beltIndex, () => {
  if (!props.paths) return
  if (!props.touring) Object.assign(view, { panX: 0, panY: 0, panZ: 0 })
  dirty = true
})
watch(
  () => props.intro,
  (val) => {
    if (val) {
      reset(false)
      introTime = performance.now()
    }
    dirty = true
  },
)
watch(
  () => [props.motion, props.paths, props.paused, props.privateMode, props.touring],
  () => {
    dirty = true
  },
)
function tickBelt(ctx, front, delta) {
  let target = props.beltIndex
  if (props.flight) {
    position = flightPosition(props.flight, props.progress())
    target = clamp(Math.round(position), 1, props.belt.length - 1)
    if (props.beltIndex !== target) emit('pass',target)
    if (!props.motion) position = target
  } else if (!props.motion || Math.abs(position-target) < 0.005) position = target
  else position += (target-position)*(1-Math.exp(-delta*13))
  const cam = { ...view, bottomInset:view.landscape ? (props.touring ? 146 : 72) : 0 }
  const scene = beltFrame(props.belt,position,cam,props.flight)
  beltScene = scene
  const {captions,ready} = drawBelt(ctx,front,engine,scene,cam,props,time,beltCaptions,target)
  beltCaptions = captions
  markers = scene.rocks.filter(p => !p.hidden)
  const item = props.belt[target]?.star
  if (props.touring && item && ready && item.key !== presented) {
    presented = item.key
    emit('present', presented)
  }
}
function tick(now) {
  frame = requestAnimationFrame(tick)
  const moving = props.intro || props.playing || transition || ringShift || pointers.size
  const fps = view.quality === 'low' ? 20 : moving ? 60 : props.quality === 'high' ? 45 : 27
  if (!view.width || (!dirty && (props.paused || (!moving && !props.motion) || now - last < 1000 / fps - 1)))
    return
  const delta = last ? Math.min(0.08, (now - last) / 1000) : 0
  if (props.quality === 'auto' && !autoLow && !dirty && delta > 0.064 && ++slow > 14) {
    autoLow = true
    resize()
  }
  if (props.motion && !props.paused) time += delta
  last = now
  dirty = false
  if (!props.paused) transition = Math.max(0, transition - delta)
  if (!transition) origin = null
  if (!props.paused) ringShift = Math.sign(ringShift) * Math.max(0, Math.abs(ringShift) - delta * 0.52)
  // Only the playback clock advances a shot. Pause/seek/speed changes
  // drive the camera and the content reveal together, even at low FPS.
  const focus = focusPoint.value
  const progress = focus ? props.progress() : 0
  if (focus) {
    if (turn?.key !== focus.star.key || (!props.motion && !turn.snap)) {
      turn = beginTurn(focus, orbit, props.paused || !props.motion)
      caption = null
    }
    if (!props.paused || turn.snap) orbit = turnPhase(turn, progress)
  } else {
    turn = null
    if (props.motion && !props.paused && !props.paths) orbit += delta * 0.031
  }
  const k = transition ** 3
  const topInset = view.landscape && props.period ? 50 : 0
  const bottomInset = view.landscape ? (props.touring ? 140 : props.hasGroups ? 114 : props.current ? 70 : 0) : 0
  const frameScale = focus && view.landscape ? clamp((view.height - topInset - bottomInset) / view.height * 1.13, 0.44, 1) : 1
  const cam = {
    ...view,
    topInset,
    bottomInset,
    dx: view.dx + (origin?.x || 0) * k,
    dy: view.dy + (origin?.y || 0) * k + (focus ? (topInset - bottomInset) / 2 : 0),
    zoom: view.zoom * frameScale * (1 - 0.54 * k + ringShift),
    yaw: view.yaw + 0.65 * k,
    pitch: view.pitch - 0.18 * k,
    spin: props.period ? -orbit : undefined,
  }
  const nodes = map.map((p, i) => {
    const reveal = props.intro && i ? clamp((now - introTime - 2450 - i * 260) / 950, 0.001, 1) : 1
    return {
      ...p,
      x: p.x * reveal,
      y: p.y * reveal + (i && props.motion ? Math.sin(time * 0.64 + i) * 3 : 0),
      r: p.r * reveal,
    }
  })
  const ctx = dust.value.getContext('2d')
  ctx.setTransform(px, 0, 0, px, 0, 0)
  ctx.clearRect(0, 0, view.width, view.height)
  const front = satellites.value.getContext('2d')
  front.setTransform(px, 0, 0, px, 0, 0)
  front.clearRect(0, 0, view.width, view.height)
  if (props.paths && props.belt.length) {
    hit = []
    for (const el of labels.values()) el.style.visibility = 'hidden'
    tickBelt(ctx,front,delta)
    return
  }
  const projected = nodes.map((n) => project(n, cam))
  if (!projected[0]) return
  const main = engine && nodes.length === 1 ? silhouette(projected[0], nodes[0].r, cam) : projected[0]
  const moons = [], miniatures = engine ? [] : null
  markers = []
  hit = []
  closeZoom.value = cam.zoom >= 1.15
  for (const el of photos.values()) el.style.visibility = 'hidden'
  for (const el of targets.values()) el.style.visibility = 'hidden'
  const ink = props.light ? '#674e99' : '#dfd6ff'
  // Debris disc, with a slow orbital drift at a different depth from the planets.
  const overview = nodes[0].type === 'beacon'
  const system = nodes[0].type === 'galaxy'
  if (!overview && !system) {
    ctx.save()
    ctx.translate(main.x, main.y)
    ctx.rotate(-0.24 + cam.pitch * 0.4)
    const size = Math.min(cam.width * 0.39, cam.height * 0.4) * cam.zoom
    for (let i = 0; i < (view.quality === 'low' ? 190 : 650); i++) {
      const [u, a, b, d] = particles[i],
        angle = a * tau + time * 0.022 + cam.yaw
      const r = size * (0.43 + u * 0.66)
      ctx.globalAlpha = 0.06 + 0.54 * d
      ctx.fillStyle = i % 3 ? ink : nodes[0].color
      ctx.fillRect(
        Math.cos(angle) * r,
        Math.sin(angle) * r * (0.53 + cam.pitch * 0.45) + (b - 0.5) * size * 0.14,
        d * 1.65 + 0.35,
        d * 1.65 + 0.35,
      )
    }
    ctx.restore()
  } else {
    if (system) drawGalaxy(ctx, discs[nodes[0].id], nodes[0], main, cam, time, props.light, true)
    mesh(ctx, projected, props.light, overview)
  }
  const occupied = []
  for (const { point: p, index: i } of projected
    .map((point, index) => ({ point, index }))
    .sort((a, b) => b.point.depth - a.point.depth)) {
    const n = nodes[i],
      el = labels.get(n.id)
    const glow = props.light ? '#7968ae' : n.color
    const boost = n.id === 'focus' ? Math.min(n.minutes / 300, 1.7) : 0
    if (n.type === 'beacon') beacon(ctx, p.x, p.y, p.r, time, props.light)
    else if (n.type === 'galaxy') {
      if (i) drawGalaxy(ctx, discs[n.id], n, p, cam, time, props.light, false)
    } else {
      halo(ctx, p.x, p.y, p.r * ((i ? 2.7 : 3.3) + boost), glow, props.light ? 0.37 : 0.83)
      if (!engine) {
        const g = ctx.createRadialGradient(p.x - p.r * 0.4, p.y - p.r * 0.5, 0, p.x, p.y, p.r)
        g.addColorStop(0, '#fff9df')
        g.addColorStop(0.55, n.color)
        g.addColorStop(1, '#413664')
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.r, 0, tau)
        ctx.fill()
        for (const radius of [1.76, 2.07, 2.32]) {
          ctx.strokeStyle = props.light ? '#60417abf' : n.color
          ctx.lineWidth = n.type === 'saturn' && radius === 1.76 ? p.r * 0.23 : 1.2
          ctx.beginPath()
          for (let j = 0; j <= 96; j++) {
            const v = ringPoint(n, (tau * j) / 96, radius)
            const q = project({ x: n.x + v.x * n.r, y: n.y + v.y * n.r, z: n.z + v.z * n.r, r: 1 }, cam)
            if (behind(q, p, ctx.lineWidth * 0.5)) ctx.moveTo(q.x, q.y)
            else ctx.lineTo(q.x, q.y)
          }
          ctx.stroke()
        }
        ctx.lineWidth = 1
      }
    }
    const cluster = groups.value[i - 1]
    if (cluster) {
      const sites = drawCluster(ctx, cluster, n, p, cam, props.light, hit, markers, time, front, engine && moons, miniatures)
      sites.forEach(({ x, y, hidden }, j) => {
        const el = targets.get(i - 1 + '-' + j)
        if (!el || hidden || x < 0 || y < 0 || x > cam.width || y > cam.height || props.intro) return
        el.style.transform = 'translate3d(' + (x - 13) + 'px,' + (y - 13) + 'px,0)'
        el.style.visibility = 'visible'
      })
    }
    if (el) {
      const offset =
        overview && i ? 0.64 : system && i ? 2.36 * Math.hypot(Math.sin(n.roll), Math.cos(n.roll) * n.ratio) : 1
      const x = clamp(p.x, 47, view.width - 47),
        y = p.y + p.r * offset + 5
      const visible =
        p.r > 9 &&
        nodes.length > 1 &&
        Math.abs(p.x - x) < 46 &&
        y > 0 &&
        y < view.height - 32 &&
        !occupied.some((o) => Math.abs(o.x - x) < 78 && Math.abs(o.y - y) < 37) &&
        !projected.some(
          (q) =>
            q !== p &&
            Math.abs(q.x - x) < q.r * (overview ? 0.42 : 1) + 32 &&
            Math.abs(q.y - y - 17) < q.r * (overview ? 0.42 : 1) + 14,
        )
      if (visible) occupied.push({ x, y })
      el.style.visibility = visible ? 'visible' : 'hidden'
      el.style.transform = 'translate3d(' + (x - 46) + 'px,' + y + 'px,0)'
    }
    hit.push({ ...p, n })
  }
  if (!system && nodes[0].type !== 'earth' && nodes.length === 1) {
    if (props.period?.children.length) {
      badges = drawPeriods(front, main, nodes[0], cam, orbit, props.period, bundles, particles, props.light, engine && moons)
    }
    ctx.save()
    if (!engine) outsideSphere(ctx, main, cam)
    let previous = []
    for (const { radius, points } of rings.value) {
      const pos = (angle) => satellite(nodes[0], angle, radius, cam)
      ctx.beginPath()
      for (let j = 0; j <= 90; j++) {
        const pt = pos((tau * j) / 90)
        ctx.lineTo(pt.x, pt.y)
      }
      ctx.strokeStyle = ink + '55'
      ctx.lineWidth = 0.85
      ctx.stroke()
      const sites = points.map(({ angle, star }) => ({ ...pos(angle + orbit), star, angle }))
      for (const [j, site] of sites.entries()) {
        const next = sites[(j + 1) % sites.length]
        if (sites.length > 1 && site.star.planet === next.star.planet) edge(ctx, site, next, site.star.color, 0.68)
        if (sites.length > 5) {
          const other = sites[(j + 2) % sites.length]
          if (other.star.planet === site.star.planet) edge(ctx, site, other, ink, 0.31)
        }
        if (previous.length) {
          const k = Math.round((j * previous.length) / sites.length)
          for (const q of [k, k + 1]) {
            const near = previous[q % previous.length]
            if (near.star.planet === site.star.planet) edge(ctx, site, near, ink, 0.43)
          }
        }
      }
      previous = sites
      for (const pt of [...sites].sort((a, b) => a.depth - b.depth)) {
        const { star, angle } = pt
        const active = props.current?.key === star.key
        const color = props.light ? '#774c99' : star.color
        if (star.kind === 'exercise' && star.distance && !behind(pt, main)) {
          ctx.beginPath()
          ctx.moveTo(pt.x, pt.y)
          for (let j = 1; j <= 10; j++) {
            const trail = pos(angle + orbit - j * Math.min(star.distance, 20) * 0.0018)
            ctx.lineTo(trail.x, trail.y)
          }
          ctx.strokeStyle = color + '9a'
          ctx.lineWidth = 2
          ctx.stroke()
        }
        const dense = props.period && props.stars.length > 36
        const favorite = props.favorites.has(star.key)
        const rear = pt.depth < main.depth
        const opacity = active ? 1 : star.archived ? 0.46 : props.current ? 0.72 : 1
        const size = clamp(nodes[0].r * (active ? 0.142 : dense ? 0.069 : 0.097 + star.rating * 0.004), 3, active ? 13 : 10)
        const screenSize = size * pt.r
        if (engine) {
          moons.push({ world: pt.world, size, color: active ? '#fff1ba' : star.color, intensity: opacity * (rear ? 0.78 : 1) })
        }
        if (behind(pt, main)) continue
        front.save()
        if (rear) outsideSphere(front, main, cam)
        if (!dense || favorite || active) {
          halo(front, pt.x, pt.y, screenSize * (active ? 3.2 : 2.25), color, opacity * (active ? 0.62 : 0.22))
        }
        front.globalAlpha = opacity
        if (!engine) rock(front, pt, screenSize, color, props.light, angle, true)
        if (star.planned || active || star.progress > 0) {
          const arc = star.kind === 'book' && star.progress > 0 ? clamp(star.progress / 100, 0, 1) : 1
          front.beginPath()
          front.arc(pt.x, pt.y, screenSize + 3, -tau / 4, -tau / 4 + tau * arc)
          front.strokeStyle = active && !props.light ? '#fff7cf' : color
          front.lineWidth = active ? 1.7 : 1.3
          if (star.planned) front.setLineDash([3, 3])
          front.stroke()
        }
        if (favorite) goldStar(front,pt.x+screenSize*0.8,pt.y-screenSize,6)
        front.restore()
        const photo = photos.get(star.key)
        if (
          photo && !rear &&
          pt.x > 24 &&
          pt.x < view.width - 24 &&
          pt.y > 34 &&
          pt.y < view.height - 34 &&
          !occupied.some((o) => Math.abs(o.x - pt.x) < 54 && Math.abs(o.y - pt.y) < 66)
        ) {
          occupied.push({ x: pt.x, y: pt.y })
          photo.style.visibility = 'visible'
          photo.style.transform = 'translate3d(' + (pt.x - 21) + 'px,' + (pt.y - 26) + 'px,0)'
        }
        markers.push(pt)
      }
    }
    ctx.restore()
  }
  if (engine) {
    // Depth sorting changes during rotation. Keep mesh indices bound to the same modules.
    miniatures.sort((a,b)=>a.id.localeCompare(b.id))
    const scene = miniatures.length ? nodes.concat(miniatures) : nodes
    const signature = miniatures.length ? version+':'+miniatures.map(n=>n.id).join(',') : version
    markers.push(...engine.render(scene, cam, time, props.privateMode ? [] : props.stars, props.current, signature, moons))
  }
  const selectedPoint = props.current && markers.find(m => m.star?.key === props.current.key)
  const revealed = !focus || (selectedPoint && selectedPoint.depth >= main.depth && (turn.snap || progress >= 0.14))
  if (props.touring && props.current && revealed && presented !== props.current.key) {
    presented = props.current.key
    emit('present', presented)
  } else if (!props.touring) presented = ''
  if (selectedPoint && props.period && revealed) {
    front.save()
    if (selectedPoint.depth < main.depth) outsideSphere(front, main, cam)
    spark(front, selectedPoint.x, selectedPoint.y, 13, props.light ? '#6b408c' : '#fff8db')
    front.restore()
  }
  if (!props.privateMode && !system && nodes.length === 1) {
    if (cam.width > 670 && !cam.bottomInset) occupied.push({x:cam.width-32,y:cam.height/2,half:40,halfHeight:100})
    caption = drawCaptions(front, cam, main, markers, occupied, revealed && props.current, props.light, caption, props.touring)
  } else {
    caption = null
  }
}
const pointers = new Map()
let tap,
  gesture,
  held,
  lastTap = 0
function coords(e) {
  const b = host.value.getBoundingClientRect()
  return { x: e.clientX - b.left, y: e.clientY - b.top }
}
function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}
function cancel() {
  panDrag = false
  dirty = true
  tap = null
  gesture = null
  clearTimeout(held)
  pointers.clear()
}
function down(e) {
  if (e.button !== 0 && !(props.paths && e.button === 2)) return
  emit('pause')
  host.value.setPointerCapture(e.pointerId)
  const p = coords(e)
  pointers.set(e.pointerId, p)
  clearTimeout(held)
  if (pointers.size === 1) {
    const button = e.target.closest('button')
    panDrag = props.paths && (e.shiftKey || e.button === 2)
    if (panDrag) return
    tap = { ...p, button }
    held = setTimeout(() => {
      if (tap) {
        dispatchTap(tap, true)
        tap = null
      }
    }, 550)
  } else {
    panDrag = false
    tap = null
    const [a, b] = pointers.values()
    gesture = { start: Math.max(1, distance(a, b)), a, b, ...view, scene: beltScene }
  }
}
let wheelLock = 0
function zoom(factor, focus, pinch, wheel = false) {
  emit('pause')
  if (pinch?.changed || (wheel && performance.now() < wheelLock)) return
  const children = props.period?.children
  const deeper = children?.length && factor >= 1.18
  if (deeper || (props.canWiden && factor <= 0.84)) {
    if (pinch) pinch.changed = true
    if (wheel) wheelLock = performance.now() + 300
    let child
    if (deeper) {
      let index = props.returnTo ? children.indexOf(props.returnTo) : children.length - 1
      if (focus) {
        let best = 54
        badges.forEach((point, i) => {
          if (point.hidden) return
          const d = Math.min(distance(focus, point), point.anchor ? distance(focus, point.anchor) : Infinity)
          if (d < best) {
            index = i
            best = d
          }
        })
      }
      child = children[index] || children.at(-1)
    }
    emit('period', child)
    return
  }
  view.zoom = clamp(factor, props.paths ? 0.3 : 0.56, props.paths ? 3.6 : 3.4)
  dirty = true
}
function refocus(deeper) {
  Object.assign(view, { zoom: 1, dx: 0, dy: 0 })
  transition = 0
  ringShift = props.motion && !props.paused ? (deeper ? -0.15 : 0.16) : 0
  dirty = true
}
function move(e) {
  const prev = pointers.get(e.pointerId)
  if (!prev) return
  const p = coords(e)
  pointers.set(e.pointerId, p)
  if (tap && distance(tap, p) < 6) return
  tap = null
  clearTimeout(held)
  if (pointers.size === 2 && gesture) {
    const [a, b] = pointers.values(),
      g = gesture
    zoom((g.zoom * distance(a, b)) / g.start, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, g)
    if (g.changed) return
    const dx = (a.x + b.x - g.a.x - g.b.x) / 2
    const dy = (a.y + b.y - g.a.y - g.b.y) / 2
    if (props.paths && g.scene) {
      Object.assign(view,panBelt(g,g.scene,dx,dy))
    } else {
      view.dx = clamp(g.dx + dx, -view.width * 0.44, view.width * 0.44)
      view.dy = clamp(g.dy + dy, -view.height * 0.44, view.height * 0.44)
    }
  } else if (props.paths && panDrag && beltScene) {
    Object.assign(view,panBelt(view,beltScene,p.x-prev.x,p.y-prev.y))
  } else if (props.paths) {
    view.yaw -= (p.x-prev.x)*0.01
    view.pitch += (p.y-prev.y)*0.009
  } else {
    view.yaw += (p.x - prev.x) * 0.009
    view.pitch = clamp(view.pitch + (p.y - prev.y) * 0.008, -1.15, 1.15)
  }
  dirty = true
}
function pick(p, long) {
  if (props.paths) {
    const name = !props.privateMode && beltCaptions.find(c => Math.abs(p.x-c.x)<=c.half && Math.abs(p.y-c.y)<=15)
    const rock = name ? markers.find(m=>m.star.key===name.key)
      : markers.slice().reverse().find(m=>distance(p,m)<Math.max(14,m.r*1.18))
    if (rock) {
      if (long || rock.index === props.beltIndex || (props.touring && !rock.index)) emit('hold',rock.star)
      else emit('navigate',rock.index)
      return
    }
  }
  const periodIndex = badges.findIndex(b => b.anchor && distance(b.anchor, p) <= 15)
  if (periodIndex >= 0) {
    emit('period', props.period.children[periodIndex])
    return
  }
  const moduleHub = hit.find((h) => !h.mini && h.n.model && h.n.type !== 'galaxy' && distance(p, h) < h.r)
  if (moduleHub && !props.period) {
    fly(moduleHub.n)
    return
  }
  const found = markers.reduce(
    (best, m) => (distance(m, p) < Math.min(17, best ? distance(best, p) : 18) ? m : best),
    null,
  )
  if (found) {
    emit(long ? 'hold' : 'select', found.star)
    return
  }
  const mini = hit
    .filter((h) => h.mini && distance(h, p) < Math.max(13, h.r * 1.7))
    .sort((a, b) => distance(a, p) - distance(b, p))[0]
  const obj =
    mini || hit.find((h) => !h.mini && distance(h, p) < Math.max(22, h.r * (h.n.type === 'galaxy' ? 0.81 : 1.19)))
  if (obj) fly(obj.n)
  else if (!long) {
    const now = performance.now()
    if (now - lastTap < 330) reset()
    else emit('blank')
    lastTap = now
  }
}
// Resolve button taps on pointer-up. A second finger can still start
// a pinch when Android targets the edge of a nearby label.
function dispatchTap(p, long) {
  const data = p.button?.dataset
  if (data?.period !== undefined) {
    const child = props.period?.children[Number(data.period)]
    if (child) emit('period', child)
  } else if (data?.node) {
    const node = props.nodes.find((n) => n.id === data.node)
    if (node) fly(node)
  } else if (data?.target) {
    pick(p, long)
  } else if (data?.photo) {
    const star = thumbnails.value.find((s) => s.key === data.photo)
    if (star) emit('hold', star)
  } else pick(p, long)
}
function up(e) {
  if (!pointers.has(e.pointerId)) return
  panDrag = false
  if (tap) dispatchTap(tap, false)
  clearTimeout(held)
  tap = null
  pointers.delete(e.pointerId)
}
defineExpose({
  reset,
  refocus,
  zoomBy: (factor) => zoom(view.zoom * factor),
  getView: () => ({ ...view }),
  snapshot: () => ({ view:{ ...view }, time, transition, origin, ringShift, orbit, turn, caption }),
  resume: (snapshot) => {
    const { yaw, pitch, zoom, dx, dy, panX, panY, panZ } = snapshot.view
    Object.assign(view, { yaw, pitch, zoom, dx, dy, panX, panY, panZ })
    orbit = snapshot.orbit
    turn = snapshot.turn
    caption = snapshot.caption
    ringShift = snapshot.ringShift
    time = snapshot.time
    transition = snapshot.transition
    origin = snapshot.origin
    last = 0
    dirty = true
  },
  restore: ({ yaw, pitch, zoom, dx, dy }) => {
    Object.assign(view, { yaw, pitch, zoom, dx, dy })
    transition = 0
    dirty = true
  },
})
</script>

<template>
  <div
    class="atlas-stage"
    ref="host"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="up"
    @pointercancel="cancel"
    @wheel.prevent="zoom(view.zoom * Math.exp(-$event.deltaY * 0.001), coords($event), null, true)"
    @contextmenu.prevent
  >
    <canvas ref="dust" />
    <canvas ref="space" />
    <canvas ref="satellites" />
    <button
      v-for="(child, i) in period?.children"
      :key="'period-' + child.start + '-' + child.end"
      class="atlas-bundle"
      :class="{ wide: child.badge.length > 5 }"
      :ref="(el) => (el ? bundles.set(i, el) : bundles.delete(i))"
      :data-period="i"
      :aria-label="'展开' + child.label + '，' + child.count + ' 条记录'"
      @click.stop="!$event.detail && emit('period', child)"
    >
      <strong>{{ child.badge }}</strong>
      <small>{{ child.count }}<template v-if="child.count < 10000"> 条</template></small>
    </button>
    <button
      v-for="star in thumbnails"
      :key="star.key"
      class="atlas-thumbnail"
      :ref="(el) => (el ? photos.set(star.key, el) : photos.delete(star.key))"
      :aria-label="star.title"
      :data-photo="star.key"
      @click.stop="!$event.detail && emit('hold', star)"
    >
      <StarPhoto :star="star" single />
    </button>
    <button
      v-for="node in nodes"
      :key="node.id"
      class="planet-label"
      :ref="(el) => (el ? labels.set(node.id, el) : labels.delete(node.id))"
      :data-node="node.id"
      @click.stop="!$event.detail && fly(node)"
    >
      <strong>{{ node.title }}</strong
      ><small>{{ node.count }} 颗星</small>
    </button>
    <button
      v-for="{ key, name, point } in targetsList"
      :key="key"
      class="atlas-target"
      :data-target="key"
      :aria-label="'定位到' + name"
      :ref="(el) => (el ? targets.set(key, el) : targets.delete(key))"
      @click.stop="!$event.detail && activate(point)"
    />
  </div>
</template>

<style scoped>
.atlas-stage {
  position: relative;
  min-height: 0;
  touch-action: none;
  user-select: none;
  cursor: grab;
  isolation: isolate;
}
.atlas-stage button.atlas-bundle {
  position: absolute;
  left: 0;
  top: 0;
  width: 48px;
  height: 44px;
  min-height: 44px;
  display: flex;
  flex-direction: column;
  gap: 1px;
  line-height: 1.1;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  touch-action: none;
  visibility: hidden;
  border: 1px solid color-mix(in srgb, var(--active) 65%, transparent);
  color: inherit;
  background: radial-gradient(ellipse at 34% 6%, color-mix(in srgb, var(--active) 29%, var(--space-shadow)), var(--space-shadow) 84%);
  border-radius: 50%;
  box-shadow: 0 0 0 3px var(--edge), inset 0 1px 4px var(--edge);
}
.atlas-stage button.atlas-bundle.wide {
  width: 72px;
  border-radius: 22px;
  font-size: 11px;
}
.atlas-bundle small {
  color: var(--active);
  font-size: 11px;
}
.atlas-bundle:focus-visible,
.atlas-bundle:hover {
  outline: 2px solid var(--active);
}
.atlas-stage button.atlas-target {
  position: absolute;
  top: 0;
  left: 0;
  visibility: hidden;
  width: 26px;
  height: 26px;
  min-width: 0;
  min-height: 0;
  border-radius: 50%;
  touch-action: none;
  background: none;
}
.atlas-target:focus-visible {
  outline: 2px solid var(--active);
}
.atlas-stage:active {
  cursor: grabbing;
}
canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.atlas-thumbnail {
  touch-action: none;
  position: absolute;
  top: 0;
  left: 0;
  visibility: hidden;
  filter: drop-shadow(0 1px 5px #0006);
}
.planet-label {
  position: absolute;
  top: 0;
  left: 0;
  width: 92px;
  visibility: hidden;
  line-height: 1.3;
  text-align: center;
  text-shadow:
    0 1px 6px var(--space-shadow),
    0 0 3px var(--space-shadow);
}
.planet-label strong {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  letter-spacing: 0.05em;
  font-size: 14px;
}
.planet-label small {
  display: block;
  font-size: 12px;
  margin-top: 2px;
  color: var(--space-muted);
}
.planet-label:hover strong {
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>
