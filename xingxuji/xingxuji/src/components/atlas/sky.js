import { hash } from './catalog.js'

export const tau = Math.PI * 2
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
export function random(seed) {
  return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
}
export function halo(ctx, x, y, r, color, alpha = 1) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, r)
  gradient.addColorStop(0, color)
  gradient.addColorStop(0.28, color + '77')
  gradient.addColorStop(1, color + '00')
  ctx.globalAlpha = alpha
  ctx.fillStyle = gradient
  ctx.fillRect(x - r, y - r, 2 * r, 2 * r)
  ctx.globalAlpha = 1
}
export function spark(ctx, x, y, r, color) {
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(x, y - r)
  ctx.quadraticCurveTo(x + 0.08 * r, y - 0.12 * r, x + r * 0.72, y)
  ctx.quadraticCurveTo(x + 0.08 * r, y + 0.12 * r, x, y + r)
  ctx.quadraticCurveTo(x - 0.08 * r, y + 0.12 * r, x - r * 0.72, y)
  ctx.quadraticCurveTo(x - 0.08 * r, y - 0.12 * r, x, y - r)
  ctx.fill()
}
// Painted once per resize/theme. Multi-scale value noise gives the dust lanes depth.
export function sky(canvas, w, h, light, seed = 183) {
  const rand = random(seed),
    c = canvas.getContext('2d')
  canvas.width = w
  canvas.height = h
  const field = Float32Array.from({ length: 65536 }, rand)
  function noise(x, y) {
    const i = Math.floor(x),
      j = Math.floor(y),
      k = (i + j * 256) & 65535
    let a = x - i,
      b = y - j
    a *= a * (3 - 2 * a)
    b *= b * (3 - 2 * b)
    return (
      (field[k] * (1 - a) + field[(k + 1) & 65535] * a) * (1 - b) +
      (field[(k + 256) & 65535] * (1 - a) + field[(k + 257) & 65535] * a) * b
    )
  }
  const im = c.createImageData(w, h)
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      const u = x / w,
        v = y / h
      let f = 0,
        scale = 4
      for (let k = 0; k < 6; k++, scale *= 2.35) f += (noise(u * scale, v * scale) - 0.5) * Math.pow(0.56, k)
      const plume = Math.exp(-Math.pow((v - 0.83 + u * 0.72 + 0.15 * Math.sin(5 * u + 1) + f * 0.29) * 4.3, 2))
      const strength = clamp((0.34 + f) * plume + 0.085 + rand() * 0.075 + 0.11 * f, 0, 1)
      const tint = Math.sin(6 * v + u * 3) * 0.5 + 0.5
      const rgb = light
        ? [242 - 29 * strength, 241 - 40 * strength, 251 - 9 * strength]
        : [10 + (55 + 22 * tint) * strength, 12 + (30 + 24 * (1 - tint)) * strength, 31 + 92 * strength]
      im.data[i] = rgb[0]
      im.data[i + 1] = rgb[1]
      im.data[i + 2] = rgb[2]
      im.data[i + 3] = 255
    }
  c.putImageData(im, 0, 0)
  for (let i = 0; i < (w * h) / 135; i++) {
    const x = rand() * w,
      y = rand() * h,
      r = 0.25 + rand() ** 7,
      color = light ? '#695c94' : rand() > 0.4 ? '#ece7ff' : '#b9defe'
    c.globalAlpha = 0.15 + rand() * 0.67
    c.fillStyle = color
    c.beginPath()
    c.arc(x, y, r, 0, tau)
    c.fill()
    if (i % 77 === 0) {
      halo(c, x, y, 9, color, light ? 0.09 : 0.34)
      spark(c, x, y, 2 + rand() * 3, color)
    }
  }
  c.globalAlpha = 1
}
export function layout(nodes, w, h, close) {
  if (nodes[0]?.type === 'beacon') {
    const wide = w > h * 1.25
    const span = Math.min(w, h * 1.92)
    const radius = Math.min(span * (wide ? 0.175 : 0.213), h * (wide ? 0.188 : 0.169))
    // Reserve the space below each galaxy for its own two-line label.
    const coords = [
      [0, 0.413],
      [-0.247, 0.19],
      [0.247, 0.19],
      [-0.305, 0.564],
      [0, 0.773],
      [0.305, 0.564],
    ]
    return nodes.map((n, i) => {
      const [x, y] = coords[i]
      return {
        ...n,
        x: x * span,
        y: (y - 0.5) * h,
        z: i ? Math.sin(i * 2.2) * radius * 0.23 : 0,
        r: i ? radius * (i === 4 ? 1.06 : 1) : Math.min(span * 0.105, h * 0.092),
      }
    })
  }
  const a = Math.min(w * 0.31, h * (w > h ? 0.54 : 0.43)),
    b = Math.min(Math.max(54, Math.min(h * 0.349, (h * 0.5 - 67) / 1.11)), w * 0.53)
  const size = Math.min(a, b * 1.1)
  const compact = w < h
  const pentagon = compact
    ? [
        [-0.83, -0.76],
        [0.83, -0.76],
        [-1, 0.43],
        [0, 1.03],
        [1, 0.43],
      ]
    : [
        [-0.75, -0.79],
        [0.75, -0.79],
        [-1.13, 0.36],
        [0, 0.98],
        [1.13, 0.36],
      ]
  return nodes.map((n, i) => {
    let x = 0,
      y = 0,
      z = 0
    const count = nodes.length - 1
    if (i) {
      const angle = ((i - 1) * tau) / count + (count === 3 ? -Math.PI / 2 : count === 6 ? Math.PI / 6 : 0)
      if (count === 1) {
        x = 0.8
        y = -0.71
      } else if (count === 5) [x, y] = pentagon[i - 1]
      else if (count === 2) {
        x = (i === 1 ? -1 : 1) * 0.88
        y = i === 1 ? -0.68 : 0.62
      } else {
        x = Math.cos(angle)
        y = Math.sin(angle)
      }
      z = Math.cos(i * 2.1) * size * 0.33
    }
    if (nodes[0].type === 'galaxy') {
      const r = clamp(size * 0.15, 10, 39)
      if (count === 2) {
        x = i === 1 ? -0.75 : 0.75
        y = i === 1 ? -0.79 : 0.79
      }
      if (count === 5) {
        x = Math.sin(((i - 1) * tau) / count)
        y = -Math.cos(((i - 1) * tau) / count)
      }
      return { ...n, x: x * a, y: y * b, z: z * 0.46, r: i ? r : size * 0.268 }
    }
    const r = close ? Math.min(w, h) * 0.171 : clamp(size * (i ? 0.181 : 0.226), 13, i ? 47 : 61)
    return { ...n, x: x * a, y: y * b, z, r }
  })
}
export function project(pos, view) {
  const { yaw, pitch, dist, zoom, width, height, dx, dy } = view
  const c = Math.cos(yaw),
    s = Math.sin(yaw),
    z = -pos.x * s + pos.z * c
  const depth = z * Math.cos(pitch) - pos.y * Math.sin(pitch)
  const scale = (dist / Math.max(dist * 0.16, dist - depth)) * zoom
  return {
    x: width / 2 + dx + (pos.x * c + pos.z * s) * scale,
    y: height / 2 + dy + (pos.y * Math.cos(pitch) + z * Math.sin(pitch)) * scale,
    r: pos.r * scale,
    depth,
  }
}
export function orbits(stars, limit, selected) {
  const sampled =
    stars.length <= limit
      ? [...stars]
      : Array.from({ length: limit }, (_, i) => stars[Math.floor((i * stars.length) / limit)])
  if (selected && !sampled.includes(selected)) sampled.unshift(selected)
  // Use concentric lanes, rather than overlaying categories with the same
  // radius. Within each lane records from a module occupy one continuous arc.
  sampled.sort((a, b) => a.planet.localeCompare(b.planet))
  const lanes = Math.min(5, Math.ceil(sampled.length / 18))
  const phase = (hash(sampled[0]?.planet) % 300) * 0.1
  return Array.from({ length: lanes }, (_, i) => {
    const items = sampled.slice(
      Math.round((i * sampled.length) / lanes),
      Math.round(((i + 1) * sampled.length) / lanes),
    )
    return {
      radius: lanes === 1 ? 2.07 : 1.76 + (0.56 * i) / (lanes - 1),
      points: items.map((star, j) => ({ star, angle: phase + ((j + 0.5 * (i % 2)) * tau) / items.length })),
    }
  })
}

