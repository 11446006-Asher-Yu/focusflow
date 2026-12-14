import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { ROLE_HOME, useAuth } from '../auth.jsx'
import StoryActor from './StoryActor.jsx'
import { animationAppearance } from './animationAppearance.js'
import { SIGNATURE } from './storyMotion.js'
import { IconChat, IconCheck, IconChevron, IconCode, IconDown, IconPlay, IconTeach } from '../icons.jsx'
import { Layout } from '../pages/Dashboard.jsx'
import CampusMap from './CampusMap.jsx'
import CampusPlaces, { PlaceIcon } from './CampusPlaces.jsx'
import { CAMPUS_PLACES } from './campusPlaces.js'
import WorldActivities from './WorldActivities.jsx'
import { recallCampus, rememberCampus } from './campusMemory.js'
import { getScene, getStep } from './story.js'
import './world.css'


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
    ask: resources.teach && { label: '在地圖中提問', id: 'ask' },
    teach: resources.teach && { label: '向小傅解說', id: 'teach' },
    quiz: resources.quiz && { label: '做觀念測驗', id: 'quiz' },
    practice: resources.practice && { label: '做 SQL 練習', id: 'practice' },
  }
}

// 學習活動按鈕的圖示（與校園地點按鈕一致都有圖示）
const ACTIVITY_ICONS = { video: IconPlay, ask: IconChat, teach: IconTeach, quiz: IconCheck, practice: IconCode }

function CastMember({ person, motion, speaking, line }) {
  return (
    <li className={speaking ? 'world-cast-member is-speaking' : 'world-cast-member'}>
      <StoryActor cue={line} motion={motion} outfit={person.outfit} action={speaking ? SIGNATURE[motion] : 'listen'} />
      <span><strong>{person.name}</strong>{person.role && <small>{person.role}</small>}</span>
    </li>
  )
}

