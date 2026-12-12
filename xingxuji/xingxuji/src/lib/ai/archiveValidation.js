import { localDate, parseDate, shiftDays, weekStart } from '../dates.js'
import { archiveClauses, archiveModuleNames, classifyArchive, secondaryArchiveNotes } from './archiveRules.js'

export const archiveSchemas = Object.freeze({
  task: { label:'待办任务',required:['title'],fields:['title','plan_date','subject','priority','note','remind_time'] },
  habit_checkin: { label:'习惯打卡',required:['habit_name','check_date'],fields:['habit_name','check_date','check_time','note'] },
  wanxiang_reading: { label:'开卷拾思',required:['book_title'],fields:['book_title','author','record_date','record_time','excerpt','rating','note'] },
  wanxiang_sport: { label:'驰迹赴行',required:['project'],fields:['project','sport_type','record_date','duration_min','distance_km','repetitions','intensity','body_feeling','note'] },
  wanxiang_movie: { label:'影里观心',required:['movie_title'],fields:['movie_title','record_date','record_time','rating','mood','note'] },
  wanxiang_travel: { label:'远途撷风',required:['destination'],fields:['destination','category','record_date','return_date','date_range','budget','hotel','expenses','prep_items','note'] },
  wanxiang_social: { label:'人间留味',required:['people'],fields:['people','relation','record_date','record_time','location','meal_type','expense','occasion','note'] },
  wanxiang_essay: { label:'随笔',required:['content'],fields:['content','record_date','tags'] },
})
const chineseDigits='零〇一二两三四五六七八九'
const digits={零:0,〇:0,一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9}
const cnNumber='[0-9'+chineseDigits+'十百千万点.]+'
function numberText(value) {
  if (/^\d+(\.\d+)?$/.test(value)) return Number(value)
  const [raw,fraction]=value.split(/[.点]/)
  const whole=raw.replaceAll('两','二')
  if (!/[十百千万]/.test(whole)) {
    const simple=[...whole].map(char=>digits[char]??char).join('')
    return Number(simple+(fraction?'.'+[...fraction].map(char=>digits[char]??char).join(''):''))
  }
  const units={十:10,百:100,千:1000}
  let total=0,section=0,pending=0
  for(const char of whole) {
    if(char==='万') {total+=(section+pending||1)*10000;section=0;pending=0}
    else if(units[char]) {section+=(pending||1)*units[char];pending=0}
    else if(Object.hasOwn(digits,char)) pending=digits[char]
    else return NaN
  }
  return total+section+pending+(fraction?Number('0.'+[...fraction].map(char=>digits[char]??char).join('')):0)
}
const timeFormat=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const compact=value=>value.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu,'')
const keeper=value=>typeof value==='string'&&value.trim()?value.trim():null
const dayValue=(year,month,date)=>{
  if(!Number.isInteger(year)||!Number.isInteger(month)||!Number.isInteger(date)||year<1900||year>2199) return null
  const day=[year,month,date].map((value,index)=>String(value).padStart(index?2:4,'0')).join('-')
  const parsed=parseDate(day)
  return Number.isFinite(+parsed)&&localDate(parsed)===day?day:null
}

