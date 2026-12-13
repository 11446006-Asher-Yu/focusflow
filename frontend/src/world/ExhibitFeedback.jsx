import { useState } from 'react'
import { api, errorMessage } from '../api.js'

// 本週展覽：每件作品的按讚與留言（作品作者、留言者本人可以刪留言；管理員在後台隱藏）
export default function ExhibitFeedback({ work }) {
  const [likes, setLikes] = useState({ count: Number(work.like_count ?? 0), liked: Boolean(work.liked) })
  const [count, setCount] = useState(Number(work.comment_count ?? 0))
  const [open, setOpen] = useState(false)
  const [comments, setComments] = useState(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const base = `/api/campus/artwork/${work.artwork_id}`

  async function toggleLike() {
    setBusy(true)
    const response = await api(`${base}/like`, { method: likes.liked ? 'DELETE' : 'POST' })
    setBusy(false)
    if (response.ok) setLikes({ count: response.data.like_count, liked: response.data.liked })
    else setMessage(errorMessage(response))
  }

  async function toggleComments() {
    const next = !open
    setOpen(next)
    setMessage('')
    if (next) {
      const response = await api(`${base}/comments`)
      if (response.ok) { setComments(response.data.comments); setCount(response.data.comments.length) }
      else setMessage(errorMessage(response))
    }
  }

  async function send(event) {
    event.preventDefault()
    if (!text.trim()) return
    setBusy(true)
    setMessage('')
    const response = await api(`${base}/comments`, { method: 'POST', body: { body: text } })
    setBusy(false)
    if (!response.ok) { setMessage(errorMessage(response)); return }
    setComments((old) => [...(old ?? []), response.data.comment])
    setCount((n) => n + 1)
    setText('')
  }

  async function remove(comment) {
    setBusy(true)
    const response = await api(`/api/campus/artwork/comments/${comment.comment_id}`, { method: 'DELETE' })
    setBusy(false)
    if (!response.ok) { setMessage(errorMessage(response)); return }
    setComments((old) => old.filter((c) => c.comment_id !== comment.comment_id))
    setCount((n) => Math.max(0, n - 1))
  }

  return (
    <div className="exhibit-feedback">
      <div className="exhibit-actions">
        <button type="button" className={likes.liked ? 'exhibit-like on' : 'exhibit-like'} aria-pressed={likes.liked}
          disabled={busy} onClick={toggleLike} aria-label={likes.liked ? '取消讚' : '按讚'}>
          <span aria-hidden="true">{likes.liked ? '♥' : '♡'}</span> {likes.count}
        </button>
        <button type="button" className="linkish" aria-expanded={open} onClick={toggleComments}>
          {open ? '收起留言' : `留言 ${count}`}
        </button>
      </div>
      {message && <p className="exhibit-error" role="alert">{message}</p>}
      {open && (
        <div className="exhibit-comments">
          {comments === null && <p className="small" role="status">載入中…</p>}
          {comments && comments.length === 0 && <p className="small">還沒有留言，留下第一則吧。</p>}
          {comments && comments.length > 0 && <ul>
            {comments.map((c) => (
              <li key={c.comment_id}>
                <b>{c.author}</b><span>{c.body}</span>
                {c.can_delete && <button type="button" className="linkish" disabled={busy} onClick={() => remove(c)}
                  aria-label={`刪除 ${c.author} 的留言`}>刪除</button>}
              </li>
            ))}
          </ul>}
          <form onSubmit={send}>
            <input value={text} maxLength={200} onChange={(e) => setText(e.target.value)} placeholder="寫下你的感想（200 字內）"
              aria-label="留言內容" />
            <button type="submit" disabled={busy || !text.trim()}>送出</button>
          </form>
        </div>
      )}
    </div>
  )
}
