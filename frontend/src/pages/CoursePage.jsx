import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Navigate, NavLink, useNavigate, useParams } from 'react-router-dom'
import { api, errorMessage, upload } from '../api.js'
import { useAuth } from '../auth.jsx'
import {
  COURSE_STATUS, SEGMENT_LANGUAGE, SPEECH_LANGUAGE, SPEECH_LANGUAGE_HINT, VIDEO_STATUS, fmtSize, fmtTime,
} from '../labels.js'
import { Layout } from './Dashboard.jsx'
import ClipPlayer from './ClipPlayer.jsx'
import BatchPanel from './BatchPanel.jsx'
import CourseStatsPanel from './CourseStatsPanel.jsx'
import RosterPanel from './RosterPanel.jsx'
import { TeachAssignmentsPanel, TeachReviewPanel } from './TeachPage.jsx'
import { QuizManagePanel } from './QuizPage.jsx'
import { PracticePanel } from './PracticePage.jsx'
import { FileInput } from '../ui.jsx'
import { CourseCoinsPanel } from './CoinsManage.jsx'
import { PeerQuestionList } from './PeerPage.jsx'
import AnnouncementsPanel from './AnnouncementsPanel.jsx'

const MAX_MB = 500
// 逐字稿來源（v0.15）：有字幕就直接用字幕，不做語音辨識
const TRANSCRIPT_SOURCE = {
  speech: '語音辨識', track: '影片字幕軌', file: '上傳的字幕檔', burned: '畫面字幕',
}
const MAX_FILES = 10
const POLL_MS = 5000

// 課程管理的分頁（每個分頁有自己的網址 /teacher/courses/:id/:tab）
const TABS = [
  { key: 'overview', label: '總覽' },
  { key: 'videos', label: '影片' },
  { key: 'students', label: '學生' },
  { key: 'practice', label: 'SQL 練習', area: 'sql' },     // 老師在「設定」開啟才顯示（v0.17）
  { key: 'quiz', label: '觀念測驗', area: 'quiz' },
  { key: 'teach', label: '教 AI 學弟' },
  { key: 'mailbox', label: '交流信箱' },
  { key: 'announcements', label: '公告' },
  { key: 'coins', label: '學分幣' },
  { key: 'settings', label: '設定' },
]

