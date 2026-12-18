import Icon from './Icon.jsx'
import React, { useEffect, useState, useCallback } from 'react'
import { sb, loadRef } from './lib.js'
import Login from './pages/Login.jsx'
import NewOrder from './pages/NewOrder.jsx'
import MyOrders from './pages/MyOrders.jsx'
import Board from './pages/Board.jsx'
import ToPrepare from './pages/ToPrepare.jsx'
import ProductionList from './pages/ProductionList.jsx'
import Stock from './pages/Stock.jsx'
import Admin from './pages/Admin.jsx'
import Receipt from './pages/Receipt.jsx'
import Deliveries from './pages/Deliveries.jsx'
import Analytics from './pages/Analytics.jsx'

function useHash() {
  const [hash, setHash] = useState(location.hash.slice(1) || '')
  useEffect(() => {
    const f = () => setHash(location.hash.slice(1) || '')
    addEventListener('hashchange', f)
    return () => removeEventListener('hashchange', f)
  }, [])
  return hash
}

export default function App() {
  const [session, setSession] = useState(undefined)
  const [me, setMe] = useState(null)
  const [ref, setRef] = useState(null)
  const [err, setErr] = useState('')
  const hash = useHash()

  useEffect(() => {
    sb.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = sb.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  const reloadRef = useCallback(async () => setRef(await loadRef()), [])

  useEffect(() => {
    if (!session) { setMe(null); return }
    ;(async () => {
      try {
        const { data, error } = await sb.from('app_users').select('*').eq('email', session.user.email.toLowerCase()).maybeSingle()
        if (error) throw error
        if (!data || !data.active) { setErr('This account is not active in the BHC Portal.'); return }
        setMe(data)
        await reloadRef()
      } catch (e) { setErr(e.message) }
    })()
  }, [session, reloadRef])

  if (session === undefined) return <div className="center muted">Loading…</div>
  if (!session) return <Login />
  if (err) return <div className="center"><p className="error">{err}</p><button onClick={() => sb.auth.signOut()}>Sign out</button></div>
  if (!me || !ref) return <div className="center muted">Loading…</div>

  const prod = me.is_production || me.is_admin
  const ro = !!me.is_viewer && !me.is_production && !me.is_admin
  const tabs = []
  if (me.store_code) tabs.push(['order', 'New Order'], ['mine', 'My Orders'])
  if (me.is_driver && !me.is_admin) tabs.push(['deliveries', 'My Deliveries'])
  if (prod || ro) tabs.push(['board', 'Order Board'], ['prepare', 'To Prepare'], ['production', 'Production List'], ['stock', 'Production Stock'])
  if (me.is_admin || ro) tabs.push(['analytics', 'Analytics'], ['admin', 'Admin'])

  const [page, arg] = hash.split('/')
  if (page === 'receipt') return <Receipt id={decodeURIComponent(arg || '')} ref_={ref} />
  const current = tabs.find((t) => t[0] === page) ? page : tabs[0]?.[0]
  const storeName = me.store_code ? ref.stores.find((s) => s.code === me.store_code)?.name : null

  const props = { me, ref_: ref, reloadRef, ro }
  const roles = []
  if (me.is_admin) roles.push('Admin')
  if (ro) roles.push('View only')
  if (me.is_production && !me.is_admin) roles.push('Chief of Production')
  if (me.is_driver && !me.is_admin) roles.push('Driver')
  if (me.store_code) roles.push(`Store manager · ${me.store_code} ${storeName || ''}`.trim())
  async function changePassword() {
    const p1 = prompt('New password (at least 8 characters):')
    if (p1 === null) return
    if (p1.length < 8) return alert('Use at least 8 characters.')
    const p2 = prompt('Type the new password again:')
    if (p2 !== p1) return alert('The passwords do not match.')
    const { error } = await sb.auth.updateUser({ password: p1 })
    alert(error ? error.message : 'Password changed.')
  }
  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <img src="/logo.png" alt="BHC" />
          <div>
            <div className="b1">BLAZIN' HOT CHICKEN</div>
            <div className="b2">Production &amp; Logistics Portal</div>
          </div>
        </div>
        <div className="who">
          <div className="whoname"><Icon name="user" /> {me.name || storeName || me.email}</div>
          <div className="muted small">{me.email}</div>
          <div className="roles">{roles.map((r) => <span key={r} className="role">{r}</span>)}</div>
          <button className="link" onClick={changePassword}>Change password</button> · <button className="link" onClick={() => sb.auth.signOut()}>Sign out</button>
        </div>
      </header>
      <nav className="tabs">
        {tabs.map(([k, label]) => (
          <a key={k} href={'#' + k} className={k === current ? 'on' : ''}>{label}</a>
        ))}
      </nav>
      {ro && <div className="viewbar"><Icon name="eye" /> View only — you can see everything, but changes are made by Production &amp; Logistics management.</div>}
      <main>
        {current === 'deliveries' && <Deliveries {...props} />}
        {current === 'order' && <NewOrder {...props} />}
        {current === 'mine' && <MyOrders {...props} />}
        {current === 'board' && <Board {...props} />}
        {current === 'prepare' && <ToPrepare {...props} />}
        {current === 'production' && <ProductionList {...props} />}
        {current === 'stock' && <Stock {...props} />}
        {current === 'analytics' && <Analytics {...props} />}
        {current === 'admin' && <Admin {...props} />}
      </main>
    </div>
  )
}
