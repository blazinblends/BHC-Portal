// Tasks: recurring and one-off tasks by module, for store managers or a person (supabase/65_tasks.sql).
// My Tasks: what is mine this period, with Mark done. Manage: the tasks of the modules I am Admin of (the master: all).
// Some presets mark themselves done when the portal sees the work (inventory count, spice order, scorecard).
import React, { useEffect, useState } from 'react'
import { ask } from '../dialog.jsx'
import { sb, check } from '../lib.js'
import { HelpTab } from '../Help.jsx'
import { MODULE_ROLES } from '../Workspace.jsx'
import Icon from '../Icon.jsx'

export const TASK_MODULES = [['general', 'General Tasks'], ['production', 'Production & Supply'], ['inventory', 'Store Inventory'], ['evaluations', 'Evaluations'], ['finances', 'Finances']]
const modName = (k) => TASK_MODULES.find((m) => m[0] === k)?.[1] || k
const roleLabel = (m, r) => (r === 'store' ? 'Store Manager' : r === 'person' ? 'Quick task' : MODULE_ROLES[m]?.find((x) => x[0] === r)?.[1] || r)
const rolesOfModule = (m) => (m === 'general' ? [['store', 'Store Manager']] : (MODULE_ROLES[m] || []).filter(([r]) => r !== 'viewer'))
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const TZ = 'America/Chicago'
const todayCT = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })
const dshort = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
const DAY3 = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const mdText = (n) => (n === 0 ? 'last day' : n === 1 || n === 21 || n === 31 ? n + 'st' : n === 2 || n === 22 ? n + 'nd' : n === 3 || n === 23 ? n + 'rd' : n + 'th')
const freqText = (d) => d.freq === 'daily' ? 'Every day'
  : d.freq === 'weekly' ? `Weekly · ${(d.weekdays || [d.weekday || 1]).slice().sort().map((n) => DAY3[n - 1]).join(', ')}`
  : d.freq === 'monthly' ? `Monthly · ${(d.monthdays || [d.monthday || 1]).slice().sort((a, b) => (a || 99) - (b || 99)).map(mdText).join(', ')}`
  : `Once · ${d.due_on ? dshort(d.due_on) : '—'}`

// how many of my tasks are still open (the menu badge and the Desktop)
export async function myOpenTasks() {
  const { data } = await sb.rpc('task_items', { p_only_me: true })
  return (data || []).filter((x) => !x.done)
}

function status(x) {
  const t = todayCT()
  if (x.done) return <span className="spill ok">{x.auto ? 'Done · seen by the portal' : 'Done'}</span>
  if (x.overdue) return <span className="spill bad">Overdue · was due {dshort(x.due)}</span>
  if (x.due === t) return <span className="spill warn">Due today</span>
  return <span className="spill even">Due {dshort(x.due)}</span>
}

function TaskCard({ x, onMark, showStore = true }) {
  return (
    <article className={'orow finrow task-' + (x.done ? 'done' : x.overdue ? 'late' : 'open')}>
      <div className="finrowtop"><div><b>{x.title}</b><div className="muted small">{modName(x.module)}{showStore && x.store_name ? ` · ${x.store_name}` : ''}</div></div>{status(x)}</div>
      {x.details && <div className="small">{x.details}</div>}
      {onMark && x.manual ? <div className="finrowbtns"><button className="small" onClick={() => onMark(x, !x.done)}>{x.done ? 'Not done' : 'Mark done'}</button></div>
        : !x.done && <div className="muted small">Closes by itself when the portal sees it done.</div>}
    </article>)
}

