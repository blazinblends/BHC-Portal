// Team: employees of each store (from Toast), punctuality (Toast schedule vs clock-in),
// a short monthly review by the manager, and warnings / write-ups that stay on record (can't be changed or deleted).
import React, { useEffect, useMemo, useState } from 'react'
import Icon from '../Icon.jsx'
import { sb, check } from '../lib.js'
import { ask } from '../dialog.jsx'
import { SearchBox } from '../pages/IngredientCost.jsx'

const TZ = 'America/Chicago'
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })
const monthOf = (d) => d.slice(0, 7)
const addMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7) }
const monthEnd = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }
const monthLabel = (ym) => new Date(ym + '-15T12:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const dmy = (d) => (d ? new Date(d.length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '')
const hm = (t) => (t ? new Date(t).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }) : '—')
const nameOf = (e) => e ? [e.chosen_name || e.first_name, e.last_name].filter(Boolean).join(' ') || 'No name' : ''
// settings (Evaluations > Settings > Employees): grace minutes, score levels, write-up types and reasons; aspect weights live on the aspects
export let GRACE = 5   // minutes after the scheduled start that still count as on time
export const DEFAULT_STAFF_LEVELS = [{ from: 4.5, label: 'Excellent' }, { from: 3.5, label: 'Good' }, { from: 2.5, label: 'Needs improvement' }, { from: 0, label: 'At risk' }]
let SLEVELS = DEFAULT_STAFF_LEVELS
export let LEVELS = [['coaching', 'Coaching (documented talk)'], ['verbal', 'Verbal warning'], ['written', 'Written warning'], ['final', 'Final warning'], ['suspension', 'Suspension'], ['termination', 'Termination']]
let LEVELS_ON = LEVELS.map((x) => x[0])
let REASONS_ON = null
let WEIGHTS = {}
let cfgP = null
export function loadStaffCfg(force) {
  if (cfgP && !force) return cfgP
  cfgP = Promise.all([sb.from('staff_settings').select('*').eq('id', 1).maybeSingle(), sb.from('staff_review_aspects').select('name,weight,active')]).then(([{ data: c }, { data: a }]) => {
    if (c) {
      GRACE = Number(c.grace_min ?? 5)
      if (Array.isArray(c.levels) && c.levels.length === 4) SLEVELS = c.levels
      if (Array.isArray(c.wu_types) && c.wu_types.length) { LEVELS = c.wu_types.map((x) => [x.key, x.label]); LEVELS_ON = c.wu_types.filter((x) => x.active).map((x) => x.key) }
      if (Array.isArray(c.wu_reasons) && c.wu_reasons.length) { REASONS = c.wu_reasons.map((x) => [x.key, x.label]); REASONS_ON = c.wu_reasons.filter((x) => x.active).map((x) => x.key) }
    }
    WEIGHTS = Object.fromEntries((a || []).map((x) => [x.name, Number(x.weight)]))
    return true
  }).catch(() => true)
  return cfgP
}
export function useStaffCfg() {
  const [n, setN] = useState(0)
  useEffect(() => { let on = true; loadStaffCfg().then(() => on && setN((x) => x + 1)); return () => { on = false } }, [])
  return n
}
const LV_CLS = ['b-top', 'b-ok', 'b-warn', 'b-bad']
export function staffBand(v) {
  if (v == null) return null
  for (let i = 0; i < 3; i++) if (v >= Number(SLEVELS[i].from)) return { label: SLEVELS[i].label, cls: LV_CLS[i] }
  return { label: SLEVELS[3].label, cls: LV_CLS[3] }
}
export let REASONS = [['tardiness', 'Tardiness'], ['attendance', 'Attendance / no-show'], ['conduct', 'Conduct'], ['food_safety', 'Food safety'], ['cash', 'Cash handling'], ['policy', 'Policy (phone, uniform…)'], ['other', 'Other']]
const label = (list, k) => list.find((x) => x[0] === k)?.[1] || k

// punctuality of a set of attendance rows
export function punctuality(rows) {
  const sched = rows.filter((r) => r.status !== 'unscheduled')
  const late = sched.filter((r) => r.status !== 'no_show' && r.late_min > GRACE)
  const noShow = sched.filter((r) => r.status === 'no_show')
  const onTime = sched.length - late.length - noShow.length
  return { shifts: sched.length, onTime, late: late.length, noShow: noShow.length, pct: sched.length ? Math.round((100 * onTime) / sched.length) : null,
    avgLate: late.length ? Math.round(late.reduce((a, r) => a + r.late_min, 0) / late.length) : 0 }
}
// is this employee evaluated? every job they hold must be marked (nothing marked yet = everybody)
export function jobsOk(jobs, marked) {
  if (!marked || !marked.size) return true
  return jobs?.length ? jobs.every((j) => marked.has(j)) : marked.has('(none)')
}
async function loadMarked() {
  const { data } = await sb.from('staff_jobs').select('*')
  return new Set((data || []).filter((x) => x.evaluate).map((x) => x.job))
}
// weighted average of the monthly review (aspects with no weight on file count as the average weight)
const avgScore = (s) => {
  const v = Object.entries(s || {}).map(([k, x]) => [Number(x), WEIGHTS[k]]).filter(([x]) => x > 0)
  if (!v.length) return null
  const known = Object.values(WEIGHTS).filter((w) => w > 0), dflt = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 1
  const ws = v.map(([x, w]) => [x, w == null ? dflt : w])
  const sw = ws.reduce((t, [, w]) => t + w, 0)
  return sw > 0 ? ws.reduce((t, [x, w]) => t + x * w, 0) / sw : v.reduce((t, [x]) => t + x, 0) / v.length
}
const Band = ({ v }) => { const b = staffBand(v); return b ? <span className={'band ' + b.cls}>{b.label}</span> : null }

