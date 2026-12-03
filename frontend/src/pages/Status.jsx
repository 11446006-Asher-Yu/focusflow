import { useEffect, useState } from 'react'
import { api } from '../api.js'
import { useAuth } from '../auth.jsx'

export function Loading() {
  return <main className="center"><p className="muted">確認登入狀態中…</p></main>
}

export function Unavailable() {
  const { retry, signOut } = useAuth()
  return (
    <main className="center">
      <div className="card">
        <h2>暫時無法連線到伺服器</h2>
        <p className="muted">你的登入狀態仍保留，連線恢復後按重試即可。</p>
        <div className="row">
          <button onClick={retry}>重試</button>
          <button className="ghost" onClick={signOut}>改用其他帳號</button>
        </div>
      </div>
    </main>
  )
}

// 頁尾的系統狀態（後端／資料庫）
export function HealthBadge() {
  const [text, setText] = useState('檢查系統狀態中…')
  useEffect(() => {
    api('/api/health').then((r) => {
      if (r.status === 0) setText('後端：無法連線')
      else if (r.data) setText(`後端：${r.data.status}／資料庫：${r.data.database}`)
      else setText(`後端：HTTP ${r.status}`)
    })
  }, [])
  return <p className="health">{text}</p>
}
