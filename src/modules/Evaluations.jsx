import { HelpTab, CardHelp } from '../Help.jsx'
import { ask } from '../dialog.jsx'
// Evaluations module: store scorecards from general-management visits.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Icon from '../Icon.jsx'
import { sb, check, fmtDate } from '../lib.js'
import { SearchBox } from '../pages/IngredientCost.jsx'
import { Filters } from '../pages/Board.jsx'
import Photos, { removePhotos, BUCKET, MAX_PHOTOS } from './Photos.jsx'
import { Greeting } from '../Workspace.jsx'
import { TeamList, Employee, ReviewAspects, JobsToEvaluate, StaffSettings } from './Team.jsx'

const TZ = 'America/Chicago'
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })
const dmy = (d) => (d ? new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '')

// scales from the Master Copy
// total score in % (out of 100): the levels come from Evaluations > Settings > Score levels (best first)
export const DEFAULT_LEVELS = [{ from: 90, label: 'Excellent' }, { from: 75, label: 'Acceptable' }, { from: 60, label: 'At risk' }, { from: 0, label: 'Critical' }]
let LEVELS = DEFAULT_LEVELS
export const setLevels = (l) => { if (Array.isArray(l) && l.length === 4) LEVELS = l }
const LEVEL_CLS = ['b-top', 'b-ok', 'b-warn', 'b-bad']
export function totalBand(t) {
  if (t == null || isNaN(t)) return { label: '—', cls: 'b-none' }
  for (let i = 0; i < 3; i++) if (t >= Number(LEVELS[i].from)) return { label: LEVELS[i].label, cls: LEVEL_CLS[i] }
  return { label: LEVELS[3].label, cls: LEVEL_CLS[3] }
}
export const pctOf = (r) => (r.total_pct != null ? Number(r.total_pct) : r.total != null ? Number(r.total) * 10 : null)
const pctTxt = (v, d = 1) => (v == null || isNaN(v) ? '—' : Number(v).toFixed(d) + '%')
const num = (v) => (v === '' || v == null ? null : Number(v))
// score of one aspect (0–10): metric vs target, or 10 minus points per deviation
export function lineScore(l) {
  const pts = Number(l.pts_per_unit ?? 1)
  if (l.kind === 'metric') {
    if (l.actual == null || l.actual === '') return null
    return Math.max(0, Math.min(10, 10 - Math.max(0, Number(l.actual) - Number(l.target)) * pts))
  }
  if (l.kind === 'speed') {   // share of orders within the goal time vs the goal %, points per 1% under; all orders, drive-thru and dine-in, weighted
    if (l.actual_pct == null || l.actual_pct === '') return null
    const one = (a, g) => Math.max(0, Math.min(10, 10 - Math.max(0, Number(g) - Number(a)) * pts))
    const w = (v) => (v == null || v === '' ? 1 : Number(v))
    const parts = [[l.actual_pct, l.target_pct, w(l.w1)], [l.actual_pct2, l.target_pct2, w(l.w2)], [l.actual_pct3, l.target_pct3, w(l.w3)]]
      .filter(([a, g, k]) => a != null && a !== '' && g != null && k > 0)
    const sw = parts.reduce((t, x) => t + x[2], 0)
    return sw ? parts.reduce((t, [a, g, k]) => t + one(a, g) * k, 0) / sw : null
  }
  const n = (l.deviations || []).length
  if (!n && !l.checked) return null          // not reviewed yet
  return Math.max(0, 10 - n * pts)
}
// seconds ⇄ m:ss
export const mmss = (s) => (s == null || s === '' || isNaN(s) ? '—' : `${Math.floor(Number(s) / 60)}:${String(Math.round(Number(s) % 60)).padStart(2, '0')}`)
const secOf = (v) => { if (v == null || String(v).trim() === '') return null; const m = String(v).trim().match(/^(\d+)(?::(\d{1,2}))?$/); return m ? Number(m[1]) * 60 + Number(m[2] || 0) : NaN }
function TimeInput({ value, onSave, className = '' }) {
  const [v, setV] = useState(value == null || value === '' ? '' : mmss(value))
  useEffect(() => { setV(value == null || value === '' ? '' : mmss(value)) }, [value])
  return <input className={'num sm ' + className} inputMode="numeric" placeholder="m:ss" value={v} onChange={(e) => setV(e.target.value)}
    onBlur={() => { const s = secOf(v); if (Number.isNaN(s)) { ask.alert('Type the time as minutes:seconds, e.g. 7:30'); return } onSave(s) }} />
}

export function scoreBand(s) {
  if (s == null) return { label: '', cls: 'b-none' }
  if (s <= 4) return { label: 'Poor', cls: 'b-bad' }
  if (s <= 6) return { label: 'Needs improvement', cls: 'b-warn' }
  if (s <= 8) return { label: 'Good', cls: 'b-ok' }
  return { label: 'Excellent', cls: 'b-top' }
}
/* ── Evaluation period helpers (dates as 'YYYY-MM-DD' strings) ── */
const pad = (n) => String(n).padStart(2, '0')
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const D = (s) => new Date(s + 'T12:00:00')
export const monthStart = (ym) => ym + '-01'
export const monthEnd = (ym) => { const [y, m] = ym.split('-').map(Number); return ymd(new Date(y, m, 0, 12)) }
const addDays = (s, n) => { const d = D(s); d.setDate(d.getDate() + n); return ymd(d) }
const ymOf = (s) => s.slice(0, 7)
const monthName = (ym) => D(ym + '-01').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
const monthShort = (ym) => D(ym + '-01').toLocaleDateString('en-US', { month: 'short' })
const nextYm = (ym) => ymOf(addDays(monthEnd(ym), 1))
// the last month that is already over
export const lastClosedYm = () => ymOf(addDays(today().slice(0, 7) + '-01', -1))
export const isFullMonth = (a, b) => !!a && !!b && a === monthStart(ymOf(a)) && b === monthEnd(ymOf(a))
export function periodLabel(a, b) {
  if (!a || !b) return 'No period'
  if (isFullMonth(a, b)) return monthName(ymOf(a))
  const o = { month: 'short', day: 'numeric' }
  return `${D(a).toLocaleDateString('en-US', o)} – ${D(b).toLocaleDateString('en-US', { ...o, year: 'numeric' })}`
}
// default period for a store: the month after its last scorecard (or last month if it has none); never a month that isn't over
export function suggestPeriod(prevEnd) {
  const closed = lastClosedYm()
  if (!prevEnd) return { from: monthStart(closed), to: monthEnd(closed), note: 'First scorecard for this store: last month is filled in.' }
  const from = addDays(prevEnd, 1)
  const to = monthEnd(ymOf(from))
  if (ymOf(from) > closed) return { from: '', to: '', upToDate: true,
    note: `This store is up to date — ${periodLabel(...prevPeriod(prevEnd))} was already evaluated. ${monthName(ymOf(from)).split(' ')[0]} can be evaluated after ${D(monthEnd(ymOf(from))).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}.` }
  const skipped = []; for (let m = nextYm(ymOf(from)); m <= closed; m = nextYm(m)) skipped.push(monthShort(m))
  return { from, to, note: skipped.length ? `Periods still to evaluate after this one: ${skipped.join(', ')}.` : '', warn: skipped.length > 0 }
}
const prevPeriod = (end) => [monthStart(ymOf(end)), end]

// start and end date of the period, both always visible; nothing can end after today
function PeriodPicker({ from, to, onChange, disabled }) {
  const days = from && to && to >= from ? Math.round((D(to) - D(from)) / 864e5) + 1 : 0
  return (
    <div className="period">
      <div className="periodlabel">Evaluation period</div>
      <div className="inline perioddates">
        <label>Start date<input type="date" max={to || today()} value={from || ''} disabled={disabled} onChange={(e) => onChange(e.target.value, to)} /></label>
        <span className="periodarrow"><Icon name="right" size={18} /></span>
        <label>End date<input type="date" min={from || undefined} max={today()} value={to || ''} disabled={disabled} onChange={(e) => onChange(from, e.target.value)} /></label>
      </div>
      {from && to && <p className="small periodsum">{to < from ? <span className="error">The end date is before the start date.</span>
        : <><b>{periodLabel(from, to)}</b> · {days} {days === 1 ? 'day' : 'days'}{isFullMonth(from, to) ? ' · full month' : ''}</>}</p>}
    </div>
  )
}

const Band = ({ b }) => <span className={'band ' + b.cls}>{b.label}</span>
const partial = (scores) => {
  const done = scores.map((x) => ({ ...x, sc: lineScore(x) })).filter((x) => x.sc != null)
  return { done: done.length, of: scores.length, pct: done.reduce((t, x) => t + x.sc * Number(x.weight), 0) / 10, max: done.reduce((t, x) => t + Number(x.weight), 0) }
}

export default function Evaluations({ me, ref_, route }) {
  const [gslot, setGslot] = useState(null)
  useEffect(() => { setGslot(document.getElementById('greetslot')) }, [])
  const [role, setRole] = useState(undefined)
  const [myStore, setMyStore] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    ;(async () => {
      try {
        const [r, s, lv] = await Promise.all([sb.rpc('eval_role'), sb.rpc('eval_my_store'), sb.from('eval_settings').select('levels').eq('id', 1).maybeSingle()])
        setLevels(lv.data?.levels)
        setRole(check(r)); setMyStore(check(s))
      } catch (e) { setErr(e.message) }
    })()
  }, [])
  if (err) return <p className="error">{err}</p>
  if (role === undefined) return <p className="muted">Loading…</p>
  const canScore = role === 'admin' || role === 'evaluator'
  const readAll = !!role
  if (!readAll && !myStore) return <p className="notice">You have access to Evaluations, but no role yet. Ask management to set your role in Users & Permissions.</p>
  const ctx = { me, ref_, role, canScore, readAll, isAdmin: role === 'admin', myStore }

  const [sub, id] = route
  const tabs = [['list', readAll ? 'Scorecards' : 'My scorecards']]
  if (canScore) tabs.push(['new', 'New scorecard'])
  tabs.push(['team', 'Team'])
  tabs.push(['trends', 'Analytics'])
  if (role === 'admin') tabs.push(['settings', 'Settings', true])  // opens from the gear in the top bar
  const cur = sub === 'card' ? 'card' : sub === 'emp' ? 'emp' : tabs.find((t) => t[0] === sub) ? sub : 'list'
  return (
    <>
      <nav className="tabs">
        {tabs.filter((t) => !t[2]).map(([k, l]) => <a key={k} href={'#eval/' + k} className={k === cur || (cur === 'card' && k === 'list') || (cur === 'emp' && k === 'team') ? 'on' : ''}>{l}</a>)}
        <HelpTab />
        {role === 'admin' && <a href="#eval/settings" className={'tabgear' + (cur === 'settings' ? ' on' : '')} aria-label="Evaluations settings" title="Settings"><Icon name="settings" size={20} /> <span>Settings</span></a>}
      </nav>
      {gslot && createPortal(<Greeting me={me} roles={[role ? { admin: 'Admin', evaluator: 'Evaluator', viewer: 'Viewer' }[role] : `Store Manager · ${myStore}`]} />, gslot)}
      {!readAll && <div className="viewbar"><Icon name="eye" /> You see your store's scorecards and your team. You can mark scorecards as read, comment on them, and review your employees.</div>}
      <main>
        {cur === 'list' && <List {...ctx} />}
        {cur === 'new' && <NewCard {...ctx} />}
        {cur === 'card' && <Card {...ctx} id={Number(id)} />}
        {cur === 'trends' && <Trends {...ctx} />}
        {cur === 'team' && <TeamList {...ctx} />}
        {cur === 'emp' && <Employee {...ctx} store={id} guid={route[2]} />}
        {cur === 'settings' && <Settings {...ctx} />}
      </main>
    </>
  )
}