async function all(q) {   // page through more than 1000 rows
  const out = []
  for (let i = 0; i < 20; i++) { const { data, error } = await q().range(i * 1000, i * 1000 + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break }
  return out
}

/* ── Team list ─────────────────────────────────────── */
export function TeamList({ ref_, me, readAll, myStore, isAdmin }) {
  const cfgN = useStaffCfg()
  const stores = ref_.stores.filter((s) => s.active !== false && (readAll || s.code === myStore))
  const [store, setStore] = useState(() => { try { return localStorage.getItem('teamStore') || myStore || stores[0]?.code || '' } catch { return myStore || '' } })
  const st = readAll ? store : myStore
  const [month, setMonth] = useState(monthOf(today()))
  const [q, setQ] = useState('')
  const [showOff, setShowOff] = useState(false)
  const [everyone, setEveryone] = useState(false)
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { try { localStorage.setItem('teamStore', store) } catch { /* */ } }, [store])
  const load = async () => {
    if (!st) return
    setData(null); setErr('')
    try {
      const [marked, emps, att, revs, wus] = await Promise.all([
        loadMarked(),
        all(() => sb.from('employees').select('*').eq('store_code', st).order('first_name')),
        all(() => sb.from('employee_attendance').select('employee_guid,status,late_min').eq('store_code', st).gte('business_date', month + '-01').lte('business_date', monthEnd(month))),
        all(() => sb.from('employee_reviews').select('employee_guid,month,scores').eq('store_code', st).eq('month', month + '-01')),
        all(() => sb.from('employee_writeups').select('employee_guid,incident_date,level').eq('store_code', st)),
      ])
      setData({ marked, emps, att, revs, wus })
    } catch (e) { setErr(e.message) }
  }
  useEffect(() => { load() }, [st, month])
  async function fromToast() {
    setBusy(true)
    const { data: r, error } = await sb.functions.invoke('toast-sync', { body: { action: 'staff' } })
    setBusy(false)
    if (error || r?.error) return ask.alert(r?.error || error.message)
    const bad = (r.stores || []).filter((x) => x.error)
    if (bad.length) ask.alert('Not brought for: ' + bad.map((x) => `${x.store_code} (${x.error})`).join(', '))
    load()
  }
  const rows = useMemo(() => {
    if (!data) return []
    return data.emps.filter((e) => (showOff || e.active) && (everyone || jobsOk(e.jobs, data.marked)) && (!q || (nameOf(e) + ' ' + e.jobs.join(' ')).toLowerCase().includes(q.toLowerCase()))).map((e) => {
      const p = punctuality(data.att.filter((a) => a.employee_guid === e.guid))
      const rv = data.revs.find((r) => r.employee_guid === e.guid)
      const w = data.wus.filter((x) => x.employee_guid === e.guid)
      return { e, p, rv: rv ? avgScore(rv.scores) : null, w }
    })
  }, [data, q, showOff, everyone, cfgN])
  const toReview = rows.filter((x) => x.e.active && x.rv == null && x.p.shifts > 0).length
  const isPast = month < monthOf(today())
  return (
    <section>
      <div className="row"><h2>Team</h2>
        {me?.is_ws_admin && <button onClick={fromToast} disabled={busy}>{busy ? 'Asking Toast…' : 'Bring employees from Toast'}</button>}</div>
      <div className="ofilters"><div className="ofields">
        {readAll && <label>Store<select value={store} onChange={(e) => setStore(e.target.value)}>{stores.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></label>}
        <label>Month<input type="month" value={month} max={monthOf(today())} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>
        <label className="check" style={{ alignSelf: 'flex-end', paddingBottom: 10 }}><input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Show inactive</label>
        {isAdmin && data?.marked?.size > 0 && <label className="check" style={{ alignSelf: 'flex-end', paddingBottom: 10 }}><input type="checkbox" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} /> Show jobs not evaluated</label>}
      </div></div>
      <div className="row listtools"><SearchBox value={q} onChange={setQ} placeholder="Search by name or job" /></div>
      {err && <p className="error">{err}</p>}
      {!data ? <p className="muted">Loading…</p> : !data.emps.length ? (data.att.length
        ? <p className="notice">The time clock and schedule for this store are already coming from Toast ({data.att.length} shifts this month), but Toast doesn’t allow the portal to read the employee list yet, so there are no names to show. The Toast API access needs the employees permission (labor.employees:read); once it has it, the names come in on their own once a day{me?.is_ws_admin ? ', or right away with “Bring employees from Toast”' : ''}.</p>
        : <p className="muted">No employees yet for this store. They come from Toast once a day{me?.is_ws_admin ? ', or now with “Bring employees from Toast”' : ''}.</p>) : <>
        {isPast && toReview > 0 && <p className="notice small">{toReview} employee{toReview > 1 ? 's' : ''} worked in {monthLabel(month)} and still need{toReview > 1 ? '' : 's'} a monthly review.</p>}
        <div className="scroll"><table className="grid pltable teamtable">
          <thead><tr><th className="left">Employee</th><th className="left hide-sm">Job</th><th>Shifts</th><th>On time</th><th>Late</th><th>No-show</th><th>Review</th><th>Write-ups</th></tr></thead>
          <tbody>{rows.map(({ e, p, rv, w }) => (
            <tr key={e.guid} className={e.active ? '' : 'muted'} onClick={() => { location.hash = `#eval/emp/${e.store_code}/${e.guid}` }} style={{ cursor: 'pointer' }}>
              <td className="left"><a href={`#eval/emp/${e.store_code}/${e.guid}`}><b>{nameOf(e)}</b></a>{!e.active && <span className="muted small"> · inactive</span>}</td>
              <td className="left muted hide-sm">{e.jobs.join(', ') || '—'}</td>
              <td>{p.shifts || '—'}</td>
              <td className={p.pct != null && p.pct < 90 ? 'below' : ''}>{p.pct == null ? '—' : p.pct + '%'}</td>
              <td className={p.late ? 'below' : 'muted'}>{p.late || '—'}</td>
              <td className={p.noShow ? 'below' : 'muted'}>{p.noShow || '—'}</td>
              <td>{rv == null ? <span className="muted">—</span> : <><b>{rv.toFixed(1)}</b> <Band v={rv} /></>}</td>
              <td className={w.length ? 'below' : 'muted'}>{w.length || '—'}</td>
            </tr>))}</tbody>
        </table></div>
        <p className="muted small">On time = clocked in no more than {GRACE} min after the scheduled start in Toast. No-show = scheduled with no clock-in. Review = weighted average of the monthly review (1–5).</p>
      </>}
    </section>
  )
}

