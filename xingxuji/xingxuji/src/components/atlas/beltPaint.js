import { clamp, halo, random, spark, tau } from './sky.js'
import { along, beltLabels } from './linkLabels.js'
import { drawCaptions } from './replay.js'

// A single translucent thread. No additive strokes at crossings.
function filament(ctx, color, light, opacity) {
  ctx.strokeStyle = color
  ctx.lineWidth = 0.86
  ctx.globalAlpha = opacity * (light ? 0.34 : 0.31)
  ctx.stroke()
  ctx.globalAlpha = 1
}

function dust(ctx, frame, view, point, time, light) {
  const roll = random(point.rock.seed ^ 0x189fb3d)
  const count = view.quality === 'low' ? 34 : 80
  for (let i = 0; i < count; i++) {
    const d = 0.25 + roll() ** 2 * 1.24
    const angle = roll() * tau + time * 0.028
    const p = frame.project({
      x: point.x + d * Math.cos(angle),
      y: point.y + d * Math.sin(angle) * 0.54,
      z: point.z + (roll() - 0.5) * 1.72,
    })
    const size = 0.003 + roll() ** 8 * 0.019
    if (p.distance < 0.5 || p.x < 0 || p.y < 0 || p.x > view.width || p.y > view.height) continue
    const r = Math.max(0.48, Math.min(6, p.scale * size))
    ctx.globalAlpha = clamp(3 / p.distance, 0.22, 0.82)
    ctx.fillStyle = light ? '#5f507e' : i % 2 ? point.rock.tone : point.star.color
    if (r < 1.45) ctx.fillRect(p.x, p.y, r, r)
    else spark(ctx, p.x, p.y, r * 1.35, ctx.fillStyle)
  }
  ctx.globalAlpha = 1
}

function trails(ctx, frame, view, time, light) {
  const { belt, position, first, end, project } = frame
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (let i = end; i >= first; i--) {
    const body = belt[i]
    dust(ctx, frame, view, body, time, light)
    if (i === end) continue
    const a = project(body),
      b = project(belt[i + 1])
    const fade = clamp(1 - Math.abs(i - position) * 0.13, 0.12, 1)
    const paint = ctx.createLinearGradient(a.x, a.y, b.x, b.y)
    paint.addColorStop(0, light ? '#86448c' : body.rock.tone)
    paint.addColorStop(1, light ? '#4a54ad' : belt[i + 1].rock.tone)
    ctx.beginPath()
    const resolution = Math.abs(i - position) > 5 ? 7 : 24
    let inFront = false
    for (let j = 0; j <= resolution; j++) {
      const pt = project(along(belt, i + j / resolution))
      if (pt.distance > 0.1) {
        if (inFront) ctx.lineTo(pt.x, pt.y)
        else ctx.moveTo(pt.x, pt.y)
      }
      inFront = pt.distance > 0.1
    }
    filament(ctx, paint, light, fade)
    // Only draw real cross-links. Cap their density near a busy junction.
    let drawn = 0
    for (const j of body.branches) {
      if (j > end || j - i > 5) continue
      const other = belt[j]
      let visible = false
      ctx.beginPath()
      for (let k = 0; k <= 16; k++) {
        const t = k / 16
        const p = project({
          x: body.x + (other.x - body.x) * t,
          y: body.y + (other.y - body.y) * t + 2.4 * t * (1 - t),
          z: body.z + (other.z - body.z) * t,
        })
        if (p.distance > 0.1) {
          if (visible) ctx.lineTo(p.x, p.y)
          else ctx.moveTo(p.x, p.y)
        }
        visible = p.distance > 0.1
      }
      filament(ctx, light ? '#735a91' : '#9adaff', light, fade * 0.66)
      if (++drawn === 2) break
    }
  }
  ctx.restore()
}

