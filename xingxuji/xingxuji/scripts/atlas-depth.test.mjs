import test from 'node:test'
import { linkRoute, makeBelt, beltFrame, beltLabels, flightPosition, makeFlight, flightSeek, panBelt, rockProfile, along } from '../src/components/atlas/linkLabels.js'
import assert from 'node:assert/strict'
import { atlasVisibility, buildAtlas, related, world } from '../src/components/atlas/catalog.js'
import { project, tau } from '../src/components/atlas/sky.js'
import { beginTurn, behind, satellite, silhouette, turnPhase } from '../src/components/atlas/depth.js'
import { replayClock } from '../src/components/atlas/replay.js'

const camera = { width: 360, height: 485, dist: 585, zoom: 1, yaw: 0, pitch: 0, dx: 0, dy: 0 }
const sphere = id => ({ ...world(id), r: 62, x: 0, y: 0, z: 0 })

test('同一个画面位置，背面卫星被行星遮住，正面的仍可见', () => {
  for (const id of ['book', 'task', 'exercise', 'trip']) {
    const n = sphere(id)
    const view = { ...camera, pitch: -Math.asin(n.ratio), yaw: 0 }
    n.roll = 0
    const main = silhouette(project(n, view), n.r, view)
    const front = satellite(n, tau / 4, 2.07, view)
    const rear = satellite(n, -tau / 4, 2.07, view)
    assert.ok(Math.hypot(front.x - rear.x, front.y - rear.y) < 1e-5)
    assert.ok(front.r > rear.r)
    assert.equal(behind(rear, main), true)
    assert.equal(behind(front, main), false)
    assert.equal(behind(satellite(n, Math.PI, 2.07, view), main), false)
  }
})

test('每条记录按自己的星环角度转到前景，关闭动画时直接定位', () => {
  for (const id of ['focus', 'task', 'book', 'habit', 'trip', 'movie', 'essay', 'pending', '2026']) {
    const n = sphere(id)
    for (let i = 0; i < 64; i++) {
      const point = { angle: i * tau / 64, star: { key: 'record-' + i } }
      const from = i * 0.72
      const turn = beginTurn(point, from, false)
      assert.equal(turnPhase(turn, 0), from)
      assert.ok(Math.abs(turn.to - turn.from) <= Math.PI + 1e-6)
      for (const progress of [0.3, 0.5, 0.98]) {
        const target = satellite(n, point.angle + turnPhase(turn, progress), 2.36, camera)
        assert.ok(target.depth > 0)
        assert.ok(target.x > 5 && target.x < camera.width - 5 && target.y > 5 && target.y < camera.height - 5)
      }
      assert.equal(turnPhase(beginTurn(point, from, true), 0), turn.to)
    }
  }
})

test('回放转角跟随实际进度，暂停期间和切换倍速不跳帧', t => {
  t.mock.timers.enable({ apis: ['setTimeout','Date'], now: 1 })
  const clock = replayClock(() => {}, () => Date.now())
  const turn = beginTurn({ angle: -1.5, star: { key: 'first' } }, 0, false)
  const angle = () => turnPhase(turn, clock.progress())
  clock.start(1)
  t.mock.timers.tick(460)
  const atPause = angle()
  clock.pause()
  t.mock.timers.tick(8000)
  assert.equal(angle(), atPause)
  clock.start(4)
  assert.equal(angle(), atPause)
  t.mock.timers.tick(200)
  assert.ok(Math.abs(angle() - turn.to) < 0.1)
  clock.reset()
})