/* ── One employee ─────────────────────────────────── */
export function Employee({ store, guid, me, ref_ }) {
  useStaffCfg()
  const [e, setE] = useState(undefined)
  const [att, setAtt] = useState([])
  const [revs, setRevs] = useState([])
  const [wus, setWus] = useState([])
  const [notes, setNotes] = useState([])
  const [aspects, setAspects] = useState([])
  const [canWrite, setCanWrite] = useState(false)
  const [month, setMonth] = useState(monthOf(today()))
  const [form, setForm] = useState(null)       // monthly review being written
  const [wform, setWform] = useState(null)     // new write-up
  const [err, setErr] = useState('')
  const load = async () => {
    try {
      const emp = check(await sb.from('employees').select('*').eq('store_code', store).eq('guid', guid).maybeSingle())
      setE(emp)
      if (!emp) return
      const since = addMonths(monthOf(today()), -12) + '-01'
      const [a, r, w, asp, cw] = await Promise.all([
        all(() => sb.from('employee_attendance').select('*').eq('store_code', store).eq('employee_guid', guid).gte('business_date', since).order('business_date', { ascending: false })),
        all(() => sb.from('employee_reviews').select('*').eq('store_code', store).eq('employee_guid', guid).order('month', { ascending: false })),
        all(() => sb.from('employee_writeups').select('*').eq('store_code', store).eq('employee_guid', guid).order('incident_date', { ascending: false }).order('id', { ascending: false })),
        sb.from('staff_review_aspects').select('*').eq('active', true).order('sort'),
        sb.rpc('staff_can_write', { p_store: store }),
      ])
      setAtt(a); setRevs(r); setWus(w); setAspects(asp.data || []); setCanWrite(cw.data === true)
      if (w.length) setNotes(check(await sb.from('employee_writeup_notes').select('*').in('writeup_id', w.map((x) => x.id)).order('created_at')))
      else setNotes([])
    } catch (x) { setErr(x.message) }
  }
  useEffect(() => { load() }, [store, guid])
  if (err) return <p className="error">{err}</p>
  if (e === undefined) return <p className="muted">Loading…</p>
  if (!e) return <p className="notice">Employee not found, or you can’t see this store.</p>
  const storeName = ref_.stores.find((s) => s.code === store)?.name || ''
  const mAtt = att.filter((a) => monthOf(a.business_date) === month)
  const p = punctuality(mAtt)
  const misses = mAtt.filter((a) => a.status === 'no_show' || (a.status !== 'unscheduled' && a.late_min > GRACE))
  const myName = me?.name || me?.email
  async function saveReview() {
    const scores = form.scores
    if (aspects.some((a) => !(scores[a.name] > 0))) return ask.alert('Give every aspect a score from 1 to 5.')
    try {
      const row = { store_code: store, employee_guid: guid, month: form.month + '-01', scores, comment: form.comment?.trim() || null, by_name: myName, updated_at: new Date().toISOString() }
      const old = revs.find((r) => r.month === row.month)
      if (old) check(await sb.from('employee_reviews').update({ scores, comment: row.comment, updated_at: row.updated_at }).eq('id', old.id))
      else check(await sb.from('employee_reviews').insert(row))
      setForm(null); load()
    } catch (x) { ask.alert(x.message) }
  }
  async function saveWriteup() {
    const f = wform
    if (!f.description?.trim()) return ask.alert('Describe what happened.')
    if (!await ask.confirm(`Save this ${label(LEVELS, f.level).toLowerCase()} for ${nameOf(e)}?\nOnce saved it can’t be changed or deleted. You can add notes to it later.`)) return
    try {
      check(await sb.from('employee_writeups').insert({ store_code: store, employee_guid: guid, employee_name: nameOf(e), incident_date: f.date, level: f.level, reason: f.reason,
        description: f.description.trim(), witness: f.witness?.trim() || null, photos: f.photos || [], by_name: myName }))
      setWform(null); load()
    } catch (x) { ask.alert(x.message) }
  }
  async function addNote(w) {
    const n = await ask.prompt(`Add a note to the ${label(LEVELS, w.level).toLowerCase()} of ${dmy(w.incident_date)}:\n(it is saved with your name and the date, and can’t be changed)`)
    if (!n?.trim()) return
    try { check(await sb.from('employee_writeup_notes').insert({ writeup_id: w.id, note: n.trim(), by_name: myName })); load() } catch (x) { ask.alert(x.message) }
  }
  const curRev = revs.find((r) => r.month === month + '-01')
  return (
    <section className="empprofile">
      <p className="small"><a href="#eval/team">← Team</a></p>
      <div className="row"><div><h2 style={{ marginBottom: 2 }}>{nameOf(e)}</h2>
        <div className="muted">{e.jobs.join(', ') || 'No job in Toast'} · {store} {storeName}{!e.active && <b> · inactive in Toast</b>}</div></div></div>

      <div className="ofilters"><div className="ofields">
        <label>Month<input type="month" value={month} max={monthOf(today())} onChange={(x) => x.target.value && setMonth(x.target.value)} /></label>
      </div></div>

      <div className="plstats">
        <div className="plstat main"><span>On time</span><b className={p.pct != null && p.pct < 90 ? 'bad' : ''}>{p.pct == null ? '—' : p.pct + '%'}</b><small>{p.onTime} of {p.shifts} scheduled shifts</small></div>
        <div className="plstat"><span>Late</span><b className={p.late ? 'bad' : ''}>{p.late}</b><small>{p.late ? `avg ${p.avgLate} min late` : `over ${GRACE} min`}</small></div>
        <div className="plstat"><span>No-shows</span><b className={p.noShow ? 'bad' : ''}>{p.noShow}</b><small>scheduled, never clocked in</small></div>
        <div className="plstat"><span>Monthly review</span><b>{curRev ? avgScore(curRev.scores).toFixed(1) : '—'}</b>{curRev && <Band v={avgScore(curRev.scores)} />}<small>{curRev ? `of 5 · by ${curRev.by_name || curRev.by_email}` : 'not done for this month'}</small></div>
        <div className="plstat"><span>Write-ups</span><b className={wus.length ? 'bad' : ''}>{wus.length}</b><small>on record, all time</small></div>
      </div>

      {misses.length > 0 && <div className="plcard">
        <div className="plcardhead"><div><h3>Late and no-shows · {monthLabel(month)}</h3><span className="muted small">From the Toast schedule and time clock</span></div></div>
        <div className="scroll"><table className="grid pltable">
          <thead><tr><th className="left">Day</th><th>Scheduled</th><th>Clocked in</th><th>Late by</th></tr></thead>
          <tbody>{misses.map((a) => <tr key={a.ref}><td className="left">{dmy(a.business_date)}</td><td>{hm(a.scheduled_in)}</td>
            <td>{a.status === 'no_show' ? <b className="down">No-show</b> : hm(a.clock_in)}</td><td>{a.status === 'no_show' ? '—' : a.late_min + ' min'}</td></tr>)}</tbody>
        </table></div>
      </div>}

      <div className="plcard">
        <div className="plcardhead"><div><h3>Monthly reviews</h3><span className="muted small">{aspects.map((a) => `${a.name} ${Number(a.weight ?? 0)}%`).join(' · ')} — each from 1 to 5</span></div>
          {canWrite && !form && <button className="primary" style={{ marginLeft: 'auto' }} onClick={() => setForm({ month, scores: { ...(curRev?.scores || {}) }, comment: curRev?.comment || '' })}>{curRev ? 'Edit' : 'Review'} {monthLabel(month)}</button>}</div>
        <div className="detailsbody">
          {form && <div className="reviewform">
            <h4 className="itemgroup">Review · {monthLabel(form.month)}</h4>
            {aspects.map((a) => (
              <div key={a.id} className="ratingrow"><span>{a.name}</span>
                <span className="rating">{[1, 2, 3, 4, 5].map((n) => <button key={n} className={form.scores[a.name] === n ? 'on' : ''} aria-pressed={form.scores[a.name] === n}
                  onClick={() => setForm({ ...form, scores: { ...form.scores, [a.name]: n } })}>{n}</button>)}</span></div>))}
            <label>Comment (optional)<textarea rows="2" value={form.comment} onChange={(x) => setForm({ ...form, comment: x.target.value })} /></label>
            <p className="muted small">1 = poor · 3 = meets expectations · 5 = excellent. Punctuality comes from Toast on its own.</p>
            <div className="actions"><button onClick={() => setForm(null)}>Cancel</button><button className="primary" onClick={saveReview}>Save review</button></div>
          </div>}
          {!revs.length ? !form && <p className="muted small">No reviews yet.</p> : <div className="scroll"><table className="grid pltable">
            <thead><tr><th className="left">Month</th>{aspects.map((a) => <th key={a.id}>{a.name}</th>)}<th>Average</th><th className="left">By</th></tr></thead>
            <tbody>{revs.map((r) => <tr key={r.id}><td className="left">{monthLabel(r.month.slice(0, 7))}</td>{aspects.map((a) => <td key={a.id}>{r.scores?.[a.name] ?? '—'}</td>)}
              <td><b>{avgScore(r.scores)?.toFixed(1) ?? '—'}</b> <Band v={avgScore(r.scores)} /></td><td className="left muted small">{r.by_name || r.by_email}{r.comment ? <div>“{r.comment}”</div> : null}</td></tr>)}</tbody>
          </table></div>}
        </div>
      </div>

      <div className="plcard warncard">
        <div className="plcardhead"><div><h3><span aria-hidden="true">⚠</span> Warnings and write-ups</h3>
          <span className="muted small">{LEVELS.filter(([k]) => LEVELS_ON.includes(k) || wus.some((w) => w.level === k)).map(([k, l]) => `${wus.filter((w) => w.level === k).length} ${l.split(' ')[0].toLowerCase()}`).join(' · ')} · kept on record: can’t be changed or deleted</span></div>
          {canWrite && !wform && <button style={{ marginLeft: 'auto' }} onClick={() => setWform({ date: today(), level: LEVELS_ON.includes('verbal') ? 'verbal' : LEVELS_ON[0], reason: (REASONS_ON || REASONS.map((x) => x[0]))[0], description: '', witness: '', photos: [] })}>+ New write-up</button>}</div>
        <div className="detailsbody">
          {wform && <div className="reviewform">
            <div className="inline">
              <label>Date<input type="date" value={wform.date} max={today()} onChange={(x) => setWform({ ...wform, date: x.target.value })} /></label>
              <label>Type<select value={wform.level} onChange={(x) => setWform({ ...wform, level: x.target.value })}>{LEVELS.filter(([k]) => LEVELS_ON.includes(k)).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
              <label>Reason<select value={wform.reason} onChange={(x) => setWform({ ...wform, reason: x.target.value })}>{REASONS.filter(([k]) => !REASONS_ON || REASONS_ON.includes(k)).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            </div>
            <label>What happened<textarea rows="3" value={wform.description} onChange={(x) => setWform({ ...wform, description: x.target.value })} placeholder="Facts: what, when, what was said, what is expected from now on" /></label>
            <label>Witness (optional)<input value={wform.witness} onChange={(x) => setWform({ ...wform, witness: x.target.value })} /></label>
            <DocPhotos store={store} paths={wform.photos} onChange={(ph) => setWform({ ...wform, photos: ph })} />
            <div className="actions"><button onClick={() => setWform(null)}>Cancel</button><button className="primary" onClick={saveWriteup}>Save write-up</button></div>
          </div>}
          {!wus.length ? !wform && <p className="muted small">No warnings or write-ups.</p> : <ol className="writeups">{wus.map((w) => (
            <li key={w.id} className={'writeup lv-' + w.level + ' lvx'}>
              <div><span className={'lvtag lvx lv-' + w.level}>{label(LEVELS, w.level)}</span> <b>{label(REASONS, w.reason)}</b> · {dmy(w.incident_date)}</div>
              <p>{w.description}</p>
              {w.witness && <div className="small muted">Witness: {w.witness}</div>}
              {w.photos?.length > 0 && <DocPhotos store={store} paths={w.photos} readOnly />}
              <div className="small muted">Written by {w.by_name || w.by_email} on {dmy(w.created_at)}</div>
              {notes.filter((n) => n.writeup_id === w.id).map((n) => <div key={n.id} className="wnote small"><b>Note</b> · {n.by_name || n.by_email}, {dmy(n.created_at)}: {n.note}</div>)}
              {canWrite && <button className="link small" onClick={() => addNote(w)}>+ Add note</button>}
            </li>))}</ol>}
        </div>
      </div>
    </section>
  )
}

/* ── signed write-up photos: private bucket "staff-docs", <store>/<file> ── */
const DOCS = 'staff-docs'
function shrink(file) {
  return new Promise((resolve, reject) => {
    const img = new Image(), src = URL.createObjectURL(file)
    img.onload = () => {
      const k = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight))
      const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k)
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(src)
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not read this photo.'))), 'image/jpeg', 0.8)
    }
    img.onerror = () => { URL.revokeObjectURL(src); reject(new Error('This file is not a photo the browser can read.')) }
    img.src = src
  })
}
function DocPhotos({ store, paths = [], onChange, readOnly }) {
  const [urls, setUrls] = useState({})
  const [busy, setBusy] = useState(false)
  useEffect(() => { (async () => {
    if (!paths.length) return
    const { data } = await sb.storage.from(DOCS).createSignedUrls(paths, 3600)
    setUrls(Object.fromEntries((data || []).map((d) => [d.path, d.signedUrl])))
  })() }, [paths.join('|')])
  async function add(ev) {
    const files = [...ev.target.files].slice(0, 3 - paths.length); ev.target.value = ''
    if (!files.length) return
    setBusy(true)
    try {
      const out = [...paths]
      for (const f of files) {
        const b = await shrink(f), path = `${store}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`
        const { error } = await sb.storage.from(DOCS).upload(path, b, { contentType: 'image/jpeg' })
        if (error) throw error
        out.push(path)
      }
      onChange(out)
    } catch (x) { ask.alert(x.message) } finally { setBusy(false) }
  }
  return (
    <div className="docphotos">
      {paths.map((p) => <a key={p} href={urls[p]} target="_blank" rel="noreferrer"><img src={urls[p]} alt="Signed document" /></a>)}
      {!readOnly && paths.length < 3 && <label className="btn small"><Icon name="camera" size={15} /> {busy ? 'Uploading…' : paths.length ? 'Add photo' : 'Photo of the signed document (optional)'}
        <input type="file" accept="image/*" capture="environment" hidden onChange={add} disabled={busy} /></label>}
    </div>
  )
}

