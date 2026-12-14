import { clamp, project, ringPoint, tau } from './sky.js'

// Keep the world position and the touch target together. Y points down
// in the catalog and canvas, and is inverted only at the Three.js boundary.
export function satellite(n, angle, radius, camera) {
  const local = ringPoint(n, angle, radius)
  const world = { x: n.x + n.r * local.x, y: n.y + n.r * local.y, z: n.z + n.r * local.z, r: 1 }
  return { ...project(world, camera), world }
}

export function behind(point, planet, padding = 0) {
  return point.depth < planet.depth &&
    Math.hypot(point.x - planet.x, point.y - planet.y) < planet.r + padding
}

// The silhouette is set by the tangent ray, not by the equatorial radius.
export function silhouette(main, radius, camera) {
  return { ...main, r: main.r / Math.sqrt(1 - (radius / camera.dist) ** 2) }
}

export function outsideSphere(ctx, main, cam) {
  ctx.beginPath()
  ctx.rect(0, 0, cam.width, cam.height)
  ctx.moveTo(main.x + main.r, main.y)
  ctx.arc(main.x, main.y, main.r + 0.5, 0, tau)
  ctx.clip('evenodd')
}

// A record owns a fixed longitude on its lane. Turn the whole system by
// the shortest arc to bring that longitude to the near side of the planet.
export function beginTurn(point, phase, snap) {
  const angle = tau / 4 - point.angle - phase
  const delta = Math.atan2(Math.sin(angle), Math.cos(angle))
  return { key: point.star.key, from: phase, to: phase + delta, snap }
}

export function turnPhase(turn, progress) {
  if (turn.snap) return turn.to
  const t = clamp(progress / 0.29, 0, 1)
  const smooth = t * t * (3 - 2 * t)
  return turn.from + (turn.to - turn.from) * smooth - 0.14 * progress
}

