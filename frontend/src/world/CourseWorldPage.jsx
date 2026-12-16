import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { ROLE_HOME, useAuth } from '../auth.jsx'
import { animationAppearance } from './animationAppearance.js'
import DialogueTheatre, { DialogueArt, TypedDialogue } from './DialogueTheatre.jsx'
import { CoinToast } from '../pages/CoinBadge.jsx'
import { IconChat, IconCheck, IconChevron, IconCode, IconDown, IconPlay, IconTeach } from '../icons.jsx'
import { Layout } from '../pages/Dashboard.jsx'
import CampusMap from './CampusMap.jsx'
import CampusPlaces, { PlaceIcon } from './CampusPlaces.jsx'
import { CAMPUS_PLACES } from './campusPlaces.js'
import WorldActivities from './WorldActivities.jsx'
import StoryScene from './StoryScene.jsx'
import { STORY_HOME } from './storyMeta.js'
import { recallCampus, rememberCampus } from './campusMemory.js'
import { fitLine, getScene, getStep } from './story.js'
import { returnLine, topicLine } from './dialogueTopics.js'
import { fmtTime, stripCitations } from '../labels.js'
import { sfx, useMusic } from '../audio/index.js'
import { announceReward } from '../coins.js'
import './world.css'
import './map-controls.css'
import './map-layout-fixes.css'


function sceneLink(scene, step) {
  const params = new URLSearchParams({ scene })
  if (step) params.set('step', step)
  return `?${params}`
}

function activitiesFor(resources) {
  return {
    video: resources.video && {
      label: '播放課程影片', id: 'video',
      description: resources.video.title,
    },
    ask: resources.ai_ready && { label: '在地圖中提問', id: 'ask' },
    teach: resources.ai_ready && { label: '向小傅解說', id: 'teach' },
    quiz: resources.quiz && { label: '做觀念測驗', id: 'quiz' },
    practice: resources.practice && { label: '做 SQL 練習', id: 'practice' },
  }
}

// 學習活動按鈕的圖示（與校園地點按鈕一致都有圖示）
const ACTIVITY_ICONS = { video: IconPlay, ask: IconChat, teach: IconTeach, quiz: IconCheck, practice: IconCode }

const ACTIVITY_SCENES = { ask: 'library', video: 'library', quiz: 'studio', practice: 'studio', teach: 'plaza' }
const ACTIVITY_LINES = {
  ask: '想問什麼？用你的話說，我陪你找課程裡有關的地方。',
  video: '我把影片找出來了。看到想多聊的地方，回來找我聊。',
  quiz: '來，我們一題一題看。先想想你會怎麼選。',
  practice: '試試你的做法。把查詢寫下來，我們一起看結果。',
  teach: '換你跟我說吧。先挑一個主題，或接著上次沒講完的地方。',
}
// 在對話框裡作答後，主持人直接用對話回應（大字），下面的方框只放答案、解析和影片
const ACTIVITY_REACTIONS = {
  quiz: {
    done: '對，就是這樣！把你剛才判斷的那個條件記下來，下一題也用得上。',
    wrong: '差一點。這題很多人都會選錯，你先看看下面的解析，再回影片那段對照一下。',
  },
  practice: {
    done: '跑出來了！換一組資料再試一次，看看你的做法是不是一樣站得住。',
    wrong: '結果跟預期不太一樣。別急，先挑一筆資料手算，看看差在第幾步。',
  },
}

