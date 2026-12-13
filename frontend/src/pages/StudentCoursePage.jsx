import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { fmtTime, pct } from '../labels.js'
import { IconChat, IconCheck, IconChevron, IconClock, IconCode, IconMail, IconMap, IconPlay, IconPlayFill, IconTeach } from '../icons.jsx'
import { CourseCover, SectionTitle } from '../ui.jsx'
import ClipPlayer from './ClipPlayer.jsx'
import { AskPanel, VideoPlayer } from './AskPage.jsx'
import { AssignmentList } from './TeachPage.jsx'
import { Layout } from './Dashboard.jsx'

// 學生課程頁：課程資訊、原地播放影片（可在旁邊開 AI 提問，邊看邊問）、學習功能入口、影片清單與自己的觀看狀態
export default function StudentCoursePage() {
  const { courseId } = useParams()
  const [course, setCourse] = useState(null)
  const [videos, setVideos] = useState(null)
  const [hasPractice, setHasPractice] = useState(false)
  const [quizCount, setQuizCount] = useState(0)
  const [assignments, setAssignments] = useState([])   // 老師出的「教 AI 學弟」題目（v0.16）
  const [error, setError] = useState('')
  const [more, setMore] = useState(false)
  const [playing, setPlaying] = useState(null)      // 正在播放 { id, start, n }；null＝顯示封面
  const [asking, setAsking] = useState(false)       // 播放器旁是否開著 AI 提問
  const [clip, setClip] = useState(null)            // 回答引用到不在這門課清單裡的影片時，改用彈窗播放
  const heroRef = useRef(null)

  useEffect(() => {
    setPlaying(null)
    setAsking(false)
    Promise.all([api(`/api/courses/${courseId}`), api(`/api/courses/${courseId}/videos`)]).then(([c, v]) => {
      if (!c.ok) { setError(errorMessage(c)); return }
      setCourse(c.data.course)
      if (v.ok) setVideos(v.data.videos)
      else setError(errorMessage(v))
    })
    api(`/api/courses/${courseId}/practice`).then((r) => setHasPractice(r.ok && r.data.sets.length > 0))
    api(`/api/courses/${courseId}/quiz`).then((r) => setQuizCount(r.ok ? r.data.questions.length : 0))
    api(`/api/courses/${courseId}/teach/assignments`).then((r) => setAssignments(r.ok ? r.data.assignments : []))
  }, [courseId])

  if (error) return <Layout><p className="error">{error}</p><p><Link to="/student">回到我的課程</Link></p></Layout>
  if (!course || !videos) return <Layout><p className="muted">載入中…</p></Layout>

  const done = videos.filter((v) => v.watched_at).length
  const total = videos.reduce((s, v) => s + (Number(v.duration_sec) || 0), 0)
  const next = videos.find((v) => !v.watched_at) ?? videos[0]
  const cover = videos.find((v) => v.youtube_video_id)?.youtube_video_id
  const p = pct(done, videos.length)
  const longDesc = (course.description || '').length > 120
  const current = videos.find((v) => v.video_id === playing?.id)
  const currentIndex = current ? videos.indexOf(current) : -1
  const following = currentIndex >= 0 ? videos[currentIndex + 1] : null

  // 播放某支影片（可指定從第幾秒開始）：封面換成播放器；播放器不在畫面上時捲回去（頂端列固定，留出空間）
  function play(v, start = 0) {
    if (!v) return
    setPlaying((p) => ({ id: v.video_id, start, n: (p?.n || 0) + 1 }))
    requestAnimationFrame(() => {
      const top = heroRef.current?.getBoundingClientRect().top ?? 0
      if (top < 0 || top > window.innerHeight * 0.5) heroRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  // AI 回答裡的影片片段：這門課的影片就讓旁邊的播放器跳到該時間點
  function playSource(src) {
    const v = videos.find((x) => x.video_id === src.video_id)
    if (v) play(v, Number(src.start_sec) || 0)
    else setClip(src)
  }

  function openAsk() {
    setAsking(true)
    if (!current) play(next)
    else requestAnimationFrame(() => heroRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  // 播放器記錄成功後，即時更新清單上的「看過／已看完」與進度
  function onRecorded(videoId, completed) {
    const now = new Date().toISOString()
    setVideos((list) => list.map((v) => (v.video_id !== videoId ? v : {
      ...v, viewed_at: v.viewed_at ?? now, watched_at: completed ? (v.watched_at ?? now) : v.watched_at,
    })))
  }

  const startLabel = done === videos.length ? '從頭複習' : done > 0 || videos.some((v) => v.viewed_at) ? '繼續上課' : '開始上課'
  const tools = [
    { to: `/courses/${courseId}/world`, icon: <IconMap size={30} />, title: '校園地圖', desc: '前往成果展，與課程角色對話' },
    next && { onClick: () => play(next), icon: <IconPlay size={30} />, title: '看影片', desc: done === videos.length ? '複習已看完的影片' : `從「${next.title}」繼續`, clampDesc: true },
    current
      ? { onClick: openAsk, icon: <IconChat size={30} />, title: 'AI 提問', desc: '在播放器旁邊開啟，邊看邊問' }
      : { to: `/courses/${courseId}/ask`, icon: <IconChat size={30} />, title: 'AI 提問', desc: '依上課內容回答，附影片時間點' },
    { to: `/courses/${courseId}/teach`, icon: <IconTeach size={30} />, title: '教 AI 學弟', desc: '用自己的話講一遍，看懂了沒' },
    { to: `/courses/${courseId}/mailbox`, icon: <IconMail size={30} />, title: '交流信箱', desc: '問同學、回答同學，被採納可得學分幣' },
    quizCount > 0 && { to: `/courses/${courseId}/quiz`, icon: <IconCheck size={30} />, title: '觀念測驗', desc: `${quizCount} 題，答錯可回去看影片` },
    hasPractice && { to: `/courses/${courseId}/practice`, icon: <IconCode size={30} />, title: 'SQL 練習', desc: '寫 SQL、自動批改' },
  ].filter(Boolean)

  const info = (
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
      <div className="course-hero-actions">
        <Link className="button-link primary course-campus-link" to={`/courses/${courseId}/world`}><IconMap size={19} />進入校園地圖</Link>
        {next && !current && <button className="ghost" onClick={() => play(next)}>{startLabel}</button>}
      </div>
    </div>
  )

  return (
    <Layout>
      <nav className="crumbs" aria-label="麵包屑">
        <Link to="/student">我的課程</Link><IconChevron size={14} /><span>{course.title}</span>
      </nav>

      <section ref={heroRef} className={`course-hero${current ? ' playing' : ''}`}>
        {current ? (
          <>
            <div className={`watch-split${asking ? ' with-ask' : ''}`}>
              <div className="watch-main">
                <div className="player-box">
                  <ClipPlayer key={`${current.video_id}-${playing.n}`} videoId={current.video_id} start={playing.start}
                              courseId={courseId} onRecorded={(completed) => onRecorded(current.video_id, completed)} />
                </div>
                <div className="now-playing">
                  <div className="now-title">
                    <span className="tag">第 {currentIndex + 1} 支／共 {videos.length} 支</span>
                    <h2>{current.title}</h2>
                    {current.watched_at && <span className="badge completed">已看完</span>}
                  </div>
                  <div className="now-actions">
                    {following && (
                      <button onClick={() => play(following)} title={following.title}>
                        下一支：{following.title}<IconChevron size={16} />
                      </button>
                    )}
                    <button className={asking ? 'ghost on' : 'ghost'} onClick={() => setAsking(!asking)} aria-pressed={asking}>
                      <IconChat size={16} />{asking ? '關閉 AI 提問' : '邊看邊問 AI'}
                    </button>
                  </div>
                </div>
              </div>
              {asking && (
                <aside className="ask-dock" aria-label="AI 提問">
                  <div className="ask-dock-inner">
                    <div className="ask-dock-head">
                      <IconChat size={18} /><strong>AI 提問</strong>
                      <span className="spacer" />
                      <Link className="small-inline" to={`/courses/${courseId}/ask`}>開啟完整頁面</Link>
                      <button className="ghost small-btn" onClick={() => setAsking(false)} aria-label="關閉 AI 提問">關閉</button>
                    </div>
                    <AskPanel courseId={courseId} onPlay={playSource} compact />
                  </div>
                </aside>
              )}
            </div>
            {info}
          </>
        ) : (
          <>
            <CourseCover courseId={course.course_id} title={course.title} youtubeId={cover} className="hero-cover">
              {next && (
                <button className="hero-play" onClick={() => play(next)} aria-label={`播放：${next.title}`}>
                  <IconPlayFill size={34} />
                </button>
              )}
            </CourseCover>
            {info}
          </>
        )}
      </section>

      <section className="facts-bar" aria-label="關於課程">
        <div><IconPlay /><span><small>課程內容</small>{videos.length} 支影片</span></div>
        <div><IconClock /><span><small>影片總長</small>{total ? fmtTime(total) : '—'}</span></div>
        <div><IconCheck /><span><small>我的進度</small>看完 {done}／{videos.length}</span></div>
        <div><IconChat /><span><small>學習輔助</small>AI 依上課內容回答</span></div>
      </section>

      {assignments.length > 0 && (
        <section className="panel assign-card">
          <SectionTitle as="h3" title="老師出的題目" sub="用自己的話講給 AI 學弟聽；完成後老師看得到你的分數與回饋" />
          <AssignmentList courseId={courseId} items={assignments} />
        </section>
      )}

      <SectionTitle title="學習工具" sub="看完影片後，用提問和練習確認自己懂了" />
      <div className="tool-grid">
        {tools.map((t) => {
          const body = <>
            <span className="tool-text"><strong>{t.title}</strong><span className={`muted small-inline${t.clampDesc ? ' clamp-2' : ''}`} title={t.clampDesc ? t.desc : undefined}>{t.desc}</span></span>
            <span className="tool-icon">{t.icon}</span>
          </>
          return t.onClick
            ? <button key={t.title} className="tool-tile" onClick={t.onClick}>{body}</button>
            : <Link key={t.title} className="tool-tile" to={t.to}>{body}</Link>
        })}
      </div>

      <section className="panel">
        <SectionTitle as="h3" title="課程內容" sub="看到影片的 80% 或播完就算看完" />
        {videos.length === 0 && <p className="muted">這門課還沒有可以觀看的影片。</p>}
        <ol className="lesson-list">
          {videos.map((v, i) => {
            const on = v.video_id === playing?.id
            return (
              <li key={v.video_id} className={`${v.watched_at ? 'done' : ''}${on ? ' on' : ''}`}>
                <button className="lesson-btn" onClick={() => play(v)} aria-current={on ? 'true' : undefined}>
                  <span className="lesson-no">{on ? <IconPlayFill size={14} /> : v.watched_at ? <IconCheck size={18} /> : i + 1}</span>
                  <span className="lesson-title">{v.title}</span>
                  {v.duration_sec && <span className="muted small-inline lesson-time">{fmtTime(v.duration_sec)}</span>}
                  {on ? <span className="badge processing">播放中</span>
                    : v.watched_at ? <span className="badge completed">已看完</span>
                      : v.viewed_at ? <span className="badge processing" title="打開過，還沒看到 80%">還沒看完</span>
                        : <span className="badge queued">還沒看</span>}
                </button>
              </li>
            )
          })}
        </ol>
      </section>
      {clip && <VideoPlayer clip={clip} courseId={courseId} onClose={() => setClip(null)} />}
    </Layout>
  )
}