function flatRock(ctx, p, time) {
  const { rock } = p.body
  const roll = random(rock.seed)
  ctx.save()
  ctx.translate(p.x, p.y)
  ctx.rotate(rock.phase + rock.speed * time)
  ctx.scale(p.r * rock.axes[0], p.r * rock.axes[1])
  ctx.beginPath()
  for (let i = 0; i < 19; i++) {
    const a = (i * tau) / 19,
      r = 0.78 + roll() * 0.34
    ctx.lineTo(r * Math.cos(a), r * Math.sin(a))
  }
  ctx.closePath()
  ctx.clip()
  const g = ctx.createRadialGradient(-0.56, -0.65, 0, -0.25, -0.28, 1.36)
  g.addColorStop(0, '#fff4d7')
  g.addColorStop(0.33, rock.tone)
  g.addColorStop(0.81, '#30293e')
  g.addColorStop(1, p.star.color)
  ctx.fillStyle = g
  ctx.fill()
  for (let i = 0; i < 64; i++) {
    const x = roll() * 2 - 1,
      y = roll() * 2 - 1,
      r = 0.02 + roll() ** 3 * 0.16
    ctx.beginPath()
    ctx.arc(x, y, r, 0, tau)
    ctx.fillStyle = '#221c3944'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(x, y, r, 0.36, 2.66)
    ctx.strokeStyle = '#ffeed388'
    ctx.lineWidth = 0.018
    ctx.stroke()
  }
  ctx.restore()
}

export function goldStar(ctx, x, y, r) {
  ctx.save()
  ctx.setLineDash([])
  ctx.beginPath()
  for (let i = 0; i < 10; i++) {
    const a = tau * (i / 10 - 0.25),
      size = i % 2 ? r * 0.47 : r
    ctx.lineTo(x + Math.cos(a) * size, y + Math.sin(a) * size)
  }
  ctx.closePath()
  ctx.strokeStyle = '#704311'
  ctx.lineWidth = 1.3
  ctx.stroke()
  ctx.fillStyle = '#ffd04b'
  ctx.fill()
  ctx.restore()
}

export function drawBelt(ctx, front, engine, frame, view, props, time, previous, index) {
  const { light, touring } = props
  const { rocks, position } = frame
  trails(ctx, frame, view, time, light)
  const ready = touring || Math.abs(position - index) < 0.19
  for (const p of rocks) {
    const active = p.index === index && ready
    const color = light ? '#80549d' : p.body.rock.tone
    p.clearance = p.r * 1.23 + 5
    halo(ctx, p.x, p.y, p.r * (active ? 3.25 : 2.15), color, active ? 0.55 : 0.27)
    if (!engine) flatRock(ctx, p, time)
    if (p.hidden) continue
    if (active) {
      ctx.save()
      ctx.strokeStyle = light ? '#6f4c82' : '#fff0c7'
      ctx.lineWidth = 1.2
      for (let i = 0; i < 4; i++) {
        const angle = ((i + 0.5) * tau) / 4 + 0.15 * Math.sin(time)
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.r * 1.32, angle - 0.17, angle + 0.17)
        ctx.stroke()
      }
      ctx.restore()
    }
    if (props.favorites.has(p.star.key) && p.r > 6) {
      goldStar(front, p.x + p.r * 0.83, p.y - p.r * 0.83, active ? 9 : 6)
    }
  }
  engine?.renderBelt(frame, view, time)
  const captions = []
  if (!props.privateMode && ready) {
    const occupied =
      view.width > 670 ? [{ x: view.width - 32, y: view.height / 2, half: 40, halfHeight: 100 }] : []
    const empty = { x: -1e4, y: -1e4, r: 0 }
    for (const p of beltLabels(frame, view, index, touring)) {
      const primary = p.index === index
      const prior = previous.find((box) => box.key === p.star.key)
      front.save()
      front.globalAlpha =
        (primary ? 1 : 0.84) * (touring ? 1 : clamp((0.19 - Math.abs(position - index)) * 9, 0, 1))
      const box = drawCaptions(front, view, empty, rocks, occupied, p.star, light, prior, true, primary)
      front.restore()
      if (box) captions.push(box)
    }
  }
  return { captions, ready }
}