// 對話裡的題目（老師抽考、驗收，阿棠的看完檢查）：選擇或是非題，點一下就作答。
// 沿用觀念測驗的作答 API，所以也會記在觀念測驗的作答紀錄裡。
function DialogueQuiz({ quiz, onActivity, onAnswered, paused, speaker }) {
  const q = quiz.question
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const options = q.qtype === 'truefalse'
    ? [['true', '是（正確）'], ['false', '否（錯誤）']]
    : (q.options ?? []).map((text, index) => [String(index), text])

  async function answer(value) {
    if (busy || result) return
    setBusy(true)
    setError('')
    const body = quiz.teachCheck ? { answer: value, teach_check: quiz.teachCheck } : { answer: value }
    const res = await api(`/api/quiz/questions/${q.question_id}/answer`, { method: 'POST', body })
    setBusy(false)
    if (!res.ok) { setError(errorMessage(res)); return }
    sfx(res.data.is_correct ? 'correct' : 'wrong')
    if (res.data.reward) announceReward(res.data.reward)     // 老師驗收答對的學分幣
    setResult({ ...res.data, picked: value })
    onAnswered?.(quiz, res.data)
  }

  const resultBox = useRef(null)
  useEffect(() => {          // 作答後把回饋捲進對話框可見範圍，不然只看得到自己選的答案
    if (!result) return
    const frame = requestAnimationFrame(() => resultBox.current?.scrollIntoView({
      block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    }))
    return () => cancelAnimationFrame(frame)
  }, [result])
  const start = Math.floor(Number(result?.start_sec) || 0)
  return (
    <div className="dialogue-quiz">
      <p className="dialogue-quiz-prompt">{q.prompt}</p>
      <div className="dialogue-quiz-options" role="group" aria-label="作答">
        {options.map(([value, text]) => (
          <button key={value} type="button" disabled={busy || Boolean(result)} onClick={() => answer(value)}
            data-state={result && result.picked === value ? (result.is_correct ? 'right' : 'wrong') : undefined}>
            {text}
          </button>
        ))}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {result && (
        <div ref={resultBox} className="dialogue-quiz-result" data-correct={result.is_correct ? 'true' : 'false'} role="status">
          <strong>{result.is_correct ? '答對了' : '還不對'}</strong>
          {!result.is_correct && result.answer_text && <p>正確答案：{result.answer_text}</p>}
          {stripCitations(result.explanation) && <p className="muted">解析：{stripCitations(result.explanation)}</p>}
          <div className="dialogue-quiz-next">
            {result.video_id && (
              <button type="button" className="linkish" onClick={() => onActivity('video', {
                id: 'video', clip: { video_id: result.video_id, video_title: result.video_title, start_sec: start },
              })} title={result.video_title} aria-label={`看影片「${result.video_title}」${fmtTime(start)} 的解說`}>
                ▶ 看影片解說 {fmtTime(start)}
              </button>
            )}
            {!result.is_correct && quiz.wrongActivity && (
              <button type="button" className="linkish" onClick={() => onActivity(quiz.wrongActivity)}>再看一次影片</button>
            )}
            {!result.is_correct && quiz.wrongScene && <Link to={sceneLink(quiz.wrongScene)}>去圖書館找阿棠</Link>}
          </div>
        </div>
      )}
    </div>
  )
}

