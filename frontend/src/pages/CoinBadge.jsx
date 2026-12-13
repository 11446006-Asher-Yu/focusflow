import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { api } from '../api.js'
import { onCoins } from '../coins.js'
import { IconCoin } from '../icons.jsx'
import '../coins.css'

// 頂部列的學分幣餘額（學生）：換頁、收到獎勵時更新
export function CoinBadge() {
  const location = useLocation()
  const [balance, setBalance] = useState(null)

  useEffect(() => {
    let alive = true
    const load = () => api('/api/wallet').then((res) => { if (alive && res.ok) setBalance(res.data.balance) })
    load()
    const off = onCoins((reward) => {
      if (reward?.balance != null) setBalance(reward.balance)
      else load()
    })
    return () => { alive = false; off() }
  }, [location.pathname])

  return (
    <Link className="coin-badge" to="/wallet" aria-label={`學分幣 ${balance ?? ''}，查看錢包`} title="我的學分幣">
      <IconCoin size={18} /><span>{balance ?? '…'}</span>
    </Link>
  )
}

// 「獲得學分幣」提示：右下角淡入，3.5 秒後消失
export function CoinToast() {
  const [toast, setToast] = useState(null)

  useEffect(() => onCoins((reward) => {
    if (reward?.amount > 0) setToast({ ...reward, key: Date.now() })
  }), [])

  useEffect(() => {
    if (!toast) return undefined
    const id = setTimeout(() => setToast(null), 3500)
    return () => clearTimeout(id)
  }, [toast])

  if (!toast) return null
  return (
    <div className="coin-toast" role="status" key={toast.key}>
      <IconCoin size={20} />
      <span><strong>+{toast.amount}</strong> 學分幣・{toast.label}</span>
    </div>
  )
}
