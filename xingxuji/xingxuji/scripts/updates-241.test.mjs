import test from 'node:test'
import assert from 'node:assert/strict'
import {appendCategoryPin} from '../src/lib/categories.js'
import {journalPreview} from '../src/lib/diary.js'
import {retryCloudRead} from '../src/utils/requestWithTimeout.js'

test('分类顺序固定，已满、重复及新增不能换掉常显项',()=>{
  const pins=['d','b','c','a','d','x'].reduce(appendCategoryPin,[])
  assert.deepEqual(pins,['d','b','c','a'])
  assert.deepEqual(appendCategoryPin(pins.slice(1),'x'),['b','c','a','x'])
})
test('日记摘要渲染强调、引用、列表和截断文本',()=>{
  const lines=journalPreview('**你好**\n> 今日\n- **练习…\n# 小结')
  assert.deepEqual(lines[0],[{text:'你好',bold:true}])
  assert.deepEqual(lines.map(line=>line.map(p=>p.text).join('')),['你好','│ 今日','• 练习…','小结'])
})
test('云连接读取失败后重试，登录失效或换档时停止',async()=>{
  let calls=0
  const wait=async()=>{}
  const fetchRead=async signal=>{
    assert.ok(!signal.aborted)
    if(++calls<3)throw new TypeError('Failed to fetch')
    return 'ok'
  }
  assert.equal(await retryCloudRead(fetchRead,()=>true,wait),'ok')
  assert.equal(calls,3)
  calls=0
  await assert.rejects(retryCloudRead(fetchRead,()=>!calls,wait),/已切换/)
  assert.equal(calls,1)
  await assert.rejects(retryCloudRead(async()=>{calls++;throw Object.assign(new Error('expired'),{status:401})},()=>true,wait),/expired/)
  assert.equal(calls,2)
})