function SceneDialogue({ scene, line, cast, activities, focusOnEntry, onActivity, onClose, switchCourse,
  onAction, onAsk, onQuizAnswered, actionState, onBranch, activityReturn, active, liveOutcome, stories = [], onStory, children }) {
  const title = useRef(null)
  const textbox = useRef(null)
  const [textHidden, setTextHidden] = useState(false)
  const [picking, setPicking] = useState(false)
  const [reaction, setReaction] = useState(null)
  const [confirmAssignment, setConfirmAssignment] = useState(null)
  const followUp = activityReturn && returnLine(activityReturn)
  const speaker = active || picking || followUp ? scene.host : line.speaker
  const liveLine = active && liveOutcome?.id === active && ACTIVITY_REACTIONS[active]?.[liveOutcome.outcome]
  const spokenText = active ? liveLine || ACTIVITY_LINES[active] : picking
    ? `要換到哪一門課？現在是「${switchCourse.currentLabel}」。` : followUp ?? line.text
  const reactionText = !active && !picking && !followUp && reaction && reaction.quiz === line.quiz
    ? reaction.correct ? line.quiz.right : line.quiz.wrong
    : null
  const voicePaused = textHidden
  useEffect(() => { sfx('open'); return () => sfx('close') }, [])
  useEffect(() => {
    if (!focusOnEntry) return
    title.current.focus({ preventScroll: true })
    textbox.current?.scrollTo({ top: 0 })
  }, [scene, line, focusOnEntry, followUp, active])

  // 手機輸入鍵盤打開時（只縮小 visual viewport、不縮版面），對話框跟著抬到鍵盤上方，
  // 高度也限制在鍵盤上方剩下的空間，正在輸入的欄位捲進對話框可見範圍
  useEffect(() => {
    const viewport = window.visualViewport
    const box = textbox.current
    if (!viewport || !box) return
    let frame
    function fit() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const keyboard = Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop))
        const typing = keyboard > 80 && box.contains(document.activeElement)
        box.toggleAttribute('data-keyboard', typing)
        box.style.setProperty('--keyboard-inset', typing ? `${keyboard}px` : '0px')
        box.style.setProperty('--keyboard-room', typing ? `${Math.round(viewport.height)}px` : '100dvh')
        if (typing) document.activeElement.scrollIntoView({ block: 'nearest' })
      })
    }
    viewport.addEventListener('resize', fit)
    viewport.addEventListener('scroll', fit)
    box.addEventListener('focusin', fit)
    box.addEventListener('focusout', fit)
    return () => {
      cancelAnimationFrame(frame)
      viewport.removeEventListener('resize', fit)
      viewport.removeEventListener('scroll', fit)
      box.removeEventListener('focusin', fit)
      box.removeEventListener('focusout', fit)
    }
  }, [])

  const links = line.activities?.map((id) => activities[id]).filter(Boolean)
  const outcome = activityReturn
    ? activityReturn.outcome
    : reaction && reaction.quiz === line.quiz ? (reaction.correct ? 'done' : 'wrong') : null
  const expression = outcome === 'done' ? 'warm'
    : outcome === 'wrong' ? 'think'
    : followUp ? 'think' : line.expression ?? 'rest'
  const playerExpression = outcome === 'done' ? 'warm'
    : outcome === 'wrong' ? 'gesture'
    : picking ? 'think' : line.playerExpression ?? (line.quiz ? 'think' : 'rest')
  // 角色換表情時的小反應音（笑一下、嗯…、輕輕一聲）
  const lastExpression = useRef(expression)
  useEffect(() => {
    if (lastExpression.current === expression) return
    lastExpression.current = expression
    if (['warm', 'think', 'gesture'].includes(expression)) sfx(expression)
  }, [expression])
  return (
    <section className="novel-scene" aria-labelledby="world-scene-title"
      data-portrait-only={textHidden ? 'true' : undefined}>
      <div className="world-activity-header">
        <h2 id="world-scene-title" ref={title} tabIndex={-1}>{scene.title}</h2>
        <div className="novel-controls">
          <button type="button" className="ghost" aria-controls="novel-textbox" aria-expanded={!textHidden}
            onClick={() => setTextHidden((hidden) => !hidden)}>{textHidden ? '顯示對話' : '隱藏對話'}</button>
          {!textHidden && <button type="button" className="ghost" onClick={onClose}>回地圖</button>}
        </div>
      </div>
      <div className="novel-textbox" data-learning={active ?? undefined} id="novel-textbox" ref={textbox} hidden={textHidden}>
      <div className="world-dialogue">
        <TypedDialogue key={`${speaker}:${reactionText ?? spokenText}`} speaker={cast[speaker].name} text={reactionText ?? spokenText} paused={voicePaused}
          voice={speaker} mood={expression} />
      </div>
      {children}
      <div className="novel-story-options" hidden={Boolean(active)}
        onClickCapture={(event) => { if (event.target instanceof Element && event.target.closest('button, a')) sfx('tick') }}>
      {picking ? (
        <>
          <div className="world-choices" aria-label="選擇課程">
            {switchCourse.options.map(({ value, label }) => (
              <button key={value} type="button" disabled={value === switchCourse.current}
                onClick={() => switchCourse.onPick(value)}>
                {label}{value === switchCourse.current ? '（目前）' : <IconChevron size={16} />}
              </button>
            ))}
            <button type="button" onClick={() => setPicking(false)}>先不換<IconChevron size={16} /></button>
          </div>
        </>
      ) : (
      <>
      {line.quiz && <DialogueQuiz key={line.quiz.question.question_id} quiz={line.quiz}
        onActivity={onActivity} paused={voicePaused} speaker={cast[scene.host].name} onAnswered={(quiz, result) => {
          setReaction({ quiz, correct: result.is_correct })
          onQuizAnswered(quiz)
        }} />}
      {line.actions && (
        <div className="world-activities">
          {line.actions.map((action) => (
            <button key={action.label} type="button" className="world-action" disabled={actionState?.busy}
              onClick={() => {
                if (action.kind === 'assignment' && !action.assignment.active_session_id) setConfirmAssignment(action.assignment)
                else onAction(action)
              }}>
              <span><strong>{actionState?.busy ? '準備中…' : action.label}</strong></span>
              <IconChevron size={18} />
            </button>
          ))}
          {confirmAssignment && (
            <div className="novel-consent">
              <p>要開始「{confirmAssignment.topic}」嗎？完成並看回饋後，姓名、完整對話、分數與回饋會自動交給老師，交出後不能收回。可以重做，老師會看最高分。</p>
              <button type="button" disabled={actionState?.busy} onClick={() => onAction({
                kind: 'assignment', assignment: confirmAssignment,
              })}>開始這次解說</button>
              <button type="button" className="ghost" disabled={actionState?.busy} onClick={() => setConfirmAssignment(null)}>再等等</button>
            </div>
          )}
          {actionState?.error && <p className="error" role="alert">{actionState.error}</p>}
        </div>
      )}
      {line.askStarters && (
        activities.ask
          ? <div className="world-ask-starters" role="group" aria-label="你卡在哪一步">
              {line.askStarters.map(({ label, text }) => (
                <button key={label} type="button" data-trigger="ask" onClick={() => onAsk(text)}>{label}<IconChevron size={16} /></button>
              ))}
            </div>
          : <p className="world-empty">這門課目前還不能問 AI。你可以先看影片，或到交流信箱問同學。</p>
      )}
      {line.activities && (
        <div className="world-activities">
          {links.length > 0
            ? links.map(({ id, label, description }) => (
              <button key={id} type="button" className="world-action" data-trigger={id} onClick={() => onActivity(id)}>
                <span><strong>{label}</strong>{description && <small>{description}</small>}</span>
                <IconChevron size={18} />
              </button>
            ))
            : <p className="world-empty">這門課目前沒有可用的這項活動。你可以繼續探索其他場景。</p>}
        </div>
      )}
      <div className="world-choices" aria-label="對話選項">
        {/* 商店買的角色劇情：在一開始的對話裡多一個選項 */}
        {(!line.step || line.step === 'arrival' || line.step === 'opening') && stories.map((story) => (
          <button key={`story-${story.item_id}`} type="button" className="world-story-choice" onClick={() => onStory(story)}>
            <span>✦ {story.story_seen_at ? '再看一次' : '獨家劇情'}：{story.title}</span><IconChevron size={16} />
          </button>
        ))}
        {line.choices.map(({ label: rawLabel, scene: destination, step }) => ({
          // 題目答完以後，「先不答」就不合理了
          label: reactionText ? rawLabel.replace(/^先不答，/, '') : rawLabel, destination, step,
        })).map(({ label, destination, step }) => destination
          ? <Link key={label} to={sceneLink(destination, step)} onClick={() => onBranch(null)}>{label}<IconChevron size={16} /></Link>
          : <button key={label} type="button" onClick={() => onBranch(step)}>{label}<IconChevron size={16} /></button>)}
        {line.step && line.step !== 'arrival' && line.step !== 'opening'
          && <button type="button" onClick={() => onBranch('arrival')}>回到一開始<IconChevron size={16} /></button>}
        {switchCourse && (
          <button type="button" className="world-switch-course" onClick={() => setPicking(true)}>
            換一門課<IconChevron size={16} />
          </button>
        )}
      </div>
      </>
      )}
      </div>
      </div>
      <DialogueArt scene={scene} expression={expression} playerExpression={playerExpression}
        speaker={speaker} cue={reactionText ?? spokenText} paused={textHidden} />
    </section>
  )
}

