import { useEffect, useState } from 'react'
import { api } from '../api.js'
import { animationAppearance } from './animationAppearance.js'
import { groundScale } from './movement.js'
import { groundDepth } from './campusGeometry.js'
import StoryActor from './StoryActor.jsx'

const REFRESH_MS = 3000

export default function CampusPresence({ player, moving }) {
  const [people, setPeople] = useState([])

  useEffect(() => {
    let alive = true
    let pending = false
    let timer
    async function heartbeat() {
      if (!alive || document.hidden || pending) return
      pending = true
      const { x, y, facing } = player.current
      const response = await api('/api/campus/presence', { method: 'PUT', body: { x, y, facing, walking: moving.current } })
      pending = false
      if (!alive) return
      setPeople(response.ok ? response.data.people : [])
      timer = setTimeout(heartbeat, REFRESH_MS)
    }
    function visibility() {
      clearTimeout(timer)
      if (document.hidden) setPeople([])
      else heartbeat()
    }
    heartbeat()
    document.addEventListener('visibilitychange', visibility)
    return () => {
      alive = false
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [moving, player])

  return people.map((person) => (
    <span key={person.user_id} className="world-resident campus-peer"
      style={{ '--map-x': `${person.x}%`, '--map-y': `${person.y}%`,
        '--ground-scale': groundScale(person.y), zIndex: Math.floor(groundDepth(person) * 10) }}>
      <span className="world-actor-motion">
        <StoryActor motion="player" facing={person.facing} walking={person.walking} outfit={animationAppearance(person.animation)} />
      </span>
      <span className="world-player-label">{person.name}</span>
    </span>
  ))
}
