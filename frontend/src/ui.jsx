import { useRef } from 'react'
import { Link } from 'react-router-dom'
import { IconChevron } from './icons.jsx'

// 共用版面元件：區塊標題、課程封面

// 區塊標題：「大標題｜灰色說明」，右側可放「更多 >」
export function SectionTitle({ title, sub, more, moreTo, as: H = 'h2' }) {
  return (
    <div className="section-title">
      <H>{title}</H>
      {sub && <span className="section-sub">{sub}</span>}
      <span className="spacer" />
      {more && moreTo && <Link className="section-more" to={moreTo}>{more}<IconChevron size={16} /></Link>}
    </div>
  )
}

// 課程封面：有 YouTube 影片時用第一支影片的縮圖，否則依課程編號產生色塊＋課名首字
const COVERS = [
  ['#e8590c', '#f7a26b'], ['#0f766e', '#4fb3a6'], ['#334155', '#64748b'],
  ['#b45309', '#f2b15b'], ['#9f1239', '#e8798f'], ['#1e3a5f', '#4f7cac'],
]
export function CourseCover({ courseId, title, youtubeId, children, className = '' }) {
  const [a, b] = COVERS[Number(courseId) % COVERS.length]
  return (
    <div className={`cover ${className}`} style={{ backgroundImage: `linear-gradient(135deg, ${a}, ${b})` }}>
      {youtubeId
        ? <img src={`https://i.ytimg.com/vi/${encodeURIComponent(youtubeId)}/hqdefault.jpg`} alt="" loading="lazy"
               onError={(e) => { e.currentTarget.remove() }} />
        : <span className="cover-text" aria-hidden="true">{title}</span>}
      {children}
    </div>
  )
}

// 中文的檔案選擇欄：瀏覽器原生的「Choose file／No file chosen」會跟著系統語言，改成自己的按鈕＋檔名
// chosen：已選的檔案（File 或 File[]），由呼叫端的 state 提供，清空時也會跟著更新
export function FileInput({ inputRef, chosen, buttonLabel = '選擇檔案', disabled, ...props }) {
  const own = useRef(null)
  const list = Array.isArray(chosen) ? chosen : chosen ? [chosen] : []
  const setRef = (el) => {
    own.current = el
    if (typeof inputRef === 'function') inputRef(el)
    else if (inputRef) inputRef.current = el
  }
  return (
    <span className="file-input">
      <input ref={setRef} type="file" className="file-native" tabIndex={-1} disabled={disabled} {...props} />
      <button type="button" className="ghost" onClick={() => own.current?.click()} disabled={disabled}
              aria-label={props['aria-label'] || buttonLabel}>{buttonLabel}</button>
      <span className={list.length ? 'file-name' : 'file-name muted'}>
        {list.length === 0 ? '尚未選擇檔案' : list.length === 1 ? list[0].name : `已選 ${list.length} 個檔案`}
      </span>
    </span>
  )
}
