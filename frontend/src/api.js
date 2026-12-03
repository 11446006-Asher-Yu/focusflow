// 呼叫後端 API 的共用函式：一律回傳 { ok, status, data }，網路錯誤時 status = 0
const TOKEN_KEY = 'ff_token'

export const tokenStore = {
  get: () => { try { return localStorage.getItem(TOKEN_KEY) } catch { return null } },
  set: (t) => { try { localStorage.setItem(TOKEN_KEY, t) } catch { /* 無法儲存時僅本次有效 */ } },
  clear: () => { try { localStorage.removeItem(TOKEN_KEY) } catch { /* 忽略 */ } },
}

export async function api(path, { method = 'GET', body, token } = {}) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const t = token ?? tokenStore.get()
  if (t) headers.Authorization = `Bearer ${t}`
  try {
    const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    let data = null
    try { data = await res.json() } catch { /* 非 JSON 回應 */ }
    return { ok: res.ok, status: res.status, data }
  } catch {
    return { ok: false, status: 0, data: null }
  }
}

// 把後端錯誤轉成給使用者看的一句話
export function errorMessage(res) {
  if (res.status === 0) return '無法連線到伺服器，請稍後再試'
  const d = res.data?.detail
  if (d && typeof d === 'object' && !Array.isArray(d) && d.message) return d.message
  if (Array.isArray(d)) {
    const field = d[0]?.loc?.at(-1)
    if (field === 'email') return 'Email 格式不正確'
    if (field === 'password') return '密碼長度須為 8 個字元以上'
    if (field === 'name') return '請輸入姓名'
    return '輸入資料格式不正確'
  }
  if (res.status >= 500) return '伺服器發生錯誤，請稍後再試'
  return `發生錯誤（HTTP ${res.status}）`
}
