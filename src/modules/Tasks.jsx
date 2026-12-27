// Tasks: recurring and one-off tasks by module, for store managers or a person (supabase/65_tasks.sql).
// My Tasks: what is mine this period, with Mark done. Manage: the tasks of the modules I am Admin of (the master: all).
// Some presets mark themselves done when the portal sees the work (inventory count, spice order, scorecard).
import React, { useEffect, useState } from 'react'
import { ask } from '../dialog.jsx'
import { sb, check } from '../lib.js'
import { HelpTab } from '../Help.jsx'
import { MODULE_ROLES } from '../Workspace.jsx'

export const TASK_MODULES = [['production', 'Production & Supply'], ['inventory', 'Store Inventory'], ['evaluations', 'Evaluations'], ['finances', 'Finances']]
const modName = (k) => TASK_MODULES.find((m) => m[0] === k)?.[1] || k
const roleLabel = (m, r) => MODULE_ROLES[m]?.find((x) => x[0] === r)?.[1] || r
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const TZ = 'America/Chicago'
const todayCT = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })
const dshort = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
const freqText = (d) => d.freq === 'daily' ? 'Every day' : d.freq === 'weekly' ? `Every week · due ${DAYS[(d.weekday || 1) - 1]}` : d.freq === 'monthly' ? `Every month · due day ${d.monthday}` : `Once · due ${d.due_on ? dshort(d.due_on) : '—'}`
const periodWord = (f) => (f === 'daily' ? 'today' : f === 'weekly' ? 'this week' : f === 'monthly' ? 'this month' : '')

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
      <div className="finrowtop"><div><b>{x.title}</b><div className="muted small">{modName(x.module)}{showStore && x.store_name ? ` · ${x.store_name}` : ''} · {periodWord(x.freq) || 'one time'}</div></div>{status(x)}</div>
      {x.details && <div className="small">{x.details}</div>}
      {onMark && !x.auto && <div className="finrowbtns"><button className="small" onClick={() => onMark(x, !x.done)}>{x.done ? 'Not done' : 'Mark done'}</button></div>}
    </article>)
}

export default function Tasks({ me, route }) {
  const [mine, setMine] = useState(null)
  const [can, setCan] = useState([])
  const [tick, setTick] = useState(0)
  const reload = () => { setTick((t) => t + 1); dispatchEvent(new Event('tasks')) }
  const tab = route?.[0] === 'manage' && can.length ? 'manage' : 'mine'
  useEffect(() => {
    sb.rpc('task_items', { p_only_me: true }).then(({ data }) => setMine(data || []))
    Promise.all(TASK_MODULES.map(([k]) => sb.rpc('task_can_manage', { m: k }).then(({ data }) => (data ? k : null)))).then((r) => setCan(r.filter(Boolean)))
  }, [tick])
  async function mark(x, done) {
    try { check(await sb.rpc('task_mark', { p_def: x.def_id, p_store: x.store_code, p_done: done })); reload() } catch (e) { ask.alert(e.message) }
  }
  return (
    <>
      <nav className="tabs">
        <a href="#tasks" className={tab === 'mine' ? 'on' : ''}>My Tasks</a>
        {can.length > 0 && <a href="#tasks/manage" className={tab === 'manage' ? 'on' : ''}>Manage</a>}
        <HelpTab />
      </nav>
      <main>
        {tab === 'mine' && (mine == null ? <p className="muted">Loading…</p> : <MyTasks list={mine} onMark={mark} />)}
        {tab === 'manage' && <Manage can={can} me={me} reload={reload} tick={tick} onMark={mark} />}
      </main>
    </>)
}

function MyTasks({ list, onMark }) {
  const open = list.filter((x) => !x.done).sort((a, b) => a.due.localeCompare(b.due))
  const done = list.filter((x) => x.done)
  return (
    <section>
      <h2 className="finh2">To Do</h2>
      {!open.length ? <p className="muted">Nothing pending. Good work.</p> : <div className="finlist">{open.map((x) => <TaskCard key={x.def_id + (x.store_code || '')} x={x} onMark={onMark} />)}</div>}
      {done.length > 0 && <><h2 className="finh2">Done</h2><div className="finlist">{done.map((x) => <TaskCard key={x.def_id + (x.store_code || '')} x={x} onMark={onMark} />)}</div></>}
    </section>)
}

