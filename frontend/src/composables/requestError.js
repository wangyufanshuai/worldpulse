// Keep transport details out of the UI while distinguishing recoverable failures.
export function requestErrorMessage(error, fallback = '请求未完成，请稍后重试。') {
  const status = error?.response?.status
  if (status === 401) return '登录状态已失效，请重新登录。'
  if (status === 403) return '当前账户无权访问此内容，请检查账户和组织。'
  if (status === 404) return '未找到此项目或运行，请返回项目列表确认。'
  if (status === 429) return '请求较多，请稍后重试。'
  if (status >= 500) return '服务暂时不可用，请稍后重试。'
  if (error?.code === 'ERR_NETWORK' || error?.code === 'ECONNABORTED' || error?.code === 'ETIMEDOUT') return '连接中断或请求超时，请检查服务后重试。'
  return fallback
}
