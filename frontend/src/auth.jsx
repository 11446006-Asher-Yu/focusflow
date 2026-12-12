// 登入狀態（對照手冊圖 7-4-1 登入 Session 狀態機）
//   anonymous     沒有 token
//   initializing  有 token，正在呼叫 /api/auth/me 驗證
//   authenticated 驗證成功
//   unavailable   網路錯誤或 5xx：保留 token，讓使用者重試，不把仍有效的登入清掉
// 401／403 代表 token 失效：清除 token 回到 anonymous
import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { api, tokenStore } from './api.js'

const AuthContext = createContext(null)

export const ROLE_HOME = { student: '/student', teacher: '/teacher', admin: '/admin' }
export const ROLE_LANDING = { student: '/campus', teacher: '/campus', admin: '/admin' }
export const ROLE_LABEL = { student: '學生', teacher: '教師', admin: '管理員' }
export const ROLE_HOME_LABEL = { student: '我的課程', teacher: '我的課程', admin: '管理後台' }

export function AuthProvider({ children }) {
  const [state, setState] = useState(() => (tokenStore.get() ? 'initializing' : 'anonymous'))
  const [user, setUser] = useState(null)

  const verify = useCallback(async () => {
    if (!tokenStore.get()) { setState('anonymous'); return }
    setState('initializing')
    const res = await api('/api/auth/me')
    if (res.ok && res.data?.user?.role) {
      setUser(res.data.user)
      setState('authenticated')
    } else if (res.status === 401 || res.status === 403) {
      tokenStore.clear()
      setUser(null)
      setState('anonymous')
    } else {
      setState('unavailable')
    }
  }, [])

  useEffect(() => { verify() }, [verify])

  const signIn = useCallback((token, u) => {
    tokenStore.set(token)
    setUser(u)
    setState('authenticated')
  }, [])

  const signOut = useCallback(() => {
    tokenStore.clear()
    setUser(null)
    setState('anonymous')
  }, [])

  const updateUser = useCallback((u) => setUser(u), [])

  return (
    <AuthContext.Provider value={{ state, user, signIn, signOut, updateUser, retry: verify }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
