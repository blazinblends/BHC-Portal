// Fry Planner (master only, test): how much chicken and fries to drop, and when, per store and hour
import { HelpTab, CardHelp } from '../Help.jsx'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { sb, check } from '../lib.js'
import { replay, nextDrop, liveFactor, demand, simulateDay } from './fryLogic.js'
import { v2Cfg, forecast2, decide2, nextDrop2, simulateDay2, scoreDrops, summary, levelOf, V2_LEVELS, V2_DEFAULTS, avgPerOrder, surgeFactor, surged, withZones, zoneCuts } from './fryEngine2.js'
import Icon from '../Icon.jsx'
import BatchTimeline from './BatchTimeline.jsx'

const TZ = 'America/Chicago'
// the business day: until 5 AM it is still the day before (the stores close at 2–4 AM)
const today = () => new Date(Date.now() - 5 * 3600e3).toLocaleDateString('en-CA', { timeZone: TZ })
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('en-CA') }
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const DAY_NAMES = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' }
const dayKey = (d) => DAYS[new Date(d + 'T12:00:00').getDay()]
const toMin = (t) => { const [h, m] = (t || '').split(':').map(Number); return isNaN(h) ? null : h * 60 + (m || 0) }
const clock = (min) => { const h = Math.floor(min / 60) % 24, m = Math.round(min % 60); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` }
const hourLabel = (h) => `${((h + 11) % 12) + 1} ${h < 12 ? 'AM' : 'PM'}`
const longDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })

// comparable days: the same weekday in the last 4 weeks (newest weighs most) and the same weekday a year ago
function plan(date) {
  const recent = [1, 2, 3, 4].map((w) => ({ d: addDays(date, -7 * w), w: 5 - w }))
  const ly = addDays(date, -364)
  const lyBase = [1, 2, 3, 4].map((w) => addDays(ly, -7 * w))
  return { recent, ly, lyBase, all: [...recent.map((x) => x.d), ly, ...lyBase] }
}

// drops: a new batch is ready each time the previous one still has `overlap`% of its life left
function drops(perHour, openMin, closeMin, cook, hold, overlap, handling, min, max) {
  const cadence = Math.max(1, hold * (1 - overlap / 100))
  const lead = cook + handling
  const rate = (t) => (perHour[Math.floor(t / 60) % 24] || 0) / 60
  const out = []
  for (let ready = openMin; ready < closeMin; ready += cadence) {
    const end = Math.min(ready + cadence, closeMin)
    let need = 0
    for (let t = ready; t < end; t += 1) need += rate(t) * Math.min(1, end - t)
    if (need < 0.05) continue
    const qty = Math.max(Math.ceil(need), min || 0)
    out.push({ drop: ready - lead, ready, qty, baskets: max ? Math.ceil(qty / max) : 1 })
  }
  return { list: out, cadence }
}

// sales history of the comparable days for one store (Toast items per hour)
function useHistory(st, P) {
  const [rows, setRows] = useState(null)
  const [have, setHave] = useState(new Set())
  const [err, setErr] = useState('')
  const load = async () => {
    if (!st) return
    setRows(null)
    const all = []
    for (let page = 0; page < 30; page++) {
      const { data, error } = await sb.from('toast_item_hours').select('business_date,hour,item_name,is_modifier,qty').eq('store_code', st.code).in('business_date', P.all).order('business_date').order('hour').order('item_name').order('is_modifier').range(page * 1000, page * 1000 + 999)   // a fixed order, or pages repeat and skip rows
      if (error) { setErr(error.message); break }
      all.push(...data); if (data.length < 1000) break
    }
    const { data: d } = await sb.from('toast_daily').select('business_date').eq('store_code', st.code).eq('items_synced', true).in('business_date', P.all)
    setHave(new Set((d || []).map((x) => x.business_date))); setRows(all)
  }
  useEffect(() => { load() }, [st?.code, P.all.join()])
  return { rows, have, load, err }
}

// order by order history of the same weekday in the last `weeks` weeks (for the new engine's forecast)
function useOrderHistory(st, date, weeks, map) {
  const [days, setDays] = useState(null)
  useEffect(() => {
    if (!st) return
    let gone = false
    setDays(null)
    ;(async () => {
      const dates = Array.from({ length: weeks }, (_, i) => addDays(date, -7 * (i + 1)))
      const { data: have } = await sb.from('toast_order_days').select('business_date').eq('store_code', st.code).in('business_date', dates)
      const ok = new Set((have || []).map((x) => x.business_date))
      const lines = []
      for (let page = 0; page < 40; page++) {
        const { data, error } = await sb.from('toast_order_lines').select('business_date,order_guid,t,item_name,qty').eq('store_code', st.code).in('business_date', [...ok]).order('business_date').order('order_guid').order('item_name').order('is_modifier').order('t').order('qty').range(page * 1000, page * 1000 + 999)
        if (error || !data) break
        lines.push(...data); if (data.length < 1000) break
      }
      const per = {}
      for (const l of lines) {
        const it = map[l.item_name]; const pc = it ? Number(l.qty) * Number(it.pieces || 0) : 0
        const k = l.business_date + '|' + l.order_guid
        per[k] ||= { d: l.business_date, t: Date.parse(l.t), n: 0 }
        per[k].t = Math.min(per[k].t, Date.parse(l.t)); per[k].n += pc
      }
      const byDay = {}
      for (const o of Object.values(per)) if (o.n > 0) (byDay[o.d] ||= []).push({ m: (o.t - dayStartMs(o.d)) / MS, n: o.n })
      if (!gone) setDays(dates.map((d, i) => ({ d, weeksAgo: i + 1, orders: byDay[d] || [] })).filter((x) => ok.has(x.d)))
    })()
    return () => { gone = true }
  }, [st?.code, date, weeks, Object.keys(map).length])
  return days
}

// forecast per hour (pieces and fry portions): last 4 same weekdays weighted 4-3-2-1, plus 20% last year scaled by trend
function buildForecast(rows, have, P, map, cfg = {}) {
  const W = [cfg.fc_w1 ?? 4, cfg.fc_w2 ?? 3, cfg.fc_w3 ?? 2, cfg.fc_w4 ?? 1].map(Number), LY = Number(cfg.fc_ly ?? 20) / 100
  const per = {}, unmapped = {}
  for (const r of rows || []) {
    const it = map[r.item_name]
    if (!it) { if (!r.is_modifier) unmapped[r.item_name] = (unmapped[r.item_name] || 0) + Number(r.qty); continue }
    const k = r.business_date
    per[k] ||= { pc: {}, fr: {} }
    per[k].pc[r.hour] = (per[k].pc[r.hour] || 0) + Number(r.qty) * Number(it.pieces || 0)
    per[k].fr[r.hour] = (per[k].fr[r.hour] || 0) + Number(r.qty) * Number(it.fries || 0)
  }
  const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0)
  const forecast = (kind) => {
    const rec = P.recent.map((x, i) => ({ ...x, w: W[i] || 0 })).filter((x) => have.has(x.d) && x.w > 0)
    const wsum = rec.reduce((a, x) => a + x.w, 0)
    const out = {}
    for (let h = 0; h < 24; h++) out[h] = wsum ? rec.reduce((a, x) => a + x.w * (per[x.d]?.[kind]?.[h] || 0), 0) / wsum : 0
    if (have.has(P.ly) && LY > 0) {
      const base = P.lyBase.filter((d) => have.has(d))
      const nowAvg = rec.length ? rec.reduce((a, x) => a + sum(per[x.d]?.[kind]), 0) / rec.length : 0
      const thenAvg = base.length ? base.reduce((a, d) => a + sum(per[d]?.[kind]), 0) / base.length : 0
      const trend = thenAvg ? nowAvg / thenAvg : 1
      for (let h = 0; h < 24; h++) out[h] = (1 - LY) * out[h] + LY * (per[P.ly]?.[kind]?.[h] || 0) * trend
    }
    return out
  }
  return { fc: forecast('pc'), ff: forecast('fr'), per, unmapped, sum }
}

// opening hours: the store's schedule, or the hours it sold the same weekday recently
function openHours(st, date, fc) {
  const hrs = st.hours?.[dayKey(date)]
  let openMin = toMin(hrs?.open), closeMin = toMin(hrs?.close), hoursFrom = 'store schedule'
  if (openMin == null || closeMin == null) {
    const sold = Object.keys(fc).map(Number).filter((h) => fc[h] > 0.3)
    openMin = sold.length ? Math.min(...sold) * 60 : 11 * 60; closeMin = sold.length ? (Math.max(...sold) + 1) * 60 : 22 * 60; hoursFrom = 'recent sales'
  }
  if (closeMin <= openMin) closeMin += 24 * 60
  return { openMin, closeMin, hoursFrom }
}

export default function FryPlanner({ ref_, reloadRef, route, storeOnly = null }) {
  // a store account only gets its own Station
  const tab = storeOnly ? 'station' : route[0] === 'settings' ? 'settings' : route[0] === 'station' ? 'station' : route[0] === 'accuracy' ? 'accuracy' : 'plan'
  const [cfg, setCfg] = useState(null)
  const [items, setItems] = useState(null)
  const reloadCfg = async () => {
    const [s, i] = await Promise.all([sb.from('fry_settings').select('*').eq('id', 1).maybeSingle(), sb.from('fry_items').select('*')])
    setCfg(s.data || {}); setItems(Object.fromEntries((i.data || []).map((x) => [x.item_name, x])))
  }
  useEffect(() => { reloadCfg() }, [])
  return (
    <>
      {!storeOnly && <nav className="tabs">
        <a href="#fryplanner/station" className={tab === 'station' ? 'on' : ''}>Station</a>
        <a href="#fryplanner" className={tab === 'plan' ? 'on' : ''}>Plan</a>
        <a href="#fryplanner/accuracy" className={tab === 'accuracy' ? 'on' : ''}>Accuracy Test</a>
        <HelpTab />
        <a href="#fryplanner/settings" className={'tabgear' + (tab === 'settings' ? ' on' : '')} title="Settings"><Icon name="settings" size={20} /> <span>Settings</span></a>
      </nav>}
      <main>
        {!cfg || !items ? <p className="muted">Loading…</p>
          : tab === 'plan' ? <Plan ref_={ref_} cfg={cfg} map={items} />
          : tab === 'station' ? <Station ref_={ref_} cfg={cfg} map={items} storeOnly={storeOnly} />
          : tab === 'accuracy' ? <Accuracy ref_={ref_} cfg={cfg} map={items} />
          : <Settings ref_={ref_} reloadRef={reloadRef} cfg={cfg} map={items} onSaved={reloadCfg} />}
      </main>
    </>
  )
}

// tenders per menu item: #1 2, #2 3, #3 2, #4 2, #5 1, #6 2, single tender 1, single slider 1; fries sold alone 1 portion
const TENDERS = { 1: 2, 2: 3, 3: 2, 4: 2, 5: 1, 6: 2 }
function guess(name) {
  const n = name.toLowerCase().trim()
  const m = n.match(/^(?:#|no\.?\s*|number\s*|combo\s*#?\s*)([1-6])(?![0-9a-z])/) || n.match(/^([1-6])\s*[-.):]/)
  if (m) return { pieces: TENDERS[m[1]], fries: 0 }
  if (/single\s*tender/.test(n) || /single\s*slider/.test(n)) return { pieces: 1, fries: 0 }
  if (/\bfries\b/.test(n)) return { pieces: 0, fries: 1 }
  return null
}

async function bring(datesToBring, setBusy, setM) {
  for (let i = 0; i < datesToBring.length; i++) {
    setBusy(`Bringing ${datesToBring[i]} from Toast (${i + 1} of ${datesToBring.length})…`)
    const { data, error } = await sb.functions.invoke('toast-sync', { body: { action: 'sync', date: datesToBring[i] } })
    if (error || data?.error) { let msg = data?.error || error.message; try { msg = (await error.context.json()).error || msg } catch { /* */ } setM({ err: `${datesToBring[i]}: ${msg}` }); break }
  }
  setBusy('')
}

function Plan({ ref_, cfg, map }) {
  const linked = ref_.stores.filter((s) => s.toast_guid && s.active)
  const [store, setStore] = useState(() => { try { return localStorage.getItem('fryStore') || '' } catch { return '' } })
  const [date, setDate0] = useState(() => { try { return sessionStorage.getItem('fryPlanDate') || addDays(today(), 1) } catch { return addDays(today(), 1) } })
  const setDate = (d) => { setDate0(d); try { sessionStorage.setItem('fryPlanDate', d) } catch { /* */ } }
  const [busy, setBusy] = useState('')
  const [m, setM] = useState(null)
  const st = linked.find((s) => s.code === store) || linked[0]
  const P = useMemo(() => plan(date), [date])

  const { rows, have, load, err } = useHistory(st, P)
  const c2 = v2Cfg(cfg)
  const hist2 = useOrderHistory(st, date, c2.weeks, map)
  useEffect(() => { try { if (st) localStorage.setItem('fryStore', st.code) } catch { /* */ } }, [st?.code])

  if (!linked.length) return <p className="notice">Link the stores to Toast first (menu → Integrations).</p>
  const yesterday = addDays(today(), -1)
  const missing = P.all.filter((d) => d <= yesterday && !have.has(d))

  const { fc, ff, per, unmapped, sum } = buildForecast(rows, have, P, map, cfg)
  const lastWeek = per[P.recent[0].d]
  const { openMin, closeMin, hoursFrom } = openHours(st, date, fc)
  const fryD = drops(ff, openMin, closeMin, +cfg.fries_cook, +cfg.fries_hold, +cfg.fries_overlap, +cfg.handling, +cfg.fries_min, null)
  // chicken: the new engine — order-level forecast, and the batches it would ask for if the day sells as forecast
  const f2 = hist2 && hist2.length ? forecast2(hist2, c2) : null
  const pcRate = (m) => (m < openMin || m >= closeMin) ? 0 : f2 ? (f2[Math.floor(m)] || 0) : (fc[Math.floor(m / 60) % 24] || 0) / 60
  const pc = {}, planned = []
  {
    let bs = [], owed = 0, lastDrop = 0
    const M = 60e3, rate = (T) => pcRate(T / M)
    const c2z = withZones(c2, hist2, rate, hist2 && hist2.length ? avgPerOrder(hist2) : null)
    for (let m = openMin - (c2.cook + c2.handling); m < closeMin; m++) {
      const T = m * M
      if (m >= openMin) { const h = Math.floor(m / 60) % 24; pc[h] = (pc[h] || 0) + pcRate(m) }
      const d = decide2({ now: T, batches: bs, owed, rate, c: c2z, openAt: openMin * M, closeAt: closeMin * M, lastDrop })
      if (d.qty > 0) { bs.push({ qty: d.qty, left: d.qty, drop: T, ready: T + (c2.cook + c2.handling) * M, exp: T + (c2.cook + c2.handling + c2.hold) * M }); planned.push({ t: m, ready: m + c2.cook + c2.handling, qty: d.qty }); lastDrop = T }
      let q = owed + rate(T)   // what is owed plus a minute of expected sales, oldest chicken first
      for (const b of bs.sort((a, b) => a.exp - b.exp)) { if (q <= 0) break; if (b.ready > T || b.left <= 0) continue; const k = Math.min(b.left, q); b.left -= k; q -= k }
      owed = q; bs = bs.filter((b) => b.exp > T + M)
    }
  }
  const hours = []; for (let h = Math.floor(openMin / 60); h < Math.ceil(closeMin / 60); h++) hours.push(h % 24)
  // demand zone of each hour (middle of the hour), from the same forecast the engine uses
  const pz = withZones(c2, hist2, (T) => pcRate(T / 60e3), hist2 && hist2.length ? avgPerOrder(hist2) : null)
  const zoneH = {}
  if (pz.zoneAt) for (let h = Math.floor(openMin / 60); h < Math.ceil(closeMin / 60); h++) zoneH[h % 24] = pz.zoneAt((h * 60 + 30) * 60e3)
  const maxPc = Math.max(1, ...hours.map((h) => pc[h] || 0))
  const byHour = (list, key) => { const o = {}; for (const d of list) { const h = Math.floor(d[key] / 60) % 24; (o[h] ||= { n: 0, q: 0 }); o[h].n++; o[h].q += d.qty } return o }
  const chH = byHour(planned, 't'), frH = byHour(fryD.list, 'ready')
  const pcTotal = Object.values(pc).reduce((a, b) => a + b, 0), plTotal = planned.reduce((a, d) => a + d.qty, 0)
  const topUnmapped = Object.entries(unmapped).sort((a, b) => b[1] - a[1]).slice(0, 5)
  const basket = (p) => cfg.fries_per_basket ? `${(p / cfg.fries_per_basket).toFixed(1)} basket${p / cfg.fries_per_basket > 1.05 ? 's' : ''}` : ''
  const noData = !P.recent.some((x) => have.has(x.d))

  return (
    <section>
      <div className="row"><h2>Fry Planner</h2><span className="tag beta">Test</span></div>
      <div className="ofilters"><div className="ofields">
        <label>Store<select value={st.code} onChange={(e) => setStore(e.target.value)}>{linked.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></label>
        <label>Day<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <span className="muted small" style={{ alignSelf: 'flex-end', paddingBottom: 10 }}>{longDate(date)} · open {clock(openMin)} – {clock(closeMin)} <span className="muted">({hoursFrom})</span></span>
      </div></div>

      {busy ? <p className="notice">{busy}</p> : missing.length > 0 && (
        <p className="notice">The plan uses {P.all.length} past days; {missing.length} not brought from Toast yet. They come in automatically within the hour. <button className="link" onClick={async () => { setM(null); await bring(missing, setBusy, setM); load() }}>Bring them now</button> <span className="muted small">(about {Math.ceil(missing.length * 0.3)} min)</span></p>)}
      {(m || err) && <p className={m?.ok ? 'ok' : 'error'}>{m?.err || m?.ok || err}</p>}
      {topUnmapped.length > 0 && !noData && <p className="notice small">Items sold without pieces or fries set: {topUnmapped.map(([n]) => n).join(', ')}{Object.keys(unmapped).length > 5 ? '…' : ''}. <a href="#fryplanner/settings">Set them in Settings</a></p>}

      {!rows ? <p className="muted">Loading…</p> : noData ? <p className="muted">No sales history for this store and weekday yet. Bring the days above.</p> : <>
        <div className="plstats">
          <div className="plstat main"><span>Chicken</span><b>{Math.round(pcTotal)}</b><small>pieces forecast · new engine{f2 ? '' : ' (hourly forecast: no order history)'}</small></div>
          <div className="plstat"><span>Chicken batches</span><b>{planned.length}</b><small>{Math.round(plTotal)} pcs · about {planned.length ? (plTotal / planned.length).toFixed(1) : '—'} per batch · buffer {c2.z}</small></div>
          <div className="plstat"><span>Fries</span><b>{Math.round(sum(ff))}</b><small>portions{cfg.fries_per_basket ? ' · ' + basket(sum(ff)) : ''}</small></div>
          <div className="plstat"><span>Last week</span><b>{lastWeek ? Math.round(sum(lastWeek.pc)) : '—'}</b><small>pieces sold {P.recent[0].d.slice(5)}</small></div>
        </div>

        <div className="plcard">
          <div className="plcardhead"><div><h3>Hour by hour</h3><span className="muted small">From opening to closing · chicken batches the new engine would drop if the day sells as forecast (in the store it decides minute by minute)</span></div></div>
          <div className="scroll"><table className="grid pltable">
            <thead><tr><th className="left">Hour</th><th>Chicken pcs</th><th className="left" style={{ width: '28%' }}></th><th>Chicken batches</th><th>Last week</th><th>Fries</th><th>Fries drops</th></tr></thead>
            <tbody>{hours.map((h) => (
              <tr key={h} className={zoneH[h] && zoneH[h] !== 'normal' ? 'zonerow-' + zoneH[h] : ''}><td className="left"><b>{hourLabel(h)}</b>{zoneH[h] && zoneH[h] !== 'normal' && <span className="muted small"> · {zoneH[h]}</span>}</td><td><b>{Math.round(pc[h] || 0)}</b></td>
                <td className="left"><span className="hourbar ok" style={{ width: (100 * (pc[h] || 0)) / maxPc + '%' }} /></td>
                <td>{chH[h] ? <><b>{chH[h].n}</b> <span className="muted small">· {Math.round(chH[h].q)} pcs</span></> : <span className="muted">—</span>}</td>
                <td className="muted">{lastWeek ? Math.round(lastWeek.pc[h] || 0) : '—'}</td><td>{Math.round(ff[h] || 0)}</td>
                <td>{frH[h] ? <><b>{frH[h].n}</b> <span className="muted small">· {Math.round(frH[h].q)}</span></> : <span className="muted">—</span>}</td></tr>))}</tbody>
          </table></div>
        </div>
      </>}
      <p className="muted small">Chicken (new engine) = each order of the same weekday in the last {c2.weeks} weeks, the newest counting most, big orders trimmed, smoothed ±{c2.smooth} min. Fries = the hourly forecast (last 4 weeks + 20% of last year).</p>
    </section>
  )
}

function DropCard({ title, sub, list, unit, maxNote, basket }) {
  const byHour = {}
  for (const d of list) (byHour[Math.floor(d.ready / 60) % 24] ||= []).push(d)
  return (
    <div className="plcard">
      <div className="plcardhead"><div><h3>{title}</h3><span className="muted small">{sub}</span></div></div>
      <div className="scroll"><table className="grid pltable droptable">
        <thead><tr><th className="left">Drop at</th><th className="left">Ready</th><th>{unit === 'pcs' ? 'Pieces' : 'Portions'}</th></tr></thead>
        <tbody>{Object.entries(byHour).map(([h, ds]) => (
          <React.Fragment key={h}>
            <tr className="hourrow"><td colSpan="3">{hourLabel(Number(h))} · {ds.reduce((a, d) => a + d.qty, 0)} {unit}</td></tr>
            {ds.map((d, i) => (
              <tr key={i}><td className="left"><b>{clock(d.drop)}</b></td><td className="left muted">{clock(d.ready)}</td>
                <td><b>{d.qty}</b>{maxNote && d.baskets > 1 ? <span className="muted small"> · {d.baskets} baskets</span> : basket ? <span className="muted small"> {basket(d.qty)}</span> : null}</td></tr>))}
          </React.Fragment>))}</tbody>
      </table></div>
    </div>
  )
}

// Settings: one line on what each parameter does (the ? next to it)
const FRY_TIPS = {
 "chicken_cook": "Minutes the chicken takes in the fryer.",
 "handling": "Seconds from the fryer to the warmer: draining and carrying the batch. Added to the time until the chicken is ready and to its time in the warmer.",
 "chicken_breading_sec": "Seconds to bread the chicken before it goes in the fryer. The new engine calls each drop this much earlier. 0 = not counted.",
 "chicken_hold": "Longest a piece may stay in the warmer. After that it is thrown away.",
 "chicken_min": "The smallest batch the station will ask for.",
 "chicken_fryers": "How many fryers cook chicken.",
 "chicken_baskets": "Baskets in each chicken fryer.",
 "chicken_max": "Pieces that fit in one basket. With fryers and baskets, it sets the biggest drop.",
 "confirm_grace": "If the cook drops a batch and doesn’t tap Cooked, after these minutes the station counts it in the warmer anyway.",
 "fries_cook": "Minutes the fries take in the fryer.",
 "fries_hold": "Longest fries may stay in the warmer before they are thrown away.",
 "fries_overlap": "How much of a drop’s hold time the next drop overlaps it, so fresh fries are ready before the old ones run out.",
 "fries_trigger": "A new drop of fries is asked for when this % of the current one is sold.",
 "fries_min": "The smallest drop of fries the station will ask for.",
 "fries_fryers": "How many fryers cook fries.",
 "fries_baskets": "Baskets in each fries fryer.",
 "fries_per_basket": "Portions of fries in one basket.",
 "v2_weeks": "The forecast uses the same weekday of this many past weeks.",
 "v2_halflife": "Older weeks count less: every this many weeks a week counts half as much.",
 "v2_big": "A big order (catering) counts in full up to this many pieces, so one order doesn’t inflate the forecast.",
 "v2_big_pct": "Above that size, only this % of the extra pieces counts in the forecast.",
 "v2_smooth": "Spreads each past sale over this many minutes before and after, for a smoother forecast curve.",
 "v2_cover": "Each batch is sized to cover the expected sales for this many minutes after it is ready.",
 "v2_gap": "The station never asks for two drops closer than this.",
 "v2_slots": "Most batches allowed in the warmer at the same time.",
 "v2_phi": "How much sales jump around the forecast. Higher: more safety chicken is kept ready.",
 "v2_surge_win": "Minutes of recent orders the surge looks at.",
 "v2_surge_trig": "The surge turns on when orders in that window are this many times what the forecast expected. It counts orders, not pieces.",
 "v2_surge_str": "How much of the extra demand is added to the plan while the surge is on.",
 "v2_surge_cap": "The plan can go up to this many times the forecast, at most.",
 "v2_surge_ahead": "Minutes ahead that the raised plan covers.",
 "v2_surge_stay": "The surge stays on this long after orders slow down, so it doesn’t switch on and off.",
 "v2_cto_below": "When fewer orders than this are expected per hour, chicken is cooked to order instead of kept in the warmer.",
 "chicken_overlap": "Current engine: how much of a batch’s hold time the next batch overlaps it.",
 "chicken_before": "Current engine: a new batch is asked for this many minutes before the one in the warmer expires.",
 "chicken_trigger": "Current engine: a new batch is asked for when this % of the one in the warmer is sold.",
 "drop_gap": "Current engine: the station never asks for two drops closer than this.",
 "live_window": "Current engine: minutes of recent sales it compares with the forecast.",
 "live_warmup": "Current engine: it doesn’t adjust until this long after opening.",
 "live_up": "Current engine: when selling above the forecast, the plan follows this % of the difference.",
 "live_down": "Current engine: when selling below the forecast, the plan follows this % of the difference.",
 "live_floor": "Current engine: the adjusted plan never goes below this % of the forecast.",
 "live_cap": "Current engine: the adjusted plan never goes above this % of the forecast.",
 "live_min_expected": "Current engine: it only adjusts once the forecast expected at least this many pieces so far.",
 "fc_w1": "Current engine forecast: how much last week counts.",
 "fc_w2": "Current engine forecast: how much 2 weeks ago counts.",
 "fc_w3": "Current engine forecast: how much 3 weeks ago counts.",
 "fc_w4": "Current engine forecast: how much 4 weeks ago counts.",
 "fc_ly": "Current engine forecast: how much the same day last year counts, in %."
}

function Settings({ ref_, reloadRef, cfg, map, onSaved }) {
  const [cuts, setCuts] = useState(null)
  useEffect(() => { sb.rpc('fry_zone_cuts').then(({ data }) => setCuts(data || [])) }, [])
  const [c, setC] = useState(cfg)
  const [sold, setSold] = useState(null)
  const [edit, setEdit] = useState({})
  const [q, setQ] = useState('')
  const [m, setM] = useState(null)
  const [busy, setBusy] = useState('')
  const c2 = v2Cfg(c)
  useEffect(() => { (async () => {
    const { data, error } = await sb.rpc('fry_item_totals', { p_from: addDays(today(), -35) })
    if (error) { setM({ err: error.message }); setSold([]); return }
    const agg = {}
    for (const r of data) agg[r.item_name] = { name: r.item_name, qty: Number(r.qty), mod: r.is_modifier }
    const list = Object.values(agg).sort((a, b) => b.qty - a.qty)
    setSold(list)
    const sug = {}
    for (const x of list) { if (map[x.name] || x.mod) continue; const g = guess(x.name); if (g) sug[x.name] = { ...g, auto: true } }
    if (Object.keys(sug).length) setEdit((e) => ({ ...sug, ...e }))
  })() }, [])
  const val = (n, k) => edit[n]?.[k] ?? map[n]?.[k] ?? ''
  const setVal = (n, k, v) => setEdit({ ...edit, [n]: { ...(edit[n] || {}), [k]: v } })
  async function saveCfg() {
    try {
      const num = (v) => v === '' || v == null ? null : Number(v)
      const keys = ['chicken_cook', 'chicken_hold', 'chicken_overlap', 'chicken_min', 'chicken_max', 'chicken_before', 'chicken_trigger', 'chicken_fryers', 'chicken_baskets',
        'fries_cook', 'fries_hold', 'fries_overlap', 'fries_min', 'fries_per_basket', 'fries_trigger', 'fries_fryers', 'fries_baskets', 'handling', 'chicken_breading_sec', 'drop_gap', 'confirm_grace',
        'live_window', 'live_warmup', 'live_up', 'live_down', 'live_floor', 'live_cap', 'live_min_expected', 'fc_w1', 'fc_w2', 'fc_w3', 'fc_w4', 'fc_ly',
        'v2_z', 'v2_z_slow', 'v2_z_normal', 'v2_z_busy', 'v2_cover', 'v2_gap', 'v2_slots', 'v2_weeks', 'v2_halflife', 'v2_big', 'v2_big_pct', 'v2_smooth', 'v2_phi',
        'v2_surge_win', 'v2_surge_trig', 'v2_surge_str', 'v2_surge_cap', 'v2_surge_ahead', 'v2_surge_stay', 'v2_cto_below']
      const req = { chicken_trigger: 50, fries_trigger: 50, chicken_fryers: 1, chicken_baskets: 2, fries_fryers: 1, fries_baskets: 2, confirm_grace: 2, live_window: 60, live_warmup: 20, live_up: 60,
        live_down: 60, live_floor: 60, live_cap: 160, live_min_expected: 6, fc_w1: 4, fc_w2: 3, fc_w3: 2, fc_w4: 1, fc_ly: 20,
        v2_z: V2_DEFAULTS.z, v2_cover: V2_DEFAULTS.cover, v2_gap: V2_DEFAULTS.gap, v2_slots: V2_DEFAULTS.slots, v2_weeks: V2_DEFAULTS.weeks, v2_halflife: V2_DEFAULTS.halflife,
        v2_big: V2_DEFAULTS.big, v2_big_pct: V2_DEFAULTS.bigPct, v2_smooth: V2_DEFAULTS.smooth, v2_phi: V2_DEFAULTS.phi,
        v2_surge_win: V2_DEFAULTS.surgeWin, v2_surge_trig: V2_DEFAULTS.surgeTrig, v2_surge_str: V2_DEFAULTS.surgeStr, v2_surge_cap: V2_DEFAULTS.surgeCap, v2_surge_ahead: V2_DEFAULTS.surgeAhead, v2_surge_stay: V2_DEFAULTS.surgeStay, v2_cto_below: V2_DEFAULTS.ctoBelow }
      const row = { id: 1, chicken_skip_small: c.chicken_skip_small !== false, v2_surge: c.v2_surge !== false, v2_zones: c.v2_zones === true || c.v2_zones === 'true', station_stores: c.station_stores || ['BHC002'], station_chicken: c.station_chicken || ['BHC002'], station_fries: c.station_fries || [], v2_mode: ['off', 'shadow', 'live'].includes(c.v2_mode) ? c.v2_mode : 'shadow' }
      for (const k of keys) row[k] = num(c[k]) ?? req[k] ?? null
      // allowed ranges, so a typo can't break the plan (e.g. Highest below 100%)
      const RANGE = { chicken_cook: [1, 20], chicken_hold: [5, 60], chicken_overlap: [0, 90], chicken_min: [1, 20], chicken_max: [1, 60], chicken_before: [0, 30], chicken_trigger: [10, 100],
        chicken_fryers: [1, 6], chicken_baskets: [1, 4], fries_cook: [1, 15], fries_hold: [2, 30], fries_overlap: [0, 90], fries_min: [1, 20], fries_trigger: [10, 100], handling: [0, 5],   // minutes (typed in seconds: 0–300)
        chicken_breading_sec: [0, 180],
        drop_gap: [0, 30], confirm_grace: [0, 10], live_window: [10, 240], live_warmup: [0, 120], live_up: [0, 100], live_down: [0, 100], live_floor: [10, 100], live_cap: [100, 300],
        live_min_expected: [1, 50], fc_w1: [0, 10], fc_w2: [0, 10], fc_w3: [0, 10], fc_w4: [0, 10], fc_ly: [0, 50],
        v2_z: [0, 4], v2_z_slow: [0, 4], v2_z_normal: [0, 4], v2_z_busy: [0, 4], v2_cover: [0, 30], v2_gap: [0, 30], v2_slots: [1, 4], v2_weeks: [2, 12], v2_halflife: [1, 12], v2_big: [1, 40], v2_big_pct: [0, 100], v2_smooth: [0, 120], v2_phi: [1, 15],
        v2_surge_win: [15, 180], v2_surge_trig: [1.1, 5], v2_surge_str: [0, 100], v2_surge_cap: [1, 5], v2_surge_ahead: [5, 120], v2_surge_stay: [0, 120], v2_cto_below: [0, 30] }
      const bad = []
      for (const [k, [lo, hi]] of Object.entries(RANGE)) if (row[k] != null && (row[k] < lo || row[k] > hi)) bad.push(`${k.replace(/_/g, ' ')}: ${lo}–${hi}`)
      if (row.fc_w1 + row.fc_w2 + row.fc_w3 + row.fc_w4 <= 0) bad.push('at least one week needs weight')
      if (bad.length) throw new Error('Out of range — ' + bad.join(' · '))
      check(await sb.from('fry_settings').upsert(row))
      setM({ ok: 'Frying settings saved.' }); onSaved()
    } catch (e) { setM({ err: e.message }) }
  }
  async function saveItems() {
    try {
      const rows = Object.entries(edit).map(([n, v]) => ({ item_name: n, pieces: Number(v.pieces ?? map[n]?.pieces ?? 0) || 0, fries: Number(v.fries ?? map[n]?.fries ?? 0) || 0, updated_at: new Date().toISOString() }))
      if (rows.length) check(await sb.from('fry_items').upsert(rows))
      setEdit({}); setM({ ok: `${rows.length} item(s) saved.` }); onSaved()
    } catch (e) { setM({ err: e.message }) }
  }
  async function hoursFromToast() {
    setBusy('hours'); setM(null)
    const { data, error } = await sb.functions.invoke('toast-sync', { body: { action: 'hours' } })
    setBusy('')
    if (error || data?.error) return setM({ err: data?.error || error.message })
    const bad = (data.stores || []).filter((x) => x.error)
    await reloadRef(); setM(bad.length ? { err: `Hours saved for ${data.stores.length - bad.length} stores. Not found for: ${bad.map((x) => x.store_code).join(', ')}` } : { ok: 'Opening hours brought from Toast.' })
  }
  async function setHour(code, day, k, v) {
    const s = ref_.stores.find((x) => x.code === code)
    const hours = { ...(s.hours || {}), [day]: { ...(s.hours?.[day] || {}), [k]: v } }
    try { check(await sb.from('stores').update({ hours }).eq('code', code)); await reloadRef() } catch (e) { setM({ err: e.message }) }
  }
  // a setting kept in minutes, typed in seconds
  const secField = (k, label) => <label>{label}<span className="unitin"><input type="number" min="0" step="any" value={c[k] === '' || c[k] == null ? '' : Math.round(Number(c[k]) * 60 * 100) / 100} onChange={(e) => setC({ ...c, [k]: e.target.value === '' ? '' : Number(e.target.value) / 60 })} /><i>sec</i></span></label>
  const field = (k, label, unit) => <label>{label}<span className="unitin"><input type="number" min="0" step="any" value={c[k] ?? ''} onChange={(e) => setC({ ...c, [k]: e.target.value })} />{unit && <i>{unit}</i>}</span></label>
  const cad = (h, o) => Math.max(1, Number(h) * (1 - Number(o) / 100))
  const num = (n, k) => Number(val(n, k)) || 0
  const step = (n, k, d) => setVal(n, k, Math.max(0, num(n, k) + d))
  const list = (sold || []).filter((x) => (!x.mod || /tender/i.test(x.name)) && (!q || x.name.toLowerCase().includes(q.toLowerCase())))
  const groups = { check: [], counted: [], off: [] }
  for (const x of list) {
    const set = map[x.name] || edit[x.name]
    if (!set) groups.check.push(x)
    else if (num(x.name, 'pieces') > 0 || num(x.name, 'fries') > 0) groups.counted.push(x)
    else groups.off.push(x)
  }
  const changed = Object.keys(edit).length
  const suggested = Object.values(edit).filter((v) => v.auto).length
  const card = (x) => (
    <div key={x.name} className={'itemcard' + (edit[x.name] ? ' changed' : '')}>
      <div className="itemname"><b>{x.name}</b><span className="muted small">{x.mod ? 'add-on · ' : ''}{Math.round(x.qty)} sold</span></div>
      <div className="itemfields">
        <div><span>Tenders</span><div className="mini"><button onClick={() => step(x.name, 'pieces', -1)}>−</button><b>{num(x.name, 'pieces')}</b><button onClick={() => step(x.name, 'pieces', 1)}>+</button></div></div>
        <div><span>Fries</span><div className="mini"><button onClick={() => step(x.name, 'fries', -1)}>−</button><b>{num(x.name, 'fries')}</b><button onClick={() => step(x.name, 'fries', 1)}>+</button></div></div>
      </div>
      {num(x.name, 'pieces') > 0 || num(x.name, 'fries') > 0
        ? <button className="itemoff" onClick={() => setEdit({ ...edit, [x.name]: { pieces: 0, fries: 0 } })}>Don't count</button>
        : map[x.name] && !edit[x.name] && <span className="muted small">Use + to count it</span>}
    </div>)
  const stores = ref_.stores.filter((s) => s.toast_guid && s.active)
  return (
    <section>
      <h2 className="settingstitle"><Icon name="settings" size={24} /> Settings</h2>
      {m && <p className={m.err ? 'error' : 'ok'}>{m.err || m.ok}</p>}
      <h3 className="sethead">1 · How the station decides</h3>
      <div className="plcard">
        <div className="plcardhead"><div><h3>Stores using the station</h3><span className="small">Access: the store account sees its own Fry Station on its home page. Chicken and Fries: the parts of the station it shows.</span></div></div>
        <div className="detailsbody">
          <table className="grid pltable">
            <thead><tr><th>Store</th><th>Access</th><th>Chicken</th><th>Fries</th></tr></thead>
            <tbody>{(ref_.stores || []).filter((x) => x.toast_guid && x.active).map((x) => {
              const flip = (k, dflt) => (e) => { const v = c[k] || dflt; setC({ ...c, [k]: e.target.checked ? [...v.filter((y) => y !== x.code), x.code] : v.filter((y) => y !== x.code) }) }
              return (
                <tr key={x.code}>
                  <td>{x.code} · {x.name}</td>
                  <td><input type="checkbox" aria-label={`Access for ${x.name}`} checked={(c.station_stores || ['BHC002']).includes(x.code)} onChange={flip('station_stores', ['BHC002'])} /></td>
                  <td><input type="checkbox" aria-label={`Chicken for ${x.name}`} checked={(c.station_chicken || ['BHC002']).includes(x.code)} onChange={flip('station_chicken', ['BHC002'])} /></td>
                  <td><input type="checkbox" aria-label={`Fries for ${x.name}`} checked={(c.station_fries || []).includes(x.code)} onChange={flip('station_fries', [])} /></td>
                </tr>)
            })}</tbody>
          </table>
        </div>
      </div>
      <div className="plcard">
        <div className="plcardhead"><div><h3>Chicken engine<CardHelp title="Chicken engine" items={[["Chicken engine", "The engine that tells the cook when and how much chicken to drop. The new engine plans from the forecast and a safety buffer; the current one replaces batches as they sell."], ["Current engine only", "Drops when the warmer runs low against the hourly forecast and today’s sales."], ["Current + new in the background", "The station follows the current engine; the new one shows what it would do, and the Accuracy Test compares both."], ["New engine drives the station", "The cook follows the new engine."]]} /></h3><span className="muted small">Which engine tells the cook when and how much chicken to drop. Fries always use the current engine.</span></div></div>
        <div className="detailsbody">
          <div className="enginepick">
            {[['off', 'Current engine only', 'Drops when the warmer is running low against the hourly forecast and today\'s sales.'],
              ['shadow', 'Current engine + new one in the background', 'The station follows the current engine. The new one shows what it would do next to it, and the Accuracy Test compares both. Nothing changes for the cook.'],
              ['live', 'New engine drives the station', 'The station follows the new engine. The current one is shown next to it for comparison.']].map(([v, t1, t2]) => (
              <label key={v} className={'engineopt' + (c2.mode === v ? ' on' : '')}><input type="radio" name="v2mode" checked={c2.mode === v} onChange={() => setC({ ...c, v2_mode: v })} />
                <span><b>{t1}</b><small>{t2}</small></span></label>))}
          </div>
          {c2.mode === 'live' && cfg.v2_mode !== 'live' && <p className="notice small">Saving this switches the chicken at every store to the new engine.</p>}
        </div>
      </div>

      <div className="plcard">
        <div className="plcardhead"><div><h3>Safety buffer<CardHelp title="Safety buffer" items={[["Buffer", "Extra chicken kept ready above the forecast. More buffer: fewer customers wait, more chicken thrown away. Less buffer: the opposite."]]} /> <span className="tag beta">new engine</span></h3><span className="muted small">Extra chicken kept ready for sales above the forecast. More buffer: fewer customers wait, more chicken thrown away.</span></div></div>
        <div className="detailsbody">
          <div className="knob">
            <span className="knobend">Less waste</span>
            <input type="range" min="0" max="2" step="0.25" value={c2.z} onChange={(e) => setC({ ...c, v2_z: e.target.value })} aria-label="Safety buffer" />
            <span className="knobend">Fewer waits</span>
          </div>
          <div className="knobread">
            <div><span>Buffer</span><b>{Number(c2.z).toFixed(2)}</b></div>
            <div><span>Orders waiting over 2 min</span><b>≈ {Math.round(levelOf(c2.z).wait)}%</b><small>1 in {Math.max(1, Math.round(100 / levelOf(c2.z).wait))}</small></div>
            <div><span>Chicken thrown away</span><b>≈ {Math.round(levelOf(c2.z).waste)}%</b><small>of what is cooked</small></div>
          </div>
          <div className="scroll"><table className="grid pltable knobtable">
            <thead><tr><th className="left">Buffer</th>{V2_LEVELS.map((l) => <th key={l.z} className={l.z === Number(c2.z) ? 'on' : ''}>{l.z}</th>)}</tr></thead>
            <tbody>
              <tr><td className="left">Wait over 2 min</td>{V2_LEVELS.map((l) => <td key={l.z} className={l.z === Number(c2.z) ? 'on' : ''}>{l.wait}%</td>)}</tr>
              <tr><td className="left">Thrown away</td>{V2_LEVELS.map((l) => <td key={l.z} className={l.z === Number(c2.z) ? 'on' : ''}>{l.waste}%</td>)}</tr>
            </tbody></table></div>
          <p className="muted small">Measured at Ryan St over Nov 21 – Dec 20, 2026 with the kitchen below. A busier store throws away less at the same buffer. Check any day in the Accuracy Test.</p>
        </div>
      </div>

      <h3 className="sethead">2 · The kitchen</h3>
      <div className="frygrid">
        <div className="plcard">
          <div className="plcardhead"><div><h3>Chicken<CardHelp title="Chicken" items={[["Cook time", FRY_TIPS.chicken_cook], ["Carry to warmer", FRY_TIPS.handling], ["Breading before the drop", FRY_TIPS.chicken_breading_sec], ["Max hold time", FRY_TIPS.chicken_hold], ["Smallest drop", FRY_TIPS.chicken_min], ["Fryers", FRY_TIPS.chicken_fryers], ["Baskets per fryer", FRY_TIPS.chicken_baskets], ["Pieces per basket", FRY_TIPS.chicken_max], ["Cooked not tapped: in the warmer after", FRY_TIPS.confirm_grace], ["Skip drops below the smallest", "On: when the station would ask for fewer pieces than the smallest drop, it waits. Off: it rounds up to the smallest drop."]]} /></h3><span className="muted small">The fryer and the warmer, used by both engines</span></div></div>
          <div className="detailsbody"><div className="detailgrid">
            {field('chicken_breading_sec', 'Breading before the drop', 'sec')}{field('chicken_cook', 'Cook time', 'min')}{secField('handling', 'Carry to warmer')}
            {field('chicken_hold', 'Max hold time', 'min')}{field('chicken_min', 'Smallest drop', 'pcs')}
            {field('chicken_fryers', 'Fryers', '')}{field('chicken_baskets', 'Baskets per fryer', '')}
            {field('chicken_max', 'Pieces per basket', 'pcs')}{field('confirm_grace', 'Cooked not tapped: in the warmer after', 'min')}
            <label className="chk"><input type="checkbox" checked={c.chicken_skip_small !== false} onChange={(e) => setC({ ...c, chicken_skip_small: e.target.checked })} /> Skip drops below the smallest (off: round up)</label>
          </div>
          <p className="muted small">Chicken is ready {Math.round((Number(c.chicken_cook || 0) + Number(c.handling || 0)) * 10) / 10} min after the drop and thrown away {c.chicken_hold} min after that. Biggest drop: {Number(c.chicken_fryers || 1) * Number(c.chicken_baskets || 2) * Number(c.chicken_max || 0) || '—'} pcs.</p></div>
        </div>
        <div className="plcard">
          <div className="plcardhead"><div><h3>Fries<CardHelp title="Fries" items={[["Cook time", FRY_TIPS.fries_cook], ["Max hold time", FRY_TIPS.fries_hold], ["Overlap", FRY_TIPS.fries_overlap], ["Replace when sold", FRY_TIPS.fries_trigger], ["Smallest drop", FRY_TIPS.fries_min], ["Fryers", FRY_TIPS.fries_fryers], ["Baskets per fryer", FRY_TIPS.fries_baskets], ["Portions per basket", FRY_TIPS.fries_per_basket]]} /></h3><span className="muted small">A new drop is ready every {Math.round(cad(c.fries_hold, c.fries_overlap))} min</span></div></div>
          <div className="detailsbody"><div className="detailgrid">
            {field('fries_cook', 'Cook time', 'min')}{field('fries_hold', 'Max hold time', 'min')}
            {field('fries_overlap', 'Overlap', '%')}{field('fries_trigger', 'Replace when sold', '%')}{field('fries_min', 'Smallest drop', 'portions')}
            {field('fries_fryers', 'Fryers', '')}{field('fries_baskets', 'Baskets per fryer', '')}{field('fries_per_basket', 'Portions per basket', '')}
          </div></div>
        </div>
      </div>

      <h3 className="sethead">3 · Fine tuning</h3>
      <details className="plcard setfold" open={c2.mode !== 'off'}>
        <summary><b>New engine</b><CardHelp title="New engine" items={[["Same weekday of the last", FRY_TIPS.v2_weeks], ["A week counts half as much every", FRY_TIPS.v2_halflife], ["Big orders: count in full up to", FRY_TIPS.v2_big], ["and above that", FRY_TIPS.v2_big_pct], ["Smooth the curve over", FRY_TIPS.v2_smooth], ["Cover sales for", FRY_TIPS.v2_cover], ["Min time between drops", FRY_TIPS.v2_gap], ["Batches in the warmer at once", FRY_TIPS.v2_slots], ["Sales variability", FRY_TIPS.v2_phi], ["Surge adjustment", "Surge: when orders come in much faster than the forecast, the plan goes up for a while. It counts orders, not pieces, so one big order doesn't set it off."], ["Window it looks at", FRY_TIPS.v2_surge_win], ["Trigger: orders vs expected", FRY_TIPS.v2_surge_trig], ["Correction strength", FRY_TIPS.v2_surge_str], ["Max correction", FRY_TIPS.v2_surge_cap], ["Applies to the next", FRY_TIPS.v2_surge_ahead], ["Stays on after the signal drops", FRY_TIPS.v2_surge_stay], ["Cook to order when fewer than", FRY_TIPS.v2_cto_below]]} /> <span className="muted small">· forecast and timing</span></summary>
        <div className="detailsbody">
          <h4 className="itemgroup">Forecast</h4>
          <div className="detailgrid">
            {field('v2_weeks', 'Same weekday of the last', 'weeks')}{field('v2_halflife', 'A week counts half as much every', 'weeks')}
            {field('v2_big', 'Big orders: count in full up to', 'pcs')}{field('v2_big_pct', 'and above that', '%')}
            {field('v2_smooth', 'Smooth the curve over', '± min')}
          </div>
          <p className="muted small">Each past order is counted where it happened, so the forecast follows the real shape of the day. A 40-piece order counts {Number(c2.big)} + {Math.round((c2.bigPct / 100) * Math.max(0, 40 - c2.big))} at its minute; the rest is spread over the day. Days far below the others (closed, holidays) are left out.</p>
          <h4 className="itemgroup">Timing</h4>
          <div className="detailgrid">
            {field('v2_cover', 'Cover sales for', 'min after ready')}{field('v2_gap', 'Min time between drops', 'min')}
            {field('v2_slots', 'Batches in the warmer at once', 'max')}{field('v2_phi', 'Sales variability', '')}
          </div>
          <p className="muted small">The engine looks at the warmer when a drop made now would be ready. If it would hold less than the sales of the next {c2.cover} min plus the buffer, it asks for a drop. Defaults: {V2_DEFAULTS.weeks} weeks · {V2_DEFAULTS.halflife} · {V2_DEFAULTS.big} pcs + {V2_DEFAULTS.bigPct}% · ±{V2_DEFAULTS.smooth} min · {V2_DEFAULTS.cover} min · {V2_DEFAULTS.gap} min · {V2_DEFAULTS.slots} batches · {V2_DEFAULTS.phi}.</p>
          <h4 className="itemgroup">Surge adjustment</h4>
          <label className="chk"><input type="checkbox" checked={c.v2_surge !== false} onChange={(e) => setC({ ...c, v2_surge: e.target.checked })} /> On: raise the forecast when orders run far above it</label>
          <div className="detailgrid">
            {field('v2_surge_win', 'Window it looks at', 'min')}{field('v2_surge_trig', 'Trigger: orders vs expected', '×')}
            {field('v2_surge_str', 'Correction strength', '% of the excess')}{field('v2_surge_cap', 'Max correction', '×')}
            {field('v2_surge_ahead', 'Applies to the next', 'min')}{field('v2_surge_stay', 'Stays on after the signal drops', 'min')}
          </div>
          <p className="muted small">Every minute the engine counts the orders of the last {c2.surgeWin} min (times {'≈'} pieces per order) against what the forecast expected. At {c2.surgeTrig}× or more it raises the forecast of the next {c2.surgeAhead} min by {c2.surgeStr}% of the excess (at most {c2.surgeCap}×), and keeps it {c2.surgeStay} min after the orders drop below the trigger. Example: orders at 2.8× → forecast ×{Math.min(c2.surgeCap, 1 + (c2.surgeStr / 100) * 1.8).toFixed(1)}. Tested at Ryan St (Aug 16 – Dec 23 2026) with 60 min · 2.5× · 50% · 3× · 40 min · 30 min: normal days unchanged, Dec 24 waits over 2 min 43% → 33% with no more chicken thrown away. The Accuracy Test draws the corrected forecast.</p>
          <h4 className="itemgroup">Demand zones</h4>
          <label className="chk"><input type="checkbox" checked={c.v2_zones === true || c.v2_zones === 'true'} onChange={(e) => setC({ ...c, v2_zones: e.target.checked })} /> On: a different buffer for slow, normal and busy hours</label>
          <div className="detailgrid">
            {field('v2_z_slow', 'Buffer in slow hours', '')}{field('v2_z_normal', 'Buffer in normal hours', '')}{field('v2_z_busy', 'Buffer in busy hours', '')}
          </div>
          <p className="muted small">Each store sorts the hours it was open in the order history (the same weekday, last {c2.weeks} weeks) by orders: the slowest 25% are slow hours, the busiest 25% busy, the rest normal. The cuts come out by themselves for each store (Ryan St: about 6 and 12 orders an hour). The zone of each moment is the orders expected in the next hour. Empty = the single buffer ({Number(c2.z).toFixed(2)}). Slow hours below the cook-to-order line cook to order anyway.</p>
          {cuts && cuts.length > 0 && <div className="scroll"><table className="grid pltable zonecuts">
            <thead><tr><th className="left">Store</th><th>Slow: up to</th><th>Busy: from</th><th>Hours looked at</th></tr></thead>
            <tbody>{cuts.map((z) => <tr key={z.store_code}><td className="left">{ref_.stores.find((x) => x.code === z.store_code)?.name || z.store_code}</td><td>{z.slow} orders / h</td><td>{z.busy} orders / h</td><td>{z.hours}</td></tr>)}</tbody>
          </table><p className="muted small">Today's cuts ({new Date().toLocaleDateString('en-US', { weekday: 'long' })}s), orders with chicken.</p></div>}
          <h4 className="itemgroup">Cook to order</h4>
          <div className="detailgrid">{field('v2_cto_below', 'Cook to order when fewer than', 'orders / hour')}</div>
          <p className="muted small">{Number(c2.ctoBelow) > 0 ? <>When the next 30 min are expected to bring fewer than {c2.ctoBelow} orders an hour, nothing is kept in the warmer: the engine drops only what the orders in hand need.</> : <>Off (0). Set a number to cook to order in the slowest hours.</>} Tested at Ryan St (Aug 16 – Dec 23 2026) at 5 orders an hour: about 9 fewer pieces thrown a day; about 4 orders a day, at opening and late at night, wait about 6.5 min. At 3 orders an hour: about 4 fewer thrown, 1 order a day waits.</p>
        </div>
      </details>
      <details className="plcard setfold" open={c2.mode === 'off'}>
        <summary><b>Current engine</b><CardHelp title="Current engine" items={[["Overlap", FRY_TIPS.chicken_overlap], ["Replace before it expires", FRY_TIPS.chicken_before], ["Replace when sold", FRY_TIPS.chicken_trigger], ["Min time between drops", FRY_TIPS.drop_gap], ["Looks at the last", FRY_TIPS.live_window], ["Starts adjusting after opening", FRY_TIPS.live_warmup], ["Selling above: follow", FRY_TIPS.live_up], ["Selling below: follow", FRY_TIPS.live_down], ["Lowest", FRY_TIPS.live_floor], ["Highest", FRY_TIPS.live_cap], ["Adjust only once it expected", FRY_TIPS.live_min_expected], ["Weight \u00b7 last week", FRY_TIPS.fc_w1], ["Weight \u00b7 2 weeks ago", FRY_TIPS.fc_w2], ["Weight \u00b7 3 weeks ago", FRY_TIPS.fc_w3], ["Weight \u00b7 4 weeks ago", FRY_TIPS.fc_w4], ["Same day last year", FRY_TIPS.fc_ly]]} /> <span className="muted small">· drop rules, live adjustment and forecast</span></summary>
        <div className="detailsbody">
          <h4 className="itemgroup">When to replace</h4>
          <div className="detailgrid">
            {field('chicken_overlap', 'Overlap', '%')}{field('chicken_before', 'Replace before it expires', 'min')}
            {field('chicken_trigger', 'Replace when sold', '%')}{field('drop_gap', 'Min time between drops', 'min')}
          </div>
          <p className="muted small">A new chicken drop is ready every {Math.round(cad(c.chicken_hold, c.chicken_overlap))} min. Min time between drops empty = a quarter of the hold time.</p>
          <h4 className="itemgroup">Live adjustment</h4>
          <div className="detailgrid">
            {field('live_window', 'Looks at the last', 'min of sales')}{field('live_warmup', 'Starts adjusting after opening', 'min')}
            {field('live_up', 'Selling above: follow', '% of the gap')}{field('live_down', 'Selling below: follow', '% of the gap')}
            {field('live_floor', 'Lowest', '% of forecast')}{field('live_cap', 'Highest', '% of forecast')}
            {field('live_min_expected', 'Adjust only once it expected', 'pcs')}
          </div>
          <p className="muted small">Example: forecast 100, selling 50 (−50%). Follow 60% → plans 70. Follow 100% → plans 50.</p>
          <h4 className="itemgroup">Hourly forecast</h4>
          <div className="detailgrid">
            {field('fc_w1', 'Weight · last week', '')}{field('fc_w2', 'Weight · 2 weeks ago', '')}
            {field('fc_w3', 'Weight · 3 weeks ago', '')}{field('fc_w4', 'Weight · 4 weeks ago', '')}
            {field('fc_ly', 'Same day last year', '%')}
          </div>
          <p className="muted small">Weights 4-3-2-1 = 40%, 30%, 20%, 10%. 0 leaves a week out. Also used for fries, the Plan tab, and by the new engine when a store has no order history.</p>
        </div>
      </details>
      <div className="actions setsave"><button className="primary" onClick={saveCfg}>Save frying settings</button></div>

      <h3 className="sethead">4 · Menu and hours</h3>

      <div className="plcard">
        <div className="plcardhead"><div><h3>Items</h3><span className="muted small">Chicken tenders and fry portions in one of each menu item. Spice levels and other add-ons don't count.</span></div>
          {changed > 0 && <button className="primary" style={{ marginLeft: 'auto' }} onClick={saveItems}>Save {changed} item{changed > 1 ? 's' : ''}</button>}</div>
        <div className="detailsbody">
          <div className="row" style={{ justifyContent: 'flex-start' }}><label className="searchbox"><Icon name="search" size={18} /><input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search items" /></label></div>
          {!sold ? <p className="muted">Loading…</p> : !sold.length ? <p className="muted">No items yet. Bring some days from Toast in the Plan tab first.</p> : <>
            {suggested > 0 && <p className="notice small">{suggested} item{suggested > 1 ? 's' : ''} filled in from the menu numbers (#1–#6, single tender, single slider, fries). Check them and save.</p>}
            <h4 className="itemgroup">Counted</h4>
            {groups.counted.length ? <div className="itemcards">{groups.counted.map(card)}</div> : <p className="muted small">None yet.</p>}
            {groups.check.length > 0 && <details className="itemsoff"><summary>New items, not counted until you set them ({groups.check.length})</summary>
              <p className="muted small">Items sold in Toast that you haven't set yet. <button className="link small" onClick={() => setEdit({ ...edit, ...Object.fromEntries(groups.check.map((x) => [x.name, { pieces: 0, fries: 0 }])) })}>Move all to Not counted</button></p>
              <div className="itemcards">{groups.check.map(card)}</div></details>}
            <details className="itemsoff"><summary>Not counted ({groups.off.length})</summary><div className="itemcards">{groups.off.map(card)}</div></details>
          </>}
        </div>
      </div>

      <div className="plcard">
        <div className="plcardhead"><div><h3>Opening hours</h3><span className="muted small">The first drop is ready at opening; the last one ends at closing</span></div>
          <button style={{ marginLeft: 'auto' }} onClick={hoursFromToast} disabled={busy === 'hours'}>{busy === 'hours' ? 'Asking Toast…' : 'Bring hours from Toast'}</button></div>
        <div className="scroll"><table className="grid pltable">
          <thead><tr><th className="left">Store</th>{Object.keys(DAY_NAMES).map((d) => <th key={d}>{DAY_NAMES[d].slice(0, 3)}</th>)}</tr></thead>
          <tbody>{stores.map((s) => (
            <tr key={s.code}><td className="left"><b>{s.code}</b> · {s.name}</td>
              {Object.keys(DAY_NAMES).map((d) => (
                <td key={d} className="hourcell">
                  <input type="time" value={s.hours?.[d]?.open || ''} onChange={(e) => setHour(s.code, d, 'open', e.target.value)} aria-label={`${s.code} ${DAY_NAMES[d]} opens`} />
                  <input type="time" value={s.hours?.[d]?.close || ''} onChange={(e) => setHour(s.code, d, 'close', e.target.value)} aria-label={`${s.code} ${DAY_NAMES[d]} closes`} />
                </td>))}</tr>))}</tbody>
        </table></div>
      </div>
    </section>
  )
}

// ---------- Fry Station: the screen at the fryer ----------
const liveOf = (cfg) => ({ window: +(cfg.live_window ?? 60), warmup: +(cfg.live_warmup ?? 20), up: +(cfg.live_up ?? 60), down: +(cfg.live_down ?? 60),
  floor: +(cfg.live_floor ?? 60), cap: +(cfg.live_cap ?? 160), minExpected: +(cfg.live_min_expected ?? 6) })
const chickenCfg = (cfg) => ({ live: liveOf(cfg), gap: cfg.drop_gap ? +cfg.drop_gap : null, grace: +(cfg.confirm_grace ?? 2), skipSmall: cfg.chicken_skip_small !== false, cook: +cfg.chicken_cook, hold: +cfg.chicken_hold, overlap: +cfg.chicken_overlap, handling: +cfg.handling, min: +cfg.chicken_min,
  max: cfg.chicken_max ? +cfg.chicken_max : null, trigger: +(cfg.chicken_trigger ?? 50), before: cfg.chicken_before ? +cfg.chicken_before : null, baskets: cfg.chicken_max ? (+(cfg.chicken_fryers ?? 1)) * (+(cfg.chicken_baskets ?? 2)) : null })
const MS = 60e3
const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
const clockMs = (t) => new Date(t).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' })
// midnight of a store day (America/Chicago) in ms
const dayStartMs = (d) => { const h = Number(new Date(d + 'T12:00:00Z').toLocaleString('en-US', { timeZone: TZ, hour: 'numeric', hour12: false })); return Date.parse(d + 'T00:00:00Z') + (12 - h) * 3600e3 }

function Station({ ref_, cfg, map, storeOnly = null }) {
  const linked = ref_.stores.filter((s) => s.toast_guid && s.active && (!storeOnly || s.code === storeOnly))
  const [store, setStore] = useState(() => { try { return localStorage.getItem('fryStore') || '' } catch { return '' } })
  // the store's own account starts on Live (its taps are the real ones); the master starts on Practice
  const [practice, setPractice] = useState(() => { try { const v = localStorage.getItem('fryPractice'); return v == null ? !storeOnly : v !== '0' } catch { return !storeOnly } })
  const st = linked.find((s) => s.code === store) || linked[0]
  const date = today()
  const P = useMemo(() => plan(date), [date])
  const { rows, have } = useHistory(st, P)
  const c2 = v2Cfg(cfg)
  const hist2 = useOrderHistory(st, date, c2.weeks, map)
  const f2 = useMemo(() => (hist2 && hist2.length ? forecast2(hist2, c2) : null), [hist2, JSON.stringify(c2)])
  const [events, setEvents] = useState([])
  const [live, setLive] = useState(null)
  const [now, setNow] = useState(Date.now())
  const [m, setM] = useState(null)
  const [pad, setPad] = useState(null)
  const [adj, setAdj] = useState({})
  // expired batches already thrown away (Done on the alert): kept on this device so the alert doesn't come back
  // after switching tabs or reopening the app
  const [seen, setSeen0] = useState(() => { try { return JSON.parse(localStorage.getItem('frySeen') || '{}') } catch { return {} } })
  const setSeen = (v) => { setSeen0(v); try { localStorage.setItem('frySeen', JSON.stringify(Object.fromEntries(Object.entries(v).slice(-300)))) } catch { /* */ } }
  const mode = practice ? 'practice' : null

  useEffect(() => { try { if (st) localStorage.setItem('fryStore', st.code); localStorage.setItem('fryPractice', practice ? '1' : '0') } catch { /* */ } }, [st?.code, practice])
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i) }, [])
  const loadEvents = async () => {
    if (!st) return
    let q = sb.from('fry_events').select('*').eq('store_code', st.code).eq('business_date', date).order('at')
    q = practice ? q.eq('note', 'practice') : q.is('note', null)
    const { data, error } = await q
    if (error) return setM({ err: error.message })
    setEvents(data.map((e) => ({ id: e.id, kind: e.kind, type: e.type, qty: Number(e.qty), ref: e.ref, t: Date.parse(e.at), by: e.by_email })))
  }
  const loadLive = async () => {
    if (!st) return
    const { data, error } = await sb.functions.invoke('toast-sync', { body: { action: 'live', store: st.code, date } })
    if (error || data?.error) { let msg = data?.error || error.message; try { msg = (await error.context.json()).error || msg } catch { /* */ } return setLive((l) => ({ ...(l || { orders: [] }), err: msg })) }
    setLive({ ...data, err: '' })
  }
  useEffect(() => { setEvents([]); loadEvents(); const a = setInterval(loadEvents, 15000); return () => clearInterval(a) }, [st?.code, practice])
  // live Toast orders: Ryan St only (new engine test), every 30 s; other stores read Toast only when asked (keeps the server plan's call count low)
  const stations = cfg.station_stores || ['BHC002']
  const liveOn = !!st && stations.includes(st.code)
  useEffect(() => { setLive(null); if (!liveOn) return; loadLive(); const b = setInterval(loadLive, 30000); return () => clearInterval(b) }, [st?.code])

  if (!linked.length) return <p className="notice">Link the stores to Toast first (menu → Integrations).</p>
  const { fc, ff } = buildForecast(rows, have, P, map, cfg)
  const { openMin, closeMin } = openHours(st, date, fc)
  const d0 = dayStartMs(date), openAt = d0 + openMin * MS, closeAt = d0 + closeMin * MS
  const hourOf = (T) => Math.floor((T - d0) / 3600e3) % 24
  const noMap = !Object.values(map).some((x) => Number(x.pieces) > 0)
  const noHist = rows && !P.recent.some((x) => have.has(x.d))
  const sumF = (o) => Object.values(o).reduce((a, b) => a + b, 0)

  async function record(kind, type, qty, ref) {
    try {
      check(await sb.from('fry_events').insert({ store_code: st.code, business_date: date, kind, type, qty, ref: ref ?? null, note: mode }))
      if (type === 'drop') setAdj({ ...adj, [kind]: null })
      setPad(null); loadEvents()
    } catch (e) { setM({ err: e.message }) }
  }
  async function undo(kind) {
    const last = [...events].reverse().find((e) => e.kind === kind)
    if (!last) return
    try { check(await sb.from('fry_events').delete().eq('id', last.id)); loadEvents() } catch (e) { setM({ err: e.message }) }
  }

  const calc = (kind) => {
    const C = kind === 'chicken'
      ? chickenCfg(cfg)
      : { cook: +cfg.fries_cook, hold: +cfg.fries_hold, overlap: +cfg.fries_overlap, handling: +cfg.handling, min: +cfg.fries_min, max: null, trigger: +(cfg.fries_trigger ?? 50), live: liveOf(cfg), gap: cfg.drop_gap ? +cfg.drop_gap : null, grace: +(cfg.confirm_grace ?? 2), skipSmall: true }
    const hourly = kind === 'chicken' ? fc : ff
    const orders = (live?.orders || []).map((o) => ({ t: o.t, n: kind === 'chicken' ? o.pc : o.fr })).filter((o) => o.n > 0)
    const rate0 = (T) => (T < openAt || T >= closeAt) ? 0 : (hourly[hourOf(T)] || 0) / 60
    const lf = liveFactor({ orders, now, rate0, openAt, live: C.live })
    const rate = (T) => rate0(T) * lf.factor
    const evs = events.filter((e) => e.kind === kind)
    const state = replay({ events: evs, orders, now, ...C })
    let nd = nextDrop({ state, now, cfg: C, rate, openAt, closeAt })
    let v2 = null, v1 = null
    if (kind === 'chicken' && c2.mode !== 'off') {
      const rate2 = (T) => (T < openAt || T >= closeAt) ? 0 : f2 ? (f2[Math.floor((T - d0) / MS)] || 0) : rate0(T)
      const lastDrop = evs.filter((e) => e.type === 'drop').reduce((a, e) => Math.max(a, e.t), 0)
      // surge adjustment from today's live orders (needs the order history for the pieces per order)
      const sf = hist2 && hist2.length && c2.surge ? surgeFactor({ orders, now, rate: rate2, c: c2, apo: avgPerOrder(hist2), openAt }) : { factor: 1 }
      const apo = hist2 && hist2.length ? avgPerOrder(hist2) : null
      const c2z = withZones(c2, hist2, rate2, apo)
      const args = { now, batches: state.batches, owed: state.owed, rate: surged(rate2, now, sf, c2), c: c2z, openAt, closeAt, lastDrop, apo }
      const d = decide2(args)
      const nx = d.qty > 0 || d.done || d.cto ? d : nextDrop2(args)
      v2 = { d, nx, rate2, noHist: !f2, sf, zone: c2z.zoneAt ? c2z.zoneAt(now) : null, z: c2z.zf ? c2z.zf(now) : c2.z }
      if (c2.mode === 'live') {
        v1 = nd
        nd = d.done ? { done: true } : d.qty > 0 ? { at: now, qty: d.qty, why: 'v2', d } : nx.at ? { at: nx.at, qty: 0, why: 'v2', d: nx, later: nx.qty } : { at: null, qty: 0, why: 'v2', d }
      }
    }
    return { C, hourly, orders, rate0, rate, lf, evs, state, nd, v2, v1 }
  }

  const panel = (kind) => {
    const { C, lf, evs, state, nd, rate, hourly, orders, v2, v1 } = calc(kind)
    const unit = kind === 'chicken' ? 'pcs' : 'portions'
    const lead = (C.cook + C.handling) * MS
    const active = state.batches.filter((b) => b.left > 0 || b.ready > now)
    const inWarmer = state.batches.filter((b) => b.left > 0 && b.ready <= now && !b.waiting).reduce((a, b) => a + b.left, 0)
    const toss = state.batches.filter((b) => b.expiredLeft > 0 && now - b.exp < 15 * MS && !seen[b.id])
    const inFryer = state.batches.filter((b) => !b.counted && !b.confirmed && !b.auto).reduce((a, b) => a + b.qty, 0)
    // what went in and out in the last 30 minutes, newest first
    const since = now - 30 * MS, moves = []
    for (const b of state.batches) {
      if (b.counted) continue
      if (b.drop >= since) moves.push({ t: b.drop, txt: `Batch ${b.slot} into the fryer`, q: '+' + b.qty, c: 'in' })
      if (b.confirmed && b.ready >= since && b.ready <= now) moves.push({ t: b.ready, txt: `Batch ${b.slot} fryer → warmer`, q: b.qty, c: 'move' })
      if (b.expiredLeft > 0 && b.exp >= since) moves.push({ t: b.exp, txt: `Batch ${b.slot} expired`, q: '−' + b.expiredLeft, c: 'out' })
    }
    for (const e of evs) if (e.t >= since && (e.type === 'waste' || e.type === 'count')) moves.push({ t: e.t, txt: e.type === 'waste' ? 'Thrown away' : 'Warmer counted', q: e.type === 'waste' ? '−' + e.qty : '= ' + e.qty, c: e.type === 'waste' ? 'out' : 'move' })
    for (const o of orders) if (o.t >= since && o.t <= now) moves.push({ t: o.t, txt: 'Order', q: '−' + Math.round(o.n * 10) / 10, c: 'out' })
    moves.sort((a, b) => b.t - a.t)
    const qty = adj[kind] ?? nd.qty ?? 0
    const due = nd.at != null ? nd.at - now : null
    const fcNext = demand(rate, now, now + C.hold * MS)
    const alerts = []
    if (state.owed > 0) alerts.push({ c: 'bad', t: `Orders are waiting for ${Math.ceil(state.owed)} ${unit}. Drop now.` })
    else if (nd.why === 'short') alerts.push({ c: 'bad', t: `Selling faster than planned: the warmer runs out at ${clockMs(nd.runOut)}.` })
    if (nd.expiring >= 2) alerts.push({ c: 'warn', t: `Selling slower than planned: about ${nd.expiring} ${unit} will expire before the next batch is ready.` })
    for (const b of toss) alerts.push({ c: 'bad', t: `Throw away ${b.expiredLeft} ${unit} from batch ${b.slot} (expired).`, done: () => setSeen({ ...seen, [b.id]: true }) })
    const status = alerts.some((a) => a.c === 'bad') ? 'bad' : alerts.length ? 'warn' : 'ok'
    const pct = lf.ratio ? Math.round((lf.ratio - 1) * 100) : null
    const reason = { sold: `Batch ${nd.oldest?.slot || ''} is ${nd.soldPct ?? C.trigger}% sold (replace at ${C.trigger}%)`, time: nd.oldest ? `Batch ${nd.oldest.slot} has ${Math.round(C.before || C.cook + C.handling)} min left; the new one is ready as it expires` : 'Second batch for the warmer',
      late: 'The drop is late', short: 'The warmer runs out before the next batch', open: 'First drop of the day',
      v2: nd.d?.cto ? (nd.qty > 0 ? `Cook to order: chicken for the orders waiting (fewer than ${c2.ctoBelow} orders an hour expected)` : `Cook to order: fewer than ${c2.ctoBelow} orders an hour expected, so nothing is kept in the warmer. Drop when an order comes in.`) : nd.d ? `When it is ready the warmer would have ${Math.round(nd.d.stockR)}; needed ${Math.round(nd.d.target)} (next ${c2.cover} min ${Math.round(nd.d.forecast)} + buffer ${Math.round(nd.d.buffer)})` : '' }[nd.why] || ''
    const v2why = { covered: 'the warmer covers it', full: `the warmer already has ${c2.slots} batches`, gap: `less than ${c2.gap} min since the last drop`, small: `less than ${C.min} needed`, fryer: 'both baskets are cooking', cto: `cook to order: fewer than ${c2.ctoBelow} orders an hour expected` }
    return (
      <div className={'stpanel ' + status} key={kind}>
        <div className="sthead">
          <h3>{kind === 'chicken' ? 'Chicken' : 'Fries'}</h3>
          <span className="muted small">{kind === 'chicken' && c2.mode === 'live' ? `Cook ${c2.cook} · hold ${c2.hold} min · buffer ${v2?.zone ? `${v2.z} (${v2.zone} hours)` : c2.z}` : `Cook ${C.cook} · hold ${C.hold} min · replace at ${C.trigger}% sold`}</span>
          {pct != null && <span className={'tag ' + (Math.abs(pct) < 10 ? 'ok' : pct > 0 ? 'bad' : 'warn')}>{pct > 0 ? '+' : ''}{pct}% vs forecast</span>}
        </div>

        <div className="stfc">
          <div><span>Forecast · next {C.hold} min</span><b>{Math.round(fcNext)}</b></div>
          <div><span>This hour</span><b>{Math.round((hourly[hourOf(now)] || 0) * lf.factor)}</b></div>
          <div><span>In the fryer</span><b>{Math.round(inFryer)}</b></div>
          <div><span>In the warmer</span><b>{Math.round(inWarmer)}</b></div>
        </div>
        {alerts.map((a, i) => <div key={i} className={'stalert ' + a.c}><span>{a.t}</span>{a.done && <button onClick={a.done}>Done</button>}</div>)}

        <div className={'stnext' + (due != null && due <= 30e3 && !nd.done && nd.qty > 0 ? ' now' : '')}>
          {now < openAt - lead - 30 * MS ? <p className="muted">Opens at {clockMs(openAt)}. First drop at {clockMs(openAt - lead)}.</p>
            : nd.done ? <p className="muted">No more drops today. Closes at {clockMs(closeAt)}.</p>
            : <>
              {nd.qty > 0
                ? <><div className="stwhen"><span>Next drop</span><b>{due <= 30e3 ? 'NOW' : clockMs(nd.at)}</b>{due > 30e3 && <small>in {mmss(due)}</small>}</div>
                  <p className="muted small" style={{ margin: 0 }}>{reason}</p></>
                : <div className="stwhen"><span>Next drop</span><b>{nd.why === 'v2' && nd.at ? '≈ ' + clockMs(nd.at) : 'Not needed yet'}</b>{nd.why === 'v2' && nd.later ? <small>about {nd.later} {unit}</small> : null}</div>}
              <div className="stqty">
                <button onClick={() => setAdj({ ...adj, [kind]: Math.max(0, qty - 1) })} aria-label="One less">−</button>
                <div><b>{qty}</b><small>{unit}</small></div>
                <button onClick={() => setAdj({ ...adj, [kind]: qty + 1 })} aria-label="One more">+</button>
              </div>
              {qty > 0 && C.max && <p className="stsplit">{Array.from({ length: Math.ceil(qty / C.max) }, (_, i) => <span key={i}>Basket {i + 1}: <b>{Math.min(C.max, qty - i * C.max)}</b></span>)}</p>}
              {nd.capped && <p className="muted small" style={{ margin: 0 }}>More than the free baskets hold: the next drop comes sooner.</p>}
              {nd.busyUntil && <p className="muted small" style={{ margin: 0 }}>Both baskets are cooking; one is free at {clockMs(nd.busyUntil)}.</p>}
              {qty === 0 && nd.qty === 0 && <p className="muted small">{nd.skipped ? `Less than ${C.min} ${unit} needed: skip it for now.` : 'The warmer covers it. Skip this drop.'}</p>}
              <button className="primary stdrop" disabled={qty <= 0} onClick={() => record(kind, 'drop', qty)}>Drop {qty} {unit}</button>
            </>}
        </div>

        {v2?.sf?.factor > 1 && <p className="surgenote"><b>Surge adjustment on: forecast ×{v2.sf.factor.toFixed(1)}</b> <span className="muted small">· orders running {v2.sf.ratio.toFixed(1)}× the expected over the last {c2.surgeWin} min</span></p>}
        {v2 && (c2.mode === 'shadow' ? (
          <div className="stv2">
            <div className="row" style={{ justifyContent: 'space-between' }}><b>New engine</b><span className="tag beta">shadow · not used</span></div>
            {v2.noHist ? <p className="muted small">No order history for this weekday yet: using the hourly forecast.</p> : null}
            {v2.d.done ? <p className="muted small">No more drops today.</p>
              : v2.d.qty > 0 ? <p><b>Would drop {v2.d.qty} {unit} now</b> <span className="muted small">· {v2.d.why === 'short' ? 'orders waiting or running out' : 'the warmer would be below what it needs'}</span></p>
              : v2.nx.at ? <p><b>Next drop ≈ {clockMs(v2.nx.at)}, about {v2.nx.qty} {unit}</b> <span className="muted small">· now {v2why[v2.d.why] || 'covered'}</span></p>
              : <p><b>No drop needed in the next 90 min</b></p>}
            {!v2.d.done && v2.d.target != null && <p className="muted small" style={{ margin: 0 }}>When a drop now is ready ({clockMs(v2.d.ready)}): warmer {Math.round(v2.d.stockR)} · needed {Math.round(v2.d.target)} = next {c2.cover} min {Math.round(v2.d.forecast)}{v2.d.shortR > 0.5 ? ` + owed ${Math.round(v2.d.shortR)}` : ''} + buffer {Math.round(v2.d.buffer)}</p>}
          </div>)
          : v1 && (
          <div className="stv2">
            <div className="row" style={{ justifyContent: 'space-between' }}><b>Previous engine</b><span className="tag beta">for comparison</span></div>
            {v1.done ? <p className="muted small">No more drops today.</p> : v1.qty > 0 ? <p>Would drop <b>{v1.qty} {unit}</b> at {clockMs(v1.at)}</p> : <p className="muted small">No drop needed yet.</p>}
          </div>))}

        <div className="stslots">
          {active.sort((a, b) => a.drop - b.drop).map((b) => {
            const cooking = now < b.cooked && !b.confirmed, waiting = !b.confirmed && !b.counted && now >= b.cooked && !b.auto
            const soldP = Math.round(100 * (1 - b.left / b.qty))
            const life = (b.exp - now) / (b.exp - b.ready)
            return (
              <div key={b.id} className={'stslot' + (cooking ? ' cooking' : waiting ? ' waiting' : life < 0.25 ? ' old' : '')}>
                <div className="slotname">{b.slot}</div>
                <div className="slotbody">
                  {cooking ? <><b>Cooking · {b.qty} {unit}{b.qty - b.left >= 0.5 && <span className="stsold"> · {Math.round(b.qty - b.left)} sold</span>}</b><div className="stbar"><i style={{ width: (100 * (now - b.drop)) / (b.cooked - b.drop) + '%' }} /></div><div className="row" style={{ justifyContent: 'space-between' }}><span className="sttime">done in {mmss(b.cooked - now)}</span><button onClick={() => record(kind, 'ready', 0, b.id)}>Cooked</button></div></>
                    : waiting ? <><b>Done! {b.qty} {unit} to the warmer{b.qty - b.left >= 0.5 && <span className="stsold"> · {Math.round(b.qty - b.left)} sold</span>}</b><button className="primary" onClick={() => record(kind, 'ready', 0, b.id)}>Cooked</button></>
                    : <><b>{Math.round(b.left)} of {b.qty} {unit} <span className="muted small">· {soldP}% sold{b.auto ? ' · not confirmed' : ''}{b.counted ? ' · counted' : ''}</span></b>
                      <div className="stbar"><i style={{ width: Math.max(0, Math.min(1, life)) * 100 + '%' }} /></div><span className="sttime">expires in {mmss(b.exp - now)}</span></>}
                </div>
              </div>)
          })}
          {!active.length && <p className="muted small">Nothing in the fryer or the warmer.</p>}
        </div>

        <details className="stmoves" open>
          <summary>In and out · last 30 min</summary>
          {moves.length ? <div>{moves.slice(0, 10).map((x, i) => <div key={i} className={'mv ' + x.c}><span className="muted">{clockMs(x.t)}</span><span>{x.txt}</span><b>{x.q}</b></div>)}</div>
            : <p className="muted small">Nothing yet.</p>}
        </details>

        <div className="stactions">
          <button onClick={() => setPad({ kind, type: 'waste', qty: 1 })}>Waste</button>
          <button onClick={() => setPad({ kind, type: 'count', qty: Math.round(inWarmer) })}>Count warmer</button>
          <button onClick={() => undo(kind)} disabled={!evs.length}>Undo last</button>
        </div>
        <p className="muted small sttoday">Today: dropped {Math.round(state.dropped)} · sold {Math.round(state.sold)} · thrown away {Math.round(state.expired + state.wasted)} · short {Math.round(state.short)}</p>
      </div>
    )
  }

  // forecast vs what Toast is selling today, hour by hour
  const accuracy = () => {
    if (!live?.orders) return null
    const nowH = hourOf(now)
    const hours = []; for (let h = Math.floor(openMin / 60); h <= Math.min(nowH, 23) && h < Math.ceil(closeMin / 60); h++) hours.push(h)
    const act = { pc: {}, fr: {} }
    for (const o of live.orders) { const h = hourOf(o.t); act.pc[h] = (act.pc[h] || 0) + o.pc; act.fr[h] = (act.fr[h] || 0) + o.fr }
    const frac = (h) => h === nowH ? Math.max(0.01, ((now - d0) / 3600e3) - h) : 1   // the hour in progress: only the part gone by
    let fTot = 0, aTot = 0, err = 0
    const rowsA = hours.map((h) => {
      const f = (fc[h] || 0) * frac(h), a = act.pc[h] || 0
      fTot += f; aTot += a; err += Math.abs(a - f)
      return { h, f, a, ff: (ff[h] || 0) * frac(h), af: act.fr[h] || 0 }
    })
    const acc = fTot > 0 ? Math.max(0, Math.round(100 * (1 - err / Math.max(fTot, aTot)))) : null
    return (
      <div className="plcard">
        <div className="plcardhead"><div><h3>Forecast vs Toast today</h3><span className="muted small">Chicken pieces and fry portions per hour; the current hour counts only the minutes gone by</span></div>
          {acc != null && <span className={'tag ' + (acc >= 85 ? 'ok' : acc >= 70 ? 'warn' : 'bad')} style={{ marginLeft: 'auto', fontSize: 14 }}>Accuracy {acc}%</span>}</div>
        <div className="scroll"><table className="grid pltable">
          <thead><tr><th className="left">Hour</th><th>Chicken forecast</th><th>Toast</th><th>Diff</th><th>Fries forecast</th><th>Toast</th></tr></thead>
          <tbody>{rowsA.map((r) => {
            const d = r.f > 0 ? Math.round((100 * (r.a - r.f)) / r.f) : null
            return <tr key={r.h}><td className="left"><b>{hourLabel(r.h)}</b>{r.h === nowH && <span className="muted small"> so far</span>}</td><td>{Math.round(r.f)}</td><td><b>{Math.round(r.a)}</b></td>
              <td className={d == null ? 'muted' : Math.abs(d) < 10 ? 'above' : 'below'}>{d == null ? '—' : (d > 0 ? '+' : '') + d + '%'}</td><td>{Math.round(r.ff)}</td><td><b>{Math.round(r.af)}</b></td></tr>
          })}
            <tr className="hourrow"><td className="left">Total</td><td>{Math.round(fTot)}</td><td>{Math.round(aTot)}</td><td>{fTot ? (aTot >= fTot ? '+' : '') + Math.round((100 * (aTot - fTot)) / fTot) + '%' : '—'}</td><td colSpan="2"></td></tr>
          </tbody>
        </table></div>
      </div>)
  }

  return (
    <section className="station">
      <div className="row stbar0">
        <h2>Fry Station</h2>
        {storeOnly ? <b>{st.name}</b> : <select value={st.code} onChange={(e) => setStore(e.target.value)}>{linked.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select>}
        <div className="stseg"><button className={practice ? 'on' : ''} onClick={() => setPractice(true)}>Practice</button><button className={!practice ? 'on' : ''} onClick={() => setPractice(false)}>Live</button></div>
        <span className="stclock">{clockMs(now)}</span>
        <span className="muted small">{live ? (live.err ? <span className="errtext">Toast: {live.err}</span> : <>Toast {clockMs(live.at)} · {live.total} orders</>) : liveOn ? 'Reading Toast…' : `Live Toast orders: ${stations.join(', ')} only`} <button className="link" onClick={loadLive}>{liveOn ? 'Refresh' : 'Read Toast now'}</button></span>
      </div>
      {practice && <p className="notice small">Practice: real Toast orders from {st.name}, your taps are kept apart from the store's.</p>}
      {m && <p className="error">{m.err}</p>}
      {noMap && <p className="notice">Set the tenders and fries per item first. <a href="#fryplanner/settings">Settings</a></p>}
      {noHist && <p className="notice">No sales history for {DAY_NAMES[dayKey(date)]}s yet, so there is no forecast. It is being brought from Toast automatically; check again in a few minutes.</p>}
      {live?.unmapped?.length > 0 && !noMap && <p className="notice small">Sold today without tenders or fries set: {live.unmapped.join(', ')}. <a href="#fryplanner/settings">Settings</a></p>}
      {(() => {
        // the parts of the station this store shows (none set: both, for practice)
        let ck = (cfg.station_chicken || ['BHC002']).includes(st.code), fr = (cfg.station_fries || []).includes(st.code)
        if (!ck && !fr) { ck = !storeOnly; fr = !storeOnly }
        return <div className="stgrid">{ck && panel('chicken')}{fr && panel('fries')}</div>
      })()}
      {accuracy()}

      {pad && (
        <div className="dlgwrap" onMouseDown={(e) => e.target === e.currentTarget && setPad(null)}>
          <div className="dlg stpad">
            <h3 className="dlgtitle">{pad.type === 'waste' ? 'Thrown away' : 'Count the warmer'} · {pad.kind === 'chicken' ? 'chicken' : 'fries'}</h3>
            <p className="muted small">{pad.type === 'waste' ? 'Pieces taken out of the warmer and thrown away.' : 'How many are in the warmer right now. The count replaces what the system has.'}</p>
            <div className="stqty">
              <button onClick={() => setPad({ ...pad, qty: Math.max(0, pad.qty - 1) })}>−</button>
              <input type="number" inputMode="numeric" min="0" value={pad.qty} onChange={(e) => setPad({ ...pad, qty: Math.max(0, Number(e.target.value) || 0) })} />
              <button onClick={() => setPad({ ...pad, qty: pad.qty + 1 })}>+</button>
            </div>
            <div className="dlgbtns"><button onClick={() => setPad(null)}>Cancel</button><button className="primary" onClick={() => record(pad.kind, pad.type, pad.qty)}>Save</button></div>
          </div>
        </div>)}
    </section>
  )
}

// ---------- Accuracy Test: the day as if the cook did exactly what the station asked ----------
// the five summary cards for one engine's replay of the day
function StatCards({ r, title, isNew }) {
  const B = r.buckets.filter((b) => !b.future)
  const sold = B.reduce((a, b) => a + b.sold, 0), fcT = B.reduce((a, b) => a + b.fc, 0), adjT = B.reduce((a, b) => a + b.adj, 0)
  const made = r.drops.reduce((a, d) => a + d.qty, 0)
  const hourly = (key) => { const h = {}; for (const b of B) { const k = Math.floor((b.t - B[0].t) / 3600e3); h[k] ||= { s: 0, v: 0 }; h[k].s += b.sold; h[k].v += b[key] } const v = Object.values(h); const err = v.reduce((a, x) => a + Math.abs(x.s - x.v), 0); return sold ? Math.max(0, Math.round(100 * (1 - err / sold))) : null }
  const thrown = r.end ? Math.round(r.end.expired + r.end.wasted) : 0
  const W = r.waits || [], waited = W.filter((x) => x > 0)
  const svc = { n: W.length, atOnce: W.length ? +(100 - (100 * waited.length) / W.length).toFixed(1) : null,
    over2: W.length ? +((100 * W.filter((x) => x > 2 * MS).length) / W.length).toFixed(1) : 0, avg: waited.length ? (waited.reduce((a, b) => a + b, 0) / waited.length / MS).toFixed(1) : '0' }
  const judged = (r.perBatch || []).filter((b) => !b.planned && !b.live)
  // batch accuracy: 1 − (pieces thrown + pieces short, over all batches) ÷ pieces sold — big batches weigh more
  const pbThrown = judged.reduce((a, b) => a + b.thrown, 0), pbShort = judged.reduce((a, b) => a + b.short, 0)
  const pbSold = judged.reduce((a, b) => a + Math.max(0, b.qty - b.thrown) + b.short, 0)
  const pbAcc = pbSold ? Math.max(0, Math.round(100 * (1 - (pbThrown + pbShort) / pbSold))) : null
  return (<>
    {title && <h4 className="itemgroup" style={{ margin: '14px 0 6px' }}>{title}</h4>}
    <div className="plstats">
      <div className="plstat main"><span>Accuracy · per batch</span><b>{pbAcc ?? '—'}%</b><small>{Math.round(pbThrown)} thrown + {Math.round(pbShort)} short of {Math.round(pbSold)} sold · forecast per hour {(isNew ? hourly('fc') : hourly('adj')) ?? '—'}%</small></div>
      <div className="plstat"><span>Sold</span><b>{Math.round(sold)}</b><small>pcs · forecast {Math.round(fcT)}{isNew ? '' : ` · adjusted ${Math.round(adjT)}`}</small></div>
      <div className="plstat"><span>Produced</span><b>{made}</b><small>{r.drops.length} drops · gap {made - Math.round(sold) >= 0 ? '+' : ''}{made - Math.round(sold)} pcs</small></div>
      <div className="plstat"><span>Thrown away</span><b className={made && thrown / made > 0.05 ? 'bad' : ''}>{thrown}</b><small>{made ? ((100 * thrown) / made).toFixed(1) : 0}% of produced</small></div>
      <div className="plstat"><span>Served at once</span><b className={svc.atOnce != null && svc.atOnce < 90 ? 'bad' : ''}>{svc.atOnce ?? '—'}%</b><small>of {svc.n} orders · {svc.over2}% waited over 2 min · avg wait {svc.avg} min when waiting</small></div>
    </div>
  </>)
}

function EngineCompare({ cmp, c2 }) {
  const rowsE = [['Current engine', cmp.v1, cmp.v1drops], ['New engine', cmp.v2, cmp.v2.drops]]
  const f = (x, d = 1) => (x == null ? '—' : x.toFixed(d))
  return (
    <div className="plcard">
      <div className="plcardhead"><div><h3>Current vs new engine</h3>
        <span className="muted small">Same day, same orders, counted the same way (ready {c2.cook + c2.handling} min after the drop, thrown away after {c2.hold} min). New engine at buffer {c2.z}{cmp.noHist ? ' · no order history for this weekday: hourly forecast used' : ''}.</span></div></div>
      <div className="scroll"><table className="grid pltable">
        <thead><tr><th>Engine</th><th>Drops</th><th>Produced</th><th>Thrown away</th><th>Waste %</th><th>Waited over 2 min</th><th>Served at once</th><th>Avg wait</th></tr></thead>
        <tbody>{rowsE.map(([n, s, d]) => <tr key={n}><td><b>{n}</b></td><td>{d}</td><td>{Math.round(s.made)}</td><td>{Math.round(s.waste)}</td><td>{f(s.wastePct)}%</td><td>{f(s.over2)}%</td><td>{f(s.atOnce)}%</td><td>{f(s.avgWait)} min</td></tr>)}</tbody>
      </table></div>
    </div>)
}

function Accuracy({ ref_, cfg, map }) {
  const linked = ref_.stores.filter((s) => s.toast_guid && s.active)
  const [store, setStore] = useState(() => { try { return localStorage.getItem('fryStore') || '' } catch { return '' } })
  // the date being looked at stays when going to Settings or another tab and back (until the browser tab is closed)
  const [date, setDate0] = useState(() => { try { return sessionStorage.getItem('fryAccDate') || today() } catch { return today() } })
  const setDate = (d) => { setDate0(d); try { sessionStorage.setItem('fryAccDate', d) } catch { /* */ } }
  const st = linked.find((s) => s.code === store) || linked[0]
  const P = useMemo(() => plan(date), [date])
  const { rows, have } = useHistory(st, P)
  const c2 = v2Cfg(cfg)
  const hist2 = useOrderHistory(st, date, c2.weeks, map)
  // which engine the cards, chart and tables show; starts on the one driving the station
  const [engine, setEngine] = useState(() => { try { return localStorage.getItem('fryAccEngine') || (c2.mode === 'live' ? 'new' : 'current') } catch { return 'current' } })
  const [cards, setCards] = useState(() => { try { return localStorage.getItem('fryAccCards') || 'both' } catch { return 'both' } })
  useEffect(() => { try { localStorage.setItem('fryAccEngine', engine); localStorage.setItem('fryAccCards', cards) } catch { /* */ } }, [engine, cards])
  const [live, setLive] = useState(null)
  const [now, setNow] = useState(Date.now())
  const [labels, setLabels] = useState(() => { try { return localStorage.getItem('fryAccLabels') !== '0' } catch { return true } })
  useEffect(() => { try { localStorage.setItem('fryAccLabels', labels ? '1' : '0') } catch { /* */ } }, [labels])
  // chart step in minutes (0 = per batch); older saved choices were in quarter hours
  const [group, setGroup] = useState(() => { try { const v = Number(localStorage.getItem('fryAccGroup')); return v === 4 ? 60 : v === 8 ? 120 : [0, 5, 10, 15, 30, 60, 120].includes(v) && localStorage.getItem('fryAccGroup') !== null ? v : 60 } catch { return 60 } })
  useEffect(() => { try { if (st) localStorage.setItem('fryStore', st.code); localStorage.setItem('fryAccGroup', String(group)) } catch { /* */ } }, [st?.code, group])
  const load = async () => {
    if (!st) return
    setLive(null)
    const { data, error } = await sb.functions.invoke('toast-sync', { body: { action: 'live', store: st.code, date } })
    if (error || data?.error) { let msg = data?.error || error.message; try { msg = (await error.context.json()).error || msg } catch { /* */ } return setLive({ err: msg }) }
    setLive(data); setNow(Date.now())
  }
  useEffect(() => { load(); if (date !== today() || st?.code !== 'BHC002') return; const i = setInterval(load, 300000); return () => clearInterval(i) }, [st?.code, date])   // keeps refreshing today for Ryan St only

  const base = useMemo(() => {
    if (!rows || !live?.orders || !st) return null
    const { fc } = buildForecast(rows, have, P, map, cfg)
    const { openMin, closeMin } = openHours(st, date, fc)
    const d0 = dayStartMs(date), openAt = d0 + openMin * MS
    const closeAt = Math.min(d0 + closeMin * MS, date === today() ? now : Infinity)
    if (closeAt <= openAt) {
      // before opening: today's plan from both forecasts, in half hours
      const endAt0 = d0 + closeMin * MS, hourOf0 = (T) => Math.floor((T - d0) / 3600e3) % 24
      const f20 = hist2 && hist2.length ? forecast2(hist2, c2) : null
      const plan = []
      for (let T = openAt; T < endAt0; T += 30 * MS) {
        let a = 0, b = 0
        for (let u = T; u < Math.min(T + 30 * MS, endAt0); u += MS) { a += (fc[hourOf0(u)] || 0) / 60; b += f20 ? (f20[Math.floor((u - d0) / MS)] || 0) : 0 }
        plan.push({ t: T, cur: a, nw: f20 ? b : null })
      }
      // demand zones of the day ahead, from the forecast (same as the engine will use)
      const r20 = (T) => (T < openAt || T >= endAt0) ? 0 : f20 ? (f20[Math.floor((T - d0) / MS)] || 0) : 0
      const z20 = f20 ? withZones(c2, hist2, r20, avgPerOrder(hist2)) : c2
      return { notOpen: true, openAt, closeAt: endAt0, plan, zoneAt: z20.zoneAt || null }
    }
    const hourOf = (T) => Math.floor((T - d0) / 3600e3) % 24
    const rate0 = (T) => (T < openAt || T >= d0 + closeMin * MS) ? 0 : (fc[hourOf(T)] || 0) / 60
    const orders = live.orders.map((o) => ({ t: o.t, n: o.pc })).filter((o) => o.n > 0)
    const endAt = d0 + closeMin * MS
    const f2 = hist2 && hist2.length ? forecast2(hist2, c2) : null
    const rate2 = (T) => (T < openAt || T >= endAt) ? 0 : f2 ? (f2[Math.floor((T - d0) / MS)] || 0) : rate0(T)
    const partial = date === today()
    const apo = hist2 && hist2.length ? avgPerOrder(hist2) : null
    // the surge adjustment, worked out at each minute from the orders in so far
    const adjust = apo && c2.surge ? (T, seen) => { const sf = surgeFactor({ orders: seen, now: T, rate: rate2, c: c2, apo, openAt }); return { ...sf, rate: surged(rate2, T, sf, c2) } } : null
    const c2z = withZones(c2, hist2, rate2, apo)
    const decide = (T, state, r) => {
      const lastDrop = state.batches.reduce((a, b) => Math.max(a, b.drop || 0), 0)
      return decide2({ now: T, batches: state.batches, owed: state.owed, rate: r || rate2, c: c2z, openAt, closeAt: endAt, lastDrop, apo })
    }
    const cur = simulateDay({ orders, cfg: chickenCfg(cfg), rate0, openAt, closeAt, endAt, partial, step: 5 })
    const nw = hist2 ? simulateDay({ orders, cfg: chickenCfg(cfg), rate0: rate2, openAt, closeAt, endAt, partial, decide, adjust, step: 5 }) : null   // null while the order history loads
    // both engines counted the same way, order by order (whole days only)
    let cmp = null
    if (!partial && hist2) {
      const s2 = simulateDay2({ orders, rate: rate2, c: c2z, openAt, closeAt: endAt, apo })
      cmp = { v1: summary(scoreDrops({ orders, drops: cur.drops, c: c2 })), v2: { ...summary(s2), drops: s2.drops.length }, v1drops: cur.drops.length, noHist: !f2 }
    }
    return { cur, nw, openAt, closeAt, partial, cmp, noHist2: !f2, zoneAt: c2z.zoneAt || null }
  }, [rows, have, live, cfg, map, st?.code, date, now, hist2])
  const sim = !base ? null : base.notOpen ? base : engine === 'new' ? base.nw : base.cur
  const result = sim && !base.notOpen ? { ...sim, openAt: base.openAt, closeAt: base.closeAt, partial: base.partial, cmp: base.cmp, zoneAt: base.zoneAt } : sim

  if (!linked.length) return <p className="notice">Link the stores to Toast first (menu → Integrations).</p>
  const noHist = rows && !P.recent.some((x) => have.has(x.d))
  const ALL = result?.buckets || []
  const B = ALL.filter((b) => !b.future)
  const sold = B.reduce((a, b) => a + b.sold, 0), fcT = B.reduce((a, b) => a + b.fc, 0), adjT = B.reduce((a, b) => a + b.adj, 0)
  const made = result?.drops?.reduce((a, d) => a + d.qty, 0) || 0
  // 15-minute accuracy (buckets are 5 min: added up by quarter hour)
  const acc = (key) => { const q = {}; for (const b of B) { const k = Math.floor((b.t - B[0].t) / (15 * MS)); q[k] ||= { s: 0, v: 0 }; q[k].s += b.sold; q[k].v += b[key] } const err = Object.values(q).reduce((a, x) => a + Math.abs(x.s - x.v), 0); return sold ? Math.max(0, Math.round(100 * (1 - err / sold))) : null }
  // per hour is fairer than per 15 min for the accuracy figure
  const hourly = (key) => { const h = {}; for (const b of B) { const k = Math.floor((b.t - B[0].t) / 3600e3); h[k] ||= { s: 0, v: 0 }; h[k].s += b.sold; h[k].v += b[key] } const v = Object.values(h); const err = v.reduce((a, x) => a + Math.abs(x.s - x.v), 0); return sold ? Math.max(0, Math.round(100 * (1 - err / sold))) : null }
  const thrown = result?.end ? Math.round(result.end.expired + result.end.wasted) : 0
  // service, order by order: served from the warmer at once, or waited for the batch in the fryer
  const W = result?.waits || [], waited = W.filter((x) => x > 0)
  const svc = { n: W.length, atOnce: W.length ? +(100 - (100 * waited.length) / W.length).toFixed(1) : null,
    over2: W.length ? +((100 * W.filter((x) => x > 2 * MS).length) / W.length).toFixed(1) : 0, avg: waited.length ? (waited.reduce((a, b) => a + b, 0) / waited.length / MS).toFixed(1) : '0' }
  // 15-minute buckets added up into the chosen step; a step that is partly past shows bars for the part gone by
  const grouped = []
  if (group && ALL.length) {
    const first = ALL[0].t
    for (const b of ALL) {
      const k = Math.floor((b.t - first) / (group * MS))
      grouped[k] ||= { t: first + k * group * MS, sold: 0, fc: 0, adj: 0, made: 0, madeF: 0, warmer: 0, waiting: 0, past: 0, n: 0 }
      const g = grouped[k]; g.n++; g.fc += b.fc; g.adj += b.adj; g.made += b.made; g.madeF += b.madeF
      if (!b.future) { g.past += b.part; g.sold += b.sold; g.warmer = b.warmer; g.waiting = Math.max(g.waiting, b.waiting) }
    }
  }
  const stepLabel = group === 60 ? 'hour' : group === 120 ? '2 hours' : group ? `${group} min` : 'batch'
  const PB = result?.perBatch || []
  // each batch against what sold during its life in the warmer (from when it came out of the fryer)
  const judged = PB.filter((b) => !b.planned && !b.live)
  // batch accuracy: 1 − (pieces thrown + pieces short, over all batches) ÷ pieces sold — big batches weigh more
  const pbThrown = judged.reduce((a, b) => a + b.thrown, 0), pbShort = judged.reduce((a, b) => a + b.short, 0)
  const pbSold = judged.reduce((a, b) => a + Math.max(0, b.qty - b.thrown) + b.short, 0)
  const pbAcc = pbSold ? Math.max(0, Math.round(100 * (1 - (pbThrown + pbShort) / pbSold))) : null
  const WHY = { time: 'time', sold: 'sold %', short: 'running out', late: 'late', open: 'opening', below: 'forecast + buffer', order: 'cook to order' }
  const short = result?.end ? Math.round(result.end.short) : 0
  return (
    <section>
      <div className="row"><h2>Accuracy Test</h2><span className="tag beta">Test</span></div>
      <div className="ofilters"><div className="ofields">
        <label>Store<select value={st.code} onChange={(e) => setStore(e.target.value)}>{linked.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></label>
        <label>Day<input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} /></label>
        <label>Cards<select value={cards} onChange={(e) => setCards(e.target.value)}><option value="both">Both engines</option><option value="current">Current engine</option><option value="new">New engine</option></select></label>
        <label>Chart and tables<select value={engine} onChange={(e) => setEngine(e.target.value)}><option value="current">Current engine{c2.mode !== 'live' ? ' (station)' : ''}</option><option value="new">New engine{c2.mode === 'live' ? ' (station)' : ''}</option></select></label>
        <label>Show<select value={group} onChange={(e) => setGroup(Number(e.target.value))}>{[[5, 'Every 5 min'], [10, 'Every 10 min'], [15, 'Every 15 min'], [30, 'Every 30 min'], [60, 'Every hour'], [120, 'Every 2 hours'], [0, 'Per batch']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className="chk" style={{ alignSelf: 'flex-end', paddingBottom: 10 }}><input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} /> Numbers on bars</label>
        <span className="muted small" style={{ alignSelf: 'flex-end', paddingBottom: 10 }}>{longDate(date)} · chicken · <button className="link" onClick={load}>Refresh</button></span>
      </div></div>
      <p className="muted small">The day replayed minute by minute with the real Toast orders, as if the cook dropped exactly what the station asked, when it asked, and tapped Cooked on time. At each minute the system only knows the forecast and the orders in so far.{result?.partial ? ' Today: up to now.' : ''}</p>
      {live?.err && <p className="error">Toast: {live.err}</p>}
      {noHist && <p className="notice">No sales history for {DAY_NAMES[dayKey(date)]}s yet; it is being brought from Toast automatically.</p>}
      {base?.noHist2 && base?.nw && <p className="notice small">No order history for this weekday yet: the new engine uses the hourly forecast.</p>}
      {!result && !(base && engine === 'new') ? <p className="muted">{live?.err ? '' : 'Loading the day from Toast…'}</p> : base.notOpen ? <PreOpen base={base} /> : <>
        {cards !== 'new' && <StatCards r={base.cur} title={cards === 'both' ? 'Current engine' : ''} />}
        {cards !== 'current' && (base.nw ? <StatCards r={base.nw} title={cards === 'both' ? `New engine · buffer ${c2.z}` : ''} isNew /> : <p className="muted">Loading the order history for the new engine…</p>)}
        {!result ? null : <>
        {result.cmp && <EngineCompare cmp={result.cmp} c2={c2} />}
        {group ? <AccChart G={grouped} step={stepLabel} labels={labels} surges={engine === 'new' ? result.surges || [] : null} zoneAt={engine === 'new' ? result.zoneAt : null} /> : <BatchChart PB={PB} labels={labels} />}
        <BatchTimeline key={`${st.code}-${date}-${engine}`} data={result.timeline} labels={labels} />
        {group ? (
        <div className="plcard">
          <div className="plcardhead"><div><h3>Every {stepLabel}</h3><span className="muted small">15-min accuracy (stricter): adjusted {acc('adj') ?? '—'}% · original {acc('fc') ?? '—'}%</span></div></div>
          <div className="scroll"><table className="grid pltable">
            <thead><tr><th className="left">Time</th><th>Sold</th><th>Forecast</th><th>Adjusted</th><th>Cooked for it</th><th>Gap</th><th>In warmer</th></tr></thead>
            <tbody>{grouped.filter((b) => b.past > 0).map((b, i) => { const mk = b.made * Math.min(1, b.past / b.n) + 0, g = Math.round(b.made - b.sold); return (
              <tr key={i}><td className="left"><b>{clockMs(b.t)}</b></td><td><b>{Math.round(b.sold)}</b>{b.past < b.n && <span className="muted small"> so far</span>}</td><td className="muted">{Math.round(b.fc * b.past / b.n)}</td><td>{Math.round(b.adj * b.past / b.n)}</td><td><b>{Math.round(b.made)}</b></td>
                <td className={Math.abs(g) <= Math.max(2, b.sold * 0.15) ? 'above' : 'below'}>{g > 0 ? '+' : ''}{g}</td><td>{Math.round(b.warmer)}{b.waiting > 0.5 ? <span className="errtext small"> · {Math.ceil(b.waiting)} waiting</span> : ''}</td></tr>) })}</tbody>
          </table></div>
        </div>
        ) : (
        <div className="plcard">
          <div className="plcardhead"><div><h3>Per batch</h3><span className="muted small">Each batch's own pieces: how many sold, how many were thrown away, and whether chicken ran short in its time. Accuracy per batch {pbAcc ?? '—'}%</span></div></div>
          <div className="scroll"><table className="grid pltable">
            <thead><tr><th className="left">Batch</th><th className="left">In the warmer</th><th className="left">Why</th><th>Cooked</th><th>Sold</th><th>Thrown away</th><th>Short</th><th>Should have been</th></tr></thead>
            <tbody>{PB.map((b, i) => { const ideal = Math.round(b.qty - b.thrown + b.short), g = ideal - b.qty; return (
              <tr key={i} className={b.planned ? 'plannedrow' : ''}><td className="left"><b>{b.slot}</b></td><td className="left">{clockMs(b.from)}–{clockMs(b.to)}</td>
                <td className="left muted">{b.planned ? 'planned' : WHY[b.why] || '—'}</td><td><b>{b.qty}</b></td>
                <td>{b.planned ? <span className="muted">planned</span> : <>{Math.round(b.sold)}{b.live ? <span className="muted small"> so far · {Math.round(b.left)} in the warmer</span> : ''}</>}</td>
                <td className={b.thrown ? 'below' : 'muted'}>{Math.round(b.thrown) || '—'}</td><td className={b.short > 0.5 ? 'below' : 'muted'}>{b.short > 0.5 ? Math.round(b.short) : '—'}</td>
                <td className={b.planned || b.live ? 'muted' : g === 0 ? 'above' : 'below'}>{b.planned || b.live ? '—' : g === 0 ? 'right' : ideal + ` (${g > 0 ? '+' : ''}${g})`}</td></tr>) })}</tbody>
          </table></div>
        </div>
        )}
        </>}
      </>}
    </section>
  )
}

function BatchChart({ PB, labels }) {
  const ref = useRef(null)
  const firstPlanned = PB.findIndex((b) => b.planned)
  useEffect(() => { const el = ref.current; if (el && firstPlanned > 0) el.scrollLeft = Math.max(0, firstPlanned * 34 - el.clientWidth + 120) }, [PB.length])
  if (!PB.length) return <p className="muted">No batches yet.</p>
  const n = PB.length, slot = 34, pl = 40, pr = 10, pt = 14, pb = 30, H = 300, W = Math.max(1000, pl + pr + n * slot)
  const val = (b) => (b.planned ? b.qty : b.live ? b.sold + b.left : b.sold + b.short)
  const max = Math.max(5, ...PB.map((b) => Math.max(b.qty, val(b)))) * 1.1
  const x = (i) => pl + ((W - pl - pr) * (i + 0.5)) / n, bw = Math.max(2, ((W - pl - pr) / n) * 0.36)
  const y = (v) => pt + (H - pt - pb) * (1 - v / max)
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f))
  const nowX = firstPlanned > 0 ? pl + ((W - pl - pr) * firstPlanned) / n : null
  return (
    <div className="plcard">
      <div className="plcardhead"><div><h3>Each batch: cooked vs sold</h3><span className="muted small">Chicken pieces; gray = what of that batch sold (plus any chicken short in its time).{nowX ? ' Scroll right for the batches planned for the rest of the day.' : ''}</span></div></div>
      <div className="accchart">
        <div className="hscroll" ref={ref}>
          <svg viewBox={`0 0 ${W} ${H}`} style={{ width: W, maxWidth: 'none' }} role="img" aria-label="Each batch: pieces cooked and pieces sold during its time in the warmer">
            {ticks.map((t) => <g key={t}><line x1={pl} x2={W - pr} y1={y(t)} y2={y(t)} className="gridl" /><text x={pl - 6} y={y(t) + 4} textAnchor="end" className="axl">{t}</text></g>)}
            {nowX && <rect x={nowX} y={pt} width={W - pr - nowX} height={H - pt - pb} className="futurebg" />}
            {PB.map((b, i) => <rect key={'s' + i} x={x(i) - bw} y={y(val(b))} width={bw} height={y(0) - y(val(b))} className={b.planned ? 'b-sold planned' : 'b-sold'} rx="2"><title>{clockMs(b.from)}: {b.planned ? 'expected' : 'sold'} {Math.round(val(b))}</title></rect>)}
            {PB.map((b, i) => <rect key={'m' + i} x={x(i) + 1} y={y(b.qty)} width={bw} height={y(0) - y(b.qty)} className={b.planned ? 'b-made planned' : 'b-made'} rx="2"><title>{clockMs(b.from)}: cooked {b.qty}</title></rect>)}
            {labels && PB.map((b, i) => <g key={'v' + i} className="barval"><text x={x(i) - bw / 2} y={y(val(b)) - 4} textAnchor="middle">{Math.round(val(b))}</text><text x={x(i) + 1 + bw / 2} y={y(b.qty) - 4} textAnchor="middle" className="vm">{b.qty}</text></g>)}
            {nowX && <g><line x1={nowX} x2={nowX} y1={pt} y2={H - pb} className="nowl" /><text x={nowX + 4} y={pt + 10} className="axl nowt">now</text></g>}
            {PB.map((b, i) => i % 3 === 0 && <text key={'t' + i} x={x(i)} y={H - 10} textAnchor="middle" className="axl">{clockMs(b.from).replace(':00', '')}</text>)}
          </svg>
        </div>
        <div className="acclegend"><span><i className="k-sold" />Sold (+ short)</span><span><i className="k-made" />Cooked</span>{nowX && <span><i className="k-planned" />Planned</span>}</div>
      </div>
    </div>
  )
}

// before opening: what each engine expects today, every half hour (bars fill in once orders come in)
function PreOpen({ base }) {
  const P = base.plan || []
  const sum = (k) => Math.round(P.reduce((a, p) => a + (p[k] || 0), 0))
  const hasNew = P.some((p) => p.nw != null)
  const W = 1000, H = 260, pl = 40, pr = 10, pt = 20, pb = 30, n = P.length || 1
  const max = Math.max(5, ...P.map((p) => Math.max(p.cur, p.nw || 0))) * 1.15
  const x = (i) => pl + ((W - pl - pr) * (i + 0.5)) / n, y = (v) => pt + (H - pt - pb) * (1 - v / max)
  const line = (k) => P.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[k] || 0).toFixed(1)}`).join(' ')
  return (
    <>
      <p className="muted">The store opens at {clockMs(base.openAt)}. This is today’s plan; the bars fill in as orders come in.</p>
      <div className="plstats">
        <div className="plstat main"><span>Forecast today · new engine</span><b>{hasNew ? sum('nw') : '—'}</b><small>pcs · order-level forecast</small></div>
        <div className="plstat"><span>Forecast today · current engine</span><b>{sum('cur')}</b><small>pcs · hourly forecast, adjusts once orders come in</small></div>
        <div className="plstat"><span>Open</span><b>{clockMs(base.openAt)}</b><small>to {clockMs(base.closeAt)}</small></div>
      </div>
      {P.length > 0 && <div className="plcard"><div className="plcardhead"><div><h3>Today’s plan</h3><span className="muted small">Pieces expected every half hour</span></div></div>
        <div className="accchart"><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Forecast for today">
          {base.zoneAt && <ZoneBands zones={P.map((p) => base.zoneAt(p.t))} times={P.map((p) => p.t)} x0={pl} w={W - pl - pr} top={pt} h={H - pt - pb} />}
          {[0, 0.5, 1].map((f) => <g key={f}><line x1={pl} x2={W - pr} y1={y(max * f / 1.15)} y2={y(max * f / 1.15)} stroke="#e6e1d8" /><text x={pl - 6} y={y(max * f / 1.15) + 4} textAnchor="end" fontSize="11" fill="#888">{Math.round(max * f / 1.15)}</text></g>)}
          <path d={line('cur')} fill="none" stroke="#7a4fd0" strokeWidth="2.5" strokeDasharray="6 4" />
          {hasNew && <path d={line('nw')} fill="none" stroke="#1f9d55" strokeWidth="3" />}
          {P.map((p, i) => (new Date(p.t).getMinutes() === 0 && i % 2 === 0) && <text key={i} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="#888">{clockMs(p.t)}</text>)}
        </svg></div>
        <div className="legend small" style={{ padding: '0 16px 12px' }}>{hasNew && <span><i style={{ background: '#1f9d55' }} /> New engine</span>} <span><i style={{ background: '#7a4fd0' }} /> Current engine</span>{base.zoneAt && <> <span><i style={{ background: '#e88c00' }} /> Busy hours</span> <span><i style={{ background: '#1971c2' }} /> Slow hours</span></>}</div>
      </div>}
    </>
  )
}