const OPEN_CAMPUS = {
  title: '公共校園',
  teacher: { name: '展場導師', character: null },
  resources: {},
}

// 全部課程模式：載入每門課的地圖資料，活動只要有一門課有就顯示；實際開活動時再選課程
async function loadAllWorlds(courses) {
  const results = await Promise.all(courses.map((c) => api(`/api/courses/${c.course_id}/world`)))
  const loaded = courses
    .map((c, i) => results[i].ok && { ...results[i].data, course_id: c.course_id, title: c.title })
    .filter(Boolean)
  if (courses.length > 0 && loaded.length === 0) return results.find((r) => !r.ok)
  const names = [...new Set(loaded.map((w) => w.teacher.name))]
  const has = (key) => loaded.some((w) => w.resources[key])
  const withVideo = loaded.filter((w) => w.resources.video).length
  return {
    ok: true,
    data: {
      title: '全部課程',
      teacher: names.length === 1 ? loaded[0].teacher : { name: '課程教師', character: null },
      resources: {
        video: withVideo > 0 && { title: `${withVideo} 門課有影片` },
        ai_ready: has('ai_ready'), quiz: has('quiz'), practice: has('practice'),
      },
      courses: loaded,
    },
  }
}

function CourseWorld({ courseId, courses, selectedCourse, onSelectCourse, listError, allCourses = null, showAll = false, courseChoices = null }) {
  const isAll = courseId === 'all'
  const { user } = useAuth()
  const [params] = useSearchParams()
  const [response, setResponse] = useState(null)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [expanded, setExpanded] = useState(true)
  const fullscreenButton = useRef(null)

  useEffect(() => {
    if (!expanded) return
    function onEscape(event) {
      // 作品放大檢視（<dialog>）開著時，Esc 只關放大檢視
      if (event.key === 'Escape' && !event.defaultPrevented && !document.fullscreenElement && !document.querySelector('dialog.art-viewer[open]')) {
        setExpanded(false)
        fullscreenButton.current?.focus({ preventScroll: true })
      }
    }
    window.addEventListener('keydown', onEscape)
    return () => window.removeEventListener('keydown', onEscape)
  }, [expanded])

  useEffect(() => {
    if (!courseId) return
    let active = true
    const load = isAll ? loadAllWorlds(allCourses ?? []) : api(`/api/courses/${courseId}/world`)
    load.then((result) => {
      if (active) setResponse({ courseId, attempt: loadAttempt, result })
    })
    return () => { active = false }
  }, [courseId, loadAttempt, isAll, allCourses])

  const result = response?.courseId === courseId && response.attempt === loadAttempt ? response.result : null
  const world = courseId ? (result?.ok ? result.data : null) : OPEN_CAMPUS   // 載入失敗時退回公共校園，不讓整頁壞掉
  const preview = user.role === 'teacher' && courseId && !isAll
  const back = !isAll && {
    student: courseId && `/courses/${courseId}`,
    teacher: courseId && `/teacher/courses/${courseId}`,
  }[user.role]
  const visitKey = `focusflow:campus:${user.user_id}:${courseId || 'lobby'}`
  // 進到地圖時要不要直接開對話，只看導覽時明確帶的 state.talk，不看網址的 ?scene=：
  // 那個參數只記得人在哪一區，從工作室回來、重新整理、按上一頁都會帶著它，不代表想聊天
  const location = useLocation()
  const saved = recallCampus(visitKey)
  const scene = getScene(params.get('scene') ?? saved.scene)
  const step = params.has('scene') ? params.get('step') : saved.step
  const line = getStep(scene, step)

  useEffect(() => { rememberCampus(visitKey, { scene: scene.id, step: step ?? null }) }, [visitKey, scene.id, step])

  return (
    <Layout hideNavigation={expanded}>
      <div className={`course-world${expanded ? ' is-expanded' : ''}`}>
        <div className="world-chrome">
          <nav className="world-back" aria-label="校園導覽">
            <Link to={ROLE_HOME[user.role]}>← 我的課程</Link>
            {back && world?.title && <Link className="world-course-link" to={back}>{world.title}</Link>}
          </nav>
          <header className="world-heading">
            <div>
              <h1>校園成果展</h1>
              {preview && <span className="world-preview-label">教師預覽</span>}
            </div>
            <div className="world-heading-actions">
              {courses?.length > 0 && (
                <label>目前課程
                  <select value={selectedCourse} onChange={(event) => onSelectCourse(event.target.value)}>
                    {showAll && <option value="all">全部課程</option>}
                    {courses.map(({ course_id, title }) => <option key={course_id} value={course_id}>{title}</option>)}
                  </select>
                </label>
              )}
              <button type="button" className="ghost world-fullscreen" ref={fullscreenButton}
                aria-pressed={expanded} onClick={() => setExpanded((current) => !current)}>
                {expanded ? '離開全螢幕' : '全螢幕地圖'}
              </button>
            </div>
          </header>
          {listError && <p className="world-status" role="status">暫時無法載入課程，仍可在公共校園散步。</p>}
          {result && !result.ok && (
            <div className="world-status">
              <p className="error" role="alert">{errorMessage(result)}</p>
              <button className="ghost" onClick={() => setLoadAttempt((count) => count + 1)}>重新載入</button>
            </div>
          )}
        </div>
        <WorldView key={courseId || 'lobby'} courseId={courseId} visitKey={visitKey} user={user} world={world ?? OPEN_CAMPUS}
          scene={scene} line={line} expanded={expanded} focusOnEntry={Boolean(location.state?.talk)}
          switchCourse={courseChoices && {
            options: courseChoices,
            current: selectedCourse,
            currentLabel: courseChoices.find((choice) => choice.value === selectedCourse)?.label ?? '公共校園',
            onPick: onSelectCourse,
          }} />
      </div>
    </Layout>
  )
}