export default function Tasks({ me, route }) {
  const [mine, setMine] = useState(null)
  const [can, setCan] = useState([])
  const [sent, setSent] = useState(null)
  const [people, setPeople] = useState([])
  const [quick, setQuick] = useState(null)
  const [tick, setTick] = useState(0)
  const reload = () => { setTick((t) => t + 1); dispatchEvent(new Event('tasks')) }
  const tab = can.length && ['manage', 'completion'].includes(route?.[0]) ? route[0] : 'mine'
  useEffect(() => {
    sb.rpc('task_items', { p_only_me: true }).then(({ data }) => setMine(data || []))
    Promise.all(TASK_MODULES.map(([k]) => sb.rpc('task_can_manage', { m: k }).then(({ data }) => (data ? k : null)))).then((r) => {
      const c = r.filter(Boolean); setCan(c)
      if (c.length) {   // management: what I assigned, and the people I can give tasks to
        sb.rpc('task_items', { p_only_me: false }).then(({ data }) => setSent(data || []))
        sb.rpc('task_roles').then(({ data }) => setPeople(data || []))
      }
    })
  }, [tick])
  async function mark(x, done) {
    try { check(await sb.rpc('task_mark', { p_def: x.def_id, p_store: x.store_code, p_start: x.pstart, p_done: done })); reload() } catch (e) { ask.alert(e.message) }
  }
  return (
    <>
      <nav className="tabs">
        <a href="#tasks" className={tab === 'mine' ? 'on' : ''}>My Tasks</a>
        {can.length > 0 && <a href="#tasks/manage" className={tab === 'manage' ? 'on' : ''}>Manage</a>}
        {can.length > 0 && <a href="#tasks/completion" className={tab === 'completion' ? 'on' : ''}>Completion</a>}
        <HelpTab />
      </nav>
      <main>
        {(tab === 'mine' || tab === 'manage') && can.includes('general') && <>
          {tab === 'mine' && <div className="fintopbar"><button className="primary" onClick={() => setQuick(blankQuick())}>+ Quick task</button><span /></div>}
          {quick && <QuickForm form={quick} setForm={setQuick} people={people} reload={reload} />}</>}
        {tab === 'mine' && (mine == null ? <p className="muted">Loading…</p> : <MyTasks list={mine} onMark={mark} sent={sent} people={people} reload={reload} manager={can.length > 0} me={me} onEdit={(f) => { setQuick(f); scrollTo({ top: 0, behavior: 'smooth' }) }} />)}
        {tab === 'completion' && <Completion can={can} />}
        {tab === 'manage' && <Manage can={can} me={me} reload={reload} tick={tick} onMark={mark} onQuick={can.includes('general') ? () => { setQuick(blankQuick()); scrollTo({ top: 0, behavior: 'smooth' }) } : null} />}
      </main>
    </>)
}

function MyTasks({ list, onMark, sent, people, reload, manager, me, onEdit }) {
  const open = list.filter((x) => !x.done).sort((a, b) => a.due.localeCompare(b.due))
  return (
    <section>
      {manager && <AssignedBy title="Assigned by Me" mine sent={sent?.filter((x) => x.created_by === me.email)} people={people} reload={reload} onEdit={onEdit} />}
      {manager && <AssignedBy title="Assigned by Others" sent={sent?.filter((x) => x.created_by !== me.email && !x.preset)} people={people} />}
      {(!manager || open.length > 0) && <h2 className="finh2">To Do</h2>}
      {!manager && !open.length ? <p className="muted">Nothing pending. Good work.</p> : !open.length ? null : <div className="finlist">{open.map((x) => <TaskCard key={x.def_id + (x.store_code || '') + x.pstart} x={x} onMark={onMark} />)}</div>}
    </section>)
}

const blankDef = (module, role = 'store') => ({ module, title: '', details: '', role, people: null, stores: null, freq: 'weekly', weekdays: [1], monthdays: [1], due_on: todayCT(), active: true })