/* ── Settings: which Toast jobs are evaluated ── */
export function JobsToEvaluate() {
  const [jobs, setJobs] = useState(null)
  const [on, setOn] = useState(new Set())
  const [m, setM] = useState(null)
  const load = async () => {
    try {
      const emps = await all(() => sb.from('employees').select('jobs').eq('active', true))
      const n = {}
      for (const e of emps) for (const j of e.jobs?.length ? e.jobs : ['(none)']) n[j] = (n[j] || 0) + 1
      setJobs(Object.entries(n).sort((a, b) => b[1] - a[1]))
      setOn(await loadMarked())
    } catch (e) { setM({ err: e.message }) }
  }
  useEffect(() => { load() }, [])
  if (!jobs) return <p className="muted">Loading…</p>
  async function save() {
    try {
      check(await sb.from('staff_jobs').upsert(jobs.map(([j]) => ({ job: j, evaluate: on.has(j) }))))
      setM({ ok: 'Saved. Store managers see only employees whose jobs are all marked.' }); load()
    } catch (e) { setM({ err: e.message }) }
  }
  const flip = (j) => { const s = new Set(on); s.has(j) ? s.delete(j) : s.add(j); setOn(s) }
  return (
    <div className="plcard">
      <div className="plcardhead"><div><h3>Jobs to evaluate</h3><span className="muted small">Only you can change this. Store managers can review and write up only these employees.</span></div></div>
      <div className="detailsbody">
        {!jobs.length ? <p className="muted small">No employees from Toast yet.</p> : <div className="jobpick">{jobs.map(([j, n]) => (
          <label key={j} className={'jobopt' + (on.has(j) ? ' on' : '')}><input type="checkbox" checked={on.has(j)} onChange={() => flip(j)} />
            <span>{j === '(none)' ? 'No job in Toast' : j.trim()}{j !== j.trim() && <em className="muted small"> (second version in Toast)</em>}</span><small>{n}</small></label>))}</div>}
        <p className="muted small">An employee shows up in Team only when <b>every</b> job they hold in Toast is marked — so someone who is Cashier and also Store Manager is left out if Store Manager isn’t marked. Only you see everyone; for everybody else nothing marked = nobody. Nobody sees or reviews themselves.</p>
        <div className="actions"><button className="primary" onClick={save}>Save</button></div>
        {m && <p className={m.err ? 'error' : 'ok'}>{m.err || m.ok}</p>}
      </div>
    </div>
  )
}

