import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { fmtTime, pct } from '../labels.js'
import { IconChat, IconCheck, IconChevron, IconClock, IconCode, IconPlay, IconPlayFill, IconTeach } from '../icons.jsx'
import { CourseCover, SectionTitle } from '../ui.jsx'
import { Layout } from './Dashboard.jsx'

// 學生課程頁：課程資訊、學習功能入口、影片清單與自己的觀看狀態（學習進度：哪些影片還沒看）
export default function StudentCoursePage() {
  const { courseId } = useParams()
  const [course, setCourse] = useState(null)
  const [videos, setVideos] = useState(null)
  const [hasPractice, setHasPractice] = useState(false)
  const [error, setError] = useState('')
  const [more, setMore] = useState(false)

  useEffect(() => {
    Promise.all([api(`/api/courses/${courseId}`), api(`/api/courses/${courseId}/videos`)]).then(([c, v]) => {
      if (!c.ok) { setError(errorMessage(c)); return }
      setCourse(c.data.course)
      if (v.ok) setVideos(v.data.videos)
      else setError(errorMessage(v))
    })
    api(`/api/courses/${courseId}/practice`).then((r) => setHasPractice(r.ok && r.data.sets.length > 0))
  }, [courseId])

  if (error) return <Layout><p className="error">{error}</p><p><Link to="/student">回到我的課程</Link></p></Layout>
  if (!course || !videos) return <Layout><p className="muted">載入中…</p></Layout>

  const done = videos.filter((v) => v.watched_at).length
  const total = videos.reduce((s, v) => s + (Number(v.duration_sec) || 0), 0)
  const next = videos.find((v) => !v.watched_at) ?? videos[0]
  const cover = videos.find((v) => v.youtube_video_id)?.youtube_video_id
  const p = pct(done, videos.length)
  const longDesc = (course.description || '').length > 120
  const watch = (v) => `/videos/${v.video_id}?course=${courseId}`

  const tools = [
    next && { to: watch(next), icon: <IconPlay size={30} />, title: '看影片', desc: done === videos.length ? '複習已看完的影片' : `從「${next.title}」繼續` },
    { to: `/courses/${courseId}/ask`, icon: <IconChat size={30} />, title: 'AI 提問', desc: '依上課內容回答，附影片時間點' },
    { to: `/courses/${courseId}/teach`, icon: <IconTeach size={30} />, title: '教 AI 學弟', desc: '用自己的話講一遍，看懂了沒' },
    hasPractice && { to: `/courses/${courseId}/practice`, icon: <IconCode size={30} />, title: 'SQL 練習', desc: '寫 SQL、自動批改' },
  ].filter(Boolean)

  return (
    <Layout>
      <nav className="crumbs" aria-label="麵包屑">
        <Link to="/student">我的課程</Link><IconChevron size={14} /><span>{course.title}</span>
      </nav>

      <section className="course-hero">
        <CourseCover courseId={course.course_id} title={course.title} youtubeId={cover} className="hero-cover">
          {next && (
            <Link className="hero-play" to={watch(next)} aria-label={`播放：${next.title}`}>
              <IconPlayFill size={34} />
            </Link>
          )}
        </CourseCover>
        <div className="hero-info">
          <span className="muted small-inline">授課教師・{course.teacher_name}</span>
          <h1>{course.title}</h1>
          {course.description && (
            <>
              <p className={`hero-desc${longDesc && !more ? ' clamp' : ''}`}>{course.description}</p>
              {longDesc && <button className="linkish" onClick={() => setMore(!more)}>{more ? '收起' : '查看更多'}</button>}
            </>
          )}
          <div className="hero-progress">
            <div className="meter" role="progressbar" aria-valuenow={p} aria-valuemin={0} aria-valuemax={100} aria-label="我的觀看進度">
              <span style={{ width: `${p}%` }} />
            </div>
            <span className="small-inline">進度 {p}%</span>
          </div>
          {next && (
            <Link className="button-link primary" to={watch(next)}>
              {done === videos.length ? '從頭複習' : done > 0 || videos.some((v) => v.viewed_at) ? '繼續上課' : '開始上課'}
            </Link>
          )}
        </div>
      </section>

      <section className="facts-bar" aria-label="關於課程">
        <div><IconPlay /><span><small>課程內容</small>{videos.length} 支影片</span></div>
        <div><IconClock /><span><small>影片總長</small>{total ? fmtTime(total) : '—'}</span></div>
        <div><IconCheck /><span><small>我的進度</small>看完 {done}／{videos.length}</span></div>
        <div><IconChat /><span><small>學習輔助</small>AI 依上課內容回答</span></div>
      </section>

      <SectionTitle title="學習工具" sub="看完影片後，用提問和練習確認自己懂了" />
      <div className="tool-grid">
        {tools.map((t) => (
          <Link key={t.title} className="tool-tile" to={t.to}>
            <span className="tool-text"><strong>{t.title}</strong><span className="muted small-inline">{t.desc}</span></span>
            <span className="tool-icon">{t.icon}</span>
          </Link>
        ))}
      </div>

      <section className="panel">
        <SectionTitle as="h3" title="課程內容" sub="看到影片的 80% 或播完就算看完" />
        {videos.length === 0 && <p className="muted">這門課還沒有可以觀看的影片。</p>}
        <ol className="lesson-list">
          {videos.map((v, i) => (
            <li key={v.video_id} className={v.watched_at ? 'done' : ''}>
              <Link to={watch(v)}>
                <span className="lesson-no">{v.watched_at ? <IconCheck size={18} /> : i + 1}</span>
                <span className="lesson-title">{v.title}</span>
                {v.duration_sec && <span className="muted small-inline lesson-time">{fmtTime(v.duration_sec)}</span>}
                {v.watched_at ? <span className="badge completed">已看完</span>
                  : v.viewed_at ? <span className="badge processing">看過</span>
                    : <span className="badge queued">還沒看</span>}
              </Link>
            </li>
          ))}
        </ol>
      </section>
    </Layout>
  )
}
