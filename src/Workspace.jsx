import { openHelp } from './Help.jsx'
import { ask } from './dialog.jsx'
// BHC Workspace: the desktop of modules, the side menu, and who sees which module.
import React, { useEffect, useState } from 'react'
import Icon from './Icon.jsx'
import { sb, check } from './lib.js'
import ModuleArt, { hasArt } from './ModuleArt.jsx'
import { myOpenTasks } from './modules/Tasks.jsx'
// my open tasks, kept fresh (the menu badge and the Desktop)
function useMyTasks() {
  const [list, setList] = useState(null)
  useEffect(() => {
    let live = true
    const load = () => myOpenTasks().then((l) => { if (live) setList(l) }).catch(() => {})
    load(); const t = setInterval(load, 5 * 60e3)
    addEventListener('tasks', load); addEventListener('hashchange', load)
    return () => { live = false; clearInterval(t); removeEventListener('tasks', load); removeEventListener('hashchange', load) }
  }, [])
  return list
}

// where each module opens (its first page is chosen by the module itself)
const MENU_ICON = { production: 'truck', evaluations: 'clipboard', inventory: 'box', finances: 'wallet' }
export const MODULE_HOME = { production: '#prod', evaluations: '#eval', inventory: '#inv', finances: '#fin' }
// management-only modules: green tile so they stand out
const MGMT = ['finances']
// fallback when the workspace tables are not there yet
export const FALLBACK_MODULES = [{ key: 'production', name: 'Production & Supply', description: 'Spice & sauce orders, supply orders, production list, stock and ingredient cost', icon: 'box', sort: 1, active: true }]

export async function loadWorkspace(email) {
  const [m, um, me] = await Promise.all([
    sb.from('modules').select('*').eq('active', true).order('sort'),
    sb.from('user_modules').select('module_key').eq('email', email),
    sb.from('app_users').select('is_ws_admin').eq('email', email).maybeSingle(),
  ])
  if (m.error || um.error) return { modules: FALLBACK_MODULES, mine: ['production'], ready: false }
  // the master account opens every module
  const mine = me.data?.is_ws_admin ? m.data.map((x) => x.key) : um.data.map((x) => x.module_key)
  return { modules: m.data, mine, ready: true }
}

export const initialsOf = (t) => (t || '').split(/[\s@._/-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()

// "Hi, Name" + e-mail (+ the person's role in this module)
export function Greeting({ me, roles = [], children }) {
  const first = (me.name || '').split(/[\s/]/)[0]
  return (
    <div className="greet">
      <h2>{first ? `Hi, ${first}` : 'Welcome'}</h2>
      <div className="greetsub">
        <span className="greetmail">{me.email}</span>
        {roles.map((r) => <span key={r} className="role">{r}</span>)}
      </div>
      {children}
    </div>
  )
}

// a store manager's own numbers, on top of their home page: Labor % live (Toast, every 5 minutes) and
// Food cost % of the last closed week, with the date of the last invoice loaded. Percentages only.
const shortDay = (d) => (d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '')
// task reminders on this phone (web push): shown until they are on
const b64u = (s) => { const p = '='.repeat((4 - s.length % 4) % 4); const r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...r].map((c) => c.charCodeAt(0))) }
function PushCard() {
  const ok = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent)
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone
  const [state, setState] = useState('checking')
  const [msg, setMsg] = useState('')
  useEffect(() => {
    if (!ok) { setState(ios && !standalone ? 'icon' : 'none'); return }
    if (Notification.permission === 'denied') { setState('blocked'); return }
    navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).then((s) => setState(s ? 'on' : 'off')).catch(() => setState('off'))
  }, [])
  const turnOn = async () => {
    setMsg(''); setState('working')
    try {
      const perm = await Notification.requestPermission()
      if (perm !== 'granted') { setState(perm === 'denied' ? 'blocked' : 'off'); return }
      const { data: key } = await sb.rpc('push_public_key')
      const reg = await navigator.serviceWorker.ready
      const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(key) })
      const j = sub.toJSON()
      const { data: { user } } = await sb.auth.getUser()
      const { error } = await sb.from('push_subs').upsert({ endpoint: j.endpoint, email: user.email.toLowerCase(), p256dh: j.keys.p256dh, auth: j.keys.auth, agent: navigator.userAgent.slice(0, 200) })
      if (error) throw error
      await sb.functions.invoke('task-push', { body: { action: 'test' } })
      setState('on')
    } catch (e) { setMsg(e.message || String(e)); setState('off') }
  }
  if (['checking', 'on', 'none'].includes(state)) return null
  return (
    <div className="plcard pushcard">
      <div className="plcardhead"><h3>Task reminders on your phone</h3><span className="small">A notification when a task comes up or goes past due</span></div>
      <div className="pushbody">
        {state === 'icon' && <p className="muted">Open the portal from its icon on your home screen, then turn reminders on here. On iPhone, add it with Share, then “Add to Home Screen”.</p>}
        {state === 'blocked' && <p className="muted">Notifications are blocked for the portal. Allow them in your phone’s settings for BHC Portal, then come back here.</p>}
        {(state === 'off' || state === 'working') && <button className="small" disabled={state === 'working'} onClick={turnOn}>{state === 'working' ? 'Turning on…' : 'Turn on reminders'}</button>}
        {msg && <p className="notice">{msg}</p>}
      </div>
    </div>)
}

function StoreKpis({ me }) {
  const [k, setK] = useState(null)
  useEffect(() => {
    let live = true
    const load = () => sb.rpc('store_kpis').then(({ data }) => { if (live) setK(data || null) })
    load(); const t = setInterval(load, 5 * 60e3)
    return () => { live = false; clearInterval(t) }
  }, [])
  if (!k) return null
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
  const fresh = k.labor_day && (k.labor_day === today || Date.now() - Date.parse(k.labor_at) < 6 * 3600e3)
  const at = k.labor_at ? new Date(k.labor_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' }) : ''
  return (
    <div className="plcard storekpis">
      <div className="plcardhead"><h3>Your store · {k.store}</h3><span className="small">Labor and food cost as a % of net sales, and ticket times</span></div>
      <div className="plstats plstats2 storekpistats">
        <div className="plstat">
          {k.labor_goal != null && <em className={'plgoal' + (fresh && k.labor_pct != null ? (k.labor_pct <= k.labor_goal ? ' ok' : ' no') : '')}>Goal {+k.labor_goal}%</em>}
          <span>Labor % <span className="tag kpilive">Live</span></span>
          <b>{fresh && k.labor_pct != null ? k.labor_pct.toFixed(1) + '%' : '—'}</b>
          <small>{!fresh ? 'Waiting for today’s first sales' : k.labor_pct == null ? 'No sales yet today' : `Today · ${at}${k.clocked_in ? ` · ${k.clocked_in} in` : ''}`}</small>
        </div>
        <div className="plstat">
          {k.food_goal != null && <em className={'plgoal' + (k.food_pct != null ? (Number(k.food_pct) <= k.food_goal ? ' ok' : ' no') : '')}>Goal {+k.food_goal}%</em>}
          <span>Food cost % <span className="tag">Last week</span></span>
          <b>{k.food_pct != null ? Number(k.food_pct).toFixed(1) + '%' : '—'}</b>
          <small>{shortDay(k.week_from)} – {shortDay(k.week_to)}{k.invoices_through ? ` · invoices to ${shortDay(k.invoices_through)}` : ' · no invoices yet'}</small>
        </div>
        <div className="plstat ttstat">
          <span>Ticket time <span className="tag kpilive">Live</span></span>
          {[['All orders', k.tt_avg], ['Drive-thru', k.tt_dt_avg], ['Last 5', k.tt_last5]].map(([lbl, v]) => (
            <div className="ttline" key={lbl}><i>{lbl}</i><b>{fresh && v != null ? mmss(v) : '—'}</b></div>))}
          <small>{!fresh || !k.tt_n ? 'No finished orders yet today' : `Average today · ${k.tt_n} orders${k.tt_dt_n ? ` · ${k.tt_dt_n} drive-thru` : ''}`}</small>
        </div>
        <div className="plstat ttstat">
          <span>Speed goal <span className="tag kpilive">Live</span></span>
          {[['All orders', k.tt_pct, k.tt_goal_pct, k.tt_goal], ['Drive-thru', k.tt_dt_pct, k.tt_dt_goal_pct, k.tt_dt_goal]].map(([lbl, v, gp, g]) => (
            <div className="ttline" key={lbl}>
              <i>{lbl}</i><b>{fresh && v != null ? v + '%' : '—'}</b>
              {gp != null && g != null && <em className={'plgoal' + (fresh && v != null ? (v >= gp ? ' ok' : ' no') : '')}>Goal {+gp}% · {mmss(g)}</em>}
            </div>))}
          <small>{!fresh || !k.tt_n ? 'No finished orders yet today' : 'Orders ready within the goal time, today'}</small>
        </div>
      </div>
    </div>)
}

// the Desktop reminder: what is still open for me (late first)
function MyTasksCard() {
  const list = useMyTasks()
  const [busy, setBusy] = useState(null)
  if (!list || !list.length) return null
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
  const late = list.filter((x) => x.overdue).length, dueToday = list.filter((x) => x.due === today).length
  const all = [...list].sort((a, b) => a.due.localeCompare(b.due))
  // marked right here; it disappears once done
  async function done(x) {
    setBusy(x.def_id + (x.store_code || '') + x.pstart)
    const { error } = await sb.rpc('task_mark', { p_def: x.def_id, p_store: x.store_code, p_start: x.pstart, p_done: true })
    setBusy(null)
    if (error) ask.alert(error.message); else dispatchEvent(new Event('tasks'))
  }
  return (
    <div className="plcard mytasks">
      <div className="plcardhead"><div><h3>My Tasks</h3><span className="small">{list.length} open{late ? ` · ${late} overdue` : ''}{dueToday ? ` · ${dueToday} due today` : ''}</span></div></div>
      <div className="mytasklist">{all.map((x) => { const k = x.def_id + (x.store_code || '') + x.pstart; return (
        <div key={k} className="taskline">
          <span><b>{x.title}</b>{x.store_name ? <span className="muted small"> · {x.store_name}</span> : null}{x.details && <div className="muted small">{x.details}</div>}</span>
          <span className={'spill ' + (x.overdue ? 'bad' : x.due === today ? 'warn' : 'even')}>{x.overdue ? 'Overdue' : x.due === today ? 'Due today' : 'Due ' + new Date(x.due + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })}</span>
          {x.manual ? <button className="small" disabled={busy === k} onClick={() => done(x)}>{busy === k ? '…' : 'Mark done'}</button> : <span className="muted small taskauto">Closes by itself</span>}
        </div>) })}</div>
    </div>)
}

