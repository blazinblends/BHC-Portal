import { ask } from '../dialog.jsx'
// Evaluations module: store scorecards from general-management visits.
import React, { useEffect, useMemo, useState } from 'react'
import Icon from '../Icon.jsx'
import { sb, check, fmtDate } from '../lib.js'
import { SearchBox } from '../pages/IngredientCost.jsx'
import Photos, { removePhotos, BUCKET } from './Photos.jsx'

const TZ = 'America/Chicago'
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })
const dmy = (d) => (d ? new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '')

// scales from the Master Copy
// total score in % (out of 100)
export function totalBand(t) {
  if (t == null || isNaN(t)) return { label: '—', cls: 'b-none' }
  if (t < 60) return { label: 'Critical', cls: 'b-bad' }
  if (t < 75) return { label: 'At risk', cls: 'b-warn' }
  if (t < 90) return { label: 'Acceptable', cls: 'b-ok' }
  return { label: 'Excellent', cls: 'b-top' }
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
  const n = (l.deviations || []).length
  if (!n && !l.checked) return null          // not reviewed yet
  return Math.max(0, 10 - n * pts)
}
export function scoreBand(s) {
  if (s == null) return { label: '', cls: 'b-none' }
  if (s <= 4) return { label: 'Poor', cls: 'b-bad' }
  if (s <= 6) return { label: 'Needs improvement', cls: 'b-warn' }
  if (s <= 8) return { label: 'Good', cls: 'b-ok' }
  return { label: 'Excellent', cls: 'b-top' }
}
const Band = ({ b }) => <span className={'band ' + b.cls}>{b.label}</span>
const partial = (scores) => {
  const done = scores.map((x) => ({ ...x, sc: lineScore(x) })).filter((x) => x.sc != null)
  return { done: done.length, of: scores.length, pct: done.reduce((t, x) => t + x.sc * Number(x.weight), 0) / 10, max: done.reduce((t, x) => t + Number(x.weight), 0) }
}

export default function Evaluations({ me, ref_, route }) {
  const [role, setRole] = useState(undefined)
  const [myStore, setMyStore] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    ;(async () => {
      try {
        const [r, s] = await Promise.all([sb.rpc('eval_role'), sb.rpc('eval_my_store')])
        setRole(check(r)); setMyStore(check(s))
      } catch (e) { setErr(e.message) }
    })()
  }, [])
  if (err) return <p className="error">{err}</p>
  if (role === undefined) return <p className="muted">Loading…</p>
  const canScore = role === 'admin' || role === 'evaluator'
  const readAll = !!role
  if (!readAll && !myStore) return <p className="notice">You have access to Evaluations, but no role yet. Ask an admin to set your role in Evaluations → Settings.</p>
  const ctx = { me, ref_, role, canScore, readAll, isAdmin: role === 'admin', myStore }

  const [sub, id] = route
  const tabs = [['list', readAll ? 'Scorecards' : 'My scorecards']]
  if (canScore) tabs.push(['new', 'New scorecard'])
  tabs.push(['trends', 'Trends'])
  if (role === 'admin') tabs.push(['settings', 'Settings'])
  const cur = sub === 'card' ? 'card' : tabs.find((t) => t[0] === sub) ? sub : 'list'
  return (
    <>
      <nav className="tabs">
        <a href="#home" className="backdesk" aria-label="Back to desktop"><Icon name="grid" /> <span>Desktop</span></a>
        {tabs.map(([k, l]) => <a key={k} href={'#eval/' + k} className={k === cur || (cur === 'card' && k === 'list') ? 'on' : ''}>{l}</a>)}
      </nav>
      {!readAll && <div className="viewbar"><Icon name="eye" /> You see your store's scorecards. You can mark them as read and leave a comment.</div>}
      <main>
        {cur === 'list' && <List {...ctx} />}
        {cur === 'new' && <NewCard {...ctx} />}
        {cur === 'card' && <Card {...ctx} id={Number(id)} />}
        {cur === 'trends' && <Trends {...ctx} />}
        {cur === 'settings' && <Settings {...ctx} />}
      </main>
    </>
  )
}