/* ── Scorecards Resume: like the spice Orders Resume, for the scorecards in the filters ── */
function ScoreResume({ rows, storeName, label }) {
  const [open, setOpen] = useState(false)
  const sub = rows.filter((r) => r.status === 'submitted'), dr = rows.length - sub.length
  const ps = sub.map(pctOf).filter((x) => x != null)
  const avg = ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : null
  const unread = sub.filter((r) => !r.ack_at).length
  const per = {}; rows.forEach((r) => { (per[r.store_code] ||= []).push(r) })   // rows come newest first
  const stores = Object.keys(per).sort()
  return (
    <div className={'oresume' + (open ? ' open' : '')}>
      <button className="oresumehead" onClick={() => setOpen(!open)} aria-expanded={open} title={open ? 'Hide' : 'Show'}>
        <span className="oresumetitle">Scorecards Summary</span>
        <span className="oresumesub"><b>{rows.length}</b> {label ? label + ' ' : ''}{rows.length === 1 ? 'scorecard' : 'scorecards'}
          {sub.length > 0 && dr > 0 ? <> · {sub.length} submitted · {dr} {dr === 1 ? 'draft' : 'drafts'}</> : ''}
          {avg != null ? <> · average <b>{pctTxt(avg, 0)}</b></> : ''}{unread ? <> · <b>{unread}</b> not read by the store</> : ''}</span>
        <span className="oresumetoggle">{open ? 'Hide' : 'Show'}
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></span>
      </button>
      {open && !stores.length && <div className="oresumeitems"><span className="muted small">Nothing to show with these filters.</span></div>}
      {open && stores.length > 0 && <div className="oresumeitems">{stores.map((c) => { const list = per[c], last = list.find((r) => r.status === 'submitted'); return (
        <div key={c} className="oresumeitem" title={`${c} · ${storeName(c)}`}><span>{c}</span><b>{list.length}</b>{last && <span className="muted">· last {pctTxt(pctOf(last), 0)}</span>}</div>) })}</div>}
    </div>
  )
}