// the confirmation after a scan was sent (shown for a few seconds on the home page)
function ScanSent() {
  const [msg, setMsg] = useState(() => { try { const m = sessionStorage.getItem('scanSent'); sessionStorage.removeItem('scanSent'); return m } catch { return null } })
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 6000); return () => clearTimeout(t) }, [msg])
  return msg ? <p className="ok scansent" role="status"><Icon name="done" size={18} /> {msg}</p> : null
}

export function Desktop({ me, ws, fryMine = null, canScan = false }) {
  const mods = ws.modules.filter((m) => ws.mine.includes(m.key))
  return (
    <section className="desktop">
      <ScanSent />
      {canScan && <a className="btn primary homescan" href="#scan"><Icon name="camera" size={26} /> Scan an invoice</a>}
      <MyTasksCard />
      <PushCard />
      {me.store_code && <StoreKpis me={me} />}
      <p className="muted">Choose where you want to work.</p>
      {!mods.length && <p className="notice">You don't have access to any module yet. Ask management to give you access.</p>}
      <div className="tiles">
        {mods.map((m) => (
          <a key={m.key} className={'tile' + (MGMT.includes(m.key) ? ' mgmttile' : '')} href={MODULE_HOME[m.key] || '#home'}>
            <span className={'tileicon' + (MGMT.includes(m.key) ? ' mgmt' : '')}>{hasArt(m.key) ? <ModuleArt name={m.key} size={58} /> : <Icon name={m.icon || 'grid'} size={38} />}</span>
            <span className="tilename">{m.name}{MGMT.includes(m.key) && <span className="tag mgmttag">Management</span>}</span>
            {m.description && <span className="tiledesc">{m.description}</span>}
          </a>
        ))}
        {me.is_ws_admin && (
          <a className="tile labtile" href="#toastlab">
            <span className="tileicon"><Icon name="refresh" size={38} /></span>
            <span className="tilename">Toast Lab <span className="tag beta">Test</span></span>
            <span className="tiledesc">Ticket times from Toast, by store and by hour. Only you can see this while we build it.</span>
          </a>)}
        {!me.is_ws_admin && fryMine && (
          <a className="tile" href="#fryplanner/station">
            <span className="tileicon"><Icon name="clipboard" size={38} /></span>
            <span className="tilename">Fry Station</span>
            <span className="tiledesc">When to drop chicken and how much, from today's Toast orders.</span>
          </a>)}
        {me.is_ws_admin && (
          <a className="tile labtile" href="#fryplanner">
            <span className="tileicon"><Icon name="clipboard" size={38} /></span>
            <span className="tilename">Fry Planner <span className="tag beta">Test</span></span>
            <span className="tiledesc">How much chicken and fries to drop, and when, from Toast sales. Only you can see this for now.</span>
          </a>)}
      </div>
    </section>
  )
}

// the workspace menu: a drawer from the ☰ button, or a fixed side column on the workspace settings pages
function MenuBody({ me, ws, current, onPassword, onClose, side, onCollapse }) {
  const mods = ws.modules.filter((m) => ws.mine.includes(m.key))
  const tasks = useMyTasks()
  const go = () => onClose && onClose()
  return (
    <nav className={'drawer' + (side ? ' sidenav' : '')} aria-label="Workspace menu" onClick={(e) => e.stopPropagation()}>
      <div className="drawertop">
        <span className="avatar">{initialsOf(me.name || me.email)}</span>
        <span className="pwho"><b>{me.name || me.email}</b><span className="pemail">{me.email}</span></span>
        {!side && <button className="iconbtn" onClick={onClose} aria-label="Close menu"><Icon name="x" size={20} /></button>}
        {side && <button className="iconbtn sidetoggle" onClick={onCollapse} aria-label="Hide menu" title="Hide menu"><Icon name="left" size={18} /></button>}
      </div>
      <a href="#home" onClick={go} className={current === 'home' ? 'on' : ''}><Icon name="grid" size={18} /> Desktop</a>
      <a href="#tasks" onClick={go} className={current === 'tasks' ? 'on' : ''}><Icon name="check" size={18} /> Tasks{tasks?.length > 0 && <span className="taskbadge">{tasks.length}</span>}</a>
      <div className="drawerlabel">MODULES</div>
      {mods.map((m) => <a key={m.key} href={MODULE_HOME[m.key] || '#home'} onClick={go} className={current === m.key ? 'on' : ''}><Icon name={MENU_ICON[m.key] || m.icon || 'grid'} size={18} /> {m.name}</a>)}
      <div className="drawerlabel">SETTINGS</div>
      {me.is_ws_admin && <a href="#workspace" onClick={go} className={current === 'workspace' ? 'on' : ''}><Icon name="users" size={18} /> Users &amp; Permissions</a>}
      {me.is_ws_admin && <a href="#stores" onClick={go} className={current === 'stores' ? 'on' : ''}><Icon name="bag" size={18} /> Stores</a>}
      {me.is_ws_admin && <a href="#integrations" onClick={go} className={current === 'integrations' ? 'on' : ''}><Icon name="refresh" size={18} /> Integrations</a>}
      <button className="drawerbtn" onClick={() => { go(); onPassword() }}><Icon name="lock" size={18} /> Change password</button>
      <button className="drawerbtn" onClick={() => { go(); openHelp() }}><span className="drawerhelp">?</span> Help</button>
      <div className="drawerfill" />
      <button className="drawerbtn" onClick={() => { location.hash = '#home'; sb.auth.signOut() }}><Icon name="logout" size={18} /> Sign out</button>
    </nav>
  )
}

export function Menu({ open, onClose, me, ws, current, onPassword }) {
  useEffect(() => {
    if (!open) return
    const f = (e) => e.key === 'Escape' && onClose()
    addEventListener('keydown', f); return () => removeEventListener('keydown', f)
  }, [open])
  if (!open) return null
  return <div className="menuwrap" onClick={onClose}><MenuBody {...{ me, ws, current, onPassword, onClose }} /></div>
}

// the menu lives under the red line: a slim rail with ☰ when closed, a column (with an arrow to hide it) when open.
// On phones the open menu slides over the page instead of pushing it.
const isPhone = () => typeof matchMedia === 'function' && matchMedia('(max-width: 900px)').matches
export function Shell({ me, ws, current, onPassword, children }) {
  const [open, setOpen] = useState(() => { if (isPhone()) return false; try { return localStorage.getItem('sideMenu') === 'open' } catch { return false } })
  const set = (v) => { setOpen(v); if (!isPhone()) try { localStorage.setItem('sideMenu', v ? 'open' : 'hidden') } catch {} }
  useEffect(() => { // phones: close after choosing a page
    const f = () => { if (isPhone()) setOpen(false) }
    addEventListener('hashchange', f); return () => removeEventListener('hashchange', f)
  }, [])
  return (
    <div className={'shell' + (open ? ' sideopen' : '')}>
      <aside className="sidecol">
        {open
          ? <MenuBody {...{ me, ws, current, onPassword }} side onCollapse={() => set(false)} onClose={() => isPhone() && set(false)} />
          : <button className="iconbtn railbtn" onClick={() => set(true)} aria-label="Open menu" title="Menu"><Icon name="menu" size={22} /></button>}
      </aside>
      {open && <div className="sideshade" onClick={() => set(false)} />}
      <div className="shellmain">{children}</div>
    </div>
  )
}

// roles inside each module (one per person per module)
export const MODULE_ROLES = {
  production: [
    ['admin', 'Admin', 'Everything in the module: cancel, edit and close orders, PARs, products, stores, ingredient cost'],
    ['chief', 'Chief of Production', 'Order Board, To Prepare, Production List and Stock; marks orders Prepared and Shipped'],
    ['store', 'Store Manager', 'Orders for their store and confirms what they received'],
    ['driver', 'Driver', 'Only My Deliveries; marks orders Delivered'],
    ['viewer', 'Viewer', 'Sees everything, changes nothing'],
  ],
  evaluations: [
    ['admin', 'Admin', 'Everything, plus reopen and delete scorecards, aspects and weights'],
    ['evaluator', 'Evaluator', 'Starts and scores scorecards; sees every store'],
    ['store', 'Store Manager', 'Sees their own store’s scorecards and comments on them'],
    ['viewer', 'Viewer', 'Sees every store’s results, changes nothing'],
  ],
  finances: [
    ['admin', 'Admin', 'Sees every report; adds, edits and deletes expenses and purchases. Settings and goals: master account only'],
    ['viewer', 'Viewer', 'Sees every report, changes nothing'],
  ],
  inventory: [
    ['admin', 'Admin', 'Items, vendors and PARs; counts for any store; sees every store’s orders'],
    ['store', 'Store Manager', 'Counts their store and submits the order; sees their own orders'],
    ['viewer', 'Viewer', 'Sees every store’s orders, changes nothing'],
  ],
}
const roleName = (mod, r) => MODULE_ROLES[mod]?.find((x) => x[0] === r)?.[1] || r
// the role a person has today in each module (null = no access)
function rolesOf(u, grants, evalRoles, invRoles = {}, finRoles = {}) {
  const has = (k) => grants.some((g) => g.email === u.email && g.module_key === k)
  const prod = !has('production') ? null : u.is_admin ? 'admin' : u.is_production ? 'chief' : u.is_driver ? 'driver' : u.is_viewer ? 'viewer' : u.store_code ? 'store' : ''
  const ev = !has('evaluations') ? null : evalRoles[u.email] || (u.store_code ? 'store' : '')
  const inv = !has('inventory') ? null : invRoles[u.email] || (u.store_code ? 'store' : '')
  const fin = !has('finances') ? null : finRoles[u.email] || ''
  return { production: prod, evaluations: ev, inventory: inv, finances: fin }
}

/* ── Toast employees (brought from Toast every night), shared by Users, Stores and Integrations ── */
export const empName = (e) => e ? `${e.chosen_name || e.first_name || ''} ${e.last_name || ''}`.trim() || 'No name' : ''
async function loadEmployees() {
  const out = []
  for (let i = 0; i < 20; i++) {
    const { data, error } = await sb.from('employees').select('guid,store_code,first_name,last_name,chosen_name,email,jobs,active,synced_at').order('guid').range(i * 1000, i * 1000 + 999)
    if (error) return []
    out.push(...data); if (data.length < 1000) break
  }
  return out
}
function useEmployees() {
  const [emps, setEmps] = useState(null)
  const reload = () => loadEmployees().then(setEmps)
  useEffect(() => { reload() }, [])
  return [emps || [], !!emps, reload]
}
const isMgrJob = (e) => (e.jobs || []).some((j) => /manager|gm\b|general/i.test(j))
// one person can be in Toast once per store: the same guid in several stores is the same person
const byGuid = (emps, g) => g ? emps.find((e) => e.guid === g) : null
const byEmail = (emps, email) => { const x = (email || '').trim().toLowerCase(); return x ? emps.find((e) => e.email === x) : null }
// Toast keeps one record per store: the same person (same e-mail) in several stores is one person
const sameOf = (emps, g) => { const e0 = emps.find((e) => e.guid === g); return emps.filter((e) => e.guid === g || (e0?.email && e.email === e0.email)) }
// the stores a person manages: their Toast profile (any of their per-store records) is the store's manager
const managedBy = (stores, emps, guid, name) => {
  const gs = new Set(guid ? sameOf(emps, guid).map((e) => e.guid).concat(guid) : [])
  const nm = (name || '').trim().toLowerCase()
  return stores.filter((s) => (s.manager_employee && gs.has(s.manager_employee)) || (!s.manager_employee && nm && (s.manager_name || '').trim().toLowerCase() === nm))
}
const storesOfGuid = (emps, g) => [...new Set(sameOf(emps, g).map((e) => e.store_code))].sort()
function ToastPerson({ e, emps, note }) {
  if (!e) return null
  const sts = storesOfGuid(emps, e.guid)
  return <span className="toastwho"><b>{empName(e)}</b><span className="pemail">{[sts.join(', '), [...new Set(sameOf(emps, e.guid).flatMap((x) => x.jobs || []))].join(', '), e.email].filter(Boolean).join(' · ')}</span>{note && <span className="pemail">{note}</span>}</span>
}
// search Toast employees by name or e-mail; onPick(employee)
function ToastSearch({ emps, onPick, store, placeholder = 'Search Toast employees by name or e-mail', autoFocus }) {
  const [q, setQ] = useState('')
  const f = (t) => (t || '').toLowerCase()
  const words = f(q).split(/\s+/).filter(Boolean)
  const seen = new Set()
  const hits = !words.length ? [] : emps.filter((e) => (!store || e.store_code === store) && words.every((w) => f(`${e.first_name} ${e.last_name} ${e.chosen_name} ${e.email}`).includes(w)))
    .sort((a, b) => (b.active - a.active) || empName(a).localeCompare(empName(b))).filter((e) => { const k = e.email || e.guid; return !seen.has(k) && seen.add(k) }).slice(0, 8)
  return (
    <div className="toastsearch">
      <label className="searchbox"><Icon name="search" size={18} /><input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label={placeholder} autoFocus={autoFocus} /></label>
      {words.length > 0 && <div className="toasthits">
        {hits.map((e) => <button type="button" key={e.guid} className="toasthit" onClick={() => { onPick(e); setQ('') }}>
          <ToastPerson e={e} emps={emps} />{!e.active && <span className="muted small">Inactive in Toast</span>}</button>)}
        {!hits.length && <p className="muted small">Nobody in Toast matches “{q}”.</p>}
      </div>}
    </div>)
}

// master account: add people and set, in one card, their modules and their role in each
export function Access({ ws, reloadWs, ref_, reloadRef }) {
  const [users, setUsers] = useState(null)
  const [grants, setGrants] = useState([])
  const [evalRoles, setEvalRoles] = useState({})
  const [invRoles, setInvRoles] = useState({})
  const [finRoles, setFinRoles] = useState({})
  const [accts, setAccts] = useState({})
  const [q, setQ] = useState('')
  const [fMod, setFMod] = useState('')     // '' = all, a module key, or 'none'
  const [fRole, setFRole] = useState('')
  const [fActive, setFActive] = useState('active')
  const [card, setCard] = useState(null)   // { isNew, email, name, active, roles: { production, evaluations }, toast }
  const [m, setM] = useState(null)
  const [emps, empsReady] = useEmployees()
  const load = async () => {
    try {
      const [u, g, r, a, ir, fr] = await Promise.all([sb.from('app_users').select('*').order('name'), sb.from('user_modules').select('*'), sb.from('eval_roles').select('*'), sb.rpc('admin_accounts'), sb.from('inv_roles').select('*'), sb.from('fin_roles').select('*')])
      setUsers(check(u)); setGrants(check(g)); setEvalRoles(r.error ? {} : Object.fromEntries(r.data.map((x) => [x.email, x.role])))
      setInvRoles(ir.error ? {} : Object.fromEntries(ir.data.map((x) => [x.email, x.role])))
      setFinRoles(fr.error ? {} : Object.fromEntries(fr.data.map((x) => [x.email, x.role])))
      if (!a.error) setAccts(Object.fromEntries(a.data.map((x) => [x.email, x])))
    } catch (e) { setM({ err: e.message }) }
  }
  useEffect(() => { load() }, [])
  if (!ws.ready) return <section><h2>Users &amp; Permissions</h2><p className="notice">The workspace tables are not set up yet.</p></section>
  if (!users) return <p className="muted">Loading…</p>
  const storeName = (c) => ref_.stores.find((s) => s.code === c)?.name || c
  const mods = ws.modules.filter((mo) => MODULE_ROLES[mo.key])
  // a store's e-mail belongs to the store: its Store Manager's name and store come from the store card
  const storeOf = (email) => { const e = (email || '').trim().toLowerCase(); return e ? ref_.stores.find((s) => s.email === e) : null }
  // who a user is in Toast: a store's e-mail is its manager; anyone else is linked by hand or found by e-mail
  const toastOf = (email, guid) => {
    const st = storeOf(email)
    if (st) return { e: byGuid(emps, st.manager_employee), via: 'store', st }
    const e = guid === '' ? null : byGuid(emps, guid) || (guid == null ? byEmail(emps, email) : null)
    return { e, via: guid ? 'linked' : e ? 'email' : '' }
  }

  // card.toast: undefined = not chosen (found by e-mail if it matches), '' = not linked, guid = linked
  const openNew = () => { setM(null); setCard({ isNew: true, email: '', name: '', active: true, roles: {}, toast: undefined, was: null, mgr: false, mgrOf: [], mgrWas: [] }) }
  const openEdit = (u) => {
    setM(null)
    const ms = storeOf(u.email) ? [] : managedBy(ref_.stores, emps, toastOf(u.email, u.toast_employee).e?.guid, u.name).map((x) => x.code)
    setCard({ isNew: false, email: u.email, name: u.name || '', active: !!u.active, roles: rolesOf(u, grants, evalRoles, invRoles, finRoles), toast: u.toast_employee || undefined, was: u.toast_employee || null, mgr: ms.length > 0, mgrOf: ms, mgrWas: ms })
  }
  async function save() {
    try {
      const c = card
      const email = c.email.trim().toLowerCase()
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Type a valid e-mail.')
      if (c.isNew && users.some((u) => u.email === email)) throw new Error('This e-mail is already in the workspace.')
      const missing = mods.filter((mo) => c.roles[mo.key] === '')
      if (missing.length) throw new Error('Choose a role in: ' + missing.map((mo) => mo.name).join(', '))
      const isStore = Object.values(c.roles).includes('store')
      const st = isStore ? storeOf(email) : null
      if (isStore && !st) throw new Error('This e-mail doesn’t belong to any store. Add it to the store’s card in Stores first.')
      const who = isStore ? st.manager_name || st.name : c.name.trim()
      if (!who) throw new Error('Type the person’s name.')
      if (!isStore && c.mgr && !c.mgrOf.length) throw new Error('Store Manager: choose the store or stores they manage.')
      if (!c.active && !c.isNew && !await ask.confirm(`Deactivate ${who}? They won’t be able to sign in to any module.`)) return
      check(await sb.rpc('save_person', { p_email: email, p_name: who, p_store: st?.code || null, p_active: c.active,
        p_prod: c.roles.production || null, p_eval: c.roles.evaluations || null, p_inv: c.roles.inventory || null, p_fin: c.roles.finances || null }))
      const link = isStore ? null : toastOf(email, c.toast).e?.guid || null
      if (link !== (c.was || null)) check(await sb.rpc('set_user_toast', { p_email: email, p_guid: link }))
      // Store Manager: each store they manage shows them as its manager (their Toast record in that store, when there is one)
      if (!isStore) {
        const want = c.mgr ? c.mgrOf : []
        const person = link ? sameOf(emps, link) : []
        let changed = false
        for (const code of want) {
          const st = ref_.stores.find((x) => x.code === code); const g = person.find((e) => e.store_code === code)?.guid || link || null
          if (st && (st.manager_name !== who || (st.manager_employee || null) !== g)) { check(await sb.from('stores').update({ manager_name: who, manager_employee: g }).eq('code', code)); changed = true }
        }
        for (const code of c.mgrWas.filter((x) => !want.includes(x))) { check(await sb.from('stores').update({ manager_name: null, manager_employee: null }).eq('code', code)); changed = true }
        if (changed && reloadRef) await reloadRef()
      }
      setCard(null)
      setM({ ok: c.isNew ? `${who} added. They create their own password with "First time here? Create your password".` : `${who} saved.` })
      await load(); reloadWs()
    } catch (e) { ask.alert(e.message) }
  }
  async function reset(u) {
    const temp = 'Bhc-' + Math.floor(1000 + Math.random() * 9000) + '-' + Math.random().toString(36).slice(2, 6)
    const pw = await ask.prompt(`New temporary password for ${u.email}:\n(at least 8 characters — give it to the person; they can change it from the menu)`, temp)
    if (pw === null) return
    try { check(await sb.rpc('admin_set_password', { p_email: u.email, p_password: pw })); setM({ ok: `Password for ${u.email} is now:  ${pw}` }) } catch (x) { setM({ err: x.message }) }
  }
  const fold = (t) => (t || '').toLowerCase()
  const shown = users.filter((u) => {
    if (storeOf(u.email)) return false   // a store's e-mail is the store's account: it lives in Stores
    if (q && !fold(`${u.name} ${u.email} ${u.store_code || ''} ${storeName(u.store_code)}`).includes(fold(q))) return false
    if (fActive === 'active' && !u.active) return false
    if (fActive === 'inactive' && u.active) return false
    if (!fMod) return true
    const r = rolesOf(u, grants, evalRoles, invRoles, finRoles)
    if (fMod === 'none') return !u.is_ws_admin && !mods.some((mo) => r[mo.key] != null)
    if (u.is_ws_admin) return !fRole
    return r[fMod] != null && (!fRole || r[fMod] === fRole)
  })
  const setRole = (k, v) => setCard({ ...card, roles: { ...card.roles, [k]: v } })
  const needsStore = card && Object.values(card.roles).includes('store')
  const cardStore = needsStore ? storeOf(card.email) : null

  return (
    <section>
      <h2>Users &amp; Permissions</h2>
      <p className="muted">The people who use the portal: each card shows the modules they can open and their role in each. Store accounts (each store’s e-mail) are in <a href="#stores">Stores</a>. Only the master account can change this.</p>
      <div className="row listtools">
        <label className="searchbox"><Icon name="search" size={18} /><input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" aria-label="Search people" /></label>
        <button className="primary" onClick={openNew}>+ Add person</button>
      </div>
      <div className="row filters">
        <label>Module<select value={fMod} onChange={(e) => { setFMod(e.target.value); setFRole('') }}>
          <option value="">All modules</option>
          {mods.map((mo) => <option key={mo.key} value={mo.key}>{mo.name}</option>)}
          <option value="none">No modules</option></select></label>
        {MODULE_ROLES[fMod] && <label>Role<select value={fRole} onChange={(e) => setFRole(e.target.value)}>
          <option value="">All roles</option>
          {MODULE_ROLES[fMod].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>}
        <label>Status<select value={fActive} onChange={(e) => setFActive(e.target.value)}>
          <option value="active">Active</option><option value="inactive">Inactive</option><option value="">All</option></select></label>
        <span className="muted small">{shown.length} {shown.length === 1 ? 'person' : 'people'}</span>
      </div>
      {m && <p className={m.err ? 'error' : 'ok'}>{m.err || m.ok}</p>}
      <div className="plist">
        {shown.map((u) => {
          const r = rolesOf(u, grants, evalRoles, invRoles, finRoles)
          const has = mods.filter((mo) => r[mo.key] != null)
          const initials = (u.name || u.email).split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()
          return (
            <article key={u.email} className={'prow' + (u.is_ws_admin ? ' master' : '') + (u.active ? '' : ' inactive')}>
              <span className="avatar">{initials}</span>
              <span className="pwho">
                <b>{u.name || u.email}</b>
                <span className="pemail">{u.email}</span>
                <span className="storetags"><span className={'status ' + (u.active ? 'on' : 'off')}><i />{u.active ? 'Active' : 'Inactive'}</span>
                  {!u.is_ws_admin && empsReady && (() => { const t = toastOf(u.email, u.toast_employee); return t.e
                    ? <span className="toastsync on" title={empName(t.e) + (t.via === 'store' ? ' · store manager in Toast' : '')}><Icon name="refresh" size={13} />Linked to Toast</span>
                    : <span className="toastsync off"><Icon name="refresh" size={13} />Not linked to Toast</span> })()}</span>
              </span>
              <span className="pmods">
                {(() => { const t = empsReady ? toastOf(u.email, u.toast_employee) : null; const ms = managedBy(ref_.stores, emps, t?.e?.guid, u.name); return ms.length > 0 &&
                  <span className="pmod"><Icon name="bag" size={16} /><span className="pmodname">{ms.map((x) => `${x.code} · ${x.name}`).join(', ')}</span><span className="rolepill r-store">Store Manager</span></span> })()}
                {u.is_ws_admin ? <span className="pmod"><Icon name="key" size={16} /><span className="pmodname">All modules</span><span className="rolepill r-master">Master · full access</span></span>
                  : has.length ? has.map((mo) => (
                    <span key={mo.key} className="pmod">
                      <Icon name={MENU_ICON[mo.key] || mo.icon || 'grid'} size={16} /><span className="pmodname">{mo.name}</span>
                      <span className={'rolepill r-' + (r[mo.key] || 'none')}>{r[mo.key] ? roleName(mo.key, r[mo.key]) : 'No role yet'}</span>
                    </span>))
                  : <span className="muted small nomods">No modules yet</span>}
              </span>
              <span className="pacct">{accts[u.email]
                ? <><span className="acctok"><Icon name="done" size={15} /> Password created</span>
                    <span className="pemail">{accts[u.email].last_sign_in_at ? 'Last sign-in ' + new Date(accts[u.email].last_sign_in_at).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric' }) : 'Never signed in'}</span>
                    {!u.is_ws_admin && <button className="link small" onClick={() => reset(u)}>Reset password</button>}</>
                : <><span className="acctno"><Icon name="lock" size={14} /> No password yet</span><span className="pemail">Hasn’t created an account</span></>}</span>
              <span className="pedit">{!u.is_ws_admin && <button className="small editbtn" onClick={() => openEdit(u)} aria-label={'Edit ' + (u.name || u.email)}><Icon name="edit" size={15} /> Edit</button>}</span>
            </article>)
        })}
      </div>
      {!shown.length && <p className="muted">Nobody matches these filters.</p>}

      {card && (
        <div className="menuwrap cardwrap" onClick={() => setCard(null)}>
          <div className="permcard" role="dialog" aria-label={card.isNew ? 'New person' : 'Edit person'} onClick={(e) => e.stopPropagation()}>
            <div className="permhead">
              <span className="avatar">{card.isNew ? <Icon name="user" size={20} /> : (card.name || card.email).split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}</span>
              <span className="pwho"><b>{card.isNew ? 'New person' : card.name || card.email}</b>
                <span className="pemail">{card.isNew ? 'Add their details, modules and roles' : card.email}</span></span>
              <button className="iconbtn" onClick={() => setCard(null)} aria-label="Close"><Icon name="x" size={20} /></button>
            </div>
            {card.isNew && !card.toast && <>
              <div className="permsec">Bring from Toast <span>Search any store’s employee; their name, e-mail and Toast link fill in</span></div>
              <ToastSearch emps={emps || []} autoFocus onPick={(e) => setCard({ ...card, toast: e.guid, name: empName(e), email: e.email || card.email })} placeholder="Type the person’s name" />
              {!empsReady ? <p className="muted small">Loading Toast employees…</p> : !emps.length && <p className="muted small">No Toast employees yet. Bring them in Integrations › Toast.</p>}
            </>}
            <div className="permsec">Details</div>
            <div className="inline">
              <label style={{ flex: '1 1 200px' }}>Name{needsStore
                ? <input value={cardStore ? cardStore.manager_name || 'Unassigned' : ''} disabled placeholder="Comes from the store" />
                : <input value={card.name} onChange={(e) => setCard({ ...card, name: e.target.value })} placeholder="e.g. Maria Lopez" />}</label>
              <label style={{ flex: '1 1 240px' }}>E-mail<input type="email" value={card.email} disabled={!card.isNew} onChange={(e) => setCard({ ...card, email: e.target.value })} placeholder="name@blazinhotchicken.com" /></label>
            </div>
            {(() => {
              if (needsStore || storeOf(card.email)) { const t = toastOf(card.email); return <>
                <div className="permsec">Toast <span className={'toastsync ' + (t.e ? 'on' : 'off')}><Icon name="refresh" size={13} />{t.e ? 'Linked to Toast' : 'Not linked to Toast'}</span></div>
                {t.e ? <div className="storelink"><Icon name="user" size={18} /><ToastPerson e={t.e} emps={emps} note={`Manager of ${t.st.code} in Toast. It changes with the store’s manager in Stores.`} /></div>
                  : <p className="muted small">This is a store’s e-mail: it links through the store’s manager. Pick the manager from Toast in the <a href="#stores">store’s card</a>.</p>}
              </> }
              const t = toastOf(card.email, card.toast)
              return <>
                <div className="permsec">Toast <span className={'toastsync ' + (t.e ? 'on' : 'off')}><Icon name="refresh" size={13} />{t.e ? 'Linked to Toast' : 'Not linked to Toast'}</span></div>
                {t.e ? <div className="storelink"><Icon name="user" size={18} />
                    <ToastPerson e={t.e} emps={emps} note={t.via === 'email' ? 'Found in Toast by the e-mail.' : ''} />
                    <button type="button" className="link small" onClick={() => setCard({ ...card, toast: '' })}>Unlink</button></div>
                  : card.isNew ? <p className="muted small">Not linked. Use Bring from Toast above, or add the person by hand.</p>
                  : <>{card.toast === '' && <p className="muted small">Not linked. Search to link this person to their Toast profile.</p>}
                    <ToastSearch emps={emps} onPick={(e) => setCard({ ...card, toast: e.guid, name: card.name || empName(e), email: card.isNew && !card.email && e.email ? e.email : card.email })}
                      placeholder={card.isNew ? 'Bring from Toast: search by name or e-mail' : 'Search Toast employees by name or e-mail'} />
                    {!empsReady ? <p className="muted small">Loading Toast employees…</p> : !emps.length && <p className="muted small">No Toast employees yet. Bring them in Integrations › Toast.</p>}</>}
              </> })()}
            {!storeOf(card.email) && <>
              <div className="permsec">Store Manager <span>The stores they manage. To work as the store they sign in with each store’s e-mail</span></div>
              <div className={'modperm' + (card.mgr ? ' on' : '')}>
                <label className="modcheck">
                  <input type="checkbox" checked={card.mgr} onChange={(e) => setCard({ ...card, mgr: e.target.checked })} />
                  <Icon name="bag" size={18} /><b>Store Manager</b>
                  {card.mgr ? (card.mgrOf.length ? <span className="rolepill r-store">{card.mgrOf.length} {card.mgrOf.length === 1 ? 'store' : 'stores'}</span> : <span className="rolepill r-pick">Choose the stores</span>) : <span className="noaccess">Not a store manager</span>}
                </label>
                {card.mgr && <div className="roleopts">{ref_.stores.filter((x) => x.active !== false || card.mgrOf.includes(x.code)).map((x) => {
                  const on = card.mgrOf.includes(x.code), other = !on && x.manager_name && x.manager_name !== card.name ? x.manager_name : ''
                  return <label key={x.code} className={'roleopt' + (on ? ' on' : '')}>
                    <input type="checkbox" checked={on} onChange={() => setCard({ ...card, mgrOf: on ? card.mgrOf.filter((c) => c !== x.code) : [...card.mgrOf, x.code] })} />
                    <span><b>{x.code} · {x.name}</b><span className="roledesc">{x.email ? `Store account: ${x.email}` : 'No store e-mail yet'}{other ? ` · now managed by ${other}` : ''}</span></span>
                  </label> })}</div>}
              </div>
            </>}
            <div className="permsec">Modules &amp; roles <span>Tick a module to give access, then pick one role</span></div>
            {mods.map((mo) => {
              const on = card.roles[mo.key] != null
              const cur = card.roles[mo.key]
              return (
                <div key={mo.key} className={'modperm' + (on ? ' on' : '')}>
                  <label className="modcheck">
                    <input type="checkbox" checked={on} onChange={(e) => setRole(mo.key, e.target.checked ? '' : null)} />
                    <Icon name={MENU_ICON[mo.key] || mo.icon || 'grid'} size={18} />
                    <b>{mo.name}</b>
                    {on ? (cur ? <span className={'rolepill r-' + cur}>{roleName(mo.key, cur)}</span> : <span className="rolepill r-pick">Choose a role</span>)
                      : <span className="noaccess">No access</span>}
                  </label>
                  {on && <div className="roleopts">{MODULE_ROLES[mo.key].filter(([k]) => k !== 'store' || storeOf(card.email) || cur === 'store').map(([k, l, d]) => (
                    <label key={k} className={'roleopt ro-' + k + (cur === k ? ' on' : '')}>
                      <input type="radio" name={'role-' + mo.key} checked={cur === k} onChange={() => setRole(mo.key, k)} />
                      <span><span className={'rolepill r-' + k}>{l}</span><span className="roledesc">{d}</span></span>
                    </label>))}</div>}
                </div>)
            })}
            {needsStore && (cardStore
              ? <div className="storelink"><Icon name="bag" size={18} /><span><b>{cardStore.code} · {cardStore.name}</b>
                  <span className="pemail">Store manager: {cardStore.manager_name || 'Unassigned'}. The store and the name come from the <a href="#stores">store’s card</a>.</span></span></div>
              : <div className="storelink none"><Icon name="bag" size={18} /><span><b>{card.email.trim() ? 'This e-mail doesn’t belong to any store' : 'Type the store’s e-mail'}</b>
                  <span className="pemail">Only a store’s e-mail can be Store Manager. Add it first to the <a href="#stores">store’s card</a>.</span></span></div>)}
            {!card.isNew && <>
              <div className="permsec">Account</div>
              <div className="acctrow">
                <label className={'activetoggle' + (card.active ? ' on' : '')}><input type="checkbox" checked={card.active} onChange={(e) => setCard({ ...card, active: e.target.checked })} />
                  <span className="status"><i />{card.active ? 'Active — can sign in' : 'Inactive — can’t sign in'}</span></label>
                {accts[card.email]
                  ? <span className="pwok"><Icon name="done" size={15} /> Password created · <button className="link small" onClick={() => reset(users.find((u) => u.email === card.email))}>Reset</button></span>
                  : <span className="muted small">No password yet</span>}
              </div>
            </>}
            <div className="actions permfoot"><button onClick={() => setCard(null)}>Cancel</button><button className="primary" onClick={save}>{card.isNew ? 'Add person' : 'Save changes'}</button></div>
          </div>
        </div>
      )}
      <p className="muted small">Removing a module clears the person’s role in it. Deactivating blocks them from every module, without deleting their history.</p>
    </section>
  )
}

const day = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
// master account: the company's stores, used by every module
const phoneFmt = (p) => { const d = (p || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p || '' }
const WEEK = [['mon', 'Mon'], ['tue', 'Tue'], ['wed', 'Wed'], ['thu', 'Thu'], ['fri', 'Fri'], ['sat', 'Sat'], ['sun', 'Sun']]
const hm = (t) => { if (!t) return ''; const [h, mi] = t.split(':').map(Number); const ap = h >= 12 && h < 24 ? 'PM' : 'AM', hh = h % 12 || 12; return mi ? `${hh}:${String(mi).padStart(2, '0')} ${ap}` : `${hh} ${ap}` }
const todayHours = (r) => { if (!r.hours) return ''; const k = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }) + 'T12:00:00').getDay()]; const h = r.hours[k]; return h ? `Today ${hm(h.open)}–${hm(h.close)}` : 'Closed today' }
// whether a store is linked to Toast and when its details were last brought
function ToastSync({ r }) {
  const when = r.toast_synced_at ? new Date(r.toast_synced_at).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''
  const st = !r.toast_guid ? 'off' : r.toast_sync_error ? 'bad' : r.toast_synced_at ? 'on' : 'wait'
  const label = { off: 'Not linked to Toast', bad: 'Toast sync failed', on: 'Synced with Toast', wait: 'Linked · not synced yet' }[st]
  return <span className={'toastsync ' + st} title={st === 'bad' ? r.toast_sync_error : when ? `Last synced ${when}` : label}><Icon name="refresh" size={13} />{label}</span>
}

