import { useEffect, useRef, useState } from 'react'
import { api, errorMessage } from '../api.js'
import { fmtTime } from '../labels.js'
import { AskPanel } from '../pages/AskPage.jsx'
import ClipPlayer from '../pages/ClipPlayer.jsx'
import PracticeHome, { PracticeSetPage } from '../pages/PracticePage.jsx'
import QuizHome from '../pages/QuizPage.jsx'
import TeachHome, { TeachSession } from '../pages/TeachPage.jsx'
import { recallCampus, rememberCampus } from './campusMemory.js'
import { IconChevron } from '../icons.jsx'

const ACTIVITY_NAMES = {
  video: '課程影片', ask: 'AI 提問', teach: '向小傅解說', quiz: '觀念測驗', practice: 'SQL 實作',
}

function ResumeVideo({ courseId, videoId, visitKey, onComplete }) {
  const [start] = useState(() => recallCampus(visitKey).videoTimes?.[videoId] ?? 0)
  const lastSaved = useRef(start)
  const resumed = useRef(start === 0)

  function recordPosition(time) {
    const seconds = Math.max(0, Math.floor(time))
    // Ignore a player's initial zero while it is seeking to a saved position.
    if (!resumed.current && seconds < start - 1) return
    resumed.current = true
    if (seconds === lastSaved.current) return
    lastSaved.current = seconds
    const times = recallCampus(visitKey).videoTimes ?? {}
    rememberCampus(visitKey, { videoTimes: { ...times, [videoId]: seconds } })
  }

  return (
    <>
      {start > 0 && <p className="muted small">上次觀看位置 · {fmtTime(start)}</p>}
      <ClipPlayer videoId={videoId} courseId={courseId} start={start} onPosition={recordPosition}
        onRecorded={(completed) => { if (completed) onComplete() }} />
    </>
  )
}