/* ── Settings: the aspects of the monthly review ── */
export function ReviewAspects() {
  const [rows, setRows] = useState(null)
  const [m, setM] = useState(null)
  const load = async () => setRows(check(await sb.from('staff_review_aspects').select('*').order('sort')))
  useEffect(() => { load() }, [])
  if (!rows) return <p className="muted">Loading…</p>
  const set = (i, k, v) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)))
  const sum = Math.round(rows.filter((r) => r.active).reduce((t, r) => t + (Number(r.weight) || 0), 0) * 10) / 10
  async function save() {
    try {
      if (rows.some((r) => r.active && !r.name?.trim())) throw new Error('Every aspect needs a name.')
      if (!rows.some((r) => r.active)) throw new Error('Keep at least one aspect.')
      if (rows.some((r) => r.active && !(Number(r.weight) > 0))) throw new Error('Every active aspect needs a weight above 0%.')
      if (sum !== 100) throw new Error(`The weights of the active aspects add up to ${sum}%; they must add up to 100%.`)
      const out = rows.map((r, i) => ({ ...(r.id ? { id: r.id } : {}), name: r.name.trim(), sort: i + 1, active: !!r.active, weight: r.active ? Number(r.weight) : 0 }))
      const upd = out.filter((r) => r.id), ins = out.filter((r) => !r.id)
      if (upd.length) check(await sb.from('staff_review_aspects').upsert(upd))
      if (ins.length) check(await sb.from('staff_review_aspects').insert(ins))
      setM({ ok: 'Saved. Reviews already done keep their scores; their average uses the new weights.' }); load(); loadStaffCfg(true)
    } catch (e) { setM({ err: e.message }) }
  }
  return (
    <div className="plcard">
      <div className="plcardhead"><div><h3>Employee monthly review</h3><span className="muted small">The aspects the manager scores from 1 to 5 each month, and how much each weighs in the average. Punctuality comes from Toast.</span></div></div>
      <div className="detailsbody">
        {rows.map((r, i) => (
          <div key={r.id || 'n' + i} className="inline">
            <label style={{ flex: '2 1 220px' }}>Aspect<input value={r.name} onChange={(e) => set(i, 'name', e.target.value)} /></label>
            <label>Weight %<input className="num sm" type="number" min="0" max="100" step="1" disabled={!r.active} value={r.active ? (r.weight ?? '') : ''} onChange={(e) => set(i, 'weight', e.target.value)} /></label>
            <label className="check"><input type="checkbox" checked={r.active} onChange={(e) => set(i, 'active', e.target.checked)} /> Active</label>
          </div>))}
        <p className={'small ' + (sum === 100 ? 'muted' : 'bad')}>Active aspects add up to {sum}% of 100%.</p>
        <div className="actions"><button onClick={() => setRows([...rows, { name: '', active: true, weight: 0 }])}>+ Aspect</button><button className="primary" onClick={save}>Save</button></div>
        {m && <p className={m.err ? 'error' : 'ok'}>{m.err || m.ok}</p>}
      </div>
    </div>
  )
}