export function Stores({ ref_, reloadRef }) {
  const [rows, setRows] = useState(() => ref_.stores)
  const [managers, setManagers] = useState({})
  const [hist, setHist] = useState({})     // past and current managers per store
  const [q, setQ] = useState('')
  const [card, setCard] = useState(null)   // { isNew, code, name, address, email, manager_name, active, sort }
  const [m, setM] = useState(null)
  const [syncing, setSyncing] = useState('')
  const [emps, empsReady] = useEmployees()
  useEffect(() => { setRows(ref_.stores) }, [ref_.stores])
  async function syncToast(code) {
    setSyncing(code || 'all'); setM(null)
    try {
      const { data, error } = await sb.functions.invoke('toast-sync', { body: { action: 'store_info', store: code || undefined } })
      if (error) { let msg = error.message; try { msg = (await error.context.json()).error || msg } catch { /* */ } throw new Error(msg) }
      await reloadRef()
      const bad = (data.stores || []).filter((x) => x.error)
      setM(bad.length ? { err: bad.map((x) => `${x.store_code}: ${x.error}`).join(' · ') } : { ok: code ? `${code} synced with Toast.` : `${(data.stores || []).length} stores synced with Toast.` })
      if (code && card) { const fresh = (data.stores || []).find((x) => x.store_code === code); if (fresh && !fresh.error) setCard((c) => c && { ...c, address: fresh.address ?? c.address }) }
    } catch (e) { setM({ err: e.message }) } finally { setSyncing('') }
  }
  // the store's account (its e-mail) in the portal, and the people who use the portal (to find the manager's own account)
  const [people, setPeople] = useState([])
  const [mods, setMods] = useState([])
  const [accts, setAccts] = useState({})
  const loadAccounts = async () => {
    const { data } = await sb.from('app_users').select('email,name,store_code,active,toast_employee')
    setPeople(data || [])
    const g = {}; (data || []).forEach((u) => { if (u.active && u.store_code) (g[u.store_code] ||= []).push(u) }); setManagers(g)
    const { data: um } = await sb.from('user_modules').select('email,module_key'); setMods(um || [])
    const a = await sb.rpc('admin_accounts'); if (!a.error) setAccts(Object.fromEntries(a.data.map((x) => [x.email, x])))
  }
  useEffect(() => { (async () => {
    await loadAccounts()
    const { data: h } = await sb.from('store_managers').select('*').order('id', { ascending: false })
    const x = {}; (h || []).forEach((y) => (x[y.store_code] ||= []).push(y)); setHist(x)
  })() }, [ref_.stores])
  const acctOf = (email) => people.find((u) => u.email === (email || '').trim().toLowerCase())
  // the manager's own portal account, when they have one (linked to the same person in Toast)
  const mgrUser = (r) => { if (!r.manager_employee) return null; const gs = new Set(sameOf(emps, r.manager_employee).map((e) => e.guid)); return people.find((u) => u.active && !rows.some((x) => x.email === u.email) && u.toast_employee && gs.has(u.toast_employee)) || null }
  const modName = { production: 'Production & Supply', evaluations: 'Evaluations', inventory: 'Store Inventory', finances: 'Finances' }
  async function resetStorePw(email) {
    const temp = 'Bhc-' + Math.floor(1000 + Math.random() * 9000) + '-' + Math.random().toString(36).slice(2, 6)
    const pw = await ask.prompt(`New temporary password for ${email}:\n(at least 8 characters — give it to the store manager; they can change it from the menu)`, temp)
    if (pw === null) return
    try { check(await sb.rpc('admin_set_password', { p_email: email, p_password: pw })); setM({ ok: `Password for ${email} is now:  ${pw}` }) } catch (x) { ask.alert(x.message) }
  }
  // gives the store's e-mail its portal account: Store Manager in Production & Supply, Evaluations and Store Inventory
  async function giveAccess(c) {
    try {
      const email = c.email.trim().toLowerCase()
      check(await sb.rpc('save_person', { p_email: email, p_name: c.manager_name || c.name, p_store: c.code, p_active: true, p_prod: 'store', p_eval: 'store', p_inv: 'store', p_fin: null }))
      await loadAccounts(); setM({ ok: `${email} can now sign in as ${c.code}. It sets its password with “Create account” on the sign-in page.` })
    } catch (x) { ask.alert(x.message) }
  }
  async function save() {
    try {
      const c = card
      const code = c.code.trim().toUpperCase(), name = c.name.trim()
      if (!code) throw new Error('Type the store code.')
      if (!name) throw new Error('Type the store name.')
      if (c.isNew && rows.some((r) => r.code === code)) throw new Error('A store with this code already exists.')
      const email = (c.email || '').trim().toLowerCase(), manager = (c.manager_name || '').trim()
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Type a valid store e-mail.')
      const taken = email && rows.find((r) => r.email === email && r.code !== code)
      if (taken) throw new Error(`${email} already belongs to ${taken.code} · ${taken.name}.`)
      const before = c.isNew ? '' : rows.find((r) => r.code === code)?.manager_name || ''
      if (!c.active && !c.isNew && !await ask.confirm(`Deactivate ${code} · ${name}? It stays in the history but won’t appear for new orders or scorecards.`)) return
      check(await sb.from('stores').upsert({ code, name, address: (c.address || '').trim() || null, email: email || null, manager_name: manager || null, manager_employee: c.manager_employee || null, active: c.active, sort: c.isNew ? Math.max(0, ...rows.map((r) => Number(r.sort) || 0)) + 1 : c.sort }))
      await reloadRef(); setCard(null); setM({ ok: `${code} · ${name} ${c.isNew ? 'added' : 'saved'}.`,
        pw: before && before !== manager ? `If ${before} no longer manages this store, change the password of ${email || 'the store’s e-mail'} and reset its portal password in Users & Permissions, so they can’t sign in anymore.` : '' })
    } catch (e) { ask.alert(e.message) }
  }
  const fold = (t) => (t || '').toLowerCase()
  const shown = rows.filter((r) => {
    const mg = managers[r.code] || []
    if (q && !fold(`${r.code} ${r.name} ${r.address || ''} ${r.email || ''} ${r.manager_name || ''} ${mg.map((u) => u.name + ' ' + u.email).join(' ')}`).includes(fold(q))) return false
    return true
  })
  return (
    <section>
      <h2>Stores</h2>
      <p className="muted">The company’s stores. Every module uses this list. Click Edit to change a store’s name, address, e-mail or manager.</p>
      <div className="row listtools">
        <label className="searchbox"><Icon name="search" size={18} /><input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search stores or managers" aria-label="Search stores" /></label>
        <button onClick={() => syncToast()} disabled={!!syncing}>{syncing === 'all' ? 'Syncing…' : 'Sync with Toast'}</button>
        <button className="primary" onClick={() => { setM(null); setCard({ isNew: true, code: '', name: '', address: '', email: '', manager_name: '', manager_employee: '', active: true }) }}>+ Add store</button>
      </div>
      {m && <p className={m.err ? 'error' : 'ok'}>{m.err || m.ok}</p>}
      {m?.pw && <p className="notice">{m.pw}</p>}
      <div className="plist">
        {shown.map((r) => {
          const mg = managers[r.code] || []
          return (
            <article key={r.code} className={'prow storerow' + (r.active ? '' : ' inactive')}>
              <span className="avatar storeav">{r.code.replace(/\D/g, '').slice(-3) || r.code.slice(0, 3)}</span>
              <span className="pwho"><b>{r.name}</b><span className="pemail">{r.code}{r.address ? ' · ' + r.address : ''}</span>
                {(r.phone || todayHours(r)) && <span className="pemail">{[phoneFmt(r.phone), todayHours(r)].filter(Boolean).join(' · ')}</span>}
                <span className="storetags"><span className={'status ' + (r.active ? 'on' : 'off')}><i />{r.active ? 'Active' : 'Inactive'}</span><ToastSync r={r} /></span></span>
              <span className="pmods">
                <span className="pmod"><Icon name="user" size={16} /><span className="pmodname">{r.manager_name || <span className="muted">Unassigned</span>}</span>{r.manager_name && <span className="rolepill r-store">Store Manager</span>}
                  {r.manager_name && empsReady && <span className={'toastsync ' + (byGuid(emps, r.manager_employee) ? 'on' : 'off')}><Icon name="refresh" size={13} />{byGuid(emps, r.manager_employee) ? 'Linked to Toast' : 'Not linked to Toast'}</span>}</span>
                {(() => { const mu = mgrUser(r); return mu && <span className="pemail">Their own account: {mu.email}</span> })()}
                <span className="pmod"><Icon name="key" size={16} /><span className="pmodname">{r.email || <span className="muted">No store e-mail yet</span>}</span>
                  {r.email && (mg.some((u) => u.email === r.email) ? <span className="rolepill r-viewer">Store account</span> : <span className="rolepill r-none">No portal access yet</span>)}</span>
                {r.email && accts[r.email] && <span className="pemail">{accts[r.email].last_sign_in_at ? 'Last sign-in ' + new Date(accts[r.email].last_sign_in_at).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric' }) : 'Never signed in'}</span>}
              </span>
              <span className="pedit"><button className="small editbtn" onClick={() => { setM(null); setCard({ isNew: false, code: r.code, name: r.name, address: r.address || '', email: r.email || '', manager_name: r.manager_name || '', manager_employee: r.manager_employee || '', active: !!r.active, sort: r.sort }) }} aria-label={'Edit ' + r.code}><Icon name="edit" size={15} /> Edit</button></span>
            </article>)
        })}
      </div>
      {!shown.length && <p className="muted">No store matches your search.</p>}

      {card && (
        <div className="menuwrap cardwrap" onClick={() => setCard(null)}>
          <div className="permcard" role="dialog" aria-label={card.isNew ? 'New store' : 'Edit store'} onClick={(e) => e.stopPropagation()}>
            <div className="permhead">
              <span className="avatar">{card.isNew ? <Icon name="bag" size={20} /> : card.code.replace(/\D/g, '').slice(-3) || card.code.slice(0, 3)}</span>
              <span className="pwho"><b>{card.isNew ? 'New store' : card.name || card.code}</b><span className="pemail">{card.isNew ? 'Add its number, name, address, e-mail and manager' : card.code}</span></span>
              <button className="iconbtn" onClick={() => setCard(null)} aria-label="Close"><Icon name="x" size={20} /></button>
            </div>
            <div className="permsec">Details</div>
            <div className="inline">
              <label style={{ flex: '0 1 160px' }}>Store number<input value={card.code} disabled={!card.isNew} placeholder="BHC010" onChange={(e) => setCard({ ...card, code: e.target.value.toUpperCase() })} autoFocus={card.isNew} /></label>
              <label style={{ flex: '1 1 240px' }}>Store name<input value={card.name} placeholder="e.g. Westheimer" onChange={(e) => setCard({ ...card, name: e.target.value })} autoFocus={!card.isNew} /></label>
            </div>
            <label>Address<input value={card.address} placeholder="Street, city, ZIP" onChange={(e) => setCard({ ...card, address: e.target.value })} /></label>
            <div className="inline">
              <label style={{ flex: '1 1 200px' }}>Store manager<input value={card.manager_name} placeholder="Unassigned" disabled={!!byGuid(emps, card.manager_employee)} onChange={(e) => setCard({ ...card, manager_name: e.target.value, manager_employee: '' })} /></label>
              <label style={{ flex: '1 1 240px' }}>Store e-mail<input type="email" value={card.email} placeholder="bhc010@blazinhotchicken.com" onChange={(e) => setCard({ ...card, email: e.target.value })} /></label>
            </div>
            {(() => {
              const cur = byGuid(emps, card.manager_employee)
              const here = emps.filter((e) => e.store_code === card.code && e.active)
              const srt = (a, b) => empName(a).localeCompare(empName(b))
              const mgrs = here.filter(isMgrJob).sort(srt), rest = here.filter((e) => !isMgrJob(e)).sort(srt)
              return <>
                <div className="permsec">Manager in Toast <span className={'toastsync ' + (cur ? 'on' : 'off')}><Icon name="refresh" size={13} />{cur ? 'Linked to Toast' : 'Not linked to Toast'}</span></div>
                {cur ? <div className="storelink"><Icon name="user" size={18} /><ToastPerson e={cur} emps={emps} />
                    <button type="button" className="link small" onClick={() => setCard({ ...card, manager_employee: '' })}>Unlink</button></div>
                  : !empsReady ? <p className="muted small">Loading Toast employees…</p> : <>
                    {here.length > 0 && <label>This store’s employees in Toast ({here.length})<select value="" onChange={(e) => { const x = byGuid(emps, e.target.value); if (x) setCard({ ...card, manager_employee: x.guid, manager_name: empName(x) }) }}>
                      <option value="">Choose…</option>
                      {mgrs.length > 0 && <optgroup label="Managers">{mgrs.map((e) => <option key={e.guid} value={e.guid}>{empName(e)} · {(e.jobs || []).join(', ')}</option>)}</optgroup>}
                      {rest.length > 0 && <optgroup label="Everyone else">{rest.map((e) => <option key={e.guid} value={e.guid}>{empName(e)}{(e.jobs || []).length ? ' · ' + e.jobs.join(', ') : ''}</option>)}</optgroup>}</select></label>}
                    <ToastSearch emps={emps} store={here.length ? card.code : undefined} onPick={(x) => setCard({ ...card, manager_employee: x.guid, manager_name: empName(x) })}
                      placeholder={here.length ? 'Or search this store’s Toast employees' : 'Search Toast employees by name or e-mail'} />
                  </>}
              </> })()}
            {card.isNew && <p className="muted small">The store number can’t be changed once the store is saved.</p>}
            {!card.isNew && (() => { const r = rows.find((x) => x.code === card.code) || {}; return <>
              <div className="permsec">From Toast <ToastSync r={r} /></div>
              {!r.toast_guid ? <p className="muted small">Not linked to Toast yet. Link it in Integrations, then sync.</p> : <>
                <dl className="toastinfo">
                  <dt>Name in Toast</dt><dd>{r.toast_name || '—'}</dd>
                  <dt>Phone</dt><dd>{phoneFmt(r.phone) || '—'}</dd>
                  <dt>Time zone</dt><dd>{r.timezone || '—'}</dd>
                  {r.website && <><dt>Website</dt><dd>{r.website}</dd></>}
                  <dt>Hours</dt><dd>{r.hours ? <span className="hourlist">{WEEK.filter(([k]) => r.hours[k]).map(([k, n]) => <span key={k}><b>{n}</b> {hm(r.hours[k].open)}–{hm(r.hours[k].close)}</span>)}</span> : '—'}</dd>
                </dl>
                <p className="muted small">The address, phone and hours come from Toast. <button className="link" onClick={() => syncToast(card.code)} disabled={!!syncing}>{syncing === card.code ? 'Syncing…' : 'Sync now'}</button></p>
              </>}
            </> })()}
            {!card.isNew && <>
              {(hist[card.code] || []).length > 0 && <>
                <div className="permsec">Manager history</div>
                <ul className="mgrhist">{hist[card.code].map((h) => <li key={h.id}><b>{h.name}</b><span className="pemail">{h.to_date ? `${day(h.from_date)} – ${day(h.to_date)}` : `Since ${day(h.from_date)}`}</span></li>)}</ul>
              </>}
              <div className="permsec">Store account <span>The store’s e-mail signs in to the portal as the store; its manager uses it</span></div>
              {(() => {
                const email = (card.email || '').trim().toLowerCase(), saved = rows.find((x) => x.code === card.code)?.email || ''
                if (!email) return <p className="muted small">Add the store e-mail first.</p>
                if (email !== saved) return <p className="muted small">Save the new e-mail first; then you can give it portal access here.</p>
                const u = acctOf(email), a = accts[email]
                if (!u || !u.active) return <div className="storelink none"><Icon name="key" size={18} /><span><b>{email}</b><span className="pemail">{u ? 'Inactive: it can’t sign in.' : 'No portal access yet.'}</span></span>
                  {!u && <button type="button" className="small" onClick={() => giveAccess(card)}>Give access</button>}</div>
                const um = mods.filter((x) => x.email === email).map((x) => modName[x.module_key] || x.module_key)
                return <div className="storelink"><Icon name="key" size={18} /><span><b>{email}</b>
                  <span className="pemail">{um.length ? 'Store Manager in ' + um.join(', ') : 'No modules'}</span>
                  <span className="pemail">{a ? (a.last_sign_in_at ? 'Password created · last sign-in ' + new Date(a.last_sign_in_at).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', year: 'numeric' }) : 'Password created · never signed in') : 'No password yet: it creates it with “Create account” on the sign-in page'}</span></span>
                  {a && <button type="button" className="small" onClick={() => resetStorePw(email)}>Reset password</button>}</div>
              })()}
              {(() => { const r = rows.find((x) => x.code === card.code) || {}; const mu = mgrUser({ ...r, manager_employee: card.manager_employee }); return mu && <p className="muted small">The manager also has their own account, <b>{mu.email}</b>, for other work in the portal. See it in <a href="#workspace">Users &amp; Permissions</a>.</p> })()}
              <div className="permsec">Status</div>
              <label className={'activetoggle' + (card.active ? ' on' : '')}><input type="checkbox" checked={card.active} onChange={(e) => setCard({ ...card, active: e.target.checked })} />
                <span className="status"><i />{card.active ? 'Active — appears for new orders and scorecards' : 'Inactive — kept in the history only'}</span></label>
            </>}
            <div className="actions permfoot"><button onClick={() => setCard(null)}>Cancel</button><button className="primary" onClick={save}>{card.isNew ? 'Add store' : 'Save changes'}</button></div>
          </div>
        </div>
      )}
    </section>
  )
}

/* ── Integrations (master only): Toast ── */
const money = (n) => n == null ? '—' : '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const mmss = (s) => s == null ? '—' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`
const yesterday = () => { const d = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }) + 'T12:00:00'); d.setDate(d.getDate() - 1); return d.toLocaleDateString('en-CA') }

// Integrations: one card per connected system; open a card to see and manage it
export function Integrations({ ref_, reloadRef }) {
  const [open, setOpen] = useState(() => location.hash.split('/')[1] || '')
  const [emps, empsReady, reloadEmps] = useEmployees()
  useEffect(() => { const f = () => setOpen(location.hash.split('/')[1] || ''); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f) }, [])
  const go = (k) => { location.hash = k ? '#integrations/' + k : '#integrations' }
  if (open === 'toast') return <ToastIntegration ref_={ref_} reloadRef={reloadRef} emps={emps} empsReady={empsReady} reloadEmps={reloadEmps} back={() => go('')} />
  const linked = ref_.stores.filter((s) => s.toast_guid).length
  const people = new Set(emps.filter((e) => e.active).map((e) => e.guid)).size
  return (
    <section>
      <h2>Integrations</h2>
      <p className="muted">Systems connected to the portal. Open one to see its data and settings. Only the master account sees this page.</p>
      <div className="integgrid">
        <button type="button" className="integcard" onClick={() => go('toast')}>
          <span className="integlogo toastlogo" aria-hidden="true">toast</span>
          <span className="integtext"><b>Toast</b><span className="muted small">Point of sale: stores, orders, sales, labor and employees</span>
            <span className="storetags"><span className={'toastsync ' + (linked ? 'on' : 'off')}><Icon name="refresh" size={13} />{linked ? 'Connected' : 'Not connected'}</span>
              <span className="pill">{linked} of {ref_.stores.length} stores</span>{empsReady && <span className="pill">{people} employees</span>}</span></span>
          <Icon name="right" size={20} />
        </button>
      </div>
    </section>
  )
}

