import Tasks from './modules/Tasks.jsx'
import { ask } from './dialog.jsx'
import Icon from './Icon.jsx'
import { HelpHost, HelpTab } from './Help.jsx'
import ErrorBoundary from './ErrorBoundary.jsx'
import React, { useEffect, useState, useCallback } from 'react'
import { sb, loadRef } from './lib.js'
import Login, { NewPassword } from './pages/Login.jsx'
import ToastLab from './pages/ToastLab.jsx'
import FryPlanner from './pages/FryPlanner.jsx'
import ScanInvoice from './pages/ScanInvoice.jsx'
import NewOrder from './pages/NewOrder.jsx'
import MyOrders from './pages/MyOrders.jsx'
import Orders from './pages/Board.jsx'
import ProductionList from './pages/ProductionList.jsx'
import Stock from './pages/Stock.jsx'
import Admin from './pages/Admin.jsx'
import Receipt from './pages/Receipt.jsx'
import Deliveries from './pages/Deliveries.jsx'
import Analytics from './pages/Analytics.jsx'
import { Desktop, Access, Greeting, Stores, Shell, Integrations, loadWorkspace } from './Workspace.jsx'
import Evaluations from './modules/Evaluations.jsx'
import Inventory from './modules/Inventory.jsx'
import Finances from './modules/Finances.jsx'
import SupplyOrders from './pages/SupplyOrders.jsx'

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
  const [ws, setWs] = useState(null)
  const [menu, setMenu] = useState(false)
  const [canScan, setCanScan] = useState(false)   // may scan invoices with the camera (Finances > Settings > Scan Invoices)
  const [fryMine, setFryMine] = useState(null)   // the store whose Fry Station this account may open
  // opened from the reset-password e-mail: ask for the new password first
  const [recovery, setRecovery] = useState(() => /type=recovery/.test(location.hash))
  const hash = useHash()

  useEffect(() => {
    sb.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = sb.auth.onAuthStateChange((e, s) => { if (e === 'PASSWORD_RECOVERY') setRecovery(true); setSession(s) })
    return () => data.subscription.unsubscribe()
  }, [])

  const reloadRef = useCallback(async () => setRef(await loadRef()), [])
  const reloadWs = useCallback(async () => { if (session) setWs(await loadWorkspace(session.user.email.toLowerCase())) }, [session])

  useEffect(() => {
    if (!session) { setMe(null); return }
    ;(async () => {
      try {
        const { data, error } = await sb.from('app_users').select('*').eq('email', session.user.email.toLowerCase()).maybeSingle()
        if (error) throw error
        if (!data || !data.active) { setErr('This account is not active in the BHC Portal.'); return }
        // the master account is Admin in every module
        setMe(data.is_ws_admin ? { ...data, is_admin: true } : data)
        await Promise.all([reloadRef(), reloadWs(), sb.rpc('fry_station_mine').then(({ data }) => setFryMine(data || null)), sb.rpc('fin_can_scan').then(({ data }) => setCanScan(data === true))])
      } catch (e) { setErr(e.message) }
    })()
  }, [session, reloadRef])

  if (session === undefined) return <div className="center muted">Loading…</div>
  if (session && recovery) return <NewPassword onDone={() => setRecovery(false)} />
  if (!session) return <Login />
  if (err) return <div className="center"><p className="error">{err}</p><button onClick={() => { location.hash = '#home'; sb.auth.signOut() }}>Sign out</button></div>
  if (!me || !ref || !ws) return <div className="center muted">Loading…</div>

  const prod = me.is_production || me.is_admin
  const ro = !!me.is_viewer && !me.is_production && !me.is_admin
  const tabs = []
  if (me.store_code) tabs.push(['order', 'New Order'], ['mine', 'My Orders'])
  if (me.is_driver && !me.is_admin) tabs.push(['deliveries', 'My Deliveries'])
  if (prod || ro) tabs.push(['orders', 'Spice Orders'], ['supply', 'Supply Orders'], ['production', 'Production List'], ['stock', 'Production Stock'])
  if (me.is_admin || ro) tabs.push(['analytics', 'Analytics'])
  // module settings open from the gear in the top bar (module admins only)
  if (me.is_admin) tabs.push(['admin', 'Settings', true])

  const [page0, arg] = hash.split('/')
  const page = page0 === 'board' || page0 === 'prepare' ? 'orders' : page0   // old links
  if (page === 'receipt') return <Receipt id={decodeURIComponent(arg || '')} ref_={ref} />
  // workspace screens; any old Production link (#board, #order…) still opens Production & Supply
  const canProd = ws.mine.includes('production')
  const view = page === 'workspace' && me.is_ws_admin ? 'workspace'
    : page === 'stores' && me.is_ws_admin ? 'stores'
    : page === 'integrations' && me.is_ws_admin ? 'integrations'
    : page === 'toastlab' && me.is_ws_admin ? 'toastlab'
    : page === 'fryplanner' && (me.is_ws_admin || fryMine) ? 'fryplanner'
    : page === 'eval' && ws.mine.includes('evaluations') ? 'evaluations'
    : page === 'inv' && ws.mine.includes('inventory') ? 'inventory'
    : page === 'fin' && ws.mine.includes('finances') ? 'finances'
    : page === 'tasks' ? 'tasks'
    : page === 'scan' && canScan ? 'scan'
    : canProd && (page === 'prod' || tabs.some((t) => t[0] === page)) ? 'production' : 'home'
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
    const p1 = await ask.prompt('Change password\nNew password (at least 8 characters):', '', { password: true, okText: 'Next' })
    if (p1 === null) return
    if (p1.length < 8) return ask.alert('Use at least 8 characters.')
    const p2 = await ask.prompt('Change password\nType the new password again:', '', { password: true, okText: 'Save password' })
    if (p2 !== p1) return ask.alert('The passwords do not match.')
    const { error } = await sb.auth.updateUser({ password: p1 })
    ask.alert(error ? error.message : 'Password changed.')
  }
  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <a href="#home" className="brandlink" aria-label="Go to desktop"><img src="/logo.png" alt="BHC" /></a>
          <div>
            <div className="b1">BLAZIN' HOT CHICKEN</div>
            <div className="b2">{view === 'scan' ? 'Scan an Invoice' : view === 'production' ? 'Production & Supply' : view === 'evaluations' ? 'Evaluations' : view === 'inventory' ? 'Store Inventory' : view === 'finances' ? 'Finances' : view === 'workspace' ? 'Workspace · Users & Permissions' : view === 'stores' ? 'Workspace · Stores' : view === 'integrations' ? 'Workspace · Integrations' : view === 'toastlab' ? 'Toast Lab' : view === 'fryplanner' ? 'Fry Planner' : view === 'tasks' ? 'Tasks' : 'Workspace'}</div>
          </div>
        </div>
        <div className="topright">
        <div id="greetslot" className="greetslot">
          {view !== 'evaluations' && view !== 'inventory' && <Greeting me={me} roles={view === 'production' ? roles : view === 'finances' ? ['Management'] : view === 'home' && me.is_ws_admin ? ['Master account'] : []} />}
        </div>
        </div>
      </header>
      <Shell me={me} ws={ws} current={view === 'home' ? 'home' : view} onPassword={changePassword}>
      <HelpHost view={view} />
      <ErrorBoundary k={hash}>
      {view === 'home' && <main><Desktop me={me} ws={ws} fryMine={fryMine} canScan={canScan} /></main>}
      {view === 'workspace' && <main><Access ws={ws} reloadWs={reloadWs} ref_={ref} reloadRef={reloadRef} /></main>}
      {view === 'stores' && <main><Stores ref_={ref} reloadRef={reloadRef} /></main>}
      {view === 'integrations' && <main><Integrations ref_={ref} reloadRef={reloadRef} /></main>}
      {view === 'toastlab' && <main><ToastLab ref_={ref} /></main>}
      {view === 'fryplanner' && <FryPlanner ref_={ref} reloadRef={reloadRef} route={hash.split('/').slice(1)} storeOnly={me.is_ws_admin ? null : fryMine} />}
      {view === 'evaluations' && <Evaluations me={me} ref_={ref} route={hash.split('/').slice(1)} />}
      {view === 'inventory' && <Inventory me={me} ref_={ref} route={hash.split('/').slice(1)} />}
      {view === 'finances' && <Finances me={me} ref_={ref} route={hash.split('/').slice(1)} />}
      {view === 'tasks' && <Tasks me={me} route={hash.split('/').slice(1)} />}
      {view === 'scan' && <ScanInvoice me={me} ref_={ref} />}
      {view === 'production' && <>
        <nav className="tabs">
          {tabs.filter((t) => !t[2]).map(([k, label]) => (
            <a key={k} href={'#' + k} className={k === current ? 'on' : ''}>{label}</a>
          ))}
          <HelpTab />
          {me.is_admin && <a href="#admin" className={'tabgear' + (current === 'admin' ? ' on' : '')} aria-label="Production & Supply settings" title="Settings"><Icon name="settings" size={20} /> <span>Settings</span></a>}
        </nav>
        {ro && <div className="viewbar"><Icon name="eye" /> View only — you can see everything, but changes are made by Production &amp; Supply management.</div>}
        <main>
          {current === 'deliveries' && <Deliveries {...props} />}
          {current === 'order' && <NewOrder {...props} />}
          {current === 'mine' && <MyOrders {...props} />}
          {current === 'orders' && <Orders {...props} />}
          {current === 'supply' && <SupplyOrders {...props} />}
          {current === 'production' && <ProductionList {...props} />}
          {current === 'stock' && <Stock {...props} />}
          {current === 'analytics' && <Analytics {...props} />}
          {current === 'admin' && <Admin {...props} />}
        </main>
      </>}
      </ErrorBoundary>
      </Shell>
    </div>
  )
}