export function evidenceDates(source,today) {
  const year=Number(today.slice(0,4))
  const days=[]
  for(const match of source.matchAll(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/g)) days.push(dayValue(...match.slice(1).map(Number)))
  for(const match of source.matchAll(/(?<![\d/.-])(\d{1,2})[-.](\d{1,2})(?![\d/.-]|\s*(?:元|块|米|公里|小时|分|秒|星|次|斤|公斤))/g)) {
    days.push(dayValue(year,Number(match[1]),Number(match[2])))
  }
  for(const match of source.matchAll(new RegExp('(?:(今年|明年|后年|去年|\\d{4}年)\\s*)?('+cnNumber+')\\s*月\\s*('+cnNumber+')(?:\\s*(?:日|号))?','g'))) {
    const label=match[1]
    const targetYear=/^\d/.test(label??'')?parseInt(label):year+({去年:-1,明年:1,后年:2}[label]??0)
    days.push(dayValue(targetYear,numberText(match[2]),numberText(match[3])))
  }
  for(const match of source.matchAll(/(上|本|这|下|下下)?(?:周|星期)([一二三四五六日天])/g)) {
    const offset=({上:-7,下:7,下下:14}[match[1]]??0)+'一二三四五六日'.indexOf(match[2].replace('天','日'))
    days.push(localDate(shiftDays(weekStart(parseDate(today)),offset)))
  }
  for (const match of source.matchAll(/([0-9零〇一二两三四五六七八九十]{1,3})天([前后])/g)) {
    days.push(localDate(shiftDays(parseDate(today),numberText(match[1])*(match[2]==='前'?-1:1))))
  }
  if (/(?:本|这|下)周(?![一二三四五六日天末])/u.test(source)) {
    days.push(localDate(shiftDays(weekStart(parseDate(today)),/下周/.test(source)?7:0)))
  }
  if (/下个?月/.test(source)) {
    const next=parseDate(today.slice(0,7)+'-01')
    next.setUTCMonth(next.getUTCMonth()+1)
    days.push(localDate(next))
  }
  for(const [pattern,delta] of [[/前天/, -2],[/昨天|昨晚|昨早/,-1],[/今天|今日|今晚|今早|今晨/,0],[/明天|明日|明早|明晚/,1],[/(?<!大)后天/,2],[/大后天/,3]]) {
    if(pattern.test(source)) days.push(localDate(shiftDays(parseDate(today),delta)))
  }
  return [...new Set(days.filter(Boolean))]
}

function timeStrings(source) {
  const results=[]
  function addTime(part, hour, minutes) {
    if (/下午|午后|晚上|傍晚|中午|晚|夜里/.test(part ?? '') && hour>=1 && hour<=11) hour+=12
    if (part==='凌晨' && hour===12) hour=0
    if (hour>=0 && hour<=23 && minutes>=0 && minutes<=59) {
      results.push(String(hour).padStart(2,'0')+':'+String(minutes).padStart(2,'0'))
    }
  }
  for(const match of source.matchAll(/(?<![\d-])(凌晨|上午|下午|午后|晚上|早上|早晨|今早|明早|明晚|今晚|傍晚|中午|夜里)?\s*([01]?\d|2[0-3])[:：]([0-5]\d)(?!\d)/g)) {
    addTime(match[1],Number(match[2]),Number(match[3]))
  }
  for(const match of source.matchAll(/(凌晨|上午|下午|午后|晚上|早上|早晨|今早|明早|明晚|今晚|傍晚|中午|夜里)?\s*([0-9零〇一二两三四五六七八九十]{1,3})(?:点|时(?!长|间))(?:(半)|([0-9零〇一二两三四五六七八九十]{1,3})分)?/g)) {
    const hour=numberText(match[2])
    const minutes=match[3]?30:match[4]?numberText(match[4]):0
    addTime(match[1],hour,minutes)
  }
  return [...new Set(results)]
}
const timePattern=/^(?:[01]\d|2[0-3]):[0-5]\d$/
const reminderIntent=/提醒|别忘|记得|记着|叫我|通知我/
const daypart=/凌晨|上午|下午|午后|晚上|早上|早晨|傍晚|中午|夜里/
const moduleCategories={
  wanxiang_sport:{run:/跑步?|慢跑|跑了/,ride:/骑行|骑车/,swim:/游泳/,gym:/健身|训练|练腿/,other:/运动|锻炼/},
  wanxiang_travel:{plan:/去|出发|计划|返程|旅游|旅行/,expense:/预算|花费|花了|支出|开销/,prep_item:/准备|带上|带|行李/,
    hotel:/酒店|住|民宿|住宿/,food:/吃|餐|火锅/,ticket:/门票|票/,shopping:/购物|买了/},
  wanxiang_social:{meal:/吃|午饭|晚饭|早饭|饭|聚餐|火锅/,meetup:/见面|见了|碰面|约见/},
}
const enumEvidence={
  priority:{high:/重要|紧急|优先|尽快/,normal:/普通|一般/,low:/不急|有空|低优先/},
}
function extractJson(raw) {
  if(typeof raw!=='string') return raw
  raw=raw.trimStart()
  while (/^<think>/i.test(raw)) {
    const end=raw.toLowerCase().indexOf('</think>')
    if (end<0) return null
    raw=raw.slice(end+'</think>'.length).trimStart()
  }
  let start=-1,depth=0,quoted=false,escape=false
  for(let index=0;index<raw.length;index++) {
    const char=raw[index]
    if(start<0) {
      if(char==='{') {start=index;depth=1}
      continue
    }
    if(quoted) {
      if(escape) escape=false
      else if(char==='\\') escape=true
      else if(char==='"') quoted=false
    } else if(char==='"') quoted=true
    else if(char==='{') depth++
    else if(char==='}'&&!--depth) {
      try {
        const parsed=JSON.parse(raw.slice(start,index+1))
        if(parsed && Object.hasOwn(parsed,'module')) return parsed
      } catch {}
      start=-1
    }
  }
  return null
}