function ToastIntegration({ ref_, reloadRef, emps, empsReady, reloadEmps, back }) {
  const [locs, setLocs] = useState(null)       // Toast locations, if Toast lists them
  const [note, setNote] = useState('')
  const [links, setLinks] = useState(() => Object.fromEntries(ref_.stores.map((s) => [s.code, s.toast_guid || ''])))
  const [date, setDate] = useState(yesterday())
  const [rows, setRows] = useState(null)
  const [busy, setBusy] = useState('')
  const [m, setM] = useState(null)
  const call = async (body) => {
    const { data, error } = await sb.functions.invoke('toast-sync', { body })
    if (error) {
      let msg = error.message
      try { msg = (await error.context.json()).error || msg } catch { /* not json */ }
      if (/Failed to send|not found|404/i.test(msg)) msg = 'The Toast connection is not installed on the server yet.'
      throw new Error(msg)
    }
    if (data?.error) throw new Error(data.error)
    return data
  }
  const loadSaved = async (d) => {
    const { data, error } = await sb.from('toast_daily').select('*').eq('business_date', d)
    setRows(error ? [] : data)
  }
  useEffect(() => { loadSaved(date) }, [date])
  async function findLocations() {
    setBusy('locs'); setM(null)
    try { const r = await call({ action: 'restaurants' }); setLocs(r.restaurants || []); setNote(r.note || '') } catch (e) { setM({ err: e.message }) }
    setBusy('')
  }
  async function saveLinks() {
    setBusy('links'); setM(null)
    try {
      for (const s of ref_.stores) {
        const g = (links[s.code] || '').trim() || null
        if ((s.toast_guid || null) !== g) check(await sb.from('stores').update({ toast_guid: g }).eq('code', s.code))
      }
      await reloadRef(); setM({ ok: 'Store links saved.' })
    } catch (e) { setM({ err: e.message }) }
    setBusy('')
  }
  async function sync() {
    setBusy('sync'); setM(null)
    try {
      const r = await call({ action: 'sync', date })
      setM(r.linked ? { ok: `Synced ${r.linked} ${r.linked === 1 ? 'store' : 'stores'} for ${date}.` } : { err: 'No store is linked to Toast yet. Link them above first.' })
      await loadSaved(date)
    } catch (e) { setM({ err: e.message }) }
    setBusy('')
  }
  async function bringStaff() {
    setBusy('staff'); setM(null)
    try {
      const r = await call({ action: 'staff' })
      const bad = (r.stores || []).filter((x) => x.error)
      await reloadEmps()
      setM(bad.length ? { err: 'Not brought for: ' + bad.map((x) => `${x.store_code} (${x.error})`).join(', ') } : { ok: `Employees brought from Toast for ${(r.stores || []).length} stores.` })
    } catch (e) { setM({ err: e.message }) }
    setBusy('')
  }
  const linked = ref_.stores.filter((s) => s.toast_guid).length
  const byStore = Object.fromEntries((rows || []).map((r) => [r.store_code, r]))
  const tot = (k) => (rows || []).reduce((t, r) => t + Number(r[k] || 0), 0)
  const shownStores = ref_.stores.filter((s) => s.toast_guid || byStore[s.code])
  return (
    <section>
      <p className="crumbs"><button type="button" className="link" onClick={back}><Icon name="left" size={15} /> All integrations</button></p>
      <div className="integhead"><span className="integlogo toastlogo" aria-hidden="true">toast</span><div><h2>Toast</h2><p className="muted">Point of sale. Stores, orders, sales, labor and employees come from here every night.</p></div></div>
      {m && <p className={m.err ? 'error' : 'ok'}>{m.err || m.ok}</p>}

      <div className="plcard">
        <div className="plcardhead"><div><h3>Toast · store links</h3><span className="muted small">Which Toast location is each store</span></div>
          <span className={'spill ' + (linked ? 'ok' : 'even')} style={{ marginLeft: 'auto' }}>{linked} of {ref_.stores.length} linked</span></div>
        <div className="detailsbody">
          <div className="row" style={{ gap: 10, flexWrap: 'wrap', justifyContent: 'flex-start' }}>
            <button onClick={findLocations} disabled={busy === 'locs'}>{busy === 'locs' ? 'Asking Toast…' : 'Find Toast locations'}</button>
            <span className="muted small">{locs ? `${locs.length} location(s) found in Toast` : 'Or paste each location GUID from Toast Web'}</span>
          </div>
          {note && <p className="notice small">{note}</p>}
          <div className="scroll"><table className="grid pltable">
            <thead><tr><th className="left">Store</th><th className="left">Toast location</th></tr></thead>
            <tbody>{ref_.stores.map((s) => (
              <tr key={s.code}>
                <td className="left"><b>{s.code}</b> · {s.name}</td>
                <td className="left">{locs && locs.length
                  ? <select value={links[s.code] || ''} onChange={(e) => setLinks({ ...links, [s.code]: e.target.value })}><option value="">Not linked</option>
                      {locs.map((l) => <option key={l.guid} value={l.guid}>{l.name || l.guid}</option>)}</select>
                  : <input value={links[s.code] || ''} placeholder="Toast location GUID" onChange={(e) => setLinks({ ...links, [s.code]: e.target.value })} />}</td>
              </tr>))}</tbody>
          </table></div>
        </div>
        <div className="plcardfoot"><button className="primary" onClick={saveLinks} disabled={busy === 'links'}>Save links</button></div>
      </div>

      <div className="plcard">
        <div className="plcardhead"><div><h3>Toast · employees</h3><span className="muted small">Brought from Toast every night. Users and store managers link to them.</span></div>
          <span className="spill ok" style={{ marginLeft: 'auto' }}>{new Set(emps.filter((e) => e.active).map((e) => e.guid)).size} active</span></div>
        <div className="detailsbody">
          {!empsReady ? <p className="muted">Loading…</p> : <div className="scroll"><table className="grid pltable">
            <thead><tr><th className="left">Store</th><th>Active</th><th>Inactive</th><th>With e-mail</th><th>Managers</th><th className="left">Store manager in the portal</th><th className="left">Last brought</th></tr></thead>
            <tbody>{ref_.stores.filter((s) => s.toast_guid).map((s) => { const e = emps.filter((x) => x.store_code === s.code), a = e.filter((x) => x.active), mg = byGuid(emps, s.manager_employee)
              const last = e.reduce((t, x) => x.synced_at > t ? x.synced_at : t, '')
              return <tr key={s.code}><td className="left"><b>{s.code}</b> · {s.name}</td><td>{a.length}</td><td>{e.length - a.length}</td><td>{a.filter((x) => x.email).length}</td><td>{a.filter(isMgrJob).length}</td>
                <td className="left">{mg ? <span className="toastsync on"><Icon name="refresh" size={13} />{empName(mg)}</span> : <span className="toastsync off"><Icon name="refresh" size={13} />{s.manager_name ? s.manager_name + ' · not linked' : 'Unassigned'}</span>}</td>
                <td className="left small muted">{last ? new Date(last).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'}</td></tr> })}</tbody>
          </table></div>}
          <p className="muted small">Link each store’s manager in Stores, and each person in Users &amp; Permissions (people are found by their e-mail in Toast).</p>
        </div>
        <div className="plcardfoot"><button onClick={bringStaff} disabled={busy === 'staff'}>{busy === 'staff' ? 'Asking Toast…' : 'Bring employees from Toast now'}</button></div>
      </div>

      <div className="plcard">
        <div className="plcardhead"><div><h3>Toast · daily test</h3><span className="muted small">Bring one business day and compare it with Toast Web</span></div></div>
        <div className="detailsbody">
          <div className="row" style={{ gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', justifyContent: 'flex-start' }}>
            <label style={{ margin: 0, flex: '0 1 200px' }}>Business date<input type="date" value={date} max={yesterday()} onChange={(e) => setDate(e.target.value)} /></label>
            <button className="primary" onClick={sync} disabled={busy === 'sync' || !linked}>{busy === 'sync' ? 'Syncing…' : 'Sync from Toast'}</button>
          </div>
          {!shownStores.length ? <p className="muted">Link at least one store to see its numbers here.</p> : (
          <div className="scroll"><table className="grid pltable">
            <thead><tr><th className="left">Store</th><th>Net sales</th><th>Orders</th><th>Avg check</th><th>Labor hours</th><th>Labor cost</th><th>Labor %</th><th>Avg ticket</th><th className="left">Status</th></tr></thead>
            <tbody>{shownStores.map((s) => { const r = byStore[s.code]; return (
              <tr key={s.code}>
                <td className="left"><b>{s.code}</b> · {s.name}</td>
                <td>{money(r?.net_sales)}</td><td>{r?.orders ?? '—'}</td>
                <td>{r?.orders ? money(r.net_sales / r.orders) : '—'}</td>
                <td>{r?.labor_hours ?? '—'}</td><td>{money(r?.labor_cost)}</td>
                <td>{r?.net_sales && r?.labor_cost != null ? (100 * r.labor_cost / r.net_sales).toFixed(1) + '%' : '—'}</td>
                <td>{mmss(r?.ticket_avg_sec)}{r?.tickets ? <div className="muted small">{r.tickets} tickets</div> : null}</td>
                <td className="left small">{r ? (r.notes ? <span className="error">{r.notes}</span> : <span className="muted">Synced {new Date(r.synced_at).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>) : <span className="muted">Not synced</span>}</td>
              </tr>) })}</tbody>
            {rows?.length > 1 && <tfoot><tr className="totals"><td className="left">All stores</td><td>{money(tot('net_sales'))}</td><td>{tot('orders')}</td><td>{tot('orders') ? money(tot('net_sales') / tot('orders')) : '—'}</td><td>{tot('labor_hours').toFixed(2)}</td><td>{money(tot('labor_cost'))}</td><td>{tot('net_sales') ? (100 * tot('labor_cost') / tot('net_sales')).toFixed(1) + '%' : '—'}</td><td></td><td></td></tr></tfoot>}
          </table></div>)}
          <p className="muted small">Net sales = check amounts after discounts, before tax and tips. Labor cost = hours × wage (overtime × 1.5). Ticket time needs kitchen screens (KDS) and Toast’s Pro plan.</p>
        </div>
      </div>
    </section>
  )
}