export function CampusLandingPage() {
  const { user } = useAuth()
  const [courses, setCourses] = useState([])
  const [listError, setListError] = useState(false)
  const landingKey = `focusflow:campus:${user.user_id}:landing`
  const [selected, setSelected] = useState(() => recallCampus(landingKey).selected ?? '')
  const [params, setParams] = useSearchParams()

  useEffect(() => {
    if (user.role === 'admin') return
    let active = true
    api('/api/courses').then((result) => {
      if (!active) return
      if (result.ok) setCourses(result.data.courses)
      else setListError(true)
    })
    return () => { active = false }
  }, [user.role])

  // 「全部課程」只放還在用的課（封存的不放）；有兩門以上才提供，也是預設
  const allCourses = useMemo(() => courses.filter((course) => course.status !== 'archived'), [courses])
  const showAll = allCourses.length > 1

  if (user.role === 'admin') return <Navigate to={ROLE_HOME.admin} replace />

  const activeCourse = courses.find((course) => String(course.course_id) === selected)
    ?? courses.find((course) => course.status === 'published') ?? courses[0]
  const isAll = showAll && (selected === 'all' || !courses.some((course) => String(course.course_id) === selected))
  const courseId = isAll ? 'all' : String(activeCourse?.course_id ?? '')
  // 學生修兩門以上的課時，可以跟任何一位人物對話來換課（老師帳號、只修一門課的不顯示）
  const courseChoices = user.role === 'student' && showAll
    ? [{ value: 'all', label: '全部課程' }, ...allCourses.map((course) => ({ value: String(course.course_id), label: course.title }))]
    : null
  return (
    <CourseWorld courseId={courseId} selectedCourse={courseId} courses={courses} listError={listError}
      allCourses={isAll ? allCourses : null} showAll={showAll} courseChoices={courseChoices}
      onSelectCourse={(id) => {
        setSelected(id)
        rememberCampus(landingKey, { selected: id })
        if (params.size) setParams({}, { replace: true })
      }} />
  )
}

