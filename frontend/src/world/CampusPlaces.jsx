import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorMessage } from '../api.js'
import { ArtworkCard } from './StudioArtwork.jsx'
import ExhibitFeedback from './ExhibitFeedback.jsx'
import CampusMailbox from './CampusMailbox.jsx'
import './studio.css'

const endpoints = {
  exhibit: '/api/campus/exhibition',
  studios: '/api/campus/neighbors',
}

// 交流信箱：選了某一門課就看那門課最新的待解決問題；「全部課程」或公共校園則列出可以進去的課
const singleCourse = (courseId) => /^\d+$/.test(String(courseId ?? ''))
// 公告欄：在某一門課裡＝這門課的公告＋全站公告；公共校園或「全部課程」＝自己所有課的公告＋全站公告
// 公告欄一開始只放最新 5 則，「顯示較早的公告」每次再取 10 則
function noticeUrl(courseId, limit, before = null) {
  const query = new URLSearchParams({ limit: String(limit) })
  if (singleCourse(courseId)) query.set('course_id', String(courseId))
  if (before) query.set('before', String(before))
  return `/api/announcements?${query}`
}

function placeEndpoint(id, courseId) {
  if (id === 'mailbox') return '/api/courses'
  if (id === 'notices') return noticeUrl(courseId, 5)
  return endpoints[id]
}

function MailboxPreview({ data, courseId, questionId }) {
  const [picked, setPicked] = useState(null)
  if (singleCourse(courseId)) return <CampusMailbox courseId={courseId} initialQuestion={questionId ?? null} />
  const courses = (data.courses ?? []).filter((course) => course.status !== 'archived')
  if (picked) return <>
    <button type="button" className="mail-back" onClick={() => setPicked(null)}>← 選擇課程</button>
    <h3 className="mail-course">{picked.title}</h3>
    <CampusMailbox key={picked.course_id} courseId={picked.course_id} />
  </>
  if (!courses.length) return <p>還沒有加入任何課程。</p>
  return <>
    <p>選一門課，問同學或回答同學的問題：</p>
    <ul className="campus-visit-list">{courses.map((course) => <li key={course.course_id}>
      <button type="button" className="mail-course-pick" onClick={() => setPicked(course)}>{course.title}的交流信箱</button>
    </li>)}</ul>
  </>
}

export function PlaceIcon({ name }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {name === 'notice' && <><path d="M5 4.5h14v12H5zM7 17v3m10-3v3M8 8h8m-8 4h5" /><path d="M3 4.5h18" /></>}
      {name === 'gallery' && <><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="m5 16 5-5 3 3 2-2 4 4" /><path d="M15.5 8.5h.1" /></>}
      {name === 'door' && <><path d="M5 20h14M7 20V9a5 5 0 0 1 10 0v11M13.5 13h.1" /></>}
      {name === 'mail' && <><rect x="3.5" y="5.5" width="17" height="13" rx="2" /><path d="m4 7 8 6 8-6" /></>}
    </svg>
  )
}

// 長公告先顯示前三行，點「展開全文」才看完整內容；公告再多，視窗也不會一路拉長
const isLong = (text) => text.length > 90 || text.split('\n').length > 3

function Notice({ item }) {
  const [open, setOpen] = useState(false)
  const long = isLong(item.content)
  return (
    <article className={`campus-notice${item.course_id ? '' : ' site'}`}>
      <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' })}</time>
      <span className={`campus-notice-scope${item.course_id ? '' : ' site'}`}>
        {item.course_id ? item.course_title : '全站公告'}{item.author_name ? `・${item.author_name}` : ''}
      </span>
      <h3>{item.title}</h3>
      <p className={long && !open ? 'clamped' : undefined}>{item.content}</p>
      {long && <button type="button" className="linkish campus-notice-toggle" aria-expanded={open}
        onClick={() => setOpen((on) => !on)}>{open ? '收合' : '展開全文'}</button>}
    </article>
  )
}

function NoticeList({ first, courseId }) {
  const [list, setList] = useState(first.announcements)
  const [hasMore, setHasMore] = useState(Boolean(first.has_more))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function older() {
    setBusy(true)
    const r = await api(noticeUrl(courseId, 10, list[list.length - 1].announcement_id))
    setBusy(false)
    if (!r.ok) { setError(errorMessage(r)); return }
    setList((old) => [...old, ...r.data.announcements])
    setHasMore(Boolean(r.data.has_more))
  }
  if (!list.length) return <p>目前沒有公告。</p>
  return (
    <div className="campus-notices">
      {list.map((item) => <Notice key={item.announcement_id} item={item} />)}
      {error && <p role="alert">{error}</p>}
      {hasMore && <button type="button" className="ghost campus-notice-more" disabled={busy} onClick={older}>
        {busy ? '載入中…' : '顯示較早的公告'}</button>}
    </div>
  )
}

export default function CampusPlaces({ place, onClose, campusPath, courseId }) {
  const ref = useRef(null)
  const [result, setResult] = useState(null)

  useEffect(() => {
    const window = ref.current
    if (!window.open) window.showModal()
    let current = true
    api(placeEndpoint(place.id, courseId)).then((response) => { if (current) setResult(response) })
    return () => { current = false }
  }, [place.id, courseId])

  const data = result?.data
  const visitors = place.id === 'studios' ? data?.neighbors?.filter((person) => person.can_visit) : null
  // 裡面的作品放大檢視也是 dialog：它的 Esc（cancel）只關放大檢視，不關這個視窗
  return (
    <dialog ref={ref} className="studio-campus-window" aria-labelledby="campus-place-heading" data-campus-activity
      onCancel={(event) => { if (event.target !== event.currentTarget) return; event.preventDefault(); onClose() }}>
      <header>
        <h2 id="campus-place-heading"><PlaceIcon name={place.icon} />{place.title}</h2>
        <button type="button" className="ghost" onClick={onClose}>關閉</button>
      </header>
      {place.id === 'studios' && <Link className="campus-my-studio" to="/studio" state={{ campus: campusPath }}>進入我的工作室</Link>}
      {!result && <p role="status">載入中…</p>}
      {result && !result.ok && <p role="alert">{errorMessage(result)}</p>}
      {result?.ok && place.id === 'notices' && <NoticeList key={courseId ?? 'campus'} first={data} courseId={courseId} />}
      {result?.ok && place.id === 'exhibit' && <>
        <p className="campus-exhibit-date">{data.week.replaceAll('-', '/')} 起展出</p>
        {data.artwork.length ? <div className="studio-art-wall">
          {data.artwork.map((work) => <div className="exhibit-entry" key={work.artwork_id}>
            <ArtworkCard work={work} />
            <ExhibitFeedback work={work} />
          </div>)}
        </div> : <p>本週尚無展出作品。可以在自己的工作室選擇作品投稿。</p>}
      </>}
      {result?.ok && place.id === 'mailbox' && <MailboxPreview data={data} courseId={courseId} questionId={place.questionId} />}
      {result?.ok && place.id === 'studios' && <>
        <h3>可參觀的工作室</h3>
        {visitors.length ? <ul className="campus-visit-list">{visitors.map((person) =>
          <li key={person.user_id}><Link to={`/studio/${person.user_id}`} state={{ campus: campusPath }}>
            {person.name}的工作室
          </Link></li>
        )}</ul> : <p>目前沒有開放給你參觀的工作室。</p>}
      </>}
    </dialog>
  )
}