/* ── List ─────────────────────────────────────────── */
function List({ ref_, readAll, canScore, me, isAdmin }) {
  const [rows, setRows] = useState(null)
  const [store, setStore] = useState('all')
  const [status, setStatus] = useState('submitted')
  const [q, setQ] = useState('')
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState(() => { try { const m = sessionStorage.getItem('evalMsg'); sessionStorage.removeItem('evalMsg'); return m } catch { return null } })
  const load = async () => {
    try { setRows(check(await sb.from('evaluations').select('*').order('eval_date', { ascending: false }).order('id', { ascending: false }))) }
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
    && (!q || `${r.store_code} ${storeName(r.store_code)} ${r.manager_name} ${r.evaluator_name} ${r.evaluator_email} ${dmy(r.eval_date)}`.toLowerCase().includes(q.toLowerCase())))
  const draftList = rows.filter((r) => r.status === 'draft' && (isAdmin || r.evaluator_email === me.email))
  const drafts = draftList.length
  return (
    <section>
      <div className="row"><h2>{readAll ? 'Scorecards' : 'My scorecards'}</h2>
        {canScore && <a className="btn primary" href="#eval/new">+ New scorecard</a>}</div>
      {msg && <p className="ok">{msg}</p>}
      {canScore && draftList.length > 0 && <div className="draftbox">
        <h3>Open drafts ({draftList.length})</h3>
        {draftList.map((r) => (
          <div key={r.id} className="draftrow">
            <div><b>{r.store_code} · {storeName(r.store_code)}</b><div className="muted small">{dmy(r.eval_date)} · Manager: {r.manager_name || '—'}{r.evaluator_email !== me.email ? ' · By ' + (r.evaluator_name || r.evaluator_email) : ''}</div></div>
            <div className="actions"><button className="small danger" onClick={() => delDraft(r)} aria-label={'Delete draft for ' + r.store_code}><Icon name="x" size={14} /> Delete</button>
              <a className="btn small primary" href={'#eval/card/' + r.id}>Continue <Icon name="right" size={14} /></a></div>
          </div>))}
      </div>}
      {(readAll || canScore) && <div className="filters">
        {readAll && <label>Store<select value={store} onChange={(e) => setStore(e.target.value)}><option value="all">All stores</option>
          {ref_.stores.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></label>}
        {canScore && <label>Status<select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="submitted">Submitted</option><option value="draft">Drafts ({drafts})</option><option value="all">All</option></select></label>}
      </div>}
      <div className="row listtools"><SearchBox value={q} onChange={setQ} placeholder="Search store, manager, evaluator, date" /></div>
      {!shown.length && <p className="muted">No scorecards yet.</p>}
      <div className="evallist">
        {shown.map((r) => {
          const b = totalBand(pctOf(r))
          return (
            <a key={r.id} href={'#eval/card/' + r.id} className="evalrow">
              <div className={'evalscore ' + b.cls}>{r.status === 'draft' ? <span className="small">Draft</span> : pctTxt(pctOf(r), 0)}</div>
              <div className="evalmain">
                <b>{r.store_code} · {storeName(r.store_code)}</b>
                <span className="muted small">{dmy(r.eval_date)} · Manager: {r.manager_name || '—'} · By {r.evaluator_name || r.evaluator_email}</span>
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
  const [f, setF] = useState({ store: '', date: today(), manager: '' })
  const [err, setErr] = useState('')
  useEffect(() => {   // suggest the manager from the store's last scorecard
    if (!f.store) return
    sb.from('evaluations').select('manager_name').eq('store_code', f.store).not('manager_name', 'is', null).order('eval_date', { ascending: false }).limit(1)
      .then(({ data }) => { if (data?.[0]?.manager_name) setF((x) => (x.manager ? x : { ...x, manager: data[0].manager_name })) })
  }, [f.store])
  async function start() {
    try {
      if (!f.store) throw new Error('Choose the store.')
      const id = check(await sb.rpc('start_evaluation', { p_store: f.store, p_date: f.date || null, p_manager: f.manager }))
      location.hash = '#eval/card/' + id
    } catch (e) { setErr(e.message) }
  }
  return (
    <section className="narrow">
      <h2>New scorecard</h2>
      <div className="ingcard stack">
        <label>Store<select value={f.store} onChange={(e) => setF({ ...f, store: e.target.value, manager: '' })}><option value="">Choose…</option>
          {ref_.stores.filter((s) => s.active !== false).map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></label>
        <label>Visit date<input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
        <label>Store manager in charge<input value={f.manager} onChange={(e) => setF({ ...f, manager: e.target.value })} placeholder="Name of the manager being evaluated" /></label>
        <p className="muted small">The scorecard is saved as a draft while you walk the store. The store sees it only after you submit it.</p>
        <div className="actions"><button className="primary" onClick={start}>Start scorecard <Icon name="right" /></button></div>
        {err && <p className="error">{err}</p>}
      </div>
    </section>
  )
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
  if (err) return <p className="error">{err}</p>
  if (!e) return <p className="muted">Loading…</p>
  const editable = e.status === 'draft' && (e.evaluator_email === me.email || isAdmin)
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
      const { deviations, actual, period, comment, checked } = next
      check(await sb.from('evaluation_scores').update({ deviations, actual: num(actual), period: period || null, comment: comment || null, checked: !!checked, score: lineScore(next) })
        .eq('evaluation_id', id).eq('aspect_name', l.aspect_name))
      setSaving('Saved')
    } catch (x) { setSaving(''); ask.alert(x.message) }
  }
  async function setHead(patch) {
    setE({ ...e, ...patch }); setSaving('Saving…')
    try { check(await sb.from('evaluations').update(patch).eq('id', id)); setSaving('Saved') } catch (x) { setSaving(''); ask.alert(x.message) }
  }
  async function submit() {
    if (p.done < p.of) return ask.alert('Still to review:\n' + scores.filter((x) => lineScore(x) == null).map((x) => '• ' + x.aspect_name + (x.kind === 'metric' ? ' (type the actual %)' : ' (add deviations or mark No deviations)')).join('\n'))
    if (scores.some((x) => (x.deviations || []).some((d) => !d.note?.trim()))) return ask.alert('Describe every deviation (or remove the empty ones) before submitting.')
    if (!await ask.confirm(`Submit this scorecard with a total of ${p.pct.toFixed(1)}%? After this the store can see it, and only an admin can reopen it.`)) return
    try { check(await sb.rpc('submit_evaluation', { p_id: id })); load() } catch (x) { ask.alert(x.message) }
  }
  // everything saves as you type; this makes sure the last field is stored, then goes back to the list
  async function saveDraft() {
    document.activeElement?.blur?.()
    await new Promise((r) => setTimeout(r, 600))
    sessionStorage.setItem('evalMsg', 'Draft saved. You can finish it later from Scorecards → Open drafts.')
    location.hash = '#eval/list'
  }
  async function reopen() { if (await ask.confirm('Reopen this scorecard? It goes back to draft and the store stops seeing it.')) { try { check(await sb.rpc('reopen_evaluation', { p_id: id })); load() } catch (x) { ask.alert(x.message) } } }
  async function del() { if (await ask.confirm('Delete this scorecard? This can’t be undone.')) { try {
    const { data: files } = await sb.storage.from(BUCKET).list(String(id), { limit: 1000 })
    if (files?.length) await removePhotos(files.map((f) => id + '/' + f.name))
    check(await sb.from('evaluations').delete().eq('id', id))
    location.hash = '#eval/list' } catch (x) { ask.alert(x.message) } } }
  async function acknowledge() { try { check(await sb.rpc('acknowledge_evaluation', { p_id: id, p_comment: ack })); load() } catch (x) { ask.alert(x.message) } }

  return (
    <section className="narrow">
      <a href="#eval/list" className="small"><Icon name="left" size={14} /> All scorecards</a>
      <div className="row cardhead">
        <div>
          <h2>{e.store_code} · {storeName}</h2>
          <div className="muted small">{dmy(e.eval_date)} · By {e.evaluator_name || e.evaluator_email}{e.status === 'draft' ? ' · Draft' : ''}</div>
        </div>
        <div className={'bigtotal ' + totalBand(total).cls}><div>{total == null ? '—' : total.toFixed(1)}<span>%</span></div><Band b={totalBand(total)} /></div>
      </div>
      {editable ? (
        <div className="inline">
          <label>Store manager in charge<input value={e.manager_name || ''} onChange={(x) => setE({ ...e, manager_name: x.target.value })} onBlur={(x) => setHead({ manager_name: x.target.value || null })} /></label>
          <label>Visit date<input type="date" value={e.eval_date} onChange={(x) => setHead({ eval_date: x.target.value })} /></label>
        </div>
      ) : <p><b>Store manager:</b> {e.manager_name || '—'}</p>}

      <div className="aspects">
        {scores.map((l) => {
          const sc = e.status === 'submitted' && l.score != null ? Number(l.score) : lineScore(l)
          const b = scoreBand(sc)
          const devs = l.deviations || []
          const pts = Number(l.pts_per_unit ?? 1)
          return (
            <div key={l.aspect_name} id={'asp-' + l.sort} className={'aspect' + (editable ? (sc == null ? ' todo' : devs.length ? ' hasdev' : ' done') : '')}>
              <div className="aspecthead">
                <div><b>{l.aspect_name}</b> <span className="muted small">· weight {Number(l.weight)}%</span>
                  {editable && sc == null && <span className="todochip">To review</span>}</div>
                <div className={'aspectscore ' + b.cls}><div>{sc == null ? '—' : +sc.toFixed(1)}<span className="small muted">/10</span></div><Band b={b} /></div>
              </div>
              {l.description && <p className="criteria">{l.description}</p>}
              {l.kind === 'metric' ? <>
                <p className="small muted rule">Target {Number(l.target)}% · loses {pts} point{pts === 1 ? '' : 's'} per 1% over</p>
                {editable ? (
                  <div className="inline">
                    <label>Actual %<input className={'num' + (l.actual == null || l.actual === '' ? ' needs' : '')} type="number" inputMode="decimal" step="0.1" min="0" max="100" value={l.actual ?? ''}
                      onChange={(x) => saveLine(l, { actual: x.target.value }, true)} onBlur={(x) => saveLine(l, { actual: x.target.value })} /></label>
                    <label>P&amp;L month<input type="month" value={l.period || ''} onChange={(x) => saveLine(l, { period: x.target.value })} /></label>
                  </div>
                ) : <p className="metricline"><b>{l.actual != null ? Number(l.actual) + '%' : '—'}</b> vs target {Number(l.target)}%{l.period ? <span className="muted small"> · {l.period}</span> : null}
                  {l.actual != null && Number(l.actual) > Number(l.target) && <span className="down small"> · {(Number(l.actual) - Number(l.target)).toFixed(1)}% over</span>}</p>}
                {l.actual != null && l.actual !== '' && Number(l.target) - Number(l.actual) > 3 && <p className="notice small">More than 3% under target: check portions.</p>}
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
              {editable ? <textarea rows="2" placeholder="Comments (optional)" value={l.comment || ''} onChange={(x) => saveLine(l, { comment: x.target.value }, true)} onBlur={() => saveLine(l, {})} />
                : l.comment && <p className="aspectnote">{l.comment}</p>}
            </div>
          )
        })}
      </div>

      {editable ? <>
        <label>Summary for the store (optional)<textarea rows="3" value={e.summary || ''} onChange={(x) => setE({ ...e, summary: x.target.value })} onBlur={(x) => setHead({ summary: x.target.value || null })} placeholder="Main wins and what to fix before the next visit" /></label>
        <div className="submitbar">
          <div><div className={'big ' + (p.done === p.of ? totalBand(p.pct).cls + ' bandtxt' : 'pendingtxt')}>{p.done === p.of ? p.pct.toFixed(1) + '%' : `${p.of - p.done} to review`}</div>
            <div className="small muted">{p.done < p.of
              ? <span className="missing">{scores.filter((x) => lineScore(x) == null).map((x) => <button key={x.aspect_name} className="link small" onClick={() => document.getElementById('asp-' + x.sort)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>{x.aspect_name}</button>)}</span>
              : <span className="ok">Ready to submit</span>} · {saving || 'saved as a draft'}</div></div>
          <div className="actions"><button className="link small dellink" onClick={del}>Delete</button><button onClick={saveDraft}>Save draft</button>
            <button className={'primary' + (p.done < p.of ? ' notready' : '')} aria-disabled={p.done < p.of} onClick={submit}><Icon name="check" /> Submit</button></div>
        </div>
      </> : <>
        {e.summary && <div className="notice"><b>Summary:</b> {e.summary}</div>}
        {e.status === 'submitted' && <div className="ackbox">
          <h3>Store manager</h3>
          {e.ack_at ? <p className="small"><Icon name="done" size={14} /> Read by {e.ack_by} on {fmtDate(e.ack_at)}</p> : <p className="small muted">Not marked as read yet.</p>}
          {e.manager_comment && <p className="aspectnote">“{e.manager_comment}”</p>}
          {myStore === e.store_code && !canScore && <>
            <label>Your comment (optional)<textarea rows="2" value={ack} onChange={(x) => setAck(x.target.value)} placeholder="Anything you want management to know" /></label>
            <div className="actions"><button className="primary" onClick={acknowledge}><Icon name="check" /> {e.ack_at ? 'Update comment' : 'Mark as read'}</button></div>
          </>}
        </div>}
        <div className="actions noprint">
          <button onClick={() => print()}><Icon name="printer" /> Print</button>
          {isAdmin && e.status === 'submitted' && <button onClick={reopen}><Icon name="undo" /> Reopen</button>}
          {isAdmin && <button className="danger" onClick={del}><Icon name="x" /> Delete</button>}
        </div>
      </>}
    </section>
  )
}

/* ── Trends ───────────────────────────────────────── */
const PALETTE = ['#e03131', '#1971c2', '#2f9e44', '#f08c00', '#7048e8', '#0c8599', '#c2255c', '#5c940d', '#495057', '#d9480f']
function Trends({ ref_, readAll, myStore }) {
  const [rows, setRows] = useState(null)
  const [scores, setScores] = useState([])
  const [months, setMonths] = useState(12)
  const [store, setStore] = useState(readAll ? 'all' : myStore)
  const [err, setErr] = useState('')
  useEffect(() => {
    ;(async () => {
      try {
        const ev = check(await sb.from('evaluations').select('*').eq('status', 'submitted').order('eval_date'))
        setRows(ev.map((r) => ({ ...r, pct: pctOf(r) })))
        if (ev.length) setScores(check(await sb.from('evaluation_scores').select('evaluation_id, aspect_name, sort, score, weight').in('evaluation_id', ev.map((x) => x.id))))
      } catch (e) { setErr(e.message) }
    })()
  }, [])
  if (err) return <p className="error">{err}</p>
  if (!rows) return <p className="muted">Loading…</p>
  const since = months ? (() => { const d = new Date(); d.setMonth(d.getMonth() - months); return d.toLocaleDateString('en-CA') })() : '0000'
  const ev = rows.filter((r) => r.eval_date >= since && (store === 'all' || r.store_code === store))
  const stores = ref_.stores.filter((s) => ev.some((r) => r.store_code === s.code))
  const name = (c) => ref_.stores.find((s) => s.code === c)?.name || c
  const color = (c) => PALETTE[ref_.stores.findIndex((s) => s.code === c) % PALETTE.length]

  // latest per store, with change vs the one before
  const ranking = stores.map((s) => {
    const list = rows.filter((r) => r.store_code === s.code)
    const last = list[list.length - 1], prev = list[list.length - 2]
    const inPeriod = ev.filter((r) => r.store_code === s.code)
    return { s, last, prev, avg: inPeriod.reduce((t, r) => t + r.pct, 0) / inPeriod.length, n: inPeriod.length }
  }).sort((a, b) => b.last.pct - a.last.pct)

  const aspects = [...new Map(scores.map((x) => [x.aspect_name, x.sort])).entries()].sort((a, b) => a[1] - b[1]).map((x) => x[0])
  const avg = (code, asp) => {
    const ids = new Set(ev.filter((r) => r.store_code === code).map((r) => r.id))
    const xs = scores.filter((x) => ids.has(x.evaluation_id) && x.aspect_name === asp && x.score != null)
    return xs.length ? xs.reduce((t, x) => t + Number(x.score), 0) / xs.length : null
  }
  const managers = [...new Set(ev.filter((r) => r.manager_name).map((r) => r.manager_name.trim()))].map((m) => {
    const list = ev.filter((r) => (r.manager_name || '').trim() === m)
    return { m, n: list.length, avg: list.reduce((t, r) => t + r.pct, 0) / list.length, last: list[list.length - 1], stores: [...new Set(list.map((r) => r.store_code))] }
  }).sort((a, b) => b.avg - a.avg)

  return (
    <section className="analytics">
      <h2>Trends</h2>
      <div className="filters">
        <label>Period<select value={months} onChange={(e) => setMonths(Number(e.target.value))}><option value={3}>Last 3 months</option><option value={6}>Last 6 months</option><option value={12}>Last 12 months</option><option value={0}>All time</option></select></label>
        {readAll && <label>Store<select value={store} onChange={(e) => setStore(e.target.value)}><option value="all">All stores</option>{ref_.stores.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></label>}
      </div>
      {!ev.length ? <p className="muted">No submitted scorecards in this period yet.</p> : <>
        <div className="kpis">
          <div className="kpi"><div className="muted small">Scorecards</div><div className="kv">{ev.length}</div></div>
          <div className="kpi"><div className="muted small">Average score</div><div className="kv">{(ev.reduce((t, r) => t + r.pct, 0) / ev.length).toFixed(1)}%</div></div>
          <div className="kpi"><div className="muted small">Stores at risk or critical (latest)</div><div className="kv">{ranking.filter((x) => x.last.pct < 75).length}</div></div>
        </div>
        <div className="chartcard">
          <h3>Total score over time</h3>
          <Lines ev={ev} stores={stores} color={color} name={name} />
        </div>
        <div className="chartcard">
          <h3>Latest score by store</h3>
          <div className="scroll"><table className="grid">
            <thead><tr><th className="left">Store</th><th>Latest</th><th>Rating</th><th>Change</th><th>Avg (period)</th><th>Visits</th><th className="left">Manager</th></tr></thead>
            <tbody>{ranking.map(({ s, last, prev, avg: a, n }) => {
              const d = prev ? last.pct - prev.pct : null
              return <tr key={s.code}><td className="left"><i className="dot" style={{ background: color(s.code) }} /> {s.code} · {s.name}</td>
                <td className="strong"><a href={'#eval/card/' + last.id}>{pctTxt(last.pct)}</a></td><td><Band b={totalBand(last.pct)} /></td>
                <td className={d == null ? 'muted' : d >= 0 ? 'up' : 'down'}>{d == null ? '—' : (d >= 0 ? '▲ ' : '▼ ') + Math.abs(d).toFixed(1) + ' pts'}</td>
                <td>{pctTxt(a)}</td><td>{n}</td><td className="left">{last.manager_name || '—'}</td></tr>
            })}</tbody>
          </table></div>
        </div>
        <div className="chartcard">
          <h3>Average score by aspect</h3>
          <p className="muted small">Lower scores show where each store needs the most work.</p>
          <div className="scroll"><table className="grid heat">
            <thead><tr><th className="left">Aspect</th>{stores.map((s) => <th key={s.code} title={s.name}>{s.code}</th>)}</tr></thead>
            <tbody>{aspects.map((a) => <tr key={a}><td className="left">{a}</td>{stores.map((s) => { const v = avg(s.code, a); return <td key={s.code} className={'heatcell ' + scoreBand(v == null ? null : Math.round(v)).cls}>{v == null ? '' : v.toFixed(1)}</td> })}</tr>)}</tbody>
          </table></div>
        </div>
        {managers.length > 0 && <div className="chartcard">
          <h3>By manager</h3>
          <div className="scroll"><table className="grid">
            <thead><tr><th className="left">Manager</th><th>Visits</th><th>Average</th><th>Latest</th><th className="left">Store(s)</th></tr></thead>
            <tbody>{managers.map((x) => <tr key={x.m}><td className="left">{x.m}</td><td>{x.n}</td><td className="strong">{pctTxt(x.avg)}</td><td>{pctTxt(x.last.pct)}</td><td className="left">{x.stores.join(', ')}</td></tr>)}</tbody>
          </table></div>
        </div>}
      </>}
    </section>
  )
}

function Lines({ ev, stores, color, name }) {
  const [tip, setTip] = useState(null)
  const W = 900, H = 260, L = 46, R = 14, T = 12, B = 30
  const t0 = new Date(ev[0].eval_date).getTime(), t1 = Math.max(t0 + 86400000 * 7, new Date(ev[ev.length - 1].eval_date).getTime())
  const x = (d) => L + ((new Date(d).getTime() - t0) / (t1 - t0)) * (W - L - R)
  const y = (v) => T + (1 - v / 100) * (H - T - B)
  const ticks = []; { const d = new Date(t0); d.setDate(1); while (d.getTime() <= t1) { if (d.getTime() >= t0) ticks.push(new Date(d)); d.setMonth(d.getMonth() + 1) } }
  return (
    <div className="linechart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Total score over time by store">
        {[0, 20, 40, 60, 75, 90, 100].map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className={v === 75 || v === 60 ? 'gl ref' : 'gl'} /><text x={L - 6} y={y(v) + 4} textAnchor="end" className="ax">{v}%</text></g>)}
        {ticks.map((d) => <text key={+d} x={x(d)} y={H - 8} textAnchor="middle" className="ax">{d.toLocaleDateString('en-US', { month: 'short' })}</text>)}
        {stores.map((s) => {
          const pts = ev.filter((r) => r.store_code === s.code)
          return <g key={s.code}>
            <polyline fill="none" stroke={color(s.code)} strokeWidth="2.5" points={pts.map((r) => `${x(r.eval_date)},${y(r.pct)}`).join(' ')} />
            {pts.map((r) => <circle key={r.id} cx={x(r.eval_date)} cy={y(r.pct)} r="5" fill={color(s.code)} stroke="#fff" strokeWidth="1.5"
              onMouseMove={(e) => setTip({ x: e.clientX, y: e.clientY, text: `${s.code} · ${dmy(r.eval_date)}: ${r.pct.toFixed(1)}%` })} onMouseLeave={() => setTip(null)}
              onClick={() => { location.hash = '#eval/card/' + r.id }} style={{ cursor: 'pointer' }} />)}
          </g>
        })}
      </svg>
      <div className="legend">{stores.map((s) => <span key={s.code}><i style={{ background: color(s.code) }} />{s.code} · {name(s.code)}</span>)}</div>
      <p className="muted small">Dashed lines: 60% (below is Critical) and 75% (below is At risk). Tap a dot to open that scorecard.</p>
      {tip && <div className="tip" style={{ left: tip.x + 12, top: tip.y + 12 }}>{tip.text}</div>}
    </div>
  )
}

/* ── Settings (admin): aspects & weights, people & roles ───────── */
function Settings({ me }) {
  const [tab, setTab] = useState('aspects')
  return (
    <section>
      <div className="row"><h2>Settings</h2>
        <div className="seg">{[['aspects', 'Aspects & weights'], ['people', 'People & roles']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div></div>
      {tab === 'aspects' ? <Aspects /> : <People me={me} />}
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
      for (const r of rows.filter((r) => r._del && r.id && !r.locked)) check(await sb.from('eval_aspects').update({ active: false }).eq('id', r.id))
      const out = keep.map((r, i) => ({ ...(r.id ? { id: r.id } : {}), name: r.name.trim(), description: r.description || null, weight: Number(r.weight), sort: i + 1,
        active: r.locked ? true : !!r.active, kind: r.kind || 'deviations', pts_per_unit: Number(r.pts_per_unit), target: r.kind === 'metric' ? Number(r.target) : null }))
      const upd = out.filter((r) => r.id), ins = out.filter((r) => !r.id)
      if (upd.length) check(await sb.from('eval_aspects').upsert(upd))
      if (ins.length) check(await sb.from('eval_aspects').insert(ins))
      setM({ ok: 'Saved. New scorecards use these aspects; scorecards already started keep theirs.' }); load()
    } catch (e) { setM({ err: e.message }) }
  }
  return (
    <>
      <p className="muted">Food Cost and Labor % are fixed: change their target, points and weight. The other aspects can be added, removed, reordered and edited. The weights of the active aspects must add up to 100%. Changes apply to new scorecards only.</p>
      <div className="aspectedit">
        {rows.map((r, i) => r._del ? null : (
          <div key={r.id || 'n' + i} className={'ingcard' + (r.active ? '' : ' muted')}>
            <div className="inline">
              {r.locked ? <div className="lockedname"><b>{r.name}</b> <span className="role">Fixed · metric</span></div>
                : <label style={{ flex: '2 1 200px' }}>Aspect<input value={r.name} onChange={(e) => set(i, 'name', e.target.value)} placeholder="e.g. Drive-thru" /></label>}
              <label>Weight %<input className="num sm" type="number" min="0" max="100" step="any" value={r.weight} onChange={(e) => set(i, 'weight', e.target.value)} /></label>
              {!r.locked && <label className="check"><input type="checkbox" checked={r.active} onChange={(e) => set(i, 'active', e.target.checked)} /> Active</label>}
              <span className="reorder">
                <button className="small" onClick={() => move(i, -1)} aria-label={'Move ' + r.name + ' up'}>▲</button>
                <button className="small" onClick={() => move(i, 1)} aria-label={'Move ' + r.name + ' down'}>▼</button>
                {!r.locked && <button className="small danger" onClick={async () => { if (await ask.confirm(`Remove “${r.name || 'this aspect'}” from new scorecards? Past scorecards keep it.`)) set(i, '_del', true) }} aria-label={'Remove ' + r.name}><Icon name="x" size={16} /></button>}
              </span>
            </div>
            {r.kind === 'metric' ? (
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
          <button className="primary" onClick={save}><Icon name="check" /> Save</button></div>
      </div>
      {m && <p className={m.err ? 'error' : 'ok'}>{m.err || m.ok}</p>}
    </>
  )
}

function People() {
  const [users, setUsers] = useState(null)
  const [roles, setRoles] = useState({})
  const [access, setAccess] = useState(new Set())
  const [err, setErr] = useState('')
  const load = async () => {
    try {
      const [u, r, a] = await Promise.all([sb.from('app_users').select('*').order('name'), sb.from('eval_roles').select('*'), sb.from('user_modules').select('email').eq('module_key', 'evaluations')])
      setUsers(check(u)); setRoles(Object.fromEntries(check(r).map((x) => [x.email, x.role]))); setAccess(new Set(check(a).map((x) => x.email)))
    } catch (e) { setErr(e.message) }
  }
  useEffect(() => { load() }, [])
  if (err) return <p className="error">{err}</p>
  if (!users) return <p className="muted">Loading…</p>
  async function setRole(email, role) {
    try {
      if (role) check(await sb.from('eval_roles').upsert({ email, role }))
      else check(await sb.from('eval_roles').delete().eq('email', email))
      load()
    } catch (e) { ask.alert(e.message) }
  }
  const list = users.filter((u) => access.has(u.email))
  return (
    <>
      <p className="muted">People are added, and given this module, in the desktop menu → <a href="#workspace">Users &amp; Access</a>. Here you choose what each person does inside it.</p>
      <ul className="muted small">
        <li><b>Evaluator</b>: starts and scores scorecards (general management on store visits).</li>
        <li><b>Viewer</b>: sees every store's results, changes nothing (owners).</li>
        <li><b>Admin</b>: everything, plus aspects, weights and roles. Workspace admins are always Admin here.</li>
        <li><b>Store results</b>: a store account with no role sees only its own store's submitted scorecards.</li>
      </ul>
      <div className="scroll"><table className="grid">
        <thead><tr><th className="left">Person</th><th>Role in Evaluations</th></tr></thead>
        <tbody>{list.map((u) => (
          <tr key={u.email}><td className="left"><b>{u.name || u.email}</b><div className="muted small">{u.email}</div></td>
            <td>{u.is_ws_admin ? <span className="role">Admin (workspace admin)</span> : (
              <select value={roles[u.email] || ''} onChange={(e) => setRole(u.email, e.target.value)} aria-label={'Role for ' + (u.name || u.email)}>
                <option value="">{u.store_code ? `Store results (${u.store_code})` : 'No role'}</option>
                <option value="evaluator">Evaluator</option><option value="viewer">Viewer</option><option value="admin">Admin</option>
              </select>)}</td></tr>))}
        </tbody>
      </table></div>
    </>
  )
}
