import { clamp, random, tau } from './sky.js'

// Mix the entire namespaced record key. Adjacent numeric IDs should not
// generate related rocks. Nothing about the title or the camera is a seed.
export function rockProfile(key) {
  let h = 2166136261
  for (const c of key) h = Math.imul(h ^ c.codePointAt(0), 16777619)
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  const seed = (h ^ (h >>> 15)) >>> 0
  const roll = random(seed)
  return {
    seed,
    size: 0.157 + roll() * 0.067,
    axes: [0.88 + roll() * 0.39, 0.67 + roll() * 0.4, 0.76 + roll() * 0.37],
    phase: roll() * tau,
    speed: (0.06 + roll() * 0.13) * (roll() < 0.5 ? -1 : 1),
    tone: ['#a4acc9', '#d3aa89', '#bdb6ad', '#ac98bb', '#c9ad91', '#87acb4'][Math.floor(roll() * 6)],
    offset: [roll() * 0.3 - 0.15, roll() * 0.16 - 0.08, roll() * 0.22 - 0.11],
  }
}

// Travel in the same order as the association list, across the whole set.
export function linkRoute(stars) {
  const seen = new Set()
  return stars.filter((star) => {
    if (star.masked || seen.has(star.key)) return false
    seen.add(star.key)
    return true
  })
}

export function makeBelt(stars, pairs) {
  const byKey = new Map(stars.map((star, i) => [star.key, i]))
  const branches = stars.map(() => new Set())
  function connect(a, b) {
    if (a == null || b == null || Math.abs(a - b) < 2) return
    branches[Math.min(a, b)].add(Math.max(a, b))
  }
  for (const [a, b] of pairs) connect(byKey.get(a), byKey.get(b))
  // Alternate port and starboard bends with a gradual change of altitude.
  // The same route is reconstructed each time the record list is opened.
  let x = 0,
    z = 0
  return stars.map((star, index) => {
    const bearing = 1.76 * Math.sin(index * 0.39 + 0.55) + 0.36 * Math.sin(index * 0.18) - 0.52
    if (index) {
      x += 1.14 * Math.sin(bearing)
      z -= 1.14 * Math.cos(bearing)
    }
    const rock = rockProfile(star.key)
    for (const key of star.known || []) connect(index, byKey.get(key))
    const [dx, dy, dz] = rock.offset
    return {
      star,
      index,
      rock,
      branches: branches[index],
      x: x + dx,
      y: 0.53 * Math.sin(index * 0.51) + 0.24 * Math.sin(index * 0.22) + dy,
      z: z + dz,
    }
  })
}

// Continuous Catmull-Rom track through the record centres, with one-sided
// end tangents. The camera and the illuminated trail sample the same curve.
export function along(belt, t) {
  const i = Math.floor(t),
    k = t - i
  const at = (n) => belt[clamp(n, 0, belt.length - 1)]
  const a = at(i - 1),
    b = at(i),
    c = at(i + 1),
    d = at(i + 2)
  function axis(f) {
    const m = a === b ? c[f] - b[f] : (c[f] - a[f]) / 2
    const n = c === d ? c[f] - b[f] : (d[f] - b[f]) / 2
    return b[f] + k * (m + k * ((3 - 2 * k) * (c[f] - b[f]) + (k - 2) * m + (k - 1) * n))
  }
  return { x: axis('x'), y: axis('y'), z: axis('z') }
}

const samples = 32
const altitude = 3.65

// Offset a smoothed centreline above the belt. Extend the last segment so
// the last rock also passes underneath rather than stopping the camera on it.
export function makeFlight(belt) {
  if (belt.length < 2) return null
  const path = belt.map((point, i) => {
    const a = belt[i - 1],
      b = belt[i + 1]
    const smooth = (k) => (a && b ? (a[k] + point[k] * 2 + b[k]) / 4 : point[k])
    return { x: smooth('x'), y: smooth('y') + altitude, z: smooth('z') }
  })
  const last = path.at(-1),
    prev = path.at(-2)
  path.push({ x: 2 * last.x - prev.x, y: 2 * last.y - prev.y, z: 2 * last.z - prev.z })
  const lengths = new Float64Array((belt.length - 1) * samples + 1)
  let prior = along(path, 0.5)
  for (let i = 1; i < lengths.length; i++) {
    const p = along(path, 0.5 + i / samples)
    lengths[i] = lengths[i - 1] + Math.hypot(p.x - prior.x, p.y - prior.y, p.z - prior.z)
    prior = p
  }
  const total = lengths.at(-1)
  return { path, lengths, total, duration: total * 3550 }
}

