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
export const GRACE = 5   // minutes after the scheduled start that still count as on time

export const LEVELS = [['verbal', 'Verbal warning'], ['written', 'Written warning'], ['final', 'Final warning'], ['suspension', 'Suspension']]
export const REASONS = [['tardiness', 'Tardiness'], ['attendance', 'Attendance / no-show'], ['conduct', 'Conduct'], ['food_safety', 'Food safety'], ['cash', 'Cash handling'], ['policy', 'Policy (phone, uniform…)'], ['other', 'Other']]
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
const avgScore = (s) => { const v = Object.values(s || {}).map(Number).filter((x) => x > 0); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null }

async function all(q) {   // page through more than 1000 rows
  const out = []
  for (let i = 0; i < 20; i++) { const { data, error } = await q().range(i * 1000, i * 1000 + 999); if (error) throw error; out.push(...data); if (data.length < 1000) break }
  return out
}

/* ── Team list ─────────────────────────────────────── */
export function TeamList({ ref_, me, readAll, myStore, isAdmin }) {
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
  }, [data, q, showOff, everyone])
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
              <td>{rv == null ? <span className="muted">—</span> : <b>{rv.toFixed(1)}</b>}</td>
              <td className={w.length ? 'below' : 'muted'}>{w.length || '—'}</td>
            </tr>))}</tbody>
        </table></div>
        <p className="muted small">On time = clocked in no more than {GRACE} min after the scheduled start in Toast. No-show = scheduled with no clock-in. Review = average of the monthly review (1–5).</p>
      </>}
    </section>
  )
}

/* ── One employee ─────────────────────────────────── */
export function Employee({ store, guid, me, ref_ }) {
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
        <div className="plstat"><span>Monthly review</span><b>{curRev ? avgScore(curRev.scores).toFixed(1) : '—'}</b><small>{curRev ? `of 5 · by ${curRev.by_name || curRev.by_email}` : 'not done for this month'}</small></div>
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
        <div className="plcardhead"><div><h3>Monthly reviews</h3><span className="muted small">{aspects.map((a) => a.name).join(' · ')} — each from 1 to 5</span></div>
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
              <td><b>{avgScore(r.scores)?.toFixed(1) ?? '—'}</b></td><td className="left muted small">{r.by_name || r.by_email}{r.comment ? <div>“{r.comment}”</div> : null}</td></tr>)}</tbody>
          </table></div>}
        </div>
      </div>

      <div className="plcard warncard">
        <div className="plcardhead"><div><h3><span aria-hidden="true">⚠</span> Warnings and write-ups</h3>
          <span className="muted small">{LEVELS.map(([k, l]) => `${wus.filter((w) => w.level === k).length} ${l.split(' ')[0].toLowerCase()}`).join(' · ')} · kept on record: can’t be changed or deleted</span></div>
          {canWrite && !wform && <button style={{ marginLeft: 'auto' }} onClick={() => setWform({ date: today(), level: 'verbal', reason: 'tardiness', description: '', witness: '', photos: [] })}>+ New write-up</button>}</div>
        <div className="detailsbody">
          {wform && <div className="reviewform">
            <div className="inline">
              <label>Date<input type="date" value={wform.date} max={today()} onChange={(x) => setWform({ ...wform, date: x.target.value })} /></label>
              <label>Type<select value={wform.level} onChange={(x) => setWform({ ...wform, level: x.target.value })}>{LEVELS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
              <label>Reason<select value={wform.reason} onChange={(x) => setWform({ ...wform, reason: x.target.value })}>{REASONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            </div>
            <label>What happened<textarea rows="3" value={wform.description} onChange={(x) => setWform({ ...wform, description: x.target.value })} placeholder="Facts: what, when, what was said, what is expected from now on" /></label>
            <label>Witness (optional)<input value={wform.witness} onChange={(x) => setWform({ ...wform, witness: x.target.value })} /></label>
            <DocPhotos store={store} paths={wform.photos} onChange={(ph) => setWform({ ...wform, photos: ph })} />
            <div className="actions"><button onClick={() => setWform(null)}>Cancel</button><button className="primary" onClick={saveWriteup}>Save write-up</button></div>
          </div>}
          {!wus.length ? !wform && <p className="muted small">No warnings or write-ups.</p> : <ol className="writeups">{wus.map((w) => (
            <li key={w.id} className={'writeup lv-' + w.level}>
              <div><span className={'lvtag lv-' + w.level}>{label(LEVELS, w.level)}</span> <b>{label(REASONS, w.reason)}</b> · {dmy(w.incident_date)}</div>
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
  async function save() {
    try {
      if (rows.some((r) => r.active && !r.name?.trim())) throw new Error('Every aspect needs a name.')
      if (!rows.some((r) => r.active)) throw new Error('Keep at least one aspect.')
      const out = rows.map((r, i) => ({ ...(r.id ? { id: r.id } : {}), name: r.name.trim(), sort: i + 1, active: !!r.active }))
      const upd = out.filter((r) => r.id), ins = out.filter((r) => !r.id)
      if (upd.length) check(await sb.from('staff_review_aspects').upsert(upd))
      if (ins.length) check(await sb.from('staff_review_aspects').insert(ins))
      setM({ ok: 'Saved. Reviews already done keep their scores.' }); load()
    } catch (e) { setM({ err: e.message }) }
  }
  return (
    <div className="plcard">
      <div className="plcardhead"><div><h3>Employee monthly review</h3><span className="muted small">The aspects the manager scores from 1 to 5 each month. Punctuality comes from Toast.</span></div></div>
      <div className="detailsbody">
        {rows.map((r, i) => (
          <div key={r.id || 'n' + i} className="inline">
            <label style={{ flex: '2 1 220px' }}>Aspect<input value={r.name} onChange={(e) => set(i, 'name', e.target.value)} /></label>
            <label className="check"><input type="checkbox" checked={r.active} onChange={(e) => set(i, 'active', e.target.checked)} /> Active</label>
          </div>))}
        <div className="actions"><button onClick={() => setRows([...rows, { name: '', active: true }])}>+ Aspect</button><button className="primary" onClick={save}>Save</button></div>
        {m && <p className={m.err ? 'error' : 'ok'}>{m.err || m.ok}</p>}
      </div>
    </div>
  )
}
