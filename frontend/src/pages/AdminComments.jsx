import { useCallback, useEffect, useState } from 'react'
import { api, errorMessage } from '../api.js'
import { fmtDateTime } from '../labels.js'

// 管理員後台「展覽留言」：最近 100 則留言，可以隱藏不當留言（保留紀錄，之後也能恢復）
export default function AdminComments() {
  const [hidden, setHidden] = useState(false)
  const [rows, setRows] = useState(null)
  const [message, setMessage] = useState(null)

  const load = useCallback(() => api(`/api/campus/admin/comments${hidden ? '?hidden=true' : ''}`).then((res) => {
    if (res.ok) setRows(res.data.comments); else setMessage({ error: true, text: errorMessage(res) })
  }), [hidden])
  useEffect(() => { load() }, [load])

  async function setHide(comment, value) {
    const res = await api(`/api/campus/admin/comments/${comment.comment_id}/hide`, { method: 'POST', body: { hidden: value } })
    if (!res.ok) { setMessage({ error: true, text: errorMessage(res) }); return }
    setMessage({ text: value ? `已隱藏 ${comment.author} 的留言，其他人看不到了。` : `已恢復 ${comment.author} 的留言。` })
    load()
  }

  return (
    <section className="panel">
      <div className="heading-row">
        <h3>展覽留言</h3>
        <span className="spacer" />
        <button className="ghost" onClick={load}>重新整理</button>
      </div>
      <p className="muted small">本週展覽全站都看得到。作品作者和留言者本人可以自己刪除留言；不當留言請在這裡隱藏（保留紀錄，之後也能恢復）。</p>
      <div className="chips admin-filter" role="tablist" aria-label="留言狀態">
        <button type="button" role="tab" aria-selected={!hidden} className={!hidden ? 'chip on' : 'chip'} onClick={() => setHidden(false)}>顯示中</button>
        <button type="button" role="tab" aria-selected={hidden} className={hidden ? 'chip on' : 'chip'} onClick={() => setHidden(true)}>已隱藏</button>
      </div>
      {message && <p className={message.error ? 'error' : 'ok'} role="status">{message.text}</p>}
      {rows && rows.length === 0 && <p className="muted small">{hidden ? '沒有隱藏的留言。' : '還沒有留言。'}</p>}
      {rows && rows.length > 0 && (
        <div className="table-wrap">
          <table className="roster">
            <thead><tr><th>時間</th><th>作品（作者）</th><th>留言者</th><th>內容</th><th /></tr></thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.comment_id}>
                  <td className="muted">{fmtDateTime(c.created_at)}</td>
                  <td>{c.artwork_title}<div className="muted small">{c.owner}</div></td>
                  <td>{c.author}</td>
                  <td>{c.body}{c.hidden_at && <div className="muted small">{fmtDateTime(c.hidden_at)} 由 {c.hidden_by ?? '管理員'} 隱藏</div>}</td>
                  <td>{hidden
                    ? <button className="ghost" onClick={() => setHide(c, false)}>恢復</button>
                    : <button className="ghost" onClick={() => setHide(c, true)}>隱藏</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