// 教師的課程頁：依功能分頁——總覽（統計）、影片（上傳、加入、處理）、學生（修課名單）、SQL 練習、教 AI 學弟、設定（狀態、刪除）
export default function CoursePage() {
  const { courseId, tab: tabParam } = useParams()
  const [showUpload, setShowUpload] = useState(false)
  const [showMount, setShowMount] = useState(false)
  const [player, setPlayer] = useState(null)   // 老師預覽中的影片 { id, start, n }：同時只展開一支
  const playAt = useCallback((id, start = 0) => setPlayer((p) => ({ id, start, n: (p?.n || 0) + 1 })), [])
  const [course, setCourse] = useState(null)
  const [videos, setVideos] = useState([])
  const [error, setError] = useState('')
  // 「交流信箱」分頁上的待解決問題數（看清單時也順便更新）
  const [openQuestions, setOpenQuestions] = useState(0)
  useEffect(() => {
    api(`/api/courses/${courseId}/peer-questions?status=open`).then((r) => { if (r.ok) setOpenQuestions(r.data.questions.length) })
  }, [courseId])
  const countOpen = useCallback((filter, list) => { if (filter === 'open') setOpenQuestions(list.length) }, [])
  const [batchKey, setBatchKey] = useState(0)

  const load = useCallback(async () => {
    const [c, v] = await Promise.all([api(`/api/courses/${courseId}`), api(`/api/courses/${courseId}/videos`)])
    if (!c.ok) { setError(errorMessage(c)); return }
    setCourse(c.data.course)
    if (v.ok) setVideos(v.data.videos)
    setError('')
  }, [courseId])

  useEffect(() => { load() }, [load])

  // 有影片在排隊或處理中時，每 5 秒更新一次
  const busy = videos.some((v) => v.status === 'queued' || v.status === 'processing'
    || ['pending', 'uploading'].includes(v.youtube_upload?.status))
  const [ytReady, setYtReady] = useState(false)
  useEffect(() => {
    api('/api/youtube/ready').then((res) => { if (res.ok) setYtReady(res.data.ready) })
  }, [])
  useEffect(() => {
    if (!busy) return undefined
    const id = setInterval(load, POLL_MS)
    return () => clearInterval(id)
  }, [busy, load])

  async function setStatus(status) {
    const res = await api(`/api/courses/${courseId}`, { method: 'PATCH', body: { status } })
    if (res.ok) setCourse(res.data.course)
    else setError(errorMessage(res))
  }

  const videoKey = videos.map((v) => `${v.video_id}:${v.status}`).join(',')   // 影片增減或狀態改變時，相關面板重新載入

  if (error && !course) {
    return <Layout><p className="error">{error}</p><p><Link to="/teacher">回到我的課程</Link></p></Layout>
  }
  if (!course) return <Layout><p className="muted">載入中…</p></Layout>

  // 沒指定分頁時：還沒有影片先到「影片」（第一件事是上傳），否則到「總覽」
  const areas = course.practice_areas ?? []
  const tabs = TABS.filter((t) => !t.area || areas.includes(t.area))
  const defaultTab = videos.length === 0 ? 'videos' : 'overview'
  const base = `/teacher/courses/${courseId}`
  // 網址的分頁不存在：換成預設分頁的網址；是沒開啟的練習區：顯示說明，帶去設定開啟
  const offArea = TABS.find((t) => t.key === tabParam && t.area && !areas.includes(t.area))
  if (tabParam && !tabs.some((t) => t.key === tabParam) && !offArea) return <Navigate to={`${base}/${defaultTab}`} replace />
  const tab = offArea ? 'off-area' : (tabParam || defaultTab)
  const processing = videos.filter((v) => v.status === 'queued' || v.status === 'processing').length

  return (
    <Layout>
      <p className="small"><Link to="/teacher">← 我的課程</Link></p>
      <div className="heading-row">
        <h2>{course.title}</h2>
        <span className={`badge ${course.status}`}>{COURSE_STATUS[course.status]}</span>
        <span className="spacer" />
        <Link className="button-link" to={`/courses/${courseId}/world`}>預覽校園地圖</Link>
        <Link className="button-link" to={`/courses/${courseId}/ask`}>試問 AI</Link>
        {course.status !== 'published' && <button className="ghost" onClick={() => setStatus('published')}>{course.status === 'archived' ? '重新發布' : '發布'}</button>}
        {course.status === 'published' && <button className="ghost" onClick={() => setStatus('draft')}>改回草稿</button>}
      </div>
      {course.status === 'archived' && <p className="muted small">已封存：學生看不到這門課，影片、提問紀錄與修課名單都保留；按「重新發布」可重新開放；重新發布後才能上傳影片。</p>}
      {course.description && <p className="muted course-desc">{course.description}</p>}

      <nav className="course-tabs" role="tablist" aria-label="課程管理">
        {tabs.map((t) => (
          <NavLink key={t.key} to={`${base}/${t.key}`} role="tab" aria-selected={tab === t.key}
                   className={tab === t.key ? 'on' : ''} replace={false}>
            {t.label}
            {t.key === 'videos' && processing > 0 && <span className="tab-count" title="處理中">{processing}</span>}
            {t.key === 'mailbox' && openQuestions > 0 && <span className="tab-count" title="待解決的問題">{openQuestions}</span>}
          </NavLink>
        ))}
      </nav>
      {error && <p className="error">{error}</p>}

      <div className="tab-body" key={tab}>
        {tab === 'off-area' && (
          <section className="panel">
            <h3>{offArea.label}還沒開啟</h3>
            <p className="muted">這門課還沒開啟「{offArea.label}」練習區，學生也看不到。需要的話到「設定」分頁勾選開啟。</p>
            <p><Link className="button-link" to={`${base}/settings`}>到設定開啟</Link></p>
          </section>
        )}
        {tab === 'overview' && areas.length === 0 && (
          <p className="hint-bar">
            想讓學生練習？這門課還沒開啟練習區（觀念測驗、SQL 練習），可以到<Link to={`${base}/settings`}>設定</Link>開啟。
          </p>
        )}
        {tab === 'overview' && <CourseStatsPanel courseId={courseId} refreshKey={videoKey} summary videoCount={videos.length} />}

        {tab === 'videos' && <>
          {course.status === 'archived' ? (
            <p className="hint-bar">課程已封存，不能新增影片；要上傳請先到<Link to={`${base}/settings`}>設定</Link>重新發布。</p>
          ) : (
          <div className="tab-toolbar">
            <button onClick={() => { setShowUpload(!showUpload); setShowMount(false) }} aria-expanded={showUpload}>
              {showUpload ? '收起上傳' : '＋ 上傳影片'}
            </button>
            <button className="ghost" onClick={() => { setShowMount(!showMount); setShowUpload(false) }} aria-expanded={showMount}>
              {showMount ? '收起' : '加入既有影片'}
            </button>
            <span className="muted small-inline">共 {videos.length} 支{processing > 0 && `，${processing} 支處理中`}</span>
          </div>
          )}
          {showUpload && <UploadPanel courseId={courseId} onUploaded={() => { load(); setBatchKey((k) => k + 1) }} />}
          {showMount && <MountPanel courseId={courseId} onMounted={load} refreshKey={videoKey} />}
          <BatchPanel courseId={courseId} refreshKey={batchKey} onChanged={load} />
          {videos.length === 0 && !showUpload && course.status !== 'archived' && (
            <section className="empty-hero">
              <h3>還沒有影片</h3>
              <p className="muted">上傳上課影片後，系統會轉成逐字稿，學生就能看影片、向 AI 提問。</p>
              <button onClick={() => setShowUpload(true)}>上傳第一支影片</button>
            </section>
          )}
          {videos.length === 0 && course.status === 'archived' && <p className="muted">這門課沒有影片。</p>}
          <ul className="list videos">
            {videos.map((v) => (
              <VideoRow key={v.video_id} video={v} courseId={courseId} onChanged={load} ytReady={ytReady}
                    player={player?.id === v.video_id ? player : null} playAt={playAt} onClosePlayer={() => setPlayer(null)} />
            ))}
          </ul>
        </>}

        {tab === 'students' && <RosterPanel courseId={courseId} />}
        {tab === 'practice' && <PracticePanel courseId={courseId} />}
        {tab === 'quiz' && <QuizManagePanel courseId={courseId} videos={videos} />}
        {tab === 'teach' && <><TeachAssignmentsPanel courseId={courseId} /><TeachReviewPanel courseId={courseId} /></>}
        {tab === 'mailbox' && <section className="panel">
          <h3>交流信箱</h3>
          <p className="muted small">學生在這門課互相提問與回答。點問題進去可以推薦好的回答（學生會拿到學分幣），也可以隱藏不當內容（已發的學分幣會扣回）。</p>
          <PeerQuestionList courseId={courseId} role="teacher" initialFilter="open" onError={setError} onLoaded={countOpen} />
        </section>}
        {tab === 'announcements' && <AnnouncementsPanel listUrl={`/api/courses/${courseId}/announcements`}
          postUrl={`/api/courses/${courseId}/announcements`} heading="課程公告"
          hint="公告會貼在這門課的校園公告欄，修課學生走到公告欄就看得到（不會另外發個人通知）。全站公告也會一起顯示在公告欄。" />}
        {tab === 'coins' && <CourseCoinsPanel courseId={courseId} />}

        {tab === 'settings' && <div className="narrow-page">
          <CourseInfoPanel course={course} onSaved={setCourse} />
          <CourseStatusPanel course={course} onStatus={setStatus} />
          <PracticeAreasPanel course={course} onSaved={setCourse} />
          <DeleteCoursePanel course={course} />
        </div>}
      </div>
    </Layout>
  )
}