function numericCandidates(source,key) {
  const patterns={
    repetitions:[['\\s*(?:次|个|下|组)(?!月)',1]],
    distance_km:[['\\s*(?:公里|千米|km)',1],['\\s*(?:米|m)(?![a-z])',.001]],
    duration_min:[['\\s*(?:分钟|分)(?![钟数])',1],['\\s*(?:小时|钟头|h)(?![a-z])',60],['\\s*(?:秒钟|秒)',1/60]],
    rating:[['\\s*(?:分|星)(?!钟)',1,'(?:评分|打分|给|打了|打|评了|评)\\s*'],['\\s*颗?星',1]],
    budget:[['\\s*(?:元|块|人民币|CNY)?',1,'预算(?:为|是|大概|约)?[:：]?\\s*']],
    expense:[['\\s*(?:元|块|人民币|CNY|美元|欧元|日元)',1],['',1,'(?:花了|花费|花掉|付了|支出|共计|消费)\\s*']],
  }
  return (patterns[key]??[]).flatMap(([suffix,factor,prefix=''])=>[...source.matchAll(new RegExp(prefix+'('+cnNumber+')'+suffix,'gi'))]
    .map(match=>numberText(match[1])*factor).filter(Number.isFinite))
}

function modelNumber(candidate,key) {
  if(typeof candidate==='number') return candidate
  if(typeof candidate!=='string') return NaN
  const text=candidate.trim()
  if(/^\d+(\.\d+)?$/.test(text)) return Number(text)
  const units={
    rating:/^(?:分|星)$/, budget:/^(?:元|块|人民币|CNY)$/i, expense:/^(?:元|块|人民币|CNY)$/i,
    distance_km:/^(?:公里|千米|米|km|m)$/i, duration_min:/^(?:小时|分钟|秒|分)$/, repetitions:/^(?:次|个|下|组)$/,
  }
  const match=text.match(/^([\d零〇一二两三四五六七八九十百千万]+(?:[点.][\d零〇一二两三四五六七八九]+)?)\s*(\S+)$/)
  if(!match || !units[key]?.test(match[2])) return NaN
  const prefix=key==='rating'?'评分':key==='budget'?'预算':''
  return numericCandidates(prefix+text,key)[0]??NaN
}

const travelExpenseUnits={人民币:'CNY',元:'CNY',块:'CNY',美元:'USD',欧元:'EUR',日元:'JPY'}
const directTravelExpense=new RegExp(
  '^(住宿|交通|门票|餐饮|购物)\\s*(?:花了|花费|支出|付了|[:：])?\\s*('+cnNumber+')\\s*(人民币|美元|欧元|日元|元|块)$','u',
)

