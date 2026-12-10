import { useEffect, useState } from 'react'
import { api, errorMessage } from '../api.js'
import { fmtDateTime, pct } from '../labels.js'

// 教師課程頁的「觀看與提問」：每支影片的觀看／看完人數、近 14 天每日提問、最近無法回答的問題
// summary：總覽分頁上方加數字摘要（修課人數、影片數、近 7 天提問、平均看完比例）
export default function CourseStatsPanel({ courseId, refreshKey, summary = false, videoCount = null }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api(`/api/courses/${courseId}/stats`).then((res) => {
      if (res.ok) setData(res.data)
      else setError(errorMessage(res))
    })
  }, [courseId, refreshKey])     // 影片加入、移出或刪除後重新載入

  if (error) return <section className="panel"><h3>觀看與提問</h3><p className="error">{error}</p></section>
  if (!data) return null
  const max = Math.max(1, ...data.daily.map((d) => d.questions))
  const q7 = data.daily.slice(-7).reduce((s, d) => s + d.questions, 0)
  const avgDone = data.videos.length && data.students
    ? pct(data.videos.reduce((s, v) => s + (v.completers ?? 0), 0), data.videos.length * data.students) : null

  return (
    <>
    {summary && (
      <div className="kpis overview-kpis">
        <div className="kpi"><span>修課學生</span><span className="kpi-n">{data.students}</span></div>
        <div className="kpi"><span>影片</span><span className="kpi-n">{videoCount ?? data.videos.length}</span></div>
        <div className="kpi"><span>近 7 天提問</span><span className="kpi-n">{q7}</span></div>
        <div className="kpi"><span>平均看完比例</span><span className="kpi-n">{avgDone === null ? '—' : `${avgDone}%`}</span></div>
      </div>
    )}
    <section className="panel">
      <h3>觀看與提問</h3>
      <p className="muted small-inline">有效修課 {data.students} 人；看到影片 80% 或播完算看完。</p>
      {data.videos.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>影片</th><th>開啟</th><th>看完</th><th>看完比例</th></tr></thead>
            <tbody>
              {data.videos.map((v) => {
                const p = pct(v.completers, data.students)
                return (
                  <tr key={v.video_id}>
                    <td>{v.title}</td>
                    <td>{v.viewers}／{data.students}</td>
                    <td>{v.completers}／{data.students}</td>
                    <td>
                      <div className="meter small" aria-label={`${v.title} 看完比例 ${p}%`}><span style={{ width: `${p}%` }} /></div>
                      <span className="small-inline">{p}%</span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <h4>近 14 天提問</h4>
      <div className="bars" role="img"
           aria-label={`近 14 天共 ${data.daily.reduce((a, d) => a + d.questions, 0)} 題提問`}>
        {data.daily.map((d) => (
          <div key={d.day} className="bar" title={`${d.day}：${d.questions} 題（無法回答 ${d.no_match}）`}>
            <span className="bar-fill" style={{ height: `${(100 * d.questions) / max}%` }}>
              {d.no_match > 0 && <span className="bar-miss" style={{ height: `${(100 * d.no_match) / d.questions}%` }} />}
            </span>
            <span className="bar-label">{d.day.slice(5).replace('-', '/')}</span>
          </div>
        ))}
      </div>
      <p className="muted small-inline"><span className="swatch" /> 已回答　<span className="swatch miss" /> 無法回答</p>

      <h4>最近無法回答的問題</h4>
      {data.recent_no_match.length === 0
        ? <p className="muted small-inline">目前沒有。</p>
        : (
          <ul className="list compact">
            {data.recent_no_match.map((q) => (
              <li key={q.question_id}>
                <span>{q.question_text}</span>
                <span className="muted small-inline">{q.channel === 'line' ? 'LINE' : '網頁'}・{fmtDateTime(q.asked_at)}</span>
              </li>
            ))}
          </ul>
        )}
      <p className="muted small-inline">這些問題影片裡找不到答案，可以考慮補充教材或在課堂上說明。</p>
    </section>
    </>
  )
}
