import { useEffect, useRef, useState } from 'react'
import { api, errorMessage } from '../api.js'
import { fmtTime } from '../labels.js'
import { AskPanel } from '../pages/AskPage.jsx'
import ClipPlayer from '../pages/ClipPlayer.jsx'
import PracticeHome, { PracticeSetPage } from '../pages/PracticePage.jsx'
import QuizHome from '../pages/QuizPage.jsx'
import TeachHome, { TeachSession } from '../pages/TeachPage.jsx'
import { recallCampus, rememberCampus } from './campusMemory.js'

const ACTIVITY_NAMES = {
  video: '課程影片', ask: 'AI 提問', teach: '教 AI 學弟', quiz: '觀念測驗', practice: 'SQL 實作',
}

function ResumeVideo({ courseId, videoId, visitKey }) {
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
      <ClipPlayer videoId={videoId} courseId={courseId} start={start} onPosition={recordPosition} />
    </>
  )
}

function CampusVideo({ courseId, initialVideo, visitKey, active }) {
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
      {active && selected && <ResumeVideo key={selected.video_id} courseId={courseId} videoId={selected.video_id} visitKey={visitKey} />}
      {!selected && !loadError && <p className="muted">{loaded ? '目前沒有可播放的課程影片。' : '載入影片清單中…'}</p>}
    </div>
  )
}

export default function WorldActivities({ active, opened, courseId, firstVideo, visitKey, onClose }) {
  const title = useRef(null)
  const [sessionId, setSessionId] = useState(() => recallCampus(visitKey).teachSession ?? null)
  const [practiceId, setPracticeId] = useState(() => recallCampus(visitKey).practiceSet ?? null)

  function openLesson(id) {
    setSessionId(id)
    rememberCampus(visitKey, { teachSession: id })
  }

  function openPractice(id) {
    setPracticeId(id)
    rememberCampus(visitKey, { practiceSet: id })
  }
  const [clip, setClip] = useState(null)

  useEffect(() => {
    if (!active) return
    const heading = title.current
    heading.focus({ preventScroll: true })
    if (heading.getBoundingClientRect().bottom > window.innerHeight) heading.scrollIntoView({ block: 'start' })
  }, [active])

  function playClip(source) {
    if (!source?.video_id) return
    setClip({ source, activity: active })
  }

  function close() {
    setClip(null)
    onClose()
  }

  const citation = active && clip?.activity === active ? clip.source : null

  return (
    <section className="world-scene world-activity" hidden={!active} data-campus-activity aria-labelledby="campus-activity-title">
      <div className="world-activity-header">
        <h2 id="campus-activity-title" ref={title} tabIndex={-1}>{ACTIVITY_NAMES[active]}</h2>
        <button type="button" className="ghost" onClick={close}>關閉活動</button>
      </div>
      {citation && (
        <div className="world-citation">
          <div className="world-activity-header">
            <strong>{citation.video_title} · {fmtTime(citation.start_sec ?? 0)}</strong>
            <button type="button" className="ghost" onClick={() => setClip(null)}>關閉片段</button>
          </div>
          <ClipPlayer key={`${citation.video_id}:${citation.start_sec}`} videoId={citation.video_id}
            start={Number(citation.start_sec) || 0} courseId={courseId} />
        </div>
      )}
      {opened.includes('video') && <div className="world-activity-content" hidden={active !== 'video'}>
        <CampusVideo courseId={courseId} initialVideo={firstVideo} visitKey={visitKey} active={active === 'video'} />
      </div>}
      {opened.includes('ask') && <div className="world-activity-content" hidden={active !== 'ask'}>
        <AskPanel courseId={courseId} onPlay={playClip} compact />
      </div>}
      {opened.includes('teach') && <div className="world-activity-content" hidden={active !== 'teach'}>
        {sessionId
          ? <TeachSession key={sessionId} embeddedSessionId={sessionId} onBack={() => openLesson(null)} onPlayClip={playClip} />
          : <TeachHome embeddedCourseId={courseId} onOpenSession={openLesson} />}
      </div>}
      {opened.includes('quiz') && <div className="world-activity-content" hidden={active !== 'quiz'}>
        <QuizHome embeddedCourseId={courseId} onPlayClip={playClip} />
      </div>}
      {opened.includes('practice') && <div className="world-activity-content" hidden={active !== 'practice'}>
        {practiceId
          ? <PracticeSetPage key={practiceId} embeddedSetId={practiceId} onBack={() => openPractice(null)} onPlayClip={playClip} />
          : <PracticeHome embeddedCourseId={courseId} onOpenSet={openPractice} />}
      </div>}
    </section>
  )
}