/* ── List ─────────────────────────────────────────── */
function List({ ref_, readAll, canScore, me, isAdmin }) {
  const [rows, setRows] = useState(null)
  const [store, setStore] = useState('all')
  const [status, setStatus] = useState('submitted')
  const [q, setQ] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState(() => { try { const m = sessionStorage.getItem('evalMsg'); sessionStorage.removeItem('evalMsg'); return m } catch { return null } })
  const load = async () => {
    try { setRows(check(await sb.from('evaluations').select('*').order('period_start', { ascending: false, nullsFirst: false }).order('eval_date', { ascending: false }).order('id', { ascending: false }))) }
    catch (e) { setErr(e.message) }
  }
  async function delDraft(r) {
    if (!await ask.confirm(`Delete the draft for ${r.store_code} from ${dmy(r.eval_date)}? This can’t be undone.`)) return
    try {
      const { data: files } = await sb.storage.from(BUCKET).list(String(r.id), { limit: 1000 })
      if (files?.length) await removePhotos(files.map((f) => r.id + '/' + f.name))
      check(await sb.from('evaluations').delete().eq('id', r.id))
      setMsg('Draft deleted.'); load() } catch (e) { ask.alert(e.message) }
  }
  useEffect(() => { load() }, [])
  if (err) return <p className="error">{err}</p>
  if (!rows) return <p className="muted">Loading…</p>
  const storeName = (c) => ref_.stores.find((s) => s.code === c)?.name || c
  const shown = rows.filter((r) => (store === 'all' || r.store_code === store) && (status === 'all' || r.status === status)
    && (!from || (r.eval_date || '') >= from) && (!to || (r.eval_date || '') <= to)
    && (!q || `${r.store_code} ${storeName(r.store_code)} ${r.manager_name} ${r.evaluator_name} ${r.evaluator_email} ${dmy(r.eval_date)} ${periodLabel(r.period_start, r.period_end)}`.toLowerCase().includes(q.toLowerCase())))
  const draftList = rows.filter((r) => r.status === 'draft' && (isAdmin || r.evaluator_email === me.email))
  const drafts = draftList.length
  return (
    <section>
      <div className="row"><h2>{readAll ? 'Scorecards' : 'My scorecards'}</h2>
        {canScore && <a className="btn primary" href="#eval/new">+ New scorecard</a>}</div>
      <Filters show={status} setShow={setStatus} from={from} setFrom={setFrom} to={to} setTo={setTo} onRefresh={load}
        sets={canScore ? [['submitted', 'Submitted'], ['draft', `Drafts (${drafts})`], ['all', 'All']] : []}
        active={store !== 'all' ? 1 : 0} onClear={() => setStore('all')}>
        {readAll && <label>Store<select value={store} onChange={(e) => setStore(e.target.value)}><option value="all">All stores</option>
          {ref_.stores.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></label>}
      </Filters>
      <div className="row listtools"><SearchBox value={q} onChange={setQ} placeholder="Search store, manager, evaluator, month" /></div>
      {msg && <p className="ok">{msg}</p>}
      <ScoreResume rows={shown} storeName={storeName} label={status === 'submitted' ? 'submitted' : status === 'draft' ? 'draft' : ''} />
      {canScore && draftList.length > 0 && <>
        <h3 className="drafttitle">Open drafts ({draftList.length})</h3>
        <div className="draftgrid">{draftList.map((r) => (
          <article key={r.id} className="orow draftitem">
            <div className="orowtop"><div><b>{r.store_code}</b> · {storeName(r.store_code)} <span className="pill prepared">Draft</span></div></div>
            <div className="orowwho"><div className="muted small">{periodLabel(r.period_start, r.period_end)} · visit {dmy(r.eval_date)} · Manager: {r.manager_name || '—'}{r.evaluator_email !== me.email ? ' · By ' + (r.evaluator_name || r.evaluator_email) : ''}</div></div>
            <div className="orowact"><a className="btn small" href={'#eval/card/' + r.id}>Continue</a>
              <button className="small" onClick={() => delDraft(r)} aria-label={'Delete draft for ' + r.store_code}>Delete</button></div>
          </article>))}</div>
      </>}
      {!shown.length && <p className="muted">No scorecards yet.</p>}
      <div className="evallist">
        {shown.map((r) => {
          const b = totalBand(pctOf(r))
          return (
            <a key={r.id} href={'#eval/card/' + r.id} className="evalrow">
              <div className={'evalscore ' + b.cls}>{r.status === 'draft' ? <span className="small">Draft</span> : pctTxt(pctOf(r), 0)}</div>
              <div className="evalmain">
                <b>{r.store_code} · {storeName(r.store_code)}</b>
                <span className="small"><b>{periodLabel(r.period_start, r.period_end)}</b></span>
                <span className="muted small">Visit {dmy(r.eval_date)} · Manager: {r.manager_name || '—'} · By {r.evaluator_name || r.evaluator_email}</span>
              </div>
              <div className="evalside">
                {r.status === 'submitted' && <Band b={b} />}
                {r.status === 'submitted' && <span className="small muted">{r.ack_at ? 'Read by store' : 'Not read yet'}</span>}
                {r.status === 'draft' && r.evaluator_email === me.email && <span className="small muted">Your draft</span>}
              </div>
            </a>
          )
        })}
      </div>
    </section>
  )
}

/* ── New scorecard ─────────────────────────────────── */
function NewCard({ ref_ }) {
  const [f, setF] = useState({ store: '', date: today(), manager: '', from: '', to: '' })
  const [hint, setHint] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {   // suggest the manager and the period from the store's last scorecard
    if (!f.store) { setHint(null); return }
    ;(async () => {
      const { data: m } = await sb.from('evaluations').select('manager_name').eq('store_code', f.store).not('manager_name', 'is', null).order('eval_date', { ascending: false }).limit(1)
      const { data: p } = await sb.from('evaluations').select('period_end').eq('store_code', f.store).not('period_end', 'is', null).order('period_end', { ascending: false }).limit(1)
      const sug = suggestPeriod(p?.[0]?.period_end)
      setHint(sug)
      setF((x) => ({ ...x, manager: x.manager || ref_.stores.find((st) => st.code === f.store)?.manager_name || m?.[0]?.manager_name || '', from: sug.from, to: sug.to }))
    })()
  }, [f.store])
  async function start() {
    try {
      if (!f.store) throw new Error('Choose the store.')
      if (!f.from || !f.to) throw new Error('Choose the evaluation period.')
      if (f.to > today()) throw new Error('The period can’t end after today: a month is evaluated once it is over.')
      const { data: dup } = await sb.from('evaluations').select('id').eq('store_code', f.store).lte('period_start', f.to).gte('period_end', f.from).limit(1)
      if (dup?.length && !await ask.confirm(`${f.store} already has a scorecard for ${periodLabel(f.from, f.to)} (or part of it). Start another one anyway?`)) return
      const id = check(await sb.rpc('start_evaluation', { p_store: f.store, p_date: f.date || null, p_manager: f.manager, p_from: f.from, p_to: f.to }))
      location.hash = '#eval/card/' + id
    } catch (e) { setErr(e.message) }
  }
  return (
    <section className="narrow">
      <h2>New scorecard</h2>
      <div className="plcard detailscard">
      <div className="plcardhead"><div><h3>Scorecard details</h3><span className="muted small">Store, period, visit and manager</span></div></div>
      <div className="detailsbody">
        <label>Store<select value={f.store} onChange={(e) => setF({ ...f, store: e.target.value, manager: '', from: '', to: '' })}><option value="">Choose…</option>
          {ref_.stores.filter((s) => s.active !== false).map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></label>
        {f.store && <>
          <PeriodPicker key={f.store + (hint ? 1 : 0)} from={f.from} to={f.to} onChange={(a, b) => setF({ ...f, from: a, to: b })} />
          {hint?.note && <p className={'small ' + (hint.upToDate || hint.warn ? 'notice' : 'muted')}>{hint.note}</p>}
        </>}
        <div className="detailgrid">
          <label>Visit date<input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
          <label>Store manager in charge<input value={f.manager} onChange={(e) => setF({ ...f, manager: e.target.value })} placeholder="Name of the manager being evaluated" /></label>
        </div>
      </div>
      <div className="plcardfoot"><span className="muted small">Saved as a draft while you walk the store. The store sees it only after you submit it.</span>
        <button className="primary" onClick={start} disabled={!(f.store && f.from && f.to && f.date && f.manager.trim())}>Start scorecard</button></div>
      </div>
      {err && <p className="error">{err}</p>}
    </section>
  )
}

// where a Labor % or ticket time came from, and how complete the Toast data is
function ToastNote({ l, tt, editable, kind, onUse }) {
  const s = l.source
  const money = (v) => v == null ? '—' : '$' + Math.round(Number(v)).toLocaleString('en-US')
  if (s?.auto) {
    const part = s.days < s.of
    return <p className={'small ' + (part ? 'notice' : 'muted')}>From Toast · {kind === 'labor' ? `labor ${money(s.labor_cost)} ÷ net sales ${money(s.net_sales)}` : `${s.orders} orders${s.dt_orders ? ` · ${s.dt_orders} drive-thru` : ' · no drive-thru orders'}`} · {s.days} of {s.of} days loaded{part ? ' — the rest of the month is still being brought from Toast; it updates when you open the scorecard again' : ''}</p>
  }
  if (!editable || !tt) return null
  const has = kind === 'labor' ? tt.labor_pct != null : tt.pct_within != null
  if (!has) return <p className="small muted">No Toast data for this period yet.</p>
  return <p className="small muted">Toast says {kind === 'labor' ? `${Number(tt.labor_pct)}%` : `${tt.pct_within}% within goal${tt.dt_pct_within != null ? ` · drive-thru ${tt.dt_pct_within}%` : ''}`} · <button className="link small" onClick={onUse}>Use Toast's number</button></p>
}

// where the Food Cost % came from (Finances), and how complete the month is
function FinNote({ l, f, editable, onUse }) {
  const money = (v) => v == null ? '—' : '$' + Math.round(Number(v)).toLocaleString('en-US')
  const s = l.source
  if (s?.auto && s.fin) {
    const part = s.days < s.of
    return <p className={'small ' + (part ? 'notice' : 'muted')}>From Finances · food cost {money(s.food_cost)} ÷ net sales {money(s.net_sales)} (after the delivery apps’ commission){part ? ` · ${s.days} of ${s.of} days of sales loaded so far` : ''}</p>
  }
  if (!editable || !f) return null
  if (f.food_pct == null) return <p className="small muted">No purchases in Finances for this month yet.</p>
  return <p className="small muted">Finances says {Number(f.food_pct)}% · <button className="link small" onClick={onUse}>Use Finances’ number</button></p>
}

/* ── One scorecard: edit (draft) or read (submitted) ─────────── */
function Card({ id, ref_, me, isAdmin, myStore, canScore }) {
  const [e, setE] = useState(null)
  const [scores, setScores] = useState([])
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState('')
  const [ack, setAck] = useState('')
  const load = async () => {
    try {
      const ev = check(await sb.from('evaluations').select('*').eq('id', id).maybeSingle())
      if (!ev) throw new Error('Scorecard not found, or you can’t see it.')
      setE(ev); setAck(ev.manager_comment || '')
      setScores(check(await sb.from('evaluation_scores').select('*').eq('evaluation_id', id).order('sort')))
    } catch (x) { setErr(x.message) }
  }
  useEffect(() => { load() }, [id])
  // the period's Labor % and ticket times from Toast; filled in while the aspect is empty or still holds Toast's number for another period
  const [toast, setToast] = useState(null)
  const isLabor = (l) => l.kind === 'metric' && /labor/i.test(l.aspect_name)
  const fromToast = (l, tt) => isLabor(l)
    ? (tt.labor_pct == null ? null : { actual: Number(tt.labor_pct), source: { auto: true, from: tt.from, to: tt.to, days: tt.days_loaded, of: tt.days, net_sales: tt.net_sales, labor_cost: tt.labor_cost } })
    : l.kind === 'speed' ? (tt.avg_sec == null ? null : { actual: Number(tt.avg_sec), actual2: tt.dt_avg_sec == null ? null : Number(tt.dt_avg_sec),
        actual_pct: tt.pct_within == null ? null : Number(tt.pct_within), actual_pct2: tt.dt_pct_within == null ? null : Number(tt.dt_pct_within),
        actual3: tt.di_avg_sec == null ? null : Number(tt.di_avg_sec), actual_pct3: tt.di_pct_within == null ? null : Number(tt.di_pct_within),
        source: { auto: true, from: tt.from, to: tt.to, days: tt.ticket_days, of: tt.days, orders: tt.orders, dt_orders: tt.dt_orders, di_orders: tt.di_orders ?? null, di_avg: tt.di_avg_sec ?? null } }) : null
  useEffect(() => {
    if (!e?.period_start || !e?.period_end || e.status !== 'draft' || !scores.length) return
    let gone = false
    ;(async () => {
      const sp = scores.find((x) => x.kind === 'speed')
      const { data, error } = await sb.rpc('eval_toast_period3', { p_store: e.store_code, p_from: e.period_start, p_to: e.period_end, p_goal: Math.round(Number(sp?.target) || 480), p_goal2: Math.round(Number(sp?.target2) || 420), p_goal3: Math.round(Number(sp?.target3) || Number(sp?.target) || 480) })
      if (gone || error || !data) return
      const tt = { ...data, from: e.period_start, to: e.period_end }
      setToast(tt)
      if (!(e.evaluator_email === me.email || isAdmin)) return
      for (const l of scores) {
        // empty, or still holding Toast's number (then follow Toast as more days come in); a number typed by hand stays
        if (!(l.actual == null || l.actual === '' || l.source?.auto)) continue
        const v = fromToast(l, tt)
        if (v && JSON.stringify([v.actual, v.actual2 ?? null, v.actual_pct ?? null, v.actual_pct2 ?? null, v.actual3 ?? null, v.actual_pct3 ?? null, v.source]) !== JSON.stringify([num(l.actual), num(l.actual2) ?? null, num(l.actual_pct) ?? null, num(l.actual_pct2) ?? null, num(l.actual3) ?? null, num(l.actual_pct3) ?? null, l.source])) await saveLine(l, v)
      }
    })()
    return () => { gone = true }
  }, [e?.period_start, e?.period_end, e?.status, scores.length])
  // Food Cost % from Finances for the line's P&L month (same math as the Finances P&L); typed numbers stay
  const isFood = (l) => l.kind === 'metric' && !/labor/i.test(l.aspect_name)
  const [fin, setFin] = useState(null)
  const foodLine = scores.find(isFood)
  const foodMonth = foodLine?.period || e?.period_start?.slice(0, 7)
  useEffect(() => {
    if (!e || !foodLine || !foodMonth) return
    let gone = false
    ;(async () => {
      const [y, m] = foodMonth.split('-').map(Number), last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
      const { data, error } = await sb.rpc('eval_food_cost', { p_store: e.store_code, p_from: foodMonth + '-01', p_to: last })
      if (gone || error || !data) return
      const f = { ...data, from: foodMonth + '-01', to: last }
      setFin(f)
      if (e.status !== 'draft' || !(e.evaluator_email === me.email || isAdmin) || f.food_pct == null) return
      if (!(foodLine.actual == null || foodLine.actual === '' || foodLine.source?.auto)) return
      const src = { auto: true, fin: true, from: f.from, to: f.to, days: f.days_loaded, of: f.days, net_sales: f.net_sales, food_cost: f.food_cost }
      if (num(foodLine.actual) !== Number(f.food_pct) || JSON.stringify(foodLine.source) !== JSON.stringify(src)) await saveLine(foodLine, { actual: Number(f.food_pct), period: foodLine.period || foodMonth, source: src })
    })()
    return () => { gone = true }
  }, [e?.status, foodMonth, scores.length])
  // leaving an open draft: ask whether to keep it for later, delete it, or stay
  const leaving = useRef(false), guard = useRef(false), removeRef = useRef(null)
  useEffect(() => {
    const onClick = async (ev) => {
      const a = ev.target.closest?.('a[href^="#"]')
      if (!a || !guard.current || leaving.current) return
      const to = a.getAttribute('href')
      if (to === location.hash || to === '#eval/card/' + id) return
      ev.preventDefault()
      const c = await ask.choose('Leave this scorecard?\nIt isn’t submitted yet. Your progress is saved, so you can finish it later from Scorecards → Open drafts.', [
        { label: 'Save for later', value: 'save', cls: 'primary' },
        { label: 'Delete draft', value: 'delete', cls: 'danger' },
        { label: 'Stay here', value: null },
      ])
      if (c === 'save') saveDraft(to)
      if (c === 'delete' && await ask.confirm('Delete this draft? This can’t be undone.')) removeRef.current?.(to)
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [id])
  if (err) return <p className="error">{err}</p>
  if (!e) return <p className="muted">Loading…</p>
  const editable = e.status === 'draft' && (e.evaluator_email === me.email || isAdmin)
  guard.current = editable
  const storeName = ref_.stores.find((s) => s.code === e.store_code)?.name || ''
  const p = partial(scores)
  const total = e.status === 'submitted' ? pctOf(e) : p.done === p.of ? p.pct : null

  // save one aspect: its inputs plus the score they give
  async function saveLine(l, patch, local = false) {
    const next = { ...l, ...patch }
    setScores((all) => all.map((x) => (x.aspect_name === l.aspect_name ? next : x)))
    if (local) return
    setSaving('Saving…')
    try {
      const { deviations, comment_photos, actual, actual2, actual3, actual_pct, actual_pct2, actual_pct3, period, comment, checked, source } = next
      check(await sb.from('evaluation_scores').update({ deviations, comment_photos: comment_photos || [], actual: num(actual), actual2: num(actual2), actual3: num(actual3), actual_pct: num(actual_pct), actual_pct2: num(actual_pct2), actual_pct3: num(actual_pct3), period: period || null, comment: comment || null, checked: !!checked, source: source || null, score: lineScore(next) })
        .eq('evaluation_id', id).eq('aspect_name', l.aspect_name))
      setSaving('Saved')
    } catch (x) { setSaving(''); ask.alert(x.message) }
  }
  async function setHead(patch) {
    setE({ ...e, ...patch }); setSaving('Saving…')
    try { check(await sb.from('evaluations').update(patch).eq('id', id)); setSaving('Saved') } catch (x) { setSaving(''); ask.alert(x.message) }
  }
  // change the period; Food Cost / Labor P&L month follows it unless it was set to another month by hand
  async function setPeriod(a, b) {
    if (b && b > today()) return ask.alert('The period can’t end after today: a month is evaluated once it is over.')
    const oldYm = e.period_start?.slice(0, 7)
    await setHead({ period_start: a || null, period_end: b || null })
    if (a) for (const l of scores.filter((x) => x.kind === 'metric' && (!x.period || x.period === oldYm))) await saveLine(l, { period: a.slice(0, 7) })
  }
  async function submit() {
    if (!e.period_start || !e.period_end) return ask.alert('Choose the evaluation period first.')
    if (p.done < p.of) return ask.alert('Still to review:\n' + scores.filter((x) => lineScore(x) == null).map((x) => '• ' + x.aspect_name + (x.kind === 'metric' ? ' (type the actual %)' : x.kind === 'speed' ? ' (type the % of orders within the goal time)' : ' (add deviations or mark No deviations)')).join('\n'))
    if (scores.some((x) => (x.deviations || []).some((d) => !d.note?.trim()))) return ask.alert('Describe every deviation (or remove the empty ones) before submitting.')
    if (!await ask.confirm(`Submit this scorecard with a total of ${p.pct.toFixed(1)}%? After this the store can see it, and only an admin can reopen it.`)) return
    try { check(await sb.rpc('submit_evaluation', { p_id: id })); load() } catch (x) { ask.alert(x.message) }
  }
  // everything saves as you type; this makes sure the last field is stored, then goes back to the list
  async function flush() { document.activeElement?.blur?.(); await new Promise((r) => setTimeout(r, 600)) }
  async function saveDraft(to = '#eval/list') {
    await flush(); leaving.current = true
    try { sessionStorage.setItem('evalMsg', 'Draft saved. You can finish it later from Scorecards → Open drafts.') } catch {}
    location.hash = to
  }
  async function reopen() { if (await ask.confirm('Reopen this scorecard? It goes back to draft and the store stops seeing it. The current version is kept in its history.')) { try { check(await sb.rpc('reopen_evaluation', { p_id: id })); load() } catch (x) { ask.alert(x.message) } } }
  removeRef.current = async (to) => { try {
    const { data: files } = await sb.storage.from(BUCKET).list(String(id), { limit: 1000 })
    if (files?.length) await removePhotos(files.map((f) => id + '/' + f.name))
    check(await sb.from('evaluations').delete().eq('id', id))
    leaving.current = true; location.hash = to } catch (x) { ask.alert(x.message) } }
  async function del() { if (await ask.confirm('Delete this scorecard? This can’t be undone.')) { try {
    const { data: files } = await sb.storage.from(BUCKET).list(String(id), { limit: 1000 })
    if (files?.length) await removePhotos(files.map((f) => id + '/' + f.name))
    check(await sb.from('evaluations').delete().eq('id', id))
    leaving.current = true; location.hash = '#eval/list' } catch (x) { ask.alert(x.message) } } }
  async function acknowledge() { try { check(await sb.rpc('acknowledge_evaluation', { p_id: id, p_comment: ack })); load() } catch (x) { ask.alert(x.message) } }

  return (
    <section className="narrow">
      <a href="#eval/list" className="backlink"><Icon name="left" size={14} /> All scorecards</a>
      <div className="row cardhead">
        <div>
          <h2>{e.store_code} · {storeName}</h2>
          <div className="muted small">{dmy(e.eval_date)} · By {e.evaluator_name || e.evaluator_email}{e.status === 'draft' ? ' · Draft' : ''}</div>
        </div>
        <div className={'bigtotal ' + totalBand(total).cls}><div>{total == null ? '—' : total.toFixed(1)}<span>%</span></div><Band b={totalBand(total)} /></div>
      </div>
      <div className="plcard detailscard">
        <div className="plcardhead"><div><h3>Scorecard details</h3><span className="muted small">{editable ? 'Changes are saved automatically' : 'Store, period, visit and manager'}</span></div></div>
        <div className="detailsbody">
          {editable ? <>
            <PeriodPicker from={e.period_start} to={e.period_end} onChange={setPeriod} />
            <div className="detailgrid">
              <label>Visit date<input type="date" value={e.eval_date} onChange={(x) => setHead({ eval_date: x.target.value })} /></label>
              <label>Store manager in charge<input value={e.manager_name || ''} onChange={(x) => setE({ ...e, manager_name: x.target.value })} onBlur={(x) => setHead({ manager_name: x.target.value || null })} /></label>
            </div>
          </> : <dl className="detaillist">
            <div><dt>Period evaluated</dt><dd>{periodLabel(e.period_start, e.period_end)}</dd></div>
            <div><dt>Visit date</dt><dd>{dmy(e.eval_date)}</dd></div>
            <div><dt>Store manager</dt><dd>{e.manager_name || '—'}</dd></div>
            <div><dt>Evaluator</dt><dd>{e.evaluator_name || e.evaluator_email}</dd></div>
          </dl>}
        </div>
      </div>

      {editable && <div className={'progress ' + (p.done === p.of ? 'complete' : '')}>
        <div className="progtop"><b>{p.done} of {p.of} aspects reviewed</b>
          <span className="small">{p.done === p.of ? <span className="ok">Ready to submit</span> : saving === 'Saving…' ? 'Saving…' : 'Draft · saved automatically'}</span></div>
        <div className="progbar"><i style={{ width: (p.of ? (p.done / p.of) * 100 : 0) + '%' }} /></div>
        {p.done < p.of && <div className="small missing"><span className="muted">To review:</span>{scores.filter((x) => lineScore(x) == null).map((x) => <button key={x.aspect_name} className="link small" onClick={() => document.getElementById('asp-' + x.sort)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>{x.aspect_name}</button>)}</div>}
      </div>}
      <div className="aspects">
        {scores.map((l) => {
          const sc = e.status === 'submitted' && l.score != null ? Number(l.score) : lineScore(l)
          const b = scoreBand(sc)
          const devs = l.deviations || []
          const pts = Number(l.pts_per_unit ?? 1)
          return (
            <div key={l.aspect_name} id={'asp-' + l.sort} className={'aspect' + (editable ? (sc == null ? ' todo' : devs.length ? ' hasdev' : ' done') : '')}>
              <div className="aspecthead">
                <div><b>{l.aspect_name}</b> <span className="tag weight">{Number(l.weight)}% weight</span>
</div>
                <div className={'aspectscore ' + b.cls}><div>{sc == null ? '—' : +sc.toFixed(1)}<span className="small muted">/10</span></div><Band b={b} /></div>
              </div>
              {l.description && <p className="criteria">{l.description}</p>}
              {l.kind === 'metric' ? <>
                <p className="small muted rule">Target {Number(l.target)}% · loses {pts} point{pts === 1 ? '' : 's'} per 1% over</p>
                {editable ? (
                  <div className="inline">
                    <label>Actual %<input className={'num' + (l.actual == null || l.actual === '' ? ' needs' : '')} type="number" inputMode="decimal" step="0.1" min="0" max="100" value={l.actual ?? ''}
                      onChange={(x) => saveLine(l, { actual: x.target.value, source: null }, true)} onBlur={(x) => saveLine(l, { actual: x.target.value, source: null })} /></label>
                    <label>P&amp;L month<input type="month" value={l.period || ''} onChange={(x) => saveLine(l, { period: x.target.value })} /></label>
                  </div>
                ) : <p className="metricline"><b>{l.actual != null ? Number(l.actual) + '%' : '—'}</b> vs target {Number(l.target)}%{l.period ? <span className="muted small"> · P&amp;L {D(l.period + '-01').toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}</span> : null}
                  {l.actual != null && Number(l.actual) > Number(l.target) && <span className="down small"> · {(Number(l.actual) - Number(l.target)).toFixed(1)}% over</span>}</p>}
                {isLabor(l) && <ToastNote l={l} tt={toast} editable={editable} kind="labor" onUse={() => { const v = toast && fromToast(l, toast); if (v) saveLine(l, v) }} />}
                {isFood(l) && <FinNote l={l} f={fin} editable={editable} onUse={() => fin?.food_pct != null && saveLine(l, { actual: Number(fin.food_pct), source: { auto: true, fin: true, from: fin.from, to: fin.to, days: fin.days_loaded, of: fin.days, net_sales: fin.net_sales, food_cost: fin.food_cost } })} />}
                {!isLabor(l) && l.actual != null && l.actual !== '' && Number(l.target) - Number(l.actual) > 3 && <p className="notice small">More than 3% under target: check portions.</p>}
              </> : l.kind === 'speed' ? <>
                <p className="small muted rule">Goal: {Number(l.target_pct)}% of all orders within {mmss(l.target)}{l.target2 != null ? ` · ${Number(l.target_pct2)}% of drive-thru orders within ${mmss(l.target2)}` : ''}{l.target3 != null ? ` · ${Number(l.target_pct3)}% of dine-in orders within ${mmss(l.target3)}` : ''} · loses {pts} point{pts === 1 ? '' : 's'} per 1% under · {l.target3 != null ? `weighted ${Number(l.w1 ?? 1)}% · ${Number(l.w2 ?? 1)}% · ${Number(l.w3 ?? 1)}%` : 'the two are averaged'}</p>
                {editable ? (
                  <div className="inline">
                    <label>All orders · % within {mmss(l.target)}<input className={'num sm' + (l.actual_pct == null || l.actual_pct === '' ? ' needs' : '')} type="number" min="0" max="100" step="0.1" value={l.actual_pct ?? ''}
                      onChange={(x) => saveLine(l, { actual_pct: x.target.value, source: null }, true)} onBlur={(x) => saveLine(l, { actual_pct: x.target.value, source: null })} /></label>
                    <label>Drive-thru · % within {mmss(l.target2)}<input className="num sm" type="number" min="0" max="100" step="0.1" value={l.actual_pct2 ?? ''}
                      onChange={(x) => saveLine(l, { actual_pct2: x.target.value, source: null }, true)} onBlur={(x) => saveLine(l, { actual_pct2: x.target.value, source: null })} /></label>
                    {l.target3 != null && <label>Dine-in · % within {mmss(l.target3)}<input className="num sm" type="number" min="0" max="100" step="0.1" value={l.actual_pct3 ?? ''}
                      onChange={(x) => saveLine(l, { actual_pct3: x.target.value, source: null }, true)} onBlur={(x) => saveLine(l, { actual_pct3: x.target.value, source: null })} /></label>}
                  </div>
                ) : <p className="metricline"><b>{l.actual_pct ?? '—'}%</b> of all orders within {mmss(l.target)} (goal {Number(l.target_pct)}%){l.actual_pct2 != null && <> · <b>{l.actual_pct2}%</b> of drive-thru within {mmss(l.target2)} (goal {Number(l.target_pct2)}%)</>}{l.actual_pct3 != null && <> · <b>{l.actual_pct3}%</b> of dine-in within {mmss(l.target3)} (goal {Number(l.target_pct3)}%)</>}</p>}
                {(l.actual != null || l.actual2 != null) && <p className="small muted">Average ticket time: {mmss(l.actual)} all orders{l.actual2 != null ? ` · ${mmss(l.actual2)} drive-thru` : ''}{l.actual3 != null ? ` · ${mmss(l.actual3)} dine-in` : l.source?.di_avg != null ? ` · ${mmss(l.source.di_avg)} dine-in` : ''}</p>}
                <ToastNote l={l} tt={toast} editable={editable} kind="speed" onUse={() => { const v = toast && fromToast(l, toast); if (v) saveLine(l, v) }} />
              </> : <>
                <p className="small muted rule">10 if reviewed with no deviations · loses {pts} point{pts === 1 ? '' : 's'} per deviation found</p>
                {devs.length > 0 && <ol className="devs">{devs.map((d, i) => (
                  <li key={i}>{editable ? <span className="devrow">
                    <input value={d.note || ''} placeholder="What was found" autoFocus={!d.note}
                      onChange={(x) => saveLine(l, { deviations: devs.map((y, j) => (j === i ? { ...y, note: x.target.value } : y)) }, true)}
                      onBlur={() => saveLine(l, {})} />
                    <button className="link small" aria-label="Remove deviation" onClick={async () => {
                      if ((d.photos || []).length && !await ask.confirm('Remove this deviation and its photos?')) return
                      removePhotos(d.photos); const rest = devs.filter((_, j) => j !== i); saveLine(l, { deviations: rest, checked: rest.length > 0 }) }}><Icon name="x" size={16} /></button>
                  </span> : d.note}
                  <Photos evalId={id} paths={d.photos || []} editable={editable}
                    onChange={(ph) => saveLine(l, { deviations: devs.map((y, j) => (j === i ? { ...y, photos: ph } : y)) })} /></li>))}</ol>}
                {!editable && !devs.length && <p className="small ok"><Icon name="done" size={14} /> No deviations found</p>}
                {editable && <div className="actions devactions">
                  {!devs.length && <button className={'small nodev' + (l.checked ? ' on' : '')} aria-pressed={!!l.checked} onClick={() => saveLine(l, { checked: !l.checked })}>
                    <Icon name={l.checked ? 'done' : 'check'} size={15} /> {l.checked ? 'No deviations — reviewed' : 'No deviations'}</button>}
                  <button className="small adddev" onClick={() => saveLine(l, { deviations: [...devs, { note: '' }], checked: true }, true)}>+ Add deviation</button>
                  {!devs.length && !l.checked && <span className="small muted">Not reviewed yet</span>}
                </div>}
              </>}
              <CommentBox l={l} evalId={id} editable={editable} saveLine={saveLine} />
            </div>
          )
        })}
      </div>

      {editable ? <>
        <label>Summary for the store (optional)<textarea rows="3" value={e.summary || ''} onChange={(x) => setE({ ...e, summary: x.target.value })} onBlur={(x) => setHead({ summary: x.target.value || null })} placeholder="Main wins and what to fix before the next visit" /></label>
        <div className="cardfoot">
          <div className="small muted">{saving === 'Saving…' ? 'Saving…' : 'Everything you type is saved automatically.'}</div>
          <div className="actions">
            <button className="link small dellink" onClick={del}>Delete</button>
            <button onClick={saveDraft}>Save for later</button>
            <button className={'primary' + (p.done < p.of ? ' notready' : '')} aria-disabled={p.done < p.of} onClick={submit}>Submit</button>
          </div>
        </div>
      </> : <>
        {e.summary && <div className="notice"><b>Summary:</b> {e.summary}</div>}
        {e.status === 'submitted' && <div className="ackbox">
          <h3>Store manager</h3>
          {e.ack_at ? <p className="small"><Icon name="done" size={14} /> Read by {e.ack_by} on {fmtDate(e.ack_at)}</p> : <p className="small muted">Not marked as read yet.</p>}
          {e.manager_comment && <p className="aspectnote">“{e.manager_comment}”</p>}
          {myStore === e.store_code && !canScore && <>
            <label>Your comment (optional)<textarea rows="2" value={ack} onChange={(x) => setAck(x.target.value)} placeholder="Anything you want management to know" /></label>
            <div className="actions"><button className="primary" onClick={acknowledge}>{e.ack_at ? 'Update comment' : 'Mark as read'}</button></div>
          </>}
        </div>}
        <div className="actions noprint">
          <button onClick={() => print()}>Print</button>
          {isAdmin && e.status === 'submitted' && <button onClick={reopen}>Reopen</button>}
          {isAdmin && <button className="danger" onClick={del}>Delete</button>}
        </div>
      </>}
      <History evalId={id} />
    </section>
  )
}

/* ── Trends ───────────────────────────────────────── */
const PALETTE = ['#e03131', '#1971c2', '#2f9e44', '#f08c00', '#7048e8', '#0c8599', '#c2255c', '#5c940d', '#495057', '#d9480f']
function Trends({ ref_, readAll, myStore }) {
  const [rows, setRows] = useState(null)
  const [scores, setScores] = useState([])
  const [months, setMonths] = useState(12)
  const [sel, setSel] = useState(null)        // chosen store codes (null = all)
  const [aspect, setAspect] = useState('')    // '' = total score
  const [manager, setManager] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => {
    ;(async () => {
      try {
        const ev = check(await sb.from('evaluations').select('*').eq('status', 'submitted').order('period_start').order('eval_date'))
        setRows(ev.map((r) => ({ ...r, pct: pctOf(r), ym: (r.period_start || r.eval_date).slice(0, 7) })))
        if (ev.length) setScores(check(await sb.from('evaluation_scores').select('evaluation_id, aspect_name, sort, score, weight, deviations').in('evaluation_id', ev.map((x) => x.id))))
      } catch (e) { setErr(e.message) }
    })()
  }, [])
  if (err) return <p className="error">{err}</p>
  if (!rows) return <p className="muted">Loading…</p>
  if (!rows.length) return <section className="analytics"><h2>Analytics</h2><p className="muted">No submitted scorecards yet.</p></section>

  const name = (c) => ref_.stores.find((s) => s.code === c)?.name || c
  const color = (c) => PALETTE[Math.max(0, ref_.stores.findIndex((s) => s.code === c)) % PALETTE.length]
  const closed = lastClosedYm()
  const lastYm = [closed, ...rows.map((r) => r.ym)].sort().pop()
  let firstYm = months ? lastYm : rows[0].ym
  if (months) for (let i = 1; i < months; i++) firstYm = ymOf(addDays(firstYm + '-01', -1))
  const dataFirst = rows.map((r) => r.ym).sort()[0]
  const axisStart = dataFirst > firstYm ? dataFirst : firstYm   // the chart starts at the first month with data
  const axis = []; for (let m = axisStart; m <= lastYm; m = nextYm(m)) axis.push(m)

  const allStores = ref_.stores.filter((s) => rows.some((r) => r.store_code === s.code))
  const chosen = readAll ? (sel || allStores.map((s) => s.code)) : [myStore]
  const toggle = (c) => { const cur = new Set(chosen); cur.has(c) ? cur.delete(c) : cur.add(c); setSel([...cur]) }
  const aspects = [...new Map(scores.map((x) => [x.aspect_name, x.sort])).entries()].sort((x, y) => x[1] - y[1]).map((x) => x[0])
  const managersAll = [...new Set(rows.filter((r) => r.manager_name).map((r) => r.manager_name.trim()))].sort()
  const byEval = new Map(); scores.forEach((x) => { if (!byEval.has(x.evaluation_id)) byEval.set(x.evaluation_id, []); byEval.get(x.evaluation_id).push(x) })
  // value shown: total % or one aspect (score /10 → %)
  const val = (r) => { if (!aspect) return r.pct; const x = (byEval.get(r.id) || []).find((y) => y.aspect_name === aspect); return x?.score == null ? null : Number(x.score) * 10 }

  const inRange = rows.filter((r) => r.ym >= firstYm && r.ym <= lastYm && (!manager || (r.manager_name || '').trim() === manager))
  const ev = inRange.filter((r) => chosen.includes(r.store_code) && val(r) != null)
  const mean = (xs) => (xs.length ? xs.reduce((t, v) => t + v, 0) / xs.length : null)
  const monthVal = (list, m) => mean(list.filter((r) => r.ym === m).map(val).filter((v) => v != null))
  const stores = allStores.filter((s) => chosen.includes(s.code))
  const series = stores.map((s) => {
    const list = ev.filter((r) => r.store_code === s.code)
    return { key: s.code, label: s.code, title: s.name, color: color(s.code),
      pts: axis.map((m) => { const xs = list.filter((r) => r.ym === m); return xs.length ? { v: monthVal(list, m), id: xs[xs.length - 1].id, n: xs.length } : null }) }
  }).filter((x) => x.pts.some(Boolean))
  const network = readAll ? axis.map((m) => monthVal(inRange.filter((r) => val(r) != null), m)) : null

  // performance by store
  const perf = stores.map((s) => {
    const all = rows.filter((r) => r.store_code === s.code && val(r) != null)
    const list = ev.filter((r) => r.store_code === s.code)
    const last = all[all.length - 1], prev = all[all.length - 2]
    const asp = aspects.map((a) => {
      const xs = list.flatMap((r) => (byEval.get(r.id) || []).filter((y) => y.aspect_name === a && y.score != null).map((y) => Number(y.score)))
      return { a, v: mean(xs) }
    }).filter((x) => x.v != null).sort((x, y) => y.v - x.v)
    const done = new Set(rows.filter((r) => r.store_code === s.code).map((r) => r.ym))
    const startYm = all.length ? (all[0].ym > firstYm ? all[0].ym : firstYm) : null
    const missing = []; if (startYm) for (let m = startYm; m <= closed; m = nextYm(m)) if (!done.has(m)) missing.push(m)
    return { s, last, prev, avg: mean(list.map(val)), n: list.length, best: asp[0], worst: asp.length > 1 ? asp[asp.length - 1] : null,
      spark: axis.map((m) => monthVal(list, m)), missing }
  }).sort((x, y) => (y.last ? val(y.last) : -1) - (x.last ? val(x.last) : -1))

  // repeated deviations: aspect × store
  const devCount = (code, a) => ev.filter((r) => r.store_code === code).reduce((t, r) => t + (byEval.get(r.id) || []).filter((y) => y.aspect_name === a).reduce((u, y) => u + (y.deviations || []).length, 0), 0)
  const devRows = aspects.map((a) => ({ a, by: stores.map((s) => devCount(s.code, a)) })).map((x) => ({ ...x, total: x.by.reduce((t, v) => t + v, 0) })).filter((x) => x.total > 0).sort((x, y) => y.total - x.total)
  const avgAsp = (code, a) => mean(ev.filter((r) => r.store_code === code).flatMap((r) => (byEval.get(r.id) || []).filter((y) => y.aspect_name === a && y.score != null).map((y) => Number(y.score))))
  const managers = [...new Set(ev.filter((r) => r.manager_name).map((r) => r.manager_name.trim()))].map((m) => {
    const list = ev.filter((r) => (r.manager_name || '').trim() === m)
    return { m, n: list.length, avg: mean(list.map(val)), last: list[list.length - 1], stores: [...new Set(list.map((r) => r.store_code))] }
  }).sort((x, y) => y.avg - x.avg)
  const what = aspect || 'Total score'
  const avgAll = mean(ev.map(val))

  return (
    <section className="analytics">
      <h2>Analytics</h2>
      <div className="filters">
        <label>Period<select value={months} onChange={(e) => setMonths(Number(e.target.value))}><option value={3}>Last 3 months</option><option value={6}>Last 6 months</option><option value={12}>Last 12 months</option><option value={0}>All time</option></select></label>
        <label>Show<select value={aspect} onChange={(e) => setAspect(e.target.value)}><option value="">Total score</option>{aspects.map((a) => <option key={a} value={a}>{a}</option>)}</select></label>
        {readAll && managersAll.length > 0 && <label>Manager<select value={manager} onChange={(e) => setManager(e.target.value)}><option value="">All managers</option>{managersAll.map((m) => <option key={m}>{m}</option>)}</select></label>}
      </div>
      {readAll && <div className="storechips">
        <button className={'chip' + (chosen.length === allStores.length ? ' on' : '')} onClick={() => setSel(chosen.length === allStores.length ? [] : null)}>{chosen.length === allStores.length ? 'All stores' : 'Select all'}</button>
        {allStores.map((s) => <button key={s.code} className={'chip' + (chosen.includes(s.code) ? ' on' : '')} onClick={() => toggle(s.code)} title={s.name}>
          <i style={{ background: color(s.code) }} />{s.code}</button>)}
      </div>}
      {!ev.length ? <p className="muted">No submitted scorecards for this selection.</p> : <>
        <div className="kpis">
          <div className="kpi"><div className="muted small">Scorecards</div><div className="kv">{ev.length}</div></div>
          <div className="kpi"><div className="muted small">Average · {what}</div><div className="kv">{pctTxt(avgAll)}</div></div>
          <div className="kpi"><div className="muted small">At risk or critical (latest)</div><div className="kv">{perf.filter((x) => x.last && val(x.last) < 75).length}</div></div>
          <div className="kpi"><div className="muted small">Months not evaluated</div><div className="kv">{perf.reduce((t, x) => t + x.missing.length, 0)}</div></div>
        </div>
        <div className="chartcard">
          <h3>{what} by month evaluated</h3>
          <MonthLines axis={axis} series={series} network={network} />
        </div>
        <div className="chartcard">
          <h3>Store performance</h3>
          <div className="perfgrid">{perf.map((x) => {
            const lv = x.last ? val(x.last) : null, pv = x.prev ? val(x.prev) : null, d = lv != null && pv != null ? lv - pv : null, b = totalBand(lv)
            return (
              <div key={x.s.code} className={'perfcard ' + b.cls}>
                <div className="perfhead"><b><i className="dot" style={{ background: color(x.s.code) }} /> {x.s.code} · {x.s.name}</b></div>
                {x.last ? <>
                  <div className="perfmain">
                    <a href={'#eval/card/' + x.last.id} className="perfval">{pctTxt(lv)}</a>
                    <div><Band b={b} /><div className={'small ' + (d == null ? 'muted' : d >= 0 ? 'up' : 'down')}>{d == null ? 'First scorecard' : (d >= 0 ? '▲ ' : '▼ ') + Math.abs(d).toFixed(1) + ' pts vs previous'}</div></div>
                    <Spark values={x.spark} color={color(x.s.code)} />
                  </div>
                  <div className="small muted">Latest: {periodLabel(x.last.period_start, x.last.period_end)} · Avg in period {pctTxt(x.avg)} ({x.n})</div>
                  {!aspect && x.best && <div className="small"><span className="up">Best:</span> {x.best.a} {x.best.v.toFixed(1)}{x.worst && <> · <span className="down">Weakest:</span> {x.worst.a} {x.worst.v.toFixed(1)}</>}</div>}
                  <div className={'small ' + (x.missing.length ? 'pendingtxt' : 'ok')}>{x.missing.length ? 'Not evaluated: ' + x.missing.map(monthShort).join(', ') : 'Up to date'}</div>
                </> : <div className="small muted">No scorecards yet.</div>}
              </div>
            )
          })}</div>
        </div>
        {devRows.length > 0 && <div className="chartcard">
          <h3>Most repeated deviations</h3>
          <p className="muted small">Number of deviations found per aspect in the selected period. High numbers show problems that keep coming back.</p>
          <div className="scroll"><table className="grid heat">
            <thead><tr><th className="left">Aspect</th><th>Total</th>{stores.map((s) => <th key={s.code} title={s.name}>{s.code}</th>)}</tr></thead>
            <tbody>{devRows.map((r) => <tr key={r.a}><td className="left">{r.a}</td><td className="strong">{r.total}</td>
              {r.by.map((v, i) => <td key={stores[i].code} className={'heatcell ' + (v === 0 ? '' : v >= 5 ? 'b-bad' : v >= 3 ? 'b-warn' : 'b-none')}>{v || ''}</td>)}</tr>)}</tbody>
          </table></div>
        </div>}
        {!aspect && <div className="chartcard">
          <h3>Average score by aspect</h3>
          <p className="muted small">Lower scores show where each store needs the most work.</p>
          <div className="scroll"><table className="grid heat">
            <thead><tr><th className="left">Aspect</th>{stores.map((s) => <th key={s.code} title={s.name}>{s.code}</th>)}</tr></thead>
            <tbody>{aspects.map((a) => <tr key={a}><td className="left">{a}</td>{stores.map((s) => { const v = avgAsp(s.code, a); return <td key={s.code} className={'heatcell ' + scoreBand(v == null ? null : Math.round(v)).cls}>{v == null ? '' : v.toFixed(1)}</td> })}</tr>)}</tbody>
          </table></div>
        </div>}
        {managers.length > 0 && <div className="chartcard">
          <h3>By manager</h3>
          <div className="scroll"><table className="grid">
            <thead><tr><th className="left">Manager</th><th>Scorecards</th><th>Average</th><th>Latest</th><th className="left">Store(s)</th></tr></thead>
            <tbody>{managers.map((x) => <tr key={x.m}><td className="left">{x.m}</td><td>{x.n}</td><td className="strong">{pctTxt(x.avg)}</td><td>{pctTxt(val(x.last))}</td><td className="left">{x.stores.join(', ')}</td></tr>)}</tbody>
          </table></div>
        </div>}
      </>}
    </section>
  )
}

function Spark({ values, color }) {
  const pts = values.map((v, i) => (v == null ? null : [i, v])).filter(Boolean)
  if (pts.length < 2) return <span className="spark" />
  const W = 110, H = 36, n = Math.max(1, values.length - 1)
  const x = (i) => 3 + (i / n) * (W - 6), y = (v) => 3 + (1 - v / 100) * (H - 6)
  return <svg className="spark" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
    <polyline fill="none" stroke={color} strokeWidth="2" points={pts.map(([i, v]) => `${x(i)},${y(v)}`).join(' ')} />
    <circle cx={x(pts[pts.length - 1][0])} cy={y(pts[pts.length - 1][1])} r="3" fill={color} /></svg>
}

function MonthLines({ axis, series, network }) {
  const [tip, setTip] = useState(null)
  const W = 900, H = 260, L = 46, R = 14, T = 12, B = 30
  const n = Math.max(1, axis.length - 1)
  const x = (i) => (axis.length === 1 ? (L + W - R) / 2 : L + (i / n) * (W - L - R))
  const y = (v) => T + (1 - v / 100) * (H - T - B)
  const every = Math.ceil(axis.length / 12)
  const path = (vals) => vals.map((v, i) => (v == null ? null : `${x(i)},${y(v)}`)).filter(Boolean).join(' ')
  return (
    <div className="linechart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Score by month evaluated">
        {[0, 20, 40, 60, 75, 90, 100].map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className={v === 75 || v === 60 ? 'gl ref' : 'gl'} /><text x={L - 6} y={y(v) + 4} textAnchor="end" className="ax">{v}%</text></g>)}
        {axis.map((m, i) => i % every === 0 && <text key={m} x={x(i)} y={H - 8} textAnchor="middle" className="ax">{monthShort(m)}{m.endsWith('-01') || i === 0 ? ' ' + m.slice(2, 4) : ''}</text>)}
        {network && <polyline fill="none" stroke="#1d1d1b" strokeWidth="2" strokeDasharray="6 5" opacity=".55" points={path(network)} />}
        {series.map((s) => <g key={s.key}>
          <polyline fill="none" stroke={s.color} strokeWidth="2.5" points={path(s.pts.map((p) => p?.v ?? null))} />
          {s.pts.map((p, i) => p && <circle key={i} cx={x(i)} cy={y(p.v)} r="5" fill={s.color} stroke="#fff" strokeWidth="1.5" style={{ cursor: 'pointer' }}
            onMouseMove={(e) => setTip({ x: e.clientX, y: e.clientY, text: `${s.key} · ${monthName(axis[i])}: ${p.v.toFixed(1)}%${network?.[i] != null ? ` (all stores ${network[i].toFixed(1)}%)` : ''}` })}
            onMouseLeave={() => setTip(null)} onClick={() => { location.hash = '#eval/card/' + p.id }} />)}
        </g>)}
      </svg>
      <div className="legend">{series.map((s) => <span key={s.key} title={s.title}><i style={{ background: s.color }} />{s.label}</span>)}
        {network && <span><i className="dash" />All stores average</span>}</div>
      <p className="muted small">Each point is the month evaluated. Gray lines: 60% (below is Critical) and 75% (below is At risk). Tap a dot to open that scorecard.</p>
      {tip && <div className="tip" style={{ left: tip.x + 12, top: tip.y + 12 }}>{tip.text}</div>}
    </div>
  )
}

/* ── Settings (admin): aspects & weights, people & roles ───────── */
function Settings({ me }) {
  const [tab, setTab] = useState('aspects')
  return (
    <section>
      <div className="row"><h2 className="settingstitle"><Icon name="settings" size={24} /> Settings</h2>
        <div className="seg">{[['aspects', 'Aspects & weights'], ['team', 'Employees'], ['log', 'Change log']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div></div>
      {tab === 'aspects' ? <><ScoreLevels /><Aspects /></> : tab === 'team' ? <><JobsToEvaluate /><ReviewAspects /><StaffSettings /></> : <ChangeLog />}
    </section>
  )
}

function Aspects() {
  const [rows, setRows] = useState(null)
  const [m, setM] = useState(null)
  const load = async () => setRows(check(await sb.from('eval_aspects').select('*').order('sort')).map((r) => ({ ...r })))
  useEffect(() => { load() }, [])
  if (!rows) return <p className="muted">Loading…</p>
  const live = rows.filter((r) => !r._del && r.active)
  const sum = Math.round(live.reduce((t, r) => t + Number(r.weight || 0), 0) * 100) / 100
  const gap = Math.round((100 - sum) * 100) / 100
  const set = (i, k, v) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)))
  const move = (i, d) => { const j = i + d; if (j < 0 || j >= rows.length) return; const n = [...rows]; [n[i], n[j]] = [n[j], n[i]]; setRows(n) }
  async function save() {
    try {
      const keep = rows.filter((r) => !r._del)
      if (keep.some((r) => !r.name?.trim())) throw new Error('Every aspect needs a name.')
      const zero = keep.filter((r) => r.active && !(Number(r.weight) > 0))
      if (zero.length) throw new Error(`Give a weight to: ${zero.map((r) => r.name).join(', ')}.`)
      if (gap !== 0) throw new Error(gap > 0 ? `The weights add up to ${sum}%: ${gap}% is still missing.` : `The weights add up to ${sum}%: ${-gap}% too much.`)
      if (keep.some((r) => !(Number(r.pts_per_unit) > 0))) throw new Error('Points lost must be more than 0.')
      if (keep.some((r) => r.kind === 'metric' && !(Number(r.target) > 0))) throw new Error('Food Cost and Labor need a target.')
      if (keep.some((r) => r.kind === 'speed' && !(Number(r.target) > 0 && Number(r.target2) > 0))) throw new Error('Speed of Service needs both goal times (m:ss).')
      if (keep.some((r) => r.kind === 'speed' && ![r.target_pct, r.target_pct2, r.target_pct3].every((v) => Number(v) > 0 && Number(v) <= 100))) throw new Error('Speed of Service needs the three goal % (1–100).')
      if (keep.some((r) => r.kind === 'speed' && !(Number(r.target3) > 0))) throw new Error('Speed of Service needs the dine-in goal time (m:ss).')
      if (keep.some((r) => r.kind === 'speed' && [r.w1, r.w2, r.w3].reduce((t, v) => t + (Number(v) || 0), 0) !== 100)) throw new Error('The weights of all orders, drive-thru and dine-in must add up to 100%.')
      for (const r of rows.filter((r) => r._del && r.id && !r.locked)) check(await sb.from('eval_aspects').update({ active: false }).eq('id', r.id))
      const out = keep.map((r, i) => ({ ...(r.id ? { id: r.id } : {}), name: r.name.trim(), description: r.description || null, weight: Number(r.weight), sort: i + 1,
        active: r.locked ? true : !!r.active, kind: r.kind || 'deviations', pts_per_unit: Number(r.pts_per_unit), target: r.kind === 'metric' || r.kind === 'speed' ? Number(r.target) : null, target2: r.kind === 'speed' ? Number(r.target2) : null,
        target_pct: r.kind === 'speed' ? Number(r.target_pct) : null, target_pct2: r.kind === 'speed' ? Number(r.target_pct2) : null,
        target3: r.kind === 'speed' ? Number(r.target3) : null, target_pct3: r.kind === 'speed' ? Number(r.target_pct3) : null,
        w1: r.kind === 'speed' ? Number(r.w1) || 0 : null, w2: r.kind === 'speed' ? Number(r.w2) || 0 : null, w3: r.kind === 'speed' ? Number(r.w3) || 0 : null }))
      const upd = out.filter((r) => r.id), ins = out.filter((r) => !r.id)
      if (upd.length) check(await sb.from('eval_aspects').upsert(upd))
      if (ins.length) check(await sb.from('eval_aspects').insert(ins))
      setM({ ok: 'Saved. New scorecards use these aspects; scorecards already started keep theirs.' }); load()
    } catch (e) { setM({ err: e.message }) }
  }
  return (
    <>
      <p className="muted"><CardHelp title="Aspects & weights" items={[["Weight %", "How much the aspect counts in the total score. The active weights should add up to 100%."], ["Speed of Service: % of orders within", "The goal: this % of orders (all, and drive-thru) should be out within that time."], ["Points lost per 1% under the goal", "For every 1% of orders under the speed goal, the aspect loses this many points."], ["Target %", "The highest % allowed, for example the food cost or labor goal."], ["Points lost per 1% over target", "For every 1% above the target, the aspect loses this many points."], ["Points lost per deviation", "Each problem the evaluator marks takes this many points off the aspect."], ["Criteria", "What is checked and how it is scored. The store sees this text on its scorecard."], ["Active", "Off: the aspect is left out of new scorecards. Past scorecards keep it."]]} /> Food Cost, Labor % and Speed of Service are fixed: change their goals, points and weight. The other aspects can be added, removed, reordered and edited. The weights of the active aspects must add up to 100%. Changes apply to new scorecards only.</p>
      <div className="aspectedit">
        {rows.map((r, i) => r._del ? null : (
          <div key={r.id || 'n' + i} className={'ingcard' + (r.active ? '' : ' muted')}>
            <div className="inline">
              {r.locked ? <div className="lockedname"><b>{r.name}</b> <span className="role">Fixed · {r.kind === 'speed' ? 'from Toast' : 'metric'}</span></div>
                : <label style={{ flex: '2 1 200px' }}>Aspect<input value={r.name} onChange={(e) => set(i, 'name', e.target.value)} placeholder="e.g. Drive-thru" /></label>}
              <label>Weight %<input className="num sm" type="number" min="0" max="100" step="any" value={r.weight} onChange={(e) => set(i, 'weight', e.target.value)} /></label>
              {!r.locked && <label className="check"><input type="checkbox" checked={r.active} onChange={(e) => set(i, 'active', e.target.checked)} /> Active</label>}
              <span className="reorder">
                <button className="small" onClick={() => move(i, -1)} aria-label={'Move ' + r.name + ' up'}>▲</button>
                <button className="small" onClick={() => move(i, 1)} aria-label={'Move ' + r.name + ' down'}>▼</button>
                {!r.locked && <button className="small danger" onClick={async () => { if (await ask.confirm(`Remove “${r.name || 'this aspect'}” from new scorecards? Past scorecards keep it.`)) set(i, '_del', true) }} aria-label={'Remove ' + r.name}><Icon name="x" size={16} /></button>}
              </span>
            </div>
            {r.kind === 'speed' ? (
              <div className="speedgoals">
                <div className="inline"><b className="sgl">All orders</b>
                  <label>% of orders<input className="num sm" type="number" min="1" max="100" step="1" value={r.target_pct ?? ''} onChange={(e) => set(i, 'target_pct', e.target.value)} /></label>
                  <label>within<TimeInput value={r.target} onSave={(s) => set(i, 'target', s)} /></label></div>
                <div className="inline"><b className="sgl">Drive-thru</b>
                  <label>% of orders<input className="num sm" type="number" min="1" max="100" step="1" value={r.target_pct2 ?? ''} onChange={(e) => set(i, 'target_pct2', e.target.value)} /></label>
                  <label>within<TimeInput value={r.target2} onSave={(s) => set(i, 'target2', s)} /></label></div>
                <div className="inline"><b className="sgl">Dine-in</b>
                  <label>% of orders<input className="num sm" type="number" min="1" max="100" step="1" value={r.target_pct3 ?? ''} onChange={(e) => set(i, 'target_pct3', e.target.value)} /></label>
                  <label>within<TimeInput value={r.target3} onSave={(s) => set(i, 'target3', s)} /></label></div>
                <div className="inline"><b className="sgl">Weight in the score</b>
                  <label>All orders %<input className="num sm" type="number" min="0" max="100" step="1" value={r.w1 ?? ''} onChange={(e) => set(i, 'w1', e.target.value)} /></label>
                  <label>Drive-thru %<input className="num sm" type="number" min="0" max="100" step="1" value={r.w2 ?? ''} onChange={(e) => set(i, 'w2', e.target.value)} /></label>
                  <label>Dine-in %<input className="num sm" type="number" min="0" max="100" step="1" value={r.w3 ?? ''} onChange={(e) => set(i, 'w3', e.target.value)} /></label>
                  <span className={'small ' + ([r.w1, r.w2, r.w3].reduce((t, v) => t + (Number(v) || 0), 0) === 100 ? 'muted' : 'bad')}>{[r.w1, r.w2, r.w3].reduce((t, v) => t + (Number(v) || 0), 0)}% of 100%</span></div>
                <div className="inline"><label>Points lost per 1% under the goal<input className="num sm" type="number" min="0" step="0.1" value={r.pts_per_unit} onChange={(e) => set(i, 'pts_per_unit', e.target.value)} /></label></div>
                <p className="small muted">Example: goal 80% within 8:00, actual 74% → 6% under × {Number(r.pts_per_unit) || 0} = {(6 * (Number(r.pts_per_unit) || 0)).toFixed(1)} points off that part; the score is the average of all orders, drive-thru and dine-in with their weights.</p>
              </div>
            ) : r.kind === 'metric' ? (
              <div className="inline">
                <label>Target %<input className="num sm" type="number" min="0" max="100" step="0.1" value={r.target ?? ''} onChange={(e) => set(i, 'target', e.target.value)} /></label>
                <label>Points lost per 1% over target<input className="num sm" type="number" min="0" step="0.5" value={r.pts_per_unit} onChange={(e) => set(i, 'pts_per_unit', e.target.value)} /></label>
              </div>
            ) : (
              <div className="inline">
                <label>Points lost per deviation<input className="num sm" type="number" min="0" step="0.5" value={r.pts_per_unit} onChange={(e) => set(i, 'pts_per_unit', e.target.value)} /></label>
              </div>
            )}
            <label>Criteria (shown to the store)<textarea rows="2" value={r.description || ''} onChange={(e) => set(i, 'description', e.target.value)} placeholder="What is checked, and what counts as a deviation" /></label>
          </div>
        ))}
      </div>
      <div className="submitbar">
        <div><div className={'big ' + (gap === 0 ? 'up' : 'down')}>{sum}%</div>
          <div className="small muted">{gap === 0 ? 'Adds up to 100%' : gap > 0 ? `${gap}% missing` : `${-gap}% too much`}</div></div>
        <div className="actions"><button onClick={() => setRows([...rows, { name: '', description: '', weight: '', active: true, kind: 'deviations', pts_per_unit: 1 }])}>+ Aspect</button>
          <button className="primary" onClick={save}>Save</button></div>
      </div>
      {m && <p className={m.err ? 'error' : 'ok'}>{m.err || m.ok}</p>}
    </>
  )
}


/* ── Change log: submitted / reopened / resubmitted / deleted — who and when ── */
const ACTION = { submitted: 'Submitted', reopened: 'Reopened', resubmitted: 'Submitted again', deleted: 'Deleted' }
const when = (d) => new Date(d).toLocaleString('en-US', { timeZone: 'America/Chicago', month: '2-digit', day: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' })
function LogLine({ l, showCard }) {
  const [open, setOpen] = useState(false)
  const snap = l.snapshot
  return (
    <li className={'logline ' + l.action}>
      <div><b>{ACTION[l.action] || l.action}</b> by {l.by_name || l.by_email} · {when(l.at)}
        {l.total_pct != null && <span className="muted"> · {l.action === 'reopened' || l.action === 'deleted' ? 'score it had' : 'score'} {Number(l.total_pct).toFixed(1)}%</span>}
        {showCard && <span className="muted small"> · {l.store_code} · scorecard #{l.evaluation_id}{l.action !== 'deleted' && <> · <a href={'#eval/card/' + l.evaluation_id}>open</a></>}</span>}
        {snap && <> · <button className="link small" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'See'} that version</button></>}</div>
      {open && snap && <div className="scroll"><table className="grid small">
        <thead><tr><th className="left">Aspect</th><th>Weight</th><th>Score</th><th className="left">Deviations / actual</th></tr></thead>
        <tbody>{(snap.aspects || []).map((a) => (
          <tr key={a.aspect_name}><td className="left">{a.aspect_name}</td><td>{Number(a.weight)}%</td><td>{a.score == null ? '—' : +Number(a.score).toFixed(1)}</td>
            <td className="left">{a.kind === 'speed' ? (a.actual_pct != null ? `${a.actual_pct}% within ${mmss(a.target)} (goal ${a.target_pct}%)` + (a.actual_pct2 != null ? ` · drive-thru ${a.actual_pct2}% within ${mmss(a.target2)} (goal ${a.target_pct2}%)` : '') + (a.actual_pct3 != null ? ` · dine-in ${a.actual_pct3}% within ${mmss(a.target3)} (goal ${a.target_pct3}%)` : '') : '—')
              : a.kind === 'metric' ? (a.actual != null ? Number(a.actual) + '% vs ' + Number(a.target) + '%' : '—')
              : (a.deviations || []).length ? (a.deviations || []).map((d) => d.note).join(' · ') : 'No deviations'}</td></tr>))}</tbody>
      </table>
      {snap.scorecard?.summary && <p className="small"><b>Summary:</b> {snap.scorecard.summary}</p>}</div>}
    </li>)
}
function History({ evalId }) {
  const [rows, setRows] = useState(null)
  useEffect(() => { (async () => {
    const { data, error } = await sb.from('evaluation_log').select('*').eq('evaluation_id', evalId).order('at')
    setRows(error ? [] : data)
  })() }, [evalId])
  if (!rows?.length) return null
  return <div className="historybox noprint"><h3>History</h3><ol className="loglist">{rows.map((l) => <LogLine key={l.id} l={l} />)}</ol></div>
}
function ChangeLog() {
  const [rows, setRows] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { (async () => {
    try { setRows(check(await sb.from('evaluation_log').select('*').order('at', { ascending: false }).limit(300))) } catch (e) { setErr(e.message) }
  })() }, [])
  if (err) return <p className="error">{err}</p>
  if (!rows) return <p className="muted">Loading…</p>
  return (
    <>
      <p className="muted">Every submit, reopen and delete, with who did it and when. Reopened and deleted scorecards keep the version they had.</p>
      {!rows.length ? <p className="muted">Nothing yet.</p> : <ol className="loglist">{rows.map((l) => <LogLine key={l.id} l={l} showCard />)}</ol>}
    </>
  )
}

// Settings: where each level of the total score starts (the label and color of a total; the score does not change)
function ScoreLevels() {
  const [lv, setLv] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { sb.from('eval_settings').select('levels').eq('id', 1).maybeSingle().then(({ data }) => setLv((data?.levels || DEFAULT_LEVELS).map((x) => ({ ...x, from: String(x.from) })))) }, [])
  if (!lv) return null
  const set = (i, k) => (e) => setLv(lv.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))
  async function save() {
    const f = lv.map((x) => Number(x.from))
    if (lv.some((x) => !x.label.trim())) return ask.alert('Give every level a name.')
    if (!(f[0] <= 100 && f[0] > f[1] && f[1] > f[2] && f[2] > 0)) return ask.alert('Each level has to start higher than the one below it, between 1% and 100%.')
    const levels = lv.map((x, i) => ({ label: x.label.trim(), from: i === 3 ? 0 : Number(x.from) }))
    setBusy(true)
    try {
      const { data: u } = await sb.auth.getUser()
      check(await sb.from('eval_settings').update({ levels, updated_by: u.user?.email || null, updated_at: new Date().toISOString() }).eq('id', 1))
      setLevels(levels); ask.alert('Score levels saved.')
    } catch (e) { ask.alert(e.message) } finally { setBusy(false) }
  }
  const upTo = (i) => (i === 0 ? '100%' : `under ${lv[i - 1].from || '—'}%`)
  return (
    <div className="plcard">
      <div className="plcardhead"><div><h3>Score Levels</h3><span className="small">The level of a scorecard's total score. Only the label and color change; the score stays the same</span></div></div>
      <div className="detailsbody">
        <table className="grid pltable">
          <thead><tr><th>Level</th><th>Name</th><th>From</th><th>Up to</th></tr></thead>
          <tbody>{lv.map((x, i) => (
            <tr key={i}>
              <td><span className={'evlevel ' + LEVEL_CLS[i]}>{i + 1}</span></td>
              <td><input value={x.label} onChange={set(i, 'label')} aria-label={`Name of level ${i + 1}`} /></td>
              <td>{i === 3 ? '0%' : <><input className="num sm" type="number" min="1" max="100" step="0.5" value={x.from} onChange={set(i, 'from')} aria-label={`Level ${i + 1} starts at`} />%</>}</td>
              <td className="muted">{upTo(i)}</td>
            </tr>))}</tbody>
        </table>
        <div className="actions" style={{ justifyContent: 'flex-end', marginTop: 10 }}><button className="small" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save levels'}</button></div>
      </div>
    </div>)
}

// an aspect's comments, with a clip inside the box to attach photos (camera or gallery); photos cost no points
function CommentBox({ l, evalId, editable, saveLine }) {
  const picker = React.useRef(null)
  const n = (l.comment_photos || []).length
  return (<>
    {editable ? <div className="commentbox">
      <textarea rows="2" placeholder="Comments (optional)" value={l.comment || ''} onChange={(x) => saveLine(l, { comment: x.target.value }, true)} onBlur={() => saveLine(l, {})} />
      <button type="button" className="clipbtn" aria-label="Attach a photo" title={n >= MAX_PHOTOS ? `Up to ${MAX_PHOTOS} photos` : 'Attach a photo'}
        disabled={n >= MAX_PHOTOS} onClick={() => picker.current?.open()}><Icon name="clip" size={20} /></button>
    </div> : l.comment && <p className="aspectnote">{l.comment}</p>}
    {(editable || n > 0) && <div className="commentphotos"><Photos evalId={evalId} paths={l.comment_photos || []} editable={editable} pickerRef={editable ? picker : null} onChange={(ph) => saveLine(l, { comment_photos: ph })} /></div>}
  </>)
}
