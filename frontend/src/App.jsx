import { useEffect, useState } from 'react'

export default function App() {
  const [health, setHealth] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    fetch('/api/health')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return res.json()
      })
      .then(setHealth)
      .catch((err) => setError(err.message))
  }, [])

  return (
    <main>
      <h1>FocusFlow</h1>
      <p>課程影片 AI 問答與時間點回溯（個人實作版）</p>
      <div className="status">
        {error && <span>後端連線失敗：{error}</span>}
        {!error && !health && <span>檢查後端狀態中…</span>}
        {health && (
          <span>
            後端：{health.status}／資料庫：{health.database}
          </span>
        )}
      </div>
    </main>
  )
}
