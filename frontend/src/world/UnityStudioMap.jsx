import { useEffect, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import UnityWorld from './UnityWorld.jsx'
import { furniturePosition } from './studioLayout.js'
import { unityImage } from './unityImages.js'

export default function UnityStudioMap({ layout, works, editable, selected, onSelect, onMove, onDetails, stick, campusPath, paused }) {
  const navigate = useNavigate()
  const engine = useRef(null)
  const images = useMemo(() => {
    const wanted = new Map()
    for (const object of layout.objects) {
      if (object.kind === 'item' && Number.isSafeInteger(object.item) && object.item > 0)
        wanted.set('item:' + object.item, `/api/shop/items/${object.item}/image`)
      if (object.kind === 'frame' && works.some((work) => work.artwork_id === object.work && work.has_image))
        wanted.set('work:' + object.work, `/api/campus/artwork/${object.work}/image`)
    }
    return JSON.stringify([...wanted])
  }, [layout.objects, works])

  useEffect(() => {
    let alive = true
    for (const [id, path] of JSON.parse(images))
      unityImage(path).then((data) => { if (alive && data) engine.current?.image(id, data) }).catch(() => {})
    return () => { alive = false }
  }, [images])
  const config = useMemo(() => ({
    editable, selected, paused: Boolean(paused),
    layout: { ...layout, objects: layout.objects.map((item) => ({ ...item, work: item.work ? String(item.work) : '' })) },
  }), [editable, layout, paused, selected])

  function receive(event) {
    if (event.kind === 'wheel' && Number.isFinite(event.delta)) {
      document.querySelector('.studio-grid')?.dispatchEvent(new CustomEvent('focusflow-wheel', { detail: event.delta }))
    } else if (event.kind === 'route' && event.id === 'campus') {
      navigate(campusPath || '/campus')
    } else if (event.kind === 'work') {
      const work = works.find((item) => String(item.artwork_id) === event.id)
      if (work) onDetails(work)
    } else if (editable) {
      const item = layout.objects.find((entry) => entry.id === event.id)
      if (!item) return
      if (event.kind === 'select') onSelect(item.id)
      else if (event.kind === 'move' && Number.isFinite(event.x) && Number.isFinite(event.y))
        onMove(item.id, furniturePosition(item.kind, event, event.y >= 87))
    }
  }

  return <div className="studio-map unity-studio-map" aria-label="工作室地圖" data-editing={editable}
    onClick={(event) => engine.current?.tap(event.clientX, event.clientY)}>
    <UnityWorld ref={engine} map="studio" config={config} onEvent={receive} stick={stick} />
  </div>
}
