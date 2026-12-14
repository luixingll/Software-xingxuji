import test from 'node:test'
import assert from 'node:assert/strict'
import { placeCaption, replayClock } from '../src/components/atlas/replay.js'

test('回放暂停保留剩余时间，重复缩放和修改倍速不会重置记录', t => {
  t.mock.timers.enable({ apis:['setTimeout','Date'], now:1 })
  let advances = 0
  const clock = replayClock(() => advances++, () => Date.now())
  clock.start(1)
  t.mock.timers.tick(1500)
  clock.pause()
  t.mock.timers.tick(10000)
  clock.pause()
  assert.equal(advances,0)
  clock.start(2)
  t.mock.timers.tick(350)
  clock.start(4)
  t.mock.timers.tick(499)
  assert.equal(advances,0)
  t.mock.timers.tick(1)
  assert.equal(advances,1)
  clock.start(4)
  clock.pause()
  clock.reset()
  t.mock.timers.tick(9999)
  assert.equal(advances,1)
})

test('旋转 36 颗卫星时标签避让主星和卫星，横屏避开底部控件', () => {
  for (const [width,height,bottomInset] of [[360,470,0],[650,390,136]]) {
    const main = { x:width/2, y:height/2, r:61 }
    let slot
    for (let frame=0; frame<120; frame++) {
      const stars = Array.from({length:36},(_,i) => {
        const a = 2*Math.PI*(i/36 + frame/120)
        return { x:main.x+142*Math.cos(a),y:main.y+89*Math.sin(a) }
      })
      const box = placeCaption(stars[0],144,{width,height,bottomInset},main,stars,[],slot,true)
      slot = box.index
      assert.ok(box.x >= 72 && box.x+72 <= width && box.y>=12 && box.y+12<=height-bottomInset)
      for (const pt of [main,...stars]) {
        const gap = Math.hypot(Math.max(0,Math.abs(pt.x-box.x)-72),Math.max(0,Math.abs(pt.y-box.y)-12))
        assert.ok(gap >= (pt.r || 8))
      }
    }
  }
})
