import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { ROLE_HOME, ROLE_HOME_LABEL, useAuth } from '../auth.jsx'
import { fmtDateTime } from '../labels.js'
import { Layout, useUnread } from './Dashboard.jsx'

const TYPE = { video_completed: '影片處理完成', announcement: '系統公告', teach_assignment: '老師出題', coins: '學分幣', peer: '交流信箱', exhibit: '展覽留言', shop: '商店新品' }
const STUDENT_TYPE = { ...TYPE, video_completed: '新影片' }

// 通知中心（手冊 FR-18、圖 6-1-15）：新到舊、游標分頁；點一則標記已讀並視需要前往相關頁面
export default function NotificationsPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const { setUnread } = useUnread()
  const [items, setItems] = useState(null)
  const [next, setNext] = useState(null)
  const [open, setOpen] = useState(null)          // 展開的公告 id
  const [error, setError] = useState('')

  const load = useCallback(async (cursor = null) => {
    const res = await api(`/api/notifications?limit=20${cursor ? `&cursor=${cursor}` : ''}`)
    if (!res.ok) { setError(errorMessage(res)); return }
    setItems((old) => (cursor ? [...(old ?? []), ...res.data.notifications] : res.data.notifications))
    setNext(res.data.next_cursor)
    setUnread(res.data.unread_count)
  }, [setUnread])

  useEffect(() => { load() }, [load])

  async function markRead(n) {
    if (n.read_at) return
    const res = await api(`/api/notifications/${n.notification_id}/read`, { method: 'POST' })
    if (!res.ok) { setError(errorMessage(res)); return }
    setItems((list) => list.map((x) => (x.notification_id === n.notification_id ? { ...x, read_at: res.data.read_at } : x)))
    setUnread(res.data.unread_count)
  }

  async function readAll() {
    const res = await api('/api/notifications/read-all', { method: 'POST' })
    if (!res.ok) { setError(errorMessage(res)); return }
    const now = new Date().toISOString()
    setItems((list) => list.map((x) => ({ ...x, read_at: x.read_at ?? now })))
    setUnread(0)
  }

  async function click(n) {
    await markRead(n)
    if (n.type === 'video_completed' && user.role === 'student' && n.video_id) {
      navigate(`/videos/${n.video_id}${n.course_id ? `?course=${n.course_id}` : ''}`)   // 學生：直接開影片
    } else if (n.type === 'video_completed' && n.course_id && user.role !== 'student') {
      navigate(`/teacher/courses/${n.course_id}/videos`)   // 教師：到影片分頁看處理結果
    } else if (n.type === 'shop') {
      navigate('/shop')   // 商店上架新商品：到商店
    } else if (n.type === 'exhibit') {
      navigate('/studio')   // 作品有新留言：到自己的工作室（作品清單）
    } else if (n.type === 'teach_assignment' && n.course_id) {
      navigate(`/courses/${n.course_id}/teach`)   // 學生：到教 AI 學弟頁，最上面就是老師出的題目
    } else {
      setOpen(open === n.notification_id ? null : n.notification_id)
    }
  }

  // 刪除（標記刪除）：單則、或一次清除所有已讀
  async function remove(n) {
    const res = await api(`/api/notifications/${n.notification_id}`, { method: 'DELETE' })
    if (!res.ok) { setError(errorMessage(res)); return }
    setItems((list) => list.filter((x) => x.notification_id !== n.notification_id))
    setUnread(res.data.unread_count)
    if (open === n.notification_id) setOpen(null)
  }

  async function clearRead() {
    const res = await api('/api/notifications/clear-read', { method: 'POST' })
    if (!res.ok) { setError(errorMessage(res)); return }
    setItems((list) => list.filter((x) => !x.read_at))
    setUnread(res.data.unread_count)
    load()          // 補回被清掉後空出來的位置
  }

  const hasUnread = items?.some((n) => !n.read_at)
  const hasRead = items?.some((n) => n.read_at)

  return (
    <Layout>
      <p className="small"><Link to={ROLE_HOME[user.role]}>← {ROLE_HOME_LABEL[user.role]}</Link></p>
      <div className="heading-row">
        <h2>通知</h2>
        <span className="spacer" />
        {hasUnread && <button className="ghost" onClick={readAll}>全部標為已讀</button>}
        {hasRead && <button className="ghost" onClick={clearRead}>清除已讀通知</button>}
      </div>
      {error && <p className="error">{error}</p>}
      {items === null && !error && <p className="muted">載入中…</p>}
      {items?.length === 0 && <p className="muted">目前沒有通知。</p>}
      {items?.length > 0 && (
        <ul className="notif-list">
          {items.map((n) => (
            <li key={n.notification_id} className={n.read_at ? 'read' : 'unread'}>
              <button className="notif" onClick={() => click(n)} aria-expanded={open === n.notification_id}>
                <span className="notif-head">
                  {!n.read_at && <span className="dot" aria-label="未讀" />}
                  <span className="tag">{(user.role === 'student' ? STUDENT_TYPE : TYPE)[n.type] ?? n.type}</span>
                  <strong>{n.title}</strong>
                  <span className="spacer" />
                  <span className="muted small-inline">{fmtDateTime(n.created_at)}</span>
                </span>
                {(open === n.notification_id || n.type !== 'announcement') && <span className="notif-body">{n.content}</span>}
              </button>
              <button type="button" className="notif-delete" onClick={() => remove(n)} aria-label={`刪除通知：${n.title}`} title="刪除通知">刪除</button>
            </li>
          ))}
        </ul>
      )}
      {next && <button className="ghost" onClick={() => load(next)}>載入更多</button>}
    </Layout>
  )
}