function SceneDialogue({ scene, line, cast, activities, focusOnEntry, request, onActivity, onClose, switchCourse }) {
  const title = useRef(null)
  const [picking, setPicking] = useState(false)
  const lastRequest = useRef(0)
  const overlay = Boolean(onClose)
  useEffect(() => {
    if (!focusOnEntry) return
    const node = title.current
    const requested = request !== lastRequest.current
    lastRequest.current = request
    node.focus({ preventScroll: true })
    if (overlay) {
      node.closest('.world-dialogue-panel')?.scrollTo({ top: 0 })
    } else {
      const position = node.getBoundingClientRect()
      if (requested || position.bottom > window.innerHeight || position.top < 80) node.scrollIntoView({ block: 'start' })
    }
  }, [scene, line, focusOnEntry, overlay, request])

  const links = line.activities?.map((id) => activities[id]).filter(Boolean)
  return (
    <section className="world-scene" aria-labelledby="world-scene-title">
      <div className="world-activity-header">
        <h2 id="world-scene-title" ref={title} tabIndex={-1}>{scene.title}</h2>
        {onClose && <button type="button" className="ghost" onClick={onClose}>關閉對話</button>}
      </div>
      <ul className="world-cast" aria-label="在場人物">
        <CastMember person={cast.player} motion="player" speaking={line.speaker === 'player'} line={line.text} />
        <CastMember person={cast[scene.host]} motion={scene.host} speaking={line.speaker === scene.host} line={line.text} />
      </ul>
      {picking ? (
        <>
          <div className="world-dialogue" aria-live="polite">
            <strong>{cast[scene.host].name}</strong>
            <p>你想上哪一門課？現在是「{switchCourse.currentLabel}」。</p>
          </div>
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
      <div className="world-dialogue" aria-live="polite">
        <strong>{cast[line.speaker].name}</strong>
        <p>{line.text}</p>
      </div>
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
        {line.choices.map(({ label, scene: destination, step }) => (
          <Link key={label} to={sceneLink(destination ?? scene.id, step)}>
            {label}<IconChevron size={16} />
          </Link>
        ))}
        {switchCourse && (
          <button type="button" className="world-switch-course" onClick={() => setPicking(true)}>
            換一門課<IconChevron size={16} />
          </button>
        )}
      </div>
      </>
      )}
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
        teach: has('teach'), quiz: has('quiz'), practice: has('practice'),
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
      if (event.key === 'Escape' && !event.defaultPrevented && !document.fullscreenElement) {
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
          scene={scene} line={line} expanded={expanded} focusOnEntry={params.has('scene')}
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
  const [place, setPlace] = useState(null)
  const [opened, setOpened] = useState([])
  const [dialogueOpen, setDialogueOpen] = useState(focusOnEntry)
  const [dialogueRequest, setDialogueRequest] = useState(0)
  const [menuOpen, setMenuOpen] = useState(false)
  const [placesOpen, setPlacesOpen] = useState(false)
  const dialogue = useRef(null)
  const toolbar = useRef(null)
  const menuButton = useRef(null)
  const talkButton = useRef(null)
  const activities = activitiesFor(world.resources)
  const available = Object.values(activities).filter(Boolean)
  const showDialogue = dialogueOpen          // 對話只在和人物互動時，以地圖下方的對話框出現
  const showMenu = !expanded || menuOpen
  const showActivityMenu = available.length > 0

  const openPlace = useCallback((next) => {
    setActive(null)
    setDialogueOpen(false)
    setMenuOpen(false)
    setPlacesOpen(false)
    setPlace(next)
  }, [])

  const openDialogue = useCallback(() => {
    setPlace(null)
    setActive(null)
    setMenuOpen(false)
    setPlacesOpen(false)
    setDialogueOpen(true)
    setDialogueRequest((count) => count + 1)
  }, [])

  // Esc：活動視窗開著先關活動；否則對話開著就關對話（都不連帶離開全螢幕）
  useEffect(() => {
    if (!place && !active && !dialogueOpen) return undefined
    function onEscape(event) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      if (place) setPlace(null)
      else if (active) close()
      else closeDialogue()
    }
    window.addEventListener('keydown', onEscape, true)
    return () => window.removeEventListener('keydown', onEscape, true)
  })

  function closeDialogue() {
    setDialogueOpen(false)
    // 電腦版沒有「對話」按鈕可聚焦時，讓焦點離開對話框，方向鍵和 E 鍵可以直接繼續用
    if (talkButton.current?.offsetParent) talkButton.current.focus({ preventScroll: true })
    else if (dialogue.current?.contains(document.activeElement)) document.activeElement.blur()
  }

  function open(id) {
    setOpened((current) => current.includes(id) ? current : [...current, id])
    setActive(id)
  }

  function close() {
    setActive(null)
    requestAnimationFrame(() => {
      const trigger = (showDialogue && dialogue.current?.querySelector(`[data-trigger="${active}"]`))
        || (showMenu && toolbar.current?.querySelector(`[data-trigger="${active}"]`))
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
      <div className="world-map-stage" data-talking={showDialogue ? 'true' : undefined}>
        <CampusMap key={location.state?.campusShortcut ? location.key : scene.id} scene={scene} cast={cast} sceneLink={sceneLink}
          visitKey={visitKey}
          expanded={expanded} onTalk={openDialogue} onPlace={openPlace} talkButton={talkButton} />
        <div className="world-dialogue-panel world-dialogue-box" hidden={!showDialogue} ref={dialogue}>
          <SceneDialogue key={dialogueRequest} switchCourse={switchCourse} scene={scene} line={line} cast={cast} activities={activities}
            focusOnEntry={showDialogue && !active && (focusOnEntry || dialogueRequest > 0)}
            request={dialogueRequest} onActivity={open} onClose={closeDialogue} />
        </div>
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
          <nav id="world-campus-actions" className="world-campus-actions" data-open={placesOpen ? 'true' : undefined} aria-label="校園地點">
            {CAMPUS_PLACES.map((point) => <button type="button" className="ghost" key={point.id} onClick={() => openPlace(point)}>
          <h3 className="world-group-title">校園地點</h3>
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
            <div hidden={!showMenu}>
              <nav id="world-activity-nav" className="world-activity-nav" ref={toolbar} aria-label="地圖中的學習活動">
            <h3 className="world-group-title">學習活動</h3>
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
      <div className="world-modal" hidden={!active} onMouseDown={(event) => { if (event.target === event.currentTarget) close() }}>
        <div className="world-modal-window" role="dialog" aria-modal="true" aria-labelledby="campus-activity-title">
          {courseId && (courseId !== 'all' || world.courses) && <WorldActivities active={active} opened={opened} courseId={courseId} courses={world.courses} firstVideo={world.resources.video}
            visitKey={visitKey} onClose={close} />}
        </div>
      </div>
    </div>
  )
}

export default function CourseWorldPage() {
  const { courseId } = useParams()
  return <CourseWorld key={courseId} courseId={courseId} />
}
