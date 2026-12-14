import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildAtlas,
  filterStars,
  groupCounts,
  related,
  systems,
  yearsFor,
  world,
} from '../src/components/atlas/catalog.js'
import { clusters, layout, project, orbits } from '../src/components/atlas/sky.js'

const day = '2026-11-30'
const row = (kind, data = {}) => ({ kind, id: kind, title: kind, record_date: day, ...data })
test('五大星系、六颗万象星体和真实分类', () => {
  const stars = buildAtlas(
    [
      'focus',
      'task',
      'habit',
      'countdown',
      'book',
      'movie',
      'exercise',
      'trip',
      'social',
      'essay',
      'contact',
      'diary',
      'wish',
    ].map((kind) => row(kind, { category_id: 'test' })),
    [{ id: 'test', name: '测试' }],
  )
  assert.deepEqual([...groupCounts(stars, 'system').keys()].sort(), systems.map((s) => s.id).sort())
  assert.equal(
    groupCounts(
      stars.filter((s) => s.system === 'records'),
      'planet',
    ).size,
    6,
  )
  assert.equal(stars.find((s) => s.kind === 'essay').group, '测试')
  assert.equal(stars.find((s) => s.kind === 'contact').planet, 'social')
})
test('旧日记计数，排除回收站和孤立子记录，随父记录定位', () => {
  const stars = buildAtlas([
    row('diary', { is_private: true }),
    row('essay', { deleted_at: day }),
    row('log', { wish_id: 'wish' }),
    row('wish', { status: 'fulfilled' }),
    row('checkin', { parent_id: 'missing' }),
    row('habit'),
    row('checkin', { parent_id: 'habit' }),
  ])
  assert.equal(stars.length, 5)
  assert.equal(stars.filter(s=>s.kind==='diary').length,1)
  assert.equal(stars.find((s) => s.kind === 'log').planet, 'fulfilled')
  assert.equal(stars.find((s) => s.kind === 'checkin').title, 'habit · 打卡')
})
test('日期、归档、隐藏和计划筛选联动；关联双向且限于筛选结果', () => {
  const rows = buildAtlas([
    row('trip', { status: 'planned' }),
    row('movie', { is_archived: true }),
    row('essay', { tags: ['海'] }),
    row('book', { record_date: '2025-04-06', tags: ['海'] }),
    row('diary', { entry_date: '2026-03-09', weather: 'rain' }),
  ])
  assert.equal(rows.find((s) => s.kind === 'diary').weather, '雨')
  assert.deepEqual(yearsFor(rows), ['2026', '2025'])
  const stars = filterStars(rows, { year: '2026', archive: 'no', plans: false, hidden: ['diary:diary'] })
  assert.deepEqual(
    stars.map((s) => s.kind),
    ['essay'],
  )
  assert.equal(related(stars[0], stars, []).length, 0)
  const pairs = [['book:book', 'essay:essay']]
  for (const key of pairs[0]) {
    const star = rows.find((s) => s.key === key)
    assert.equal(related(star, rows, pairs)[0].manual, true)
    assert.ok(related(star, rows, []).some((link) => link.reason === '共同标签'))
  }
})
test('一万条记录按上限采样，保留选中项与完整统计', () => {
  const stars = buildAtlas(Array.from({ length: 10000 }, (_, id) => row('focus', { id: 'focus' + id })))
  const sampled = orbits(stars, 150, stars[1]).flatMap((r) => r.points)
  assert.ok(sampled.length <= 151)
  assert.ok(sampled.some((s) => s.star === stars[1]))
  assert.equal(groupCounts(stars, 'system').get('study'), 10000)
})
test('初始视角星体不重叠，底部留出星体名和数量的位置', () => {
  for (const [width, height] of [
    [320, 366],
    [360, 460],
    [390, 600],
    [960, 550],
  ]) {
    for (const count of [2, 3, 4, 6, 7]) {
      const view = {
        width,
        height,
        yaw: 0,
        pitch: 0,
        zoom: 1,
        dx: 0,
        dy: 0,
        dist: height / (2 * Math.tan(Math.PI / 8)),
      }
      const positions = layout(
        Array.from({ length: count }, () => ({})),
        width,
        height,
        false,
      ).map((n) => project(n, view))
      positions.forEach((p, i) => {
        assert.ok(p.y + p.r + 46 < height, JSON.stringify({ width, height, count, i, p }))
        for (const q of positions.slice(i + 1)) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > p.r + q.r)
      })
    }
  }
})
test('中心四芒星与五种星系，模块和日记年份可直接定位', () => {
  const nodes = [
    { type: 'beacon' },
    ...systems.map((n) => ({ ...n, satellites: n.id === 'diary' ? ['2026', '2025'] : n.children })),
  ]
  assert.equal(new Set(systems.map((n) => n.model)).size, 5)
  assert.ok(systems.every((n) => n.type === 'galaxy'))
  const groups = clusters(nodes, [], false)
  for (const [i, { points, edges }] of groups.entries()) {
    assert.deepEqual(
      points.map((p) => p.id),
      nodes[i + 1].satellites,
    )
    assert.ok(points.every((p) => p.destination === nodes[i + 1].id))
    assert.ok(points.every((_, index) => edges.some(([a, b]) => a === index && b === -1)))
  }
})

test('四种有环行星与六个模块，卫星在各自的环面上等角间隔分布', () => {
  const sys = systems.find((n) => n.id === 'records')
  const nodes = [sys, ...sys.children.map(world)]
  const stars = buildAtlas(
    sys.children.flatMap((kind) => Array.from({ length: 31 }, (_, j) => row(kind, { id: kind + j }))),
  )
  assert.deepEqual(new Set(nodes.slice(1).map((n) => n.model)), new Set(['木星', '土星', '天王星', '海王星']))
  assert.equal(new Set(nodes.slice(1).map((n) => n.roll)).size, 6)
  for (const wide of [false, true]) {
    const groups = clusters(nodes, stars, wide)
    for (const [i, { points }] of groups.entries()) {
      assert.equal(points.length, wide ? 31 : 18)
      assert.ok(points.every((p) => p.star.planet === sys.children[i]))
      for (const point of points) assert.ok(Math.abs(Math.hypot(point.x, point.y, point.z) - point.radius) < 1e-6)
      for (const radius of new Set(points.map((p) => p.radius))) {
        const ring = points.filter((p) => p.radius === radius)
        for (let j = 1; j < ring.length; j++)
          assert.ok(Math.abs(ring[j].angle - ring[j - 1].angle - (2 * Math.PI) / ring.length) < 1e-6)
      }
    }
  }
})

test('多分类记录按模块相邻排列，不同分类不会挤在同一星点上', () => {
  const stars = buildAtlas(Array.from({ length: 68 }, (_, i) => row(i % 2 ? 'book' : 'trip', { id: 'row' + i })))
  const rings = orbits(stars, 80, null)
  assert.equal(new Set(rings.map((r) => r.radius)).size, rings.length)
  assert.equal(rings.flatMap((r) => r.points).length, 68)
  for (const ring of rings) {
    const labels = ring.points.map((p) => p.star.planet)
    assert.deepEqual(labels, [...labels].sort())
    assert.equal(new Set(ring.points.map((p) => p.angle)).size, ring.points.length)
  }
})