// 課程名稱與說明（建立後也能修改）
function CourseInfoPanel({ course, onSaved }) {
  const [title, setTitle] = useState(course.title)
  const [description, setDescription] = useState(course.description || '')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const changed = title.trim() !== course.title || description.trim() !== (course.description || '')

  async function save(e) {
    e.preventDefault()
    if (!title.trim() || busy) return
    setBusy(true)
    setMessage(null)
    const res = await api(`/api/courses/${course.course_id}`, { method: 'PATCH', body: { title: title.trim(), description: description.trim() } })
    setBusy(false)
    if (res.ok) { onSaved(res.data.course); setMessage({ error: false, text: '已儲存。' }) }
    else setMessage({ error: true, text: errorMessage(res) })
  }

  return (
    <section className="panel">
      <h3>課程資訊</h3>
      <form className="form" onSubmit={save}>
        <label>課程名稱<input required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} disabled={busy} /></label>
        <label>說明（選填，學生在課程頁看得到）
          <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} disabled={busy} />
        </label>
        <div className="row-actions"><button type="submit" disabled={busy || !changed || !title.trim()}>{busy ? '儲存中…' : '儲存'}</button></div>
      </form>
      {message && <p className={message.error ? 'error' : 'ok'}>{message.text}</p>}
    </section>
  )
}

// 練習區設定（v0.17）：依課程性質開啟需要的練習區，沒開的在學生課程頁與這裡的分頁都不顯示
const PRACTICE_AREAS = [
  { key: 'quiz', label: '觀念測驗', desc: '單選、是非、填空（可設數值誤差，適合計算題）與簡答（AI 依你的參考答案評分）。任何科系都適用，可以請 AI 依影片內容出題。' },
  { key: 'sql', label: 'SQL 練習', desc: '學生在瀏覽器寫 SQL 查詢、系統自動比對結果。適合資料庫相關課程。' },
]

function PracticeAreasPanel({ course, onSaved }) {
  const [areas, setAreas] = useState(course.practice_areas ?? [])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const changed = [...areas].sort().join() !== [...(course.practice_areas ?? [])].sort().join()

  async function save() {
    const turningOff = (course.practice_areas ?? []).filter((a) => !areas.includes(a))
    if (turningOff.length && !window.confirm(`關閉${turningOff.map((a) => `「${PRACTICE_AREAS.find((x) => x.key === a).label}」`).join('、')}？學生將看不到這個練習區；題目與作答紀錄都保留，之後重新開啟就會回來。`)) return
    setBusy(true)
    setMessage(null)
    const res = await api(`/api/courses/${course.course_id}`, { method: 'PATCH', body: { practice_areas: areas } })
    setBusy(false)
    if (res.ok) { onSaved(res.data.course); setMessage({ error: false, text: '已儲存，上方分頁已更新。' }) }
    else setMessage({ error: true, text: errorMessage(res) })
  }

  return (
    <section className="panel">
      <h3>練習區</h3>
      <p className="muted small">選這門課要給學生用的練習區。開啟後上方會多一個分頁讓你出題；學生在課程頁看得到已上架的題目。</p>
      <div className="area-options">
        {PRACTICE_AREAS.map((a) => (
          <label key={a.key} className="area-option">
            <input type="checkbox" checked={areas.includes(a.key)} disabled={busy}
                   onChange={(e) => setAreas(e.target.checked ? [...areas, a.key] : areas.filter((x) => x !== a.key))} />
            <span><strong>{a.label}</strong><span className="muted small-inline">{a.desc}</span></span>
          </label>
        ))}
      </div>
      <div className="row-actions"><button onClick={save} disabled={busy || !changed}>{busy ? '儲存中…' : '儲存'}</button></div>
      {message && <p className={message.error ? 'error' : 'ok'}>{message.text}</p>}
    </section>
  )
}

