export const recordMetadata = {
  book: [
    { key:'subtitle', label:'副标题', limit:200, wide:true },
    { key:'published_date', label:'出版日期', limit:40 }, { key:'binding', label:'装帧', limit:60 },
    { key:'summary', label:'简介', type:'textarea', limit:6000, wide:true },
    { key:'isbn', label:'ISBN', limit:20 }, { key:'total_pages', label:'总页数', type:'number', min:1, max:100000 },
    { key:'reread_count', label:'重读第几遍', type:'number', min:1, max:999 }, { key:'book_url', label:'书籍链接', type:'url', limit:500, wide:true },
    { key:'quote_page', label:'摘录页码', limit:30 }, { key:'quote', label:'书摘', type:'textarea', limit:3000, wide:true },
  ],
  movie: [
    { key:'original_title', label:'原名', limit:300, wide:true },
    { key:'seasons', label:'季数', type:'number', min:1, max:1000 },
    { key:'episodes', label:'集数', type:'number', min:1, max:100000 },
    { key:'summary', label:'简介', type:'textarea', limit:6000, wide:true },
    { key:'film_year', label:'上映年份', type:'number', min:1888, max:2200 }, { key:'genres', label:'影片类型', limit:120 },
    { key:'country', label:'国家或地区', limit:100 }, { key:'film_minutes', label:'片长（分）', type:'number', min:1, max:1440 },
    { key:'rewatch_count', label:'观看次数', type:'number', min:1, max:999 }, { key:'watch_method', label:'观看方式', options:['影院','家里','流媒体'] },
  ],
  exercise: [
    { key:'start_time', label:'开始时间', type:'time' }, { key:'end_time', label:'结束时间', type:'time' },
    { key:'heart_rate', label:'平均心率（次／分）', type:'number', min:1, max:300 }, { key:'intensity', label:'强度', options:['轻松','适中','吃力'] },
    { key:'weather', label:'天气', options:['晴','多云','阴','雨','雪','风'] }, { key:'route_name', label:'路线名称', limit:120 },
    { key:'equipment', label:'装备', limit:200, wide:true },
  ],
  trip: [
    { key:'region', label:'省市', limit:80 }, { key:'transport', label:'交通方式', options:['步行','自驾','高铁','飞机','公共交通','其他'] },
    { key:'hotel_name', label:'住宿', limit:120 }, { key:'recommendation', label:'推荐指数（1–5）', type:'number', min:1, max:5 },
    { key:'latitude', label:'纬度', type:'number', min:-90, max:90, step:'any' },
    { key:'longitude', label:'经度', type:'number', min:-180, max:180, step:'any' },
  ],
}

export function metadataDraft(kind, payload = {}) {
  return Object.fromEntries(recordMetadata[kind].map(({key}) => [key,Array.isArray(payload[key]) ? payload[key].join('、') : payload[key] ?? '']))
}

export function cleanMetadata(kind, fields) {
  return Object.fromEntries(recordMetadata[kind].map(({key,type,min,max,step,limit,options}) => {
    const text = String(fields[key] ?? '').trim()
    if (!text) return [key,null]
    if (options) return [key,options.includes(text) ? text : null]
    if (type === 'number') {
      const number = Number(text)
      if (!Number.isFinite(number) || number < min || number > max || !step && !Number.isInteger(number)) throw new Error('请检查补充信息中的数字范围。')
      return [key,number]
    }
    if (type === 'url') {
      if (text.length > limit || !/^https?:\/\//i.test(text)) throw new Error('请输入以 http:// 或 https:// 开头的书籍链接。')
      try { return [key,new URL(text).href] } catch { throw new Error('书籍链接格式有误。') }
    }
    return [key,limit ? text.slice(0,limit) : text]
  }))
}

export function exerciseMinutes(start, end) {
  if (![start,end].every(value => /^([01]\d|2[0-3]):[0-5]\d$/.test(value ?? ''))) return null
  const minute = value => Number(value.slice(0,2))*60 + Number(value.slice(3))
  return (minute(end)-minute(start)+1440)%1440 || null
}