const blankDef = (module) => ({ module, title: '', details: '', role: 'store', people: null, stores: null, freq: 'weekly', weekday: 1, monthday: 1, due_on: todayCT(), active: true })

function Manage({ can, reload, tick, onMark }) {
  const [defs, setDefs] = useState(null)
  const [items, setItems] = useState([])
  const [roles, setRoles] = useState([])
  const [stores, setStores] = useState([])
  const [form, setForm] = useState(null)
  const [open, setOpen] = useState(null)
  useEffect(() => {
    Promise.all([sb.from('task_defs').select('*').order('module').order('title'), sb.rpc('task_items', { p_only_me: false }), sb.rpc('task_roles'), sb.from('stores').select('code,name').eq('active', true).order('sort').order('code')])
      .then(([d, i, p, s]) => { setDefs((d.data || []).filter((x) => can.includes(x.module))); setItems(i.data || []); setRoles(p.data || []); setStores(s.data || []) })
  }, [tick, can.join()])
  if (!defs) return <p className="muted">Loading…</p>
  const nameOf = (e) => roles.find((p) => p.email === e)?.name || e
  const who = (d) => `${roleLabel(d.module, d.role)}${d.people ? `: ${d.people.map(nameOf).join(', ')}` : ''}`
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
      <div className="fintopbar"><button className="primary" onClick={() => setForm(blankDef(can[0]))}>+ New task</button><span /></div>
      {form && <DefForm form={form} setForm={setForm} can={can} roles={roles} stores={stores} reload={reload} />}
      {TASK_MODULES.filter(([k]) => can.includes(k)).map(([mk, ml]) => { const group = defs.filter((d) => d.module === mk); return (<React.Fragment key={mk}>
      <h2 className="finh2">{ml}</h2>
      {!group.length && <p className="muted">No tasks yet in {ml}.</p>}
      <div className="finlist">{group.map((d) => {
        const its = items.filter((x) => x.def_id === d.id), done = its.filter((x) => x.done).length
        return (
          <article key={d.id} className={'orow finrow' + (d.active ? '' : ' task-off')}>
            <div className="finrowtop"><div><b>{d.title}</b><div className="muted small">{modName(d.module)} · {who(d)}{storesText(d) ? ` · ${storesText(d)}` : ''} · {freqText(d)}{d.preset ? ' · built in' : ''}</div></div>
              {d.active ? (its.length ? <span className={'spill ' + (done === its.length ? 'ok' : its.some((x) => x.overdue) ? 'bad' : 'even')}>{done} of {its.length} done {periodWord(d.freq)}</span> : <span className="spill even">On</span>) : <span className="spill even">Off</span>}</div>
            {d.details && <div className="small">{d.details}</div>}
            {open === d.id && its.length > 0 && <div className="tasklist">{its.map((x) => <div key={x.store_code || 'p'} className="taskline"><span>{x.store_name || who(d)}</span>{status(x)}{!x.auto && <button className="small" onClick={() => onMark(x, !x.done)}>{x.done ? 'Not done' : 'Mark done'}</button>}</div>)}</div>}
            <div className="finrowbtns">
              {d.active && its.length > 1 && <button className="small" onClick={() => setOpen(open === d.id ? null : d.id)}>{open === d.id ? 'Hide stores' : 'See stores'}</button>}
              <button className="small" onClick={() => { setForm({ ...d, details: d.details || '', due_on: d.due_on || todayCT() }); scrollTo({ top: 0, behavior: 'smooth' }) }}>Edit</button>
              <button className="small" onClick={() => toggle(d)}>{d.active ? 'Turn off' : 'Turn on'}</button>
              {!d.preset && <button className="small" onClick={() => del(d)}>Delete</button>}
            </div>
          </article>)
      })}</div></React.Fragment>) })}
    </section>)
}