test('朝夕簿和星愿罐分别保护，愿望留痕继承保护，锁定仅显示模块和日期，解锁恢复内容', () => {
  const row = { record_date: '2026-12-13', title: '仅限本人', tags:['保密'], images: ['保密'], content:'保密', weather:'rain' }
  const stars = buildAtlas([
    { ...row, kind:'diary', id:'d', mood:'great' },
    { ...row, kind:'wish', id:'w', status:'fulfilled', is_archived:true },
    { ...row, kind:'log', id:'l', wish_id:'w' },
    { ...row, kind:'book', id:'b' },
  ])
  assert.equal(stars.length, 4)
  for (const diary of [true, false]) for (const wish of [true, false]) {
    const settings = { diary, wish }
    const visible = atlasVisibility(stars, kind => !!settings[kind])
    assert.equal(visible.length, 4)
    assert.deepEqual(atlasVisibility(stars, () => false), stars)
    for (const star of visible) {
      if (!settings[star.system]) {
        assert.equal(star.title.includes('仅限本人'), true)
        continue
      }
      assert.ok(star.masked && star.title.includes('2026-12-13'))
      assert.doesNotMatch(JSON.stringify(star), /仅限本人|保密|雨|fulfilled|archived|mood|weather/)
      if (star.system === 'wish') assert.equal(star.planet, 'wishDates')
      assert.deepEqual(related(star,visible,[]), [])
      assert.equal(related(visible.find(s => s.kind === 'book'),visible,[['book:b',star.key]]).some(t => t.star.key === star.key), false)
    }
  }
})

test('本机与云端的日期投影保留星数，旧日记按模块锁隐藏内容，排除失去父记录的留痕', () => {
  const created_at = '2026-12-13T08:00:00.000Z'
  for (const cloud of [true, false]) {
    const records = [
      { id: 'd', kind: 'diary', created_at, [cloud ? 'entry_date' : 'record_date']: '2024-06-02' },
      { id: 'hidden', kind: 'diary', is_private: true, content:'**旧日记**', created_at },
      { id: 'w', kind: 'wish', created_at },
      { id: 'l', kind: 'log', created_at, [cloud ? 'wish_id' : 'parent_id']: 'w' },
      { id: 'orphan', kind: 'log', created_at, wish_id: 'missing' },
    ]
    const stars = atlasVisibility(buildAtlas(records), () => true)
    assert.equal(stars.length, 4)
    assert.equal(JSON.stringify(stars).includes('旧日记'),false)
    assert.equal(buildAtlas(records).find(s=>s.id==='hidden').journal,'**旧日记**')
    assert.equal(stars.find(s => s.id === 'd').title, '朝夕簿 · 2024-06-02')
    const wishes = stars.filter(s => s.system === 'wish')
    assert.equal(wishes.length, 2)
    assert.ok(wishes.every(s => s.label === '星愿罐' && s.planet === 'wishDates' && !s.status))
    assert.equal(world('wishDates').title, '愿望记录')
  }
})

test('沿星轨漫游保留中心并依次走完全部关联，超过一屏也不重复', () => {
  for (const count of [1, 9, 24, 25, 53]) {
    const links = Array.from({length: count}, (_, i) => ({
      key: 'link-' + i, planet: ['book', 'focus', 'habit'][i % 3],
    }))
    const original = links.slice()
    const order = linkRoute(links)
    assert.deepEqual(links, original)
    assert.deepEqual(new Set(order), new Set(links))
    assert.equal(order.length, count)
    assert.deepEqual(new Set(order.slice(0, 24)), new Set(links.slice(0, 24)))
  }
})

test('记录 ID 固定岩石形状、自转和轨道偏移，改标题或切换起点不会更换外形', () => {
  const stars = Array.from({length:200},(_,i)=>({key:'focus:'+i}))
  const belt = makeBelt(stars,[])
  assert.deepEqual(belt.map(p=>p.rock),stars.map(s=>rockProfile(s.key)))
  assert.equal(new Set(belt.map(p=>p.rock.seed)).size,stars.length)
  assert.notDeepEqual(belt[1].rock,rockProfile('book:1'))
  const next = makeBelt(stars.map(s=>({...s,title:'新标题'})),[])
  for(const [i,p] of belt.entries()){
    assert.deepEqual(along(next,i),{x:p.x,y:p.y,z:p.z})
    assert.deepEqual(makeBelt([stars[i]],[])[0].rock,p.rock)
  }
})