// Only skip inference when the entire input fits a known, unambiguous form.
const simpleDay='(?:今天|昨天|前天|明天|后天|大后天|(?:上|这|本|下)?(?:周|星期)[一二三四五六日天])'
const simpleClock='(?:凌晨|上午|下午|午后|晚上|早上|早晨|傍晚|中午)?\\s*(?:\\d{1,2}:\\d{2}|[零一二两三四五六七八九十0-9]{1,3}点(?:半|[零一二三四五六七八九十0-9]{1,3}分)?)'
const taskPrefix=new RegExp('^('+simpleDay+')?\\s*('+simpleClock+')?\\s*(?:请)?(?:提醒我|记得|别忘了?|待办:?)\\s*(.+)$')
const checkinPrefix=new RegExp('^(今天|昨天|前天)?\\s*('+simpleClock+')?\\s*打卡\\s*(.+)$')
const clockOnly=new RegExp('^'+simpleClock+'$')

export function localArchiveResult(source, now, habits=[]) {
  const text=source.trim().normalize('NFKC')
  const module=classifyArchive(text)
  if(module==='wanxiang_essay' && /^随笔:\s*\S/.test(text) && !text.includes('#')) {
    return {module,fields:{content:source.trim()}}
  }
  if(text.length>160 || /农历|阴历|每天|每周|取消|改成|改到|不要|并且|然后|顺便|还要/.test(text)) return null
  const [first,...rest]=archiveClauses(text)
  if(!first) return null
  const today=localDate(now)
  const dates=evidenceDates(text,today)
  const clocks=timeStrings(text)
  if(dates.length>1 || clocks.length>1) return null
  if(module==='task') {
    const match=first.match(taskPrefix)
    if(!match || Boolean(match[1])!==Boolean(dates.length) || Boolean(match[2])!==Boolean(clocks.length)) return null
    const title=match[3].trim()
    if(!title || /提醒|记得|别忘|待办/.test(title) || rest.some(part=>!/^(预算|备注|要确认|注意)/.test(part))) return null
    return {module,fields:{title,note:rest.join('\n')||null}}
  }
  if(module==='habit_checkin') {
    const match=first.match(checkinPrefix)
    if(!match || rest.some(part=>!clockOnly.test(part) && !/^(?:共|完成|背完|做了|用了)?\d+(?:个|组|次|页|分钟|公里)$/.test(part))) return null
    if((match[2] || rest.some(part=>clockOnly.test(part))) && !clocks.length) return null
    const habit=matchArchiveHabit(match[3],habits)
    if(!habit || compact(habit.title)!==compact(match[3])) return null
    return {module,fields:{habit_name:habit.title,note:rest.filter(part=>!clockOnly.test(part)).join('\n')||null}}
  }
  if(module==='wanxiang_sport') {
    const sport=first.match(/^(?:今天|昨天|前天)?(跑步|跑了|慢跑|骑行|游泳)(?:了)?\s*\d+(?:\.\d+)?\s*(?:公里|千米|米|km)$/i)
    if(sport && rest.length<=1 && rest.every(part=>/^(?:用时|耗时)?\s*\d+\s*分钟$/.test(part))) {
      return {module,fields:{project:sport[1]==='跑了'?'跑步':sport[1]}}
    }
  }
  return null
}

