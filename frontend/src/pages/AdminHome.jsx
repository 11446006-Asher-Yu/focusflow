import { useCallback, useEffect, useState } from 'react'
import { Navigate, NavLink, useParams, useSearchParams } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { AnnouncementPanel, FeedbackPanel, OverviewPanel, UsersPanel } from './AdminPanels.jsx'
import { AdminCoinsPanel } from './CoinsManage.jsx'
import AdminComments from './AdminComments.jsx'

const RESULT = {
  connected: { ok: true, text: 'YouTube 頻道已連線。' },
  denied: { ok: false, text: '你在 Google 授權頁取消了授權。' },
  no_channel: { ok: false, text: '這個 Google 帳號沒有 YouTube 頻道，請先建立頻道，或改用有頻道的帳號。' },
  failed: { ok: false, text: 'Google 授權失敗，請再試一次。' },
  invalid_state: { ok: false, text: '授權連結已過期或無效，請重新按「連線 YouTube」。' },
}

const UPLOAD_STATUS = { pending: '等待', uploading: '上傳中', uploaded: '已上傳', failed: '失敗' }

// 管理員後台（手冊 UC-09）：功能多，依分頁切換；網址 /admin/<分頁> 可直接分享或重新整理
const TABS = [
  { key: 'overview', label: '全站概況', Panel: OverviewPanel },
  { key: 'feedback', label: '問題回報', Panel: FeedbackPanel },
  { key: 'announcement', label: '系統公告', Panel: AnnouncementPanel },
  { key: 'users', label: '使用者', Panel: UsersPanel },
  { key: 'coins', label: '學分幣', Panel: AdminCoinsPanel },
  { key: 'comments', label: '展覽留言', Panel: AdminComments },
  { key: 'youtube', label: 'YouTube', Panel: () => <YouTubePanel /> },
]

export default function AdminHome() {
  const { tab = 'overview' } = useParams()
  const current = TABS.find((t) => t.key === tab)
  if (!current) return <Navigate to="/admin" replace />
  const { Panel } = current
  return (
    <>
      <h2>管理後台</h2>
      <nav className="course-tabs" role="tablist" aria-label="管理後台">
        {TABS.map((t) => (
          <NavLink key={t.key} to={t.key === 'overview' ? '/admin' : `/admin/${t.key}`} end role="tab"
                   aria-selected={tab === t.key} className={tab === t.key ? 'on' : ''}>{t.label}</NavLink>
        ))}
      </nav>
      <div className="tab-body" key={tab}><Panel /></div>
    </>
  )
}

const DELETION_STATUS = { pending: '等待中', deleting: '刪除中', deleted: '已刪除', failed: '失敗' }

// YouTube 頻道連線（手冊：由系統代為上傳到專題頻道，教師與學生不需要 YouTube 帳密）
function YouTubePanel() {
  const [params, setParams] = useSearchParams()
  const result = RESULT[params.get('result')]
  const [yt, setYt] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const res = await api('/api/admin/youtube')
    if (res.ok) setYt(res.data)
    else setError(errorMessage(res))
  }, [])

  useEffect(() => { load() }, [load])

  async function connect() {
    setBusy(true)
    setError('')
    const res = await api('/api/admin/youtube/connect', { method: 'POST' })
    if (res.ok) window.location.assign(res.data.url)       // 前往 Google 授權頁，完成後會導回 /admin/youtube
    else { setBusy(false); setError(errorMessage(res)) }
  }

  async function retryDeletions() {
    const res = await api('/api/admin/youtube/deletions/retry', { method: 'POST' })
    if (res.ok) load()
    else setError(errorMessage(res))
  }

  async function disconnect() {
    if (!window.confirm('確定要中斷 YouTube 連線？之後的影片不會再自動上傳，已上傳的影片不受影響。')) return
    const res = await api('/api/admin/youtube', { method: 'DELETE' })
    if (res.ok) load()
    else setError(errorMessage(res))
  }

  return (
    <>
      {result && (
        <p className={result.ok ? 'ok' : 'error'} role="status">
          {result.text}{' '}
          <button className="linkish" onClick={() => setParams({})}>關閉</button>
        </p>
      )}
      <section className="panel">
        <h3>YouTube 自動上傳</h3>
        {error && <p className="error">{error}</p>}
        {!yt && !error && <p className="muted">載入中…</p>}
        {yt && (
          <>
            <ul className="facts small">
              <li>主機設定：{yt.enabled ? '已啟用' : '未啟用（YOUTUBE_UPLOAD_ENABLED=false）'}</li>
              <li>Google OAuth 用戶端：{yt.configured ? '已設定' : '未設定（YOUTUBE_CLIENT_ID／SECRET）'}</li>
              <li>上傳隱私：{yt.privacy_status === 'unlisted' ? '不公開（知道網址的人才看得到）' : yt.privacy_status}</li>
              <li>
                頻道：{yt.connected
                  ? <><strong>{yt.connected.channel_title}</strong>（{new Date(yt.connected.connected_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })} 連線）</>
                  : '尚未連線'}
              </li>
              {yt.connected && (
                <li>授權憑證：{yt.connected.token_encrypted ? '已加密儲存' : '明文儲存（請設定 YOUTUBE_TOKEN_KEY 後執行 encrypt-youtube-token）'}</li>
              )}
              {Object.keys(yt.counts).length > 0 && (
                <li>上傳紀錄：{Object.entries(yt.counts).map(([k, n]) => `${UPLOAD_STATUS[k] ?? k} ${n}`).join('、')}</li>
              )}
              {Object.keys(yt.deletion_counts).length > 0 && (
                <li>刪除紀錄：{Object.entries(yt.deletion_counts).map(([k, n]) => `${DELETION_STATUS[k] ?? k} ${n}`).join('、')}</li>
              )}
            </ul>
            {yt.connected && !yt.can_delete && (
              <p className="error small">
                目前的授權沒有刪除影片的權限：教師刪除影片時，YouTube 上的影片不會被刪除。
                請按「重新連線」並在 Google 授權頁同意所有權限，之前沒刪掉的影片會自動再刪一次。
              </p>
            )}
            {yt.failed_deletions.length > 0 && (
              <div className="small">
                <p className="error">以下 YouTube 影片刪除失敗，網站上的影片已經刪除：</p>
                <ul className="list compact">
                  {yt.failed_deletions.map((d) => (
                    <li key={d.youtube_video_id}>
                      {d.video_title}<span className="muted">（{d.youtube_video_id}，嘗試 {d.attempt_count} 次）</span>
                      <br /><span className="muted">{d.last_error}</span>
                    </li>
                  ))}
                </ul>
                <div className="row-actions"><button className="ghost" onClick={retryDeletions}>重試刪除</button></div>
              </div>
            )}
            {yt.configured && (
              <p className="muted small">
                Google Cloud 的 OAuth 用戶端需要把這個網址加入「已授權的重新導向 URI」：
                <br /><span className="mono">{yt.redirect_uri}</span>
              </p>
            )}
            <div className="row-actions">
              <button onClick={connect} disabled={busy || !yt.configured}>
                {busy ? '前往 Google…' : yt.connected ? '重新連線（換頻道）' : '連線 YouTube'}
              </button>
              {yt.connected && <button className="ghost" onClick={disconnect}>中斷連線</button>}
            </div>
          </>
        )}
      </section>
    </>
  )
}