function CampusVideo({ courseId, initialVideo, visitKey, active, onComplete }) {
  const [videos, setVideos] = useState(() => initialVideo ? [initialVideo] : [])
  const [chosen, setChosen] = useState(() => recallCampus(visitKey).videoId)
  const [loadError, setLoadError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const selected = videos.find((video) => video.video_id === chosen) ?? (loaded || !chosen ? videos[0] : null)

  useEffect(() => {
    let current = true
    api(`/api/courses/${courseId}/videos`).then((result) => {
      if (!current) return
      if (result.ok) setVideos(result.data.videos.filter((video) => video.status === 'completed'))
      else setLoadError(errorMessage(result))
      setLoaded(true)
    })
    return () => { current = false }
  }, [courseId])

  return (
    <div className="campus-video">
      {selected && (
        <label>選擇影片
          <select value={selected.video_id} title={selected.title} onChange={(event) => {
            const videoId = Number(event.target.value)
            setChosen(videoId)
            rememberCampus(visitKey, { videoId })
          }}>
            {videos.map((video) => <option key={video.video_id} value={video.video_id}>{video.title}</option>)}
          </select>
        </label>
      )}
      {loadError && <p className="error" role="alert">{loadError}</p>}
      {active && selected && <ResumeVideo key={selected.video_id} courseId={courseId} videoId={selected.video_id}
        visitKey={visitKey} onComplete={onComplete} />}
      {!selected && !loadError && <p className="muted">{loaded ? '目前沒有可播放的課程影片。' : '載入影片清單中…'}</p>}
    </div>
  )
}

// 每個活動需要課程的哪種資源（對應 /api/courses/:id/world 的 resources）
const NEEDS = { video: 'video', ask: 'ai_ready', teach: 'ai_ready', quiz: 'quiz', practice: 'practice' }
const ACTIVITY_ORDER = ['video', 'ask', 'teach', 'quiz', 'practice']

// 全部課程模式：開活動前先選課程（只列有這項活動的課）
function CoursePicker({ courses, onPick }) {
  return (
    <div className="world-course-picker">
      <p>要用哪一門課？</p>
      <div className="world-activities">
        {courses.map((c) => (
          <button key={c.course_id} type="button" className="world-action" onClick={() => onPick(c.course_id)}>
            <span><strong>{c.title}</strong>{c.teacher?.name && <small>授課教師・{c.teacher.name}</small>}</span>
            <IconChevron size={18} />
          </button>
        ))}
      </div>
    </div>
  )
}

// 單一活動的內容；狀態（進行中的教 AI 學弟、練習題組）記在該課程自己的地圖紀錄裡
// launch：地圖對話直接帶進來的內容（{ id: 'teach', sessionId, n } 或 { id: 'ask', text, n }）
function ActivityBody({ id, courseId, firstVideo, visitKey, active, onPlayClip, launch, onOutcome, speaker }) {
  const [sessionId, setSessionId] = useState(() => recallCampus(visitKey).teachSession ?? null)
  const [practiceId, setPracticeId] = useState(() => recallCampus(visitKey).practiceSet ?? null)

  function openLesson(next) {
    setSessionId(next)
    rememberCampus(visitKey, { teachSession: next })
  }

  function openPractice(next) {
    setPracticeId(next)
    rememberCampus(visitKey, { practiceSet: next })
  }

  // 對話裡按「教小傅這題」：直接打開那一次練習（每次 launch.n 不同就換一次）
  const [seenLaunch, setSeenLaunch] = useState(null)
  if (id === 'teach' && launch?.id === 'teach' && launch.n !== seenLaunch) {
    setSeenLaunch(launch.n)
    setSessionId(launch.sessionId)
  }

  if (id === 'video') return <CampusVideo courseId={courseId} initialVideo={firstVideo} visitKey={visitKey} active={active} onComplete={onOutcome} />
  if (id === 'ask') return <AskPanel courseId={courseId} onPlay={onPlayClip} compact
    speaker={speaker} starter={launch?.id === 'ask' ? launch : null} onAnswer={onOutcome} />
  if (id === 'teach') {
    return sessionId
      ? <TeachSession key={sessionId} embeddedSessionId={sessionId} onBack={() => openLesson(null)} onPlayClip={onPlayClip} onFinished={onOutcome} inDialogue />
      : <TeachHome embeddedCourseId={courseId} onOpenSession={openLesson} inDialogue />
  }
  if (id === 'quiz') return <QuizHome embeddedCourseId={courseId} onPlayClip={onPlayClip} onAnswer={onOutcome} inDialogue />
  return practiceId
    ? <PracticeSetPage key={practiceId} embeddedSetId={practiceId} onBack={() => openPractice(null)} onPlayClip={onPlayClip} onAnswer={onOutcome} />
    : <PracticeHome embeddedCourseId={courseId} onOpenSet={openPractice} />
}

// courses：全部課程模式時傳入各課的地圖資料；單一課程時為 undefined
export default function WorldActivities({ active, opened, courseId, courses, firstVideo, visitKey, onClose, launch = null, onOutcome, speaker }) {
  const title = useRef(null)
  const all = Boolean(courses)
  const [picks, setPicks] = useState({})   // 全部課程模式：每個活動選了哪一門課（重新整理後會再問一次）
  const [clip, setClip] = useState(null)
  const [dismissedLaunch, setDismissedLaunch] = useState(null)
  const [previousActivity, setPreviousActivity] = useState(active)
  if (active !== previousActivity) {
    setPreviousActivity(active)
    setClip(null)
  }

  useEffect(() => {
    if (!active || active === 'ask') return
    const heading = title.current
    heading.focus({ preventScroll: true })
    if (heading.getBoundingClientRect().bottom > window.innerHeight) heading.scrollIntoView({ block: 'start' })
  }, [active])

  const eligible = (id) => (courses ?? []).filter((c) => c.resources[NEEDS[id]])
  const courseOf = (id) => {
    if (!all) return courseId
    return eligible(id).find((c) => c.course_id === picks[id]) ?? null
  }
  const keyOf = (cid) => (all ? visitKey.replace(/:all$/, `:${cid}`) : visitKey)

  function pick(id, cid) {
    setPicks((current) => ({ ...current, [id]: cid }))
    setClip(null)
  }

  function playClip(source) {
    if (!source?.video_id) return
    setClip({ source, activity: active })
  }

  function close() {
    setClip(null)
    setDismissedLaunch(launch)
    onClose()
  }

  const openingCitation = active === 'video' && launch?.clip && dismissedLaunch !== launch ? launch.clip : null
  const citation = openingCitation || (active && clip?.activity === active ? clip.source : null)
  const citationCourse = all ? courseOf(active)?.course_id : courseId

  return (
    <section className="novel-activity" hidden={!active} data-campus-activity aria-labelledby="campus-activity-title">
      <h3 className="novel-screen-reader" id="campus-activity-title" ref={title} tabIndex={-1}>{ACTIVITY_NAMES[active]}</h3>
      {ACTIVITY_ORDER.filter((id) => opened.includes(id)).map((id) => {
        const course = courseOf(id)
        const cid = all ? course?.course_id : courseId
        return (
          <div key={id} className="world-activity-content" hidden={active !== id || Boolean(id === 'video' && openingCitation)}>
            {all && course && (
              <p className="world-course-chosen">
                課程：<strong>{course.title}</strong>
                {eligible(id).length > 1 && <button type="button" className="linkish" onClick={() => pick(id, null)}>換一門課</button>}
              </p>
            )}
            {cid
              ? <ActivityBody key={cid} id={id} courseId={cid} visitKey={keyOf(cid)} active={active === id && !openingCitation} onPlayClip={playClip}
                  firstVideo={all ? course.resources.video : firstVideo} launch={launch} speaker={speaker}
                  onOutcome={(outcome) => onOutcome?.(id, outcome == null ? null : outcome === 'wrong' ? 'wrong' : 'done')} />
              : <CoursePicker courses={eligible(id)} onPick={(next) => pick(id, next)} />}
          </div>
        )
      })}
      {citation && citationCourse && (
        <div className="world-citation">
          <div className="world-activity-header">
            <strong>{citation.video_title} · {fmtTime(citation.start_sec ?? 0)}</strong>
            <button type="button" className="ghost" onClick={() => {
              setClip(null)
              setDismissedLaunch(launch)
            }}>收起影片</button>
          </div>
          <ClipPlayer key={`${citation.video_id}:${citation.start_sec}`} videoId={citation.video_id}
            start={Number(citation.start_sec) || 0} courseId={citationCourse} />
        </div>
      )}
      <button type="button" className="linkish novel-activity-back" onClick={close}>結束這個話題</button>
    </section>
  )
}