test('三维航线跨越原分页边界，镜头限量绘制，远景隐藏、近景和播放只显示当前记录', () => {
  const stars = Array.from({length:2688},(_,i)=>({key:'s'+i}))
  const belt = makeBelt(stars,[['s2','s5'],['s5','s2'],['s2','missing']])
  assert.deepEqual([...belt[2].branches],[5])
  const flight=makeFlight(belt)
  for(const i of [1,23,24,25,53,2253,2687]){
    const t=flightSeek(flight,i)
    assert.ok(Math.abs(flightPosition(flight,t)-i)<1e-6)
    const view = {...camera,bottomInset:0}
    const a=beltFrame(belt,i-0.45,view,flight), b=beltFrame(belt,i,view,flight)
    assert.ok(a.rocks.find(r=>r.index===i).y < b.rocks.find(r=>r.index===i).y)
    assert.ok(a.rocks.length<=21 && b.rocks.length<=21)
    assert.equal(beltLabels(b,{...view,zoom:0.6},i,false).length,0)
    assert.ok(beltLabels(b,view,i,false).length<=3)
    assert.deepEqual(beltLabels(b,view,i,true).map(r=>r.index),[i])
    assert.deepEqual(beltLabels(b,{...view,zoom:2},i,false).map(r=>r.index),[i])
  }
})

test('镜头按弧长匀速飞过每个弯道，不在记录处减速或停留', () => {
  const length = p => Math.hypot(p.x,p.y,p.z)
  const diff = (a,b) => ({x:a.x-b.x,y:a.y-b.y,z:a.z-b.z})
  for (const count of [2,9,80]) {
    const belt=makeBelt(Array.from({length:count},(_,i)=>({key:'focus:'+i})),[])
    const route=makeFlight(belt)
    const n=count*25
    let last
    const visited=new Set()
    for(let i=0;i<=n;i++){
      const t=flightPosition(route,i/n)
      const id=Math.min(count-1,Math.round(t))
      const frame=beltFrame(belt,t,camera,route)
      assert.ok(frame.eye.y>belt[id].y+2.5)
      assert.equal(beltLabels(frame,camera,id,true)[0]?.index,id)
      if(last) assert.ok(Math.abs(length(diff(last,frame.eye))*n/route.total-1)<0.01)
      last=frame.eye
      visited.add(id)
    }
    assert.equal(visited.size,count-1)
    if(count>20)assert.ok(belt.some((p,i)=>i && p.z>belt[i-1].z))
  }
})

test('三维旋转翻转前后关系，平移产生视差，拉近镜头时透视放大', () => {
  const belt=makeBelt(Array.from({length:30},(_,i)=>({key:'task:'+i})),[])
  const a=beltFrame(belt,4,camera)
  const b=beltFrame(belt,4,{...camera,yaw:Math.PI,pitch:-1.34})
  const c=beltFrame(belt,4,{...camera,...panBelt(camera,a,60,-24)})
  const d=beltFrame(belt,4,{...camera,zoom:2})
  const point=belt[4],next=belt[5]
  assert.ok(Math.abs(a.project(point).x-b.project(point).x)<1e-6)
  assert.ok((a.project(next).distance-a.distance)*(b.project(next).distance-b.distance)<0)
  assert.ok(Math.abs(c.project(point).x-a.project(point).x-60)<1e-6)
  assert.ok(Math.abs(c.project(point).y-a.project(point).y+24)<1e-6)
  assert.ok(Math.abs(c.project(next).x-a.project(next).x-60)>1)
  assert.ok(Math.abs(d.project(point).scale/a.project(point).scale-2)<1e-6)
  assert.ok(d.project(next).distance<a.project(next).distance)
})

test('隐藏和移出画面的记录不参与星轨标注', () => {
  const star={key:'public'}, masked={key:'secret',masked:true}
  assert.deepEqual(linkRoute([star,star,masked]),[star])
  const frame={height:300,rocks:[{star,x:-10,y:50,r:20},{star:masked,x:60,y:100,r:20}]}
  assert.deepEqual(beltLabels(frame,camera,0,false),[])
})