function DefForm({ form, setForm, can, roles, stores, reload }) {
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const roleList = (MODULE_ROLES[form.module] || []).filter(([r]) => r !== 'viewer')
  const members = roles.filter((p) => p.module === form.module && p.role === form.role)
  const isStore = form.role === 'store'
  // Store Manager: no list = every store. Other roles: no list = not about a store; a list = one task per store
  const allStores = isStore && !form.stores
  const toggleStore = (code) => {
    const cur = form.stores || (isStore ? stores.map((s) => s.code) : [])
    const next = cur.includes(code) ? cur.filter((c) => c !== code) : [...cur, code]
    setForm({ ...form, stores: isStore && next.length === stores.length ? null : next.length ? next : isStore ? [] : null })
  }
  const togglePerson = (email) => { const cur = form.people || []; const next = cur.includes(email) ? cur.filter((e) => e !== email) : [...cur, email]; setForm({ ...form, people: next }) }
  async function save() {
    const f = form
    if (!f.title.trim()) return ask.alert('Write the task.')
    if (isStore && f.stores && !f.stores.length) return ask.alert('Choose at least one store.')
    if (f.people && !f.people.length) return ask.alert('Choose at least one person, or “Everyone with this role”.')
    const row = { module: f.module, title: f.title.trim(), details: f.details.trim() || null, role: f.role, people: f.people, stores: f.stores, freq: f.freq,
      weekday: Number(f.weekday) || 1, monthday: Number(f.monthday) || 1, due_on: f.freq === 'once' ? f.due_on : null, active: f.active, updated_at: new Date().toISOString() }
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
        <label>Module<select value={form.module} onChange={(e) => setForm({ ...form, module: e.target.value, role: (MODULE_ROLES[e.target.value] || []).some(([r]) => r === 'store') ? 'store' : MODULE_ROLES[e.target.value]?.[0]?.[0], people: null, stores: null })} disabled={!!form.preset}>{TASK_MODULES.filter((m) => can.includes(m[0])).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label>Role<select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value, people: null, stores: null })}>{roleList.map(([r, l]) => <option key={r} value={r}>{l}</option>)}</select></label>
        <label>Task<input value={form.title} onChange={set('title')} placeholder="e.g. Deep clean the fryers" /></label>
        <label>How often<select value={form.freq} onChange={set('freq')}><option value="once">Once</option><option value="daily">Every day</option><option value="weekly">Every week</option><option value="monthly">Every month</option></select></label>
        {form.freq === 'weekly' && <label>Due on<select value={form.weekday} onChange={set('weekday')}>{DAYS.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select></label>}
        {form.freq === 'monthly' && <label>Due on day<input type="number" min="1" max="31" value={form.monthday} onChange={set('monthday')} /></label>}
        {form.freq === 'once' && <label>Due date<input type="date" value={form.due_on} onChange={set('due_on')} /></label>}
        <label className="finwide">Details<input value={form.details} onChange={set('details')} placeholder="optional" /></label>
        <div className="finwide"><span className="flabel">People</span>
          <div className="taskstores">
            <label className="chk"><input type="checkbox" checked={!form.people} onChange={() => setForm({ ...form, people: form.people ? null : [] })} /> Everyone with this role</label>
            {members.map((p) => <label key={p.email} className="chk"><input type="checkbox" checked={!form.people || form.people.includes(p.email)} disabled={!form.people} onChange={() => togglePerson(p.email)} /> {p.name || p.email}{isStore && p.store_code ? ` · ${p.store_code}` : ''}</label>)}
            {!members.length && <span className="muted small">Nobody has this role yet. Give it in Users &amp; Permissions.</span>}
          </div>
          {!form.people && <span className="muted small">Whoever gets this role later gets the task too.</span>}
        </div>
        <div className="finwide"><span className="flabel">Stores</span>
          <div className="taskstores">
            {isStore ? <label className="chk"><input type="checkbox" checked={allStores} onChange={() => setForm({ ...form, stores: allStores ? [] : null })} /> All stores</label>
              : <label className="chk"><input type="checkbox" checked={!form.stores?.length} onChange={() => setForm({ ...form, stores: form.stores?.length ? null : stores.map((s) => s.code) })} /> Not about a store</label>}
            {stores.map((s) => <label key={s.code} className="chk"><input type="checkbox" checked={allStores || !!form.stores?.includes(s.code)} onChange={() => toggleStore(s.code)} /> {s.code} · {s.name}</label>)}
          </div>
          <span className="muted small">{isStore ? 'Each store manager gets it for their own store.' : 'One task for each store ticked (e.g. a scorecard per store), or a single one when it is not about a store.'}</span>
        </div>
      </div>
      <div className="plcardfoot"><button className="small" onClick={() => setForm(null)}>Cancel</button><button className="small" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></div>
    </div>)
}