export function validateArchiveResult(raw,sourceText,{now=new Date(),habits=[],contacts=[]}={}) {
  const source=String(sourceText??'').trim()
  const normalized=source.normalize('NFKC')
  const today=localDate(now)
  const warnings=[]
  const warn=(field,message)=>{if(!warnings.some(issue=>issue.field===field&&issue.message===message)) warnings.push({field,message})}
  const data=extractJson(raw)
  const module=classifyArchive(normalized)
  const predicted=Object.hasOwn(archiveModuleNames,data?.module)?archiveModuleNames[data.module]:data?.module
  const flat = predicted===module ? data : null
  const targets={wanxiang_reading:'book_title',wanxiang_movie:'movie_title',wanxiang_sport:'project',
    habit_checkin:'habit_name',wanxiang_travel:'destination'}
  const {required,fields:keys}=archiveSchemas[module]
  const incoming={...flat?.fields}
  if(flat) {
    const name=targets[module]
    if(name && !incoming[name]) incoming[name]=flat.title||flat.target
    for(const [field,value] of Object.entries({title:flat.title,plan_date:flat.date,record_date:flat.date,
      check_date:flat.date,check_time:flat.time,record_time:flat.time,remind_time:flat.remind_time,location:flat.location,
      note:flat.note,prep_items:flat.items,people:flat.target?[flat.target]:null})) incoming[field]??=value
  }
  const fields=Object.fromEntries(keys.map(key=>[key,null]))
  const included=value=>{
    const text=keeper(value)
    if(!text) return null
    const phrase=compact(text).replace(/有点|有些/g,'')
    return phrase&&compact(normalized).replace(/有点|有些/g,'').includes(phrase)?text:null
  }
  const clauses=archiveClauses(normalized)
  const primary=clauses.filter(part=>classifyArchive(part)===module)
  const hasCompetingEvent=clauses.some(part=>![module,'wanxiang_essay'].includes(classifyArchive(part)))
  const timingSource=hasCompetingEvent&&primary.length?primary.join('，'):normalized
  const evidence=evidenceDates(timingSource,today)
  const clocks=timeStrings(timingSource)
  const rangeTimes=Array.from(timingSource.matchAll(/(?:提醒我|提醒|叫我|通知我|记得|别忘了?)/g))
  const nearbyClocks=rangeTimes.length===1
    ? timeStrings(timingSource.slice(Math.max(0,rangeTimes[0].index-14),rangeTimes[0].index+22)):[]
  const reminderCandidate=clocks.length===1?clocks[0]:nearbyClocks.length===1?nearbyClocks[0]:null
  const supportedCategories=moduleCategories[module]??{}
  const category=Object.entries(supportedCategories).find(([key,pattern])=>key===data?.sub_category&&pattern.test(normalized))?.[0]??null

  for(const key of keys) {
    const candidate=incoming[key]
    if(['plan_date','record_date','check_date','return_date'].includes(key)) {
      const proposed=keeper(candidate)
      const returnClause = part=>/返程|回来|回家|返回/.test(part)
      const anchored=key==='return_date'?clauses.filter(returnClause).join('，'):
        module==='wanxiang_travel'&&key==='record_date'?clauses.filter(part=>!returnClause(part)).join('，'):null
      const dates=anchored==null?evidence:evidenceDates(anchored,today)
      const writtenDate=/(?:\d{1,4}[-/.]\d{1,2}|[零〇一二三四五六七八九十\d]{1,2}\s*月\s*[零〇一二三四五六七八九十\d])/.test(timingSource)
      fields[key]=/农历|阴历/.test(normalized)?null:dates.includes(proposed)?proposed:dates.length===1?dates[0]:
        key==='check_date'&&!dates.length&&!writtenDate?today:null
    } else if(key==='remind_time') {
      fields[key]=reminderCandidate
      if(!fields[key]&&fields.plan_date) warn(key,'未写具体时刻，按已有摘要设置提醒。')
      if(candidate&&(!timePattern.test(candidate)||!clocks.includes(candidate))) warn(key,'模型返回的提醒时间缺少原文依据，请核对。')
    } else if(key==='check_time'||key==='record_time') {
      const proposed=typeof candidate==='string'?candidate.match(/(?:^|T)(\d{2}:\d{2})(?:$|:|[+-])/)?.[1]:null
      const checkinClocks=reminderIntent.test(normalized)&&reminderCandidate?clocks.filter(clock=>clock!==reminderCandidate):clocks
      fields[key]=proposed&&checkinClocks.includes(proposed)?proposed:checkinClocks.length===1?checkinClocks[0]:null
    } else if(key==='content') {
      fields[key]=included(candidate)||source
    } else if(key==='people'||key==='prep_items'||key==='tags') {
      if(Array.isArray(candidate)) {
        fields[key]=[...new Set(candidate.map(included).filter(Boolean))]
        if(fields[key].length<candidate.length) warn(key,'已移除无法在原文核实的条目。')
      }
    } else if(key==='expenses') {
      if(Array.isArray(candidate)) {
        fields[key]=candidate.flatMap(row=>{
          const item=included(row?.item)
          const amount=row?.amount==null?NaN:Number(row.amount)
          const units=String(row?.currency??'').trim().toUpperCase()
          const currency={元:'CNY',人民币:'CNY',块:'CNY',RMB:'CNY',美元:'USD',欧元:'EUR',日元:'JPY'}[units]||units||'CNY'
          const foreignCurrency={USD:/美元|USD/,EUR:/欧元|EUR/,JPY:/日元|JPY/}
          const linked=item&&normalized.split(/[。；;！!？，,／\n]/).some(part=>compact(part).includes(compact(item)) &&
            (currency==='CNY' ? !Object.values(foreignCurrency).some(unit=>unit.test(part)) :
              Object.hasOwn(foreignCurrency,currency)&&foreignCurrency[currency].test(part)) &&
            (numericCandidates(part,'expense').includes(amount) ||
              [...part.matchAll(/([\d.]+)\s*(?:元|块|人民币|美元|欧元|日元)/g)].some(match=>Number(match[1])===amount)))
          if(!linked) {
            warn(key,'有花费明细无法在原文核实，请人工确认。')
            return []
          }
          return [{item,amount,currency}]
        })
      }
    } else if(['rating','duration_min','distance_km','budget','expense','repetitions'].includes(key)) {
      const amount=modelNumber(candidate,key)
      const values=[...new Set(numericCandidates(normalized,key))].filter(value=>key!=='rating'||value>=1&&value<=5)
      if(Number.isFinite(amount)&&amount>=0&&values.some(found=>Math.abs(found-amount)<.0001)) fields[key]=amount
      else if(candidate!=null) warn(key,'数值或单位无法在原文核实，请人工确认。')
      else if(values.length===1) fields[key]=values[0]
    } else if(Object.hasOwn(enumEvidence,key)) {
      const options=enumEvidence[key]
      fields[key]=typeof candidate==='string'&&Object.hasOwn(options,candidate)&&options[candidate].test(normalized)?candidate:Object.entries(options).find(([,test])=>test.test(normalized))?.[0]??null
    } else if(key==='sport_type'||key==='category') {
      fields[key]=typeof candidate==='string'&&Object.hasOwn(supportedCategories,candidate)&&supportedCategories[candidate].test(normalized)?candidate:category??
        Object.entries(supportedCategories).find(([,check])=>check.test(normalized))?.[0]??null
    } else {
      fields[key]=included(candidate)
      if(candidate!=null&&!fields[key]) warn(key,'找不到原文依据，请人工确认。')
    }
  }

  if(module==='task'&&!fields.title) {
    const first=primary[0]??clauses[0]??''
    const summary=first.replace(/^(?:嗯[、 ]*|呃[、 ]*|那个[、 ]*|请\s*)+/,'')
      .replace(/^.*?(?:提醒我|记得|别忘了?|待办[:：]?)/,'').trim()||null
    fields.title=/^(任务|事情|要做|安排)$/.test(summary??'')?null:summary
  }
  if(module==='habit_checkin'&&(!fields.habit_name||/^打卡$/.test(fields.habit_name))) {
    fields.habit_name=habits.find(habit=>habit.title&&compact(normalized).includes(compact(habit.title)))?.title ??
      (/背.{0,12}单词/.test(normalized)?'背单词':normalized.match(/(?:阅读|早起|刷题|跑步|锻炼)(?=打卡|[，。；]|$)/)?.[0]??null)
  }
  const quoted=normalized.match(/《([^》]+)》/)?.[1]
  if(module==='wanxiang_reading') {
    if(quoted) fields.book_title=quoted
    const author=normalized.match(/(?:读完|读了|正在读|阅读)([\p{Script=Han}·]{2,12})的《/u)?.[1]
    if(author && !/推荐|送给|借给|买|介绍|送我|朋友|同学|老师|收藏|借来|书店|图书馆/.test(author)) fields.author??=author
    const explicitExcerpt=source.match(/(?:摘录|原文)\s*[:：]\s*(.+?)(?=[，,]\s*(?:评分|打\s*[\d一二三四五]|作者|感想)|[。；;\n]|$)/)?.[1]
    if(explicitExcerpt) fields.excerpt=explicitExcerpt.trim()
  }
  if(module==='wanxiang_movie') {
    if(quoted) fields.movie_title=quoted
    fields.mood??=clauses.find(part=>/^(?:很|太|有点|觉得|感到)(?:震撼|感动|好看|无聊|失望|紧张|压抑|治愈|喜欢|难过)/.test(part))??null
  }
  if(module==='wanxiang_sport') {
    if(!fields.project||/^[\d.]+\s*(?:公里|千米|米|分钟|分|次)$/.test(fields.project)) {
      fields.project=normalized.match(/跑步|跑了|俯卧撑|站桩|健身|骑行|骑车|打球|游泳|跳绳|慢跑|负重|拉伸|锻炼/)?.[0].replace('跑了','跑步')??null
    }
    fields.body_feeling??=clauses.find(part=>/(?:膝盖|小腿|肌肉|肩背|身体|感觉).*(?:酸|累|疼|痛|舒适|轻松)/.test(part))??null
  }
  if(module==='wanxiang_travel') {
    for(const clause of clauses) {
      const match=clause.match(directTravelExpense)
      if(!match) continue
      const item=match[1]
      const amount=numberText(match[2])
      const currency=travelExpenseUnits[match[3]]
      if(!Number.isFinite(amount) || fields.expenses?.some(row=>
        row.amount===amount&&row.currency===currency&&row.item.includes(item))) continue
      fields.expenses??=[]
      fields.expenses.push({item,amount,currency})
    }
    const departure=clauses.find(part=>/出发|出游|旅行|到达|去/.test(part)&&!/返程|返回/.test(part))
    if(!fields.record_date&&departure) fields.record_date=evidenceDates(departure,today)[0]??null
    const place=departure?.match(/(?:去|到|抵达)([\p{Script=Han}]{2,12}?)(?:旅游|旅行|出差|度假|玩|找|$)/u)?.[1]
    if(place && (!fields.destination || fields.destination.startsWith(place))) fields.destination=place
    fields.hotel??=clauses.find(part=>!directTravelExpense.test(part) &&
      /^(?:住宿|入住|住在|住)\s*[^多久得了过]/.test(part))?.replace(/^(?:住宿|入住|住在|住)\s*[:：]?\s*/,'')??null
    if(!fields.prep_items?.length) {
      const packing=clauses.map(part=>part.match(/^(?:带上?|携带|行李清单)[:：]?\s*(?!来|着)(.+)$/)?.[1]).find(Boolean)
      if(packing) fields.prep_items=packing.split(/[、]|以及|还有|和/).map(item=>item.trim()).filter(Boolean)
    }
    const returnText=clauses.find(part=>/(?<![上下本这])(?:周|星期)[一二三四五六日天].*(?:返程|回来|返回|回家)/.test(part))
    if(returnText&&fields.record_date&&fields.return_date&&fields.return_date<fields.record_date) {
      const inDepartureWeek=evidenceDates(returnText,fields.record_date)[0]
      if(inDepartureWeek) fields.return_date=inDepartureWeek>=fields.record_date?inDepartureWeek:localDate(shiftDays(parseDate(inDepartureWeek),7))
    }
  }
  if(module==='wanxiang_social') {
    const company=normalized.match(/(?:和|跟|与)(?:(好朋友|朋友|家人|同学|同事)\s*)?([\p{Script=Han}·、]{1,18}?)(?=一起|在|吃|见|聊|约|聚餐|碰面)/u)
    if(company) {
      fields.relation??=company[1]??null
      const names=company[2].split('、').filter(Boolean)
      if(!fields.people?.length || fields.people.length===1&&fields.people[0]===company[0].slice(1) ||
        names.length>1&&fields.people.every(name=>names.includes(name))) fields.people=names
    }
    fields.meal_type??=normalized.match(/吃(?:了)?([^，,。；;\n]{1,20}?)(?=花了|花费|付了)/)?.[1]??null
  }
  if(Object.hasOwn(fields,'note')) {
    const supplemental=secondaryArchiveNotes(normalized,module)
    const vagueTime=clauses.filter(part=>daypart.test(part)&&!timeStrings(part).length||/周末|假期/.test(part))
    const extra=[...supplemental,...vagueTime].filter(part=>{
      if(fields.note?.includes(part)) return false
      return !fields.check_time || !clockOnly.test(part) || !timeStrings(part).includes(fields.check_time)
    })
    fields.note=[...new Set([fields.note,...extra].filter(Boolean))].join('\n')||null
  }

  if(!keys.includes('remind_time')&&(incoming.remind_time!=null||reminderIntent.test(normalized))) warn('remind_time','该模块不支持提醒时间。')
  if(module==='task'&&fields.plan_date===today&&fields.remind_time&&fields.remind_time<timeFormat.format(now)) {
    warn('remind_time','提醒时间已过，是否仍要保存？')
  }
  if(evidence.length>1&&module!=='wanxiang_travel') warn('module','原文中包含多项安排，可确认后另记其余事项。')
  const hardErrors=required.filter(key=>!fields[key]||Array.isArray(fields[key])&&!fields[key].length)
  for(const key of hardErrors) {
    if(!warnings.some(issue=>issue.field===key)) warn(key,'原文未能确定，请补充此字段。')
  }
  const habit=module==='habit_checkin'&&fields.habit_name?matchArchiveHabit(fields.habit_name,habits):null
  if(module==='habit_checkin'&&fields.habit_name&&!habit) {
    warn('habit_name','未找到该习惯，请先创建习惯，或改为随笔／待办。')
    hardErrors.push('habit_name')
  }
  const matchedContacts=module==='wanxiang_social'?(fields.people??[]).map(name=>matchArchiveContact(name,contacts)):[]
  if(matchedContacts.some(row=>!row)) warn('people','部分联系人不存在，确认后仅写入姓名，系统不会创建联系人。')
  const confidence=module==='wanxiang_essay'?'low':'high'
  if(confidence==='low') warn('module','识别置信度较低，请核对归档内容。')
  return {module,sub_category:category,confidence,confidence_warn:confidence==='low',
    planned:/想(?:看|去|读|跑|做)|打算|计划|准备/.test(normalized),fields,source_summary:Array.from(source).slice(0,100).join(''),
    warnings,hardErrors:[...new Set(hardErrors)],habit,contacts:matchedContacts.filter(Boolean).map(row=>row.id)}
}

export function matchArchiveHabit(name, habits) {
  const proposed=compact(name)
  const available=habits.filter(row=>row.title&&!row.is_archived)
  const exact=available.filter(row=>compact(row.title)===proposed)
  if(exact.length) return exact.length===1?exact[0]:null
  const related=available.filter(row=>{
    const title=compact(row.title)
    return Math.min(title.length,proposed.length)>=4 && Math.abs(title.length-proposed.length)<=2 &&
      (proposed.includes(title)||title.includes(proposed))
  })
  return related.length===1?related[0]:null
}

export function matchArchiveContact(name, contacts) {
  const matching=contacts.filter(row=>row.id && [row.name,row.nickname].some(label=>label&&compact(label)===compact(name)))
  return new Set(matching.map(row=>row.id)).size===1?matching[0]:null
}
