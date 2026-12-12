import { useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { ROLE_HOME, useAuth } from '../auth.jsx'
import CharacterPortrait, { CharacterFigure } from '../character/CharacterPortrait.jsx'
import { IconChevron, IconMap } from '../icons.jsx'
import { Layout } from '../pages/Dashboard.jsx'
import campusMap from './campus-map.jpg'
import { getScene, getStep, SCENES } from './story.js'
import './world.css'

const TEACHER_LOOK = { hair: 'swept', skin: 'tan', outfit: 'indigo', accessory: 'glasses' }
const JUNIOR_LOOK = { hair: 'tied', skin: 'warm', outfit: 'clay', accessory: 'scarf' }

function sceneLink(scene, step) {
  const params = new URLSearchParams({ scene })
  if (step) params.set('step', step)
  return `?${params}`
}

function activitiesFor(courseId, resources) {
  const coursePath = `/courses/${courseId}`
  return {
    video: resources.video && {
      label: '播放課程影片',
      description: resources.video.title,
      to: `/videos/${resources.video.video_id}?course=${courseId}`,
    },
    ask: resources.teach && { label: '開啟課程 AI 問答', to: `${coursePath}/ask` },
    teach: resources.teach && { label: '向小傅解說', to: `${coursePath}/teach` },
    quiz: resources.quiz && { label: '做觀念測驗', to: `${coursePath}/quiz` },
    practice: resources.practice && { label: '做 SQL 練習', to: `${coursePath}/practice` },
  }
}

function CampusMap({ scene, cast }) {
  return (
    <section className="world-map-card" aria-label="校園地圖">
      <div className="world-map">
        <img src={campusMap} alt="" width="1672" height="941" />
        <nav aria-label="選擇校園地點">
          {SCENES.map((place) => (
            <Link
              key={place.id}
              to={sceneLink(place.id)}
              className="world-map-marker"
              style={{ '--map-x': place.x, '--map-y': place.y }}
              aria-current={place.id === scene.id ? 'location' : undefined}
            >
              <CharacterPortrait appearance={cast[place.host].appearance} />
              <span>{place.title}</span>
            </Link>
          ))}
        </nav>
        <span
          className="world-player-marker"
          style={{ '--map-x': scene.x, '--map-y': scene.y }}
          aria-hidden="true"
        >
          <CharacterFigure appearance={cast.player.appearance} />
        </span>
      </div>
      <div className="world-map-footer">
        <span><IconMap size={17} /> 目前位置 <strong>{scene.title}</strong></span>
        <Link to="/character">編輯我的人物</Link>
      </div>
    </section>
  )
}

function CastMember({ person, speaking }) {
  return (
    <li className={speaking ? 'world-cast-member is-speaking' : 'world-cast-member'}>
      <CharacterFigure appearance={person.appearance} />
      <span><strong>{person.name}</strong>{person.role && <small>{person.role}</small>}</span>
    </li>
  )
}

function SceneDialogue({ scene, line, cast, activities, focusOnEntry }) {
  const title = useRef(null)
  useEffect(() => {
    if (!focusOnEntry) return
    const node = title.current
    node.focus({ preventScroll: true })
    const position = node.getBoundingClientRect()
    if (position.bottom > window.innerHeight || position.top < 80) node.scrollIntoView({ block: 'start' })
  }, [scene, line, focusOnEntry])

  const links = line.activities?.map((id) => activities[id]).filter(Boolean)
  return (
    <section className="world-scene" aria-labelledby="world-scene-title">
      <h2 id="world-scene-title" ref={title} tabIndex={-1}>{scene.title}</h2>
      <ul className="world-cast" aria-label="在場人物">
        <CastMember person={cast.player} speaking={line.speaker === 'player'} />
        <CastMember person={cast[scene.host]} speaking={line.speaker === scene.host} />
      </ul>
      <div className="world-dialogue" aria-live="polite">
        <strong>{cast[line.speaker].name}</strong>
        <p>{line.text}</p>
      </div>
      {line.activities && (
        <div className="world-activities">
          {links.length > 0
            ? links.map(({ to, label, description }) => (
              <Link key={to} className="world-action" to={to}>
                <span><strong>{label}</strong>{description && <small>{description}</small>}</span>
                <IconChevron size={18} />
              </Link>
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
      </div>
    </section>
  )
}

function CourseWorld({ courseId }) {
  const { user } = useAuth()
  const [params] = useSearchParams()
  const [world, setWorld] = useState(null)
  const [error, setError] = useState('')
  const [loadAttempt, setLoadAttempt] = useState(0)

  useEffect(() => {
    let active = true
    api(`/api/courses/${courseId}/world`).then((response) => {
      if (!active) return
      if (response.ok) setWorld(response.data)
      else setError(errorMessage(response))
    })
    return () => { active = false }
  }, [courseId, loadAttempt])

  const preview = user.role !== 'student'
  const back = {
    student: `/courses/${courseId}`,
    teacher: `/teacher/courses/${courseId}`,
  }[user.role] ?? ROLE_HOME[user.role]
  const scene = getScene(params.get('scene'))
  const line = getStep(scene, params.get('step'))

  return (
    <Layout>
      <div className="course-world">
        <p className="world-back"><Link to={back}>← {world?.title ?? '返回課程'}</Link></p>
        <header className="world-heading">
          <div>
            <h1>校園成果展</h1>
            <p>選擇地圖上的地點，和角色一起準備展出的內容。</p>
          </div>
          {preview && <span className="world-preview-label">教師預覽</span>}
        </header>
        {error ? (
          <div className="world-status">
            <p className="error" role="alert">{error}</p>
            <button className="ghost" onClick={() => {
              setError('')
              setLoadAttempt((count) => count + 1)
            }}>重新載入</button>
          </div>
        ) : world ? (
          <WorldView courseId={courseId} user={user} world={world} scene={scene} line={line} focusOnEntry={params.has('scene')} />
        ) : <p className="world-status" role="status">正在載入地圖…</p>}
      </div>
    </Layout>
  )
}

function WorldView({ courseId, user, world, scene, line, focusOnEntry }) {
  const isStudent = user.role === 'student'
  const cast = {
    player: { name: isStudent ? user.name : '學生預覽', role: isStudent ? '你的人物' : '玩家', appearance: isStudent ? user.character ?? undefined : undefined },
    teacher: { name: world.teacher.name, role: '課程教師', appearance: world.teacher.character ?? TEACHER_LOOK },
    junior: { name: '小傅', role: '學弟', appearance: JUNIOR_LOOK },
  }
  return (
    <div className="world-grid">
      <CampusMap scene={scene} cast={cast} />
      <SceneDialogue scene={scene} line={line} cast={cast} activities={activitiesFor(courseId, world.resources)} focusOnEntry={focusOnEntry} />
    </div>
  )
}

export default function CourseWorldPage() {
  const { courseId } = useParams()
  return <CourseWorld key={courseId} courseId={courseId} />
}
