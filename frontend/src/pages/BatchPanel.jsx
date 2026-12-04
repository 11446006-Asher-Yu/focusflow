import { useCallback, useEffect, useState } from 'react'
import { api, errorMessage } from '../api.js'
import { BATCH_ITEM_STATE, BATCH_STATUS, SPEECH_LANGUAGE, fmtDateTime } from '../labels.js'

const POLL_MS = 5000
const SHOW = 5

// 最近的批次上傳（手冊 FR-09）：批次狀態由各項目推導，處理中時每 5 秒更新；可重試處理失敗的影片
export default function BatchPanel({ courseId, refreshKey, onChanged }) {
  const [batches, setBatches] = useState(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const res = await api(`/api/courses/${courseId}/video-batches`)
    if (res.ok) { setBatches(res.data.batches); setError('') }
    else setError(errorMessage(res))
  }, [courseId])

  useEffect(() => { load() }, [load, refreshKey])

  const active = batches?.some((b) => b.status === 'creating' || b.status === 'processing')
  useEffect(() => {
    if (!active) return undefined
    const id = setInterval(() => { load(); onChanged?.() }, POLL_MS)
    return () => clearInterval(id)
  }, [active, load, onChanged])

  if (!batches || batches.length === 0) return error ? <p className="error">{error}</p> : null

  async function retry(batchId) {
    const res = await api(`/api/video-batches/${batchId}/retry`, { method: 'POST' })
    if (res.ok) { load(); onChanged?.() }
    else setError(errorMessage(res))
  }

  return (
    <section className="panel">
      <h3>最近的批次上傳</h3>
      {error && <p className="error">{error}</p>}
      <ul className="list batches">
        {batches.slice(0, SHOW).map((b) => (
          <li key={b.batch_id}>
            <details open={b.status !== 'completed'}>
              <summary>
                <span className={`badge batch-${b.status}`}>{BATCH_STATUS[b.status]}</span>
                <span>{fmtDateTime(b.created_at)}・{b.items.length} 支・{SPEECH_LANGUAGE[b.speech_language]}</span>
                <span className="muted small-inline">{summarize(b.counts)}</span>
              </summary>
              <ol className="batch-items">
                {b.items.map((i) => (
                  <li key={i.item_no}>
                    <span className={`badge ${i.state}`}>{BATCH_ITEM_STATE[i.state]}</span>
                    <span>{i.title || i.original_name}</span>
                    {i.error_message && (
                      <span className={i.state === 'failed' ? 'error small-inline' : 'muted small-inline'}>{i.error_message}</span>
                    )}
                  </li>
                ))}
              </ol>
              {b.retryable > 0 && (
                <div className="row-actions">
                  <button className="ghost" onClick={() => retry(b.batch_id)}>重試處理失敗的 {b.retryable} 支影片</button>
                </div>
              )}
            </details>
          </li>
        ))}
      </ul>
    </section>
  )
}

function summarize(counts) {
  return Object.entries(counts)
    .map(([state, n]) => `${BATCH_ITEM_STATE[state]} ${n}`)
    .join('、')
}
