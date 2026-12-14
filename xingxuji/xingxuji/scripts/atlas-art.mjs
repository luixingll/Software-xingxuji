// Procedural emissivity and extinction maps for the galaxy discs.
// Rebuild in a browser canvas with drawGalaxy(canvas, id). No remote images.
export function drawGalaxy(canvas, id) {
  const n = 768
  canvas.width = canvas.height = n
  const ctx = canvas.getContext('2d')
  const data = ctx.createImageData(n, n)
  let seed = 307
  const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  const field = Float32Array.from({ length: 65536 }, rand)
  function noise(x, y) {
    const a = Math.floor(x),
      b = Math.floor(y),
      i = (a + b * 256) & 65535
    let u = x - a,
      v = y - b
    u *= u * (3 - 2 * u)
    v *= v * (3 - 2 * v)
    return (
      (field[i] * (1 - u) + field[(i + 1) & 65535] * u) * (1 - v) +
      (field[(i + 256) & 65535] * (1 - u) + field[(i + 257) & 65535] * u) * v
    )
  }
  const disc = id === 'study',
    ring = id === 'habits',
    pair = id === 'wish',
    bar = id === 'diary'
  const tint = {
    study: [1, 0.57, 0.24],
    habits: [0.14, 1, 0.82],
    records: [0.21, 0.57, 1],
    wish: [1, 0.24, 0.55],
    diary: [0.72, 0.37, 1],
  }[id]
  const exp = Math.exp,
    sq = (x) => x * x,
    g = (x) => exp(-x * x)
  const sparks = []
  for (let y = 0, k = 0; y < n; y++)
    for (let x = 0; x < n; x++, k += 4) {
      const u = (x * 2) / n - 1,
        v = (y * 2) / n - 1
      if (u * u + v * v > 1) continue
      const mx = pair ? (u + 0.096) * 1.17 : u
      const my = v / (disc ? 0.206 : ring ? 0.78 : bar ? 0.69 : pair ? 0.71 : 0.67)
      const r = Math.hypot(mx, my),
        a = Math.atan2(my, mx)
      const d = Math.hypot(mx, v)
      let f = 0,
        s = 4
      for (let j = 0; j < 7; j++, s *= 2.48) f += (noise(u * s, v * s) - 0.5) * 0.72 ** j
      const grain = rand() - 0.5
      const dust = Math.max(0.08, 1 + f + 0.6 * grain)
      const rr = r + 0.036 * f + 0.009 * grain
      const t = Math.max(0, 1 - sq(d * 0.98))
      let cloud = 0.11 * g(r / 0.6),
        core = 0.64 * g(d / 0.15) + 2 * g(d / 0.052) + 0.82 * g(d / 0.022),
        rim = 0,
        light = 1
      if (disc) {
        // M104, the nearly edge-on bulge behind a foreground dust lane.
        const lane = v - 0.113 * Math.sqrt(Math.max(0, 0.79 - u * u)) + 0.009 * f
        core = 0.62 * g(d / 0.32) + 1.15 * g(d / 0.122) + 1.1 * g(d / 0.048)
        cloud += 0.6 * g((rr - 0.69) / 0.17) + 0.5 * g(v / 0.05) * g(u / 0.66)
        rim = 0.73 * g((rr - 0.66) / 0.048)
        light *= 1 - 0.94 * g(lane / (0.026 + 0.006 * f)) * g((u / 0.93) ** 6)
      } else if (ring) {
        core += 0.42 * g(d / 0.21)
        cloud += 0.79 * g((rr - 0.639) / 0.107) + 0.29 * g((rr - 0.7) / 0.18)
        rim = 0.45 * g((rr - 0.67) / 0.032)
      } else {
        const turn = bar ? Math.max(0, rr - 0.36) * 6.65 : 3.16 * Math.log(0.14 + Math.max(0.01, rr))
        const phase = a + turn + 0.24 * f + (bar ? 0 : pair ? 0.4 : 0.18 * Math.sin(3 * a + rr * 8))
        const wave = 1 - Math.cos((bar || pair ? 2 : 4) * phase)
        const width = bar ? 0.2 : pair ? 0.31 : 0.56
        const arms = exp(-wave / width)
        if (bar) {
          const rod = g(mx / 0.38) * g(my / 0.071)
          cloud += 0.75 * rod
          core += 0.3 * rod
        }
        const halo =
          Math.max(0, Math.min(1, (1.05 - r) * 2.65)) * (bar ? Math.min(1, Math.max(0, (r - 0.29) * 14)) : 1)
        cloud += halo * (0.16 + 0.78 * arms + 0.11 * Math.cos(phase * 3 + 10 * r))
        rim = halo * (0.3 * g(wave / 0.063) + 0.11 * g((arms - 0.29) / 0.13))
        light *= 1 - 0.61 * halo * g((Math.sin((bar || pair ? 2 : 4) * phase) + 0.82) / 0.16)
        if (pair) {
          const rad = Math.hypot(u - 0.617, v + 0.262)
          core += 0.84 * g(rad / 0.115) + 1.64 * g(rad / 0.048)
          cloud += 0.4 * g((v + 0.24 - 0.19 * Math.sin(u * 7 - 2)) / 0.08) * g((u - 0.44) / 0.25)
        }
      }
      const edge = Math.min(1, Math.max(0, (1 - Math.hypot(u, v)) * 4))
      const factor = light * edge
      const star = (cloud + rim) * dust * t * factor
      const emit = core * factor * (0.94 + grain * 0.12)
      const power = star + emit
      const alpha = Math.min(0.99, power * 1.65)
      if (alpha < 0.013) continue
      for (let ch = 0; ch < 3; ch++) {
        const color = star * (tint[ch] + 0.07 + Math.max(0, f) * 0.22) + emit * [1.5, 1.05, 0.66][ch]
        data.data[k + ch] = (255 * (1 - exp(-color * 1.9))) / alpha
      }
      data.data[k + 3] = 255 * alpha
      if (rand() < star * 0.121) sparks.push([x, y, rand() ** 9, rand()])
    }
  ctx.putImageData(data, 0, 0)
  ctx.globalCompositeOperation = 'lighter'
  for (const [x, y, l, f] of sparks) {
    ctx.fillStyle = f < 0.22 ? '#ffaf93' : f < 0.5 ? '#b4dbff' : '#fffce4'
    ctx.globalAlpha = 0.36 + f * 0.54
    ctx.beginPath()
    ctx.arc(x, y, 0.37 + l * 1.44, 0, Math.PI * 2)
    ctx.fill()
    if (l > 0.6) {
      ctx.globalAlpha = 0.095
      ctx.beginPath()
      ctx.arc(x, y, 3 + l * 2, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  ctx.globalAlpha = 1
}