// demand zones behind a chart: a light wash over the zone plus a solid band and its name along the top
function ZoneBands({ zones, times, x0, w, top, h }) {
  const n = zones.length, out = []
  for (let i = 0; i < n; i++) {
    const z = zones[i]
    if (z === 'normal' || (i > 0 && zones[i - 1] === z)) continue
    let j = i; while (j + 1 < n && zones[j + 1] === z) j++
    const x = x0 + (w * i) / n, wd = (w * (j - i + 1)) / n
    out.push(<g key={i} className={'zoneband zone-' + z}><title>{clockMs(times[i])} – {z} hours</title>
      <rect x={x} y={top} width={wd} height={h} className="zonewash" /><rect x={x} y={top - 12} width={wd} height={9} rx="2" className="zonetop" />
      {wd > 34 && <text x={x + 4} y={top - 4.5} className="zonelbl">{z === 'busy' ? 'BUSY' : 'SLOW'}</text>}</g>)
  }
  return <>{out}</>
}

function AccChart({ G, step, labels, surges = null, zoneAt = null }) {
  if (!G.length) return null
  const n = G.length
  const W = Math.max(1000, n * 16), wide = W > 1000, H = 300, pl = 40, pr = 10, pt = 20, pb = 30   // short steps: wider chart that scrolls sideways
  const max = Math.max(5, ...G.map((b) => Math.max(b.sold, b.fc, b.adj, b.made + b.madeF))) * 1.1
  const x = (i) => pl + ((W - pl - pr) * (i + 0.5)) / n, bw = Math.max(2, ((W - pl - pr) / n) * 0.36)
  const y = (v) => pt + (H - pt - pb) * (1 - v / max)
  const pts = (list, k) => list.map(([b, i], j) => `${j ? 'L' : 'M'}${x(i).toFixed(1)},${y(b[k]).toFixed(1)}`).join(' ')
  const idx = G.map((b, i) => [b, i])
  const lastPast = G.reduce((a, b, i) => (b.past ? i : a), -1)
  const done = idx.filter(([b]) => b.past === b.n), rest = idx.filter(([b, i]) => i >= Math.max(0, lastPast - (G[lastPast]?.past === G[lastPast]?.n ? 0 : 1)))
  const total = G.reduce((a, b) => a + b.n, 0), pastN = G.reduce((a, b) => a + b.past, 0)
  const nowX = pastN < total ? pl + ((W - pl - pr) * pastN) / total : null
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f))
  const every = Math.max(1, Math.round(n / (W / 100)))
  return (
    <div className="plcard">
      <div className="plcardhead"><div><h3>Sales, forecast and production</h3><span className="muted small">Chicken pieces every {step}. Cooked = the chicken cooked for that time (each batch counts over its life in the warmer){nowX ? '; light red = planned' : ''}</span></div></div>
      <div className="accchart"><div className={wide ? 'hscroll' : ''}>
        <svg viewBox={`0 0 ${W} ${H}`} style={wide ? { width: W * 0.9, maxWidth: 'none' } : undefined} role="img" aria-label={`Chicken pieces every ${step}: sold, forecast, adjusted forecast and produced`}>
          {ticks.map((t) => <g key={t}><line x1={pl} x2={W - pr} y1={y(t)} y2={y(t)} className="gridl" /><text x={pl - 6} y={y(t) + 4} textAnchor="end" className="axl">{t}</text></g>)}
          {nowX && <rect x={nowX} y={pt} width={W - pr - nowX} height={H - pt - pb} className="futurebg" />}
          {zoneAt && <ZoneBands zones={G.map((b) => zoneAt(b.t))} times={G.map((b) => b.t)} x0={pl} w={W - pl - pr} top={pt} h={H - pt - pb} />}
          {G.map((b, i) => b.past > 0 && <rect key={'s' + i} x={x(i) - bw} y={y(b.sold)} width={bw} height={y(0) - y(b.sold)} className="b-sold" rx="2"><title>{clockMs(b.t)} sold {Math.round(b.sold)}</title></rect>)}
          {G.map((b, i) => b.made > 0 && <rect key={'m' + i} x={x(i) + 1} y={y(b.made)} width={bw} height={y(0) - y(b.made)} className="b-made" rx="2"><title>{clockMs(b.t)} cooked for this time {Math.round(b.made)}</title></rect>)}
          {G.map((b, i) => b.madeF > 0.5 && <rect key={'f' + i} x={x(i) + 1} y={y(b.made + b.madeF)} width={bw} height={y(b.made) - y(b.made + b.madeF)} className="b-made planned" rx="2"><title>{clockMs(b.t)} planned {Math.round(b.madeF)}</title></rect>)}
          {labels && G.map((b, i) => <g key={'v' + i} className="barval">
            {b.past > 0 && <text x={x(i) - bw / 2} y={y(b.sold) - 4} textAnchor="middle">{Math.round(b.sold)}</text>}
            {b.made + b.madeF > 0.5 && <text x={x(i) + 1 + bw / 2} y={y(b.made + b.madeF) - 4} textAnchor="middle" className="vm">{Math.round(b.made + b.madeF)}</text>}</g>)}
          <path d={pts(idx, 'fc')} className="l-fc" />
          {done.length > 0 && <path d={pts(done, 'adj')} className="l-adj" />}
          {nowX && rest.length > 1 && <path d={pts(rest, 'adj')} className="l-adj future" />}
          {nowX && <g><line x1={nowX} x2={nowX} y1={pt} y2={H - pb} className="nowl" /><text x={nowX + 4} y={pt + 10} className="axl nowt">now</text></g>}
          {G.map((b, i) => i % every === 0 && <text key={'t' + i} x={x(i)} y={H - 10} textAnchor="middle" className="axl">{clockMs(b.t).replace(':00', '')}</text>)}
        </svg></div>
        <div className="acclegend"><span><i className="k-sold" />Sold (Toast)</span><span><i className="k-made" />Cooked for that time</span>{nowX && <span><i className="k-planned" />Planned</span>}<span><i className="k-fc" />Forecast</span><span><i className="k-adj" />{surges ? 'Surge-corrected forecast' : 'Adjusted'}{nowX ? ' (dotted: rest of the day)' : ''}</span>{zoneAt && <><span><i className="k-zone-busy" />Busy hours</span><span><i className="k-zone-slow" />Slow hours</span></>}</div>
      </div>
    </div>
  )
}