// 課程狀態：發布、改回草稿、封存（封存不常用，放在設定分頁避免誤按）
function CourseStatusPanel({ course, onStatus }) {
  const HINT = {
    draft: '只有你看得到，學生看不到這門課。',
    published: '修課學生看得到這門課，可以看影片、提問與練習。',
    archived: '學生看不到這門課，影片、提問紀錄與修課名單都保留，之後可以重新發布。',
  }
  return (
    <section className="panel">
      <h3>課程狀態</h3>
      <p><span className={`badge ${course.status}`}>{COURSE_STATUS[course.status]}</span> <span className="muted small-inline">{HINT[course.status]}</span></p>
      <div className="row-actions">
        {course.status !== 'published' && <button onClick={() => onStatus('published')}>{course.status === 'archived' ? '重新發布' : '發布'}</button>}
        {course.status === 'published' && <button className="ghost" onClick={() => onStatus('draft')}>改回草稿</button>}
        {course.status !== 'archived' && (
          <button className="ghost" onClick={() => {
            if (window.confirm(`封存「${course.title}」？學生將看不到這門課，資料都會保留，之後可以重新發布。`)) onStatus('archived')
          }}>封存課程</button>
        )}
      </div>
    </section>
  )
}

// 刪除課程（手冊 FR-05）：有學生提問紀錄的課程不能刪，改用封存
function DeleteCoursePanel({ course }) {
  const navigate = useNavigate()
  const [plan, setPlan] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function check() {
    setError('')
    const res = await api(`/api/courses/${course.course_id}/delete-preview`)
    if (res.ok) setPlan(res.data.plan)
    else setError(errorMessage(res))
  }

  async function remove() {
    const lines = [
      `永久刪除課程「${course.title}」？無法復原。`,
      plan.videos_to_delete ? `・只在這門課的 ${plan.videos_to_delete} 支影片會連同逐字稿一起刪除（系統上傳到 YouTube 的也會刪除）` : '',
      plan.shared_videos ? `・也在其他課程的 ${plan.shared_videos} 支影片會保留，只從這門課移除` : '',
      plan.enrollment_count ? `・${plan.enrollment_count} 筆修課紀錄會刪除` : '',
    ].filter(Boolean)
    if (!window.confirm(lines.join('\n'))) return
    setBusy(true)
    const res = await api(`/api/courses/${course.course_id}`, { method: 'DELETE' })
    setBusy(false)
    if (res.ok) navigate('/teacher', { replace: true })
    else { setError(errorMessage(res)); check() }
  }

  return (
    <section className="panel danger-zone">
      <h3>刪除課程</h3>
      {!plan && (
        <p className="small">
          課程結束且不再需要時才刪除；只想暫停開放請用上方的「封存」。{' '}
          <button className="ghost" onClick={check}>檢查能否刪除</button>
        </p>
      )}
      {plan && plan.can_delete && (
        <div className="small">
          <p>
            刪除後：只在這門課的影片 {plan.videos_to_delete} 支會刪除、與其他課程共用的影片 {plan.shared_videos} 支保留、
            修課紀錄 {plan.enrollment_count} 筆刪除。這門課沒有學生提問紀錄。
          </p>
          <button className="danger" onClick={remove} disabled={busy}>{busy ? '刪除中…' : '永久刪除這門課'}</button>{' '}
          <button className="ghost" onClick={() => setPlan(null)} disabled={busy}>取消</button>
        </div>
      )}
      {plan && !plan.can_delete && (
        <p className="small">
          {plan.is_demo_course
            ? '這是展示課程（DEMO_COURSE_ID），新註冊的學生會自動加入，不能刪除。'
            : `這門課已有 ${plan.question_count} 筆學生提問紀錄，不能刪除（提問是學生的學習紀錄）；要停止開放請改用「封存」。`}
        </p>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  )
}

// 上傳影片：選一個檔案時可自訂標題；選 2～10 個檔案時建立批次逐檔上傳（手冊 FR-09），標題取檔名
function UploadPanel({ courseId, onUploaded }) {
  const fileRef = useRef(null)
  const [files, setFiles] = useState([])
  const [title, setTitle] = useState('')
  const [youtubeUrl, setYoutubeUrl] = useState('')
  const [subtitle, setSubtitle] = useState(null)      // 選填的字幕檔（.srt／.vtt）
  const subRef = useRef(null)
  const [language, setLanguage] = useState('zh')
  const [progress, setProgress] = useState(null)        // { index, total, ratio }
  const [message, setMessage] = useState(null)
  const busy = progress !== null

  function pick(e) {
    const picked = [...e.target.files]
    setMessage(null)
    const tooBig = picked.filter((f) => f.size > MAX_MB * 1024 * 1024)
    if (picked.length > MAX_FILES || tooBig.length > 0) {
      setMessage({ error: true, text: picked.length > MAX_FILES
        ? `一次最多 ${MAX_FILES} 支影片，你選了 ${picked.length} 支`
        : `以下檔案超過 ${MAX_MB} MB：${tooBig.map((f) => `${f.name}（${fmtSize(f.size)}）`).join('、')}` })
      e.target.value = ''
      setFiles([])
      return
    }
    setFiles(picked)
    if (picked.length === 1 && !title) setTitle(picked[0].name.replace(/\.[^.]+$/, ''))
  }

  function reset() {
    setFiles([])
    setTitle('')
    setYoutubeUrl('')
    setSubtitle(null)
    if (fileRef.current) fileRef.current.value = ''
    if (subRef.current) subRef.current.value = ''
  }

  async function submitOne() {
    const fd = new FormData()
    fd.append('file', files[0])
    fd.append('title', title)
    fd.append('speech_language', language)
    if (youtubeUrl.trim()) fd.append('youtube_url', youtubeUrl.trim())
    if (subtitle) fd.append('subtitle', subtitle)
    setProgress({ index: 0, total: 1, ratio: 0 })
    const res = await upload(`/api/courses/${courseId}/videos`, fd, (ratio) => setProgress({ index: 0, total: 1, ratio }))
    setProgress(null)
    if (res.ok) {
      setMessage({ error: false, text: res.data.duplicate
          ? '這支影片之前上傳過，已直接加入本課程，不會重新處理（語言沿用之前的設定，可在影片列表更改）。'
          : (youtubeUrl.trim() ? '上傳完成，已排入處理；網站會用你提供的 YouTube 影片播放。' : '上傳完成，已排入處理。')
            + (subtitle ? '逐字稿會直接使用你附的字幕檔，不做語音辨識。' : '') })
      reset()
      onUploaded()
    } else {
      setMessage({ error: true, text: errorMessage(res) })
    }
  }

  async function submitBatch() {
    const created = await api(`/api/courses/${courseId}/video-batches`, {
      method: 'POST', body: { files: files.map((f) => ({ name: f.name })), speech_language: language },
    })
    if (!created.ok) { setMessage({ error: true, text: errorMessage(created) }); return }
    const batchId = created.data.batch.batch_id
    let batch = created.data.batch
    let lost = 0
    onUploaded()
    for (let i = 0; i < files.length; i += 1) {
      const fd = new FormData()
      fd.append('file', files[i])
      setProgress({ index: i, total: files.length, ratio: 0 })
      const res = await upload(`/api/video-batches/${batchId}/items/${i + 1}`, fd,
        (ratio) => setProgress({ index: i, total: files.length, ratio }))
      if (res.ok) batch = res.data.batch
      else lost += 1          // 連線中斷等：該檔停在「等待上傳」，繼續下一檔
      onUploaded()
    }
    setProgress(null)
    const failed = batch.items.filter((it) => it.upload_status === 'failed').length
    const ok = files.length - failed - lost
    setMessage({ error: failed + lost > 0, text: `批次上傳結束：${ok} 支已加入課程`
      + (failed ? `，${failed} 支不合格` : '') + (lost ? `，${lost} 支因連線問題沒有傳成功` : '')
      + '。逐支結果見「最近的批次上傳」。' })
    reset()
  }

  async function submit(e) {
    e.preventDefault()
    if (files.length === 0) return
    setMessage(null)
    if (files.length === 1) await submitOne()
    else await submitBatch()
  }

  const totalSize = files.reduce((n, f) => n + f.size, 0)
  return (
    <section className="panel narrow">
      <h3>上傳影片</h3>
      <form onSubmit={submit} className="form">
        <label>影片檔（每支 {MAX_MB} MB 以內；可一次選 1～{MAX_FILES} 支）
          <FileInput inputRef={fileRef} accept="video/*" multiple onChange={pick} disabled={busy} chosen={files} buttonLabel="選擇影片檔" />
        </label>
        {files.length === 1 && (
          <>
            <label>標題<input maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} disabled={busy} /></label>
            <label>YouTube 連結（選填）
              <input type="url" inputMode="url" placeholder="https://www.youtube.com/watch?v=…" value={youtubeUrl}
                     onChange={(e) => setYoutubeUrl(e.target.value)} disabled={busy} />
              <span className="muted small">
                這支影片已經放在 YouTube 時填入：網站改用 YouTube 播放、不再另外上傳；語音辨識仍使用上面選的檔案，
                請確認兩者是同一支影片。只能填自己的或有權使用的影片，私人影片無法嵌入播放。
              </span>
            </label>
            <label>字幕檔（選填，.srt 或 .vtt）
              <FileInput inputRef={subRef} accept=".srt,.vtt" onChange={(e) => setSubtitle(e.target.files[0] || null)} disabled={busy} chosen={subtitle} buttonLabel="選擇字幕檔" />
              <span className="muted small">
                有字幕檔就直接當逐字稿，不做語音辨識。沒附也沒關係：影片內有字幕軌、或字幕燒在畫面上時，系統會自動讀取；
                都沒有才做語音辨識。YouTube 上的 CC 字幕不在影片檔裡，自己頻道的影片可以從 YouTube 工作室下載字幕檔後附在這裡。
              </span>
            </label>
          </>
        )}
        {files.length > 1 && (
          <div className="small">
            <p className="muted">批次上傳 {files.length} 支（共 {fmtSize(totalSize)}），標題使用檔名：</p>
            <ol className="file-list">{files.map((f) => <li key={f.name + f.size}>{f.name}（{fmtSize(f.size)}）</li>)}</ol>
          </div>
        )}
        <label>影片語言{files.length > 1 && '（整批相同）'}
          <select value={language} onChange={(e) => setLanguage(e.target.value)} disabled={busy}>
            {Object.entries(SPEECH_LANGUAGE).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          <span className="muted small">{SPEECH_LANGUAGE_HINT[language]}</span>
        </label>
        {busy && (
          <div className="progress" role="progressbar" aria-valuenow={Math.round(progress.ratio * 100)}>
            <div style={{ width: `${progress.ratio * 100}%` }} />
            <span>
              {progress.total > 1 && `第 ${progress.index + 1}／${progress.total} 支：`}
              {progress.ratio < 1 ? `上傳中 ${Math.round(progress.ratio * 100)}%` : '檢查影片中…'}
            </span>
          </div>
        )}
        {message && <p className={message.error ? 'error' : 'ok'}>{message.text}</p>}
        <div>
          <button type="submit" disabled={files.length === 0 || busy}>
            {files.length > 1 ? `上傳 ${files.length} 支` : '上傳'}
          </button>
        </div>
      </form>
    </section>
  )
}

// 把自己其他課程的既有影片掛到這門課（手冊 FR-11）：同一支影片多門課共用，不重新處理
function MountPanel({ courseId, onMounted, refreshKey }) {
  const [candidates, setCandidates] = useState(null)
  const [selected, setSelected] = useState('')
  const [message, setMessage] = useState(null)

  useEffect(() => {
    api(`/api/courses/${courseId}/mountable-videos`).then((res) => {
      if (res.ok) setCandidates(res.data.videos)
    })
  }, [courseId, refreshKey])

  if (!candidates) return null
  if (candidates.length === 0) {
    return (
      <section className="panel">
        <h3>加入既有影片</h3>
        <p className="muted">目前沒有可以加入的影片。你在其他課程上傳過的影片會出現在這裡，加入後不用重新上傳與辨識。</p>
      </section>
    )
  }

  async function mount(e) {
    e.preventDefault()
    if (!selected) return
    const res = await api(`/api/courses/${courseId}/videos/mount`, { method: 'POST', body: { video_id: Number(selected) } })
    if (res.ok) {
      setMessage({ error: false, text: `已加入「${res.data.video.title}」。` })
      setSelected('')
      onMounted()
    } else {
      setMessage({ error: true, text: errorMessage(res) })
    }
  }

  return (
    <section className="panel narrow">
      <h3>加入既有影片</h3>
      <form onSubmit={mount} className="form">
        <label>從其他課程選一支影片（不會重新上傳或重新處理）
          <select value={selected} onChange={(e) => { setSelected(e.target.value); setMessage(null) }}>
            <option value="">請選擇…</option>
            {candidates.map((v) => (
              <option key={v.video_id} value={v.video_id}>
                {v.title}{v.courses ? `（${v.courses}）` : ''}{v.status !== 'completed' ? `［${VIDEO_STATUS[v.status]}］` : ''}
              </option>
            ))}
          </select>
        </label>
        {message && <p className={message.error ? 'error' : 'ok'}>{message.text}</p>}
        <div><button type="submit" disabled={!selected}>加入課程</button></div>
      </form>
    </section>
  )
}

// player：這支影片正在預覽時為 { start, n }；playAt(id, 秒數) 展開播放器並從該秒開始（逐字稿點段落也用它）
function VideoRow({ video: v, courseId, onChanged, ytReady, player, playAt, onClosePlayer }) {
  const { user } = useAuth()
  const [segments, setSegments] = useState(null)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const canDelete = user && (user.role === 'admin' || user.user_id === v.uploaded_by)

  // 移出這門課（解除掛載，影片本身保留）或刪除影片（所有課程都移除）
  async function manage(action) {
    if (action === 'unmount') {
      if (!window.confirm(`把「${v.title}」移出這門課程？影片本身與其他課程不受影響。`)) return
      const res = await api(`/api/courses/${courseId}/videos/${v.video_id}`, { method: 'DELETE' })
      if (res.ok) onChanged()
      else setError(errorMessage(res))
    } else if (action === 'delete') {
      const others = v.course_count > 1 ? `\n這支影片也在其他 ${v.course_count - 1} 門課程，會一起移除。` : ''
      const yt = !v.youtube_video_id ? '' : v.youtube_linked
        ? '\n（YouTube 上的影片是你提供的連結，不會被刪除。）' : '\nYouTube 上的影片也會一併刪除。'
      if (!window.confirm(`永久刪除「${v.title}」？逐字稿、觀看紀錄會一起刪除，無法復原。${others}${yt}\n（學生過去的提問紀錄會保留。）`)) return
      const res = await api(`/api/videos/${v.video_id}`, { method: 'DELETE' })
      if (res.ok) onChanged()
      else setError(errorMessage(res))
    }
  }

  async function retry() {
    const res = await api(`/api/videos/${v.video_id}/retry`, { method: 'POST' })
    if (res.ok) onChanged()
    else setError(errorMessage(res))
  }

  // 重新辨識：可選同一種語言（套用新的辨識設定），也可改語言（上傳時選錯）
  async function retranscribe(value) {
    let body, what
    if (value.startsWith('mode:')) {
      const mode = value.slice(5)
      body = { transcript_mode: mode }
      what = mode === 'speech' ? '不用字幕，改用語音辨識重新產生逐字稿' : '改成有字幕先用字幕，並重新產生逐字稿'
    } else {
      body = { speech_language: value }
      what = value === v.speech_language ? `以「${SPEECH_LANGUAGE[value]}」重新產生逐字稿` : `改成「${SPEECH_LANGUAGE[value]}」並重新產生逐字稿`
    }
    if (!window.confirm(`${what}？目前的逐字稿會被刪除。`)) return
    const res = await api(`/api/videos/${v.video_id}`, { method: 'PATCH', body })
    if (res.ok) { setSegments(null); setOpen(false); setError(''); onChanged() }
    else setError(errorMessage(res))
  }

  async function extractSlides() {
    const what = v.slides_status ? '重新擷取投影片文字' : '擷取投影片文字'
    if (!window.confirm(`${what}？系統會在畫面切換時擷取畫面，送到 Google Gemini 讀出投影片文字（逐字稿保留不動）。\n處理期間（數分鐘）這支影片暫時無法提問。`)) return
    const res = await api(`/api/videos/${v.video_id}/slides`, { method: 'POST' })
    if (res.ok) { setSegments(null); setOpen(false); setError(''); onChanged() }
    else setError(errorMessage(res))
  }

  async function toggle() {
    if (!open && segments === null) {
      const res = await api(`/api/videos/${v.video_id}/segments`)
      if (!res.ok) { setError(errorMessage(res)); return }
      setSegments(res.data.segments)
    }
    setOpen(!open)
  }

  const rowRef = useRef(null)
  // 逐字稿點段落：展開（或重新載入）播放器從該時間點播放，並捲回播放器
  function seekTo(sec) {
    playAt(v.video_id, sec)
    requestAnimationFrame(() => rowRef.current?.querySelector('.teacher-player, .video-head')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  return (
    <li ref={rowRef}>
      <div className="video-head">
        {v.status === 'completed' && (
          <button className={`play-btn ${player ? 'on' : ''}`} aria-expanded={!!player}
                  aria-label={player ? `收起 ${v.title} 的播放器` : `播放 ${v.title}`} title={player ? '收起播放器' : '播放'}
                  onClick={() => (player ? onClosePlayer() : playAt(v.video_id, 0))}>
            {player ? '■' : '▶'}
          </button>
        )}
        <strong>{v.title}</strong>
        <span className={`badge ${v.status}`}>{VIDEO_STATUS[v.status]}</span>
        {v.duration_sec && <span className="muted small-inline">{fmtTime(v.duration_sec)}</span>}
        {v.transcript_source && (
          <span className="src-tag" title="逐字稿的來源">逐字稿：{TRANSCRIPT_SOURCE[v.transcript_source]}</span>
        )}
        <span className="muted small-inline">
          {SPEECH_LANGUAGE[v.speech_language]}
          {languageNote(v)}
        </span>
        <span className="spacer" />
        {v.segment_count > 0 && (
          <button className="ghost" onClick={toggle}>
            {open ? '收起逐字稿' : `逐字稿（${v.segment_count - v.slide_count} 段${v.slide_count > 0 ? `＋投影片 ${v.slide_count} 張` : ''}）`}
          </button>
        )}
        {v.status === 'failed' && <button onClick={retry}>重試</button>}
        <RowMenu label="更多操作" items={[
          ...((v.status === 'completed' || v.status === 'failed') ? [
            { heading: '重新產生逐字稿（目前的會刪除）' },
            ...Object.entries(SPEECH_LANGUAGE).map(([k, label]) => ({
              label: k === v.speech_language ? `以${label}重新辨識（目前的語言）` : `改成${label}重新辨識`, onClick: () => retranscribe(k),
            })),
            v.transcript_mode === 'speech'
              ? { label: '改回「有字幕先用字幕」', onClick: () => retranscribe('mode:auto') }
              : { label: '不用字幕，一律語音辨識', onClick: () => retranscribe('mode:speech') },
          ] : []),
          ...(v.status === 'completed' && v.source_type === 'upload' ? [
            { heading: '投影片文字' },
            { label: v.slides_status === 'done' ? `重新擷取（目前 ${v.slide_count} 張）`
                : v.slides_status === 'none' ? '重新擷取（上次沒有找到投影片）'
                : v.slides_status === 'failed' ? '重新擷取（上次失敗）' : '擷取投影片文字（尚未擷取）', onClick: extractSlides },
          ] : []),
          ...((v.course_count > 1 || (canDelete && v.status !== 'processing')) ? [{ heading: '影片' }] : []),
          ...(v.course_count > 1 ? [{ label: '移出這門課程', onClick: () => manage('unmount') }] : []),
          ...(canDelete && v.status !== 'processing' ? [{ label: '刪除影片', danger: true, onClick: () => manage('delete') }] : []),
        ]} />
      </div>
      {player && (
        <div className="teacher-player">
          <div className="player-box">
            <ClipPlayer key={`${v.video_id}-${player.n}`} videoId={v.video_id} start={player.start} courseId={courseId} />
          </div>
          <p className="muted small">預覽不會計入學生觀看統計；按標題左邊的 ■ 收起{v.segment_count > 0 && '，打開逐字稿點任一段可跳到該時間點'}。</p>
        </div>
      )}
      {v.status === 'processing' && <p className="muted small">正在辨識語音與建立索引，長影片需要數分鐘。</p>}
      {v.status === 'failed' && <p className="error small">{v.error_message || '處理失敗'}</p>}
      {v.status === 'completed' && v.slides_status === 'none' && <p className="muted small">畫面中沒有辨識到投影片文字，問答只使用逐字稿。</p>}
      {v.status === 'completed' && v.slides_status === 'failed' && (
        <p className="error small">投影片文字擷取失敗（{v.slides_error || '未知原因'}），問答只使用逐字稿；可按「重新擷取投影片」再試。</p>
      )}
      {v.segment_count > 0 && v.embedded_count < v.segment_count && v.status !== 'processing' && (
        <p className="muted small">已向量化 {v.embedded_count}／{v.segment_count} 段</p>
      )}
      <YouTubeStatus video={v} ready={ytReady} onChanged={onChanged} onError={setError} />
      {error && <p className="error small">{error}</p>}
      {open && segments && (
        <ol className="transcript">
          {segments.map((s) => (
            <li key={s.seq}>
              <button className="seg-btn" title={`從 ${fmtTime(s.start_sec)} 開始播放`}
                      disabled={v.status !== 'completed'} onClick={() => seekTo(s.start_sec)}>
                <span className="ts">{fmtTime(s.start_sec)}</span>
                {s.source === 'slide' && <span className="lang">投影片</span>}
                {v.speech_language === 'mixed' && s.source !== 'slide' && s.language && <span className="lang">{SEGMENT_LANGUAGE[s.language]}</span>}
                {s.text}
              </button>
            </li>
          ))}
        </ol>
      )}
    </li>
  )
}

// YouTube 自動上傳狀態（手冊圖 7-4-9）：上傳結果不影響影片處理狀態，網站在上傳完成前播放主機上的檔案
const YT_MAX_ATTEMPTS = 3

function YouTubeStatus({ video: v, ready, onChanged, onError }) {
  const yu = v.youtube_upload
  const [busy, setBusy] = useState(false)

  async function upload() {
    setBusy(true)
    const res = await api(`/api/videos/${v.video_id}/youtube`, { method: 'POST' })
    setBusy(false)
    if (res.ok) onChanged()
    else onError(errorMessage(res))
  }

  if (v.youtube_linked) {
    return (
      <p className="small yt-line">
        YouTube：使用你提供的連結{' '}
        <a href={`https://youtu.be/${v.youtube_video_id}`} target="_blank" rel="noreferrer">開啟</a>
      </p>
    )
  }
  if (v.youtube_video_id) {
    return (
      <p className="small yt-line">
        YouTube：已上傳{yu?.privacy_status === 'unlisted' && '（不公開）'}{' '}
        <a href={`https://youtu.be/${v.youtube_video_id}`} target="_blank" rel="noreferrer">開啟</a>
        {yu?.privacy_status === 'private' && (
          <span className="error">　YouTube 把影片設成「私人」，無法嵌入播放，網站會繼續播放主機上的檔案。</span>
        )}
      </p>
    )
  }
  if (yu?.status === 'pending') return <p className="muted small yt-line">YouTube：等待上傳</p>
  if (yu?.status === 'uploading') return <p className="muted small yt-line">YouTube：上傳中…</p>
  if (yu?.status === 'failed') {
    const canRetry = ready && yu.retryable && yu.attempt_count < YT_MAX_ATTEMPTS
    return (
      <p className="small yt-line">
        <span className="error">YouTube 上傳失敗：{yu.error}</span>{' '}
        {canRetry && <button className="ghost small-btn" onClick={upload} disabled={busy}>重試上傳</button>}
        {!yu.retryable && <span className="muted">（需由管理員到 YouTube Studio 確認）</span>}
      </p>
    )
  }
  if (ready && v.status === 'completed' && v.source_type === 'upload') {
    return (
      <p className="small yt-line">
        <button className="ghost small-btn" onClick={upload} disabled={busy}>{busy ? '排入中…' : '上傳到 YouTube'}</button>
        <span className="muted">　以「不公開」上傳，學生在網站上用 YouTube 播放</span>
      </p>
    )
  }
  return null
}

// 只有實際辨識出的語言和老師選的不一樣時才補充說明（例如選中文卻辨識出英文）
const EXPECTED_LANGS = { zh: ['zh'], en: ['en'], mixed: ['zh', 'en'] }
function languageNote(v) {
  const found = v.detected_languages || []
  const expected = EXPECTED_LANGS[v.speech_language] || []
  if (found.length === 0 || (found.length === expected.length && found.every((l) => expected.includes(l)))) return null
  return `（實際辨識出：${found.map((l) => SEGMENT_LANGUAGE[l]).join('、')}）`
}

// 影片列的「更多操作」選單：按鈕展開，點外面或按 Esc 收起
function RowMenu({ label, items }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const close = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !ref.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [open])
  if (!items.some((it) => it.onClick)) return null
  return (
    <div className="row-menu" ref={ref}>
      <button className="ghost" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{label} ▾</button>
      {open && (
        <div className="row-menu-list" role="menu">
          {items.map((it, i) => (it.heading
            ? <div key={i} className="row-menu-heading">{it.heading}</div>
            : <button key={i} role="menuitem" className={it.danger ? 'danger' : ''}
                      onClick={() => { setOpen(false); it.onClick() }}>{it.label}</button>))}
        </div>
      )}
    </div>
  )
}
