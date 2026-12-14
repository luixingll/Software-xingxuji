export async function requestWithTimeout(request, milliseconds = 8000) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), milliseconds)
  try {
    return await Promise.race([request(controller.signal), new Promise((_, reject) => {
      const timedOut = () => reject(Object.assign(new Error('请求超时'), { code:'TIMEOUT' }))
      if (controller.signal.aborted) timedOut()
      else controller.signal.addEventListener('abort',timedOut,{ once:true })
    })])
  } finally { clearTimeout(timeout) }
}

export function cloudErrorCategory(error) {
  if (['NETWORK','AUTH','SERVER','BIZ'].includes(error?.code)) return error.code
  const status = Number(error?.status ?? error?.context?.status)
  if (status === 401 || status === 403 || ['42501','PGRST301','PGRST303'].includes(error?.code)
    || /登录.*(失效|云端|云同步)|sign in required|jwt expired/i.test(error?.message ?? '')) return 'AUTH'
  if (status >= 500) return 'SERVER'
  if (error?.code === 'TIMEOUT' || ['AbortError','FunctionsFetchError'].includes(error?.name)
    || /failed to (?:fetch|send a request)|network|timeout|超时|离线/i.test(error?.message ?? '')) return 'NETWORK'
  return 'BIZ'
}

// Only retry idempotent reads. A new builder is needed after the first signal aborts.
export async function retryCloudRead(read, current, wait = ms => new Promise(resolve=>setTimeout(resolve,ms))) {
  for (const delay of [0,500,1500]) {
    if (delay) await wait(delay)
    if (!current()) throw new Error('档案或登录账号已切换。')
    try {
      return await requestWithTimeout(read)
    } catch (e) {
      if (!['NETWORK','SERVER'].includes(cloudErrorCategory(e)) || delay===1500) throw e
    }
  }
}

export function cloudSyncMessage(error) {
  const category = cloudErrorCategory(error)
  if (category === 'AUTH') return '登录状态已失效，请重新登录后再同步'
  if (category === 'NETWORK') return '网络异常，暂时无法连接云端，本地数据不受影响'
  if (category === 'SERVER') return '云端服务暂时不可用，本地数据不受影响'
  return '资料同步失败，本地内容不受影响'
}
