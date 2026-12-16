// 公告欄的發布與管理（028）：老師的課程公告、管理員的全站公告共用
// 公告只顯示在校園公告欄，不會變成個人通知
import { useCallback, useEffect, useState } from 'react'
import { api, errorMessage } from '../api.js'
import { fmtDateTime } from '../labels.js'

export default function AnnouncementsPanel({ listUrl, postUrl, heading, hint }) {
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)        // { ok, text }
  const [list, setList] = useState([])
  const [hasMore, setHasMore] = useState(false)      // 一次 20 則，「看更多」接著載入更舊的

  const load = useCallback(async () => {
    const res = await api(listUrl)
    if (res.ok) { setList(res.data.announcements); setHasMore(Boolean(res.data.has_more)) }
    else setMsg({ ok: false, text: errorMessage(res) })
  }, [listUrl])

  async function more() {
    const sep = listUrl.includes('?') ? '&' : '?'
    const res = await api(`${listUrl}${sep}before=${list[list.length - 1].announcement_id}`)
    if (res.ok) { setList((old) => [...old, ...res.data.announcements]); setHasMore(Boolean(res.data.has_more)) }
    else setMsg({ ok: false, text: errorMessage(res) })
  }
  useEffect(() => { load() }, [load])

  async function send(e) {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    const res = await api(postUrl, { method: 'POST', body: { title, content } })
    setBusy(false)
    if (res.ok) {
      setMsg({ ok: true, text: '已張貼到公告欄。' })
      setTitle(''); setContent(''); load()
    } else setMsg({ ok: false, text: errorMessage(res) })
  }

  async function remove(a) {
    if (!window.confirm(`確定要從公告欄撤下「${a.title}」？撤下後無法復原。`)) return
    const res = await api(`/api/announcements/${a.announcement_id}`, { method: 'DELETE' })
    if (res.ok) load()
    else setMsg({ ok: false, text: errorMessage(res) })
  }

  return (
    <section className="panel">
      <h3>{heading}</h3>
      <p className="muted small-inline">{hint}</p>
      <div className={list.length > 0 ? 'split-2 in-panel' : 'narrow-form'}>
        <form className="form" onSubmit={send}>
          <label>標題<input required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          <label>內容
            <textarea required maxLength={2000} rows={4} value={content} onChange={(e) => setContent(e.target.value)} />
          </label>
          <span className="muted small-inline">{content.length}／2000 字</span>
          {msg && <p className={msg.ok ? 'ok' : 'error'}>{msg.text}</p>}
          <div><button type="submit" disabled={busy || !title.trim() || !content.trim()}>{busy ? '張貼中…' : '張貼公告'}</button></div>
        </form>
        {list.length > 0 && (
          <div>
            <h4>已張貼的公告</h4>
            <ul className="list compact">
              {list.map((a) => (
                <li key={a.announcement_id} className="announce-item">
                  <div className="announce-head">
                    <strong>{a.title}</strong>
                    <span className="muted small-inline">{fmtDateTime(a.created_at)}{a.author_name ? `・${a.author_name}` : ''}</span>
                    <button type="button" className="ghost small" onClick={() => remove(a)}>撤下</button>
                  </div>
                  <p className="announce-content">{a.content}</p>
                </li>
              ))}
            </ul>
            {hasMore && <button type="button" className="ghost small" onClick={more}>看更多</button>}
          </div>
        )}
      </div>
    </section>
  )
}