function WorldView({ courseId, visitKey, user, world, scene, line, expanded, focusOnEntry, switchCourse }) {
  const location = useLocation()
  const [active, setActive] = useState(null)
  // 開著的地點視窗（交流信箱、公告欄…）記在瀏覽器裡：從視窗裡的連結離開地圖，回來時會重新打開
  const [place, setPlace] = useState(() => CAMPUS_PLACES.find((point) => point.id === recallCampus(visitKey).openPlace) ?? null)
  useEffect(() => { rememberCampus(visitKey, { openPlace: place?.id ?? null }) }, [visitKey, place])
  const [opened, setOpened] = useState([])
  const [dialogueOpen, setDialogueOpen] = useState(() => focusOnEntry && !recallCampus(visitKey).openPlace)
  const [dialogueRequest, setDialogueRequest] = useState(0)
  const [menuOpen, setMenuOpen] = useState(false)
  const [placesOpen, setPlacesOpen] = useState(false)
  const [topic, setTopic] = useState(null)          // 依學習狀態挑的開場話題 { sceneId, line }
  const [launch, setLaunch] = useState(null)        // 對話直接帶進活動的內容（教小傅的題目、問句開頭）
  const [actionState, setActionState] = useState(null)
  const [branch, setBranch] = useState(null)
  const [activityReturn, setActivityReturn] = useState(null)
  const [liveOutcome, setLiveOutcome] = useState(null)      // 對話框裡剛作答的結果，讓主持人當場回應
  const [stories, setStories] = useState([])                // 學生買的角色劇情（商店）
  const [story, setStory] = useState(null)                  // 正在播放的劇情
  useEffect(() => {
    if (user.role !== 'student') return undefined
    let alive = true
    api('/api/me/items').then((result) => {
      if (alive && result.ok) setStories(result.data.items.filter((item) => item.item_type === 'story' && item.content?.lines?.length))
    })
    return () => { alive = false }
  }, [user.role])
  const storiesFor = (sceneId) => stories.filter((item) => getScene(sceneId)?.host === (item.content?.host ?? 'junior'))
  // 還沒看過劇情的角色：地圖上頭頂出現 ✦
  const storyMarks = useMemo(() => new Set(stories.filter((item) => !item.story_seen_at)
    .map((item) => STORY_HOME[item.content?.host] ?? 'plaza')), [stories])
  const storySeen = useCallback((item) => {
    if (item.story_seen_at) return
    api(`/api/me/items/${item.item_id}/seen`, { method: 'POST' })
    setStories((list) => list.map((s) => s.item_id === item.item_id ? { ...s, story_seen_at: new Date().toISOString() } : s))
  }, [])
  useEffect(() => { setLiveOutcome(null) }, [active])
  const activityEntry = useRef(null)
  const toolbar = useRef(null)
  const menuButton = useRef(null)
  const talkButton = useRef(null)
  const activities = activitiesFor(world.resources)
  const available = Object.values(activities).filter(Boolean)
  const showDialogue = dialogueOpen && !place
  const showMenu = !expanded || menuOpen
  const showActivityMenu = available.length > 0
  const personal = Boolean(courseId) && courseId !== 'all' && user.role === 'student'

  // 每次打開對話都重新看一次學習狀態（剛看完影片、教完小傅、老師出了新題目……），決定角色先說什麼
  useEffect(() => {
    if (!personal || !dialogueOpen) return undefined
    let current = true
    api(`/api/courses/${courseId}/world/dialogue`).then((result) => {
      if (current && result.ok) setTopic({ sceneId: scene.id, request: dialogueRequest, line: topicLine(scene, result.data, recallCampus(visitKey)) })
    })
    return () => { current = false }
  }, [personal, courseId, scene, visitKey, dialogueOpen, dialogueRequest])
  const baseLine = branch?.sceneId === scene.id ? getStep(scene, branch.step) : line
  const topicShown = baseLine === scene.steps.arrival && topic?.sceneId === scene.id && topic.request === dialogueRequest && topic.line ? topic.line : baseLine
  // 依這門課有的資源調整台詞與選項（沒有影片就不提影片、沒有測驗就不出題……）
  const resources = world.resources
  const shownLine = useMemo(() => fitLine(topicShown, {
    video: Boolean(resources.video), ask: Boolean(resources.ai_ready), teach: Boolean(resources.ai_ready),
    quiz: Boolean(resources.quiz), practice: Boolean(resources.practice),
  }), [topicShown, resources])
  const dialogueScene = showDialogue || !active ? scene : getScene(ACTIVITY_SCENES[active])
  useMusic(showDialogue || active ? dialogueScene.id : 'campus')

  const openPlace = useCallback((next) => {
    setActive(null)
    setDialogueOpen(false)
    setMenuOpen(false)
    setPlacesOpen(false)
    setPlace(next)
  }, [])

  const openDialogue = useCallback((sceneId) => {
    setPlace(null)
    setActive(null)
    setMenuOpen(false)
    setPlacesOpen(false)
    setBranch({ sceneId, step: 'arrival' })
    setActivityReturn(null)
    activityEntry.current = null
    setDialogueOpen(true)
    setDialogueRequest((count) => count + 1)
  }, [])

  // Esc：活動視窗開著先關活動；否則對話開著就關對話（都不連帶離開全螢幕）
  useEffect(() => {
    if (!place && !active && !dialogueOpen) return undefined
    function onEscape(event) {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog.art-viewer[open]')) return
      event.preventDefault()
      if (story) setStory(null)
      else if (place) setPlace(null)
      else if (active) close()
      else closeDialogue()
    }
    window.addEventListener('keydown', onEscape, true)
    return () => window.removeEventListener('keydown', onEscape, true)
  })

  function closeDialogue() {
    activityEntry.current = null
    setActive(null)
    setDialogueOpen(false)
    requestAnimationFrame(() => {
      if (talkButton.current?.offsetParent) talkButton.current.focus({ preventScroll: true })
    })
  }

  function open(id, nextLaunch = null) {
    activityEntry.current = showDialogue ? { id, outcome: null } : null
    setActivityReturn(null)
    setLaunch(nextLaunch)
    setOpened((current) => current.includes(id) ? current : [...current, id])
    setActive(id)
  }

  async function runAction(action) {
    if (action.kind === 'mailbox') {
      setPlace({ ...CAMPUS_PLACES.find((point) => point.id === 'mailbox'), questionId: action.questionId })
      return
    }
    if (action.kind !== 'assignment') return
    const a = action.assignment
    let sessionId = a.active_session_id
    if (!sessionId) {
      setActionState({ busy: true })
      const res = await api(`/api/courses/${courseId}/teach`, { method: 'POST', body: { assignment_id: a.assignment_id } })
      if (!res.ok) { setActionState({ error: errorMessage(res) }); return }
      sessionId = res.data.session_id
    }
    setActionState(null)
    rememberCampus(visitKey, { teachSession: sessionId })
    open('teach', { id: 'teach', sessionId, n: Date.now() })
  }

  function askWith(text) {
    open('ask', { id: 'ask', text, n: Date.now() })
  }

  function rememberAnswer(quiz) {
    if (quiz.remember) rememberCampus(visitKey, quiz.remember)
  }

  function close() {
    if (activityEntry.current) setActivityReturn(activityEntry.current)
    activityEntry.current = null
    setActive(null)
    requestAnimationFrame(() => {
      if (showDialogue) return
      const trigger = (showMenu && toolbar.current?.querySelector(`[data-trigger="${active}"]`))
        || menuButton.current
      trigger?.focus({ preventScroll: true })
    })
  }
  const cast = {
    player: { name: user.name, role: '你的人物', outfit: animationAppearance(user.character?.animation) },
    teacher: { name: world.teacher.name, role: '課程教師' },
    junior: { name: '小傅', role: '學弟' },
    librarian: { name: '阿棠', role: '館員' },
  }
  return (
    <div className="world-grid">
      <div className="world-map-stage">
        <CampusMap key={location.state?.campusShortcut ? location.key : scene.id} scene={scene} cast={cast} sceneLink={sceneLink}
          visitKey={visitKey}
          expanded={expanded} onTalk={openDialogue} onPlace={openPlace} talkButton={talkButton} paused={Boolean(showDialogue || active || place)}
          storyMarks={storyMarks}
        />
      </div>
      <div className="world-side" style={{ '--act-count': Math.max(available.length, 1), '--side-cols': `minmax(0, 4fr) minmax(0, ${Math.max(available.length, 1)}fr)` }}>
        {/* 校園地點：手機全螢幕時收進「校園地點」按鈕（與學習活動相同），展開後垂直排列 */}
        <div className="world-places-menu">
          {expanded && (
            <button type="button" className="ghost world-menu-button world-places-toggle"
              aria-expanded={placesOpen} aria-controls="world-campus-actions"
              onClick={() => { setMenuOpen(false); setPlacesOpen((current) => !current) }}>
              <span>校園地點</span><IconDown size={15} className="world-menu-caret" />
            </button>
          )}
          <h3 className="world-group-title">校園地點</h3>
          <nav id="world-campus-actions" className="world-campus-actions" data-open={placesOpen ? 'true' : undefined} aria-label="校園地點">
            {CAMPUS_PLACES.map((point) => <button type="button" className="ghost" key={point.id} onClick={() => openPlace(point)}>
              <PlaceIcon name={point.icon} /><span>{point.title}</span>
            </button>)}
          </nav>
        </div>
        {showActivityMenu && (
          <div className="world-activity-menu">
            {expanded && (
              <button type="button" className="ghost world-menu-button" ref={menuButton}
                aria-expanded={menuOpen} aria-controls="world-activity-nav" onClick={() => { setPlacesOpen(false); setMenuOpen((current) => !current) }}>
                <span>學習活動</span><IconDown size={15} className="world-menu-caret" />
              </button>
            )}
            <h3 className="world-group-title">學習活動</h3>
            <div hidden={!showMenu}>
              <nav id="world-activity-nav" className="world-activity-nav" ref={toolbar} aria-label="地圖中的學習活動">
                {available.map(({ id, label }) => {
                  const Icon = ACTIVITY_ICONS[id]
                  return (
                    <button key={id} type="button" className="ghost" data-trigger={id} aria-pressed={active === id} onClick={() => open(id)}>
                      {Icon && <Icon size={16} />}<span>{label}</span>
                    </button>
                  )
                })}
              </nav>
            </div>
          </div>
        )}
      </div>
      {place && <CampusPlaces key={place.id} place={place} onClose={() => setPlace(null)} courseId={courseId}
        campusPath={location.pathname + location.search} />}
      {/* 學習活動開在彈出視窗；關掉後內容保留（再開不用重載） */}
      <DialogueTheatre open={Boolean(showDialogue || active)} talking={Boolean(showDialogue || active)}
        titleId="world-scene-title">
      {story && showDialogue && <StoryScene key={story.item_id} item={story} playerName={user.name}
        onClose={() => setStory(null)} onFinished={() => storySeen(story)} />}
      {(showDialogue || active) && !story && <SceneDialogue key={`${dialogueScene.id}:${dialogueRequest}`} switchCourse={switchCourse} scene={dialogueScene}
        stories={showDialogue && !active ? storiesFor(dialogueScene.id) : []} onStory={setStory}
        line={showDialogue ? shownLine : dialogueScene.steps.arrival} cast={cast} activities={activities} onAction={runAction}
        onAsk={askWith} onQuizAnswered={rememberAnswer} actionState={actionState} focusOnEntry={!active}
        onActivity={open} onClose={closeDialogue} active={active}
        activityReturn={activityReturn} liveOutcome={liveOutcome}
        onBranch={(step) => { setActivityReturn(null); setBranch(step ? { sceneId: scene.id, step } : null) }}>
          {courseId && (courseId !== 'all' || world.courses) && <WorldActivities active={active} opened={opened} courseId={courseId} courses={world.courses} firstVideo={world.resources.video}
            visitKey={visitKey} onClose={close} launch={launch} speaker={cast[dialogueScene.host].name}
            onOutcome={(id, outcome) => {
              setLiveOutcome(outcome ? { id, outcome } : null)
              if (outcome && activityEntry.current?.id === id) activityEntry.current.outcome = outcome
            }} />}
      </SceneDialogue>}
      {user.role === 'student' && (showDialogue || active) && <CoinToast />}
      </DialogueTheatre>
    </div>
  )
}

export default function CourseWorldPage() {
  const { courseId } = useParams()
  return <CourseWorld key={courseId} courseId={courseId} />
}
