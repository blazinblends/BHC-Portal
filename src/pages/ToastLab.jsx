// Toast Lab (master only, test): ticket times estimated from Toast orders
import React, { useEffect, useMemo, useState } from 'react'
import { sb } from '../lib.js'
import Icon from '../Icon.jsx'

const TZ = 'America/Chicago'
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('en-CA') }
const mmss = (s) => s == null || isNaN(s) ? '—' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`
const hourOf = (iso) => Number(new Date(iso).toLocaleString('en-US', { timeZone: TZ, hour: 'numeric', hour12: false })) % 24
const hourLabel = (h) => `${((h + 11) % 12) + 1} ${h < 12 ? 'AM' : 'PM'}`
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
const days = (from, to) => { const out = []; for (let d = from; d <= to && out.length < 62; d = addDays(d, 1)) out.push(d); return out }

function stats(list, target) {
  const sec = list.map((t) => t.seconds)
  return { n: sec.length, avg: sec.length ? sec.reduce((a, b) => a + b, 0) / sec.length : null, med: median(sec),
    within: sec.length ? (100 * sec.filter((s) => s <= target).length) / sec.length : null, max: sec.length ? Math.max(...sec) : null }
}

export default function ToastLab({ ref_ }) {
  const [from, setFrom] = useState(addDays(today(), -7))
  const [to, setTo] = useState(addDays(today(), -1))
  const [store, setStore] = useState('')
  const [dining, setDining] = useState('')
  const [h1, setH1] = useState('')
  const [h2, setH2] = useState('')
  const [targetMin, setTargetMin] = useState(5)
  const [rows, setRows] = useState(null)
  const [synced, setSynced] = useState(new Set())
  const [busy, setBusy] = useState('')
  const [m, setM] = useState(null)

  const load = async () => {
    setRows(null)
    const all = []
    for (let page = 0; page < 50; page++) {
      const { data, error } = await sb.from('toast_tickets').select('store_code,business_date,opened_at,started_at,seconds,items,dining_option,source')
        .gte('business_date', from).lte('business_date', to).order('store_code').order('business_date').order('order_guid').range(page * 1000, page * 1000 + 999)
      if (error) { setM({ err: error.message }); break }
      all.push(...data); if (data.length < 1000) break
    }
    // a day counts as brought once its sync included ticket times
    const { data: d } = await sb.from('toast_daily').select('store_code,business_date,ticket_source').gte('business_date', from).lte('business_date', to)
    setSynced(new Set((d || []).filter((x) => x.ticket_source).map((x) => x.business_date)))
    setRows(all)
  }
  useEffect(() => { if (from && to && from <= to) load() }, [from, to])

  const missing = days(from, to).filter((d) => !synced.has(d))
  async function bringDays(list) {
    setM(null)
    for (let i = 0; i < list.length; i++) {
      setBusy(`Bringing ${list[i]} from Toast (${i + 1} of ${list.length})…`)
      const { data, error } = await sb.functions.invoke('toast-sync', { body: { action: 'sync', date: list[i] } })
      if (error || data?.error) { let msg = data?.error || error.message; try { msg = (await error.context.json()).error || msg } catch { /* */ } setM({ err: `${list[i]}: ${msg}` }); break }
    }
    setBusy(''); load()
  }

  const target = Number(targetMin || 5) * 60
  const dinings = useMemo(() => [...new Set((rows || []).map((t) => t.dining_option).filter(Boolean))].sort(), [rows])
  const shown = (rows || []).filter((t) => {
    if (store && t.store_code !== store) return false
    if (dining && t.dining_option !== dining) return false
    const h = hourOf(t.started_at)
    if (h1 !== '' && h < Number(h1)) return false
    if (h2 !== '' && h > Number(h2)) return false
    return true
  })
  const all = stats(shown, target)
  const byStore = ref_.stores.map((s) => ({ s, st: stats(shown.filter((t) => t.store_code === s.code), target) })).filter((x) => x.st.n)
  const hours = [...new Set(shown.map((t) => hourOf(t.started_at)))].sort((a, b) => a - b)
  const byHour = hours.map((h) => ({ h, st: stats(shown.filter((t) => hourOf(t.started_at) === h), target) }))
  const worstHour = byHour.reduce((w, x) => (!w || x.st.avg > w.st.avg ? x : w), null)
  const cls = (s) => s == null ? '' : s <= target ? 'ok' : s <= target * 1.5 ? 'even' : 'bad'
  const hourOpts = Array.from({ length: 24 }, (_, h) => h)

  return (
    <section>
      <div className="row"><h2>Toast Lab · Ticket times</h2><span className="tag beta">Test</span></div>
      <p className="muted">How long orders take from the moment they reach the kitchen until every item is marked ready on the kitchen screen. Estimated from Toast orders — compare with Toast Web while we test.</p>

      <div className="ofilters">
        <div className="ofields">
          <label>From<input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>To<input type="date" value={to} min={from} max={addDays(today(), -1)} onChange={(e) => setTo(e.target.value)} /></label>
          <label>Store<select value={store} onChange={(e) => setStore(e.target.value)}><option value="">All stores</option>
            {ref_.stores.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></label>
          <label>Order type<select value={dining} onChange={(e) => setDining(e.target.value)}><option value="">All types</option>
            {dinings.map((d) => <option key={d} value={d}>{d}</option>)}</select></label>
          <label>From hour<select value={h1} onChange={(e) => setH1(e.target.value)}><option value="">Open</option>{hourOpts.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</select></label>
          <label>To hour<select value={h2} onChange={(e) => setH2(e.target.value)}><option value="">Close</option>{hourOpts.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</select></label>
          <label>Target (minutes)<input type="number" min="1" max="60" value={targetMin} onChange={(e) => setTargetMin(e.target.value)} /></label>
        </div>
      </div>

      {busy ? <p className="notice">{busy}</p> : missing.length > 0 && (
        <p className="notice">{missing.length} {missing.length === 1 ? 'day' : 'days'} in this range not brought from Toast yet. <button className="link" onClick={() => bringDays(missing)}>Bring {missing.length === 1 ? 'it' : 'them'} now</button></p>)}
      {m && <p className={m.err ? 'error' : 'ok'}>{m.err || m.ok}</p>}

      {!rows ? <p className="muted">Loading…</p> : !shown.length ? <p className="muted">No ticket times for these filters yet.</p> : <>
        <div className="plstats">
          <div className="plstat main"><span>Average ticket</span><b>{mmss(all.avg)}</b><small>{all.n.toLocaleString()} tickets</small></div>
          <div className="plstat"><span>Median</span><b>{mmss(all.med)}</b><small>half are faster</small></div>
          <div className="plstat"><span>Within {targetMin} min</span><b className={all.within < 80 ? 'bad' : ''}>{all.within.toFixed(0)}%</b><small>of tickets</small></div>
          <div className="plstat"><span>Slowest hour</span><b className="sm">{worstHour ? hourLabel(worstHour.h) : '—'}</b><small>{worstHour ? 'avg ' + mmss(worstHour.st.avg) : ''}</small></div>
        </div>

        <div className="plcard">
          <div className="plcardhead"><div><h3>By store</h3><span className="muted small">Fastest to slowest</span></div></div>
          <div className="scroll"><table className="grid pltable">
            <thead><tr><th className="left">Store</th><th>Tickets</th><th>Average</th><th>Median</th><th>Within target</th><th>Slowest</th></tr></thead>
            <tbody>{[...byStore].sort((a, b) => a.st.avg - b.st.avg).map(({ s, st }) => (
              <tr key={s.code}><td className="left"><b>{s.code}</b> · {s.name}</td><td>{st.n}</td>
                <td><span className={'spill ' + cls(st.avg)}>{mmss(st.avg)}</span></td><td>{mmss(st.med)}</td>
                <td>{st.within.toFixed(0)}%</td><td className="muted">{mmss(st.max)}</td></tr>))}</tbody>
          </table></div>
        </div>

        <div className="plcard">
          <div className="plcardhead"><div><h3>By hour</h3><span className="muted small">When the kitchen slows down</span></div></div>
          <div className="scroll"><table className="grid pltable">
            <thead><tr><th className="left">Hour</th><th>Tickets</th><th>Average</th><th className="left" style={{ width: '40%' }}></th><th>Within target</th></tr></thead>
            <tbody>{byHour.map(({ h, st }) => (
              <tr key={h}><td className="left"><b>{hourLabel(h)}</b></td><td>{st.n}</td>
                <td><span className={'spill ' + cls(st.avg)}>{mmss(st.avg)}</span></td>
                <td className="left"><span className={'hourbar ' + cls(st.avg)} style={{ width: Math.min(100, (100 * st.avg) / Math.max(...byHour.map((x) => x.st.avg))) + '%' }} /></td>
                <td>{st.within.toFixed(0)}%</td></tr>))}</tbody>
          </table></div>
        </div>
      </>}
      <p className="muted small"><Icon name="eye" size={13} /> Each ticket = first item sent to the kitchen → last item marked ready on the KDS. Orders with items never marked ready, or open more than an hour, are left out. Toast’s exact kitchen report needs its Pro plan; this estimate should be close — check it against Toast Web for a day or two.</p>
    </section>
  )
}
