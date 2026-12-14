import test from 'node:test'
import assert from 'node:assert/strict'
import { buildAtlas, filterStars, world } from '../src/components/atlas/catalog.js'
import { timeTree, timeOrbits } from '../src/components/atlas/timeRings.js'
import { badgePositions } from '../src/components/atlas/periods.js'
import { ringPoint, project, tau } from '../src/components/atlas/sky.js'

function records(n, perDay = 1) {
  return Array.from({ length: n }, (_, i) => ({
    key: 'test:' + i,
    archived: false,
    day: new Date(Date.UTC(2026, 11, 12 - Math.floor(i / perDay))).toISOString().slice(0, 10),
  }))
}

test('连续时间星环按日期和当天的记录时间从内向外排列，100 条内不采样', () => {
  const data = buildAtlas(['11:10', '09:55', '21:01'].map((t, i) => ({
    kind: 'book', id: 'book' + i, record_date: '2026-05-04', created_at: '2026-05-04T' + t + ':00Z',
  })))
  assert.deepEqual(timeTree(data).rows.map(r => r.id), ['book1', 'book0', 'book2'])
  for (const n of [0, 1, 18, 36, 37, 75, 100]) {
    const stars = records(n)
    const { root, rows } = timeTree(stars)
    assert.equal(root.children.length, 0)
    const lanes = timeOrbits(rows)
    assert.deepEqual(lanes.flatMap(l => l.points.map(p => p.star)), stars.reverse())
    assert.ok(lanes.length <= 4)
    lanes.forEach((lane, i) => {
      if (i) assert.ok(lane.radius > lanes[i - 1].radius)
      lane.points.forEach((p, j) => {
        if (j) assert.ok(Math.abs(p.angle - lane.points[j - 1].angle - tau / lane.points.length) < 1e-9)
      })
    })
  }
})

test('跨年、密集月份和同日批量记录都可逐层定位，每条记录只出现一次', () => {
  assert.equal(timeTree(records(101)).root.unit, '月')
  assert.equal(timeTree(records(501)).root.unit, '年')
  assert.equal(timeTree(records(203, 20)).root.unit, '日')
  for (const stars of [records(101), records(500), records(2001), records(15000), records(16823, Infinity)]) {
    const { rows, root, locate } = timeTree(stars)
    function visit(node, trail) {
      assert.ok(node.count > 0)
      assert.ok(node.children.length <= 12)
      if (node.children.length) {
        let cursor = node.start
        for (const child of node.children) {
          assert.equal(child.start, cursor)
          assert.ok(child.count < node.count)
          visit(child, [...trail, child])
          cursor = child.end
        }
        assert.equal(cursor, node.end)
      } else {
        assert.ok(node.count <= 36)
        for (let i = node.start; i < node.end; i++) {
          const found = locate(rows[i].key)
          assert.equal(found.length, trail.length)
          found.forEach((n, j) => assert.equal(n, trail[j]))
        }
      }
    }
    visit(root, [])
    assert.deepEqual(locate('missing'), [])
    assert.equal(root.count, stars.length)
  }
})

test('星环计数只包含筛选后可见记录', () => {
  const stars = records(760)
  stars[0].archived = true
  stars[1].planned = true
  const { root, rows } = timeTree(filterStars(stars, {
    year: '2026', archive: 'no', plans: false, hidden: ['test:2'],
  }))
  assert.equal(root.count, 343)
  assert.equal(rows.at(-1).key, 'test:3')
  assert.equal(root.children.reduce((sum, n) => sum + n.count, 0), root.count)
})

test('窄屏和横屏的 12 个月份标签在不同倾角下不重叠且未越界', () => {
  for (const [width, height] of [[320, 265], [360, 420], [540, 340]]) {
    for (const id of ['book', 'habit', 'movie', 'exercise']) {
      for (const yaw of [-1, 0, 0.48, 1.3]) {
        const view = { width, height, yaw, pitch: 0, dist: height * 1.207, zoom: 1, dx: 0, dy: 0 }
        const r = Math.min(width, height) * 0.171
        const anchors = Array.from({ length: 12 }, (_, i) => {
          const p = ringPoint(world(id), tau * (i / 12 - 0.25), 2.18)
          return { ...project({ x: p.x * r, y: p.y * r, z: p.z * r, r: 1 }, view), half: 24 }
        })
        const centers = badgePositions(anchors, { x: width / 2, y: height / 2, r }, view)
        centers.forEach(({ x, y }, i) => {
          assert.ok(x >= 24 && x <= width - 24 && y >= 22 && y <= height - 22)
          for (const other of centers.slice(0, i)) {
            assert.ok(Math.abs(x - other.x) >= 48 || Math.abs(y - other.y) >= 44)
          }
        })
      }
    }
  }
})

