import { satellite, behind, outsideSphere } from './depth.js'
import { halo, tau, project, random } from './sky.js'
import { world } from './catalog.js'
import study from './study.webp'
import habits from './habits.webp'
import wish from './wish.webp'
import records from './records.webp'
import diary from './diary.webp'

export function loadDiscs(refresh) {
  return Object.fromEntries(
    Object.entries({ study, habits, wish, records, diary }).map(([id, url]) => {
      const image = new Image()
      image.onload = refresh
      image.src = url
      return [id, image]
    }),
  )
}

// Four curved rays, with the vertical ray longer than the horizontal one.
export function beacon(c, x, y, r, time, light) {
  c.save()
  c.translate(x, y)
  const s = r * (1 + 0.035 * Math.sin(time * 1.3))
  halo(c, 0, 0, 2.75 * s, light ? '#7355a5' : '#c191ff', 0.65)
  halo(c, 0, 0, 1.7 * s, '#ffae66', 0.97)
  halo(c, 0, 0, 1.1 * s, '#fff4b3', 0.97)
  c.rotate(-0.02)
  c.scale(s * 0.81, s)
  c.beginPath()
  c.moveTo(0, -1.08)
  for (let i = 0; i < 4; i++) {
    c.bezierCurveTo(0.08, -0.28, 0.28, -0.08, 1.08, 0)
    c.rotate(Math.PI / 2)
  }
  c.shadowColor = '#ffe7b1'
  c.shadowBlur = 9
  c.fillStyle = '#fffdeb'
  c.fill()
  c.restore()
}

const rand = random(1979)
const clusterDust = Array.from({ length: 360 }, () => [rand() * tau, rand() * 0.79 + 0.22, rand() - 0.5, rand()])
export function drawGalaxy(c, image, n, p, cam, time, light, inside) {
  if (!image?.naturalWidth || p.r < 0.5) return
  const r = inside ? Math.min(cam.width * 0.64, cam.height * 0.535) * cam.zoom : p.r
  const a = n.angle + 0.13 * Math.sin(cam.yaw) + 0.04 * Math.sin(time * 0.13)
  const tilt = 0.96 + 0.04 * Math.cos(cam.pitch * 2.4)
  c.save()
  c.translate(p.x, p.y)
  c.rotate(a)
  c.scale(1, tilt)
  if (light) halo(c, 0, 0, r * 1.14, '#59418f', inside ? 0.53 : 0.76)
  else halo(c, 0, 0, r * 1.16, n.color, inside ? 0.16 : 0.24)
  c.globalAlpha = inside ? 0.74 : 1
  c.drawImage(image, -r, -r, 2 * r, 2 * r)
  c.restore()
  // A distinct foreground population has longitudinal parallax and vertical
  // scatter. Its projection shares the camera with the interactive rocks.
  c.save()
  c.fillStyle = light ? '#775590' : n.color
  const size = r / cam.zoom
  const ca = Math.cos(a),
    sa = Math.sin(a)
  const num = inside ? 360 : cam.quality === 'low' ? 32 : 89
  for (let i = 0; i < num; i++) {
    const [theta, d, h, l] = clusterDust[i]
    const t = theta + time * 0.031
    const sx = Math.cos(t) * d * size,
      sy = Math.sin(t) * d * size * (n.id === 'study' ? 0.18 : 0.66)
    const pt = project(
      { x: n.x + ca * sx - sa * sy, y: n.y + sa * sx + ca * sy, z: n.z + size * h * 0.48, r: 0.2 + l * 0.68 },
      cam,
    )
    c.globalAlpha = 0.23 + l * 0.7
    c.fillRect(pt.x, pt.y, pt.r * 1.42, pt.r * 1.42)
  }
  c.restore()
}

export function edge(c, p, q, color, alpha = 0.54, weight = 0.88) {
  c.save()
  c.globalAlpha = alpha
  c.strokeStyle = color
  c.lineWidth = weight
  c.beginPath()
  c.moveTo(p.x, p.y)
  c.lineTo(q.x, q.y)
  c.stroke()
  c.restore()
}
export function mesh(c, pos, light, root) {
  const order = root ? [1, 2, 5, 4, 3] : pos.slice(1).map((_, i) => i + 1)
  const color = light ? '#725795' : '#d5d6ff'
  for (const [k, i] of order.entries()) {
    edge(c, pos[0], pos[i], color, root ? 0.35 : 0.24)
    if (order.length > 2) edge(c, pos[i], pos[order[(k + 1) % order.length]], color, root ? 0.21 : 0.29)
  }
}

