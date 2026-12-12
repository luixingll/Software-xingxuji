import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyArchive } from '../src/lib/ai/archiveRules.js'
import { localArchiveResult, validateArchiveResult } from '../src/lib/ai/archiveValidation.js'

const now = new Date('2026-12-11T12:00:00+08:00')
const habits = [{id:'words',title:'背单词'}]
const draft = (source,fields) => validateArchiveResult(
  fields ? {module:classifyArchive(source),fields} : localArchiveResult(source,now,habits),source,{now,habits},
).fields

test('本地待办、打卡、随笔和运动保留原文中的时间与单位',()=>{
  const task = draft('后天下午三点记得买门票，预算120元，要确认能不能退票。')
  assert.equal(task.title,'买门票')
  assert.equal(task.plan_date,'2026-12-13')
  assert.equal(task.remind_time,'15:00')
  assert.match(task.note,/能不能退票/)
  assert.equal(draft('今天打卡背单词，背完50个，上午八点半。').check_time,'08:30')
  assert.equal(draft('随笔：今天整理了书架。').content,'随笔：今天整理了书架。')
  assert.equal(draft('昨天跑了1500米，用时8分钟').distance_km,1.5)
})

test('复杂输入和无法唯一关联的打卡保留模型解析路径',()=>{
  for (const source of ['打卡冥想','今天打卡背单词，99点','明天提醒我缴费，后天提醒我取货','随笔：日落 #风景','今天跑步5公里，膝盖有点疼']) {
    assert.equal(localArchiveResult(source,now,habits),null,source)
  }
  assert.equal(localArchiveResult('打卡背单词',now,[...habits,{id:'two',title:'背单词'}]),null)
})

test('阅读和聚餐补全有明确原文依据的人名',()=>{
  assert.equal(draft('读完余华的《活着》',{}).author,'余华')
  assert.equal(draft('读完刚买的《活着》',{}).author,null)
  const company = draft('今天和同学小周、小吴在西街聚餐，吃火锅花了180元。',{people:['小周'],expense:'180元'})
  assert.deepEqual(company.people,['小周','小吴'])
  assert.equal(company.expense,180)
})

test('只接受字段单位正确且可在原文核实的数值',()=>{
  assert.equal(draft('看了电影《星际穿越》，打5分',{rating:'5分'}).rating,5)
  assert.equal(draft('今天游泳1500米',{distance_km:'1500米'}).distance_km,1.5)
  assert.equal(draft('今天游泳1500米',{distance_km:'1.5元'}).distance_km,null)
  assert.equal(draft('和同事聚餐花了180元',{expense:'280元'}).expense,null)
  const travel=draft('去京都旅行，住宿花了620日元。',{expenses:[{item:'住宿',amount:620,currency:'CNY'}]})
  assert.equal(travel.hotel,null)
  assert.deepEqual(travel.expenses,[{item:'住宿',amount:620,currency:'JPY'}])
})
