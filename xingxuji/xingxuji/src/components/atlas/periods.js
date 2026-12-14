import { clamp, halo, tau } from './sky.js'
import { satellite, behind, outsideSphere } from './depth.js'

// Move only the date badges when a tilted orbit folds over itself. Keep
// the points on the real ring and draw a leader to any displaced badge.
export function badgePositions(anchors, main, camera) {
  const used = []
  const top = camera.topInset || 4
  const bottom = Math.max(top + 44, camera.height - (camera.bottomInset || 0) - 4)
  for (const point of anchors) {
    const half = point.half
    let best, score = Infinity
    for (let i = 0; i < 240; i++) {
      const angle = i * 2.39996, r = 12 * Math.sqrt(i)
      const x = clamp(point.x + Math.cos(angle) * r, half + 4, camera.width - half - 4)
      const y = clamp(point.y + Math.sin(angle) * r, top + 22, bottom - 22)
      const planet = Math.max(0, main.r + 2 - Math.hypot(Math.max(0, Math.abs(x - main.x) - half), Math.max(0, Math.abs(y - main.y) - 22)))
      const overlap = used.reduce((sum, o) => sum + Math.max(0,
        Math.min(half + o.half + 4 - Math.abs(x - o.x), 48 - Math.abs(y - o.y))), 0)
      const cost = overlap * 1000 + planet * 14 + Math.hypot(x - point.x, y - point.y)
      if (cost < score) {
        score = cost
        best = { x, y, half }
      }
      if (score <= r + 1) break
    }
    used.push(best)
  }
  return used
}

export function drawPeriods(ctx, main, planet, cam, orbit, period, elements, particles, light, moons) {
  const position = (angle, radius) => satellite(planet, angle, radius, cam)
  const color = light ? '#694384' : planet.color
  const step = tau / period.children.length, phase = orbit - tau / 4
  const anchors = period.children.map((child, i) => ({
    ...position(phase + i * step, 2.26),
    half: child.badge.length > 5 ? 36 : 24,
  }))
  const badges = badgePositions(anchors.map(p => {
    const angle = Math.atan2(p.y - main.y, p.x - main.x)
    return { x: p.x + Math.cos(angle) * 34, y: p.y + Math.sin(angle) * 34, half: p.half }
  }), main, cam)
  ctx.save()
  outsideSphere(ctx, main, cam)
  ctx.fillStyle = ctx.strokeStyle = color
  ctx.lineWidth = 1
  // A capped particle budget keeps long histories independent of row count.
  const budget = cam.quality === 'low' ? 180 : period.count > 2000 ? 650 : 320
  for (let i = 0; i < budget; i++) {
    const [u, a, b, d] = particles[i]
    const index = i % anchors.length
    const weight = Math.min(1, Math.sqrt(period.children[index].count * anchors.length / period.count))
    const point = position(phase + (index + (a - 0.5) * 0.96) * step, 2.18 + (b - 0.5) * 0.48)
    if (point.depth < main.depth && Math.hypot(point.x - main.x, point.y - main.y) < main.r) continue
    ctx.globalAlpha = (0.14 + u * 0.76) * weight
    ctx.fillRect(point.x, point.y, 1 + d * 1.4, 1 + d * 1.4)
  }
  ctx.globalAlpha = 0.65
  ctx.beginPath()
  for (let i = 0; i <= 120; i++) {
    const p = position(phase + tau * i / 120, 2.18)
    if (p.depth < main.depth && Math.hypot(p.x - main.x, p.y - main.y) < main.r) ctx.moveTo(p.x, p.y)
    else ctx.lineTo(p.x, p.y)
  }
  ctx.stroke()
  ctx.restore()
  for (const [i, point] of anchors.entries()) {
    const badge = badges[i]
    const el = elements.get(i)
    if (!el) continue
    const radius = clamp(planet.r * 0.12, 5, 9)
    if (moons) moons.push({ world: point.world, size: radius, color, intensity: 1 })
    if (behind(point, main)) {
      el.style.visibility = 'hidden'
      badge.hidden = true
      continue
    }
    ctx.save()
    if (point.depth < main.depth) outsideSphere(ctx, main, cam)
    el.style.opacity = point.depth < main.depth ? '0.87' : '1'
    el.style.transform = 'translate3d(' + (badge.x - badge.half) + 'px,' + (badge.y - 22) + 'px,0)'
    el.style.visibility = 'visible'
    badge.anchor = point
    ctx.strokeStyle = ctx.fillStyle = color
    if (Math.hypot(point.x - badge.x, point.y - badge.y) > 22) {
      ctx.beginPath()
      ctx.moveTo(point.x, point.y)
      ctx.lineTo(badge.x, badge.y)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(point.x, point.y, 2.7, 0, tau)
      ctx.fill()
    }
    halo(ctx, point.x, point.y, radius * point.r * 2.6, color, 0.48)
    if (!moons) {
      ctx.beginPath()
      ctx.arc(point.x, point.y, radius * point.r, 0, tau)
      ctx.fill()
    }
    ctx.restore()
  }
  return badges
}