export function rock(c, p, r, color, light, phase = 0, moon = false) {
  const { x, y } = p
  const shade = c.createRadialGradient(x - r * 0.4, y - r * 0.5, 0, x, y, r)
  shade.addColorStop(0, '#fffef1')
  shade.addColorStop(0.47, color)
  shade.addColorStop(1, '#393455')
  c.beginPath()
  if (moon) c.arc(x, y, r, 0, tau)
  else
    for (let j = 0; j < 8; j++) {
      const a = (j * tau) / 8 + phase
      const s = r * (j % 3 === 0 ? 0.87 : 1.06)
      c.lineTo(x + Math.cos(a) * s, y + Math.sin(a) * s)
    }
  c.closePath()
  c.strokeStyle = moon ? '#271c45' : light ? '#4c315f' : '#fff7e6'
  c.lineWidth = moon ? 1.4 : 0.83
  c.fillStyle = shade
  c.fill()
  c.stroke()
  if (moon) {
    c.beginPath()
    c.arc(x, y, r + 0.8, 0, tau)
    c.strokeStyle = '#fffbec'
    c.lineWidth = 0.72
    c.stroke()
  }
}

// Paint the far ring first so even the no-WebGL view has a solid, lit limb.
function smallPlanet(c, site, r, model) {
  c.save()
  c.translate(site.x,site.y)
  c.rotate(model.roll)
  const ring = start => {
    c.strokeStyle = model.color
    for (const scale of [1.57,1.77,2.06]) {
      c.lineWidth = Math.max(.5,r*(model.type==='saturn'?.15:.08))
      c.globalAlpha = scale===2.06?.56:.9
      c.beginPath()
      c.ellipse(0,0,r*scale,r*scale*model.ratio,0,start,start+Math.PI)
      c.stroke()
    }
    c.globalAlpha=1
  }
  ring(Math.PI)
  c.save()
  c.beginPath()
  c.arc(0,0,r,0,tau)
  c.clip()
  const shade=c.createRadialGradient(-r*.36,-r*.45,0,0,0,r)
  shade.addColorStop(0,'#fff9e8')
  shade.addColorStop(.5,model.color)
  shade.addColorStop(1,'#322749')
  c.fillStyle=shade
  c.fill()
  c.strokeStyle='#ffffff44'
  c.lineWidth=r*.1
  for (const h of [-.5,-.17,.3,.48]) {
    c.beginPath()
    c.moveTo(-r,h*r)
    c.quadraticCurveTo(0,(h+.42)*r,r,h*r)
    c.stroke()
  }
  c.restore()
  ring(0)
  c.restore()
}

export function drawCluster(c, cluster, n, center, cam, light, hit, markers, time, front, moons, miniatures) {
  const { edges, points } = cluster
  const overview = n.type === 'galaxy'
  if (center.r < 4 && !overview) return []
  const sites = points.map((point) => {
    if (!overview) return satellite(n, point.angle + time * 0.031, point.radius, cam)
    const body = { ...world(point.id), miniature:true,
      x:n.x+point.x*n.r, y:n.y+point.y*n.r, z:n.z+point.z*n.r, r:n.r*.081 }
    miniatures?.push(body)
    return project(body,cam)
  })
  for (const [a, b] of edges) {
    edge(c, sites[a], b < 0 ? center : sites[b], light ? '#524171' : '#fff4e6', overview ? 0.29 : 0.6)
  }
  sites.forEach((site, i) => {
    const point = points[i]
    const prototype = overview ? world(point.id) : null
    const tint = point.star?.color || prototype?.color || n.color
    if (!overview && sites.length > 1) {
      const next = sites[(i + 1) % sites.length]
      edge(c, site, next, light ? '#563681' : '#f7ebff', 0.65)
      if (sites.length >= 6) edge(c, site, sites[(i + 2) % sites.length], light ? '#563681' : '#f7ebff', 0.26)
    }
    const radius = overview ? Math.max(2.7, site.r) : Math.max(2.15, site.r * n.r * 0.16)
    if (!overview && moons) moons.push({ world: site.world, size: radius / site.r, color: tint, intensity: 1 })
    if (!overview && behind(site, center)) {
      site.hidden = true
      return
    }
    if (overview || site.depth >= center.depth) halo(c, site.x, site.y, radius * 2.45, tint, 0.67)
    if (overview) {
      if (!miniatures) smallPlanet(front,site,radius,prototype)
    } else if (!moons) {
      front.save()
      if (site.depth < center.depth) outsideSphere(front, center, cam)
      rock(front, site, radius, tint, light, i, true)
      front.restore()
    }
    if (point.star) markers.push({ ...site, star: point.star })
    else hit.push({ ...site, n: point, mini: true })
  })
  return sites
}