/* ── Settings: punctuality, score levels, write-up types and reasons ── */
const slug = (t) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'item'
export function StaffSettings() {
  const [c, setC] = useState(null)
  const [used, setUsed] = useState({ t: new Set(), r: new Set() })
  const [m, setM] = useState(null)
  const load = async () => {
    const d = check(await sb.from('staff_settings').select('*').eq('id', 1).maybeSingle())
    setC({ grace_min: String(d?.grace_min ?? 5), levels: (d?.levels || DEFAULT_STAFF_LEVELS).map((x) => ({ ...x, from: String(x.from) })), wu_types: d?.wu_types || [], wu_reasons: d?.wu_reasons || [] })
    const { data: w } = await sb.from('employee_writeups').select('level,reason')
    setUsed({ t: new Set((w || []).map((x) => x.level)), r: new Set((w || []).map((x) => x.reason)) })
  }
  useEffect(() => { load().catch((e) => setM({ err: e.message })) }, [])
  if (!c) return m ? <p className="error">{m.err}</p> : <p className="muted">Loading…</p>
  const setLv = (i, k, v) => setC({ ...c, levels: c.levels.map((x, j) => (j === i ? { ...x, [k]: v } : x)) })
  const setL = (list, i, k, v) => setC({ ...c, [list]: c[list].map((x, j) => (j === i ? { ...x, [k]: v } : x)) })
  const move = (list, i, d) => { const a = [...c[list]]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; setC({ ...c, [list]: a }) }
  const add = (list) => setC({ ...c, [list]: [...c[list], { key: '', label: '', active: true, isNew: true }] })
  const drop = (list, i) => setC({ ...c, [list]: c[list].filter((_, j) => j !== i) })
  async function save() {
    try {
      const g = Number(c.grace_min)
      if (!(Number.isInteger(g) && g >= 0 && g <= 60)) throw new Error('Grace minutes must be a whole number from 0 to 60.')
      const f = c.levels.map((x) => Number(x.from))
      if (c.levels.some((x) => !x.label.trim())) throw new Error('Give every level a name.')
      if (!(f[0] <= 5 && f[0] > f[1] && f[1] > f[2] && f[2] > 1)) throw new Error('Each level has to start higher than the one below it, between 1 and 5.')
      const clean = (list, what) => {
        const keys = new Set()
        const out = c[list].map((x) => {
          const label = x.label.trim()
          if (!label) throw new Error(`Every ${what} needs a name.`)
          let key = x.key || slug(label)
          while (keys.has(key)) key += '_2'
          keys.add(key)
          return { key, label, active: !!x.active }
        })
        if (!out.some((x) => x.active)) throw new Error(`Keep at least one ${what} active.`)
        return out
      }
      const row = { grace_min: g, levels: c.levels.map((x, i) => ({ label: x.label.trim(), from: i === 3 ? 0 : Number(x.from) })),
        wu_types: clean('wu_types', 'type'), wu_reasons: clean('wu_reasons', 'reason'), updated_at: new Date().toISOString() }
      check(await sb.from('staff_settings').update(row).eq('id', 1))
      await loadStaffCfg(true)
      setM({ ok: 'Saved.' }); load()
    } catch (e) { setM({ err: e.message }) }
  }
  const list_ = (list, what) => (
    <table className="grid pltable">
      <thead><tr><th className="left">Name</th><th>Active</th><th></th></tr></thead>
      <tbody>{c[list].map((x, i) => (
        <tr key={x.key || 'n' + i}>
          <td className="left"><input value={x.label} onChange={(e) => setL(list, i, 'label', e.target.value)} aria-label={`Name of the ${what}`} /></td>
          <td><input type="checkbox" checked={!!x.active} onChange={(e) => setL(list, i, 'active', e.target.checked)} aria-label="Active" /></td>
          <td className="nowrap"><button className="small" onClick={() => move(list, i, -1)} disabled={!i} aria-label="Move up">↑</button> <button className="small" onClick={() => move(list, i, 1)} disabled={i === c[list].length - 1} aria-label="Move down">↓</button>
            {(x.isNew || !(list === 'wu_types' ? used.t : used.r).has(x.key)) && <> <button className="small" onClick={() => drop(list, i)}>Remove</button></>}</td>
        </tr>))}</tbody>
    </table>)
  const upTo = (i) => (i === 0 ? '5.0' : `under ${c.levels[i - 1].from || '—'}`)
  return (<>
    <div className="plcard">
      <div className="plcardhead"><div><h3>Punctuality</h3><span className="small">From the Toast schedule and time clock</span></div></div>
      <div className="detailsbody">
        <div className="inline"><label>Late after (minutes past the scheduled start)<input className="num sm" type="number" min="0" max="60" step="1" value={c.grace_min} onChange={(e) => setC({ ...c, grace_min: e.target.value })} /></label></div>
        <p className="muted small">Clocking in up to this many minutes after the scheduled start counts as on time. Applies to every month shown, past months included.</p>
      </div>
    </div>
    <div className="plcard">
      <div className="plcardhead"><div><h3>Employee score levels</h3><span className="small">The level shown next to the monthly review average (1 to 5)</span></div></div>
      <div className="detailsbody">
        <table className="grid pltable">
          <thead><tr><th>Level</th><th>Name</th><th>From</th><th>Up to</th></tr></thead>
          <tbody>{c.levels.map((x, i) => (
            <tr key={i}>
              <td><span className={'band ' + LV_CLS[i]}>{i + 1}</span></td>
              <td><input value={x.label} onChange={(e) => setLv(i, 'label', e.target.value)} aria-label={`Name of level ${i + 1}`} /></td>
              <td>{i === 3 ? '1.0' : <input className="num sm" type="number" min="1" max="5" step="0.1" value={x.from} onChange={(e) => setLv(i, 'from', e.target.value)} aria-label={`Level ${i + 1} starts at`} />}</td>
              <td className="muted">{upTo(i)}</td>
            </tr>))}</tbody>
        </table>
      </div>
    </div>
    <div className="plcard">
      <div className="plcardhead"><div><h3>Write-up types</h3><span className="small">From the mildest to the most serious. A type already used can be renamed or turned off, not removed</span></div></div>
      <div className="detailsbody">{list_('wu_types', 'type')}<div className="actions"><button className="small" onClick={() => add('wu_types')}>+ Type</button></div></div>
    </div>
    <div className="plcard">
      <div className="plcardhead"><div><h3>Write-up reasons</h3><span className="small">A reason already used can be renamed or turned off, not removed</span></div></div>
      <div className="detailsbody">{list_('wu_reasons', 'reason')}<div className="actions"><button className="small" onClick={() => add('wu_reasons')}>+ Reason</button></div></div>
    </div>
    <div className="actions"><button className="primary" onClick={save}>Save employee settings</button></div>
    {m && <p className={m.err ? 'error' : 'ok'}>{m.err || m.ok}</p>}
  </>)
}