export function flightPosition(flight, progress) {
  const { lengths, total } = flight
  const distance = total * clamp(progress, 0, 1)
  let lo = 0,
    hi = lengths.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (lengths[mid] <= distance) lo = mid
    else hi = mid
  }
  return 0.5 + (lo + (distance - lengths[lo]) / (lengths[hi] - lengths[lo])) / samples
}

export function flightSeek(flight, index) {
  return flight.lengths[(index - 0.5) * samples] / flight.total
}

function axes(yaw, pitch) {
  const s = Math.sin(yaw),
    c = Math.cos(yaw),
    u = Math.sin(pitch),
    v = Math.cos(pitch)
  return {
    right: { x: c, y: 0, z: s },
    up: { x: s * u, y: v, z: -c * u },
    forward: { x: s * v, y: -u, z: -c * v },
  }
}

function shift(p, d, scale) {
  return { x: p.x + d.x * scale, y: p.y + d.y * scale, z: p.z + d.z * scale }
}

export function panBelt(view, frame, dx, dy) {
  const scale = frame.distance / frame.lens
  const origin = { x: view.panX || 0, y: view.panY || 0, z: view.panZ || 0 }
  const p = shift(shift(origin, frame.right, -dx * scale), frame.up, dy * scale)
  return { panX: p.x, panY: p.y, panZ: p.z }
}

// The WebGL camera, canvas traces, labels and hit tests share this basis.
// Manual orbit changes the camera position around the panned point in 3D.
export function beltFrame(belt, position, view, flight = null) {
  const { width, zoom } = view
  const height = Math.max(70, view.height - (view.bottomInset || 0))
  const lens = Math.min(width, height) * (flight ? 0.88 : 1.07)
  const cx = width / 2
  let pivot,
    yaw = 0.88,
    pitch = 0.67,
    range = 3.16,
    cy = height * 0.62
  if (flight) {
    const { path } = flight
    const above = along(path, position)
    const before = along(path, Math.max(0, position - 1.35))
    const ahead = along(path, Math.min(path.length - 1, position + 2.5))
    yaw = Math.atan2(ahead.x - before.x, before.z - ahead.z)
    pitch = 0.96
    range = altitude
    pivot = { ...above, y: above.y - altitude }
    cy = height * 0.58 - lens / Math.tan(pitch)
  } else pivot = along(belt, position)
  const { forward, right, up } = axes(yaw + (view.yaw || 0), pitch + (view.pitch || 0))
  const arm = flight ? axes(yaw + (view.yaw || 0), Math.PI / 2 + (view.pitch || 0)).forward : forward
  const eye = shift(pivot, arm, -range / zoom)
  const distance = (range / zoom) * (flight ? Math.sin(pitch) : 1)
  eye.x += view.panX || 0
  eye.y += view.panY || 0
  eye.z += view.panZ || 0
  function project(p) {
    const x = p.x - eye.x,
      y = p.y - eye.y,
      z = p.z - eye.z
    const depth = x * forward.x + y * forward.y + z * forward.z
    const scale = lens / Math.max(0.1, depth)
    return {
      x: cx + (x * right.x + y * right.y + z * right.z) * scale,
      y: cy - (x * up.x + y * up.y + z * up.z) * scale,
      scale,
      distance: depth,
    }
  }
  const offset = Math.round(position)
  const first = Math.max(0, offset - 10),
    end = Math.min(belt.length - 1, offset + 10)
  const rocks = []
  for (let i = first; i <= end; i++) {
    const body = belt[i],
      screen = project(body)
    const r = body.rock.size * screen.scale
    if (
      screen.distance < 0.32 ||
      screen.x < -r * 2 ||
      screen.x > width + r * 2 ||
      screen.y < -r * 2 ||
      screen.y > height + r * 2
    )
      continue
    rocks.push({ ...screen, body, index: i, star: body.star, r })
  }
  rocks.sort((a, b) => b.distance - a.distance)
  for (let i = 0; i < rocks.length; i++) {
    const p = rocks[i]
    p.hidden = rocks.slice(i + 1).some((q) => Math.hypot(p.x - q.x, p.y - q.y) < q.r * 0.86)
  }
  return { belt, rocks, position, first, end, eye, forward, right, up, distance, lens, cx, cy, height, project }
}

export function beltLabels(frame, view, index, touring) {
  if (view.zoom < 0.78 && !touring) return []
  const limit = touring || view.zoom >= 1.2 ? 1 : view.width < 340 ? 2 : 3
  const visible = frame.rocks.filter(
    (p) =>
      !p.star.masked &&
      !p.hidden &&
      p.x > 8 &&
      p.x < view.width - 8 &&
      p.y > 7 &&
      p.y < frame.height - 7 &&
      (p.index === index || (!touring && p.r >= 10)),
  )
  visible.sort((a, b) => Math.abs(a.index - index) - Math.abs(b.index - index))
  return visible.slice(0, limit)
}
