export const archiveModuleNames = {
  todo:'task', checkin:'habit_checkin', travel:'wanxiang_travel', book:'wanxiang_reading',
  sport:'wanxiang_sport', movie:'wanxiang_movie', social:'wanxiang_social', note:'wanxiang_essay',
}

const signals = [
  ['task', /记得|别忘了?|提醒我|要做|去办|安排|需要|待办|任务|事情|打算去做|(?:明天|后天)(?:.{0,10}?)?(?:买|交|办|取|寄|复习|开会|联系|提交|还书|见(?:客户|医生|老师))/],
  ['habit_checkin', /打卡|坚持|早起|背.{0,12}单词|刷题|今天的学习|完成第.{0,8}次|习惯/],
  ['wanxiang_travel', /旅行|出游|出发|返程|车票|高铁票|机票|行李箱|酒店|民宿|门票|景区|自驾|行程|目的地|候车|候机|(?:去|到|抵达)(?!看|做|办|买|接|吃|见|找|上|取|那|这|哪|来|年|过来)[\p{Script=Han}]{2,8}?(?:玩|旅游|度假|出差|找|，|。|$)/u],
  ['wanxiang_reading', /看书|阅读|读了|读完|正在读|(?:^|想|去|要)读[^秒时分天年月日]|读.{0,2}《|小说|书籍|书单|读后感|读书笔记|作者|章节|第.{0,6}章|摘录/],
  ['wanxiang_sport', /跑步|跑了|俯卧撑|站桩|健身|骑行|骑车|打球|游泳|跳绳|慢跑|负重|拉伸|锻炼/],
  ['wanxiang_movie', /电影|剧集|番剧|动画|纪录片|看完|观影|观后感|影片|电视剧|看了?《/],
  ['wanxiang_social', /聚餐|约饭|见面|碰面|朋友|家人|同学|同事|生日|聚会|拜访|请客|(?:和|与|跟).{1,16}(?:吃|见|聊|约)/],
]

const excludedTaskEvents = /打卡|想看|生日(?!蛋糕|礼物)|纪念日(?!礼物)|重要日|高考|中考|(?:计划|打算|准备)旅行|旅行计划/
const matches = ([kind,pattern], source) => pattern.test(source) && (kind!=='task'||!excludedTaskEvents.test(source))
export const archiveClauses = source => source.split(/[，,。；;！!？?\n]+/).map(part=>part.trim()).filter(Boolean)

export function classifyArchive(source) {
  const parts=archiveClauses(source)
  const first=parts[0]??''
  if (/^(?:今天|昨晚|刚刚)?\s*(?:读完|读了|正在读|阅读|读书笔记)/.test(first)&&/《[^》]+》/.test(first)) {
    return 'wanxiang_reading'
  }
  const genericReminder = /^(?:请|记得|别忘了?|记着|到时候|届时|提醒|通知|叫|我|一下|一声)+$/
  return signals.find(signal=>parts.some(part=>matches(signal,part) &&
    !(signal[0]==='task'&&genericReminder.test(part)&&excludedTaskEvents.test(source))))?.[0]??'wanxiang_essay'
}

export function secondaryArchiveNotes(source, module) {
  const parts=archiveClauses(source)
  const competing=signals.some(([kind,pattern])=>kind!==module&&pattern.test(source))
  if (parts.length===1 && competing && classifyArchive(parts[0])===module) return [parts[0]]
  return parts.filter(part=>classifyArchive(part)!==module)
}
