import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { Layout } from './Dashboard.jsx'

// LINE 綁定頁（手冊 UC-05）：取得 10 分鐘內有效的一次性綁定碼，傳給官方帳號完成綁定
//   ?course=ID：從課程頁進來，綁定後直接選定那門課
export default function LinePage() {
  const [params] = useSearchParams()
  const courseId = params.get('course') ? Number(params.get('course')) : null
  const [binding, setBinding] = useState(null)
  const [token, setToken] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const res = await api('/api/line/binding')
    if (res.ok) setBinding(res.data)
    else setError(errorMessage(res))
  }, [])

  useEffect(() => { load() }, [load])

  async function getCode() {
    setBusy(true)
    setError('')
    const res = await api('/api/line/bind-token', { method: 'POST', body: { course_id: courseId } })
    setBusy(false)
    if (res.ok) setToken(res.data)
    else setError(errorMessage(res))
  }

  async function unbind() {
    if (!window.confirm('確定要解除 LINE 綁定？解除後要重新取得綁定碼才能在 LINE 提問。')) return
    const res = await api('/api/line/binding', { method: 'DELETE' })
    if (res.ok) { setToken(null); load() }
    else setError(errorMessage(res))
  }

  return (
    <Layout>
      <p className="small"><Link to="/student">← 我的課程</Link></p>
      <h2>LINE 綁定</h2>
      <p className="muted">綁定後可以在 LINE 上對課程影片提問，回答會附上影片時間點。提問次數與網站合併計算。</p>
      {error && <p className="error">{error}</p>}
      {!binding && !error && <p className="muted">載入中…</p>}

      {binding && (
        <section className="panel">
          <div className="heading-row">
            <h3>綁定狀態</h3>
            <span className={`badge ${binding.bound ? 'published' : 'draft'}`}>{binding.bound ? '已綁定' : '未綁定'}</span>
          </div>
          {binding.bound && (
            <p className="small">
              目前 LINE 提問課程：{binding.active_course ? <strong>{binding.active_course.title}</strong> : '尚未選擇（在 LINE 輸入「切換課程」）'}
            </p>
          )}
          {binding.add_friend_url && (
            <p className="small">
              官方帳號 <span className="mono">{binding.bot_id}</span>{' '}
              <a href={binding.add_friend_url} target="_blank" rel="noreferrer">加入好友</a>
            </p>
          )}
          <div className="row-actions">
            <button onClick={getCode} disabled={busy}>
              {busy ? '產生中…' : binding.bound ? '重新綁定（例如換手機）' : '取得綁定碼'}
            </button>
            {binding.bound && <button className="ghost" onClick={unbind}>解除綁定</button>}
          </div>
        </section>
      )}

      {token && <BindCode token={token} onExpired={() => setToken(null)} />}

      <section className="panel">
        <h3>在 LINE 上怎麼用</h3>
        <ul className="steps small">
          <li>輸入「切換課程」，點選要提問的課程</li>
          <li>直接輸入問題（200 字以內），回答附有影片連結，點開就從那個時間點播放</li>
          <li>輸入「目前課程」查看正在提問的課程，輸入「說明」看使用方式</li>
        </ul>
      </section>
    </Layout>
  )
}

function BindCode({ token, onExpired }) {
  const left = useCountdown(token.expires_at)
  useEffect(() => { if (left === 0) onExpired() }, [left, onExpired])

  return (
    <section className="panel bind-code">
      <h3>你的綁定碼</h3>
      <p className="code">{token.code}</p>
      <p className="muted small">
        {left > 0 ? `${Math.floor(left / 60)} 分 ${String(left % 60).padStart(2, '0')} 秒內有效，只能使用一次。` : '已過期'}
        {token.course && <>綁定後會直接選定「{token.course.title}」。</>}
      </p>
      {token.qr_svg ? (
        <div className="bind-ways">
          <div className="qr" aria-label="綁定 QR code" dangerouslySetInnerHTML={{ __html: token.qr_svg }} />
          <ol className="steps small">
            <li>用手機相機或 LINE 掃描左邊的 QR code（手機上可直接按下面的按鈕）</li>
            <li>LINE 會打開官方帳號並填好「{token.message}」，按送出</li>
            <li>收到「綁定成功」就完成了（沒加好友的話會先請你加入）</li>
          </ol>
        </div>
      ) : (
        <p className="small">把「<span className="mono">{token.message}</span>」傳給 FocusFlow 官方帳號。</p>
      )}
      {token.send_url && (
        <p><a className="button-link" href={token.send_url}>在 LINE 開啟並傳送</a></p>
      )}
    </section>
  )
}

function useCountdown(iso) {
  const calc = () => Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 1000))
  const [left, setLeft] = useState(calc)
  useEffect(() => {
    setLeft(calc())
    const id = setInterval(() => setLeft(calc()), 1000)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [iso])
  return left
}