// Position on a circular equatorial orbit, projected through the same
// axial tilt as the 3D ring mesh. Positive local Z faces the viewer.
export function ringPoint(n, angle, radius = 2.07) {
  const x = radius * Math.cos(angle),
    z = radius * Math.sin(angle)
  const f = n.ratio ?? 0.76,
    roll = n.roll ?? -0.22
  return {
    x: x * Math.cos(roll) - z * f * Math.sin(roll),
    y: x * Math.sin(roll) + z * f * Math.cos(roll),
    z: z * Math.sqrt(1 - f * f),
  }
}
export function clusters(map, stars, wide) {
  if (map[0]?.type === 'beacon') {
    return map.slice(1).map((n) => {
      const points = n.satellites.map((id, i) => {
        const a = (tau * i) / n.satellites.length + (n.satellites.length === 2 ? -0.3 : -Math.PI / 2)
        return { x: Math.cos(a) * 0.78, y: Math.sin(a) * 0.61, z: 0.085 * Math.sin(a), id, destination: n.id }
      })
      return { points, edges: edgesFor(points.length, true) }
    })
  }
  if (map[0]?.type !== 'galaxy') return []
  const starsByModule = new Map()
  for (const s of stars) {
    if (!starsByModule.has(s.planet)) starsByModule.set(s.planet, [])
    starsByModule.get(s.planet).push(s)
  }
  return map.slice(1).map((n) => {
    const members = starsByModule.get(n.id) || []
    const count = Math.min(members.length, wide ? 36 : 18)
    const sample = Array.from({ length: count }, (_, i) => members[Math.floor((i * members.length) / count)])
    const points = orbits(sample, count).flatMap(({ radius, points }) =>
      points.map(({ angle, star }) => ({
        angle,
        radius,
        star,
        ...ringPoint(n, angle, radius),
      })),
    )
    return { points, edges: [] }
  })
}
export function edgesFor(count, hub) {
  const edges = []
  for (let start = 0; start < count; start += 6) {
    const size = Math.min(6, count - start)
    for (let i = 0; i < size; i++) {
      if (hub) edges.push([start + i, start ? Math.round((i * 6) / size) % 6 : -1])
      if (size > 2 || (size === 2 && !i)) edges.push([start + i, start + ((i + 1) % size)])
    }
  }
  return edges
}