function Manage({ can, reload, tick, onMark, onQuick }) {
  const [defs, setDefs] = useState(null)
  const [items, setItems] = useState([])
  const [roles, setRoles] = useState([])
  const [stores, setStores] = useState([])
  const [form, setForm] = useState(null)
  const [open, setOpen] = useState(null)
  const [fMod, setFMod] = useState('all'), [fRole, setFRole] = useState('all'), [fState, setFState] = useState('all')
  useEffect(() => {
    Promise.all([sb.from('task_defs').select('*').order('module').order('title'), sb.rpc('task_items', { p_only_me: false }), sb.rpc('task_roles'), sb.from('stores').select('code,name').eq('active', true).order('sort').order('code')])
      .then(([d, i, p, s]) => { setDefs((d.data || []).filter((x) => can.includes(x.module))); setItems(i.data || []); setRoles(p.data || []); setStores(s.data || []) })
  }, [tick, can.join()])
  if (!defs) return <p className="muted">Loading…</p>
  // one list, with filters by module, role and status
  const storeMods = can.filter((m) => m === 'general' || rolesOfModule(m).some(([r]) => r === 'store'))
  const roleOpts = [...new Map(can.flatMap((m) => rolesOfModule(m))).entries()]   // [role, label], once each
  const stateOf = (d) => { if (!d.active) return 'off'; const its = items.filter((x) => x.def_id === d.id); return its.some((x) => x.overdue) ? 'overdue' : its.some((x) => !x.done) ? 'pending' : 'done' }
  const list = defs.filter((d) => (fMod === 'all' || d.module === fMod) && (fRole === 'all' || d.role === fRole) && (fState === 'all' || stateOf(d) === fState))
  const nameOf = (e) => roles.find((p) => p.email === e)?.name || e
  const who = (d) => (d.people ? d.people.map(nameOf).join(', ') : `Everyone${d.role === 'store' ? '' : ' with the role'}`)
  const storesText = (d) => !d.stores ? (d.role === 'store' ? 'every store' : '') : d.stores.length === stores.length ? 'every store' : d.stores.length === 1 ? stores.find((s) => s.code === d.stores[0])?.name || d.stores[0] : `${d.stores.length} stores`
  async function toggle(d) {
    try { check(await sb.from('task_defs').update({ active: !d.active, updated_at: new Date().toISOString() }).eq('id', d.id)); reload() } catch (e) { ask.alert(e.message) }
  }
  async function del(d) {
    if (!await ask.confirm(`Delete the task “${d.title}”? Its history goes too. This can’t be undone.`)) return
    try { check(await sb.from('task_defs').delete().eq('id', d.id)); reload() } catch (e) { ask.alert(e.message) }
  }
  return (
    <section>
      <div className="fintopbar"><button className="primary" onClick={() => setForm(blankDef(fMod !== 'all' ? fMod : storeMods[0] || can[0], fRole !== 'all' ? fRole : storeMods.length ? 'store' : undefined))}>+ New task</button>{onQuick ? <button className="primary" onClick={onQuick}>+ Quick task</button> : null}<span className="grow" /></div>
      {form && <DefForm form={form} setForm={setForm} can={can} roles={roles} stores={stores} reload={reload} />}
      <div className="plcard taskfilters">
        <div className="plcardhead"><div><h3>Filters</h3><span className="small">{list.length} of {defs.length} tasks</span></div></div>
        <div className="taskfilterbar"><label className="taskfilter">Module<select value={fMod} onChange={(e) => setFMod(e.target.value)}>{[['all', 'All'], ...TASK_MODULES.filter(([m]) => can.includes(m))].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="taskfilter">Role<select value={fRole} onChange={(e) => setFRole(e.target.value)}>{[['all', 'All'], ...roleOpts].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="taskfilter">Status<select value={fState} onChange={(e) => setFState(e.target.value)}>{[['all', 'All'], ['overdue', 'Overdue'], ['pending', 'Pending'], ['done', 'Done'], ['off', 'Off']].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label></div>
      </div>
      {!list.length && <p className="muted">No tasks with these filters.</p>}
      <div className="finlist">{list.map((d) => {
        const all = items.filter((x) => x.def_id === d.id), its = all.filter((x) => !x.overdue || x.due >= todayCT()), late = all.filter((x) => x.overdue).length, done = its.filter((x) => x.done).length
        return (
          <article key={d.id} className={'orow finrow' + (d.active ? '' : ' task-off')}>
            <div className="finrowtop"><div><b>{d.title}</b><div className="muted small">{modName(d.module)} · {roleLabel(d.module, d.role)}: {who(d)}{storesText(d) ? ` · ${storesText(d)}` : ''} · {freqText(d)}{d.preset ? ' · built in' : ''}</div></div>
              {d.active ? (its.length ? <span className={'spill ' + (late ? 'bad' : done === its.length ? 'ok' : 'even')}>{done} of {its.length} done{late ? ` · ${late} overdue` : ''}</span> : <span className="spill even">On</span>) : <span className="spill even">Off</span>}</div>
            {d.details && <div className="small">{d.details}</div>}
            {open === d.id && all.length > 0 && <div className="tasklist">{all.map((x) => <div key={(x.store_code || 'p') + x.pstart} className="taskline"><span>{x.store_name || who(d)}</span>{status(x)}{x.manual && <button className="small" onClick={() => onMark(x, !x.done)}>{x.done ? 'Not done' : 'Mark done'}</button>}</div>)}</div>}
            <div className="finrowbtns">
              {d.active && all.length > 1 && <button className="small" onClick={() => setOpen(open === d.id ? null : d.id)}>{open === d.id ? 'Hide stores' : 'See stores'}</button>}
              <button className="small" onClick={() => { setForm({ ...d, details: d.details || '', due_on: d.due_on || todayCT(), weekdays: d.weekdays || [d.weekday || 1], monthdays: d.monthdays || [d.monthday || 1] }); scrollTo({ top: 0, behavior: 'smooth' }) }}>Edit</button>
              <button className="small" onClick={() => toggle(d)}>{d.active ? 'Turn off' : 'Turn on'}</button>
              {!d.preset && <button className="small" onClick={() => del(d)}>Delete</button>}
            </div>
          </article>)
      })}</div>
    </section>)
}

function DefForm({ form, setForm, can, roles, stores, reload }) {
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const roleList = rolesOfModule(form.module)
  const members = form.role === 'store' ? roles.filter((p, i, a) => p.role === 'store' && a.findIndex((q) => q.role === 'store' && q.email === p.email) === i) : roles.filter((p) => p.module === form.module && p.role === form.role)
  const isStore = form.role === 'store'
  // Store Manager: no list = every store. Other roles: no list = not about a store; a list = one task per store
  const allStores = isStore && !form.stores
  const toggleStore = (code) => {
    const cur = form.stores || (isStore ? stores.map((s) => s.code) : [])
    const next = cur.includes(code) ? cur.filter((c) => c !== code) : [...cur, code]
    setForm({ ...form, stores: isStore && next.length === stores.length ? null : next.length ? next : isStore ? [] : null })
  }
  const togglePerson = (email) => { const cur = form.people || members.map((p) => p.email); const next = cur.includes(email) ? cur.filter((e) => e !== email) : [...cur, email]; setForm({ ...form, people: next.length === members.length ? null : next }) }
  const toggleIn = (k, n) => { const cur = form[k] || []; setForm({ ...form, [k]: cur.includes(n) ? cur.filter((x) => x !== n) : [...cur, n] }) }
  async function save() {
    const f = form
    if (!f.title.trim()) return ask.alert('Write the task.')
    if (isStore && f.stores && !f.stores.length) return ask.alert('Choose at least one store.')
    if (f.people && !f.people.length) return ask.alert('Choose at least one person, or “Everyone with this role”.')
    if (f.freq === 'weekly' && !f.weekdays?.length) return ask.alert('Choose at least one day of the week.')
    if (f.freq === 'monthly' && !f.monthdays?.length) return ask.alert('Choose at least one day of the month.')
    const row = { module: f.module, title: f.title.trim(), details: f.details.trim() || null, role: f.role, people: f.people, stores: f.stores, freq: f.freq,
      weekdays: f.weekdays, monthdays: f.monthdays, weekday: f.weekdays?.[0] || 1, monthday: Math.max(1, f.monthdays?.[0] || 1), due_on: f.freq === 'once' ? f.due_on : null, active: f.active, updated_at: new Date().toISOString() }
    setBusy(true)
    try {
      if (f.id) check(await sb.from('task_defs').update(row).eq('id', f.id))
      else check(await sb.from('task_defs').insert(row))
      setForm(null); reload()
    } catch (e) { ask.alert(e.message) } finally { setBusy(false) }
  }
  return (
    <div className="plcard">
      <div className="plcardhead"><div><h3>{form.id ? 'Edit Task' : 'New Task'}</h3><span className="small">{form.preset ? 'Built-in task: choose the role, the people, how often and which stores' : 'Module, then the role and the people, then how often'}</span></div></div>
      <div className="finform">
        <label>Module<select value={form.module} onChange={(e) => setForm({ ...form, module: e.target.value, role: rolesOfModule(e.target.value).some(([r]) => r === 'store') ? 'store' : rolesOfModule(e.target.value)[0]?.[0], people: null, stores: null })} disabled={!!form.preset}>{TASK_MODULES.filter((m) => can.includes(m[0])).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label>Role<select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value, people: null, stores: null })}>{roleList.map(([r, l]) => <option key={r} value={r}>{l}</option>)}</select></label>
        <label>Task<input value={form.title} onChange={set('title')} placeholder="e.g. Deep clean the fryers" /></label>
        <label>Period<select value={form.freq} onChange={set('freq')}><option value="once">Once</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label>
        {form.freq === 'once' && (() => { const t = todayCT(), tm = addDays(t, 1), pick = form.due_on === t ? 'today' : form.due_on === tm ? 'tomorrow' : 'date'
          return <><label>Due<select value={form.duePick || pick} onChange={(e) => setForm({ ...form, duePick: e.target.value, due_on: e.target.value === 'today' ? t : e.target.value === 'tomorrow' ? tm : form.due_on })}>
            <option value="today">Today</option><option value="tomorrow">Tomorrow</option><option value="date">Pick a date</option></select></label>
            {(form.duePick || pick) === 'date' && <label>Due date<input type="date" min={t} value={form.due_on} onChange={set('due_on')} /></label>}</> })()}
        {form.freq === 'daily' && <div className="finwide muted small">Every day.</div>}
        {form.freq === 'weekly' && <div className="finwide"><span className="flabel">Days of the week</span>
          <div className="seg taskdays">{DAY3.map((d, i) => <button key={d} type="button" className={form.weekdays?.includes(i + 1) ? 'on' : ''} onClick={() => toggleIn('weekdays', i + 1)}>{d}</button>)}</div></div>}
        {form.freq === 'monthly' && <div className="finwide"><span className="flabel">Days of the month</span>
          <div className="seg taskdays taskmonth">{[...Array(31)].map((_, i) => <button key={i} type="button" className={form.monthdays?.includes(i + 1) ? 'on' : ''} onClick={() => toggleIn('monthdays', i + 1)}>{i + 1}</button>)}
            <button type="button" className={'tasklast' + (form.monthdays?.includes(0) ? ' on' : '')} onClick={() => toggleIn('monthdays', 0)}>Last day</button></div>
          <span className="muted small">A 29, 30 or 31 falls on the last day in shorter months.</span></div>}
        <label className="finwide">Details<input value={form.details} onChange={set('details')} placeholder="optional" /></label>
        <div className="finwide"><span className="flabel">People</span>
          <MultiPick label="people" all="Everyone with this role" value={form.people} onAll={() => setForm({ ...form, people: form.people ? null : [] })}
            items={members.map((p) => ({ key: p.email, text: (p.name || p.email) + (isStore && p.store_code ? ` · ${p.store_code}` : '') }))} toggle={togglePerson} allMeansEvery
            empty="Nobody has this role yet. Give it in Users & Permissions." note={!form.people ? 'Whoever gets this role later gets the task too.' : ''} />
        </div>
        <div className="finwide"><span className="flabel">Stores</span>
          <MultiPick label="stores" all={isStore ? 'All stores' : 'Not about a store'} value={form.stores} allMeansEvery={isStore}
            onAll={() => setForm({ ...form, stores: isStore ? (allStores ? [] : null) : (form.stores?.length ? null : stores.map((s) => s.code)) })}
            items={stores.map((s) => ({ key: s.code, text: `${s.code} · ${s.name}` }))} toggle={toggleStore}
            note={isStore ? 'Each store manager gets it for their own store.' : 'One task for each store ticked (e.g. a scorecard per store), or a single one when it is not about a store.'} />
        </div>
      </div>
      <div className="plcardfoot"><button className="small" onClick={() => setForm(null)}>Cancel</button><button className="small" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></div>
    </div>)
}

// a dropdown with check boxes and a search box. value null: the special first choice ("Everyone…", "All stores", "Not about a store")
export function MultiPick({ label, all, value, onAll, items, toggle, allMeansEvery, empty, note }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  useEffect(() => { if (!open) return; const close = () => setOpen(false); document.addEventListener('click', close); return () => document.removeEventListener('click', close) }, [open])
  const isAll = !value || (allMeansEvery ? false : !value.length)
  const checked = (k) => (allMeansEvery && !value) || !!value?.includes(k)
  const n = value?.length || 0
  const summary = !value ? all : !n ? (allMeansEvery ? `No ${label}` : all) : n === 1 ? items.find((i) => i.key === value[0])?.text || value[0] : n === items.length && allMeansEvery ? all : `${n} ${label}`
  return (
    <div className="finpick taskpick" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="small finpickbtn" onClick={() => setOpen(!open)} aria-expanded={open}>{summary} <span className="finpickcaret"><Icon name="right" size={14} /></span></button>
      {open && <div className="finpickmenu">
        <label className="finpickrow finpickspecial"><input type="checkbox" checked={isAll} onChange={onAll} /><span><b>{all}</b></span></label>
        {items.length > 6 && <div className="finpicksearch"><input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${label}`} aria-label={`Search ${label}`} /></div>}
        <div className="finpicklist">{items.filter((i) => !q || i.text.toLowerCase().includes(q.toLowerCase())).map((i) => <label key={i.key} className="finpickrow"><input type="checkbox" checked={checked(i.key)} onChange={() => toggle(i.key)} /><span>{i.text}</span></label>)}
          {!items.length && empty && <p className="muted small" style={{ padding: '4px 12px' }}>{empty}</p>}</div>
      </div>}
      {note && <span className="muted small taskpicknote">{note}</span>}
    </div>)
}

// how well the tasks are being done: for every due day in the period, done or not, and on time or not
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const PERIODS = [['7', 'Last 7 days'], ['28', 'Last 4 weeks'], ['month', 'This month'], ['lastmonth', 'Last month']]
const rangeOf = (k) => {
  const t = todayCT()
  if (k === 'month') return [t.slice(0, 8) + '01', t]
  if (k === 'lastmonth') { const first = t.slice(0, 8) + '01'; const end = addDays(first, -1); return [end.slice(0, 8) + '01', end] }
  return [addDays(t, -(Number(k) - 1)), t]
}
const rate = (a, b) => (b ? Math.round((100 * a) / b) : null)
const RatePill = ({ v }) => (v == null ? <span className="muted">—</span> : <span className={'spill ' + (v >= 90 ? 'ok' : v >= 70 ? 'warn' : 'bad')}>{v}%</span>)
function Completion({ can }) {
  const [per, setPer] = useState('28')
  const [fMod, setFMod] = useState('all'), [fRole, setFRole] = useState('all')
  const [rows, setRows] = useState(null)
  const [err, setErr] = useState('')
  const [from, to] = rangeOf(per)
  useEffect(() => { setRows(null); setErr(''); sb.rpc('task_completion', { p_from: from, p_to: to }).then(({ data, error }) => { if (error) setErr(error.message); else setRows(data || []) }) }, [from, to])
  const roleOpts = [...new Map(can.flatMap((m) => rolesOfModule(m))).entries()]
  const list = (rows || []).filter((r) => (fMod === 'all' || r.module === fMod) && (fRole === 'all' || r.role === fRole))
  const sum = (xs) => xs.reduce((a, r) => ({ due: a.due + r.due, done: a.done + r.done, on_time: a.on_time + r.on_time }), { due: 0, done: 0, on_time: 0 })
  const T = sum(list)
  const group = (key, label) => [...list.reduce((m, r) => { const k = key(r); if (k == null) return m; const g = m.get(k) || { label: label(r), rows: [] }; g.rows.push(r); return m.set(k, g) }, new Map()).values()]
    .map((g) => ({ ...g, ...sum(g.rows) })).sort((a, b) => (a.done / a.due) - (b.done / b.due))
  const byStore = group((r) => r.store_code, (r) => `${r.store_code} · ${r.store_name}`)
  const byTask = group((r) => r.def_id, (r) => `${r.title}`).map((g) => ({ ...g, sub: `${modName(g.rows[0].module)} · ${roleLabel(g.rows[0].module, g.rows[0].role)}` }))
  const Table = ({ title, sub, data }) => (
    <div className="plcard">
      <div className="plcardhead"><div><h3>{title}</h3><span className="small">{sub}</span></div></div>
      <div className="scroll"><table className="grid pltable fintable">
        <thead><tr><th className="left">{title === 'By Store' ? 'Store' : 'Task'}</th><th>Due</th><th>Done</th><th>Completed</th><th>On time</th><th>Missed</th></tr></thead>
        <tbody>{data.map((g) => <tr key={g.label}><td className="left"><b>{g.label}</b>{g.sub && <div className="muted small">{g.sub}</div>}</td><td>{g.due}</td><td>{g.done}</td><td><RatePill v={rate(g.done, g.due)} /></td><td><RatePill v={rate(g.on_time, g.due)} /></td><td className={g.due - g.done ? 'bad' : ''}>{g.due - g.done}</td></tr>)}</tbody>
      </table></div>
    </div>)
  return (
    <section>
      <div className="plcard taskfilters">
        <div className="plcardhead"><div><h3>Completion</h3><span className="small">{dshort(from)} – {dshort(to)} · every due day of the tasks that are on</span></div></div>
        <div className="taskfilterbar"><label className="taskfilter">Period<select value={per} onChange={(e) => setPer(e.target.value)}>{PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="taskfilter">Module<select value={fMod} onChange={(e) => setFMod(e.target.value)}>{[['all', 'All'], ...TASK_MODULES.filter(([m]) => can.includes(m))].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="taskfilter">Role<select value={fRole} onChange={(e) => setFRole(e.target.value)}>{[['all', 'All'], ...roleOpts].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label></div>
      </div>
      {err && <p className="error">{err}</p>}
      {!rows && !err && <p className="muted">Working it out…</p>}
      {rows && !list.length && <p className="muted">No tasks were due in this period. Turn tasks on in Manage.</p>}
      {rows && list.length > 0 && <>
        <div className="plstats plstats4">
          <div className="plstat main"><span>Completed</span><b>{rate(T.done, T.due)}%</b><small>{T.done} of {T.due} due</small></div>
          <div className="plstat"><span>On time</span><b>{rate(T.on_time, T.due)}%</b><small>done by the due day</small></div>
          <div className="plstat"><span>Late</span><b>{T.done - T.on_time}</b><small>done after the due day</small></div>
          <div className={'plstat' + (T.due - T.done ? ' loss' : ' green')}><span>Missed</span><b>{T.due - T.done}</b><small>never done</small></div>
        </div>
        {byStore.length > 0 && <Table title="By Store" sub="Store tasks, worst first" data={byStore} />}
        <Table title="By Task" sub="Every task, worst first" data={byTask} />
      </>}
    </section>)
}

const blankQuick = () => ({ title: '', details: '', people: [], due_on: todayCT(), duePick: 'today' })
const creator = (e, people) => people.find((p) => p.email === e)?.name || (e || '').split('@')[0]
const nameIn = (people, e) => people.find((p) => p.email === e)?.name || e
const whoOf = (x, people) => x.role === 'person' ? (x.people || []).map((e) => nameIn(people, e)).join(', ') : x.store_name || `${roleLabel(x.module, x.role)}${x.people ? ': ' + x.people.map((e) => nameIn(people, e)).join(', ') : ''}`

// management: the tasks I assigned, one card each, with who has it and whether it is done
function AssignedBy({ title, mine, sent, people, reload, onEdit }) {
  if (sent == null) return <p className="muted">Loading…</p>
  // open ones first (by due date), then the done ones: they stay until whoever assigned them closes them
  const allDone = (its) => its.every((x) => x.done)
  const groups = [...sent.reduce((m, x) => m.set(x.def_id, [...(m.get(x.def_id) || []), x]), new Map()).values()]
    .sort((a, b) => (allDone(a) - allDone(b)) || a[0].due.localeCompare(b[0].due))
  const doneTxt = (i) => i.done_at ? `${new Date(i.done_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' })}${i.done_by ? ' by ' + nameIn(people, i.done_by) : i.auto ? ' (seen by the portal)' : ''}` : ''
  async function close(x) {
    try { check(await sb.from('task_defs').update({ active: false, closed_at: new Date().toISOString(), closed_by: (await sb.auth.getUser()).data.user?.email || null }).eq('id', x.def_id)); reload() } catch (e) { ask.alert(e.message) }
  }
  async function reopen(its) {
    if (!await ask.confirm(`Send “${its[0].title}” back as not done? It shows again as pending for ${its.length > 1 ? 'everyone' : 'the person'} it went to.`)) return
    try { for (const i of its.filter((y) => y.done && !y.auto)) check(await sb.rpc('task_mark', { p_def: i.def_id, p_store: i.store_code, p_start: i.pstart, p_done: false })); reload() } catch (e) { ask.alert(e.message) }
  }
  async function cancel(x) {
    if (!await ask.confirm(`Cancel the task “${x.title}”? It disappears for everyone it was sent to.`)) return
    try { check(await sb.from('task_defs').delete().eq('id', x.def_id)); reload() } catch (e) { ask.alert(e.message) }
  }
  if (!mine && !groups.length) return null
  return (<>
    <h2 className="finh2">{title}</h2>
    {mine && <ClosedTasks people={people} reload={reload} />}
    {!groups.length ? <p className="muted">Nothing you assigned is open. Use “+ Quick task” for something for today, or Manage for tasks that repeat.</p>
      : <div className="finlist">{groups.map((its) => { const x = its[0], done = its.filter((i) => i.done).length, late = its.some((i) => i.overdue)
        return (
          <article key={x.def_id} className={'orow finrow task-' + (done === its.length ? 'done' : late ? 'late' : 'open')}>
            <div className="finrowtop"><div><b>{x.title}</b><div className="muted small">{x.role === 'person' ? whoOf(x, people) : `${roleLabel(x.module, x.role)}${its.length > 1 ? ` · ${its.length} stores` : x.store_name ? ' · ' + x.store_name : ''}`}</div></div>
              {its.length > 1 ? <span className={'spill ' + (done === its.length ? 'ok' : late ? 'bad' : 'even')}>{done} of {its.length} done</span> : status(x)}</div>
            {x.details && <div className="small">{x.details}</div>}
            {its.length > 1 && done < its.length && <div className="muted small">Pending: {its.filter((i) => !i.done).map((i) => i.store_name || whoOf(i, people)).join(', ')}</div>}
            {done === its.length && <div className="small taskdoneline">Done {its.length > 1 ? its.map((i) => `${i.store_name || whoOf(i, people)}: ${doneTxt(i)}`).join(' · ') : doneTxt(x)}</div>}
            {!mine && <div className="muted small">Set by {creator(x.created_by, people)}</div>}
            {mine && done === its.length && <div className="finrowbtns">
              {its.some((i) => !i.auto) && <button className="small" onClick={() => reopen(its)}>Reopen</button>}
              {x.freq === 'once' && <button className="small" onClick={() => close(x)}>Close task</button>}</div>}
            {mine && done < its.length && <div className="finrowbtns">
              {x.role === 'person' ? <button className="small" onClick={() => onEdit({ id: x.def_id, title: x.title, details: x.details || '', people: x.people || [], due_on: x.due, duePick: x.due === todayCT() ? 'today' : x.due === addDays(todayCT(), 1) ? 'tomorrow' : 'date' })}>Edit</button>
                : <a className="btnlink small" href="#tasks/manage">Edit in Manage</a>}
              {x.freq === 'once' && <button className="small" onClick={() => cancel(x)}>Cancel task</button>}</div>}
          </article>) })}</div>}
  </>)
}

// Quick Task: what, for whom, for when. Goes straight to the people chosen.
function QuickForm({ form, setForm, people, reload }) {
  const [busy, setBusy] = useState(false)
  const t = todayCT(), tm = addDays(t, 1)
  const uniq = people.filter((p, i, a) => a.findIndex((q) => q.email === p.email) === i)
  const label = (p) => `${p.name || p.email} · ${p.role === 'store' ? (p.store_code || 'Store') : roleLabel(p.module, p.role)}`
  async function save() {
    if (!form.title.trim()) return ask.alert('Write what has to be done.')
    if (!form.people.length) return ask.alert('Choose who it is for.')
    setBusy(true)
    try {
      const row = { module: 'general', role: 'person', people: form.people, title: form.title.trim(), details: form.details.trim() || null, freq: 'once', due_on: form.due_on, active: true, updated_at: new Date().toISOString() }
      if (form.id) check(await sb.from('task_defs').update(row).eq('id', form.id))
      else check(await sb.from('task_defs').insert(row))
      setForm(null); reload()
    } catch (e) { ask.alert(e.message) } finally { setBusy(false) }
  }
  return (
    <div className="plcard">
      <div className="plcardhead"><div><h3>{form.id ? 'Edit Quick Task' : 'Quick Task'}</h3><span className="small">Something that has to be done once: it goes straight to the people you choose</span></div></div>
      <div className="finform">
        <label className="finwide">What<input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Send me a photo of the walk-in" autoFocus /></label>
        <div className="finwide"><span className="flabel">For</span>
          <MultiPick label="people" all="Nobody yet" value={form.people} allMeansEvery={false} onAll={() => setForm({ ...form, people: [] })}
            items={uniq.map((p) => ({ key: p.email, text: label(p) }))} toggle={(e) => setForm({ ...form, people: form.people.includes(e) ? form.people.filter((x) => x !== e) : [...form.people, e] })} />
        </div>
        <label>Due<select value={form.duePick} onChange={(e) => setForm({ ...form, duePick: e.target.value, due_on: e.target.value === 'today' ? t : e.target.value === 'tomorrow' ? tm : form.due_on })}>
          <option value="today">Today</option><option value="tomorrow">Tomorrow</option><option value="date">Pick a date</option></select></label>
        {form.duePick === 'date' && <label>Due date<input type="date" min={t} value={form.due_on} onChange={(e) => setForm({ ...form, due_on: e.target.value })} /></label>}
        <label className="finwide">Details<input value={form.details} onChange={(e) => setForm({ ...form, details: e.target.value })} placeholder="optional" /></label>
      </div>
      <div className="plcardfoot"><button className="small" onClick={() => setForm(null)}>Cancel</button><button className="small" disabled={busy} onClick={save}>{busy ? 'Saving…' : form.id ? 'Save' : 'Send'}</button></div>
    </div>)
}

// one-time tasks I closed (last 30 days): who did them and when
function ClosedTasks({ people }) {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState(null)
  useEffect(() => {
    if (!open) return
    ;(async () => {
      const { data: u } = await sb.auth.getUser()
      const since = new Date(Date.now() - 30 * 86400000).toISOString()
      const { data: defs } = await sb.from('task_defs').select('id,title,people,closed_at,closed_by,due_on').eq('created_by', u.user?.email || '').not('closed_at', 'is', null).gte('closed_at', since).order('closed_at', { ascending: false }).limit(50)
      const ids = (defs || []).map((d) => d.id)
      const { data: dn } = ids.length ? await sb.from('task_done').select('def_id,done_at,done_by').in('def_id', ids) : { data: [] }
      setRows((defs || []).map((d) => ({ ...d, dn: (dn || []).find((x) => x.def_id === d.id) })))
    })()
  }, [open])
  const t = (v) => new Date(v).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' })
  return (<div className="taskclosed">
    <button className="link small" onClick={() => setOpen(!open)}>{open ? 'Hide closed tasks' : 'Show closed tasks (last 30 days)'}</button>
    {open && (rows == null ? <p className="muted small">Loading…</p> : !rows.length ? <p className="muted small">No closed tasks in the last 30 days.</p>
      : <div className="finxlist">{rows.map((r) => (
        <div key={r.id} className="finxrow taskclosedrow">
          <span className="finxven"><b>{r.title}</b><small> · {(r.people || []).map((e) => nameIn(people, e)).join(', ')}</small></span>
          <span className="finxstore">{r.dn ? `Done ${t(r.dn.done_at)} by ${nameIn(people, r.dn.done_by)}` : 'Closed without being done'}</span>
          <span className="finxamt muted small">Closed {t(r.closed_at)}</span>
        </div>))}</div>)}
  </div>)
}
