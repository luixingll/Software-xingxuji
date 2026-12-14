// Coordinates are CSS pixels. Keep the previous side while it still fits during rotation.
export function placeCaption(pt, width, view, main, markers, occupied, previous, required) {
  const height = Math.max(36, view.height - (view.bottomInset || 0))
  const top = view.topInset || 0
  const half = width / 2
  const limit = (value, low, high) => Math.max(low, Math.min(value, high))
  const x = limit(pt.x, half + 5, view.width - half - 5)
  const y = limit(pt.y, 17, height - 17)
  const free = (cx, cy) => {
    const meets = (point, r) => Math.hypot(Math.max(0,Math.abs(cx-point.x)-half),Math.max(0,Math.abs(cy-point.y)-12)) < r
    return !meets(main, main.r + 5) && !markers.some(m => meets(m, m.clearance ?? 12)) &&
      !occupied.some(o => Math.abs(cx-o.x) < half + (o.half ?? 28) + 4 && Math.abs(cy-o.y) < (o.halfHeight ?? 29) + 15)
  }
  const slots = []
  for (const offset of [0, 30, 60, 90, 120]) {
    const h = 37 + offset, w = half + 21 + offset
    slots.push([0,-h],[0,h],[w,0],[-w,0],[half,-h],[-half,-h],[half,h],[-half,h])
  }
  for (const index of [previous, ...slots.keys()]) {
    if (!slots[index]) continue
    const [dx,dy] = slots[index]
    const cx = limit(x + dx, half + 5, view.width - half - 5)
    const cy = y + dy
    if (cy < top + 17 || cy > height - 17 || !free(cx,cy)) continue
    return {x:cx,y:cy,index,half}
  }
  // Even at extreme zoom the selected name stays inside the stage, on top of all geometry.
  if (required) return { x, y:y > (top + height)/2 ? top + 18 : height-18, half }
}

export function drawCaptions(ctx, view, main, markers, occupied, selected, light, previous, tour, required = true) {
  const active = selected && markers.find(m => m.star?.key === selected.key)
  const candidates = active ? [active] : []
  if (!tour && view.zoom > 1.4) candidates.push(...markers.filter(m => m !== active && m.star).slice(0,4))
  let saved
  ctx.save()
  ctx.font = '600 12px sans-serif'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  for (const marker of candidates) {
    const primary = marker === active
    const chars = Array.from(marker.star.title)
    const max = Math.min(16, Math.floor((view.width - 36) / 13))
    const text = chars.length > max ? chars.slice(0,max-1).join('') + '…' : chars.join('')
    const width = Math.min(view.width - 12, ctx.measureText(text).width + 20)
    const box = placeCaption(marker, width, view, main, markers, occupied,
      primary && previous?.key === marker.star.key ? previous.index : undefined, primary && required)
    if (!box) continue
    if (primary) saved = { key:marker.star.key, ...box }
    occupied.push(box)
    const { x,y,half } = box
    ctx.strokeStyle = light ? '#73557e' : '#ffedbd'
    ctx.lineWidth = 1
    ctx.beginPath()
    const length = Math.max(1,Math.hypot(x-marker.x,y-marker.y))
    const offset = Math.min(0.85,(marker.clearance || 0)/length)
    ctx.moveTo(marker.x+(x-marker.x)*offset,marker.y+(y-marker.y)*offset)
    ctx.lineTo(x,y)
    if (marker.clearance) {
      ctx.lineWidth = 0.8
      ctx.strokeStyle = light ? '#73557e88' : '#eadbff80'
    }
    ctx.stroke()
    if (marker.clearance) ctx.strokeStyle = light ? '#73557e9c' : '#e7d7ffa6'
    ctx.fillStyle = light ? '#fffbff' : '#19132f'
    ctx.beginPath()
    if (ctx.roundRect) ctx.roundRect(x-half,y-12,width,24,10)
    else ctx.rect(x-half,y-12,width,24)
    ctx.fill()
    if (primary) ctx.stroke()
    ctx.fillStyle = light ? '#382449' : '#fff'
    ctx.fillText(text,x,y+1,width-12)
  }
  ctx.restore()
  return saved
}

export function replayClock(advance, now = () => performance.now()) {
  let duration = 4200, remaining = duration, started, timer, rate = 1
  function pause() {
    if (started === undefined) return
    clearTimeout(timer)
    remaining = Math.max(0, remaining - (now() - started) * rate)
    started = undefined
  }
  function start(speed) {
    pause()
    rate = speed
    started = now()
    timer = setTimeout(() => {
      started = undefined
      remaining = 0
      advance()
    }, remaining / rate)
  }
  function progress() {
    const elapsed = started === undefined ? 0 : (now() - started) * rate
    return Math.min(1, 1 - (remaining - elapsed) / duration)
  }
  function reset(ms = 4200, fraction = 0) {
    pause()
    duration = ms
    remaining = duration * (1 - fraction)
  }
  return { start, pause, progress, reset }
}
